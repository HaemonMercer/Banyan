/**
 * 表格。兩種，都能讀、能編輯，改完照原本的寫法寫回去（`TableData.md`）：
 *
 * 1. 簡單表格＝Markdown 表格（GFM 的 | 表格，`markdown.ts` 開了 markdown-it 的 table 規則；新的表格預設、貼上的）：
 *
 *   |標題|標題|
 *   |---|:---:|
 *   |內容|內容|
 *
 *    一定有標題列；第二行是對齊（`align`）。儲存格內容是行內 Markdown 原始碼（`\|` 是 |、換行寫成 <br>）。
 *    沒有標題欄、欄寬（只有 HTML 表格有）。
 *
 * 2. 進階表格＝HTML 區塊（可以用 Excel 的公式，`tableCalc.ts`；還有標題欄、欄寬）：
 *
 *   <table>
 *   <tr><th>標題</th><th>標題</th></tr>
 *   <tr><td>內容</td><td>內容</td></tr>
 *   </table>
 *
 * 每一列一行、中間不能有空行（HTML 區塊遇到空行就結束）。任何 CommonMark 渲染器都會照樣輸出。
 * 儲存格內容是純文字（換行寫成 <br>）。標題欄（第一欄）寫成 `<th scope="row">`，和標題列分得開。
 * 調過欄寬的表格在 `<table>` 下一行寫 `<colgroup><col style="width: 120px">…</colgroup>`（每一欄都寫，px）。
 * 公式格寫成 `<td data-f="=SUM(B2:B3)">6</td>`：公式在 `data-f`、格子裡是算好的值（別的渲染器、匯出看到的是值）。
 *
 * 兩種互換：`toSimpleTable`（公式換成值，拿掉標題欄、欄寬）、`toAdvancedTable`。
 *
 * 編輯照內建 Excel 表格的操作（`TableEditor.tsx`）；這裡是它用的純函式，範圍一律是 `CellRect`。
 */

import { colName, escapeHtml as esc } from "../util/basics";
import { isFormula, shiftCell, shiftLines, tableValues } from "./tableCalc";

export interface TableData {
  /** 每一列的儲存格文字 */
  rows: string[][];
  /** 第一列是標題列（<th>） */
  header: boolean;
  /** 第一欄是標題欄（<th scope="row">） */
  headerCol?: boolean;
  /** 每一欄的寬度（px）；沒有＝照內容自動 */
  widths?: number[];
  /** Markdown 表格（| 表格）：格子是行內 Markdown，一定有標題列，沒有標題欄、欄寬 */
  md?: boolean;
  /** Markdown 表格每一欄的對齊；沒有＝都是預設 */
  align?: Align[];
}

/** 欄的對齊（Markdown 表格的分隔列 `:---`、`:---:`、`---:`）；空字串＝預設 */
export type Align = "" | "left" | "center" | "right";

/** 欄寬的範圍（px） */
export const MIN_COL_W = 40;
export const MAX_COL_W = 1200;
const clampW = (w: number) => Math.round(Math.max(MIN_COL_W, Math.min(MAX_COL_W, w)));

/** 欄寬補齊到 n 欄（多的拿掉，少的照最後一欄） */
function fitWidths(w: number[], n: number): number[] {
  return Array.from({ length: n }, (_x, i) => w[i] ?? w[w.length - 1]);
}

/** 格子範圍（包含兩端） */
export interface CellRect {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

export function isTableBlock(text: string): boolean {
  return isHtmlTable(text) || isPipeTable(text);
}

const isHtmlTable = (text: string) => /^\s*<table\b[^>]*>/i.test(text) && /<\/table>\s*$/i.test(text);

// ─── Markdown 表格 ───────────────────────────────────────────────

/** 分隔列的一格：`---`、`:--`、`:-:`、`--:` */
const DELIM_CELL = /^\s*(:?)-+(:?)\s*$/;

/** 拆一列：沒有被反斜線跳脫的 | 才是分隔（和 markdown-it 一樣，程式碼裡的 | 也要跳脫），頭尾的 | 不算 */
export function splitPipeRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "|" && s[i - 1] !== "\\") {
      cells.push(cur);
      cur = "";
    } else cur += s[i];
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

/** 整段都是一個 Markdown 表格（標題列＋分隔列＋內容列，沒有空行；格子數和 markdown-it 的規則一樣要對得上） */
export function isPipeTable(text: string): boolean {
  const lines = text.replace(/\n+$/, "").split("\n");
  if (lines.length < 2 || !lines.every((l) => l.includes("|") && l.trim())) return false;
  // 程式碼區塊的縮排（4 格以上）不算
  if (lines.some((l) => /^(?: {4}|\t)/.test(l))) return false;
  const delim = splitPipeRow(lines[1]);
  if (!delim.every((c) => DELIM_CELL.test(c))) return false;
  return splitPipeRow(lines[0]).length === delim.length;
}

/**
 * 貼上的文字裡，列與列之間隔著空行的 Markdown 表格接起來（從聊天視窗、網頁複製時每一行常變成一段，
 * 中間多了空行；Markdown 的表格遇到空行就結束，結果每一列都變成一段文字）。
 * 要有標題列＋分隔列（格子數對得上）才算表格；只拿掉表格裡的空行，其他文字、程式碼區塊裡的不動。
 */
export function joinPipeTables(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const isRow = (l: string | undefined) => l !== undefined && /^\s{0,3}\|.*\|\s*$/.test(l);
  const blank = (l: string | undefined) => l !== undefined && !l.trim();
  /** i 之後第一個不是空行的行 */
  const next = (i: number) => {
    let j = i + 1;
    while (blank(lines[j])) j++;
    return j;
  };
  const out: string[] = [];
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(l)?.[1];
    if (fence) {
      if (f && f[0] === fence[0] && f.length >= fence.length) fence = null;
      out.push(l);
      continue;
    }
    if (f) {
      fence = f;
      out.push(l);
      continue;
    }
    const d = next(i);
    if (isRow(l) && d > i + 1 && isRow(lines[d]) && isPipeTable(l + "\n" + lines[d])) {
      // 標題列＋分隔列，後面隔著空行的列一起接上
      out.push(l, lines[d]);
      i = d;
      // 下一個表格（標題列＋分隔列）不接
      const starts = (k: number) => isRow(lines[next(k)]) && isPipeTable(lines[k] + "\n" + lines[next(k)]);
      for (let k = next(i); isRow(lines[k]) && !starts(k); k = next(i)) {
        out.push(lines[k]);
        i = k;
      }
      continue;
    }
    out.push(l);
  }
  return out.join("\n");
}

/** 格子的原始碼 → 格子的內容：`\|` 是 |，<br> 是換行 */
const fromPipeCell = (s: string) => s.replace(/\\\|/g, "|").replace(/<br\s*\/?>/gi, "\n");
/** 格子的內容 → 原始碼（| 要跳脫、換行寫成 <br>，表格的一列只能一行） */
const toPipeCell = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>").trim();

function parsePipeTable(text: string): TableData {
  const lines = text.replace(/\n+$/, "").split("\n");
  const head = splitPipeRow(lines[0]);
  const n = head.length;
  const align = splitPipeRow(lines[1]).map((c): Align => {
    const m = DELIM_CELL.exec(c)!;
    return m[1] && m[2] ? "center" : m[2] ? "right" : m[1] ? "left" : "";
  });
  // 內容列的格子數和標題列一樣（多的不顯示、少的補空格，和 markdown-it 一樣）
  const rows = [head, ...lines.slice(2).map(splitPipeRow)].map((r) => Array.from({ length: n }, (_x, i) => fromPipeCell(r[i] ?? "")));
  return { rows, header: true, md: true, ...(align.some(Boolean) ? { align } : {}) };
}

const DELIM: Record<Align, string> = { "": "---", left: ":---", center: ":---:", right: "---:" };

/**
 * 寫成 Markdown 表格（一律有標題列；不對齊欄寬，改一格只動那一行）。
 * 緊湊的寫法（使用者 2026-12-08）：`|Test|ff|`、`|---|---|`，格子前後不加空白；空的格子寫一個空白（`| |`），不寫成 `||`。
 */
export function tableMarkdown(d: TableData): string {
  const rows = normalize(d.rows.length ? d.rows : [[""]]);
  const n = rows[0].length;
  const line = (cells: string[]) => "|" + cells.map((c) => c || " ").join("|") + "|";
  const align = fitAlign(d.align, n);
  return [line(rows[0].map(toPipeCell)), line(align.map((a) => DELIM[a])), ...rows.slice(1).map((r) => line(r.map(toPipeCell)))].join("\n");
}

/** 對齊補齊到 n 欄（新的欄是預設） */
function fitAlign(a: Align[] | undefined, n: number): Align[] {
  return Array.from({ length: n }, (_x, i) => a?.[i] ?? "");
}

/** 寫回原始碼：照原本的寫法（Markdown 表格或 HTML 區塊） */
export function tableSource(d: TableData): string {
  return d.md ? tableMarkdown(d) : tableHtml(d);
}

/** 設定 c0…c1 欄的對齊（只有 Markdown 表格有） */
export function setAlign(d: TableData, c0: number, c1: number, a: Align): TableData {
  const n = d.rows[0]?.length ?? 1;
  const align = fitAlign(d.align, n).map((x, c) => (c >= c0 && c <= c1 ? a : x));
  const { align: _a, ...rest } = d;
  return align.some(Boolean) ? { ...rest, align } : rest;
}

/**
 * 一行 `| 標題 | 標題 |` 按 Enter 變成 Markdown 表格（像 Typora）：補上分隔列與一列空的內容列。
 * 不是這種行就回傳 null。
 */
export function pipeRowToTable(line: string): string | null {
  // 中文輸入法打出來的全形｜也算（寫回去是半形 |）
  line = /^\s{0,3}[|｜].*[|｜]\s*$/.test(line) ? line.replace(/｜/g, "|") : line;
  if (!/^\s{0,3}\|.*\|\s*$/.test(line) || line.includes("\n")) return null;
  const head = splitPipeRow(line);
  if (!head.some(Boolean)) return null;
  return tableMarkdown({ rows: [head.map(fromPipeCell), head.map(() => "")], header: true, md: true });
}

function cellText(cell: Element): string {
  const clone = cell.cloneNode(true) as Element;
  clone.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return (clone.textContent ?? "").replace(/\r/g, "");
}

/** 讀出 HTML 表格；不是表格時回傳 null。 */
export function parseTable(text: string): TableData | null {
  if (isPipeTable(text)) return parsePipeTable(text);
  if (!isHtmlTable(text)) return null;
  const t = document.createElement("template");
  t.innerHTML = text;
  const table = t.content.querySelector("table");
  if (!table) return null;
  const trs = [...table.querySelectorAll("tr")];
  if (!trs.length) return { rows: [[""]], header: false };
  // 公式格：公式在 data-f，格子裡是算好的值
  const rows = trs.map((tr) => [...tr.children].filter((c) => /^(TD|TH)$/.test(c.tagName)).map((c) => c.getAttribute("data-f") ?? cellText(c)));
  const isTh = (c: Element | undefined) => c?.tagName === "TH";
  const rowHead = (c: Element | undefined) => isTh(c) && c!.getAttribute("scope") === "row";
  const header = [...trs[0].children].some((c) => isTh(c) && c.getAttribute("scope") !== "row");
  const body = header ? trs.slice(1) : trs;
  const headerCol = trs.some((tr) => rowHead(tr.children[0])) || (body.length > 0 && body.every((tr) => isTh(tr.children[0])));
  const out = normalize(rows);
  const cols = [...table.querySelectorAll("col")].map((c) => /(?:^|;)\s*width:\s*([\d.]+)px/i.exec(c.getAttribute("style") ?? "")?.[1]);
  const widths = cols.length && cols.every(Boolean) ? fitWidths(cols.map((w) => clampW(Number(w))), out[0].length) : undefined;
  return { rows: out, header, ...(headerCol ? { headerCol } : {}), ...(widths ? { widths } : {}) };
}

/** 每一列補齊到同樣的欄數。 */
function normalize(rows: string[][]): string[][] {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  return rows.map((r) => [...r, ...Array(cols - r.length).fill("")]);
}


/** 寫成 HTML 區塊（每列一行，沒有空行）。 */
export function tableHtml(d: TableData): string {
  const rows = normalize(d.rows.length ? d.rows : [[""]]);
  const values = tableValues(rows, d.header);
  const lines = rows.map((r, i) => {
    const head = d.header && i === 0;
    const cells = r.map((c, j) => {
      const value = values[i][j];
      const body = esc(value ?? c).replace(/\n/g, "<br>");
      const f = value === null ? "" : ` data-f="${esc(c).replace(/"/g, "&quot;").replace(/\n/g, "&#10;")}"`;
      if (head) return `<th${f}>${body}</th>`;
      if (d.headerCol && j === 0) return `<th scope="row"${f}>${body}</th>`;
      return `<td${f}>${body}</td>`;
    });
    return "<tr>" + cells.join("") + "</tr>";
  });
  const cols = d.widths?.length ? ["<colgroup>" + fitWidths(d.widths, rows[0].length).map((w) => `<col style="width: ${clampW(w)}px">`).join("") + "</colgroup>"] : [];
  return ["<table>", ...cols, ...lines, "</table>"].join("\n");
}

/**
 * 新表格：3 欄 × 3 列，第一列是標題列。預設是簡單表格（Markdown 的 | 表格，斜線選單的 Table、Insert ▸ Table），
 * advanced 是進階表格（HTML 表格，可以用公式：斜線選單的 Advanced table）。
 */
export function newTable(advanced = false): string {
  const d: TableData = { rows: [["", "", ""], ["", "", ""], ["", "", ""]], header: true };
  return advanced ? tableHtml(d) : tableMarkdown({ ...d, md: true });
}

/** 進階 → 簡單表格：公式換成算好的值，拿掉標題欄、欄寬；一定有標題列（沒有就第一列當標題列） */
export function toSimpleTable(d: TableData): TableData {
  if (d.md) return d;
  const values = tableValues(d.rows, d.header);
  return { rows: d.rows.map((r, i) => r.map((v, j) => values[i][j] ?? v)), header: true, md: true };
}

/** 簡單 → 進階表格（對齊拿掉；格子裡的 Markdown 變成純文字） */
export function toAdvancedTable(d: TableData): TableData {
  if (!d.md) return d;
  return { rows: d.rows, header: d.header };
}

export function setCell(d: TableData, r: number, c: number, value: string): TableData {
  const rows = d.rows.map((row) => [...row]);
  rows[r][c] = value;
  return { ...d, rows };
}

// ─── Excel 式編輯（`TableEditor.tsx`） ─────────────────────────────

const MAX_ROWS = 1000;
const MAX_COLS = 60;

export const rectOf = (a: { r: number; c: number }, b: { r: number; c: number }): CellRect => ({
  r0: Math.min(a.r, b.r),
  c0: Math.min(a.c, b.c),
  r1: Math.max(a.r, b.r),
  c1: Math.max(a.c, b.c),
});

/** 欄名：A、B…Z、AA… */
export { colName };

export function insertRows(d: TableData, at: number, n = 1): TableData {
  const cols = d.rows[0]?.length ?? 1;
  const rows = (d.md ? d.rows : shiftLines(d.rows, "row", at, n)).map((r) => [...r]);
  rows.splice(at, 0, ...Array.from({ length: n }, () => Array(cols).fill("")));
  return { ...d, rows };
}

export function insertCols(d: TableData, at: number, n = 1): TableData {
  const src = d.md ? d.rows : shiftLines(d.rows, "col", at, n);
  const out: TableData = { ...d, rows: src.map((r) => [...r.slice(0, at), ...Array(n).fill(""), ...r.slice(at)]) };
  if (d.widths) {
    // 新的欄照旁邊那一欄的寬度
    const w = fitWidths(d.widths, d.rows[0]?.length ?? 1);
    const like = w[Math.min(at, w.length - 1)];
    out.widths = [...w.slice(0, at), ...Array(n).fill(like), ...w.slice(at)];
  }
  if (d.align) {
    const a = fitAlign(d.align, d.rows[0]?.length ?? 1);
    out.align = [...a.slice(0, at), ...Array<Align>(n).fill(""), ...a.slice(at)];
  }
  return out;
}

/** 刪除列（至少留一列；標題列刪掉了就不再有標題列；Markdown 表格一定有標題列，下一列變成標題列） */
export function removeRows(d: TableData, r0: number, n = 1): TableData {
  const keep = (d.md ? d.rows : shiftLines(d.rows, "row", r0, -n)).filter((_, i) => i < r0 || i >= r0 + n);
  if (!keep.length) return d;
  return { ...d, rows: keep, header: d.md || (d.header && r0 > 0) };
}

export function removeCols(d: TableData, c0: number, n = 1): TableData {
  const cols = d.rows[0]?.length ?? 1;
  if (n >= cols) return d;
  const keep = (_: unknown, i: number) => i < c0 || i >= c0 + n;
  const src = d.md ? d.rows : shiftLines(d.rows, "col", c0, -n);
  const out: TableData = { ...d, rows: src.map((r) => r.filter(keep)), headerCol: d.headerCol && c0 > 0 ? true : undefined };
  if (d.widths) out.widths = fitWidths(d.widths, cols).filter(keep);
  if (d.align) out.align = fitAlign(d.align, cols).filter(keep);
  return out;
}

/** 設定第 c 欄起 widths.length 欄的寬度；還沒調過欄寬的表格先用 current（畫面上量到的寬度）補齊其他欄 */
export function setColWidths(d: TableData, c: number, widths: number[], current: number[]): TableData {
  const n = d.rows[0]?.length ?? 1;
  const w = fitWidths(d.widths ?? current.map(clampW), n);
  widths.forEach((x, i) => {
    if (c + i < n) w[c + i] = clampW(x);
  });
  return { ...d, widths: w };
}

/** 欄寬回到照內容自動 */
export function clearColWidths(d: TableData): TableData {
  const { widths: _w, ...rest } = d;
  return rest;
}

/** 改成 rows × cols（角落的圓拖曳增減）：多的補空格，少的從下面、右邊拿掉 */
export function resizeTable(d: TableData, rows: number, cols: number): TableData {
  const nr = Math.max(1, Math.min(MAX_ROWS, rows));
  const nc = Math.max(1, Math.min(MAX_COLS, cols));
  const out = Array.from({ length: nr }, (_, r) => Array.from({ length: nc }, (_x, c) => d.rows[r]?.[c] ?? ""));
  return { ...d, rows: out, ...(d.widths ? { widths: fitWidths(d.widths, nc) } : {}), ...(d.align ? { align: fitAlign(d.align, nc) } : {}) };
}

/** 範圍裡有沒有內容（拿掉之前提示用） */
export function hasContent(d: TableData, rect: CellRect): boolean {
  for (let r = rect.r0; r <= rect.r1; r++) for (let c = rect.c0; c <= rect.c1; c++) if (d.rows[r]?.[c]) return true;
  return false;
}

export function clearRange(d: TableData, rect: CellRect): TableData {
  return {
    ...d,
    rows: d.rows.map((row, r) => (r < rect.r0 || r > rect.r1 ? row : row.map((v, c) => (c < rect.c0 || c > rect.c1 ? v : "")))),
  };
}

/** 往下（右）填滿：範圍第一列（欄）的內容複製到其他列（欄）；進階表格的公式參照跟著位移（像 Excel） */
export function fillRange(d: TableData, rect: CellRect, dir: "down" | "right"): TableData {
  const from = (v: string, dr: number, dc: number) => (d.md ? v : shiftCell(v, dr, dc));
  return {
    ...d,
    rows: d.rows.map((row, r) =>
      r < rect.r0 || r > rect.r1
        ? row
        : row.map((v, c) =>
            c < rect.c0 || c > rect.c1 ? v : dir === "down" ? from(d.rows[rect.r0][c], r - rect.r0, 0) : from(row[rect.c0], 0, c - rect.c0),
          ),
    ),
  };
}

/** 依一欄排序（標題列不動）；兩邊都是數字比大小，否則照文字，空格排最後。公式格照算好的值排，搬到別列時相對參照跟著位移 */
export function sortRows(d: TableData, col: number, desc = false): TableData {
  const head = d.header ? d.rows.slice(0, 1) : [];
  const values = d.md ? null : tableValues(d.rows, d.header);
  const body = d.rows.slice(head.length).map((row, i) => ({ row, at: i + head.length, key: values?.[i + head.length][col] ?? row[col] ?? "" }));
  const num = (s: string) => (/^\s*-?[\d,]*\.?\d+\s*%?\s*$/.test(s) ? Number(s.replace(/[,%\s]/g, "")) : NaN);
  const sorted = [...body].sort((x, y) => {
    const a = x.key;
    const b = y.key;
    if (!a || !b) return a ? -1 : b ? 1 : 0;
    const na = num(a);
    const nb = num(b);
    const cmp = !isNaN(na) && !isNaN(nb) ? na - nb : a.localeCompare(b, undefined, { numeric: true });
    return desc ? -cmp : cmp;
  });
  const rows = sorted.map((x, i) => (d.md ? x.row : x.row.map((v) => shiftCell(v, i + head.length - x.at, 0))));
  return { ...d, rows: [...head, ...rows] };
}

/** 複製成 Tab 分隔的文字（可以和 Excel、Numbers、Google 試算表互貼）；有 Tab、換行、引號的格子加引號 */
export function toTsv(d: TableData, rect: CellRect): string {
  const lines: string[] = [];
  for (let r = rect.r0; r <= rect.r1; r++) {
    const cells: string[] = [];
    for (let c = rect.c0; c <= rect.c1; c++) cells.push(quoteTsv(d.rows[r]?.[c] ?? ""));
    lines.push(cells.join("\t"));
  }
  return lines.join("\n");
}

/** Tab 分隔文字的一格：有 Tab、換行、引號就加引號（Excel 試算表的 `SheetView` 也用） */
export function quoteTsv(s: string): string {
  return /[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 讀 Tab 分隔的文字（引號裡可以有 Tab、換行） */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let i = 0;
  const s = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  while (i <= s.length) {
    if (cell === "" && s[i] === '"') {
      let j = i + 1;
      let v = "";
      for (; j < s.length; j++) {
        if (s[j] === '"') {
          if (s[j + 1] === '"') {
            v += '"';
            j++;
          } else break;
        } else v += s[j];
      }
      // 引號後面接著 Tab、換行或結尾才算引號格子
      if (j < s.length && (j + 1 === s.length || s[j + 1] === "\t" || s[j + 1] === "\n")) {
        cell = v;
        i = j + 1;
        continue;
      }
    }
    const ch = s[i];
    if (ch === undefined || ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\t") {
      row.push(cell);
      cell = "";
    } else cell += ch;
    i++;
  }
  return rows;
}

/** 從 (r, c) 開始貼上；超出表格就把表格撐大。回傳新的資料與貼上的範圍 */
export function pasteCells(d: TableData, r: number, c: number, cells: string[][]): { data: TableData; rect: CellRect; dropped: boolean } {
  const h = cells.length;
  const w = Math.max(1, ...cells.map((x) => x.length));
  const grown = resizeTable(d, Math.max(d.rows.length, r + h), Math.max(d.rows[0]?.length ?? 1, c + w));
  // 表格有大小上限：放不下的格子丟掉（dropped 讓畫面提示）
  const rows = grown.rows.length;
  const cols = grown.rows[0]?.length ?? 1;
  const out = grown.rows.map((row, i) => (i < r || i >= r + h ? row : row.map((v, j) => (j < c || j >= c + w ? v : (cells[i - r][j - c] ?? "")))));
  return {
    data: { ...grown, rows: out },
    rect: { r0: r, c0: c, r1: Math.min(rows, r + h) - 1, c1: Math.min(cols, c + w) - 1 },
    dropped: r + h > rows || c + w > cols,
  };
}

/**
 * 填滿控點（同 Excel 表格）：從 src 往下（to.r1 > src.r1）或往右（to.c1 > src.c1）填到 to，
 * 每一欄（列）各自接著數列：數字照差值（只有一格就複製）、「Item 1」→「Item 2」，其他照樣重複。
 * 規則是 `src/sheet/features.ts` 的 `seriesAt` 的簡化版（沒有格式）；進階表格的公式複製下去、參照跟著位移。
 */
export function fillSeries(d: TableData, src: CellRect, to: CellRect): TableData {
  const rows = d.rows.map((r) => [...r]);
  if (to.r1 > src.r1) {
    for (let c = src.c0; c <= src.c1; c++) {
      const seq = rows.slice(src.r0, src.r1 + 1).map((r) => r[c] ?? "");
      for (let r = src.r1 + 1; r <= Math.min(to.r1, rows.length - 1); r++) {
        const k = r - src.r0;
        rows[r][c] = formulaAt(d, seq, k, (from) => [r - src.r0 - from, 0]) ?? seriesAt(seq, k);
      }
    }
  } else if (to.c1 > src.c1) {
    for (let r = src.r0; r <= src.r1; r++) {
      const seq = rows[r].slice(src.c0, src.c1 + 1);
      for (let c = src.c1 + 1; c <= Math.min(to.c1, rows[r].length - 1); c++) {
        const k = c - src.c0;
        rows[r][c] = formulaAt(d, seq, k, (from) => [0, c - src.c0 - from]) ?? seriesAt(seq, k);
      }
    }
  }
  return { ...d, rows };
}

/** 進階表格的填滿：重複到的那一格是公式就複製公式、相對參照位移（像 Excel）；不是公式回傳 null */
function formulaAt(d: TableData, seq: string[], k: number, offset: (from: number) => [number, number]): string | null {
  const from = k % seq.length;
  if (d.md || !isFormula(seq[from])) return null;
  const [dr, dc] = offset(from);
  return shiftCell(seq[from], dr, dc);
}

function seriesAt(seq: string[], k: number): string {
  const n = seq.length;
  const base = seq[k % n];
  if (seq.some((v) => !v.trim())) return base;
  const nums = seq.map((v) => (/^\s*-?[\d,]*\.?\d+\s*$/.test(v) ? Number(v.replace(/[,\s]/g, "")) : NaN));
  if (nums.every((x) => !isNaN(x))) {
    const step = n > 1 ? (nums[n - 1] - nums[0]) / (n - 1) : 0;
    const v = Number((nums[0] + step * k).toPrecision(12));
    return seq.some((x) => x.includes(",")) ? v.toLocaleString("en-US", { maximumFractionDigits: 10 }) : String(v);
  }
  const tails = seq.map((v) => /^(.*?)(\d+)$/.exec(v));
  if (tails.every((m) => m && m[1] === tails[0]![1])) {
    const xs = tails.map((m) => Number(m![2]));
    const step = n > 1 ? (xs[n - 1] - xs[0]) / (n - 1) : 1;
    const v = Math.max(0, Math.round(xs[0] + step * k));
    const width = tails[0]![2].startsWith("0") ? tails[0]![2].length : 0;
    return tails[0]![1] + String(v).padStart(width, "0");
  }
  return base;
}
