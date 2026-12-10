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
  listBlocks,
  moveBlock,
  type Block,
  type BlockKind,
} from "./blocks";
import { blockUiKey, slashKey, type SlashKeys, type TriggerState } from "./blockUi";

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

export function filterKinds(query: string): Kind[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, "");
  if (!q) return SLASH_KINDS;
  return SLASH_KINDS.filter((k) => k.label.replace(/\s+/g, "").toLowerCase().includes(q) || k.alias.some((a) => a.startsWith(q)));
}

function Glyph({ k }: { k: Kind }) {
  return <span className="kind-glyph">{k.glyph}</span>;
}

// ── 版面計算 ──

const el = (view: EditorView, pos: number) => view.nodeDOM(pos) as HTMLElement | null;

/** 區塊第一行的中線與左邊（清單項目從項目符號算起） */
function blockGeom(view: EditorView, b: Block) {
  const dom = el(view, b.pos);
  if (!dom) return null;
  const rect = dom.getBoundingClientRect();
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
  const left = isItem(b.node) && dom.parentElement ? dom.parentElement.getBoundingClientRect().left : rect.left;
  return { rect, cy, left };
}

/** 滑鼠所在的區塊：垂直方向蓋住滑鼠的最裡面那一個，都沒有就找最近的 */
function blockFromY(view: EditorView, blocks: Block[], y: number): Block | null {
  let hit: Block | null = null;
  let near: Block | null = null;
  let best = Infinity;
  for (const b of blocks) {
    const dom = el(view, b.pos);
    if (!dom) continue;
    const r = dom.getBoundingClientRect();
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
function dropTarget(view: EditorView, src: Block, y: number): Drop | null {
  const doc = view.state.doc;
  const all = listBlocks(doc);
  const inside = (b: Block, p: Block) => b.pos > p.pos && b.pos < blockEnd(p);
  const content = view.dom.getBoundingClientRect();
  const geo = all.map((b, i) => {
    const dom = el(view, b.pos);
    if (!dom) return null;
    const r = dom.getBoundingClientRect();
    const next = all[i + 1];
    const nextDom = next && inside(next, b) ? el(view, next.pos) : null;
    return { b, top: r.top, own: nextDom ? nextDom.getBoundingClientRect().top : r.bottom, bottom: r.bottom, left: r.left };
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
    const top = $.before(1);
    const topDom = el(view, top);
    const r = topDom?.getBoundingClientRect();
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

export function BlockHandles({ editor }: { editor: Editor }) {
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
      setTyping(false);
      if (!editor.isEditable || view.isDestroyed) return setHover(null);
      const r = view.dom.getBoundingClientRect();
      const box = view.dom.closest(".item-card, .panel-body, .focus-scroll")?.getBoundingClientRect();
      const space = box ? r.left - box.left : 56;
      const reach = Math.min(Math.max(space, 16), 64);
      if (e.clientX < r.left - reach || e.clientX > r.right + 8 || e.clientY < r.top - 6 || e.clientY > r.bottom + 6) return setHover(null);
      const b = blockFromY(view, listBlocks(view.state.doc), e.clientY);
      const g = b && blockGeom(view, b);
      if (!b || !g) return setHover(null);
      setCompact(space < 44);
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
      target = dropTarget(view, src, y);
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

export function SlashMenu({ editor, keys }: { editor: Editor; keys: SlashKeys }) {
  const view = editor.view;
  const apply = (k: Kind, s: TriggerState) => {
    const tr = view.state.tr.delete(s.from, view.state.selection.head).setMeta(slashKey, { close: true });
    view.dispatch(tr);
    const state = view.state;
    const b = blockAt(state.selection.$from);
    if (!b) return;
    const empty = b.node.textContent === "" && (b.node.isTextblock || (isItem(b.node) && b.node.childCount === 1));
    const schema = state.schema;
    if (k.kind === "hr") {
      const t = state.tr;
      if (empty && b.node.type.name === "paragraph") {
        t.replaceWith(b.pos, blockEnd(b), [schema.nodes.horizontalRule.create(), schema.nodes.paragraph.create()]);
        t.setSelection(TextSelection.create(t.doc, b.pos + 2));
      } else {
        const top = state.doc.resolve(b.pos).depth > 0 ? state.doc.resolve(b.pos).before(1) : b.pos;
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

  const { state, items, active, setActive, pick, box } = useTriggerMenu(editor, slashKey, keys, filterKinds, apply);
  if (!state) return null;
  return createPortal(
    <div {...box}>
      {items.length ? (
        <>
          <div className="menu-label">基本區塊</div>
          {items.map((k, i) => (
            <button key={k.kind} className={i === active ? "on" : ""} onMouseEnter={() => setActive(i)} onClick={() => pick(k)}>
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
