// 編輯器沒有表格：貼上的表格變成一列一段，格子用「｜」隔開（spec「貼上表格不能遺失內容」），和 Word 的表格變成卡片一樣。
import { Extension, type JSONContent } from "@tiptap/core";

export const CELL_GAP = " ｜ ";
/** Markdown 轉換途中的表格：content 是列，列的 content 是格子，格子的 content 是行內內容。不會留在文件裡 */
export const MD_TABLE = "mdTable";

interface TableToken {
  raw?: string;
  header?: { tokens?: never[] }[];
  rows?: { tokens?: never[] }[][];
}

/** 這一列比標題列多出來的格子：marked 會照 GFM 丟掉，從原文拿回來 */
function extraCells(line: string, cols: number): string[] {
  const cells = line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/);
  return cells.slice(cols).map((c) => c.trim().replace(/\\\|/g, "|"));
}

/** 接住 Markdown 的表格，不然轉換時會整個丟掉 */
export const MarkdownTable = Extension.create({
  name: MD_TABLE,
  markdownTokenName: "table",
  parseMarkdown: (token, h) => {
    const t = token as unknown as TableToken;
    const header = t.header ?? [];
    const lines = (t.raw ?? "").split("\n").filter((l) => l.trim());
    const rows = [header, ...(t.rows ?? [])].map((row, i) => ({
      type: "mdRow",
      // 第 0 行是標題列，第 1 行是 | --- |
      attrs: { extra: i ? extraCells(lines[i + 1] ?? "", header.length) : [] },
      content: row.map((c) => ({ type: "mdCell", content: h.parseInline(c.tokens ?? []) })),
    }));
    return { type: MD_TABLE, content: rows };
  },
});

/** 格子接成一段的內容；整列都是空的就是空段落 */
export function joinCells(cells: JSONContent[][]): JSONContent {
  if (!cells.some((c) => c.length)) return { type: "paragraph" };
  return { type: "paragraph", content: cells.flatMap((c, i) => (i ? [{ type: "text", text: CELL_GAP }, ...c] : c)) };
}

const BLOCKS = "p, div, li, ul, ol, dl, dt, dd, pre, blockquote, h1, h2, h3, h4, h5, h6, section, article, br, hr";

/** 網頁、試算表、Word 貼上的表格也變成一列一段，不然格子會黏在一起 */
export function flattenTables(html: string): string {
  if (!/<table/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const el = (tag: string, ...kids: (Node | string)[]) => {
    const e = doc.createElement(tag);
    e.append(...kids);
    return e;
  };
  // 從最裡面的開始
  for (const table of [...doc.querySelectorAll("table")].reverse()) {
    const rows = [...table.rows];
    const layout = table.hasAttribute("data-layout") || rows.every((r) => r.cells.length < 2);
    table.parentElement?.closest("table")?.setAttribute("data-layout", "");
    const out: Node[] = [];
    if (table.caption?.textContent?.trim()) out.push(el("p", ...table.caption.childNodes));
    // 只有一欄、或裡面還有表格的是拿來排版的：內容照原樣留著
    if (layout) {
      for (const c of rows.flatMap((r) => [...r.cells])) if (c.textContent?.trim()) out.push(el("div", ...c.childNodes));
    } else if (rows.some((r) => r.textContent?.trim())) {
      /** 上面的格子往下佔住的欄 → 還有幾列 */
      const down: number[] = [];
      for (const r of rows) {
        const cells: Node[][] = [];
        const held = () => {
          while (down[cells.length] > 0) {
            down[cells.length]--;
            cells.push([]);
          }
        };
        for (const c of r.cells) {
          held();
          c.querySelectorAll(BLOCKS).forEach((b) => b.replaceWith(" ", ...b.childNodes, " "));
          const n = Math.min(Math.max(1, c.colSpan), 50);
          for (let i = 0; i < n; i++) {
            down[cells.length] = Math.max(1, c.rowSpan) - 1;
            cells.push(i || !c.textContent?.trim() ? [] : [...c.childNodes]);
          }
        }
        held();
        const filled = cells.some((c) => c.length);
        out.push(el("p", ...(filled ? cells.flatMap((c, i) => (i ? [CELL_GAP, ...c] : c)) : [])));
      }
    }
    table.replaceWith(...out);
  }
  return doc.body.innerHTML;
}
