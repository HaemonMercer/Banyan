// 編輯器裡的圖片區塊（設計圖 78d）：顯示、左右把手調寬度、右上的小按鈕、貼上與拖檔案進來。
// 語法定義在 image.ts；這裡只有編輯器和唯讀顯示用得到的。
import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import { NodeSelection, Plugin } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import { addFiles, filesOf } from "../media/add";
import { mediaHub, mediaNav } from "../media/hub";
import { openLightbox } from "../media/MediaImage";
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
    if (v.state === "deleted") box.innerHTML = `${svg("imageOff", 20)}<span>圖片已刪除</span>`;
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

/** 唯讀顯示（白板上沒在編輯的卡片）：把 figure 填上圖片；回傳停止更新的函式 */
export function hydrateImages(root: HTMLElement): () => void {
  const stops: (() => void)[] = [];
  root.querySelectorAll<HTMLElement>("figure[data-media]").forEach((fig) => {
    const id = fig.dataset.media ?? "";
    const frame = document.createElement("div");
    frame.className = "image-frame media-img";
    const w = Number(fig.dataset.width);
    if (w) frame.style.width = `${w}px`;
    fig.replaceChildren(frame);
    stops.push(fillFrame(frame, id));
  });
  return () => stops.forEach((s) => s());
}

class ImageView implements NodeView {
  dom: HTMLElement;
  private frame: HTMLElement;
  private stop: () => void;
  private node: PMNode;

  constructor(
    node: PMNode,
    private view: EditorView,
    private getPos: () => number | undefined,
    editable: boolean,
  ) {
    this.node = node;
    this.dom = document.createElement("figure");
    this.dom.className = "image-block";
    this.dom.contentEditable = "false";
    this.frame = document.createElement("div");
    this.frame.className = "image-frame";
    this.dom.append(this.frame);
    if (editable) {
      for (const side of ["left", "right"] as const) {
        const h = document.createElement("span");
        h.className = `image-handle image-handle-${side}`;
        h.addEventListener("pointerdown", (e) => this.resize(e, side));
        this.frame.append(h);
      }
    }
    const bar = document.createElement("div");
    bar.className = "image-tools";
    const tools: [string, string, () => void][] = [
      ["expand", "全螢幕看", () => openLightbox(this.node.attrs.media)],
      ["image", "在媒體庫中顯示", () => mediaNav.show(this.node.attrs.media)],
      ["download", "下載", () => void mediaHub()?.download(this.node.attrs.media)],
      ...(editable ? [["x", "刪除", () => this.remove()] as [string, string, () => void]] : []),
    ];
    for (const [icon, label, run] of tools) {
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
    this.dom.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      openLightbox(this.node.attrs.media);
    });
    this.applyWidth();
    this.stop = this.fill();
  }

  private fill() {
    // 把手要留著：圖片換掉時只換裡面的圖片
    this.frame.querySelector(".image-inner")?.remove();
    const inner = document.createElement("div");
    inner.className = "image-inner media-img";
    this.frame.prepend(inner);
    return fillFrame(this.frame, this.node.attrs.media, inner);
  }

  private applyWidth() {
    const w = this.node.attrs.width as number | null;
    this.frame.style.width = w ? `${w}px` : "";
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
    const changed = node.attrs.media !== this.node.attrs.media;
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
    return !!t.closest?.(".image-handle, .image-tools");
  }
  ignoreMutation() {
    return true;
  }
  destroy() {
    this.stop();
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

/** 編輯器的圖片：顯示、貼上與拖檔案進來 */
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
              if (!files.length) return false;
              event.preventDefault();
              void add(files);
              return true;
            },
            handleDrop(view, event) {
              if (!editable || !view.state.schema.nodes[IMAGE]) return false;
              const files = filesOf(event.dataTransfer);
              if (!files.length) return false;
              event.preventDefault();
              const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
              void add(files, hit?.pos);
              return true;
            },
          },
        }),
      ];
    },
  });
