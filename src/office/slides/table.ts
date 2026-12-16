// 表格加減欄列、改欄寬列高（設計圖 96c）。合併格：切到的變大，刪掉的變小。
import { attr, child, el, els, path as down, setChild, withAttrs, withKids, type El } from "../xml";
import { PX, readBox, setBox } from "./file";

export type Axis = "col" | "row";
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
/** 一欄的寬、一列的高 */
export const sizeLine = (e: El, axis: Axis, at: number, size: number): El =>
  edit(e, axis, (l) => l, (l) => l.map((x, i) => (i === at ? withAttrs(x, { [axis === "col" ? "w" : "h"]: Math.round(Math.max(axis === "col" ? 24 : 16, size) * PX) }) : x)));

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
