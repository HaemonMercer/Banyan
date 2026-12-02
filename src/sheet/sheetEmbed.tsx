/**
 * 把 Excel 的表格或圖表放進 Word、簡報、Note：連結 `![[檔案/標題#^id|選項]]`（`editor/embed.ts` 顯示時呼叫）。
 *
 * 參考 Notion 的 Linked database：Excel 是本體，文件裡是它的一個「檢視」。
 * - 資料只有一份：顯示的永遠是活頁簿現在的樣子（值照公式算、格式照格子的格式），
 *   在文件裡改格子也是改 Excel（`embedEdit.ts`），所以兩邊永遠一樣。
 * - 樣子可以不一樣：`|` 後面的選項（`TableLook`）只影響這個位置，例如 `green banded large full`。
 * 表格畫成 HTML `<table>`（格子帶 `data-r`／`data-c`，篩選掉、藏起來的列欄不顯示，合併格子用 rowspan／colspan），
 * 圖表用試算表同一個 `Plot` 畫成 SVG（縮放到文件的寬度）。
 */
import type { ReactElement } from "react";
import { refsChanged } from "../drawer/citeRef";
import { Calc, show, sortKey } from "./calc";
import { chartData } from "./chart";
import { Plot } from "./ChartView";
import { COND_LABEL, filteredOut, hiddenRows, LOOK_STYLE, NO_VALUE, ruleLooks } from "./features";
import { colName } from "./formula";
import { defaultPivot, fieldItems, isNumericField, isPivot, PIVOT_FN_LABEL, PIVOT_FNS, pivotTable, SHOW_AS, type PivotFn, type PivotSpec, type ShowAs } from "./pivot";
import { BLOCK_FONTS } from "../editor/blockStyle";
import { inkCss, isCustomInk, COLORS, type Ink } from "../editor/inline";
import { compareKeys, COND_OPS, key, mergeAt, parseWorkbook, THEMES, type Chart, type CondOp, type Filter, type Table, type Theme, type Workbook } from "./model";

export interface SheetObject {
  id: string;
  kind: "table" | "chart";
  /** 表格名稱；圖表是標題（沒有標題時「Column chart」之類） */
  name: string;
  sheet: string;
}

const CHART_LABEL: Record<Chart["type"], string> = { column: "Column chart", bar: "Bar chart", line: "Line chart", area: "Area chart", pie: "Pie chart" };

export const chartName = (ch: Chart) => ch.title.trim() || CHART_LABEL[ch.type];

/** 活頁簿裡可以嵌入的東西：照工作表的順序，每張工作表先表格後圖表。 */
export function sheetObjects(wb: Workbook): SheetObject[] {
  return wb.sheets.flatMap((s) => [
    ...s.tables.map((t): SheetObject => ({ id: t.id, kind: "table", name: t.name, sheet: s.name })),
    ...s.charts.map((c): SheetObject => ({ id: c.id, kind: "chart", name: chartName(c), sheet: s.name })),
  ]);
}

/* ─── 這個位置的樣子（不改 Excel） ─── */

export const TEXT_SIZES = ["small", "large"] as const;

/** 嵌入的表格在這個位置的樣子；沒寫的照 Excel 裡的表格 */
export interface TableLook {
  /** 主題色；plain 是不上色 */
  theme?: Theme | "plain";
  /** 交錯的列底色 */
  banded?: boolean;
  /** 字的大小（沒有是一般） */
  size?: (typeof TEXT_SIZES)[number];
  /** 舊的選項「撐滿文件的寬度」：現在表格一律跟文字框一樣寬，讀到了留著、不再有作用 */
  full?: boolean;
  /** 只顯示這些欄（Excel 的欄號，照 Excel 的順序）；沒有是全部 */
  cols?: number[];
  /** 照這一欄排序內文列（標題列、表尾列不動）；Excel 不變 */
  sort?: { col: number; desc: boolean };
  /** 這個位置自己的篩選（全部符合才顯示；Excel 開著的篩選照樣算） */
  filters?: Filter[];
  /** 這個位置自己的欄寬（Excel 欄號 → 寬，單位跟 Excel 的欄寬一樣；表格撐滿文字框，所以只看比例）；沒寫的照 Excel */
  colw?: Record<number, number>;
  /** 這個位置所有列的列高（px；內容多時照樣撐開）；"auto" 是照內容（不用 Excel 調過的列高）；沒有照 Excel */
  rowh?: number | "auto";
  /** 一列一列調的列高（Excel 列號 → px），蓋過 rowh */
  rh?: Record<number, number>;
  /** 這些欄（Excel 欄號）上下相鄰、內容一樣的內文格子合併成一格 */
  merge?: number[];
  /* ─── 文字的樣式（使用者：「Text的分頁增加調整文字的樣式」；整張表格，蓋過 Excel 的格子） ─── */
  /** 字型：`BLOCK_FONTS` 的名稱（`font:Georgia`） */
  font?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** 文字顏色：色盤名稱或 `#rrggbb`（`Ink`） */
  color?: Ink;
  /** 水平對齊；沒有照 Excel（數字靠右、文字靠左） */
  align?: "left" | "center" | "right";
  /** 不換行（太長的字用「…」截掉）；沒有是自動換行 */
  nowrap?: boolean;
  /**
   * 樞紐分析（`pivot.ts`；使用者：「把插入Excel的表格改成 Pivot Table 並保留現有的功能」）：有列欄位或值時分組彙總，
   * 沒有就是原本的表格。寫成 `prow:0,2 pcol:1 pval:3.sum,4.count.pt ptotal:off psub:off pfa:2 phide:0=North,South pdesc:0 pcoll:North`
   * （值後面的 pt／pr／pc 是總計、列、欄的百分比；項目名稱是 URI 編碼）。
   */
  pivot?: PivotSpec;
}

export const TABLE_ALIGNS = ["left", "center", "right"] as const;
/** 字型名稱 → CSS（找不到是 null） */
export const tableFont = (name: string | undefined) => (name ? (BLOCK_FONTS.find((f) => f.label.toLowerCase() === name.toLowerCase())?.css ?? null) : null);
const isInk = (v: string): v is Ink => (COLORS as readonly string[]).includes(v) || isCustomInk(v as Ink);

/** 列高的預設選項（Style 選單）；拖列的下緣可以是任何高度 */
export const ROW_HEIGHTS = { compact: 22, tall: 40 } as const;
export const MIN_EMBED_ROW_H = 16;
export const MIN_EMBED_COL_W = 24;

/** 值的百分比在選項裡的縮寫 */
const SHOW_SHORT: Record<ShowAs, string> = { pctTotal: "pt", pctRow: "pr", pctCol: "pc" };
const SHOW_SHORT_OF: Record<string, ShowAs | undefined> = Object.fromEntries(SHOW_AS.map((x) => [SHOW_SHORT[x], x]));

/* 選項文字裡的值：URI 編碼，再把 Markdown 會當成語法的字元也編掉（嵌入那一段只能是純文字）；逗號也編掉（項目用逗號分開） */
const enc = (v: string) => encodeURIComponent(v).replace(/[!'()*~_]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const dec = (v: string) => {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};
const OP_OF = new Map(COND_OPS.map((op) => [op.toLowerCase(), op]));

/** `filter:欄:條件:值[:值2]` */
function parseFilter(w: string): Filter | null {
  const [, col, op, value = "", value2] = w.split(":");
  const c = Number(col);
  const o = OP_OF.get((op ?? "").toLowerCase()) as CondOp | undefined;
  if (!Number.isInteger(c) || c < 0 || !o) return null;
  return { col: c, op: o, value: dec(value), ...(value2 !== undefined ? { value2: dec(value2) } : {}) };
}

const formatFilter = (f: Filter) => ["filter", f.col, f.op, enc(f.value), ...(f.op === "between" ? [enc(f.value2 ?? "")] : [])].join(":");

/**
 * `green banded large full cols:0,2 sort:1-desc filter:1:gt:100` → TableLook（不認得的字略過）。
 * 欄是 Excel 的欄號（從 0 開始）；篩選的值是 URI 編碼。
 */
export function parseLook(opts: string): TableLook {
  const out: TableLook = {};
  for (const word of opts.split(/\s+/).filter(Boolean)) {
    const w = word.toLowerCase();
    if (w.startsWith("cols:")) {
      const cols = [...new Set(w.slice(5).split(",").map(Number).filter((c) => Number.isInteger(c) && c >= 0))].sort((a, b) => a - b);
      if (cols.length) out.cols = cols;
    } else if (w.startsWith("sort:")) {
      const m = /^sort:(\d+)(-desc)?$/.exec(w);
      if (m) out.sort = { col: Number(m[1]), desc: !!m[2] };
    } else if (w.startsWith("colw:")) {
      const colw: Record<number, number> = {};
      for (const part of w.slice(5).split(",")) {
        const [c, v] = part.split("=").map(Number);
        if (Number.isInteger(c) && c >= 0 && Number.isFinite(v) && v > 0) colw[c] = Math.max(MIN_EMBED_COL_W, Math.min(2000, Math.round(v)));
      }
      if (Object.keys(colw).length) out.colw = colw;
    } else if (w.startsWith("rowh:")) {
      const h = Number(w.slice(5));
      if (w === "rowh:auto") out.rowh = "auto";
      else if (Number.isFinite(h) && h > 0) out.rowh = Math.max(MIN_EMBED_ROW_H, Math.min(400, Math.round(h)));
    } else if (w.startsWith("rh:")) {
      const rh: Record<number, number> = {};
      for (const part of w.slice(3).split(",")) {
        const [r, v] = part.split("=").map(Number);
        if (Number.isInteger(r) && r >= 0 && Number.isFinite(v) && v > 0) rh[r] = Math.max(MIN_EMBED_ROW_H, Math.min(400, Math.round(v)));
      }
      if (Object.keys(rh).length) out.rh = rh;
    } else if (w.startsWith("merge:")) {
      const merge = [...new Set(w.slice(6).split(",").map(Number).filter((c) => Number.isInteger(c) && c >= 0))].sort((a, b) => a - b);
      if (merge.length) out.merge = merge;
    } else if (w.startsWith("prow:")) {
      const rows = w.slice(5).split(",").map(Number).filter((c) => Number.isInteger(c) && c >= 0);
      if (rows.length) out.pivot = { ...out.pivot, rows: [...new Set(rows)] };
    } else if (w.startsWith("pcol:")) {
      const c = Number(w.slice(5));
      if (Number.isInteger(c) && c >= 0) out.pivot = { ...out.pivot, col: c };
    } else if (w.startsWith("pval:")) {
      const values = w
        .slice(5)
        .split(",")
        .map((part) => {
          const [c, fn, sh] = part.split(".");
          const show = SHOW_SHORT_OF[sh ?? ""];
          return { col: Number(c), fn: fn as PivotFn, ...(show ? { show } : {}) };
        })
        .filter((v) => Number.isInteger(v.col) && v.col >= 0 && (PIVOT_FNS as readonly string[]).includes(v.fn));
      if (values.length) out.pivot = { ...out.pivot, values };
    } else if (w === "ptotal:off") {
      out.pivot = { ...out.pivot, noTotals: true };
    } else if (w === "psub:off") {
      out.pivot = { ...out.pivot, noSub: true };
    } else if (w.startsWith("pfa:")) {
      const cols = w.slice(4).split(",").map(Number).filter((c) => Number.isInteger(c) && c >= 0);
      if (cols.length) out.pivot = { ...out.pivot, filterCols: [...new Set(cols)] };
    } else if (w.startsWith("pdesc:")) {
      const cols = w.slice(6).split(",").map(Number).filter((c) => Number.isInteger(c) && c >= 0);
      if (cols.length) out.pivot = { ...out.pivot, desc: [...new Set(cols)] };
    } else if (w.startsWith("phide:")) {
      const m = /^phide:(\d+)=(.*)$/.exec(word);
      if (m) {
        const items = m[2].split(",").filter(Boolean).map(dec);
        if (items.length) out.pivot = { ...out.pivot, hide: { ...out.pivot?.hide, [Number(m[1])]: items } };
      }
    } else if (w.startsWith("pcoll:")) {
      const items = word.slice(6).split(",").filter(Boolean).map(dec);
      if (items.length) out.pivot = { ...out.pivot, collapsed: items };
    } else if (w.startsWith("filter:")) {
      const f = parseFilter(word);
      if (f) (out.filters ??= []).push(f);
    } else if ((THEMES as readonly string[]).includes(w) || w === "plain") out.theme = w as TableLook["theme"];
    else if (w === "banded") out.banded = true;
    else if (w === "unbanded") out.banded = false;
    else if ((TEXT_SIZES as readonly string[]).includes(w)) out.size = w as TableLook["size"];
    else if (w === "full") out.full = true;
    else if (w === "bold") out.bold = true;
    else if (w === "italic") out.italic = true;
    else if (w === "underline") out.underline = true;
    else if (w === "nowrap") out.nowrap = true;
    else if (w.startsWith("align:") && (TABLE_ALIGNS as readonly string[]).includes(w.slice(6))) out.align = w.slice(6) as TableLook["align"];
    else if (w.startsWith("font:")) {
      const f = BLOCK_FONTS.find((x) => x.label.toLowerCase() === dec(word.slice(5)).toLowerCase());
      if (f) out.font = f.label;
    } else if (w.startsWith("color:")) {
      const c = dec(word.slice(6)).toLowerCase();
      if (isInk(c)) out.color = c;
    }
  }
  return out;
}

/** TableLook → 選項文字（固定順序；都沒有是空字串） */
export function formatLook(l: TableLook): string {
  return [
    l.theme,
    l.banded === true ? "banded" : l.banded === false ? "unbanded" : "",
    l.size,
    l.full ? "full" : "",
    l.font ? `font:${enc(l.font)}` : "",
    l.bold ? "bold" : "",
    l.italic ? "italic" : "",
    l.underline ? "underline" : "",
    l.color ? `color:${enc(l.color)}` : "",
    l.align ? `align:${l.align}` : "",
    l.nowrap ? "nowrap" : "",
    l.pivot?.rows?.length ? `prow:${l.pivot.rows.join(",")}` : "",
    l.pivot?.col !== undefined && isPivot(l.pivot) ? `pcol:${l.pivot.col}` : "",
    l.pivot?.values?.length ? `pval:${l.pivot.values.map((v) => `${v.col}.${v.fn}${v.show ? `.${SHOW_SHORT[v.show]}` : ""}`).join(",")}` : "",
    l.pivot?.noTotals && isPivot(l.pivot) ? "ptotal:off" : "",
    l.pivot?.noSub && isPivot(l.pivot) ? "psub:off" : "",
    l.pivot?.filterCols?.length && isPivot(l.pivot) ? `pfa:${l.pivot.filterCols.join(",")}` : "",
    ...(isPivot(l.pivot)
      ? Object.entries(l.pivot.hide ?? {})
          .filter(([, items]) => items.length)
          .sort((a, b) => Number(a[0]) - Number(b[0]))
          .map(([c, items]) => `phide:${c}=${items.map(enc).join(",")}`)
      : []),
    l.pivot?.desc?.length && isPivot(l.pivot) ? `pdesc:${l.pivot.desc.join(",")}` : "",
    l.pivot?.collapsed?.length && isPivot(l.pivot) ? `pcoll:${l.pivot.collapsed.map(enc).join(",")}` : "",
    l.cols?.length ? `cols:${l.cols.join(",")}` : "",
    l.sort ? `sort:${l.sort.col}${l.sort.desc ? "-desc" : ""}` : "",
    ...(l.filters ?? []).map(formatFilter),
    l.colw && Object.keys(l.colw).length
      ? `colw:${Object.entries(l.colw)
          .sort((a, b) => Number(a[0]) - Number(b[0]))
          .map(([c, v]) => `${c}=${Math.round(v)}`)
          .join(",")}`
      : "",
    l.rowh === "auto" ? "rowh:auto" : l.rowh ? `rowh:${Math.round(l.rowh)}` : "",
    l.rh && Object.keys(l.rh).length
      ? `rh:${Object.entries(l.rh)
          .sort((a, b) => Number(a[0]) - Number(b[0]))
          .map(([r, v]) => `${r}=${Math.round(v)}`)
          .join(",")}`
      : "",
    l.merge?.length ? `merge:${l.merge.join(",")}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** 這個位置的資料檢視（欄、排序、篩選）有沒有設 */
export const hasView = (l: TableLook) => !!(l.cols?.length || l.sort || l.filters?.length || l.merge?.length || isPivot(l.pivot));

/** 這個位置的樣子（顏色、字、欄寬、列高）有沒有設 */
export const hasStyle = (l: TableLook) =>
  !!(
    l.theme ||
    l.banded !== undefined ||
    l.size ||
    l.rowh ||
    (l.rh && Object.keys(l.rh).length) ||
    (l.colw && Object.keys(l.colw).length) ||
    hasTextStyle(l)
  );

/** 文字的樣式（Text 分頁）有沒有設 */
export const hasTextStyle = (l: TableLook) => !!(l.font || l.bold || l.italic || l.underline || l.color || l.align || l.nowrap || l.size);

/** 只留資料檢視（回到 Excel 的樣子） */
export const viewOnly = (l: TableLook): TableLook => ({ cols: l.cols, sort: l.sort, filters: l.filters, merge: l.merge, pivot: l.pivot });
/** 只留樣子（顯示全部列與欄） */
export const styleOnly = (l: TableLook): TableLook => {
  const { cols: _c, sort: _s, filters: _f, merge: _m, pivot: _p, ...rest } = l;
  return rest;
};

/** 每一欄的名稱：有標題列時是最下面一列標題的顯示文字，沒有（或空的）是「Column A」 */
export function columnNames(json: string, id: string): string[] | null {
  const wb = parseWorkbook(json);
  const t = wb.sheets.flatMap((s) => s.tables).find((x) => x.id === id);
  if (!t) return null;
  const calc = new Calc(wb);
  return Array.from({ length: t.cols }, (_x, c) => {
    const head = t.hr ? show(calc.value(t.id, t.hr - 1, c), t.cells[key(t.hr - 1, c)]?.s).text.trim() : "";
    return head || `Column ${colName(c)}`;
  });
}

/** 選單用的欄名：「A · 標題」 */
export function columnLabels(json: string, id: string): string[] | null {
  return columnNames(json, id)?.map((n, c) => (n.startsWith("Column ") ? n : `${colName(c)} · ${n}`)) ?? null;
}

const svg = (inner: string) =>
  `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const ICONS = {
  table: svg('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 6.5h12M6.5 6.5V13"/>'),
  filter: svg('<path d="M2.5 4h11M4.5 8h7M6.5 12h3"/>'),
  sort: svg('<path d="M5 3v10M2.5 10.5 5 13l2.5-2.5M11 13V3M8.5 5.5 11 3l2.5 2.5"/>'),
  props: svg('<path d="M2.5 4.5h7M2.5 8h11M2.5 11.5h5"/><circle cx="12" cy="4.5" r="1.4"/><circle cx="10" cy="11.5" r="1.4"/>'),
  pivot: svg('<rect x="2" y="2" width="12" height="12" rx="1.5"/><path d="M2 6h12M6 2v12M9 9.5h3M10.5 8v3"/>'),
  style: svg('<path d="M3 13c1.5 0 2.5-1 2.5-2.5a1.8 1.8 0 0 1 3.6 0C9.1 12 7.5 13 3 13Z"/><path d="m8 8.6 5-5.6"/>'),
};

/**
 * 嵌入表格選取時的外框（參考 Notion 的 Linked database）：上方工具列（表格名稱、來源的 Excel、Filter、Sort、
 * Properties、Style）、篩選與排序的小標籤（點了打開那一項），下方「＋ New」（在 Excel 加一列）。
 * 平常藏起來，看起來像貼上的表格（CSS 只在 `.row.selected` 時顯示）。Editor 依 `data-sec` 打開 `TableLookMenu` 的那一部分。
 */
export function tableChrome(json: string, id: string, name: string, look: TableLook): { bar: HTMLElement[]; chips: HTMLElement | null; newRow: HTMLElement | null } {
  const names = columnNames(json, id) ?? [];
  const nameOf = (c: number) => names[c] ?? `Column ${colName(c)}`;
  const title = document.createElement("span");
  title.className = "xe-title";
  title.innerHTML = ICONS.table;
  title.append(name);
  const gap = document.createElement("span");
  gap.className = "xe-gap";
  const tool = (sec: keyof typeof ICONS, label: string, on: boolean, tip: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `xe-tool${on ? " on" : ""}`;
    b.dataset.sec = sec;
    b.title = tip;
    b.innerHTML = ICONS[sec];
    b.append(label);
    return b;
  };
  const hidden = look.cols?.length ? names.length - look.cols.filter((c) => c < names.length).length : 0;
  const bar = [
    title,
    gap,
    tool("filter", "Filter", !!look.filters?.length, "Only show rows that match, in this copy"),
    tool("sort", "Sort", !!look.sort, "Sort the rows in this copy"),
    tool("pivot", "Pivot", isPivot(look.pivot), "Group rows and add up values (pivot table), in this copy"),
    tool("props", hidden ? `${hidden} hidden` : "Properties", !!(hidden || look.merge?.length), "Show, hide or merge columns in this copy"),
    tool("style", "Style", false, "Colors, text size, row height and column widths in this copy"),
  ];
  let chips: HTMLElement | null = null;
  const pivot = isPivot(look.pivot) ? look.pivot : null;
  if (look.sort || look.filters?.length || pivot) {
    chips = document.createElement("div");
    chips.className = "xe-chips";
    const chip = (sec: string, text: string) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "xe-chip";
      b.dataset.sec = sec;
      b.textContent = text;
      chips!.append(b);
    };
    if (pivot) {
      const by = (pivot.rows ?? []).map(nameOf).join(" › ") || "All rows";
      const vals = (pivot.values ?? []).map((v) => `${PIVOT_FN_LABEL[v.fn]} of ${nameOf(v.col)}`).join(", ") || "Count";
      chip("pivot", `Pivot: ${by}${pivot.col !== undefined ? ` × ${nameOf(pivot.col)}` : ""} → ${vals}`);
    }
    if (look.sort) chip("sort", `${look.sort.desc ? "↓" : "↑"} ${nameOf(look.sort.col)}`);
    for (const f of look.filters ?? []) {
      const value = NO_VALUE.includes(f.op) ? "" : f.op === "between" ? ` ${f.value} – ${f.value2 ?? ""}` : f.value ? ` ${f.value}` : "";
      chip("filter", `${nameOf(f.col)}: ${COND_LABEL[f.op]}${value}`);
    }
  }
  // 樞紐分析的格子是算出來的：不加列
  if (pivot) return { bar, chips, newRow: null };
  const newRow = document.createElement("button");
  newRow.type = "button";
  newRow.className = "xe-newrow";
  newRow.title = "Add a row to the table in Excel";
  newRow.textContent = "+ New";
  return { bar, chips, newRow };
}

/** 一開始的樞紐分析設定（第一個文字欄分組、第一個數字欄加總），用表格現在看得到的內文列 */
export function defaultPivotFor(json: string, id: string): PivotSpec {
  const wb = parseWorkbook(json);
  const t = wb.sheets.flatMap((s) => s.tables).find((x) => x.id === id);
  if (!t) return { rows: [0], values: [{ col: 0, fn: "count" }] };
  const calc = new Calc(wb);
  const hidden = new Set([...(t.hideR ?? []), ...hiddenRows(t, calc)]);
  const body = Array.from({ length: t.rows - t.fr - t.hr }, (_x, i) => t.hr + i).filter((r) => !hidden.has(r));
  return defaultPivot(t, calc, body);
}

/** 活頁簿 JSON 裡 id 的表格或圖表 → 顯示用的元素與名稱（找不到是 null）。 */
/**
 * 圖表畫成靜態 SVG 用的 `renderToStaticMarkup`：react-dom/server 有 400 多 kB，用到圖表嵌入才載入（三個 App 的主程式都不帶它）。
 * 還沒載入回傳 null 並開始載入，載入後 `refsChanged` 讓編輯器重畫。
 */
let staticRender: ((el: ReactElement) => string) | null = null;
let renderLoading = false;
function staticRenderer() {
  if (!staticRender && !renderLoading) {
    renderLoading = true;
    void import("react-dom/server").then((m) => {
      staticRender = m.renderToStaticMarkup;
      refsChanged();
    });
  }
  return staticRender;
}

/** 測試與預先載入用：等圖表的畫法載入完 */
export async function loadChartRenderer(): Promise<void> {
  staticRenderer();
  if (!staticRender) staticRender = (await import("react-dom/server")).renderToStaticMarkup;
}

export function renderSheetObject(
  json: string,
  id: string,
  look: TableLook = {},
): { el: HTMLElement; name: string; kind: SheetObject["kind"]; table?: Table } | null {
  const wb = parseWorkbook(json);
  const calc = new Calc(wb);
  for (const s of wb.sheets) {
    const t = s.tables.find((x) => x.id === id);
    if (t) return { el: tableElement(t, calc, look), name: t.name, kind: "table", table: t };
    const ch = s.charts.find((x) => x.id === id);
    if (ch) {
      const table = wb.sheets.flatMap((x) => x.tables).find((x) => x.id === ch.table) ?? null;
      return { el: chartElement(ch, table, calc), name: chartName(ch), kind: "chart" };
    }
  }
  return null;
}

const BORDER: Record<string, "borderTop" | "borderRight" | "borderBottom" | "borderLeft"> = { t: "borderTop", r: "borderRight", b: "borderBottom", l: "borderLeft" };

/** 表格：標題列、標題欄、表尾列照主題上色；格子帶 data-r／data-c（在文件裡編輯用） */
export function tableElement(t: Table, calc: Calc, look: TableLook = {}): HTMLElement {
  if (isPivot(look.pivot)) return pivotElement(t, calc, look);
  const wrap = document.createElement("div");
  wrap.className = "xl-embed xl-table-wrap";
  const table = document.createElement("table");
  const theme = look.theme ?? t.theme;
  const banded = look.banded ?? t.banded;
  table.className = [
    "xl-table",
    `theme-${theme}`,
    look.size ? `size-${look.size}` : "",
    "full",
    look.bold ? "xe-bold" : "",
    look.italic ? "xe-italic" : "",
    look.underline ? "xe-underline" : "",
    look.nowrap ? "xe-nowrap" : "",
  ]
    .filter(Boolean)
    .join(" ");
  // 字型、文字顏色整張表格一起（格子自己設的顏色仍然蓋過）
  const font = tableFont(look.font);
  if (font) table.style.fontFamily = font;
  if (look.color) table.style.color = inkCss("tc", look.color);
  const hidR = new Set([...(t.hideR ?? []), ...hiddenRows(t, calc)]);
  const hidC = new Set(t.hideC ?? []);
  // 這個位置自己的篩選與要顯示的欄
  for (const r of filteredOut(t, calc, look.filters ?? [])) hidR.add(r);
  const only = look.cols?.length ? new Set(look.cols) : null;
  let rows = Array.from({ length: t.rows }, (_x, r) => r).filter((r) => !hidR.has(r));
  const cols = Array.from({ length: t.cols }, (_x, c) => c).filter((c) => !hidC.has(c) && (!only || only.has(c)));
  // 排序：只動內文列；排序之後內文裡的合併格子拆開畫（列不再相鄰）
  const sort = look.sort && look.sort.col < t.cols ? look.sort : null;
  if (sort) {
    const isBody = (r: number) => r >= t.hr && r < t.rows - t.fr;
    const keyOf = new Map(rows.filter(isBody).map((r) => [r, sortKey(calc.value(t.id, r, sort.col))]));
    const body = rows.filter(isBody).sort((a, b) => compareKeys(keyOf.get(a)!, keyOf.get(b)!, sort.desc) || a - b);
    rows = [...rows.filter((r) => r < t.hr), ...body, ...rows.filter((r) => r >= t.rows - t.fr)];
  }
  const looks = ruleLooks(t, calc);
  const group = document.createElement("colgroup");
  const widthOf = (c: number) => look.colw?.[c] ?? t.colW[c];
  const total = cols.reduce((a, c) => a + widthOf(c), 0) || 1;
  for (const c of cols) {
    const col = document.createElement("col");
    // 跟文件的文字框一樣寬（使用者：「插入的表格要適合文件中輸入框的寬」）：欄寬照比例（這個位置調過的，或 Excel 的）
    col.style.width = `${((widthOf(c) / total) * 100).toFixed(2)}%`;
    col.dataset.c = String(c);
    col.dataset.w = String(widthOf(c));
    group.append(col);
  }
  // 合併相同的值（使用者：「增加一個功能可以選擇把相同的欄位合併」）：選的欄裡，畫面上上下相鄰、顯示文字一樣
  // （不是空的）的內文格子合成一格；Excel 自己合併的格子不動。spanOf：第一格要跨幾列，skip：被併掉的格子
  const spanOf = new Map<string, number>();
  const skip = new Set<string>();
  const shownCols = new Set(cols);
  const bodyRows = rows.filter((r) => r >= t.hr && r < t.rows - t.fr);
  for (const c of look.merge ?? []) {
    if (!shownCols.has(c)) continue;
    const text = (r: number) => (mergeAt(t, r, c) ? null : show(calc.value(t.id, r, c), t.cells[key(r, c)]?.s).text.trim() || null);
    for (let i = 0; i < bodyRows.length; ) {
      const v = text(bodyRows[i]);
      let j = i + 1;
      while (v !== null && j < bodyRows.length && text(bodyRows[j]) === v) j++;
      if (j - i > 1) {
        spanOf.set(key(bodyRows[i], c), j - i);
        for (let k = i + 1; k < j; k++) skip.add(key(bodyRows[k], c));
      }
      i = j;
    }
  }
  table.append(group);
  const body = document.createElement("tbody");
  for (const r of rows) {
    const tr = document.createElement("tr");
    const region = r < t.hr ? "h" : r >= t.rows - t.fr ? "f" : banded && (r - t.hr) % 2 === 1 ? "band" : "";
    if (region) tr.className = region;
    // Excel 裡調過的列高照著用（表格的列高是最小值，內容多時照樣撐開）
    // 列高：這一列調過的 → 這個位置所有列的 → Excel 的（rowh 是 auto 就照內容）；這個位置調過的列內距變小（xe-h）
    tr.dataset.r = String(r);
    const own = look.rh?.[r] ?? (typeof look.rowh === "number" ? look.rowh : undefined);
    const h = own ?? (look.rowh === "auto" ? undefined : t.rowH[String(r)]);
    if (h) tr.style.height = `${h}px`;
    if (own) tr.classList.add("xe-h");
    for (const c of cols) {
      if (skip.has(key(r, c))) continue;
      const m0 = mergeAt(t, r, c);
      const m = sort && m0 && m0.r1 >= t.hr && m0.r0 < t.rows - t.fr ? null : m0;
      // 合併範圍只在左上角（看得到的第一列、第一欄）畫一格
      if (m && (rows.find((x) => x >= m.r0) !== r || cols.find((x) => x >= m.c0) !== c)) continue;
      const head = r < t.hr || c < t.hc;
      const td = document.createElement(head ? "th" : "td");
      td.dataset.r = String(m ? m.r0 : r);
      td.dataset.c = String(m ? m.c0 : c);
      if (c < t.hc && r >= t.hr && r < t.rows - t.fr) td.className = "hc";
      if (m) {
        const rs = rows.filter((x) => x >= m.r0 && x <= m.r1).length;
        const cs = cols.filter((x) => x >= m.c0 && x <= m.c1).length;
        if (rs > 1) td.rowSpan = rs;
        if (cs > 1) td.colSpan = cs;
      }
      const span = spanOf.get(key(r, c));
      if (span) {
        td.rowSpan = span;
        td.classList.add("xe-merged");
      }
      const s = t.cells[key(r, c)]?.s;
      const sh = show(calc.value(t.id, r, c), s);
      const lk = looks.get(key(r, c));
      const ls = lk ? LOOK_STYLE[lk] : null;
      td.style.textAlign = look.align ?? sh.align;
      if (s?.b || ls?.bold) td.style.fontWeight = "600";
      if (s?.i) td.style.fontStyle = "italic";
      const deco = [s?.u && "underline", s?.st && "line-through"].filter(Boolean).join(" ");
      if (deco) td.style.textDecoration = deco;
      const color = ls?.color ?? s?.color ?? (sh.error || (sh.negative && s?.fmt === "currency") ? "var(--ed-danger)" : undefined);
      if (color) td.style.color = color;
      const fill = ls?.fill ?? s?.fill;
      if (fill) td.style.background = fill;
      if (s?.fs) td.style.fontSize = `${s.fs}px`;
      if (s?.va) td.style.verticalAlign = s.va;
      if (s?.wrap) td.classList.add("wrap");
      for (const ch of s?.bd ?? "") if (BORDER[ch]) td.style[BORDER[ch]] = "1.5px solid currentColor";
      td.textContent = sh.check !== undefined ? (sh.check ? "☑" : "☐") : sh.stars !== undefined ? "★".repeat(sh.stars) : sh.text;
      if (sh.stars !== undefined) td.classList.add("stars");
      if (sh.error) td.title = sh.error;
      // 拖格子的右緣改欄寬、下緣改列高（選取表格之後；Editor 交給 embedEdit 的 startEmbedResize）
      const inM = m ? cols.filter((x) => x >= m.c0 && x <= m.c1) : [];
      const lastC = inM.length ? inM[inM.length - 1] : c;
      if (lastC !== cols[cols.length - 1]) {
        const rs = document.createElement("span");
        rs.className = "xe-colrs";
        rs.dataset.col = String(lastC);
        td.append(rs);
      }
      // 每一格的下緣都可以拖（跨好幾列的格子沒有：它的下緣不是同一列）
      if (td.rowSpan <= 1) {
        const rs = document.createElement("span");
        rs.className = "xe-rowrs";
        td.append(rs);
      }
      tr.append(td);
    }
    body.append(tr);
  }
  table.append(body);
  wrap.append(table);
  return wrap;
}

/**
 * 樞紐分析的表格：來源先拿掉篩選掉的列（Excel 的篩選、藏起來的列、這個位置的篩選），算成一張虛擬的表格，
 * 再照一般表格畫——排序、合併相同的值的欄號換成輸出的欄（列欄位、值）；欄寬、列高本來就照輸出的欄列記。
 * 格子是算出來的，不能在文件裡改（外層 `xe-pivot`，Editor 認得）。
 */
function pivotElement(t: Table, calc: Calc, look: TableLook): HTMLElement {
  const base = look.pivot!;
  const body = pivotBody(t, calc, look);
  const names = headerNames(t, calc);
  // 工具列的 Sort（Excel 欄號）換成樞紐分析自己的排序：列、欄欄位由大到小，或照某個值排分組
  let spec = base;
  if (look.sort) {
    const vi = (base.values ?? []).findIndex((v) => v.col === look.sort!.col);
    if (base.rows?.includes(look.sort.col) || base.col === look.sort.col)
      spec = { ...base, sortBy: undefined, desc: [...(base.desc ?? []).filter((c) => c !== look.sort!.col), ...(look.sort.desc ? [look.sort.col] : [])] };
    else if (vi >= 0) spec = { ...base, sortBy: { value: vi, desc: look.sort.desc } };
  }
  const res = pivotTable(t, calc, body, spec, names);
  const vcalc = new Calc({ sheets: [{ id: "pivot", name: "Pivot", tables: [res.table], charts: [] }] }, calc.now);
  const merge = (look.merge ?? []).map((c) => res.rowFieldAt.indexOf(c)).filter((i) => i >= 0);
  const el = tableElement(res.table, vcalc, { ...look, pivot: undefined, filters: undefined, cols: undefined, sort: undefined, merge: merge.length ? merge : undefined });
  el.classList.add("xe-pivot");
  // 小計列、外層分組的收合按鈕（像 Excel 的 −／＋）
  const trOf = (r: number) => el.querySelector<HTMLElement>(`tr[data-r="${r}"]`);
  for (const r of res.subRows) trOf(r)?.classList.add("xe-pv-sub");
  for (const g of res.groups) {
    const cell = trOf(g.row)?.querySelector<HTMLElement>('[data-c="0"]');
    if (!cell) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "xe-pv-toggle";
    b.dataset.key = g.key;
    b.title = g.collapsed ? `Expand ${g.key}` : `Collapse ${g.key}`;
    b.textContent = g.collapsed ? "+" : "−";
    cell.prepend(b);
    if (g.collapsed) trOf(g.row)?.classList.add("xe-pv-sub");
  }
  return el;
}

/** 樞紐分析的來源列：內文列拿掉 Excel 的篩選、藏起來的列、這個位置的篩選 */
function pivotBody(t: Table, calc: Calc, look: TableLook): number[] {
  const hidden = new Set([...(t.hideR ?? []), ...hiddenRows(t, calc), ...filteredOut(t, calc, look.filters ?? [])]);
  return Array.from({ length: t.rows - t.fr - t.hr }, (_x, i) => t.hr + i).filter((r) => !hidden.has(r));
}

const headerNames = (t: Table, calc: Calc) =>
  Array.from({ length: t.cols }, (_x, c) => (t.hr ? show(calc.value(t.id, t.hr - 1, c), t.cells[key(t.hr - 1, c)]?.s).text.trim() : "") || `Column ${colName(c)}`);

/** 欄位清單要的資料：每一欄是不是數字、所有項目（照這個位置的篩選） */
export function pivotFields(json: string, id: string, look: TableLook): { numeric: boolean[]; items: (c: number) => string[] } | null {
  const wb = parseWorkbook(json);
  const t = wb.sheets.flatMap((s) => s.tables).find((x) => x.id === id);
  if (!t) return null;
  const calc = new Calc(wb);
  const body = pivotBody(t, calc, look);
  return { numeric: Array.from({ length: t.cols }, (_x, c) => isNumericField(t, calc, body, c)), items: (c) => fieldItems(t, calc, body, c) };
}

/** 圖表：跟試算表同一個 SVG，寬度跟著文件縮放 */
export function chartElement(ch: Chart, table: Table | null, calc: Calc): HTMLElement {
  const box = document.createElement("div");
  box.className = "xl-embed xl-chart";
  box.style.maxWidth = `${ch.w}px`;
  if (ch.title) {
    const title = document.createElement("div");
    title.className = "sc-chart-title";
    title.textContent = ch.title;
    box.append(title);
  }
  const data = table ? chartData(ch, table, calc) : null;
  if (!data || !data.series.length || !data.categories.length) {
    const n = document.createElement("div");
    n.className = "pe-note";
    n.textContent = data ? "No numbers to chart in this range." : "The table for this chart was deleted.";
    box.append(n);
    return box;
  }
  const plotH = ch.h - (ch.title ? 30 : 8);
  const render = staticRenderer();
  if (!render) {
    // react-dom/server 還沒載入：先空著，載入後所有編輯器重畫（`refsChanged`）
    const wait = document.createElement("div");
    wait.className = "pe-note";
    wait.style.height = `${plotH}px`;
    box.append(wait);
    return box;
  }
  const inner = document.createElement("div");
  inner.innerHTML = render(<Plot data={data} type={ch.type} w={ch.w} h={plotH} legend={ch.legend} />);
  const svg = inner.querySelector("svg");
  if (svg) {
    // 固定的寬高換成 viewBox：跟著文件的寬度縮放
    const w = svg.getAttribute("width");
    const h = svg.getAttribute("height");
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.setAttribute("width", "100%");
    svg.removeAttribute("height");
  }
  box.append(...inner.childNodes);
  return box;
}
