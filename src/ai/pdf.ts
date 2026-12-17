// read_pdf（spec「AI 管理資料（MCP）」批次 1）：讀附件 PDF 的文字，每頁標明頁碼。
// PDF 檔案從媒體庫拿（desktop、網頁都一樣）；讀不到時分別說明原因。
import type { Store } from "../store/doc";
import { notFound, PART, ToolError, viewOf } from "./tools";

/** 一次最多讀幾頁 */
export const MAX_PAGES = 20;
const DEFAULT_PAGES = 10;

/** 打開 PDF 之後要的那幾樣；測試時換成假的 */
export interface PdfDoc {
  numPages: number;
  labels(): Promise<string[] | null>;
  pageText(n: number): Promise<string>;
  close(): void;
}
export type OpenPdf = (blob: Blob) => Promise<PdfDoc>;
export type LoadBlob = (mediaId: string) => Promise<Blob | null>;

/** 真的打開 PDF（pdf.js） */
export const openRealPdf: OpenPdf = async (blob) => {
  const { openPdf } = await import("../media/pdf");
  const doc = await openPdf(blob);
  return {
    numPages: doc.numPages,
    labels: () => doc.getPageLabels().catch(() => null),
    pageText: async (n) => {
      const c = await (await doc.getPage(n)).getTextContent();
      // 同一行的字接起來，換行的地方換行
      return c.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : "")).join("");
    },
    close: () => void doc.loadingTask.destroy(),
  };
};

/** "3"、"3-7"、"3-" → 第幾頁到第幾頁 */
function parsePages(spec: string | undefined, total: number): [number, number] {
  if (!spec?.trim()) return [1, Math.min(total, DEFAULT_PAGES)];
  const m = spec.trim().match(/^(\d+)\s*(?:[-–~]\s*(\d*))?$/);
  if (!m) throw new ToolError(`pages 的寫法看不懂：「${spec}」。請寫成 "5" 或 "3-7"。`);
  const a = Number(m[1]);
  const b = m[2] === undefined ? a : m[2] === "" ? total : Number(m[2]);
  if (a < 1 || a > total) throw new ToolError(`這份 PDF 只有 ${total} 頁，沒有第 ${a} 頁。`);
  if (b < a) throw new ToolError(`pages 的結尾（${b}）比開頭（${a}）小。`);
  return [a, Math.min(b, total)];
}

export async function readPdf(s: Store, args: { id: string; pages?: string }, load: LoadBlob, open: OpenPdf = openRealPdf): Promise<string> {
  const v = viewOf(s);
  let id = args.id;
  // 給的是文獻卡片：找它的 PDF 附件
  const card = v.snap.cards[id];
  if (card) {
    if (v.h.cards.has(id)) throw notFound(id);
    const pdfs = (card.attach ?? []).filter((m) => v.snap.media[m]?.kind === "pdf" && !v.h.media.has(m));
    if (!pdfs.length) throw new ToolError(`「${card.name || "未命名卡片"}」沒有 PDF 附件。`);
    if (pdfs.length > 1)
      throw new ToolError(`「${card.name || "未命名卡片"}」有 ${pdfs.length} 個 PDF，請用其中一個的 id：\n${pdfs.map((m) => `- ${v.snap.media[m].name}（id: ${m}）`).join("\n")}`);
    id = pdfs[0];
  }
  const media = v.snap.media[id];
  if (!media || v.h.media.has(id)) throw notFound(args.id);
  if (media.kind !== "pdf") throw new ToolError(`「${media.name || "未命名"}」不是 PDF（是 ${media.kind}），讀不到內文。`);

  const blob = await load(id).catch(() => null);
  if (!blob)
    throw new ToolError(
      typeof navigator !== "undefined" && !navigator.onLine
        ? `「${media.name}」還沒下載到這台裝置，現在又沒有網路。連上網路後再試。`
        : `找不到「${media.name}」的檔案：可能還沒下載到這台裝置，或檔案已經不在了。請在 Banyan 打開這份 PDF 一次，再試。`,
    );
  let doc: PdfDoc;
  try {
    doc = await open(blob);
  } catch (e) {
    if ((e as { name?: string })?.name === "PasswordException") throw new ToolError(`「${media.name}」有密碼，Banyan 讀不到內文。`);
    throw new ToolError(`「${media.name}」打不開，檔案可能壞了。`);
  }
  try {
    const total = doc.numPages;
    const [from, to0] = parsePages(args.pages, total);
    const to = Math.min(to0, from + MAX_PAGES - 1);
    const labels = await doc.labels();
    const out = [`id: ${id}`, `name: ${media.name}`, `pages: ${total}`, ""];
    let size = 0;
    let last = from - 1;
    let empty = 0;
    for (let n = from; n <= to; n++) {
      const text = (await doc.pageText(n)).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      // 至少讀一頁；字太多就停在這一頁
      if (n > from && size + text.length > PART) break;
      const printed = labels?.[n - 1];
      out.push(`--- 第 ${n} 頁${printed && printed !== String(n) ? `（頁面上印的頁碼：${printed}）` : ""} ---`, text || "（這一頁沒有文字）", "");
      if (!text) empty++;
      size += text.length;
      last = n;
    }
    if (empty === last - from + 1)
      throw new ToolError(`「${media.name}」第 ${from}${last > from ? `–${last}` : ""} 頁沒有文字，可能是掃描檔（只有圖片）。Banyan 還不能辨識圖片裡的字。`);
    if (last < to0) out.push(`（還有第 ${last + 1}–${to0} 頁沒讀，用 pages: "${last + 1}-${to0}" 繼續）`);
    else if (to0 < total && !args.pages) out.push(`（這份 PDF 有 ${total} 頁，這次讀了第 ${from}–${last} 頁。用 pages: "${last + 1}-" 繼續）`);
    return out.join("\n").trim();
  } finally {
    doc.close();
  }
}
