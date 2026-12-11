// 文件的紙張（spec「頁面大小固定」）：100% 時一公分是 96 / 2.54 像素，白板上看到的大小就是印出來的大小。
export type PaperSize = "A4" | "A5" | "B5" | "Letter";
export type PaperMargin = "narrow" | "normal" | "wide";
export interface PageSetup {
  size: PaperSize;
  landscape: boolean;
  margin: PaperMargin;
}

export const DEFAULT_PAGE: PageSetup = { size: "A4", landscape: false, margin: "normal" };
/** 公釐，直式的寬和高 */
export const PAPERS: Record<PaperSize, [w: number, h: number]> = { A4: [210, 297], A5: [148, 210], B5: [176, 250], Letter: [215.9, 279.4] };
/** 公分 */
export const MARGINS: Record<PaperMargin, number> = { narrow: 1.27, normal: 2.54, wide: 3.18 };
/** 頁和頁之間的距離 */
export const PAGE_GAP = 40;
/** 章和章之間的距離，要放得下章名 */
export const ROW_GAP = 220;

/** 一章的排列：有幾頁、每個子章節從第幾頁開始 */
export interface Row {
  pages: number;
  subs: number[];
}

const px = (cm: number) => Math.round((cm * 96) / 2.54);

export function toPage(v: unknown): PageSetup {
  const p = (v ?? {}) as Partial<PageSetup>;
  return {
    size: p.size && p.size in PAPERS ? p.size : DEFAULT_PAGE.size,
    landscape: p.landscape === true,
    margin: p.margin && p.margin in MARGINS ? p.margin : DEFAULT_PAGE.margin,
  };
}

/** 一頁的像素：紙的寬高、邊界、內容區的寬高 */
export function pageBox(p: PageSetup) {
  const [a, b] = PAPERS[p.size].map((mm) => px(mm / 10));
  const [w, h] = p.landscape ? [b, a] : [a, b];
  const m = px(MARGINS[p.margin]);
  return { w, h, m, cw: w - 2 * m, ch: h - 2 * m };
}

/** 整份的大小：每章一列，pages 是每一章的頁數 */
export function docSize(p: PageSetup, pages: number[]) {
  const { w, h } = pageBox(p);
  const n = Math.max(1, ...pages);
  const rows = Math.max(1, pages.length);
  return { w: n * (w + PAGE_GAP) - PAGE_GAP, h: rows * (h + ROW_GAP) - ROW_GAP };
}
