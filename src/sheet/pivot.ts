import { show, sortKey, type Calc } from "./calc";
import { colName } from "./formula";
import { compareKeys, key, newId, type Cell, type Style, type Table } from "./model";

/**
 * 嵌入表格的樞紐分析（使用者：「把插入Excel的表格改成 Pivot Table 並保留現有的功能」「參考其他Pivot Table 的UI和UX」，
 * 參考 Excel 的樞紐分析表與欄位清單、Google 試算表的樞紐分析表編輯器）：純函式。
 *
 * - 沒有設定（沒有列欄位也沒有值）時就是原本的表格。
 * - 四個區域：Filters（`filterCols`，篩選掉某些項目）、Columns（`col`，展開成好幾欄）、Rows（`rows`，分組，可以好幾層）、
 *   Values（`values`，彙總：Sum／Count／Average／Min／Max，可以顯示成總計、列、欄的百分比）。
 *   任何欄位都可以藏起某些項目（`hide`，像 Excel 列標籤的篩選勾選）。
 * - 好幾層列欄位時，外層的每一組有小計列（`noSub` 關掉），可以收起來只看小計（`collapsed`）；最後是 Grand Total（`noTotals` 關掉）。
 * - 排序在這裡做（不交給 `tableElement`，小計列才會跟著自己的組）：照列欄位（`desc` 是由大到小的欄位）或照某個值（`sortBy`）。
 * - 結果做成一張「虛擬的」Table（標題列＋分組列＋總計列），交給 `tableElement` 照一般表格畫；分組照顯示的文字，空的是「(blank)」。
 */

export const PIVOT_FNS = ["sum", "count", "avg", "min", "max"] as const;
export type PivotFn = (typeof PIVOT_FNS)[number];
export const PIVOT_FN_LABEL: Record<PivotFn, string> = { sum: "Sum", count: "Count", avg: "Average", min: "Min", max: "Max" };

/** 值顯示成百分比（Excel 的「值的顯示方式」） */
export const SHOW_AS = ["pctTotal", "pctRow", "pctCol"] as const;
export type ShowAs = (typeof SHOW_AS)[number];
export const SHOW_AS_LABEL: Record<ShowAs, string> = { pctTotal: "% of grand total", pctRow: "% of row total", pctCol: "% of column total" };

export interface PivotValue {
  /** 來源的 Excel 欄號 */
  col: number;
  fn: PivotFn;
  show?: ShowAs;
}

export interface PivotSpec {
  /** 列欄位：照這些欄（Excel 欄號）分組，由外而內 */
  rows?: number[];
  /** 欄欄位：照這一欄的值展開成好幾欄 */
  col?: number;
  /** 值：彙總哪幾欄、怎麼算 */
  values?: PivotValue[];
  /** 不要總計（Grand Total 列與欄） */
  noTotals?: boolean;
  /** 不要小計（好幾層列欄位時外層每一組的小計列） */
  noSub?: boolean;
  /** Filters 區的欄位（只拿來篩選，藏起來的項目在 hide） */
  filterCols?: number[];
  /** 每一個欄位藏起來的項目（顯示文字） */
  hide?: Record<number, string[]>;
  /** 由大到小排的欄位（列、欄欄位；沒有就是由小到大） */
  desc?: number[];
  /** 收起來的外層分組（顯示文字） */
  collapsed?: string[];
  /** 照某個值排分組（values 的索引；desc 決定方向） */
  sortBy?: { value: number; desc: boolean };
}

/** 有沒有在做樞紐分析（有列欄位或值） */
export const isPivot = (p: PivotSpec | undefined): p is PivotSpec => !!p && !!(p.rows?.length || p.values?.length);

export const BLANK = "(blank)";
export const GRAND_TOTAL = "Grand Total";

/** 輸出的表格與欄列的對照 */
export interface PivotResult {
  table: Table;
  /** 輸出的第幾欄是哪一個列欄位（Excel 欄號）；值欄是 -1 */
  rowFieldAt: number[];
  /** 輸出的第幾欄是第幾個值（values 的索引）；列欄位是 -1 */
  valueAt: number[];
  /** 外層分組的第一列（輸出的列號）：可以收起來、展開 */
  groups: { row: number; key: string; collapsed: boolean }[];
  /** 小計列（輸出的列號） */
  subRows: number[];
}

export const valueLabel = (v: PivotValue, names: string[]) =>
  `${PIVOT_FN_LABEL[v.fn]} of ${names[v.col] ?? colName(v.col)}${v.show ? ` (${SHOW_AS_LABEL[v.show]})` : ""}`;

function aggregate(fn: PivotFn, nums: number[], count: number): number | null {
  if (fn === "count") return count;
  if (!nums.length) return null;
  if (fn === "sum") return nums.reduce((a, b) => a + b, 0);
  if (fn === "avg") return nums.reduce((a, b) => a + b, 0) / nums.length;
  if (fn === "min") return Math.min(...nums);
  return Math.max(...nums);
}

/** 原始文字放進格子：數字寫成數字；文字開頭是 = 的不要被當成公式 */
const raw = (v: string | number) => (typeof v === "number" ? String(Math.round(v * 1e10) / 1e10) : v.startsWith("=") ? `​${v}` : v);

/** 一個欄位的所有項目（顯示文字，照值排；空的在最後）：欄位清單的勾選、Filters 用 */
export function fieldItems(t: Table, calc: Calc, body: number[], col: number): string[] {
  const keys = new Map<string, number | string | null>();
  for (const r of body) {
    const k = itemText(t, calc, r, col);
    if (!keys.has(k)) keys.set(k, sortKey(calc.value(t.id, r, col)));
  }
  return orderKeys(keys, false);
}

const itemText = (t: Table, calc: Calc, r: number, c: number) => show(calc.value(t.id, r, c), t.cells[key(r, c)]?.s).text.trim() || BLANK;

function orderKeys(keys: Map<string, number | string | null>, desc: boolean): string[] {
  return [...keys.keys()].sort((a, b) => {
    if (a === BLANK) return 1;
    if (b === BLANK) return -1;
    return compareKeys(keys.get(a) ?? null, keys.get(b) ?? null, desc) || (desc ? b.localeCompare(a) : a.localeCompare(b));
  });
}

/**
 * 算樞紐分析：t 是 Excel 的表格，body 是要算的內文列（已經照這個位置的篩選篩過），names 是每一欄的名稱（標題）。
 */
export function pivotTable(t: Table, calc: Calc, body: number[], spec: PivotSpec, names: string[]): PivotResult {
  const ok = (c: number) => c >= 0 && c < t.cols;
  const rowsF = (spec.rows ?? []).filter(ok);
  const values = (spec.values ?? []).filter((v) => ok(v.col));
  const colF = spec.col !== undefined && ok(spec.col) && !rowsF.includes(spec.col) ? spec.col : undefined;
  const totals = !spec.noTotals;
  const desc = new Set(spec.desc ?? []);
  const text = (r: number, c: number) => itemText(t, calc, r, c);
  const num = (r: number, c: number): number | null => {
    const k = sortKey(calc.value(t.id, r, c));
    return typeof k === "number" ? k : null;
  };

  // 藏起來的項目（任何欄位）
  const hidden = Object.entries(spec.hide ?? {})
    .map(([c, items]) => [Number(c), new Set(items)] as const)
    .filter(([c, items]) => ok(c) && items.size);
  const rows = body.filter((r) => hidden.every(([c, items]) => !items.has(text(r, c))));

  // 每一層的項目順序（照值；desc 的欄位由大到小）
  const levelKeys = rowsF.map(() => new Map<string, number | string | null>());
  const colKeys = new Map<string, number | string | null>();
  for (const r of rows) {
    rowsF.forEach((c, i) => {
      const k = text(r, c);
      if (!levelKeys[i].has(k)) levelKeys[i].set(k, sortKey(calc.value(t.id, r, c)));
    });
    if (colF !== undefined) {
      const k = text(r, colF);
      if (!colKeys.has(k)) colKeys.set(k, sortKey(calc.value(t.id, r, colF)));
    }
  }
  const levelOrder = rowsF.map((c, i) => new Map(orderKeys(levelKeys[i], desc.has(c)).map((k, j) => [k, j])));
  const colOrder = colF !== undefined ? orderKeys(colKeys, desc.has(colF)) : [""];

  const vals = values.length ? values : [{ col: rowsF[0] ?? 0, fn: "count" as PivotFn }];
  // 一組來源列在某一欄鍵（"\u0002" 是所有欄）的值
  const agg = (src: number[], ck: string, v: PivotValue): number | null => {
    const inCol = colF === undefined || ck === "\u0002" ? src : src.filter((r) => text(r, colF) === ck);
    const nums = inCol.map((r) => num(r, v.col)).filter((n): n is number => n !== null);
    return aggregate(v.fn, nums, inCol.length);
  };

  // 分組成一棵兩層的樹：外層（第一個列欄位）→ 每一個完整的列鍵
  type Leaf = { labels: string[]; src: number[] };
  const leaves = new Map<string, Leaf>();
  for (const r of rows) {
    const labels = rowsF.map((c) => text(r, c));
    const k = labels.join("\u0000");
    const leaf = leaves.get(k);
    if (leaf) leaf.src.push(r);
    else leaves.set(k, { labels, src: [r] });
  }
  const sortV = spec.sortBy && spec.sortBy.value < vals.length ? spec.sortBy : null;
  const byLabels = (a: Leaf, b: Leaf) => {
    for (let i = 0; i < rowsF.length; i++) {
      const d = (levelOrder[i].get(a.labels[i]) ?? 0) - (levelOrder[i].get(b.labels[i]) ?? 0);
      if (d) return d;
    }
    return 0;
  };
  const byValue = (srcA: number[], srcB: number[]) => {
    const x = agg(srcA, "\u0002", vals[sortV!.value]);
    const y = agg(srcB, "\u0002", vals[sortV!.value]);
    return compareKeys(x, y, sortV!.desc);
  };
  const outer = new Map<string, Leaf[]>();
  for (const leaf of leaves.values()) {
    const k = leaf.labels[0] ?? "";
    const list = outer.get(k);
    if (list) list.push(leaf);
    else outer.set(k, [leaf]);
  }
  const groups = [...outer.entries()].map(([k, list]) => ({ key: k, list, src: list.flatMap((l) => l.src) }));
  groups.sort((a, b) => (sortV ? byValue(a.src, b.src) || byLabels(a.list[0], b.list[0]) : byLabels(a.list[0], b.list[0])));
  for (const g of groups) g.list.sort((a, b) => (sortV ? byValue(a.src, b.src) || byLabels(a, b) : byLabels(a, b)));

  // 輸出的列
  type Line = { labels: string[]; src: number[]; kind: "leaf" | "sub" | "collapsed" | "grand"; group?: string };
  const lines: Line[] = [];
  const nested = rowsF.length >= 2;
  const collapsed = new Set(spec.collapsed ?? []);
  for (const g of groups) {
    if (nested && collapsed.has(g.key)) {
      lines.push({ labels: [g.key, ...rowsF.slice(1).map(() => "")], src: g.src, kind: "collapsed", group: g.key });
      continue;
    }
    g.list.forEach((leaf, i) => lines.push({ labels: leaf.labels.map((l, j) => (j === 0 && i > 0 ? "" : l)), src: leaf.src, kind: "leaf", group: i === 0 && nested ? g.key : undefined }));
    if (nested && !spec.noSub) lines.push({ labels: [`${g.key} Total`, ...rowsF.slice(1).map(() => "")], src: g.src, kind: "sub" });
  }
  if (totals) lines.push({ labels: rowsF.length ? [GRAND_TOTAL, ...rowsF.slice(1).map(() => "")] : [], src: rows, kind: "grand" });

  // 輸出的欄：列欄位，然後（每個欄鍵 × 每個值），有欄欄位時最後是總計欄
  const outCols: { label: string; field?: number; value?: number; ck?: string }[] = rowsF.map((c) => ({ label: names[c] ?? colName(c), field: c }));
  for (const ck of colOrder)
    vals.forEach((v, i) =>
      outCols.push({ label: colF === undefined ? valueLabel(v, names) : vals.length > 1 ? `${ck} · ${valueLabel(v, names)}` : ck, value: i, ck: colF === undefined ? "\u0002" : ck }),
    );
  if (colF !== undefined && totals) vals.forEach((v, i) => outCols.push({ label: vals.length > 1 ? `${GRAND_TOTAL} · ${valueLabel(v, names)}` : GRAND_TOTAL, value: i, ck: "\u0002" }));
  // 沒有列欄位也沒有欄欄位：只有一列總計
  if (!rowsF.length && colF === undefined && !lines.length) lines.push({ labels: [], src: rows, kind: "grand" });

  // 值的格式：照來源那一欄第一個內文格子（貨幣、百分比…）；個數不用；百分比顯示用百分比
  const fmtOf = (v: PivotValue): Style | undefined => {
    if (v.show) return { fmt: "percent", dec: 1 };
    if (v.fn === "count") return undefined;
    const r = rows.find((x) => t.cells[key(x, v.col)]?.s) ?? t.hr;
    const s = t.cells[key(r, v.col)]?.s;
    return s ? { fmt: s.fmt, dec: s.dec, cur: s.cur, sep: s.sep, neg: s.neg, df: s.df, tf: s.tf } : undefined;
  };
  const shown = (line: Line, ck: string, v: PivotValue): number | null => {
    const n = agg(line.src, ck, v);
    if (n === null || !v.show) return n;
    const base = v.show === "pctTotal" ? agg(rows, "\u0002", v) : v.show === "pctRow" ? agg(line.src, "\u0002", v) : agg(rows, ck, v);
    return base ? n / base : null;
  };

  const out: Record<string, Cell> = {};
  outCols.forEach((c, i) => (out[key(0, i)] = { v: raw(c.label) }));
  const groupRows: PivotResult["groups"] = [];
  const subRows: number[] = [];
  lines.forEach((line, li) => {
    const r = li + 1;
    if (line.group !== undefined) groupRows.push({ row: r, key: line.group, collapsed: line.kind === "collapsed" });
    if (line.kind === "sub") subRows.push(r);
    outCols.forEach((c, i) => {
      if (c.field !== undefined) {
        const label = line.labels[i] ?? "";
        if (label) out[key(r, i)] = { v: raw(label) };
        return;
      }
      const v = vals[c.value!];
      const n = shown(line, c.ck!, v);
      if (n === null) return;
      const s = fmtOf(v);
      out[key(r, i)] = s ? { v: raw(n), s } : { v: raw(n) };
    });
  });

  const table: Table = {
    id: `pivot-${t.id}-${newId()}`,
    name: t.name,
    showName: false,
    x: 0,
    y: 0,
    rows: lines.length + 1,
    cols: Math.max(1, outCols.length),
    hr: 1,
    hc: rowsF.length,
    fr: totals ? 1 : 0,
    colW: outCols.map((c) => (c.field !== undefined ? t.colW[c.field] : t.colW[vals[c.value!].col]) ?? 110),
    cells: out,
    theme: t.theme,
    banded: t.banded,
    rowH: {},
    filters: [],
    filterOn: false,
    rules: [],
  };
  return {
    table,
    rowFieldAt: outCols.map((c) => (c.field !== undefined ? c.field : -1)),
    valueAt: outCols.map((c) => (c.value !== undefined ? c.value : -1)),
    groups: groupRows,
    subRows,
  };
}

/** 這個欄位是不是數字（每個有值的內文格子都是數字）：欄位清單勾選時，數字放進 Values、其他放進 Rows（跟 Excel 一樣） */
export function isNumericField(t: Table, calc: Calc, body: number[], c: number): boolean {
  let any = false;
  for (const r of body) {
    const v = calc.value(t.id, r, c);
    if (v.t === "n") any = true;
    else if (v.t !== "empty") return false;
  }
  return any;
}

/** 一開始的樞紐分析：第一個不是數字的欄分組，第一個數字欄加總（沒有數字欄就算個數） */
export function defaultPivot(t: Table, calc: Calc, body: number[]): PivotSpec {
  const cols = Array.from({ length: t.cols }, (_x, c) => c);
  const group = cols.find((c) => !isNumericField(t, calc, body, c)) ?? 0;
  const sum = cols.find((c) => c !== group && isNumericField(t, calc, body, c));
  return { rows: [group], values: [sum !== undefined ? { col: sum, fn: "sum" } : { col: group, fn: "count" }] };
}

/* ─── 欄位清單的操作（欄位在四個區域之間搬） ─── */

export type PivotArea = "filters" | "columns" | "rows" | "values";

/** 欄位在哪些區域（值可以同一欄好幾次） */
export function areasOf(spec: PivotSpec, c: number): PivotArea[] {
  const out: PivotArea[] = [];
  if (spec.filterCols?.includes(c)) out.push("filters");
  if (spec.col === c) out.push("columns");
  if (spec.rows?.includes(c)) out.push("rows");
  if (spec.values?.some((v) => v.col === c)) out.push("values");
  return out;
}

/** 從某個區域拿掉一個欄位（values 用索引）；拿掉之後沒在任何區域的欄位，藏起來的項目也清掉 */
export function removeField(spec: PivotSpec, area: PivotArea, index: number): PivotSpec {
  const next: PivotSpec = { ...spec };
  let col: number | undefined;
  if (area === "rows") {
    col = spec.rows?.[index];
    next.rows = (spec.rows ?? []).filter((_c, i) => i !== index);
  } else if (area === "values") {
    col = spec.values?.[index]?.col;
    next.values = (spec.values ?? []).filter((_v, i) => i !== index);
    if (spec.sortBy) next.sortBy = spec.sortBy.value === index ? undefined : spec.sortBy.value > index ? { ...spec.sortBy, value: spec.sortBy.value - 1 } : spec.sortBy;
  } else if (area === "columns") {
    col = spec.col;
    next.col = undefined;
  } else {
    col = spec.filterCols?.[index];
    next.filterCols = (spec.filterCols ?? []).filter((_c, i) => i !== index);
  }
  if (col !== undefined && !areasOf(next, col).length && next.hide?.[col]) {
    const { [col]: _gone, ...rest } = next.hide;
    next.hide = rest;
  }
  return tidy(next);
}

/**
 * 把欄位放進某個區域的第 at 個位置（跟 Excel 一樣：同一個欄位不會同時在 Rows、Columns、Filters 裡，放進去就從原本的地方搬過來；
 * Values 可以同一欄好幾次，從別的區域拖進 Values 會留著原本的）。Columns 只放一個（放新的就換掉）。
 */
export function placeField(spec: PivotSpec, c: number, area: PivotArea, at = Infinity, fn: PivotFn = "sum"): PivotSpec {
  let next: PivotSpec = { ...spec };
  // at 是拿掉之前的位置：欄位本來就在這個區域、排在 at 前面，拿掉之後要往前一格
  const was = area === "rows" ? (spec.rows ?? []).indexOf(c) : area === "filters" ? (spec.filterCols ?? []).indexOf(c) : -1;
  if (was >= 0 && was < at) at--;
  if (area !== "values") {
    // 從 Rows、Columns、Filters 拿掉（Values 留著）
    next = { ...next, rows: (next.rows ?? []).filter((x) => x !== c), filterCols: (next.filterCols ?? []).filter((x) => x !== c), col: next.col === c ? undefined : next.col };
  }
  const insert = <T,>(list: T[], item: T) => {
    const i = Math.max(0, Math.min(list.length, at));
    return [...list.slice(0, i), item, ...list.slice(i)];
  };
  if (area === "rows") next.rows = insert(next.rows ?? [], c);
  else if (area === "filters") next.filterCols = insert(next.filterCols ?? [], c);
  else if (area === "columns") {
    const old = next.col;
    next.col = c;
    // 換掉的欄位不在任何區域了：它藏起來的項目也清掉（不然還在偷偷篩選）
    if (old !== undefined && old !== c && !areasOf(next, old).length && next.hide?.[old]) {
      const { [old]: _gone, ...rest } = next.hide;
      next.hide = rest;
    }
  } else next.values = insert(next.values ?? [], { col: c, fn });
  return tidy(next);
}

/** 在同一個區域裡搬位置（from → to，to 是搬走之前的索引） */
export function moveInArea(spec: PivotSpec, area: "rows" | "values" | "filters", from: number, to: number): PivotSpec {
  const key2 = area === "rows" ? "rows" : area === "values" ? "values" : "filterCols";
  const list = [...((spec[key2] as unknown[]) ?? [])];
  if (from < 0 || from >= list.length) return spec;
  const [item] = list.splice(from, 1);
  const i = Math.max(0, Math.min(list.length, to > from ? to - 1 : to));
  list.splice(i, 0, item);
  return { ...spec, [key2]: list };
}

/** 清掉空的欄位（寫成選項時比較短） */
function tidy(s: PivotSpec): PivotSpec {
  const out: PivotSpec = { ...s };
  if (!out.rows?.length) delete out.rows;
  if (!out.values?.length) delete out.values;
  if (!out.filterCols?.length) delete out.filterCols;
  if (out.col === undefined) delete out.col;
  if (out.hide && !Object.keys(out.hide).length) delete out.hide;
  return out;
}
