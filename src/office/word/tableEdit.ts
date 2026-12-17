// Word 的表格加減欄列、搬動、合併、欄寬列高（設計圖 101b、101c）。
// 先把表格變成一格一格的清單，改完再寫回去，只換真的不一樣的地方，所以修訂、註解、分頁都不會亂掉。
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import { child, el, els, parseBit, setChild, xmlText, type El } from "../xml";
import { MIN, type Area, type Axis, type Cell, type Sizes } from "../tables";
import { PLAIN, withParaMark } from "./changes";
import { pageAt } from "./cols";
import { bodyW } from "./schema";
import { PPR_ORDER } from "./styles";
import { TCPR } from "./write";

export const TBLPR = "w:tblStyle w:tblpPr w:tblOverlap w:bidiVisual w:tblStyleRowBandSize w:tblStyleColBandSize w:tblW w:jc w:tblCellSpacing w:tblInd w:tblBorders w:shd w:tblLayout w:tblCellMar w:tblLook w:tblCaption w:tblDescription w:tblPrChange".split(" ");
const PX = 15; // 1px 是幾 twips
const sum = (l: number[]) => l.reduce((a, b) => a + b, 0);
const bitOf = (raw: unknown, name: string) => (raw ? parseBit(raw as string) : el(name));

export interface Spot {
  t: PMNode;
  /** 表格的位置 */
  pos: number;
  map: TableMap;
  area: Area | null;
}

// ---------- 大小 ----------

/** 檔案裡記的每一欄寬 */
export function colsOf(t: PMNode): number[] {
  const map = TableMap.get(t);
  const out: number[] = Array(map.width).fill(0);
  new Set(map.map).forEach((at) => {
    const cw = t.nodeAt(at)?.attrs.colwidth as number[] | null;
    const x = map.map.indexOf(at) % map.width;
    cw?.forEach((w, i) => (out[x + i] ||= w));
  });
  return out.map((w) => w || 100);
}
/** 表格寬是內文的百分之幾；不是用百分比的是 0 */
export function pctOf(t: PMNode): number {
  const w = child(bitOf(t.attrs.pr, "w:tblPr"), "w:tblW")?.attrs;
  if (w?.["w:type"] !== "pct") return 0;
  const n = w["w:w"] ?? "";
  return parseFloat(n) / (n.includes("%") ? 100 : 5000) || 0;
}
/** 放表格的地方有多寬：那一欄，或外面那一格 */
export function roomOf(doc: PMNode, pos: number): number {
  const $p = doc.resolve(pos);
  if ($p.depth > 1) {
    const cell = $p.parent;
    const cw = cell.attrs.colwidth as number[] | null;
    return cell.type.name === "table_cell" && cw ? Math.max(40, sum(cw) - 15) : 400;
  }
  return bodyW(pageAt(doc, pos));
}
/** 畫面上真的每一欄寬 */
export function realCols(doc: PMNode, pos: number): number[] {
  const t = doc.nodeAt(pos)!;
  const cols = colsOf(t);
  const pct = pctOf(t);
  const k = pct ? (roomOf(doc, pos) * pct) / sum(cols) : 1;
  return cols.map((w) => w * k);
}
const rowBits = (pr: string) => (pr ? els(parseBit(`<x>${pr}</x>`)) : []);
const heights = new Map<string, number>();
/** 列高；沒有設定是 0 */
export function rowH(r: PMNode): number {
  const pr = r.attrs.pr as string;
  if (!pr.includes("<w:trHeight")) return 0;
  let h = heights.get(pr);
  if (h === undefined) {
    h = Number(child(rowBits(pr).find((x) => x.name === "w:trPr"), "w:trHeight")?.attrs["w:val"] ?? 0) / PX;
    if (heights.size > 500) heights.clear();
    heights.set(pr, h);
  }
  return h;
}
/** 改列的屬性；修訂的記號要排在最後 */
export function withTr(pr: string, name: string, e: El | null): string {
  const bits = rowBits(pr);
  const was = bits.find((x) => x.name === "w:trPr") ?? el("w:trPr");
  const next = setChild(was, name, e, [name, "w:ins", "w:del", "w:trPrChange"]);
  return [...bits.filter((x) => x !== was), ...(next.kids.length ? [next] : [])].map(xmlText).join("");
}

/** 寫上每一欄寬、每一列高。和內文一樣寬的記成百分之百，紙張改了也跟著變 */
export function putSizes(tr: Transaction, pos: number, s: Sizes) {
  const t = tr.doc.nodeAt(pos)!;
  const map = TableMap.get(t);
  if (s.row) t.forEach((r, o, y) => {
    const h = s.row![y];
    if (h === undefined) return;
    const next = withTr(r.attrs.pr as string, "w:trHeight", el("w:trHeight", { "w:val": Math.round(h * PX), "w:hRule": "atLeast" }));
    if (next !== r.attrs.pr) tr.setNodeAttribute(pos + 1 + o, "pr", next);
  });
  if (!s.col) return;
  const cols = s.col.map((w) => Math.round(w * 10) / 10);
  for (const at of new Set(map.map)) {
    const c = t.nodeAt(at);
    if (!c) continue;
    const x = map.map.indexOf(at) % map.width;
    const cw = cols.slice(x, x + (c.attrs.colspan as number));
    tr.setNodeAttribute(pos + 1 + at, "colwidth", cw);
    if (c.attrs.pr) tr.setNodeAttribute(pos + 1 + at, "pr", xmlText(setChild(parseBit(c.attrs.pr as string), "w:tcW", widthEl(cw), TCPR)));
  }
  const all = sum(cols) >= roomOf(tr.doc, pos) - 1;
  let pr = bitOf(t.attrs.pr, "w:tblPr");
  pr = setChild(pr, "w:tblW", el("w:tblW", all ? { "w:w": 5000, "w:type": "pct" } : { "w:w": Math.round(sum(cols) * PX), "w:type": "dxa" }), TBLPR);
  // 不然 Word 會照字的長短自己改欄寬
  pr = setChild(pr, "w:tblLayout", el("w:tblLayout", { "w:type": "fixed" }), TBLPR);
  tr.setNodeAttribute(pos, "pr", xmlText(pr));
}
const widthEl = (cw: number[]) => el("w:tcW", { "w:w": Math.round(sum(cw) * PX), "w:type": "dxa" });

// ---------- 一格一格的清單 ----------

interface Slot extends Cell {
  n: PMNode;
}
interface Model {
  t: PMNode;
  rows: string[];
  cols: number[];
  cells: Slot[];
}
const covers = (c: Cell, y: number, x: number) => y >= c.y && y < c.y + c.rs && x >= c.x && x < c.x + c.cs;
const touches = (c: Cell, a: Area) => c.y < a.b && c.y + c.rs > a.t && c.x < a.r && c.x + c.cs > a.l;

function read(t: PMNode, cols: number[]): Model {
  const map = TableMap.get(t);
  const cells = [...new Set(map.map)].flatMap((at) => {
    const n = t.nodeAt(at);
    if (n?.type.name !== "table_cell") return [];
    const r = map.findCell(at);
    return [{ y: r.top, x: r.left, rs: r.bottom - r.top, cs: r.right - r.left, n }];
  });
  const rows: string[] = [];
  t.forEach((r) => void rows.push(r.attrs.pr as string));
  return { t, rows, cols, cells };
}
/** 同一種樣子、沒有字的格子 */
function blank(like: PMNode | undefined, t: PMNode): PMNode {
  const { paragraph, table_cell } = t.type.schema.nodes;
  let ppr: string | null = null;
  if (like?.firstChild?.type === paragraph && like.firstChild.attrs.bib == null) {
    ppr = withParaMark(like.firstChild.attrs.ppr as string | null, { ins: null, del: null });
    if (ppr) {
      const e = ["w:sectPr", "w:pPrChange"].reduce((e, k) => setChild(e, k, null, PPR_ORDER), parseBit(ppr));
      ppr = e.kids.length ? xmlText(e) : null;
    }
  }
  return table_cell.create({ pr: like?.attrs.pr ?? "" }, paragraph.create({ ppr }));
}
/** 寫回去：沒有格子的地方補上空的，整列都被上面蓋住的拿掉 */
function build(m: Model, likeAt: (y: number, x: number) => PMNode | undefined = () => undefined): PMNode {
  const { table_row } = m.t.type.schema.nodes;
  let { rows, cells } = m;
  const taken = new Set<string>();
  for (const c of cells) for (let y = c.y; y < c.y + c.rs; y++) for (let x = c.x; x < c.x + c.cs; x++) taken.add(`${y},${x}`);
  const more: Slot[] = [];
  rows.forEach((_, y) => m.cols.forEach((_, x) => void (taken.has(`${y},${x}`) || more.push({ y, x, rs: 1, cs: 1, n: blank(likeAt(y, x), m.t) }))));
  cells = [...cells, ...more];
  for (let y = rows.length - 1; y >= 0; y--) {
    if (cells.some((c) => c.y === y)) continue;
    rows = rows.filter((_, i) => i !== y);
    cells = cells.map((c) => (c.y > y ? { ...c, y: c.y - 1 } : c.y + c.rs > y ? { ...c, rs: c.rs - 1 } : c));
  }
  const node = (c: Slot) => {
    const cw = m.cols.slice(c.x, c.x + c.cs).map((w) => Math.round(w * 10) / 10);
    const a = c.n.attrs;
    if (a.colspan === c.cs && a.rowspan === c.rs && (!a.colwidth || JSON.stringify(a.colwidth) === JSON.stringify(cw))) return c.n;
    const pr = a.pr ? xmlText(setChild(parseBit(a.pr as string), "w:tcW", widthEl(cw), TCPR)) : "";
    return c.n.type.create({ ...a, colspan: c.cs, rowspan: c.rs, colwidth: cw, pr }, c.n.content);
  };
  return m.t.type.create(m.t.attrs, rows.map((pr, y) => table_row.create({ pr }, cells.filter((c) => c.y === y).sort((a, b) => a.x - b.x).map(node))));
}
/** 只換不一樣的地方。從後面開始，前面的位置才不會變 */
function patch(tr: Transaction, pos: number, a: PMNode, b: PMNode) {
  if (a.eq(b)) return;
  const at = (n: PMNode, i: number) => {
    let o = pos + 1;
    for (let k = 0; k < i; k++) o += n.child(k).nodeSize;
    return o;
  };
  if (a.type.name === "table_cell" ? !a.content.eq(b.content) : a.childCount !== b.childCount) {
    if (a.type.name === "table_cell") return void tr.replaceWith(pos, pos + a.nodeSize, b);
    let head = 0;
    while (head < Math.min(a.childCount, b.childCount) && a.child(head).eq(b.child(head))) head++;
    let tail = 0;
    while (tail < Math.min(a.childCount, b.childCount) - head && a.child(a.childCount - 1 - tail).eq(b.child(b.childCount - 1 - tail))) tail++;
    const mid: PMNode[] = [];
    for (let i = head; i < b.childCount - tail; i++) mid.push(b.child(i));
    const [from, to] = [at(a, head), at(a, a.childCount - tail)];
    if (mid.length) tr.replaceWith(from, to, mid);
    else tr.delete(from, to);
  } else if (a.type.name !== "table_cell") for (let i = a.childCount - 1; i >= 0; i--) patch(tr, at(a, i), a.child(i), b.child(i));
  for (const k of Object.keys(b.attrs)) if (JSON.stringify(a.attrs[k]) !== JSON.stringify(b.attrs[k])) tr.setNodeAttribute(pos, k, b.attrs[k]);
}

// ---------- 動作 ----------

export type Op =
  | { kind: "insert"; axis: Axis; at: number; n: number }
  | { kind: "copy"; axis: Axis; a: number; b: number }
  | { kind: "drop"; axis: Axis; a: number; b: number }
  | { kind: "move"; axis: Axis; a: number; b: number; at: number }
  | { kind: "merge"; area: Area }
  | { kind: "split"; area: Area }
  | { kind: "clear"; area: Area };

const K = { col: { at: "x", n: "cs" }, row: { at: "y", n: "rs" } } as const;
export const cellsIn = (t: PMNode) => read(t, []).cells;
/** 這條線會切開合併的格子 */
export const cuts = (t: PMNode, axis: Axis, at: number) => cellsIn(t).some((c) => c[K[axis].at] < at && c[K[axis].at] + c[K[axis].n] > at);
/** 從最後面往前數，有幾欄、幾列是空的（至少留一個） */
export function spare(t: PMNode, axis: Axis): number {
  const map = TableMap.get(t);
  const total = axis === "col" ? map.width : map.height;
  const used = Math.max(1, ...cellsIn(t).filter((c) => c.rs * c.cs > 1 || hasContent(c.n)).map((c) => c[K[axis].at] + c[K[axis].n]));
  return total - used;
}
function hasContent(n: PMNode): boolean {
  if (n.textContent.trim()) return true;
  let found = false;
  n.descendants((k) => void (found ||= k.isLeaf && !k.isText && k.type.name !== "br"));
  return found;
}
export const hasMerged = (t: PMNode, a: Area) => cellsIn(t).some((c) => c.rs * c.cs > 1 && touches(c, a));

/** 照新的欄寬：太寬就一起變窄 */
function fitted(cols: number[], max: number) {
  const k = Math.min(1, max / sum(cols));
  return cols.map((w) => Math.max(MIN.col, w * k));
}

/** 改表格的結構。foot：合計列要留在最後 */
export function editTable(state: EditorState, spot: Pick<Spot, "t" | "pos">, op: Op, foot = false): Transaction {
  const { t, pos } = spot;
  const tr = state.tr;
  // 欄數會變才換成畫面上的寬度，不然檔案裡的數字不動
  const wider = "axis" in op && op.axis === "col";
  const m = read(t, wider ? realCols(state.doc, pos) : colsOf(t));
  const size = { col: m.cols.length, row: m.rows.length };
  let next: PMNode;
  let pick: Area | null = null;
  const line = (axis: Axis, a: number, b: number): Area => (axis === "col" ? { t: 0, b: m.rows.length, l: a, r: b } : { t: a, b, l: 0, r: m.cols.length });

  if (op.kind === "insert" || op.kind === "copy") {
    const { axis } = op;
    const { at: p, n: s } = K[axis];
    const copy = op.kind === "copy" ? op : null;
    const n = op.kind === "copy" ? op.b - op.a : op.n;
    let at = op.kind === "copy" ? op.b : op.at;
    if (!copy && foot && axis === "row" && at > 1 && at === size.row) at--;
    const like = axis === "row" && at === 1 && size.row > 1 ? 1 : Math.max(0, at - 1);
    const src = (i: number) => (copy ? copy.a + i : like);
    const was = m.cells;
    m.cells = was.map((c) => (c[p] >= at ? { ...c, [p]: c[p] + n } : c[p] + c[s] > at ? { ...c, [s]: c[s] + n } : c));
    if (copy) m.cells.push(...was.filter((c) => c[p] >= copy.a && c[p] + c[s] <= copy.b).map((c) => ({ ...c, [p]: c[p] + n, n: fresh(c.n) })));
    const list = <T,>(l: T[], f: (x: T) => T) => [...l.slice(0, at), ...Array.from({ length: n }, (_, i) => f(l[src(i)])), ...l.slice(at)];
    if (axis === "col") m.cols = fitted(list(m.cols, (w) => w), Math.max(sum(m.cols), roomOf(state.doc, pos)));
    // 標題列的「每頁重複」和修訂的記號不跟著
    else m.rows = list(m.rows, (pr) => ["w:ins", "w:del", "w:trPrChange", ...(copy && !copy.a ? [] : ["w:tblHeader"])].reduce((x, k) => (x.includes(`<${k}`) ? withTr(x, k, null) : x), pr));
    next = build(m, (y, x) => {
      const [along, cross] = axis === "col" ? [x, y] : [y, x];
      const i = along >= at && along < at + n ? src(along - at) : along;
      return was.find((c) => (axis === "col" ? covers(c, cross, i) : covers(c, i, cross)))?.n;
    });
    pick = line(axis, at, at + n);
  } else if (op.kind === "drop") {
    const { axis, a, b } = op;
    const { at: p, n: s } = K[axis];
    if (b - a >= size[axis]) return dropTable(state, pos);
    m.cells = m.cells.flatMap((c) => {
      const end = c[p] + c[s];
      const left = c[s] - Math.max(0, Math.min(end, b) - Math.max(c[p], a));
      return left ? [{ ...c, [p]: c[p] < a ? c[p] : c[p] < b ? a : c[p] - (b - a), [s]: left }] : [];
    });
    if (axis === "col") m.cols.splice(a, b - a);
    else m.rows.splice(a, b - a);
    next = build(m);
  } else if (op.kind === "move") {
    const { axis, a, b, at } = op;
    const { at: p } = K[axis];
    if ((at >= a && at <= b) || [a, b, at].some((x) => cuts(t, axis, x))) return tr;
    const go = <T,>(l: T[]) => [...l.slice(0, Math.min(a, at)), ...(at < a ? [...l.slice(a, b), ...l.slice(at, a)] : [...l.slice(b, at), ...l.slice(a, b)]), ...l.slice(Math.max(b, at))];
    const order = go(Array.from({ length: size[axis] }, (_, i) => i));
    m.cells = m.cells.map((c) => ({ ...c, [p]: order.indexOf(c[p]) }));
    if (axis === "col") m.cols = go(m.cols);
    else {
      // 「每頁重複」留在第一列
      const rep = m.rows[0].includes("<w:tblHeader");
      m.rows = go(m.rows).map((pr, y) => (pr.includes("<w:tblHeader") !== (rep && !y) ? withTr(pr, "w:tblHeader", rep && !y ? el("w:tblHeader") : null) : pr));
    }
    next = build(m);
    const to = at > a ? at - (b - a) : at;
    pick = line(axis, to, to + b - a);
  } else if (op.kind === "merge") {
    let a = op.area;
    for (let was = null as Area | null; was !== a; ) {
      was = a;
      for (const c of m.cells) if (touches(c, a) && (c.y < a.t || c.x < a.l || c.y + c.rs > a.b || c.x + c.cs > a.r)) a = { t: Math.min(a.t, c.y), l: Math.min(a.l, c.x), b: Math.max(a.b, c.y + c.rs), r: Math.max(a.r, c.x + c.cs) };
    }
    const all = m.cells.filter((c) => touches(c, a)).sort((p, q) => p.y - q.y || p.x - q.x);
    if (all.length < 2) return tr;
    const full = all.filter((c) => hasContent(c.n));
    const body = full.length ? Fragment.from(full.flatMap((c) => c.n.content.content)) : all[0].n.content;
    const one: Slot = { y: a.t, x: a.l, rs: a.b - a.t, cs: a.r - a.l, n: all[0].n.copy(body) };
    m.cells = [...m.cells.filter((c) => !all.includes(c)), one];
    next = build(m);
    pick = { t: a.t, l: a.l, b: a.t + 1, r: a.l + 1 };
  } else if (op.kind === "split") {
    const was = m.cells;
    const hit = (c: Cell) => c.rs * c.cs > 1 && touches(c, op.area);
    m.cells = was.map((c) => (hit(c) ? { ...c, rs: 1, cs: 1 } : c));
    next = build(m, (y, x) => was.find((c) => covers(c, y, x))?.n);
    pick = op.area;
  } else {
    m.cells = m.cells.map((c) => (touches(c, op.area) && hasContent(c.n) ? { ...c, n: c.n.copy(blank(c.n, t).content) } : c));
    next = build(m);
    pick = op.area;
  }

  patch(tr, pos, t, next);
  if (!tr.docChanged) return tr;
  if (wider) putSizes(tr, pos, { col: m.cols });
  const rows = (op.kind === "insert" || op.kind === "copy" || op.kind === "drop") && op.axis === "row";
  // 新增、刪除列記成修訂；其他的直接改（規格「邊界情況」）。會切到合併格的也直接改
  const clean = rows && !cellsIn(t).some((c) => c.rs > 1);
  if (!clean && op.kind !== "clear") tr.setMeta(PLAIN, true);
  if (pick) selectArea(tr, pos, pick);
  else {
    const a = op as { axis: Axis; a: number };
    const map = TableMap.get(tr.doc.nodeAt(pos)!);
    const cell = a.axis === "col" ? map.map[Math.min(a.a, map.width - 1)] : map.map[Math.min(a.a, map.height - 1) * map.width];
    tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 2 + cell)));
  }
  return tr;
}
/** 再製的不帶註解和修訂的記號 */
function fresh(n: PMNode): PMNode {
  if (n.isInline) return n.mark(n.marks.filter((m) => !["comment", "ins", "del"].includes(m.type.name)));
  const kids: PMNode[] = [];
  n.forEach((k) => void (String(k.attrs.kind ?? "").startsWith("cref-") || kids.push(fresh(k))));
  const a = n.attrs;
  return n.type.create({ ...a, ...("src" in a && { src: null }), ...("pre" in a && { pre: "", post: "" }) }, kids);
}
export function selectArea(tr: Transaction, pos: number, a: Area) {
  const t = tr.doc.nodeAt(pos);
  if (t?.type.name !== "table") return;
  const map = TableMap.get(t);
  const at = (y: number, x: number) => pos + 1 + map.map[Math.min(map.height - 1, y) * map.width + Math.min(map.width - 1, x)];
  tr.setSelection(CellSelection.create(tr.doc, at(a.t, a.l), at(a.b - 1, a.r - 1)) as never);
}
function dropTable(state: EditorState, pos: number): Transaction {
  const tr = state.tr;
  const t = state.doc.nodeAt(pos)!;
  const $p = state.doc.resolve(pos);
  if ($p.parent.childCount === 1) tr.replaceWith(pos, pos + t.nodeSize, state.schema.nodes.paragraph.create());
  else tr.delete(pos, pos + t.nodeSize);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size))));
}
