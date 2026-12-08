import { round2 as r2 } from "../util/basics";
import { numberOf, show, type Calc } from "./calc";
import { key, type Chart, type ChartLabels, type ChartPalette, type ChartType, type Rect, type Style, type Table } from "./model";

/**
 * 圖表的資料（純函式）：從表格的範圍取出類別與數列。
 * 範圍的第一列是標題列（或整列都不是數字）就當數列名稱；第一欄是標題欄（或都不是數字）就當類別名稱。
 */

export interface Series {
  name: string;
  values: (number | null)[];
}

export interface ChartData {
  categories: string[];
  series: Series[];
  /** 第一個數字格的樣式：座標軸與數值標籤照它的資料格式（像 Numbers 的「與來源相同」） */
  style?: Style;
}

/**
 * 圖表參照到的格子（Numbers 的 Edit Data References 在表格上畫的那幾塊）：
 * 範圍（裁到表格裡）、類別標籤、每組畫出來的數列（`line` 是數列那個方向的列號或欄號，`rect` 含名稱那一格）。
 * `chartData` 也從這裡取，兩邊認的標題列、標題欄一定一樣。
 */
export interface ChartRefs {
  range: Rect;
  /** 數列的方向：`row`＝一列一組（`byRow`） */
  axis: "row" | "col";
  headRow: boolean;
  headCol: boolean;
  /** 資料的列、欄（不含標題） */
  rows: number[];
  cols: number[];
  /** 類別標籤（沒有標題欄／列就沒有） */
  cats: Rect | null;
  series: { line: number; rect: Rect }[];
}

export function chartRefs(ch: Chart, t: Table, calc: Calc): ChartRefs {
  const r1 = Math.min(ch.r1, t.rows - 1);
  const c1 = Math.min(ch.c1, t.cols - 1);
  const { r0, c0 } = ch;
  const v = (r: number, c: number) => calc.value(t.id, r, c);
  const textOnly = (cells: [number, number][]) => cells.length > 0 && cells.every(([r, c]) => numberOf(v(r, c)) === null);
  const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_x, i) => a + i);
  const headRow = r1 > r0 && (r0 < t.hr || textOnly(range(c0 + 1, c1).map((c) => [r0, c])));
  const headCol = c1 > c0 && (c0 < t.hc || textOnly(range(r0 + 1, r1).map((r) => [r, c0])));
  const rows = range(r0 + (headRow ? 1 : 0), r1);
  const cols = range(c0 + (headCol ? 1 : 0), c1);
  const skip = new Set(ch.skip ?? []);
  const dr0 = rows[0] ?? r0;
  const dc0 = cols[0] ?? c0;
  const series = ch.byRow
    ? rows.filter((r) => !skip.has(r)).map((r) => ({ line: r, rect: { r0: r, r1: r, c0, c1 } }))
    : cols.filter((c) => !skip.has(c)).map((c) => ({ line: c, rect: { r0, r1, c0: c, c1: c } }));
  const cats = ch.byRow ? (headRow ? { r0, r1: r0, c0: dc0, c1 } : null) : headCol ? { r0: dr0, r1, c0, c1: c0 } : null;
  return { range: { r0, c0, r1, c1 }, axis: ch.byRow ? "row" : "col", headRow, headCol, rows, cols, cats, series };
}

export function chartData(ch: Chart, t: Table, calc: Calc): ChartData {
  const refs = chartRefs(ch, t, calc);
  const { headRow, headCol, rows, cols } = refs;
  const { r0, c0 } = refs.range;
  const v = (r: number, c: number) => calc.value(t.id, r, c);
  const txt = (r: number, c: number) => show(v(r, c), t.cells[key(r, c)]?.s).text;
  const lines = new Set(refs.series.map((s) => s.line));
  let style: Style | undefined;
  for (const r of rows) {
    const c = cols.find((c) => (ch.byRow ? lines.has(r) : lines.has(c)) && numberOf(v(r, c)) !== null);
    if (c !== undefined) {
      style = t.cells[key(r, c)]?.s;
      break;
    }
  }
  if (ch.byRow) {
    return {
      categories: cols.map((c, i) => (headRow ? txt(r0, c) : String(i + 1))),
      series: rows.flatMap((r, i) => (lines.has(r) ? [{ name: headCol ? txt(r, c0) : `Series ${i + 1}`, values: cols.map((c) => numberOf(v(r, c))) }] : [])),
      style,
    };
  }
  return {
    categories: rows.map((r, i) => (headCol ? txt(r, c0) : String(i + 1))),
    series: cols.flatMap((c, i) => (lines.has(c) ? [{ name: headRow ? txt(r0, c) : `Series ${i + 1}`, values: rows.map((r) => numberOf(v(r, c))) }] : [])),
    style,
  };
}

/* ─── 編輯資料參照（Numbers 的 Edit Data References；結果是 `patchChart` 的 patch） ─── */

type RangePatch = Pick<Chart, "r0" | "c0" | "r1" | "c1"> & { skip: number[] | undefined };

/** 只留範圍裡、排好、不重複；全部都不畫時不算 */
function cleanSkip(byRow: boolean, r: Rect, skip: Iterable<number>): number[] | undefined {
  const [lo, hi] = byRow ? [r.r0, r.r1] : [r.c0, r.c1];
  const out = [...new Set(skip)].filter((i) => i >= lo && i <= hi).sort((a, b) => a - b);
  return out.length && out.length < hi - lo + 1 ? out : undefined;
}

/** 拖角落的控點改範圍：拿掉的數列照舊不畫（範圍外的忘掉） */
export function chartRange(ch: Chart, r: Rect): RangePatch {
  const rect = { r0: Math.min(r.r0, r.r1), r1: Math.max(r.r0, r.r1), c0: Math.min(r.c0, r.c1), c1: Math.max(r.c0, r.c1) };
  return { ...rect, skip: cleanSkip(ch.byRow, rect, ch.skip ?? []) };
}

/**
 * 在表格上拖過一塊格子＝加進圖表（像 Numbers）：範圍變成兩塊合起來的長方形；
 * 拖過的列（欄）都畫（以前拿掉的也加回來），合起來多出來、沒拖到的不畫。
 */
export function addChartCells(ch: Chart, r: Rect): RangePatch {
  const rect = { r0: Math.min(r.r0, r.r1), r1: Math.max(r.r0, r.r1), c0: Math.min(r.c0, r.c1), c1: Math.max(r.c0, r.c1) };
  const u = { r0: Math.min(ch.r0, rect.r0), c0: Math.min(ch.c0, rect.c0), r1: Math.max(ch.r1, rect.r1), c1: Math.max(ch.c1, rect.c1) };
  const [a0, a1, n0, n1, u0, u1] = ch.byRow ? [ch.r0, ch.r1, rect.r0, rect.r1, u.r0, u.r1] : [ch.c0, ch.c1, rect.c0, rect.c1, u.c0, u.c1];
  const skip = new Set(ch.skip ?? []);
  for (let i = u0; i <= u1; i++) {
    if (i >= n0 && i <= n1) skip.delete(i);
    else if (i < a0 || i > a1) skip.add(i);
  }
  return { ...u, skip: cleanSkip(ch.byRow, u, skip) };
}

/** 拿掉一組數列（至少留一組：最後一組拿不掉，回傳 null） */
export function removeChartSeries(ch: Chart, refs: ChartRefs, line: number): Pick<Chart, "skip"> | null {
  if (refs.series.length <= 1 || !refs.series.some((s) => s.line === line)) return null;
  return { skip: cleanSkip(ch.byRow, refs.range, [...(ch.skip ?? []), line]) };
}

/** 換成一列一組／一欄一組：拿掉的數列是另一個方向的，不再適用 */
export const plotBy = (byRow: boolean): Pick<Chart, "byRow" | "skip"> => ({ byRow, skip: undefined });

/* ─── 圖上的各部分（像 Numbers：選了圖表再點一下選到其中一部分，樣式列換成那一部分的設定、Delete 拿掉它） ─── */

/**
 * 標題、圖例、兩條軸（照存的鍵：`y`＝數值軸、`x`＝類別軸（散佈圖是 x 的數值）；橫條圖的數值軸畫在下面，還是 `y`）、
 * 軸的名稱、數值標籤、第幾組數列（`s0`…，照畫出來的順序；圓餅、環圈是第幾塊）。畫面上的元素用 `data-part` 標出來。
 */
export type ChartPart = "title" | "legend" | "x" | "y" | "xtitle" | "ytitle" | "labels" | `s${number}`;

const PARTS = ["title", "legend", "x", "y", "xtitle", "ytitle", "labels"];
/** `s3` → 3；不是數列 → null */
export const partSeries = (p: string | null | undefined): number | null => {
  const m = /^s(\d{1,3})$/.exec(p ?? "");
  return m ? Number(m[1]) : null;
};
export const isChartPart = (p: string | null | undefined): p is ChartPart => !!p && (PARTS.includes(p) || partSeries(p) !== null);
/** 可以直接在圖上改字的部分（連按兩下）：標題、軸的名稱（圖例的名稱改的是表格的那一格，另外處理） */
export const isTextPart = (p: ChartPart | null | undefined): p is "title" | "xtitle" | "ytitle" => p === "title" || p === "xtitle" || p === "ytitle";

/** 第 i 組數列（圓餅是第 i 塊）的顏色：自己設的（`Chart.colors`）或配色的 */
export const seriesColor = (ch: Pick<Chart, "palette" | "colors">, i: number) => {
  const pal = chartColors(ch.palette);
  return ch.colors?.[i] ?? pal[i % pal.length];
};

/** 改第 i 組的顏色（null＝回到配色） */
export function withSeriesColor(ch: Pick<Chart, "colors">, i: number, color: string | null): Pick<Chart, "colors"> {
  const next = { ...(ch.colors ?? {}) };
  if (color) next[i] = color.toLowerCase();
  else delete next[i];
  return { colors: Object.keys(next).length ? next : undefined };
}

/** 第 i 組不畫了：後面幾組自己的顏色往前一個（顏色跟著數列走） */
export function dropSeriesColor(ch: Pick<Chart, "colors">, i: number): Pick<Chart, "colors"> {
  if (!ch.colors) return { colors: undefined };
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(ch.colors)) {
    const n = Number(k);
    if (n < i) next[n] = v;
    else if (n > i) next[n - 1] = v;
  }
  return { colors: Object.keys(next).length ? next : undefined };
}

/** 圖例第 i 項的名稱在哪一格（數列名稱；圓餅、環圈的圖例是類別）：在圖上改圖例＝改這一格。沒有標題列／欄（名稱是自動的）＝null */
export function legendCell(ch: Pick<Chart, "type" | "byRow">, refs: ChartRefs, i: number): { r: number; c: number } | null {
  const { r0, c0 } = refs.range;
  if (isRound(ch.type)) {
    if (ch.byRow) {
      const c = refs.cols[i];
      return c !== undefined && refs.headRow ? { r: r0, c } : null;
    }
    const r = refs.rows[i];
    return r !== undefined && refs.headCol ? { r, c: c0 } : null;
  }
  const s = refs.series[i];
  if (!s) return null;
  return ch.byRow ? (refs.headCol ? { r: s.line, c: c0 } : null) : refs.headRow ? { r: r0, c: s.line } : null;
}

/** 存的軸（`x`／`y`）畫在哪裡：橫條圖的數值軸在下面＝X 軸 */
export const axisName = (type: ChartType, axis: "x" | "y") => ((axisRoles(type).x === "value") === (axis === "y") ? "X Axis" : "Y Axis");

/** 樣式列上寫的名稱 */
export function partLabel(ch: Pick<Chart, "type">, part: ChartPart, data: ChartData | null): string {
  if (part === "title") return "Title";
  if (part === "legend") return "Legend";
  if (part === "labels") return "Value Labels";
  if (part === "x" || part === "y") return axisName(ch.type, part);
  if (part === "xtitle" || part === "ytitle") return `${axisName(ch.type, part === "xtitle" ? "x" : "y")} Name`;
  const i = partSeries(part) ?? 0;
  const name = isRound(ch.type) ? data?.categories[i] : data?.series[i]?.name;
  return name || `Series ${i + 1}`;
}

/**
 * 選了某一部分按 Delete：拿掉（標題、軸的名稱）、藏起來（圖例、數值標籤、軸的文字）或不畫那組數列（像 Numbers）；
 * 最後一組數列、圓餅的一塊不能拿掉＝null
 */
export function removePart(ch: Chart, part: ChartPart, refs: ChartRefs | null): Partial<Chart> | null {
  switch (part) {
    case "title":
      return ch.title ? { title: "" } : null;
    case "legend":
      return { legend: false, legendXY: undefined };
    case "xtitle":
      return { xTitle: undefined };
    case "ytitle":
      return { yTitle: undefined };
    case "labels":
      return { labels: isRound(ch.type) ? "none" : undefined };
    case "x":
      return { xLabels: false };
    case "y":
      return { yLabels: false };
  }
  const i = partSeries(part);
  if (i === null || !refs || isRound(ch.type)) return null;
  const s = refs.series[i];
  const out = s ? removeChartSeries(ch, refs, s.line) : null;
  return out && { ...out, ...dropSeriesColor(ch, i) };
}

/* ─── 種類 ─── */

export const CHART_LABEL: Record<ChartType, string> = {
  column: "Column",
  "column-stack": "Stacked Column",
  bar: "Bar",
  "bar-stack": "Stacked Bar",
  line: "Line",
  area: "Area",
  "area-stack": "Stacked Area",
  pie: "Pie",
  donut: "Donut",
  scatter: "Scatter",
};
/** 種類清單，照 Numbers 分組（null＝分隔線） */
export const CHART_GROUPS: (ChartType | null)[] = ["column", "column-stack", null, "bar", "bar-stack", null, "line", "area", "area-stack", null, "pie", "donut", null, "scatter"];
/** 圓的（圓餅、環圈）：沒有座標軸，數列只用第一組 */
export const isRound = (t: ChartType) => t === "pie" || t === "donut";
export const isStacked = (t: ChartType) => t.endsWith("-stack");
/** 去掉堆疊的種類（畫法） */
export const baseKind = (t: ChartType) => t.replace("-stack", "") as "column" | "bar" | "line" | "area" | "pie" | "donut" | "scatter";
/** 數值標籤沒設定時：圓的寫百分比，其他不寫 */
export const labelsOf = (ch: Pick<Chart, "type" | "labels">): ChartLabels => {
  const l = ch.labels ?? (isRound(ch.type) ? "percent" : "none");
  return l === "percent" && !isRound(ch.type) ? "value" : l;
};

/**
 * 堆疊：每個類別裡正數往上疊、負數往下疊（null 當 0）。回傳每組數列每個類別的 [起點, 終點]。
 */
export function stackRanges(series: Series[]): [number, number][][] {
  const n = Math.max(0, ...series.map((s) => s.values.length));
  const pos = new Array<number>(n).fill(0);
  const neg = new Array<number>(n).fill(0);
  return series.map((s) =>
    Array.from({ length: n }, (_x, i) => {
      const v = s.values[i] ?? 0;
      const acc = v < 0 ? neg : pos;
      const a = acc[i];
      acc[i] += v;
      return [a, acc[i]] as [number, number];
    }),
  );
}

/** 散佈圖：第一組數列是 x，其他是 y（只有一組時 x 是 1、2、3…） */
export function scatterOf(data: ChartData): { xs: (number | null)[]; series: Series[] } {
  if (data.series.length < 2) return { xs: data.categories.map((_c, i) => i + 1), series: data.series };
  return { xs: data.series[0].values, series: data.series.slice(1) };
}

/** 數值軸的範圍：資料（含 0）或使用者設定的最小、最大；回傳刻度與兩端 */
export function valueAxis(values: number[], yMin?: number, yMax?: number, withZero = true, steps?: number): { ticks: number[]; t0: number; t1: number } {
  const auto = autoAxis(values, yMin, yMax, withZero);
  if (!steps || steps < 1) return auto;
  // 指定分成幾格（Numbers 的 Major Steps）：兩端照舊，中間平均分
  const { t0, t1 } = auto;
  const ticks = Array.from({ length: steps + 1 }, (_x, i) => Number((t0 + ((t1 - t0) * i) / steps).toPrecision(12)));
  return { ticks, t0, t1 };
}

/**
 * 對數刻度：刻度是 10 的次方（1、10、100…），涵蓋所有正數；指定的最小、最大（要大於 0）就是兩端。
 * 0 與負數在對數刻度上畫不出來（`axisScale` 放在最下面）。
 */
export function logAxis(values: number[], yMin?: number, yMax?: number): { ticks: number[]; t0: number; t1: number } {
  const pos = values.filter((v) => v > 0);
  const lo = yMin !== undefined && yMin > 0 ? yMin : pos.length ? 10 ** Math.floor(Math.log10(Math.min(...pos)) + 1e-9) : 1;
  let hi = yMax !== undefined && yMax > lo ? yMax : pos.length ? 10 ** Math.ceil(Math.log10(Math.max(...pos)) - 1e-9) : 10;
  if (hi <= lo) hi = lo * 10;
  const ticks = [lo];
  for (let e = Math.floor(Math.log10(lo)) + 1; 10 ** e < hi * (1 - 1e-9); e++) if (10 ** e > lo * (1 + 1e-9)) ticks.push(Number((10 ** e).toPrecision(12)));
  ticks.push(hi);
  return { ticks, t0: lo, t1: hi };
}

/** 數值 → 在軸上的比例（0＝t0、1＝t1）：線性或對數（對數時 0 與負數算 0） */
export function axisScale(t0: number, t1: number, log = false): (v: number) => number {
  if (log) {
    const a = Math.log10(t0);
    const span = Math.log10(t1) - a || 1;
    return (v) => (v > 0 ? (Math.log10(v) - a) / span : 0);
  }
  const span = t1 - t0 || 1;
  return (v) => (v - t0) / span;
}

/** 次要格線的位置：線性是主要格線之間的中點；對數是每個十倍裡的 2–9 倍（像 Excel） */
export function minorTicks(ticks: number[], log = false): number[] {
  if (ticks.length < 2) return [];
  if (!log) return ticks.slice(1).map((t, i) => (ticks[i] + t) / 2);
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(lo)); 10 ** e < hi; e++)
    for (let m = 2; m <= 9; m++) {
      const v = Number((m * 10 ** e).toPrecision(12));
      if (v > lo * (1 + 1e-9) && v < hi * (1 - 1e-9) && !ticks.includes(v)) out.push(v);
    }
  return out;
}

function autoAxis(values: number[], yMin?: number, yMax?: number, withZero = true): { ticks: number[]; t0: number; t1: number } {
  const lo0 = values.length ? Math.min(...values) : 0;
  const hi0 = values.length ? Math.max(...values) : 1;
  const lo = yMin ?? (withZero ? Math.min(0, lo0) : lo0);
  const hi = yMax ?? (withZero ? Math.max(0, hi0) : hi0);
  if (yMin !== undefined && yMax !== undefined && yMax > yMin) {
    const inside = niceTicks(yMin, yMax).filter((t) => t >= yMin - 1e-9 && t <= yMax + 1e-9);
    const ticks = [...new Set([yMin, ...inside, yMax])].sort((a, b) => a - b);
    return { ticks, t0: yMin, t1: yMax };
  }
  let ticks = niceTicks(Math.min(lo, hi), Math.max(lo, hi));
  if (yMin !== undefined) ticks = [yMin, ...ticks.filter((t) => t > yMin)];
  if (yMax !== undefined) ticks = [...ticks.filter((t) => t < yMax), yMax];
  if (ticks.length < 2) ticks = [ticks[0] ?? 0, (ticks[0] ?? 0) + 1];
  return { ticks, t0: ticks[0], t1: ticks[ticks.length - 1] };
}

/** 座標軸的刻度文字：照來源的資料格式，數字太長縮成 K、M、B（指定了小數位數就照格式寫完整的數字） */
export function axisText(n: number, s?: Style): string {
  if (s?.dec !== undefined && (s.fmt === "number" || s.fmt === "currency" || s.fmt === "percent")) return show({ t: "n", n }, s).text;
  switch (s?.fmt) {
    case "percent":
      return `${Number((n * 100).toPrecision(6))}%`;
    case "currency":
      return `${n < 0 ? "-" : ""}${s.cur ?? "$"}${shortNumber(Math.abs(n))}`;
    case "date":
    case "duration":
    case "fraction":
    case "scientific":
    case "base":
      return show({ t: "n", n }, s).text;
    default:
      return shortNumber(n);
  }
}

/** 數值軸刻度用的格式：`Chart.yFmt`／`yDec` 蓋過來源的格式（沒設＝跟來源一樣，像 Numbers 的 Same as Source） */
export function axisStyle(ch: Pick<Chart, "yFmt" | "yDec">, src?: Style): Style | undefined {
  if (!ch.yFmt && ch.yDec === undefined) return src;
  const fmt = ch.yFmt ?? (src?.fmt === "currency" || src?.fmt === "percent" || src?.fmt === "scientific" ? src.fmt : "number");
  return { fmt, ...(fmt === "currency" ? { cur: src?.cur ?? "$" } : {}), ...(ch.yDec !== undefined ? { dec: ch.yDec } : {}), ...(fmt === "number" ? { sep: true } : {}) };
}

/** 散佈圖的兩條軸都是數值：x 的格線預設跟著 `grid`、y 軸的線預設要畫；其他圖表預設都沒有 */
export const xGridOf = (ch: Pick<Chart, "type" | "xGrid" | "grid">) => ch.xGrid ?? (baseKind(ch.type) === "scatter" && ch.grid !== false);
export const yLineOf = (ch: Pick<Chart, "type" | "yLine">) => ch.yLine ?? baseKind(ch.type) === "scatter";

/** 樣式列上兩條軸的名字：橫條圖的數值軸在下面（X）、類別在左邊（Y） */
export const axisRoles = (type: ChartType): { x: "value" | "category" | "xvalue"; y: "value" | "category" } =>
  baseKind(type) === "bar" ? { x: "value", y: "category" } : baseKind(type) === "scatter" ? { x: "xvalue", y: "value" } : { x: "category", y: "value" };

/** 數值標籤：照來源的資料格式（自動的用縮短的數字） */
export const valueText = (n: number, s?: Style) => (s?.fmt && s.fmt !== "auto" && s.fmt !== "text" && s.fmt !== "stars" && s.fmt !== "checkbox" ? show({ t: "n", n }, s).text : shortNumber(n));

/** 座標軸的刻度：涵蓋 [lo, hi]、大約 n 格的「好看」數字 */
export function niceTicks(lo: number, hi: number, n = 5): number[] {
  if (lo === hi) {
    if (lo === 0) return [0, 1];
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  const span = hi - lo;
  const raw = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n) ?? 10 * mag;
  const start = Math.floor(lo / step + 1e-9) * step;
  const out: number[] = [];
  for (let x = start; x <= hi + step * 1e-9; x += step) out.push(Number(x.toPrecision(12)));
  if (out[out.length - 1] < hi) out.push(Number((out[out.length - 1] + step).toPrecision(12)));
  return out;
}

export const CHART_COLORS = ["#2f7fd8", "#34a36d", "#f0a030", "#e0584f", "#8a63d2", "#2bb3b8", "#c77c3c", "#7a8899"];
/** 配色（像 Numbers 的圖表樣式；畫面與匯出一樣，淺色深色都看得清楚） */
export const CHART_PALETTES: Record<ChartPalette, { label: string; colors: string[] }> = {
  default: { label: "Default", colors: CHART_COLORS },
  bright: { label: "Bright", colors: ["#e8453c", "#f9a825", "#43a047", "#1e88e5", "#8e24aa", "#00acc1", "#fb8c00", "#6d4c41"] },
  pastel: { label: "Pastel", colors: ["#8fb8e8", "#9fd4b4", "#f5c98a", "#f2a3a0", "#c3aee6", "#93d6d8", "#e3b892", "#b9c3cc"] },
  earth: { label: "Earth", colors: ["#8c6d46", "#b5894e", "#6f8f5a", "#c9a227", "#9c5b3f", "#5f7a7a", "#a68a64", "#7d6b5d"] },
  green: { label: "Green", colors: ["#1f6f4a", "#2f8f5f", "#46a874", "#69bd8e", "#93d1ad", "#bde3cc", "#0f4f33", "#7aa892"] },
  gray: { label: "Gray", colors: ["#3d4650", "#5c6670", "#7a858f", "#99a3ad", "#b8c0c8", "#d0d6dc", "#28313a", "#8a939c"] },
};
export const chartColors = (p?: ChartPalette) => CHART_PALETTES[p ?? "default"].colors;

export const shortNumber = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1e9) return `${Number((n / 1e9).toPrecision(3))}B`;
  if (a >= 1e6) return `${Number((n / 1e6).toPrecision(3))}M`;
  if (a >= 1e4) return `${Number((n / 1e3).toPrecision(3))}K`;
  return String(Number(n.toPrecision(6)));
};

/* ─── 外觀樣式（像 Excel 的 Chart Styles、Numbers 的圖表樣式：一按套用一組外觀） ─── */

/** 樣式會改的設定（套用一個樣式時這些全部換掉，沒寫的回到預設；配色、圖例、標題、數列不動） */
export const STYLE_KEYS = ["fill", "bg", "corners", "gap", "labels", "grid", "points", "smooth"] as const;
export type ChartStyleKey = (typeof STYLE_KEYS)[number];
export type ChartLook = Partial<Pick<Chart, ChartStyleKey>>;

export const CHART_STYLES: { id: string; label: string; look: ChartLook }[] = [
  { id: "simple", label: "Simple", look: {} },
  { id: "labels", label: "Labeled", look: { labels: "value", grid: false } },
  { id: "rounded", label: "Rounded", look: { corners: 100, gap: 90, smooth: true } },
  { id: "outline", label: "Outline", look: { fill: "outline" } },
  { id: "gradient", label: "Gradient", look: { fill: "gradient", corners: 30 } },
  { id: "minimal", label: "Minimal", look: { bg: "none", grid: false, points: false } },
  { id: "dark", label: "Dark", look: { bg: "dark", corners: 30 } },
  { id: "dark-labels", label: "Dark Labeled", look: { bg: "dark", labels: "value", grid: false, fill: "gradient" } },
];

/** 套用樣式的修改（所有外觀的鍵都寫，沒有的是 undefined＝預設） */
export const lookPatch = (look: ChartLook): ChartLook => Object.fromEntries(STYLE_KEYS.map((k) => [k, look[k]])) as ChartLook;

/** 圖表現在是哪一個樣式（外觀的鍵都一樣才算；改過細項就沒有） */
export function styleOf(ch: Partial<Chart>): string | null {
  return CHART_STYLES.find((st) => STYLE_KEYS.every((k) => ch[k] === st.look[k]))?.id ?? null;
}

/** 平滑曲線（Catmull-Rom 換成三次貝茲，tension 1/6），點少於 3 個就是直線 */
export function smoothPath(pts: readonly (readonly [number, number])[]): string {
  if (!pts.length) return "";
  let d = `M${pts[0][0]},${pts[0][1]}`;
  if (pts.length < 3) return d + pts.slice(1).map(([x, y]) => `L${x},${y}`).join("");
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${r2(c1[0])},${r2(c1[1])} ${r2(c2[0])},${r2(c2[1])} ${p2[0]},${p2[1]}`;
  }
  return d;
}
/**
 * 長條：外端（`end`：值的方向）圓角 r，貼著基準線那端是直角（像 Numbers 的 Rounded Corners）。
 * 直的長條 end 是 "up"／"down"，橫的是 "right"／"left"。
 */
export function barPath(x: number, y: number, w: number, h: number, r: number, end: "up" | "down" | "left" | "right"): string {
  const rr = Math.max(0, Math.min(r, (end === "up" || end === "down" ? w : h) / 2, end === "up" || end === "down" ? h : w));
  const R = r2(rr);
  if (!R) return `M${x},${y}h${w}v${h}h${-w}Z`;
  switch (end) {
    case "up":
      return `M${x},${y + h}V${y + R}A${R},${R} 0 0 1 ${x + R},${y}H${x + w - R}A${R},${R} 0 0 1 ${x + w},${y + R}V${y + h}Z`;
    case "down":
      return `M${x},${y}H${x + w}V${y + h - R}A${R},${R} 0 0 1 ${x + w - R},${y + h}H${x + R}A${R},${R} 0 0 1 ${x},${y + h - R}Z`;
    case "right":
      return `M${x},${y}H${x + w - R}A${R},${R} 0 0 1 ${x + w},${y + R}V${y + h - R}A${R},${R} 0 0 1 ${x + w - R},${y + h}H${x}Z`;
    default:
      return `M${x + w},${y}V${y + h}H${x + R}A${R},${R} 0 0 1 ${x},${y + h - R}V${y + R}A${R},${R} 0 0 1 ${x + R},${y}Z`;
  }
}
