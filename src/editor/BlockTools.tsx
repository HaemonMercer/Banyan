// 區塊把手、拖曳、區塊選單與斜線選單（spec「第二步：區塊把手、拖曳與斜線命令」，設計圖 23–23f）。
// 全部畫在 body 上（position: fixed），不會被捲動區域切掉，在白板上也不跟著縮放。
import type { Editor } from "@tiptap/core";
import { TextSelection, type PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../ui/Icon";
import {
  blockAt,
  blockEnd,
  blockKind,
  canEnterList,
  convertBlock,
  deleteBlock,
  duplicateBlock,
  firstTextPos,
  isItem,
  isList,
  isOuter,
  listBlocks,
  moveBlock,
  type Block,
  type BlockKind,
} from "./blocks";
import { blockUiKey, slashKey, type SlashKeys, type TriggerState } from "./blockUi";
import { canBreakAt, PAGE_BREAK, pageBreakAt } from "./pages";
import { IMAGE } from "./image";
import { insertImages } from "./imageUi";
import { MediaPicker } from "../media/MediaPicker";
import type { MediaKind } from "../store/model";
import { setPage } from "../store/docs";
import { filled, plain, type TemplateData } from "../store/templates";
import { useApp } from "../ui/app-state";
import { toChapters } from "./chapters";

// ── 區塊類型（斜線選單與「轉換成」共用） ──

interface Kind {
  kind: BlockKind;
  label: string;
  glyph: string;
  md: string;
  alias: string[];
}
export const KINDS: Kind[] = [
  { kind: "paragraph", label: "文字", glyph: "T", md: "", alias: ["text", "p", "paragraph", "wenzi"] },
  { kind: "h1", label: "標題 1", glyph: "H1", md: "#", alias: ["h1", "heading1", "title"] },
  { kind: "h2", label: "標題 2", glyph: "H2", md: "##", alias: ["h2", "heading2"] },
  { kind: "h3", label: "標題 3", glyph: "H3", md: "###", alias: ["h3", "heading3"] },
  { kind: "bullet", label: "項目清單", glyph: "•", md: "-", alias: ["bullet", "ul", "list"] },
  { kind: "ordered", label: "編號清單", glyph: "1.", md: "1.", alias: ["number", "ol", "ordered", "list"] },
  { kind: "task", label: "待辦清單", glyph: "☐", md: "[]", alias: ["todo", "task", "check"] },
  { kind: "quote", label: "引用", glyph: "❝", md: ">", alias: ["quote", "blockquote"] },
  { kind: "code", label: "程式碼", glyph: "</>", md: "```", alias: ["code", "codeblock"] },
];
const DIVIDER: Kind = { kind: "hr", label: "分隔線", glyph: "—", md: "---", alias: ["hr", "divider", "line", "---"] };
const SLASH_KINDS = [...KINDS, DIVIDER];
/** 文件才有（spec「換頁」） */
type SlashItem = Omit<Kind, "kind"> & { kind: BlockKind | "pageBreak" | "image" | "template"; media?: MediaKind[] };
const PAGE: SlashItem = { kind: "pageBreak", label: "換頁", glyph: "⤓", md: "⌘↵", alias: ["page", "break", "pagebreak", "huanye"] };
/** 從媒體庫選圖片（spec「卡片內文的圖片區塊」） */
const IMAGE_ITEMS: SlashItem[] = [
  { kind: "image", media: ["image"], label: "圖片", glyph: "🖼", md: "", alias: ["image", "img", "picture", "photo", "tupian"] },
  { kind: "image", media: ["video", "embed"], label: "影片", glyph: "▶", md: "", alias: ["video", "movie", "youtube", "yingpian"] },
  { kind: "image", media: ["pdf"], label: "PDF", glyph: "📄", md: "", alias: ["pdf"] },
  { kind: "image", media: ["web"], label: "網頁書籤", glyph: "🔗", md: "", alias: ["web", "bookmark", "url", "link", "wangye", "shuqian"] },
  { kind: "image", media: ["file", "audio"], label: "檔案", glyph: "📎", md: "", alias: ["file", "attachment", "audio", "dangan", "fujian"] },
];

/** 套用模板（spec「模板」）：卡片和文件才有 */
const TEMPLATE: SlashItem = { kind: "template", label: "模板", glyph: "", md: "", alias: ["template", "moban"] };

export function filterKinds(query: string, page = false, image = false, template = false): SlashItem[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, "");
  const all: SlashItem[] = [...SLASH_KINDS, ...(image ? IMAGE_ITEMS : []), ...(page ? [PAGE] : []), ...(template ? [TEMPLATE] : [])];
  if (!q) return all;
  return all.filter((k) => k.label.replace(/\s+/g, "").toLowerCase().includes(q) || k.alias.some((a) => a.startsWith(q)));
}

function Glyph({ k }: { k: { glyph: string } }) {
  return <span className="kind-glyph">{k.glyph || <Icon name="template" size={16} />}</span>;
}

// ── 版面計算 ──

const el = (view: EditorView, pos: number) => view.nodeDOM(pos) as HTMLElement | null;

/** 區塊第一行的中線與左邊（清單項目從項目符號算起） */
function blockGeom(view: EditorView, b: Block, page?: DOMRect) {
  const dom = el(view, b.pos);
  const rect = dom && rectOn(dom, page);
  if (!dom || !rect) return null;
  // 從前一頁接過來的：對齊這一頁的第一行
  if (page && dom.getClientRects()[0].top !== rect.top) {
    return { rect, cy: rect.top + Math.min(rect.height / 2, page.width / 57), left: rect.left };
  }
  const text = firstTextPos(b);
  let cy = rect.top + rect.height / 2;
  if (text != null) {
    try {
      const c = view.coordsAtPos(text);
      cy = (c.top + c.bottom) / 2;
    } catch {
      /* 版面還沒好 */
    }
  }
  const left = isItem(b.node) && dom.parentElement ? (rectOn(dom.parentElement, page)?.left ?? rect.left) : rect.left;
  return { rect, cy, left };
}

// ── 文件的頁面：一段可能跨好幾頁，每一頁的部分分開算 ──

/** 滑鼠在文件的哪一頁；不是文件是 undefined，不在任何一頁是 null */
function pageAt(view: EditorView, x: number, y: number): DOMRect | null | undefined {
  const doc = view.dom.closest(".doc-view");
  if (!doc) return undefined;
  for (const p of doc.querySelectorAll(".doc-paper")) {
    const r = p.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return r;
  }
  return null;
}

/** 區塊在這一頁的部分 */
function rectOn(dom: HTMLElement, page: DOMRect | undefined): DOMRect | null {
  if (!page) return dom.getBoundingClientRect();
  for (const r of dom.getClientRects()) {
    const cx = (r.left + r.right) / 2;
    const cy = (r.top + r.bottom) / 2;
    if (cx > page.left && cx < page.right && cy > page.top && cy < page.bottom) return r;
  }
  return null;
}

/** 這一頁內容的範圍 */
function contentOn(view: EditorView, blocks: Block[], page: DOMRect | undefined): { left: number; right: number; top: number; bottom: number } | null {
  if (!page) return view.dom.getBoundingClientRect();
  const rs = blocks.flatMap((b) => {
    const dom = el(view, b.pos);
    return (dom && rectOn(dom, page)) ?? [];
  });
  if (!rs.length) return null;
  return {
    left: Math.min(...rs.map((r) => r.left)),
    right: Math.max(...rs.map((r) => r.right)),
    top: Math.min(...rs.map((r) => r.top)),
    bottom: Math.max(...rs.map((r) => r.bottom)),
  };
}

/** 把游標放到紙上最靠近這一點的文字 */
export function caretOnPage(editor: Editor, x: number, y: number) {
  const view = editor.view;
  const page = pageAt(view, x, y);
  const blocks = page ? listBlocks(view.state.doc) : [];
  const b = page ? blockFromY(view, blocks, y, page) : null;
  const dom = b && el(view, b.pos);
  const r = dom && rectOn(dom, page!);
  if (!b || !r) return void editor.commands.focus("end", { scrollIntoView: false });
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  // 點在內容下面：放在那一段的最後
  const hit = view.posAtCoords({ left: y > r.bottom ? r.right - 1 : clamp(x, r.left + 1, r.right - 1), top: clamp(y, r.top + 3, r.bottom - 3) });
  const pos = hit?.pos ?? firstTextPos(b) ?? b.pos;
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos))));
  view.focus(); // 不能只讓 dom 拿焦點：畫面上的游標會留在舊的地方
}

/** 滑鼠所在的區塊：垂直方向蓋住滑鼠的最裡面那一個，都沒有就找最近的 */
function blockFromY(view: EditorView, blocks: Block[], y: number, page?: DOMRect): Block | null {
  let hit: Block | null = null;
  let near: Block | null = null;
  let best = Infinity;
  for (const b of blocks) {
    const dom = el(view, b.pos);
    const r = dom && rectOn(dom, page);
    if (!r) continue;
    if (y >= r.top && y < r.bottom) hit = b;
    const d = y < r.top ? r.top - y : y >= r.bottom ? y - r.bottom : 0;
    if (d < best) {
      best = d;
      near = b;
    }
  }
  return hit ?? near;
}

interface Drop {
  pos: number;
  y: number;
  left: number;
  right: number;
}

/** 拖曳時放下的位置：滑鼠在哪個區塊的上半或下半 */
function dropTarget(view: EditorView, src: Block, x: number, y: number): Drop | null {
  const on = pageAt(view, x, y);
  if (on === null) return null;
  const page = on;
  const doc = view.state.doc;
  const all = listBlocks(doc);
  const inside = (b: Block, p: Block) => b.pos > p.pos && b.pos < blockEnd(p);
  const content = contentOn(view, all, page);
  if (!content) return null;
  const geo = all.map((b, i) => {
    const dom = el(view, b.pos);
    const r = dom && rectOn(dom, page);
    if (!r) return null;
    const next = all[i + 1];
    const nextDom = next && inside(next, b) ? el(view, next.pos) : null;
    return { b, top: r.top, own: (nextDom && rectOn(nextDom, page)?.top) ?? r.bottom, bottom: r.bottom, left: r.left };
  });
  const cands = geo.filter((g): g is NonNullable<typeof g> => !!g && g.b.pos !== src.pos && !inside(g.b, src));
  if (!cands.length) return null;
  let pick = cands.filter((g) => y >= g.top && y < g.own).pop();
  if (!pick) {
    pick = cands.reduce((a, g) => {
      const d = (x: typeof g) => (y < x.top ? x.top - y : Math.max(0, y - x.bottom));
      return d(g) < d(a) ? g : a;
    });
  }
  const before = y < (pick.top + pick.own) / 2;
  let pos: number;
  let lineY: number;
  let left = pick.left;
  if (before) {
    pos = pick.b.pos;
    lineY = pick.top;
  } else {
    const child = cands.find((g) => inside(g.b, pick!.b));
    if (child) {
      pos = child.b.pos;
      lineY = pick.own;
      left = child.left;
    } else {
      pos = blockEnd(pick.b);
      lineY = pick.bottom;
    }
  }
  if (!isList(doc.resolve(pos).parent)) left = content.left;
  else if (!canEnterList(src.node)) {
    // 程式碼、引用、分隔線不能放進清單：改成放在整個清單的上面或下面
    const $ = doc.resolve(pick.b.pos);
    let d = 1;
    while (!isList($.node(d))) d++;
    const top = $.before(d);
    const topDom = el(view, top);
    const r = topDom && rectOn(topDom, page);
    pos = before ? top : top + doc.nodeAt(top)!.nodeSize;
    lineY = r ? (before ? r.top : r.bottom) : lineY;
    left = content.left;
  }
  if (pos === src.pos || pos === blockEnd(src)) return null;
  return { pos, y: lineY, left, right: content.right };
}

function scrollParent(node: HTMLElement | null): HTMLElement | null {
  for (let n = node?.parentElement; n; n = n.parentElement) {
    const s = getComputedStyle(n);
    if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight) return n;
  }
  return null;
}

// ── 把手、拖曳、區塊選單 ──

interface Hover {
  block: Block;
  cy: number;
  left: number;
}

/** 把區塊拖到編輯器外面 */
export interface DragOut {
  /** 這個位置（視窗座標）還在自己的範圍裡 */
  inside(x: number, y: number): boolean;
  /** 放在外面；回傳變成了哪張卡片，放不了是 null */
  drop(content: unknown[], x: number, y: number): string | null;
}

export function BlockHandles({ editor, dragOut }: { editor: Editor; dragOut?: DragOut }) {
  const view = editor.view;
  const [hover, setHover] = useState<Hover | null>(null);
  const [compact, setCompact] = useState(false);
  const [typing, setTyping] = useState(false);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const dragging = useRef(false);
  const last = useRef({ x: 0, y: 0 });

  // 滑鼠移動：找出滑過的區塊（範圍包含內文左邊放把手的空白）
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (dragging.current || menu) return;
      if (e.clientX === last.current.x && e.clientY === last.current.y) return;
      last.current = { x: e.clientX, y: e.clientY };
      if (e.target instanceof Element && e.target.closest(".block-handles")) return; // 縮小時把手會超出頁面
      setTyping(false);
      if (!editor.isEditable || view.isDestroyed) return setHover(null);
      const page = pageAt(view, e.clientX, e.clientY);
      if (page === null) return setHover(null);
      const blocks = listBlocks(view.state.doc);
      const r = contentOn(view, blocks, page);
      if (!r) return setHover(null);
      const box = view.dom.closest(".item-card, .panel-body, .focus-scroll")?.getBoundingClientRect() ?? page;
      const space = box ? r.left - box.left : 56;
      const reach = Math.min(Math.max(space, 16), 64);
      if (e.clientX < r.left - reach || e.clientX > r.right + 8 || e.clientY < r.top - 6 || e.clientY > r.bottom + 6) return setHover(null);
      const b = blockFromY(view, blocks, e.clientY, page);
      const g = b && blockGeom(view, b, page);
      if (!b || !g) return setHover(null);
      setCompact(!page && space < 44); // 文件縮得再小也要能按 ＋
      setHover({ block: b, cy: g.cy, left: g.left });
    };
    const hide = () => !dragging.current && setHover(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("wheel", hide, { passive: true });
    window.addEventListener("scroll", hide, true);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("wheel", hide);
      window.removeEventListener("scroll", hide, true);
    };
  }, [editor, view, menu]);

  // 打字時把手藏起來，滑鼠再動一下才出現
  useEffect(() => {
    const onUpdate = ({ transaction }: { transaction: { getMeta(k: unknown): unknown } }) => {
      if (!(transaction.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin && !dragging.current) setTyping(true);
    };
    editor.on("update", onUpdate);
    return () => {
      editor.off("update", onUpdate);
    };
  }, [editor]);

  const setMarks = (m: { dim?: number | null; selected?: number | null }) => view.dispatch(view.state.tr.setMeta(blockUiKey, m));

  const startGrip = (e: React.PointerEvent) => {
    if (!hover || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (menu) return; // 選單開著時再點一下就是關掉（點外面已經關了）
    const src = hover.block;
    const start = { x: e.clientX, y: e.clientY };
    const gripRect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    let ghost: HTMLElement | null = null;
    let target: Drop | null = null;
    let raf = 0;
    let speed = 0;
    const scroller = scrollParent(view.dom);
    const srcDom = el(view, src.pos);
    const srcRect = srcDom?.getBoundingClientRect();
    const scale = srcDom && srcRect && srcDom.offsetWidth ? srcRect.width / srcDom.offsetWidth : 1;
    const grab = { x: start.x - (srcRect?.left ?? start.x), y: start.y - (srcRect?.top ?? start.y) };

    const update = (x: number, y: number) => {
      if (ghost) ghost.style.transform = `translate(${x - grab.x}px, ${y - grab.y}px) scale(${scale})`;
      target = dragOut && !dragOut.inside(x, y) ? null : dropTarget(view, src, x, y);
      setDrop(target);
    };
    const tick = () => {
      if (!scroller || !speed) return (raf = 0);
      scroller.scrollTop += speed;
      update(last.current.x, last.current.y);
      raf = requestAnimationFrame(tick);
    };
    const move = (ev: PointerEvent) => {
      last.current = { x: ev.clientX, y: ev.clientY };
      if (!dragging.current) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
        dragging.current = true;
        document.body.classList.add("block-dragging");
        setMarks({ dim: src.pos });
        if (srcDom && srcRect) {
          ghost = document.createElement("div");
          ghost.className = "block-ghost";
          ghost.style.width = `${srcDom.offsetWidth}px`;
          // 套上編輯器的字級與樣式（不含 ProseMirror 本身的版面設定）
          const md = document.createElement("div");
          md.className = [...view.dom.classList].filter((c) => c !== "ProseMirror" && !c.startsWith("ProseMirror-")).join(" ");
          ghost.appendChild(md);
          const inner = srcDom.cloneNode(true) as HTMLElement;
          inner.classList.remove("block-dim");
          if (isItem(src.node)) {
            const list = document.createElement(srcDom.parentElement?.tagName ?? "ul");
            for (const a of srcDom.parentElement?.getAttributeNames() ?? []) list.setAttribute(a, srcDom.parentElement!.getAttribute(a)!);
            list.appendChild(inner);
            md.appendChild(list);
          } else md.appendChild(inner);
          document.body.appendChild(ghost);
        }
      }
      ev.preventDefault();
      update(ev.clientX, ev.clientY);
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        speed = ev.clientY < r.top + 40 ? -8 : ev.clientY > r.bottom - 40 ? 8 : 0;
        if (speed && !raf) raf = requestAnimationFrame(tick);
      }
    };
    const end = (ev: Event) => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      window.removeEventListener("keydown", onKey, true);
      cancelAnimationFrame(raf);
      ghost?.remove();
      document.body.classList.remove("block-dragging");
      setDrop(null);
      if (!dragging.current) {
        // 沒拖動：點一下打開區塊選單
        setMarks({ selected: src.pos });
        setMenu({ x: gripRect.left, y: gripRect.bottom + 4 });
        return;
      }
      dragging.current = false;
      const tr = view.state.tr.setMeta(blockUiKey, { dim: null });
      // 拖曳途中內容被改了：找不到原本的區塊就取消
      const now = view.state.doc.nodeAt(src.pos);
      const ok = ev.type === "pointerup" && target && now === src.node;
      const at = ok ? moveBlock(tr, src, target!.pos) : null;
      if (ev.type === "pointerup" && dragOut && now === src.node && !dragOut.inside(last.current.x, last.current.y)) {
        // 拖到外面：變成一張新卡片；原本的段落留著，來源指向那張卡片
        const body = isItem(src.node) ? src.node.content.toJSON() : [src.node.toJSON()];
        const card = dragOut.drop(body, last.current.x, last.current.y);
        if (card && isOuter(view.state.doc.resolve(src.pos).parent)) tr.setNodeAttribute(src.pos, "src", card);
      }
      if (at != null) tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1))).scrollIntoView();
      view.dispatch(tr);
      view.focus();
      setHover(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      target = null;
      end(new Event("pointercancel"));
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    window.addEventListener("keydown", onKey, true);
  };

  const addBelow = () => {
    if (!hover) return;
    const b = hover.block;
    const { state } = view;
    const tr = state.tr;
    let at: number;
    if (b.node.type.name === "paragraph" && b.node.content.size === 0) at = b.pos + 1;
    else {
      const schema = state.schema;
      const node = isItem(b.node) ? b.node.type.create(null, schema.nodes.paragraph.create()) : schema.nodes.paragraph.create();
      tr.insert(blockEnd(b), node);
      at = blockEnd(b) + (isItem(b.node) ? 2 : 1);
    }
    tr.insertText("/", at).setSelection(TextSelection.create(tr.doc, at + 1)).setMeta(slashKey, { open: at }).scrollIntoView();
    view.dispatch(tr);
    view.focus();
    setHover(null);
  };

  const closeMenu = () => {
    setMenu(null);
    if (!view.isDestroyed) setMarks({ selected: null });
  };

  const selectedPos = menu ? blockUiKey.getState(view.state)?.selected : null;
  const show = hover && !drop && (menu || !typing);
  const size = compact ? 14 : 18;
  return (
    <>
      {show &&
        createPortal(
          <div className={`block-handles${compact ? " compact" : ""}`} style={{ left: hover.left - 4, top: hover.cy }}>
            {!compact && !menu && (
              <button
                className="block-btn"
                title="新增區塊"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={addBelow}
              >
                <Icon name="plus" size={size} />
              </button>
            )}
            <button className={`block-btn grip${menu ? " on" : ""}`} title="拖曳移動／點擊開啟選單" onPointerDown={startGrip}>
              <Icon name="grip" size={size} />
            </button>
          </div>,
          document.body,
        )}
      {drop &&
        createPortal(<div className="block-drop" style={{ left: drop.left, top: drop.y - 1, width: drop.right - drop.left }} />, document.body)}
      {menu && selectedPos != null && (
        <BlockMenu editor={editor} pos={selectedPos} x={menu.x} y={menu.y} onClose={closeMenu} />
      )}
    </>
  );
}

function BlockMenu({ editor, pos, x, y, onClose }: { editor: Editor; pos: number; x: number; y: number; onClose(): void }) {
  const view = editor.view;
  const node = view.state.doc.nodeAt(pos);
  const block: Block | null = node ? { pos, node, level: 0 } : null;
  const current = block ? blockKind(view.state.doc, block) : null;
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(-1);
  const [top, setTop] = useState(y);

  const actions: { key: string; run(): void }[] = [];
  if (block && current !== "hr") for (const k of KINDS) actions.push({ key: k.kind, run: () => convertBlock(editor, block, k.kind) });
  const duplicate = () => {
    if (!block) return;
    const tr = view.state.tr;
    const at = duplicateBlock(tr, block);
    tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1)));
    view.dispatch(tr.scrollIntoView());
  };
  const remove = () => {
    if (!block) return;
    const tr = view.state.tr;
    deleteBlock(tr, block);
    view.dispatch(tr.scrollIntoView());
  };
  actions.push({ key: "dup", run: duplicate }, { key: "del", run: remove });
  const run = (i: number) => {
    const a = actions[i];
    onClose();
    a?.run();
    view.focus();
  };

  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 0;
    setTop(y + h > window.innerHeight - 8 ? Math.max(8, y - h - 28) : y);
  }, [y]);

  useEffect(() => {
    if (!block) onClose();
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => {
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === "Escape") return stop(), onClose(), view.focus();
      if (e.key === "ArrowDown") return stop(), setActive((a) => (a + 1) % actions.length);
      if (e.key === "ArrowUp") return stop(), setActive((a) => (a <= 0 ? actions.length - 1 : a - 1));
      if (e.key === "Enter" && active >= 0) return stop(), run(active);
      if (e.key === "Backspace" || e.key === "Delete") return stop(), run(actions.length - 1);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") return stop(), run(actions.length - 2);
      stop();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  });

  if (!block) return null;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const item = (key: string) => {
    const index = actions.findIndex((a) => a.key === key);
    return { className: index === active ? "on" : "", onMouseEnter: () => setActive(index), onClick: () => run(index) };
  };
  return createPortal(
    <div className="float block-menu" ref={ref} style={{ left: x, top }} onPointerDown={(e) => e.preventDefault()}>
      {current !== "hr" && (
        <>
          <div className="menu-label">轉換成</div>
          {KINDS.map((k) => (
            <button key={k.kind} {...item(k.kind)}>
              <Glyph k={k} />
              <span className="grow">{k.label}</span>
              {current === k.kind && <Icon name="check" size={16} className="check" />}
            </button>
          ))}
          <div className="menu-sep" />
        </>
      )}
      <button {...item("dup")}>
        <span className="kind-glyph">
          <Icon name="copy" size={16} />
        </span>
        <span className="grow">複製一份</span>
        <kbd>{mac ? "⌘D" : "Ctrl+D"}</kbd>
      </button>
      <button {...item("del")} className={`danger ${item("del").className}`.trim()}>
        <span className="kind-glyph">
          <Icon name="x" size={16} />
        </span>
        <span className="grow">刪除</span>
        <kbd>⌫</kbd>
      </button>
    </div>,
    document.body,
  );
}

// ── 斜線選單 ──

/** 斜線選單與 @ 選單共用：跟著編輯器的狀態打開關掉、放在觸發字元下面、鍵盤操作 */
export function useTriggerMenu<T>(
  editor: Editor,
  key: PluginKey<TriggerState | null>,
  keys: SlashKeys,
  itemsOf: (query: string) => T[],
  apply: (item: T, state: TriggerState) => void,
) {
  const view = editor.view;
  const [state, setState] = useState(() => key.getState(view.state) ?? null);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    const on = () => setState(view.isDestroyed ? null : (key.getState(view.state) ?? null));
    editor.on("transaction", on);
    return () => {
      editor.off("transaction", on);
    };
  }, [editor, view, key]);

  const items = state ? itemsOf(state.query) : [];
  useEffect(() => setActive(0), [state?.query]);

  useLayoutEffect(() => {
    if (!state) return setPlace(null);
    const c = view.coordsAtPos(state.from);
    const h = ref.current?.offsetHeight ?? 0;
    const left = Math.max(8, Math.min(c.left, window.innerWidth - (ref.current?.offsetWidth ?? 0) - 8));
    const below = c.bottom + 6;
    setPlace({ left, top: below + h > window.innerHeight - 8 ? Math.max(8, c.top - h - 6) : below });
  }, [state, items.length, view]);

  useEffect(() => {
    ref.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const close = () => view.dispatch(view.state.tr.setMeta(key, { close: true }));
  const pick = (item: T) => {
    const now = key.getState(view.state);
    if (now) apply(item, now);
  };

  keys.current = (e) => {
    if (e.isComposing) return false;
    if (e.key === "Escape") {
      // 只關選單，不讓外面收到 Esc 而離開編輯（ProseMirror 對所有 Esc 都會 preventDefault，外面不能靠 defaultPrevented 判斷）
      e.stopPropagation();
      close();
      return true;
    }
    if (!items.length) return false;
    if (e.key === "ArrowDown") return setActive((a) => (a + 1) % items.length), true;
    if (e.key === "ArrowUp") return setActive((a) => (a - 1 + items.length) % items.length), true;
    if (e.key === "Enter" || e.key === "Tab") return pick(items[Math.min(active, items.length - 1)]), true;
    return false;
  };

  const box = {
    className: "float slash-menu",
    ref,
    style: place ? { left: place.left, top: place.top } : { visibility: "hidden" as const },
    onPointerDown: (e: React.PointerEvent) => e.preventDefault(),
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
  };
  return { state, items, active, setActive, pick, close, box };
}

export function SlashMenu({ editor, keys, docId }: { editor: Editor; keys: SlashKeys; /** 卡片或文件的 id；有給才有「模板」 */ docId?: string }) {
  const view = editor.view;
  const app = useApp();
  const { store } = app;
  const kindOf = docId ? (store.cards.has(docId) ? "card" : store.docs.has(docId) ? "doc" : null) : null;
  /** 空的：整份換成模板；有內容：插在游標的位置 */
  const insertTemplate = (t: TemplateData) => {
    if (editor.isDestroyed) return;
    const { doc, selection, schema } = editor.state;
    const content = filled(t);
    let blank = !doc.textContent.trim();
    doc.descendants((n) => {
      if (n.isAtom && !n.isText) blank = false;
    });
    if (blank) {
      const json = { type: "doc", content: kindOf === "doc" ? toChapters(content) : content };
      view.dispatch(view.state.tr.replaceWith(0, doc.content.size, schema.nodeFromJSON(json).content).scrollIntoView());
      if (kindOf === "doc" && t.page) setPage(store, [docId!], t.page);
    } else {
      const nodes = plain(content).map((n) => schema.nodeFromJSON(n));
      const b = blockAt(selection.$from);
      // 清單、引用裡面的放到整塊下面
      const $at = selection.$from;
      let d = $at.depth;
      while (d > 0 && !isOuter($at.node(d - 1))) d--;
      const from = $at.before(d);
      const empty = b?.node.type.name === "paragraph" && !b.node.content.size && b.pos === from;
      const start = empty ? from : $at.after(d);
      const tr = view.state.tr.replaceWith(start, $at.after(d), nodes);
      tr.setSelection(TextSelection.near(tr.doc.resolve(start + nodes.reduce((n, x) => n + x.nodeSize, 0)), -1));
      view.dispatch(tr.scrollIntoView());
    }
    view.focus();
  };
  const apply = (k: SlashItem, s: TriggerState) => {
    const tr = view.state.tr.delete(s.from, view.state.selection.head).setMeta(slashKey, { close: true });
    view.dispatch(tr);
    if (k.kind === "image") {
      const at = view.state.selection.from;
      const c = view.coordsAtPos(at);
      return setPicker({ at, left: c.left, top: c.top, bottom: c.bottom, kinds: k.media ?? ["image"] });
    }
    if (k.kind === "template") return app.openTemplates({ kinds: [kindOf!], pick: insertTemplate });
    const state = view.state;
    const b = blockAt(state.selection.$from);
    if (!b) return;
    const empty = b.node.textContent === "" && (b.node.isTextblock || (isItem(b.node) && b.node.childCount === 1));
    const schema = state.schema;
    if (k.kind === "pageBreak") {
      const t = pageBreakAt(state);
      if (t) view.dispatch(t.scrollIntoView());
      return;
    }
    if (k.kind === "hr") {
      const t = state.tr;
      if (empty && b.node.type.name === "paragraph") {
        t.replaceWith(b.pos, blockEnd(b), [schema.nodes.horizontalRule.create(), schema.nodes.paragraph.create()]);
        t.setSelection(TextSelection.create(t.doc, b.pos + 2));
      } else {
        // 清單裡面的放到整個清單下面
        const $b = state.doc.resolve(b.pos);
        let d = $b.depth;
        while (!isOuter($b.node(d))) d--;
        const top = d < $b.depth ? $b.before(d + 1) : b.pos;
        const end = top + state.doc.nodeAt(top)!.nodeSize;
        t.insert(end, [schema.nodes.horizontalRule.create(), schema.nodes.paragraph.create()]);
        t.setSelection(TextSelection.create(t.doc, end + 2));
      }
      view.dispatch(t.scrollIntoView());
      return;
    }
    if (empty) return convertBlock(editor, b, k.kind);
    // 不是空的：在下面新增一個那種區塊
    const t = state.tr;
    const node = isItem(b.node) ? b.node.type.create(null, schema.nodes.paragraph.create()) : schema.nodes.paragraph.create();
    t.insert(blockEnd(b), node);
    const at = blockEnd(b) + (isItem(b.node) ? 2 : 1);
    t.setSelection(TextSelection.create(t.doc, at));
    view.dispatch(t.scrollIntoView());
    const nb = blockAt(view.state.selection.$from);
    if (nb) convertBlock(editor, nb, k.kind);
  };

  const [picker, setPicker] = useState<{ at: number; left: number; bottom: number; top: number; kinds: MediaKind[] } | null>(null);
  const { state, items, active, setActive, pick, box } = useTriggerMenu(
    editor,
    slashKey,
    keys,
    (q) => filterKinds(q, !!editor.schema.nodes[PAGE_BREAK] && canBreakAt(editor.state), !!editor.schema.nodes[IMAGE], !!kindOf),
    apply,
  );
  if (picker)
    return (
      <MediaPicker
        place={picker}
        kinds={picker.kinds}
        onPick={(ids) => {
          setPicker(null);
          insertImages(editor, ids, picker.at);
        }}
        onClose={() => {
          setPicker(null);
          editor.view.focus();
        }}
      />
    );
  if (!state) return null;
  return createPortal(
    <div {...box}>
      {items.length ? (
        <>
          <div className="menu-label">基本區塊</div>
          {items.map((k, i) => (
            <button key={k.label} className={i === active ? "on" : ""} onMouseEnter={() => setActive(i)} onClick={() => pick(k)}>
              <Glyph k={k} />
              <span className="grow">{k.label}</span>
              {k.md && <span className="md-hint">{k.md}</span>}
            </button>
          ))}
        </>
      ) : (
        <div className="slash-none">沒有符合的項目</div>
      )}
    </div>,
    document.body,
  );
}
