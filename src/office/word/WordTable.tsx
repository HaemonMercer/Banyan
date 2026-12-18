// Word 表格外面的標頭和把手、右鍵選單（設計圖 101b、101c）。座標是整份檔案自己的。
import type { JSONContent } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ContextMenu, type CtxItem } from "../../ui/ContextMenu";
import { fitOf, gridOf, highOf, trsOf } from "../measure";
import TableFrame, { tableMenu, type FrameActs, type MenuActs, type Piece } from "../TableFrame";
import { axisOf, lineArea, sizing, type Area, type Axis, type Sizes, type TableChange } from "../tables";
import type { WordFile } from "./file";
import { carryBlock, type DropAt } from "./Grip";
import { cellsIn, cuts, hasMerged, realCols, roomOf, selectArea, spare, type Op, type Spot } from "./tableEdit";
import { cellHere, changeTable, edited, repeats, tableAt } from "./tableStyle";
import type { Node as PMNode } from "@tiptap/pm/model";

/** 同步的表格（Design/office-spec.md「同步的表格」）：左上角的標籤和選單 */
export interface SyncTag {
  text: string;
  tone: "ok" | "warn" | "lock";
  title: string;
  items: CtxItem[];
  /** 想改字、改欄列時的提示 */
  warn(): void;
}

export function tableDom(v: EditorView, pos: number): HTMLElement | null {
  const d = v.nodeDOM(pos);
  return d instanceof HTMLElement ? (d.tagName === "TABLE" ? d : d.querySelector("table")) : null;
}
const sum = (l: number[]) => l.reduce((a, b) => a + b, 0);
const maxOf = (v: EditorView, pos: number) => Math.max(roomOf(v.state.doc, pos), sum(realCols(v.state.doc, pos)));

/** 「大小」選單的動作：照畫面量到的算成每一欄、每一列多少 */
export function withSizes(v: EditorView, c: TableChange): TableChange {
  const spot = tableAt(v.state);
  const t = spot && tableDom(v, spot.pos);
  if (!spot || !t) return c;
  const sizes = sizing(c, { col: realCols(v.state.doc, spot.pos), row: highOf(t) }, spot.area, cellHere(v.state, spot), maxOf(v, spot.pos), (a, i) => fitOf(t, a, i, true));
  return sizes ? { sizes: onlyNew(sizes, highOf(t)) } : c;
}
/** 沒動到的列不寫高度：字變少時才會自己變矮 */
const onlyNew = (s: Sizes, was: number[]): Sizes => ({ ...s, ...(s.row && { row: s.row.map((h, i) => (Math.abs(h - was[i]) < 0.6 ? undefined : h)) as number[] }) });

interface Seen {
  spot: Spot;
  pieces: Piece[];
}
/** 量表格在每一頁、每一欄的那一段 */
function look(v: EditorView, host: HTMLElement): Seen | null {
  const spot = tableAt(v.state);
  const t = spot && tableDom(v, spot.pos);
  if (!spot || !t) return null;
  const box = host.getBoundingClientRect();
  const z = box.width / host.offsetWidth || 1;
  const rep = spot.map.height > 1 && repeats(spot.t.firstChild!);
  const cols = realCols(v.state.doc, spot.pos);
  const out: (Piece & { end: number })[] = [];
  trsOf(t).forEach((tr, at) => {
    // 重複的標題列在每一頁都有一塊：只算第一塊
    const rects = [...tr.getClientRects()].filter((r) => r.height > 0.5).slice(0, rep && !at ? 1 : undefined);
    for (const r of rects) {
      const [x, y, h] = [(r.left - box.left) / z, (r.top - box.top) / z, r.height / z];
      const last = out[out.length - 1];
      if (last && Math.abs(last.x - x) < 2 && Math.abs(last.end - y) < 4) {
        last.rows.push({ at, size: h });
        last.end = y + h;
      } else out.push({ x, y, cols: cols.map((w) => (w * r.width) / z / sum(cols)), rows: [{ at, size: h }], end: y + h, lift: rep && out.length ? out[0].rows[0].size : 0 });
    }
  });
  if (!out.length) return null;
  // 上面緊接著字
  const $p = v.state.doc.resolve(spot.pos);
  const above = $p.nodeBefore;
  const up = above?.textContent.trim() ? v.nodeDOM(spot.pos - above.nodeSize) : null;
  const r = up instanceof HTMLElement ? [...up.getClientRects()].pop() : null;
  const gap = r && out[0].y * z + box.top - r.bottom;
  out[0].tight = $p.depth > 1 || (!!r && gap! < 26 && gap! > -4 && r.right > box.left + out[0].x * z);
  return { spot, pieces: out };
}

/** 給 TableFrame 的標籤 */
export const tagOf = (sync: SyncTag | null, open: (x: number, y: number, items: CtxItem[]) => void) =>
  sync ? { text: sync.text, tone: sync.tone, title: sync.title, open: (x: number, y: number) => open(x, y, [{ label: sync.title, disabled: true }, ...sync.items.map((i, n) => (n ? i : { ...i, sep: true }))]) } : undefined;

export function WordTable({ root, host, view, file, tick, onOut, syncOf }: { root: HTMLElement; host: HTMLElement; view: EditorView; file: WordFile; tick: RefObject<() => void>; onOut?(blocks: JSONContent[], x: number, y: number): void; syncOf?(t: PMNode): SyncTag | null }) {
  const [seen, setSeen] = useState<Seen | null>(null);
  const [line, setLine] = useState<DropAt["line"] | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: CtxItem[] } | null>(null);
  const was = useRef("");
  const read = () => {
    if (view.isDestroyed) return;
    const next = look(view, host);
    const key = JSON.stringify([next?.pieces, next?.spot.area, next?.spot.pos]);
    if (key === was.current) return;
    was.current = key;
    setSeen(next);
  };
  // 分頁、紙張變了會重畫，這時重量
  useLayoutEffect(read);
  useEffect(() => {
    tick.current = read;
    return () => void (tick.current = () => {});
  }, [view, host]);
  const dom = seen && tableDom(view, seen.spot.pos);
  useEffect(() => {
    if (!dom) return;
    const ro = new ResizeObserver(read);
    ro.observe(dom);
    return () => ro.disconnect();
  }, [dom]);

  const spot = () => tableAt(view.state)!;
  const run = (tr: Transaction | null) => {
    if (tr && (tr.docChanged || tr.selectionSet)) view.dispatch(tr.docChanged ? closeHistory(tr) : tr);
    view.focus();
  };
  /** 同步的表格不能改欄列和字 */
  const op = (o: Op) => {
    const sync = syncOf?.(spot().t);
    if (sync) return sync.warn();
    run(edited(view.state, spot(), o));
  };
  const pick = (a: Area) => {
    const tr = view.state.tr;
    selectArea(tr, spot().pos, a);
    run(tr);
  };
  const acts: MenuActs & Pick<FrameActs, "move"> = {
    add: (axis, at, n) => op({ kind: "insert", axis, at, n }),
    copy: (axis, a, b) => op({ kind: "copy", axis, a, b }),
    drop: (axis, a, b) => op({ kind: "drop", axis, a, b }),
    move: (axis, a, b, at) => op({ kind: "move", axis, a, b, at }),
    clear: () => {},
  };
  const open = (area: Area, axis: Axis | null, x: number, y: number) => {
    const { t } = spot();
    const many = cellsIn(t).filter((c) => c.y < area.b && c.y + c.rs > area.t && c.x < area.r && c.x + c.cs > area.l).length > 1;
    const sync = syncOf?.(t);
    const items = tableMenu(area, axis, {
        ...acts,
        ...(many && { merge: () => op({ kind: "merge", area }) }),
        ...(hasMerged(t, area) && { split: () => op({ kind: "split", area }) }),
        clear: () => op({ kind: "clear", area }),
      });
    setMenu({ x, y, items: sync ? [...items.map((i) => ({ ...i, disabled: true })), ...sync.items.map((i, n) => (n ? i : { ...i, sep: true }))] : items });
  };
  const frame: FrameActs = {
    ...acts,
    pick,
    menu: open,
    size: (s, done) => {
      if (!s || !done) return;
      const t = tableDom(view, spot().pos);
      run(changeTable(view.state, file, { sizes: t ? onlyNew(s, highOf(t)) : s }));
    },
    fit: (axis, at) => {
      const { pos, map } = spot();
      const t = tableDom(view, pos);
      const s = t && sizing({ fit: true }, { col: realCols(view.state.doc, pos), row: highOf(t) }, lineArea(axis, at[0], at[at.length - 1] + 1, map.height, map.width), null, maxOf(view, pos), (a, i) => fitOf(t, a, i));
      if (s) frame.size({ [axis]: s[axis] }, true);
    },
    grab: (e) => {
      if (e.button) return;
      e.preventDefault();
      e.stopPropagation();
      const { pos, map } = spot();
      const all = () => pick({ t: 0, l: 0, b: map.height, r: map.width });
      // 格子裡的表格不能搬出來
      if (view.state.doc.resolve(pos).depth > 1) return all();
      carryBlock(root, view, file, pos, e, { line: setLine, out: onOut, end: (moved, ok) => !moved && ok && all() });
    },
    cuts: (axis, at) => cuts(spot().t, axis, at),
    spare: (axis) => spare(spot().t, axis),
    max: () => maxOf(view, spot().pos),
    texts: () => (dom ? gridOf(dom) : []),
  };

  // 在格子上按右鍵
  useEffect(() => {
    const ctx = (e: MouseEvent) => {
      const td = (e.target as Element).closest?.("td");
      if (!td || !view.dom.contains(td) || (e.target as Element).closest("[data-cmt], .wd-cite")) return;
      const at = view.posAtDOM(td, 0);
      e.preventDefault();
      e.stopPropagation();
      let s = tableAt(view.state);
      const here = (p: Spot) => {
        const $p = view.state.doc.resolve(at);
        for (let d = $p.depth; d > 2; d--) if ($p.node(d).type.name === "table_cell" && $p.before(d - 2) === p.pos) return p.map.findCell($p.before(d) - p.pos - 1);
        return null;
      };
      let r = s && here(s);
      if (s?.area && r && r.top >= s.area.t && r.bottom <= s.area.b && r.left >= s.area.l && r.right <= s.area.r) return open(s.area, axisOf(s.area, s.map.height, s.map.width), e.clientX, e.clientY);
      const pos = view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? at;
      const { from, to, empty } = view.state.selection;
      // 選了一段字就留著
      if (empty || s?.area || pos < from || pos > to) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(Math.max(at, pos)))));
      view.focus();
      s = tableAt(view.state);
      r = s && here(s);
      if (s && r) open({ t: r.top, l: r.left, b: r.bottom, r: r.right }, null, e.clientX, e.clientY);
    };
    // 右鍵不要動到已經選的格子
    const press = (e: MouseEvent) => {
      if ((e.button !== 2 && !(e.button === 0 && e.ctrlKey)) || !tableAt(view.state)?.area || !(e.target as Element).closest?.("td")) return;
      e.preventDefault();
      e.stopPropagation();
    };
    view.dom.addEventListener("contextmenu", ctx);
    view.dom.addEventListener("mousedown", press, true);
    return () => {
      view.dom.removeEventListener("contextmenu", ctx);
      view.dom.removeEventListener("mousedown", press, true);
    };
  }, [view]);

  return (
    <>
      {seen && (
        <div className="wd-table">
          <TableFrame pieces={seen.pieces} area={seen.spot.area} acts={frame} tag={tagOf(syncOf?.(seen.spot.t) ?? null, (x, y, items) => setMenu({ x, y, items }))} />
        </div>
      )}
      {createPortal(
        <div style={{ display: "contents" }} onPointerDown={(e) => e.stopPropagation()}>
          {line && <div className="block-drop" style={{ left: line.x, top: line.y - 1, width: line.w }} />}
          {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
        </div>,
        document.body,
      )}
    </>
  );
}
