// 表格加減欄列、改欄寬列高（設計圖 96c）。合併格：切到的變大，刪掉的變小。
import { attr, child, el, els, path as down, setChild, textOf, withAttrs, withKids, type El } from "../xml";
import type { Area, Axis } from "../tables";
import { PX, readBox, setBox } from "./file";

export type { Axis };
export const tableOf = (e: El | undefined) => down(e, "a:graphic", "a:graphicData", "a:tbl");
const rowsOf = (t: El) => els(t, "a:tr");
const colsOf = (t: El) => els(child(t, "a:tblGrid"), "a:gridCol");
const merged = (c: El, k: "hMerge" | "vMerge") => ["1", "true"].includes(attr(c, k) ?? "");
const span = (c: El, k: "gridSpan" | "rowSpan") => Number(attr(c, k) ?? 1);

/** 換掉格子與欄寬、列高；外框跟著 */
function rebuild(e: El, cells: El[][], cols: El[], rows: El[]): El {
  const graphic = child(e, "a:graphic")!;
  const data = child(graphic, "a:graphicData")!;
  const t = child(data, "a:tbl")!;
  const trs = rows.map((r, y) => withKids(r, [...cells[y], ...els(r).filter((k) => k.name !== "a:tc")]));
  const head = els(t).filter((k) => k.name !== "a:tr");
  const next = withKids(t, [...head.map((k) => (k.name === "a:tblGrid" ? withKids(k, cols) : k)), ...trs]);
  const b = readBox(child(e, "p:xfrm")) ?? { x: 0, y: 0, w: 0, h: 0 };
  const sum = (list: El[], k: string) => list.reduce((n, x) => n + Number(attr(x, k) ?? 0), 0) / PX;
  return setBox(setChild(e, "a:graphic", setChild(graphic, "a:graphicData", setChild(data, "a:tbl", next))), { x: b.x, y: b.y, w: sum(cols, "w"), h: sum(rows, "h") });
}
/** 新的格子：樣式照旁邊的，沒有字；字的格式留在段落裡 */
function emptied(c: El): El {
  const tx = child(c, "a:txBody");
  const p = els(tx, "a:p")[0];
  const rpr = child(els(p, "a:r")[0], "a:rPr") ?? child(p, "a:endParaRPr");
  const next = el("a:p", {}, [child(p, "a:pPr"), rpr && { ...rpr, name: "a:endParaRPr", raw: undefined }]);
  return tx ? setChild(c, "a:txBody", withKids(tx, [...els(tx).filter((k) => k.name !== "a:p"), next])) : c;
}
const FREE = { gridSpan: null, rowSpan: null, hMerge: null, vMerge: null };
/** 欄、列的 id（extLst）不能重複 */
const bare = (x: El) => withKids(x, x.kids.filter((k) => typeof k === "string" || k.name !== "a:extLst"));
const K = { col: { merge: "hMerge", span: "gridSpan" }, row: { merge: "vMerge", span: "rowSpan" } } as const;

/** 沿著這個方向的一排格子裡，加一格在 at 前面 */
function insertIn(line: El[], at: number, like: number, axis: Axis, copy: boolean): El[] {
  const { merge, span: key } = K[axis];
  const cross = K[axis === "col" ? "row" : "col"];
  const next = [...line];
  if (line[at] && merged(line[at], merge)) {
    // 在合併格中間：合併格多佔一格
    let o = at;
    while (o > 0 && merged(line[o], merge)) o--;
    next[o] = withAttrs(line[o], { [key]: span(line[o], key) + 1 });
    next.splice(at, 0, withAttrs(emptied(line[at]), { ...FREE, [merge]: 1, [cross.merge]: merged(line[at], cross.merge) ? 1 : null, [cross.span]: attr(line[at], cross.span) }));
    return next;
  }
  let from = like;
  while (copy && from > 0 && merged(line[from], merge)) from--;
  next.splice(at, 0, withAttrs(copy ? line[from] : emptied(line[from]), FREE));
  return next;
}
/** 拿掉第 at 格 */
function removeFrom(line: El[], at: number, axis: Axis): El[] {
  const { merge, span: key } = K[axis];
  const next = [...line];
  const n = span(line[at], key);
  const set = (c: El, v: number) => withAttrs(c, { [key]: v > 1 ? v : null });
  if (merged(line[at], merge)) {
    let o = at;
    while (o > 0 && merged(line[o], merge)) o--;
    next[o] = set(line[o], span(line[o], key) - 1);
  } else if (n > 1 && line[at + 1]) next[at + 1] = set(line[at], n - 1);
  next.splice(at, 1);
  return next;
}
const flip = (g: El[][]): El[][] => (g[0] ?? []).map((_, x) => g.map((r) => r[x]));
function edit(e: El, axis: Axis, line: (l: El[]) => El[], sizes: (l: El[]) => El[], max?: number): El {
  const t = tableOf(e)!;
  const rows = rowsOf(t);
  const grid = rows.map((r) => els(r, "a:tc"));
  const cells = axis === "col" ? grid.map(line) : flip(flip(grid).map(line));
  let cols = axis === "col" ? sizes(colsOf(t)) : colsOf(t);
  const total = cols.reduce((n, c) => n + Number(attr(c, "w") ?? 0), 0);
  // 超出投影片：每一欄一起變窄
  if (max && total > max * PX) cols = cols.map((c) => withAttrs(c, { w: Math.floor((Number(attr(c, "w")) * max * PX) / total) }));
  return rebuild(e, cells, cols, axis === "row" ? sizes(rows) : rows);
}

/** 在第 at 個前面加一欄、一列。like：照哪一個的樣式；copy：連內容一起；max：表格最寬多少 */
export const insertLine = (e: El, axis: Axis, at: number, like: number, copy = false, max?: number): El =>
  edit(e, axis, (l) => insertIn(l, at, like, axis, copy), (l) => [...l.slice(0, at), bare(l[like]), ...l.slice(at)], max);
/** 刪掉一欄、一列；是最後一個就回傳 null（整個表格不要了） */
export function removeLine(e: El, axis: Axis, at: number): El | null {
  if (countOf(e, axis) < 2) return null;
  return edit(e, axis, (l) => removeFrom(l, at, axis), (l) => l.filter((_, i) => i !== at));
}
export const countOf = (e: El, axis: Axis) => (axis === "col" ? colsOf(tableOf(e)!) : rowsOf(tableOf(e)!)).length;
export const sizesOf = (e: El, axis: Axis) => (axis === "col" ? colsOf(tableOf(e)!) : rowsOf(tableOf(e)!)).map((x) => Number(attr(x, axis === "col" ? "w" : "h") ?? 0) / PX);
/** 每一欄寬、每一列高 */
export const setSizes = (e: El, axis: Axis, sizes: number[]): El =>
  edit(e, axis, (l) => l, (l) => l.map((x, i) => withAttrs(x, { [axis === "col" ? "w" : "h"]: Math.round(sizes[i] * PX) })));

// ---------- 好幾欄、好幾列 ----------

export const insertLines = (e: El, axis: Axis, at: number, n: number, like: number, max?: number): El =>
  Array.from({ length: n }).reduce<El>((x, _, i) => insertLine(x, axis, at, like >= at ? like + i : like, false, max), e);
/** 再製 a 到 b（不含），放在後面 */
export const copyLines = (e: El, axis: Axis, a: number, b: number, max?: number): El =>
  Array.from({ length: b - a }).reduce<El>((x, _, i) => insertLine(x, axis, b + i, a + i, true, max), e);
export const removeLines = (e: El, axis: Axis, a: number, b: number): El | null =>
  Array.from({ length: b - a }).reduce<El | null>((x) => x && removeLine(x, axis, a), e);
const gridOf = (e: El) => rowsOf(tableOf(e)!).map((r) => els(r, "a:tc"));
/** 這條線會切開合併的格子 */
export function cuts(e: El, axis: Axis, at: number): boolean {
  const g = gridOf(e);
  return at > 0 && at < countOf(e, axis) && (axis === "col" ? g : flip(g)).some((l) => !!l[at] && merged(l[at], K[axis].merge));
}
/** 把 a 到 b（不含）搬到第 at 個前面 */
export function moveLines(e: El, axis: Axis, a: number, b: number, at: number): El {
  if ((at >= a && at <= b) || [a, b, at].some((x) => cuts(e, axis, x))) return e;
  const go = (l: El[]) => [...l.slice(0, Math.min(a, at)), ...(at < a ? [...l.slice(a, b), ...l.slice(at, a)] : [...l.slice(b, at), ...l.slice(a, b)]), ...l.slice(Math.max(b, at))];
  return edit(e, axis, go, go);
}

// ---------- 合併 ----------

interface Cell {
  y: number;
  x: number;
  rs: number;
  cs: number;
  tc: El;
}
/** 看得到的格子 */
export const cellsOf = (e: El): Cell[] =>
  gridOf(e).flatMap((r, y) => r.flatMap((tc, x) => (merged(tc, "hMerge") || merged(tc, "vMerge") ? [] : [{ y, x, rs: span(tc, "rowSpan"), cs: span(tc, "gridSpan"), tc }])));
const touches = (c: Cell, a: Area) => c.y < a.b && c.y + c.rs > a.t && c.x < a.r && c.x + c.cs > a.l;
/** 碰到的合併格整個算進來 */
export function wholeArea(e: El, a: Area): Area {
  const next = cellsOf(e).filter((c) => touches(c, a)).reduce((r, c) => ({ t: Math.min(r.t, c.y), l: Math.min(r.l, c.x), b: Math.max(r.b, c.y + c.rs), r: Math.max(r.r, c.x + c.cs) }), a);
  return next.t === a.t && next.l === a.l && next.b === a.b && next.r === a.r ? a : wholeArea(e, next);
}
const remap = (e: El, f: (tc: El, y: number, x: number) => El): El => rebuild(e, gridOf(e).map((r, y) => r.map((tc, x) => f(tc, y, x))), colsOf(tableOf(e)!), rowsOf(tableOf(e)!));
const parasOf = (tc: El) => els(child(tc, "a:txBody"), "a:p");
/** 合成一格：字全部留著，一格一段，空的不算 */
export function mergeCells(e: El, area: Area): El {
  const a = wholeArea(e, area);
  const [rs, cs] = [a.b - a.t, a.r - a.l];
  if (rs * cs < 2) return e;
  const full = cellsOf(e).filter((c) => touches(c, a)).flatMap((c) => (textOf(child(c.tc, "a:txBody") ?? "").trim() ? parasOf(c.tc) : []));
  return remap(e, (tc, y, x) => {
    if (y < a.t || y >= a.b || x < a.l || x >= a.r) return tc;
    const [top, left] = [y === a.t, x === a.l];
    const next = withAttrs(top && left ? tc : emptied(tc), { gridSpan: left && cs > 1 ? cs : null, rowSpan: top && rs > 1 ? rs : null, hMerge: left ? null : 1, vMerge: top ? null : 1 });
    const tx = child(next, "a:txBody");
    return top && left && full.length && tx ? setChild(next, "a:txBody", withKids(tx, [...els(tx).filter((k) => k.name !== "a:p"), ...full])) : next;
  });
}
export const hasMerged = (e: El, area: Area) => cellsOf(e).some((c) => c.rs * c.cs > 1 && touches(c, area));
/** 取消合併：字留在左上角 */
export function splitCells(e: El, area: Area): El {
  const list = cellsOf(e).filter((c) => c.rs * c.cs > 1 && touches(c, area));
  return remap(e, (tc, y, x) => {
    const c = list.find((c) => y >= c.y && y < c.y + c.rs && x >= c.x && x < c.x + c.cs);
    return c ? withAttrs(c.y === y && c.x === x ? tc : emptied(c.tc), FREE) : tc;
  });
}
export const clearCells = (e: El, a: Area): El => remap(e, (tc, y, x) => (y >= a.t && y < a.b && x >= a.l && x < a.r ? emptied(tc) : tc));
/** 從最後面往前數，有幾欄、幾列是空的（至少留一個） */
export function spare(e: El, axis: Axis): number {
  const g = gridOf(e);
  const lines = axis === "col" ? flip(g) : g;
  let n = 0;
  while (n < lines.length - 1 && lines[lines.length - 1 - n].every((tc) => !textOf(child(tc, "a:txBody") ?? "").trim() && !merged(tc, "hMerge") && !merged(tc, "vMerge"))) n++;
  return n;
}

/** 下一格、上一格（跳過被合併的）；沒有了回傳 null */
export function nextCell(e: El, cell: string, by: 1 | -1): string | null {
  const grid = rowsOf(tableOf(e)!).map((r) => els(r, "a:tc"));
  let [y, x] = cell.split(",").map(Number);
  for (;;) {
    x += by;
    if (x < 0 || x >= grid[y].length) {
      y += by;
      if (!grid[y]) return null;
      x = by > 0 ? 0 : grid[y].length - 1;
    }
    const c = grid[y][x];
    if (c && !merged(c, "hMerge") && !merged(c, "vMerge")) return `${y},${x}`;
  }
}
