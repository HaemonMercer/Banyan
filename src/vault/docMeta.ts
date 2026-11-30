import { parseBoard, serializeBoard, type Board, type Card } from "../desk/board";
import { parseFile, serializeFile, type DeskFile } from "../desk/file";

/**
 * Vault 的索引（Notion 模式：Vault 是本體，裝置啟動時只下載索引，打開才下載內容）。
 *
 * 每份文件的 `meta` 由寫入的那台裝置算好、跟著內容送上 Vault（伺服器不另寫一份 Banyan 的解析規則）。
 * 索引是一份「摘要」：和原本的內容同一種格式，只留下要看全部文件的功能用得到的部分，
 * 所以那些功能（反向連結清單、行事曆、Card Library、Tasks、關聯圖、`[[檔案/文件]]`）
 * 對還沒下載的文件直接拿摘要當內容用，不用另外改寫。
 *
 * - 日記、頁面（Markdown）：保留行號（丟掉的行換成空行，行事曆改任務靠行號），只留
 *   有 `[[連結]]`、任務或待辦、`#標籤`、圖片、套用已存樣式（`data-style`、`data-cs`：改樣式時要找到用它的文件）
 *   的行，和開頭幾行（卡片的摘要）。程式碼區塊整段丟掉，其他版面用的 `<div>` 標籤丟掉。
 * - 每天的白板：卡片照留，但便利貼、程式碼的文字截短，表格、圖表的資料丟掉，data URL 的媒體丟掉。
 * - Desk 檔案：Dock 文件只留 id、標題、種類、資料夾，Markdown 文件的內容換成摘要，其他種類清空；
 *   白板照每天的白板的規則；Tasks 看板照留（行事曆要截止日）。
 *
 * 摘要永遠不能拿去寫回（寫回會把內容截掉）：改文件一律先下載完整內容。
 */

/** 計算規則改了就加一：讀到舊版本的索引要重算 */
export const META_VERSION = 1;

export type MetaKind = "journals" | "pages" | "dayboards" | "desk";

export interface DocMeta {
  v: number;
  /** 摘要（和內容同格式） */
  d: string;
}

export const isMetaKind = (k: string): k is MetaKind => k === "journals" || k === "pages" || k === "dayboards" || k === "desk";

/** 一份文件的索引（空白的文件是 null：刪掉了，不需要索引） */
export function docMeta(kind: MetaKind, text: string): DocMeta | null {
  if (!text.trim()) return null;
  return { v: META_VERSION, d: digest(kind, text) };
}

/** 讀到的 meta 能不能用（格式對、版本是現在的） */
export function usableMeta(m: unknown): m is DocMeta {
  return !!m && typeof m === "object" && (m as DocMeta).v === META_VERSION && typeof (m as DocMeta).d === "string";
}

export function digest(kind: MetaKind, text: string): string {
  if (kind === "journals" || kind === "pages") return markdownDigest(text);
  if (kind === "dayboards") return serializeBoard(boardDigest(parseBoard(text)));
  return serializeFile(fileDigest(parseFile(text)));
}

/* ─── Markdown ─── */

/** 開頭留幾行有字的（Card Library 的頁面、日記卡片用來當摘要） */
const HEAD_LINES = 3;
const KEEP_LINE = /\[\[|!\[|<img\b|data-(?:style|cs)=|(^|[\s(（])#[^\s#]|^\s*(?:[-*+]|\d+[.)])\s+(?:\{.\}|\[.\])/;

export function markdownDigest(md: string): string {
  const lines = md.split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  let head = 0;
  for (const line of lines) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (!fence) fence = f[1][0].repeat(f[1].length);
      else if (line.trim().startsWith(fence)) fence = null;
      out.push("");
      continue;
    }
    // 版面用的 HTML 區塊標籤（多欄、縮排）丟掉；套用已存樣式的 box 留著（它們前後一定是空行，單獨一行不影響其他內容）
    if (fence || (/^\s*<\/?div\b/i.test(line) && !/data-style=/.test(line))) {
      out.push("");
      continue;
    }
    const filled = line.trim() !== "";
    if (filled && head < HEAD_LINES) {
      head++;
      out.push(line);
    } else out.push(KEEP_LINE.test(line) ? line : "");
  }
  while (out.length && !out[out.length - 1]) out.pop();
  return out.join("\n");
}

/* ─── 白板 ─── */

/** 便利貼、程式碼、任務小組件的文字最多留多少（Card Library 的預覽與搜尋、Tasks 視窗） */
const CARD_TEXT = 2000;

function cardDigest(c: Card): Card {
  const r = c.ref;
  if (r.kind === "sheet" || r.kind === "draw") return { ...c, text: "" };
  if (r.kind === "media" && r.src.startsWith("data:")) return { ...c, ref: { ...r, src: "" } };
  if (r.kind === "task") return c;
  return c.text.length > CARD_TEXT ? { ...c, text: c.text.slice(0, CARD_TEXT) } : c;
}

export function boardDigest(b: Board): Board {
  return { ...b, cards: b.cards.map(cardDigest) };
}

/* ─── Desk 檔案 ─── */

const MARKDOWN_DOCS = new Set(["note", "word", "slides"]);

export function fileDigest(f: DeskFile): DeskFile {
  return {
    ...f,
    board: boardDigest(f.board),
    docs: f.docs.map((d) => ({
      id: d.id,
      title: d.title,
      kind: d.kind,
      content: MARKDOWN_DOCS.has(d.kind) ? markdownDigest(d.content) : "",
      ...(d.folder ? { folder: d.folder } : {}),
    })),
  };
}
