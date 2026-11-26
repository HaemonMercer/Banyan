/**
 * 表格。CommonMark 沒有表格語法（| 表格是 GFM 的擴充），所以存成 HTML 區塊：
 *
 *   <table>
 *   <tr><th>標題</th><th>標題</th></tr>
 *   <tr><td>內容</td><td>內容</td></tr>
 *   </table>
 *
 * 每一列一行、中間不能有空行（HTML 區塊遇到空行就結束）。任何 CommonMark 渲染器都會照樣輸出。
 * 儲存格內容是純文字（換行寫成 <br>）。標題欄（第一欄）寫成 `<th scope="row">`，和標題列分得開。
 * 調過欄寬的表格在 `<table>` 下一行寫 `<colgroup><col style="width: 120px">…</colgroup>`（每一欄都寫，px）。
 *
 * 編輯照內建 Excel 表格的操作（`TableEditor.tsx`）；這裡是它用的純函式，範圍一律是 `CellRect`。
 */

export interface TableData {
  /** 每一列的儲存格文字 */
  rows: string[][];
  /** 第一列是標題列（<th>） */
  header: boolean;
  /** 第一欄是標題欄（<th scope="row">） */
  headerCol?: boolean;
  /** 每一欄的寬度（px）；沒有＝照內容自動 */
  widths?: number[];
}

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
  return /^\s*<table\b[^>]*>/i.test(text) && /<\/table>\s*$/i.test(text);
}

function cellText(cell: Element): string {
  const clone = cell.cloneNode(true) as Element;
  clone.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return (clone.textContent ?? "").replace(/\r/g, "");
}

/** 讀出 HTML 表格；不是表格時回傳 null。 */
export function parseTable(text: string): TableData | null {
  if (!isTableBlock(text)) return null;
  const t = document.createElement("template");
  t.innerHTML = text;
  const table = t.content.querySelector("table");
  if (!table) return null;
  const trs = [...table.querySelectorAll("tr")];
  if (!trs.length) return { rows: [[""]], header: false };
  const rows = trs.map((tr) => [...tr.children].filter((c) => /^(TD|TH)$/.test(c.tagName)).map(cellText));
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

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** 寫成 HTML 區塊（每列一行，沒有空行）。 */
export function tableHtml(d: TableData): string {
  const rows = normalize(d.rows.length ? d.rows : [[""]]);
  const lines = rows.map((r, i) => {
    const head = d.header && i === 0;
    const cells = r.map((c, j) => {
      const body = esc(c).replace(/\n/g, "<br>");
      if (head) return `<th>${body}</th>`;
      if (d.headerCol && j === 0) return `<th scope="row">${body}</th>`;
      return `<td>${body}</td>`;
    });
    return "<tr>" + cells.join("") + "</tr>";
  });
  const cols = d.widths?.length ? ["<colgroup>" + fitWidths(d.widths, rows[0].length).map((w) => `<col style="width: ${clampW(w)}px">`).join("") + "</colgroup>"] : [];
  return ["<table>", ...cols, ...lines, "</table>"].join("\n");
}

/** 新表格：3 欄 × 3 列，第一列是標題列。 */
export function newTable(): string {
  return tableHtml({ rows: [["", "", ""], ["", "", ""], ["", "", ""]], header: true });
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
export function colName(c: number): string {
  let s = "";
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export function insertRows(d: TableData, at: number, n = 1): TableData {
  const cols = d.rows[0]?.length ?? 1;
  const rows = d.rows.map((r) => [...r]);
  rows.splice(at, 0, ...Array.from({ length: n }, () => Array(cols).fill("")));
  return { ...d, rows };
}

export function insertCols(d: TableData, at: number, n = 1): TableData {
  const out: TableData = { ...d, rows: d.rows.map((r) => [...r.slice(0, at), ...Array(n).fill(""), ...r.slice(at)]) };
  if (d.widths) {
    // 新的欄照旁邊那一欄的寬度
    const w = fitWidths(d.widths, d.rows[0]?.length ?? 1);
    const like = w[Math.min(at, w.length - 1)];
    out.widths = [...w.slice(0, at), ...Array(n).fill(like), ...w.slice(at)];
  }
  return out;
}

/** 刪除列（至少留一列；標題列刪掉了就不再有標題列） */
export function removeRows(d: TableData, r0: number, n = 1): TableData {
  const keep = d.rows.filter((_, i) => i < r0 || i >= r0 + n);
  if (!keep.length) return d;
  return { ...d, rows: keep, header: d.header && r0 > 0 };
}

export function removeCols(d: TableData, c0: number, n = 1): TableData {
  const cols = d.rows[0]?.length ?? 1;
  if (n >= cols) return d;
  const keep = (_: unknown, i: number) => i < c0 || i >= c0 + n;
  const out: TableData = { ...d, rows: d.rows.map((r) => r.filter(keep)), headerCol: d.headerCol && c0 > 0 ? true : undefined };
  if (d.widths) out.widths = fitWidths(d.widths, cols).filter(keep);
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
  return { ...d, rows: out, ...(d.widths ? { widths: fitWidths(d.widths, nc) } : {}) };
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

/** 往下（右）填滿：範圍第一列（欄）的內容複製到其他列（欄） */
export function fillRange(d: TableData, rect: CellRect, dir: "down" | "right"): TableData {
  return {
    ...d,
    rows: d.rows.map((row, r) =>
      r < rect.r0 || r > rect.r1 ? row : row.map((v, c) => (c < rect.c0 || c > rect.c1 ? v : dir === "down" ? d.rows[rect.r0][c] : row[rect.c0])),
    ),
  };
}

/** 依一欄排序（標題列不動）；兩邊都是數字比大小，否則照文字，空格排最後 */
export function sortRows(d: TableData, col: number, desc = false): TableData {
  const head = d.header ? d.rows.slice(0, 1) : [];
  const body = d.rows.slice(head.length);
  const num = (s: string) => (/^\s*-?[\d,]*\.?\d+\s*%?\s*$/.test(s) ? Number(s.replace(/[,%\s]/g, "")) : NaN);
  const sorted = [...body].sort((x, y) => {
    const a = x[col] ?? "";
    const b = y[col] ?? "";
    if (!a || !b) return a ? -1 : b ? 1 : 0;
    const na = num(a);
    const nb = num(b);
    const cmp = !isNaN(na) && !isNaN(nb) ? na - nb : a.localeCompare(b, undefined, { numeric: true });
    return desc ? -cmp : cmp;
  });
  return { ...d, rows: [...head, ...sorted] };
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
 * 規則是 `src/sheet/features.ts` 的 `seriesAt` 的簡化版（這裡沒有公式與格式）。
 */
export function fillSeries(d: TableData, src: CellRect, to: CellRect): TableData {
  const rows = d.rows.map((r) => [...r]);
  if (to.r1 > src.r1) {
    for (let c = src.c0; c <= src.c1; c++) {
      const seq = rows.slice(src.r0, src.r1 + 1).map((r) => r[c] ?? "");
      for (let r = src.r1 + 1; r <= Math.min(to.r1, rows.length - 1); r++) rows[r][c] = seriesAt(seq, r - src.r0);
    }
  } else if (to.c1 > src.c1) {
    for (let r = src.r0; r <= src.r1; r++) {
      const seq = rows[r].slice(src.c0, src.c1 + 1);
      for (let c = src.c1 + 1; c <= Math.min(to.c1, rows[r].length - 1); c++) rows[r][c] = seriesAt(seq, c - src.c0);
    }
  }
  return { ...d, rows };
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
