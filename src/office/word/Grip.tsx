// 段落左邊的 ⋮⋮（設計圖 93b）：在檔案裡拖是搬段落，拖到白板上變成一張新卡片；點一下是選單。
import type { JSONContent } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { TextSelection, type Command } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { mediaHub } from "../../media/hub";
import { ContextMenu, type CtxItem } from "../../ui/ContextMenu";
import { Icon } from "../../ui/Icon";
import { fromWord } from "./cards";
import { quoteId, turn as toKind, type Kind } from "./blocks";
import type { WordFile } from "./file";
import { plans } from "./pages";
import { withoutSect } from "./styles";

export interface BlockAt {
  pos: number;
  node: PMNode;
  /** 在這一頁上的部分，視窗座標 */
  r: { left: number; right: number; top: number; bottom: number };
}
export interface DropAt {
  pos: number;
  line: { x: number; y: number; w: number; h: number };
}

/** 游標所在那張紙上的段落（外層的，表格算一個） */
export function blocksOn(root: HTMLElement, v: EditorView, x: number, y: number): { list: BlockAt[]; section: number } | null {
  const paper = [...root.querySelectorAll<HTMLElement>(".wd-paper")].find((p) => {
    const r = p.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  });
  if (!paper) return null;
  const page = paper.getBoundingClientRect();
  const i = Number(paper.dataset.at!.split("/")[0]);
  const s = v.state.doc.maybeChild(i);
  if (!s) return null;
  let start = 1;
  for (let k = 0; k < i; k++) start += v.state.doc.child(k).nodeSize;
  const list: BlockAt[] = [];
  const plan = plans.get(v)?.[i]?.plan;
  if (plan) {
    const z = page.width / paper.offsetWidth || 1;
    const no = Number(paper.dataset.at!.split("/")[1]);
    const at = (p: (typeof plan.pieces)[number]) => ({ left: page.left + p.x * z, right: page.left + (p.x + p.w) * z, top: page.top + p.y * z, bottom: page.top + (p.y + p.h) * z });
    const here = plan.pieces.filter((p) => p.page === no && p.k < s.childCount).map((p) => ({ k: p.k, r: at(p) }));
    // 先看左右：同一欄的空白處算那一欄
    const far = (r: BlockAt["r"]) => Math.max(r.top - y, y - r.bottom, 0) + Math.max(r.left - x, x - r.right, 0) * 4;
    const near = here.reduce<(typeof here)[number] | null>((a, b) => (!a || far(b.r) < far(a.r) ? b : a), null);
    for (const b of here) {
      if (near && Math.abs(b.r.left - near.r.left) < 2 && Math.abs(b.r.right - near.r.right) < 2) list.push({ pos: start + offsetOf(s, b.k), node: s.child(b.k), r: b.r });
    }
    return { list, section: i };
  }
  s.forEach((node, offset) => {
    const d = v.nodeDOM(start + offset);
    if (!(d instanceof HTMLElement)) return;
    for (const b of d.getClientRects()) {
      const mid = (b.left + b.right) / 2;
      const top = Math.max(b.top, page.top);
      const bottom = Math.min(b.bottom, page.bottom);
      if (mid >= page.left && mid <= page.right && bottom - top > 0.5) return void list.push({ pos: start + offset, node, r: { left: b.left, right: b.right, top, bottom } });
    }
  });
  return { list, section: i };
}
const offsetOf = (s: PMNode, k: number) => {
  let n = 0;
  for (let i = 0; i < k; i++) n += s.child(i).nodeSize;
  return n;
};
const hasSect = (f: WordFile, n: PMNode) => withoutSect(f.look.styles, n.attrs.ppr ?? null) !== (n.attrs.ppr ?? null);

/** 多欄的列：游標放到點的那一欄最近的字（移過位置的字瀏覽器會算錯）。不是多欄、或點在表格、圖片上的是 null */
export function nearText(root: HTMLElement, v: EditorView, x: number, y: number): number | null {
  const t = document.elementFromPoint(x, y);
  if (t && v.dom.contains(t) && t.closest("table, img, [contenteditable=false]")) return null;
  const on = blocksOn(root, v, x, y);
  if (!on?.list.length || !plans.get(v)?.[on.section]?.plan) return null;
  const far = (b: BlockAt) => Math.max(b.r.top - y, y - b.r.bottom, 0);
  const { pos, node, r } = on.list.reduce((a, b) => (far(b) < far(a) ? b : a));
  if (!node.isTextblock) return v.posAtCoords({ left: Math.min(r.right - 2, Math.max(r.left + 2, x)), top: Math.min(r.bottom - 2, Math.max(r.top + 2, y)) })?.pos ?? pos;
  // 這一部分裡，同一行離 x 最近的
  const line = Math.min(r.bottom - 1, Math.max(r.top + 1, y));
  let best = pos + 1;
  let least = Infinity;
  // 最後是換欄、換頁：放在它前面，打的字才留在這一欄
  const end = pos + node.nodeSize - (node.lastChild?.type.name === "br" && node.lastChild.attrs.kind ? 2 : 1);
  for (let p = pos + 1; p <= end; p++) {
    // 換行的地方有兩個位置：上一行的行尾、下一行的行首
    for (const side of p === end ? [-1] : [1, -1]) {
      const c = v.coordsAtPos(p, side);
      if (c.left < r.left - 2 || c.left > r.right + 2) continue;
      const d = Math.max(c.top - line, line - c.bottom, 0) * 1000 + Math.abs(c.left - x);
      if (d < least) [best, least] = [p, d];
    }
  }
  return best;
}

/** 放在這裡的話插在哪個位置，線畫在哪裡 */
export function dropSpot(root: HTMLElement, v: EditorView, f: WordFile, x: number, y: number): DropAt | null {
  const list = blocksOn(root, v, x, y)?.list;
  if (!list?.length) return null;
  let k = list.findIndex(({ r }) => y < (r.top + r.bottom) / 2);
  if (k < 0) k = list.length;
  // 分節的記號在一節最後一段上：不能放在它後面
  if (k && hasSect(f, list[k - 1].node)) k--;
  const above = list[k - 1];
  const next = list[k];
  const at = !above ? next.r.top - 3 : !next ? above.r.bottom + 3 : (above.r.bottom + next.r.top) / 2;
  const left = Math.min(...list.map((b) => b.r.left));
  const right = Math.max(...list.map((b) => b.r.right));
  return { pos: next ? next.pos : above.pos + above.node.nodeSize, line: { x: left, y: at, w: right - left, h: 0 } };
}

/** 拿掉一段；一列只剩它就留一個空的段落（分節的記號也留著） */
function cut(f: WordFile, v: EditorView, pos: number) {
  const tr = v.state.tr;
  const node = tr.doc.nodeAt(pos)!;
  const $p = tr.doc.resolve(pos);
  const blank = (ppr: string | null = null) => v.state.schema.nodes.paragraph.create({ ppr });
  if (hasSect(f, node)) tr.replaceWith(pos, pos + node.nodeSize, blank(node.attrs.ppr));
  else if ($p.parent.childCount > 1) tr.delete(pos, pos + node.nodeSize);
  else if (tr.doc.childCount > 1) tr.delete($p.before(), $p.after());
  else tr.replaceWith(pos, pos + node.nodeSize, blank());
  return tr;
}
const loose = (f: WordFile, n: PMNode): PMNode => (hasSect(f, n) ? n.type.create({ ...n.attrs, src: null, ppr: withoutSect(f.look.styles, n.attrs.ppr) }, n.content) : n);

export function moveBlock(v: EditorView, f: WordFile, from: number, to: number) {
  const node = v.state.doc.nodeAt(from)!;
  if (to === from || to === from + node.nodeSize) return;
  const tr = cut(f, v, from);
  const at = tr.mapping.map(to, to > from ? 1 : -1);
  tr.insert(at, loose(f, node));
  v.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1))));
}

/** 再製的不帶註解 */
const bare = (n: PMNode): PMNode => {
  if (n.isInline) return n.mark(n.marks.filter((m) => m.type.name !== "comment"));
  const kids: PMNode[] = [];
  n.forEach((k) => void (String(k.attrs.kind ?? "").startsWith("cref-") || kids.push(bare(k))));
  return n.copy(Fragment.from(kids));
};

/** 這一段的右鍵選單 */
function menuOf(v: EditorView, f: WordFile, b: BlockAt, onNote?: (from: number, to: number) => void): CtxItem[] {
  const { styles } = f.look;
  const on = (c: Command) => () => {
    v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(b.pos + 1))));
    c(v.state, v.dispatch, v);
    v.focus();
  };
  const item = (label: string, icon: CtxItem["icon"], kind: Kind): CtxItem => ({ label, icon, onSelect: on(toKind(f, kind)) });
  const turn: CtxItem[] =
    b.node.type.name !== "paragraph"
      ? []
      : [
          item("文字", "text", "text"),
          ...([1, 2, 3] as const).filter((n) => styles.headingId(n)).map((n) => item(`標題 ${n}`, `h${n}`, `h${n}`)),
          item("項目清單", "listUl", "bullet"),
          item("編號清單", "listOl", "number"),
          item("待辦清單", "checkbox", "todo"),
          ...(quoteId(styles) ? [item("引用", "quote", "quote")] : []),
          item("程式碼", "code", "code"),
        ];
  // 選了這一段裡的字就只框那些字
  const { from, to } = v.state.selection;
  const end = b.pos + b.node.nodeSize;
  const part = from < to && from > b.pos && to < end;
  const note: CtxItem[] = onNote && b.node.type.name !== "opaque" && b.node.type.name !== "frame" ? [{ label: "加註解", icon: "comment", sep: turn.length > 0, onSelect: () => (part ? onNote(from, to) : onNote(b.pos + 1, end - 1)) }] : [];
  return [
    ...turn,
    ...note,
    {
      label: "再製",
      icon: "copy",
      sep: turn.length > 0 && !note.length,
      onSelect: () => {
        const n = bare(loose(f, b.node));
        const at = hasSect(f, b.node) ? b.pos : b.pos + b.node.nodeSize;
        v.dispatch(v.state.tr.insert(at, n.type.create({ ...n.attrs, src: null, ...(n.type.name === "paragraph" && { pre: "", post: "" }) }, n.content)));
        v.focus();
      },
    },
    { label: "刪除", icon: "trash", danger: true, onSelect: () => (v.dispatch(cut(f, v, b.pos)), v.focus()) },
  ];
}

interface Carry {
  /** 會放下的位置；null 是沒有 */
  line(l: DropAt["line"] | null): void;
  out?(blocks: JSONContent[], x: number, y: number): void;
  /** moved：有沒有拖動；ok：正常放開，不是按 Esc */
  end?(moved: boolean, ok: boolean): void;
}
/** 拖著一段走：放在別的段落之間，或放到白板上 */
export function carryBlock(root: HTMLElement, view: EditorView, file: WordFile, pos: number, e: { clientX: number; clientY: number }, go: Carry) {
  const node = view.state.doc.nodeAt(pos)!;
  const start = { x: e.clientX, y: e.clientY };
  let ghost: HTMLElement | null = null;
  let to: DropAt | null = null;
  let out = false;
  const mv = (m: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(m.clientX - start.x, m.clientY - start.y) < 4) return;
      const d = view.nodeDOM(pos) as HTMLElement;
      ghost = document.createElement("div");
      ghost.className = "block-ghost wd-ghost";
      ghost.style.width = `${d.offsetWidth}px`;
      const copy = d.cloneNode(true) as HTMLElement;
      copy.querySelectorAll(".wd-gap").forEach((g) => g.remove());
      ghost.append(copy);
      document.body.append(ghost);
      document.body.classList.add("block-dragging");
    }
    m.preventDefault();
    const z = root.getBoundingClientRect().width / root.offsetWidth || 1;
    ghost.style.transform = `translate(${m.clientX + 8}px, ${m.clientY - 12 * z}px) scale(${z})`;
    const r = root.getBoundingClientRect();
    out = m.clientX < r.left || m.clientX > r.right || m.clientY < r.top || m.clientY > r.bottom;
    to = out ? null : dropSpot(root, view, file, m.clientX, m.clientY);
    go.line(to?.line ?? null);
  };
  const end = (m: Event) => {
    window.removeEventListener("pointermove", mv, true);
    window.removeEventListener("pointerup", end, true);
    window.removeEventListener("pointercancel", end, true);
    window.removeEventListener("keydown", esc, true);
    document.body.classList.remove("block-dragging");
    const moved = !!ghost;
    ghost?.remove();
    go.line(null);
    go.end?.(moved, m.type === "pointerup");
    // 拖曳途中內容換了：不動
    if (!moved || m.type !== "pointerup" || view.isDestroyed || view.state.doc.nodeAt(pos) !== node) return;
    if (to) {
      moveBlock(view, file, pos, to.pos);
      view.focus();
    } else if (out && go.out) {
      const { clientX: x, clientY: y } = m as PointerEvent;
      const add = async (blob: Blob) => (await mediaHub()?.add([{ blob }]))?.ids[0] ?? null;
      void fromWord(file, node, add).then((blocks) => blocks.length && go.out!(blocks, x, y));
    }
  };
  const esc = (k: KeyboardEvent) => {
    if (k.key !== "Escape") return;
    k.preventDefault();
    k.stopPropagation();
    end(new Event("pointercancel"));
  };
  window.addEventListener("pointermove", mv, true);
  window.addEventListener("pointerup", end, true);
  window.addEventListener("pointercancel", end, true);
  window.addEventListener("keydown", esc, true);
}

export function Grip({ root, view, file, onOut, onNote }: { root: HTMLElement; view: EditorView; file: WordFile; onOut?(blocks: JSONContent[], x: number, y: number): void; onNote?(from: number, to: number): void }) {
  const [hover, setHover] = useState<BlockAt | null>(null);
  const [line, setLine] = useState<DropAt["line"] | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: CtxItem[] } | null>(null);
  const busy = useRef(false);
  busy.current = !!menu || busy.current;

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (busy.current || e.buttons || view.isDestroyed) return;
      const t = e.target as Element;
      if (t.closest?.(".wd-grip")) return;
      if (!root.contains(t)) return setHover(null);
      // 參考文獻是自動產生的，不能一篇一篇搬
      const b = blocksOn(root, view, e.clientX, e.clientY)?.list.find(({ node, r }) => (node.attrs.bib ?? null) === null && e.clientY >= r.top - 2 && e.clientY <= r.bottom + 2) ?? null;
      // 游標在表格裡：左上角的圓圈代替 ⋮⋮
      const { from } = view.state.selection;
      if (b?.node.type.name === "table" && from > b.pos && from < b.pos + b.node.nodeSize) return setHover(null);
      setHover((h) => (h && b && h.node === b.node && h.pos === b.pos && h.r.top === b.r.top && h.r.left === b.r.left ? h : b));
    };
    const hide = () => !busy.current && setHover(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("keydown", hide, true);
    window.addEventListener("wheel", hide, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("keydown", hide, true);
      window.removeEventListener("wheel", hide, true);
    };
  }, [root, view]);

  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const b = hover;
    if (!b || e.button !== 0 || menu) return;
    const grip = e.currentTarget.getBoundingClientRect();
    busy.current = true;
    carryBlock(root, view, file, b.pos, e, {
      line: setLine,
      out: onOut,
      end: (moved, ok) => {
        busy.current = false;
        if (moved) setHover(null);
        else if (ok) setMenu({ x: grip.left, y: grip.bottom + 4, items: menuOf(view, file, b, onNote) });
      },
    });
  };

  return createPortal(
    <div style={{ display: "contents" }} onPointerDown={(e) => e.stopPropagation()}>
      {hover && !line && (
        <div className="block-handles wd-grip" style={{ left: hover.r.left - 4, top: Math.min(hover.r.top + 12, (hover.r.top + hover.r.bottom) / 2) }} onDoubleClick={(e) => e.stopPropagation()}>
          <button className={`block-btn grip${menu ? " on" : ""}`} title="拖曳移動／點擊開啟選單" onPointerDown={down}>
            <Icon name="grip" size={18} />
          </button>
        </div>
      )}
      {line && <div className="block-drop" style={{ left: line.x, top: line.y - 1, width: line.w }} />}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          onClose={() => {
            busy.current = false;
            setMenu(null);
            setHover(null);
          }}
        />
      )}
    </div>,
    document.body,
  );
}
