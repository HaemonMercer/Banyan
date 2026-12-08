import { highlightCode } from "../editor/codeHighlight";
import { escapeHtml } from "../util/basics";

/**
 * 程式碼一行一行顯示（筆記的程式碼引用：挑選框的預覽、提交裡的整個檔案、引用的預覽卡）。純函式。
 * 整段一起上色（多行註解、字串才對），再切成一行一行的 HTML：跨行的 `<span>` 在行尾關掉、下一行重新打開。
 */

/** 太大的檔案不上色（只跳脫），免得卡住畫面 */
const MAX_HIGHLIGHT = 200_000;

/** highlight.js 的 HTML 切成每行一段，每段的標籤都是成對的 */
export function splitHighlighted(html: string): string[] {
  const out: string[] = [];
  const open: string[] = [];
  let line = "";
  const tag = /<span[^>]*>|<\/span>|\n/g;
  let last = 0;
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    line += html.slice(last, m.index);
    last = m.index + m[0].length;
    if (m[0] === "\n") {
      out.push(line + "</span>".repeat(open.length));
      line = open.join("");
    } else if (m[0] === "</span>") {
      open.pop();
      line += m[0];
    } else {
      open.push(m[0]);
      line += m[0];
    }
  }
  out.push(line + html.slice(last) + "</span>".repeat(open.length));
  return out;
}

/** 一段程式碼 → 每行上色後的 HTML（最後的換行不算一行） */
export function highlightLines(text: string, lang: string): string[] {
  const body = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  if (!lang || body.length > MAX_HIGHLIGHT) return body.split("\n").map(escapeHtml);
  return splitHighlighted(highlightCode(body, lang));
}

export interface LineSel {
  start: number;
  end: number;
}

/** 從 anchor 拉到 at（1 起算，含頭尾） */
export const spanOf = (anchor: number, at: number): LineSel => ({ start: Math.min(anchor, at), end: Math.max(anchor, at) });
