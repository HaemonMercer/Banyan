// 白板表格（spec「白板表格」）的修改操作。
//
// 物件上：cols 是 Y.Map<欄 id, Y.Map{ w, order }>，rows 是 Y.Map<列 id, Y.Map{ order }>，
// cells 是 Y.Map<"列 id:欄 id", Y.XmlFragment>。換順序只改 order，內容不會跑掉。
import * as Y from "yjs";
import { itemsOf, touchBoard, toYMap, uid } from "./actions";
import { readLines, type Store } from "./doc";
import type { TableItem } from "./model";

export const COL_W = 160;
export const MIN_COL = 60;
export const MAX_COLS = 50;
export const MAX_ROWS = 200;

export type Axis = "col" | "row";
type Lines = Y.Map<Y.Map<unknown>>;

export const cellKey = (row: string, col: string) => `${row}:${col}`;

/** 格子的內容：一行一段（還沒放進文件） */
function newCell(text = ""): Y.XmlFragment {
  const f = new Y.XmlFragment();
  f.insert(0, paragraphs(text));
  return f;
}

function paragraphs(text: string): Y.XmlElement[] {
  return text.split("\n").map((line) => {
    const p = new Y.XmlElement("paragraph");
    if (line) p.insert(0, [new Y.XmlText(line)]);
    return p;
  });
}

function parts(s: Store, boardId: string, id: string) {
  const m = itemsOf(s, boardId)?.get(id);
  if (m?.get("type") !== "table") return null;
  return { cols: m.get("cols") as Lines, rows: m.get("rows") as Lines, cells: m.get("cells") as Y.Map<Y.XmlFragment> };
}

export function addTable(s: Store, boardId: string, at: { x: number; y: number }): string {
  const id = uid();
  s.transact(() => {
    const items = itemsOf(s, boardId);
    if (!items) return;
    let z = 0;
    items.forEach((m) => (z = Math.max(z, (m.get("z") as number) ?? 0)));
    const cols = new Y.Map();
    const rows = new Y.Map();
    const cells = new Y.Map();
    const colIds = [uid(), uid(), uid()];
    colIds.forEach((c, i) => cols.set(c, toYMap({ w: COL_W, order: i })));
    for (let i = 0; i < 3; i++) {
      const r = uid();
      rows.set(r, toYMap({ order: i }));
      colIds.forEach((c) => cells.set(cellKey(r, c), newCell()));
    }
    items.set(id, toYMap({ type: "table", x: at.x, y: at.y, w: COL_W * 3, h: null, color: "default", z: z + 1, headRow: true, headCol: false, cols, rows, cells }));
    touchBoard(s, boardId);
  });
  return id;
}

/** 放在第 at 個位置要用的 order；中間擠不下就先重新編號 */
function orderAt(map: Lines, at: number, skip?: string): number {
  const list = readLines(map).filter((l) => l.id !== skip);
  const a = list[at - 1]?.order;
  const b = list[at]?.order;
  if (a === undefined) return b === undefined ? 0 : b - 1;
  if (b === undefined) return a + 1;
  const mid = (a + b) / 2;
  if (mid > a && mid < b) return mid;
  list.forEach((l, i) => map.get(l.id)!.set("order", i));
  return at - 0.5;
}

/** 插入一欄或一列，回傳 id；已經到上限就是 null */
export function addLine(s: Store, boardId: string, id: string, axis: Axis, at: number): string | null {
  const t = parts(s, boardId, id);
  if (!t) return null;
  const map = axis === "col" ? t.cols : t.rows;
  if (s.readOnly || map.size >= (axis === "col" ? MAX_COLS : MAX_ROWS)) return null;
  const line = uid();
  s.transact(() => {
    const order = orderAt(map, at);
    map.set(line, toYMap(axis === "col" ? { w: COL_W, order } : { order }));
    (axis === "col" ? t.rows : t.cols).forEach((_, o) => t.cells.set(axis === "col" ? cellKey(o, line) : cellKey(line, o), newCell()));
    touchBoard(s, boardId);
  });
  return line;
}

/** 搬到第 to 個位置（to 是拿掉自己之後算的） */
export function moveLine(s: Store, boardId: string, id: string, axis: Axis, line: string, to: number) {
  const t = parts(s, boardId, id);
  const map = t && (axis === "col" ? t.cols : t.rows);
  if (!map?.has(line)) return;
  s.transact(() => {
    map.get(line)!.set("order", orderAt(map, to, line));
    touchBoard(s, boardId);
  });
}

/** 刪除一欄或一列；最後一個不能刪 */
export function removeLine(s: Store, boardId: string, id: string, axis: Axis, line: string) {
  const t = parts(s, boardId, id);
  const map = t && (axis === "col" ? t.cols : t.rows);
  if (!map?.has(line) || map.size <= 1) return;
  s.transact(() => {
    map.delete(line);
    for (const k of [...t!.cells.keys()]) if (k.split(":")[axis === "row" ? 0 : 1] === line) t!.cells.delete(k);
    touchBoard(s, boardId);
  });
}

export function setColWidths(s: Store, boardId: string, id: string, widths: Record<string, number>, x?: number) {
  const t = parts(s, boardId, id);
  if (!t) return;
  s.transact(() => {
    for (const [c, w] of Object.entries(widths)) t.cols.get(c)?.set("w", Math.max(MIN_COL, Math.round(w)));
    if (x !== undefined) itemsOf(s, boardId)!.get(id)!.set("x", x);
    touchBoard(s, boardId);
  });
}

/** 整個表格拉成 w 寬：每一欄照比例 */
export function scaleCols(cols: TableItem["cols"], w: number): number[] {
  const total = cols.reduce((n, c) => n + c.w, 0);
  return cols.map((c) => Math.max(MIN_COL, Math.round((c.w * w) / total)));
}

/** 格子的內容（給編輯器綁定） */
export function cellDoc(s: Store, boardId: string, id: string, row: string, col: string): Y.XmlFragment | undefined {
  const f = parts(s, boardId, id)?.cells.get(cellKey(row, col));
  return f instanceof Y.XmlFragment ? f : undefined;
}

/** 兩台裝置同時加一列、加一欄時，交叉的那一格還沒有內容：補上 */
export function ensureCell(s: Store, boardId: string, id: string, row: string, col: string): Y.XmlFragment | undefined {
  const t = parts(s, boardId, id);
  if (!t?.rows.has(row) || !t.cols.has(col)) return undefined;
  if (!t.cells.has(cellKey(row, col))) s.transact(() => t.cells.set(cellKey(row, col), newCell()));
  return cellDoc(s, boardId, id, row, col);
}

/** 從這一格往右往下填，不夠就加欄列。回傳是不是有放不下的 */
export function fillCells(s: Store, boardId: string, id: string, row: string, col: string, grid: string[][]): boolean {
  const t = parts(s, boardId, id);
  if (!t) return false;
  const r0 = readLines(t.rows).findIndex((l) => l.id === row);
  const c0 = readLines(t.cols).findIndex((l) => l.id === col);
  if (r0 < 0 || c0 < 0) return false;
  const h = Math.min(grid.length, MAX_ROWS - r0);
  const widest = Math.max(...grid.map((g) => g.length));
  const w = Math.min(widest, MAX_COLS - c0);
  s.transact(() => {
    while (t.cols.size < c0 + w) addLine(s, boardId, id, "col", t.cols.size);
    while (t.rows.size < r0 + h) addLine(s, boardId, id, "row", t.rows.size);
    const rows = readLines(t.rows);
    const cols = readLines(t.cols);
    for (let i = 0; i < h; i++)
      for (let j = 0; j < Math.min(w, grid[i].length); j++) {
        const f = ensureCell(s, boardId, id, rows[r0 + i].id, cols[c0 + j].id)!;
        f.delete(0, f.length);
        f.insert(0, paragraphs(grid[i][j]));
      }
    touchBoard(s, boardId);
  });
  return h < grid.length || w < widest;
}

/** 貼上表格時的內容：原物件已經不在就用純文字 */
export function copyOf(s: Store, boardId: string, it: TableItem): Record<string, unknown> {
  const cols = new Y.Map();
  const rows = new Y.Map();
  const cells = new Y.Map();
  it.cols.forEach((c, i) => cols.set(c.id, toYMap({ w: c.w, order: i })));
  it.rows.forEach((r, i) => {
    rows.set(r.id, toYMap({ order: i }));
    for (const c of it.cols) cells.set(cellKey(r.id, c.id), cellDoc(s, boardId, it.id, r.id, c.id)?.clone() ?? newCell(it.cells[cellKey(r.id, c.id)]));
  });
  return { cols, rows, cells };
}

// ---------- 貼上的表格 ----------

/** 剪貼簿裡的表格；不是表格（或只有一格）是 null */
export function parseTable(html: string, text: string): string[][] | null {
  const grid = fromHtml(html) ?? (text.includes("\t") ? fromTsv(text) : null);
  return grid && (grid.length > 1 || grid[0]?.length > 1) ? grid : null;
}

function fromHtml(html: string): string[][] | null {
  if (!/<table/i.test(html)) return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const table = doc.querySelector("table")!;
  const clean = (t: string | null) => (t ?? "").replace(/\s+/g, " ").trim();
  doc.querySelectorAll("style, script").forEach((e) => e.remove());
  // 一整段網頁裡剛好有表格的，照一般文字貼
  if (clean(doc.body.textContent) !== clean(table.textContent)) return null;
  table.querySelectorAll("br").forEach((b) => b.replaceWith("\u0001"));
  const grid = [...table.rows].map((tr) =>
    [...tr.cells].flatMap((td) => [clean(td.textContent).replace(/ ?\u0001 ?/g, "\n"), ...Array<string>(Math.min(Math.max(1, td.colSpan), MAX_COLS) - 1).fill("")]),
  );
  return grid.length ? grid : null;
}

/** Excel、試算表的純文字：欄用 Tab、列用換行，有換行的格子用雙引號包住 */
export function fromTsv(text: string): string[][] {
  const out: string[][] = [[]];
  const src = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  for (let i = 0; ; i++) {
    let v = "";
    const quoted = src[i] === '"' ? /^"((?:[^"]|"")*)"(?=[\t\n]|$)/.exec(src.slice(i)) : null;
    if (quoted) {
      v = quoted[1].replace(/""/g, '"');
      i += quoted[0].length;
    } else while (i < src.length && src[i] !== "\t" && src[i] !== "\n") v += src[i++];
    out[out.length - 1].push(v);
    if (i >= src.length) return out;
    if (src[i] === "\n") out.push([]);
  }
}
