// 編輯器裡的媒體區塊（設計圖 78d、81c）：顯示、左右把手調寬度、右上的小按鈕、貼上與拖檔案、網址進來。
// 圖片直接畫；其他類型（影片、PDF、網頁、附件）用 React 畫（MediaBody 的 BlockMedia）。
// 語法定義在 image.ts；這裡只有編輯器和唯讀顯示用得到的。
import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import { NodeSelection, Plugin } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { addFiles, addUrl, filesOf, urlOf } from "../media/add";
import { mediaHub, mediaNav, openExternal } from "../media/hub";
import { openLightbox } from "../media/MediaImage";
import { BlockMedia, openBoardMedia } from "../media/MediaBody";
import { videoOf } from "../media/links";
import { blockAt, blockEnd } from "./blocks";
import { IMAGE } from "./image";
import { mediaUses } from "../store/media";
import type { Store } from "../store/doc";
import type { Media } from "../store/model";
import * as Y from "yjs";

const MIN_W = 48;

const ICONS: Record<string, string> = {
  expand: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><circle cx="15" cy="9.5" r="1.5"/><path d="M4.5 17l4.5-5 3.5 3.5 2-2 4.5 4.5"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  imageOff: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M9 10l6 6M15 10l-6 6"/>',
  external: '<path d="M13.5 4.5h6v6M19.5 4.5l-8 8"/><path d="M17.5 13.5v4.5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V8A1.5 1.5 0 0 1 6 6.5h4.5"/>',
  row: '<rect x="4" y="8" width="16" height="8" rx="2"/>',
  card: '<rect x="4" y="4.5" width="16" height="15" rx="2.5"/><path d="M4 13h16"/>',
  cloudOff: '<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.6a4.5 4.5 0 0 0 0 8.9z"/><path d="M4 4l16 17"/>',
};
const svg = (name: string, size = 16) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;

/** 把圖片（或狀態）畫進 box，框（frame）照圖片的比例；媒體庫有變化時跟著更新；回傳停止更新的函式 */
export function fillFrame(frame: HTMLElement, id: string, box: HTMLElement = frame): () => void {
  const hub = mediaHub();
  let last = "";
  const render = () => {
    if (!hub) return;
    const v = hub.view(id, false);
    const m = hub.store.getSnapshot().media[id];
    const stateKey = `${v.state}|${v.url}|${v.uploading}|${v.failed}|${m?.name}`;
    if (stateKey === last) return;
    last = stateKey;
    if (m) {
      frame.style.aspectRatio = `${m.w} / ${m.h}`;
      frame.style.setProperty("--nat", `${m.w}px`);
    }
    if (v.url) {
      let img = box.querySelector("img");
      if (!img) {
        box.replaceChildren((img = document.createElement("img")));
        img.draggable = false;
      }
      if (img.src !== v.url) img.src = v.url;
      img.alt = m?.name ?? "";
      box.classList.remove("media-empty");
      box.querySelector(".media-badge")?.remove();
      if (v.uploading || v.failed) {
        const b = document.createElement("span");
        b.className = `media-badge${v.failed ? " failed" : ""}`;
        if (v.failed) {
          b.textContent = "!";
          b.title = `上傳失敗：${v.failed}\n連上後會自動再試`;
        } else b.innerHTML = '<span class="media-spin small"></span>';
        box.append(b);
      }
      return;
    }
    box.classList.add("media-empty");
    if (v.state === "deleted") box.innerHTML = `${svg("imageOff", 20)}<span>已從媒體庫刪除</span>`;
    else if (v.state === "offline") box.innerHTML = `${svg("cloudOff", 20)}<span>離線，還沒下載這張圖片</span>`;
    else if (v.state === "missing") box.innerHTML = `${svg("imageOff", 20)}<span>找不到這張圖片</span>`;
    else box.innerHTML = '<span class="media-spin"></span>';
  };
  render();
  if (!hub) {
    box.classList.add("media-empty");
    box.innerHTML = '<span class="media-spin"></span>';
    return () => {};
  }
  void hub.request(id, false);
  // 媒體庫改名、刪除、復原刪除時也要重畫
  const stopHub = hub.subscribe(render);
  const stopStore = hub.store.subscribe(render);
  return () => {
    stopHub();
    stopStore();
  };
}

/** 媒體的類型（還沒同步到、已刪除的當成圖片，圖片的顯示會處理） */
const kindOf = (id: string) => mediaHub()?.store.getSnapshot().media[id]?.kind ?? "image";
/** 寬度可以調、比例固定的 */
const sizable = (kind: string) => kind === "image" || kind === "video" || kind === "embed";

/** 把不是圖片的媒體用 React 畫進 box；回傳停止的函式 */
function mountReact(box: HTMLElement, id: string, view: "row" | null): () => void {
  box.classList.remove("media-img", "media-empty");
  box.classList.add("media-react");
  const root = createRoot(box);
  root.render(createElement(BlockMedia, { id, view }));
  // React 正在畫的時候不能同步卸載
  return () => queueMicrotask(() => root.unmount());
}

/** 依類型設定框的樣子 */
function frameFor(frame: HTMLElement, fig: HTMLElement, id: string) {
  const kind = kindOf(id);
  fig.dataset.kind = kind;
  const m = mediaHub()?.store.getSnapshot().media[id];
  if (kind === "video" && m) frame.style.aspectRatio = `${m.w} / ${m.h}`;
  else if (kind === "embed") frame.style.aspectRatio = "16 / 9";
  else if (kind !== "image") frame.style.aspectRatio = "";
  return kind;
}

/** 唯讀顯示（白板上沒在編輯的卡片）：把 figure 填上媒體；回傳停止更新的函式 */
export function hydrateImages(root: HTMLElement): () => void {
  const stops: (() => void)[] = [];
  root.querySelectorAll<HTMLElement>("figure[data-media]").forEach((fig) => {
    const id = fig.dataset.media ?? "";
    const frame = document.createElement("div");
    frame.className = "image-frame";
    const kind = frameFor(frame, fig, id);
    const w = Number(fig.dataset.width);
    if (w && sizable(kind)) frame.style.width = `${w}px`;
    fig.replaceChildren(frame);
    if (kind === "image") {
      frame.classList.add("media-img");
      stops.push(fillFrame(frame, id));
    } else stops.push(mountReact(frame, id, fig.dataset.view === "row" ? "row" : null));
    // 唯讀的媒體區塊雙擊也可以打開
    if (kind !== "image") {
      const dbl = (e: MouseEvent) => {
        e.stopPropagation();
        openBoardMedia(mediaHub()?.store.getSnapshot().media[id], openLightbox);
      };
      fig.addEventListener("dblclick", dbl);
      stops.push(() => fig.removeEventListener("dblclick", dbl));
    }
  });
  return () => stops.forEach((s) => s());
}

class ImageView implements NodeView {
  dom: HTMLElement;
  private frame: HTMLElement;
  private stop: () => void;
  private node: PMNode;
  private kind = "image";
  private stopKind: () => void;

  constructor(
    node: PMNode,
    private view: EditorView,
    private getPos: () => number | undefined,
    private editable: boolean,
  ) {
    this.node = node;
    this.dom = document.createElement("figure");
    this.dom.className = "image-block";
    this.dom.contentEditable = "false";
    this.frame = document.createElement("div");
    this.frame.className = "image-frame";
    this.dom.append(this.frame);
    this.dom.addEventListener("dblclick", (e) => {
      if ((e.target as HTMLElement).closest?.("video, iframe, .audio-player, .image-tools")) return;
      e.stopPropagation();
      openBoardMedia(mediaHub()?.store.getSnapshot().media[this.node.attrs.media], openLightbox);
    });
    this.stop = this.fill();
    // 媒體晚一點才同步到：類型變了就重畫
    const hub = mediaHub();
    this.stopKind = hub
      ? hub.store.subscribe(() => {
          if (kindOf(this.node.attrs.media) !== this.kind) {
            this.stop();
            this.stop = this.fill();
          }
        })
      : () => {};
  }

  /** 右上的小按鈕：依類型不同 */
  private tools(): [string, string, () => void][] {
    const id = () => this.node.attrs.media as string;
    const m = () => mediaHub()?.store.getSnapshot().media[id()];
    const show: [string, string, () => void] = ["image", "在媒體庫中顯示", () => mediaNav.show(id())];
    const dl: [string, string, () => void] = ["download", "下載", () => void mediaHub()?.download(id())];
    const open: [string, string, () => void] = ["external", "用瀏覽器開啟", () => m()?.url && void openExternal(m()!.url!)];
    const del: [string, string, () => void][] = this.editable ? [["x", "刪除", () => this.remove()]] : [];
    switch (this.kind) {
      case "image":
        return [["expand", "全螢幕看", () => openLightbox(id())], show, dl, ...del];
      case "pdf":
        return [["expand", "打開閱讀器", () => openBoardMedia(m(), openLightbox)], show, dl, ...del];
      case "web": {
        const row = this.node.attrs.view === "row";
        const toggle: [string, string, () => void][] = this.editable ? [[row ? "card" : "row", row ? "換成卡片" : "換成一列", () => this.setAttr({ view: row ? null : "row" })]] : [];
        return [...toggle, ["expand", "在右欄打開", () => mediaNav.browse(id())], open, show, ...del];
      }
      case "embed":
        return [open, show, ...del];
      default:
        return [show, dl, ...del];
    }
  }

  private fill() {
    this.frame.replaceChildren();
    this.frame.style.aspectRatio = "";
    const id = this.node.attrs.media as string;
    this.kind = frameFor(this.frame, this.dom, id);
    if (this.editable && sizable(this.kind)) {
      for (const side of ["left", "right"] as const) {
        const h = document.createElement("span");
        h.className = `image-handle image-handle-${side}`;
        h.addEventListener("pointerdown", (e) => this.resize(e, side));
        this.frame.append(h);
      }
    }
    const bar = document.createElement("div");
    bar.className = "image-tools";
    for (const [icon, label, run] of this.tools()) {
      const b = document.createElement("button");
      b.type = "button";
      b.title = label;
      b.setAttribute("aria-label", label);
      b.innerHTML = svg(icon);
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        run();
      });
      bar.append(b);
    }
    this.frame.append(bar);
    this.applyWidth();
    // 把手要留著：媒體換掉時只換裡面
    const inner = document.createElement("div");
    inner.className = "image-inner media-img";
    this.frame.prepend(inner);
    if (this.kind === "image") return fillFrame(this.frame, id, inner);
    return mountReact(inner, id, this.node.attrs.view === "row" ? "row" : null);
  }

  private setAttr(attrs: Record<string, unknown>) {
    const pos = this.getPos();
    if (pos === undefined) return;
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, ...attrs }));
  }

  private applyWidth() {
    const w = this.node.attrs.width as number | null;
    this.frame.style.width = w && sizable(this.kind) ? `${w}px` : "";
  }

  private remove() {
    const pos = this.getPos();
    if (pos === undefined) return;
    this.view.dispatch(this.view.state.tr.delete(pos, pos + this.node.nodeSize));
    this.view.focus();
  }

  private resize(e: PointerEvent, side: "left" | "right") {
    e.preventDefault();
    e.stopPropagation();
    const start = e.clientX;
    const from = this.frame.getBoundingClientRect().width;
    const max = this.dom.getBoundingClientRect().width;
    const target = e.target as HTMLElement;
    target.setPointerCapture(e.pointerId);
    let w = from;
    // 置中的圖片：兩邊一起變，所以拖動的距離算兩倍
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - start) * (side === "right" ? 1 : -1) * 2;
      w = Math.round(Math.max(MIN_W, Math.min(max, from + dx)));
      this.frame.style.width = `${w}px`;
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      const pos = this.getPos();
      if (pos === undefined || w === from) return this.applyWidth();
      this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, width: w >= max - 1 ? null : w }));
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  }

  update(node: PMNode) {
    if (node.type !== this.node.type) return false;
    const changed = node.attrs.media !== this.node.attrs.media || node.attrs.view !== this.node.attrs.view;
    this.node = node;
    this.applyWidth();
    if (changed) {
      this.stop();
      this.stop = this.fill();
    }
    return true;
  }

  selectNode() {
    this.dom.classList.add("selected");
  }
  deselectNode() {
    this.dom.classList.remove("selected");
  }
  stopEvent(e: Event) {
    const t = e.target as HTMLElement;
    // 媒體裡的按鈕、播放器、輸入框自己處理
    return !!t.closest?.(".image-handle, .image-tools, button, video, audio, iframe, input, .audio-player, .web-row");
  }
  ignoreMutation() {
    return true;
  }
  destroy() {
    this.stop();
    this.stopKind();
  }
}

/** 在游標所在的區塊放圖片：空的段落直接換成圖片，不然放在那個區塊下面；最後選取最後一張 */
export function insertImages(editor: Editor, ids: string[], at?: number) {
  const { state, view } = editor;
  const type = state.schema.nodes[IMAGE];
  if (!type || !ids.length) return;
  const nodes = ids.map((media) => type.create({ media }));
  const $at = state.doc.resolve(Math.min(at ?? state.selection.from, state.doc.content.size));
  const b = blockAt($at);
  const tr = state.tr;
  let start: number;
  if (b && b.node.type.name === "paragraph" && b.node.content.size === 0) {
    tr.replaceWith(b.pos, blockEnd(b), nodes);
    start = b.pos;
  } else if (b) {
    start = blockEnd(b);
    tr.insert(start, nodes);
  } else {
    start = state.selection.from;
    tr.replaceSelectionWith(nodes[0]);
    nodes.slice(1).forEach((n) => tr.insert(tr.mapping.map(start) + 1, n));
  }
  const last = start + nodes.slice(0, -1).reduce((n, x) => n + x.nodeSize, 0);
  try {
    tr.setSelection(NodeSelection.create(tr.doc, last));
  } catch {
    // 位置不對就不選取
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

// ---------- 復原貼上時連媒體一起拿掉（spec 已決定 9） ----------
// 編輯器有自己的復原紀錄，和白板的不同步：在編輯器裡剛加進媒體庫的圖片記在這裡，
// 復原之後哪裡都沒用到就從媒體庫拿掉；再重做時放回來。檔案還在本機，不用重新加入。

/** 在編輯器裡貼上、拖進來、上傳而新加進媒體庫的 */
const freshMedia = new Map<string, Media>();
/** 因為復原而拿掉的 */
const undone = new Set<string>();
/** 不算進任何復原紀錄 */
const GC = "banyan-media-undo";

export function rememberFresh(media: Media[], fresh: string[]) {
  for (const m of media) if (fresh.includes(m.id)) freshMedia.set(m.id, m);
}

/** 剛加的媒體裡，現在有地方用的 */
export function usedFresh(store: Store): Set<string> {
  if (!freshMedia.size) return new Set();
  const uses = mediaUses(store);
  return new Set([...freshMedia.keys()].filter((id) => uses.get(id)?.length));
}

/** 復原或重做之後：剛加的媒體因為這一步沒有地方用了就拿掉（before：這一步之前有用到的），拿掉的又用到了就放回來 */
export function settleFresh(store: Store, before: Set<string>) {
  if (store.readOnly || !freshMedia.size) return;
  const uses = mediaUses(store);
  store.doc.transact(() => {
    for (const [id, m] of freshMedia) {
      const used = (uses.get(id)?.length ?? 0) > 0;
      if (!used && before.has(id) && store.media.has(id) && !undone.has(id)) {
        store.media.delete(id);
        undone.add(id);
      } else if (used && undone.has(id)) {
        undone.delete(id);
        if (!store.media.has(id)) {
          const y = new Y.Map<unknown>();
          for (const [k, v] of Object.entries(m)) if (k !== "id") y.set(k, v);
          store.media.set(id, y);
        }
      }
    }
  }, GC);
}

// ---------- 在空行貼上網址：小選單「連結／書籤／嵌入影片」（spec「卡片內文的區塊」） ----------

let closeUrlMenu: (() => void) | null = null;

/** 貼上網址後：先當成連結放進去，旁邊出現小選單，選了才換成書籤或嵌入影片 */
function pasteUrlMenu(editor: Editor, url: string, from: number) {
  closeUrlMenu?.();
  const { view } = editor;
  const link = editor.schema.marks.link;
  const tr = view.state.tr.insertText(url, from);
  if (link) tr.addMark(from, from + url.length, link.create({ href: url }));
  view.dispatch(tr);
  const c = view.coordsAtPos(from + url.length);
  const video = !!videoOf(url);
  // 設計圖 81c：貼成連結（預設）、書籤；影片平台的網址多一個嵌入影片
  const opts: [string, (() => void) | null][] = [
    ["連結", null],
    ["書籤", () => void toMedia(true)],
    ...(video ? ([["嵌入影片", () => void toMedia(false)]] as [string, () => void][]) : []),
  ];
  let active = 0;
  const box = document.createElement("div");
  box.className = "float url-menu";
  box.style.left = `${c.left}px`;
  box.style.top = `${c.bottom + 6}px`;
  const draw = () => {
    const head = document.createElement("div");
    head.className = "url-menu-label";
    head.textContent = "貼成";
    box.replaceChildren(
      head,
      ...opts.map(([label, run], i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `url-menu-item${i === active ? " on" : ""}`;
        b.textContent = label;
        b.addEventListener("mousedown", (e) => e.preventDefault());
        b.addEventListener("click", () => {
          close();
          run?.();
        });
        return b;
      }),
    );
  };
  // 換成媒體：那一段還是剛貼的網址才換
  let start = from;
  const toMedia = async (bookmark: boolean) => {
    const r = await addUrl(url, (msg) => mediaNav.toast(msg), bookmark);
    if (!r?.ids.length || editor.isDestroyed) return;
    rememberFresh(r.media, r.fresh);
    const st = editor.state;
    if (st.doc.textBetween(start, Math.min(st.doc.content.size, start + url.length)) !== url) return;
    editor.view.dispatch(st.tr.delete(start, start + url.length));
    insertImages(editor, r.ids, start);
  };
  const key = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length;
      draw();
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      const run = opts[active][1];
      close();
      run?.();
    } else close();
  };
  // 文件改了（例如繼續打字）就把開頭的位置跟著移
  const track = editor.on.bind(editor);
  const onTx = ({ transaction }: { transaction: { mapping: { map(p: number): number } } }) => {
    start = transaction.mapping.map(start);
  };
  track("transaction", onTx);
  const down = (e: PointerEvent) => !box.contains(e.target as Node) && close();
  const close = () => {
    box.remove();
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("pointerdown", down, true);
    editor.off("transaction", onTx);
    if (closeUrlMenu === close) closeUrlMenu = null;
  };
  closeUrlMenu = close;
  draw();
  document.body.append(box);
  window.addEventListener("keydown", key, true);
  window.addEventListener("pointerdown", down, true);
}

/** 編輯器的媒體：顯示、貼上與拖檔案、網址進來 */
export const ImageEditing = (editable: boolean) =>
  Extension.create({
    name: "banyanImageEditing",
    // 比編輯器的復原鍵（1000）早，先排好整理，再交給它復原
    priority: 1010,
    addKeyboardShortcuts() {
      // 讓原本的復原照常處理（回傳 false），之後再整理剛加的媒體
      const later = () => {
        const store = mediaHub()?.store;
        if (!store || !freshMedia.size) return false;
        const before = usedFresh(store);
        setTimeout(() => settleFresh(store, before), 0);
        return false;
      };
      return { "Mod-z": later, "Mod-Shift-z": later, "Mod-y": later };
    },
    addProseMirrorPlugins() {
      const editor = this.editor;
      const add = async (files: File[], at?: number) => {
        const toast = (msg: string) => mediaNav.toast(msg);
        const r = await addFiles(files, (msg, _, opts) => opts?.icon === "error" && toast(msg));
        if (r) rememberFresh(r.media, r.fresh);
        if (r?.ids.length && !editor.isDestroyed) insertImages(editor, r.ids, at);
      };
      return [
        new Plugin({
          props: {
            nodeViews: {
              [IMAGE]: (node, view, getPos) => new ImageView(node, view, getPos, editable),
            },
            handlePaste(view, event) {
              if (!editable || !view.state.schema.nodes[IMAGE]) return false;
              const files = filesOf(event.clipboardData);
              if (!files.length) {
                // 在空行貼上一個網址
                const { selection } = view.state;
                const $from = selection.$from;
                const text = event.clipboardData?.getData("text/plain").trim() ?? "";
                const url = text && !/\s/.test(text) ? urlOf(event.clipboardData) : null;
                if (!url || !selection.empty || $from.parent.type.name !== "paragraph" || $from.parent.content.size !== 0) return false;
                event.preventDefault();
                pasteUrlMenu(editor, url, selection.from);
                return true;
              }
              event.preventDefault();
              void add(files);
              return true;
            },
            handleDrop(view, event) {
              if (!editable || !view.state.schema.nodes[IMAGE]) return false;
              const files = filesOf(event.dataTransfer);
              const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
              if (!files.length) {
                // 從瀏覽器拖網址、分頁進來：變成書籤（影片平台變成嵌入影片）
                const types = [...(event.dataTransfer?.types ?? [])];
                if (!types.includes("text/uri-list")) return false;
                const url = urlOf(event.dataTransfer);
                if (!url) return false;
                event.preventDefault();
                void addUrl(url, (msg) => mediaNav.toast(msg)).then((r) => {
                  if (!r?.ids.length || editor.isDestroyed) return;
                  rememberFresh(r.media, r.fresh);
                  insertImages(editor, r.ids, hit?.pos);
                });
                return true;
              }
              event.preventDefault();
              void add(files, hit?.pos);
              return true;
            },
          },
        }),
      ];
    },
  });
