/**
 * 自動換行的列高（同 Excel：格子設了 Wrap text 或內容有換行，文字超出欄寬就排到下一行，列高自動加高）。
 * `fitRows` 在 SheetView 的 `modify` 裡每次改完執行：內容、欄寬、字級、換行設定改變時，列高不夠就加高。
 * 使用者自己拖了列高（`rowH` 換了）的那次不動，否則拖不矮。
 */
import { Calc, isFormula, show } from "./calc";
import { key, rowHeight, setRowHeights, unkey, type Table, type Workbook } from "./model";

/** 文字寬度（px）；字型是 CSS 的 font 簡寫 */
export type Measure = (text: string, font: string) => number;

let ctx: CanvasRenderingContext2D | null | undefined;
let family = "";
const canvasMeasure: Measure = (text, font) => {
  if (ctx === undefined) ctx = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!ctx) return text.length * 7; // jsdom 沒有 canvas：照字數估
  ctx.font = font;
  return ctx.measureText(text).width;
};
const fontFamily = () => {
  if (!family && typeof document !== "undefined") {
    const el = document.querySelector(".sc") ?? document.body;
    family = el ? getComputedStyle(el).fontFamily : "";
  }
  return family || "sans-serif";
};

/** 格子左右內距（`.sc` 的 padding 0 7px） */
const PAD_X = 14;
/** 上下內距加框線（自動換行的格子 paddingTop／Bottom 3px） */
const PAD_Y = 8;
/** 行高倍數（TableView 自動換行時 lineHeight 1.3） */
const LINE = 1.3;

/** 文字在寬度 w 裡排成幾行：照 CSS 在空白處斷行，中文逐字可斷，單一個字比欄寬還長就硬斷（break-word） */
export function lineCount(text: string, w: number, width: (s: string) => number): number {
  let n = 0;
  for (const para of text.split("\n")) {
    n++;
    let line = "";
    const tokens = para.match(/[⺀-￯]|[^\s⺀-￯]+\s*|\s+/g) ?? [];
    for (const tok of tokens) {
      if (line && width((line + tok).trimEnd()) > w) {
        n++;
        line = "";
        if (!tok.trim()) continue;
      }
      line += tok;
      while (line.length > 1 && width(line.trimEnd()) > w) {
        let k = line.length - 1;
        while (k > 1 && width(line.slice(0, k)) > w) k--;
        n++;
        line = line.slice(k);
      }
    }
  }
  return n;
}

/** 一列放得下所有自動換行格子需要的高度（沒有要換行的格子是 0） */
function neededHeights(t: Table, text: (r: number, c: number) => string, measure: Measure): Map<number, number> {
  const out = new Map<number, number>();
  const merged = (r: number, c: number) => t.merges?.some((m) => m.r0 <= r && r <= m.r1 && m.c0 <= c && c <= m.c1);
  for (const [k, cell] of Object.entries(t.cells)) {
    const [r, c] = unkey(k);
    if (r >= t.rows || c >= t.cols || !cell.v) continue;
    const wrap = !!cell.s?.wrap;
    if (!wrap && !cell.v.includes("\n") && !isFormula(cell.v)) continue;
    if (merged(r, c)) continue;
    const s = text(r, c);
    if (!s || (!wrap && !s.includes("\n"))) continue;
    const fs = cell.s?.fs ?? 13;
    const font = `${cell.s?.i ? "italic " : ""}${cell.s?.b ? 600 : 400} ${fs}px ${fontFamily()}`;
    const lines = wrap ? lineCount(s, (t.colW[c] ?? 110) - PAD_X, (x) => measure(x, font)) : s.split("\n").length;
    if (lines < 2) continue;
    const h = Math.ceil(lines * fs * LINE + PAD_Y);
    out.set(r, Math.max(out.get(r) ?? 0, h));
  }
  return out;
}

/** 改完的活頁簿：有改到的表格，列高放不下自動換行的內容就加高（`before` 是改之前的，用來判斷哪些表格改了） */
export function fitRows(wb: Workbook, before?: Workbook, measure: Measure = canvasMeasure): Workbook {
  const prev = new Map(before?.sheets.flatMap((s) => s.tables).map((t) => [t.id, t]) ?? []);
  let calc: Calc | null = null;
  let out = wb;
  for (const t of wb.sheets.flatMap((s) => s.tables)) {
    const p = prev.get(t.id);
    if (p === t || (p && p.rowH !== t.rowH)) continue;
    const text = (r: number, c: number) => {
      const cell = t.cells[key(r, c)];
      if (!cell) return "";
      if (!isFormula(cell.v)) return cell.v;
      calc ??= new Calc(wb);
      return show(calc.value(t.id, r, c), cell.s).text;
    };
    for (const [r, h] of neededHeights(t, text, measure)) {
      if (h > rowHeight(t, r)) out = setRowHeights(out, t.id, [r], h);
    }
  }
  return out;
}
