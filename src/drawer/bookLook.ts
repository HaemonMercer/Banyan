/**
 * 電子書閱讀畫面的設定與進度（純函式；參考 Apple Books、Kindle）。
 *
 * - `ReaderLook`：主題、字型、字級、行距、邊界、左右對齊、翻頁或捲動；所有書共用一份，
 *   存在 localStorage（`BOOK_LOOK_KEY`，`parseLook` 補齊、擋掉不認得的值）。
 * - 讀到哪裡：每本書記 `{ ch, at }`（第幾章＋這一章讀到的比例 0～1），字級或視窗改變後照比例找回同一頁。
 * - 整本書的進度用每一章的字數估（`chapterWeights`），進度條拖曳時用 `seekBook` 換回章節與比例。
 */

export type ReaderTheme = "auto" | "paper" | "sepia" | "gray" | "night";
export type ReaderFont = "serif" | "sans" | "kai";
export type ReaderLayout = "paged" | "scroll";

export interface ReaderLook {
  theme: ReaderTheme;
  font: ReaderFont;
  /** 字級（px） */
  size: number;
  /** 行距：0 緊、1 一般、2 寬 */
  spacing: 0 | 1 | 2;
  /** 邊界：0 窄、1 一般、2 寬 */
  margin: 0 | 1 | 2;
  justify: boolean;
  layout: ReaderLayout;
}

export const BOOK_LOOK_KEY = "banyan.bookLook";
export const BOOK_POS_PREFIX = "banyan.bookPos.";

export const FONT_SIZES = [14, 15, 16, 18, 20, 22, 25, 28, 32];
export const LINE_HEIGHTS = [1.5, 1.8, 2.1] as const;
/** 一欄最寬幾個字（em）；翻頁時也決定兩頁並排的門檻 */
export const MEASURES = [44, 36, 30] as const;

export const THEMES: { id: ReaderTheme; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "paper", label: "Paper" },
  { id: "sepia", label: "Sepia" },
  { id: "gray", label: "Gray" },
  { id: "night", label: "Night" },
];

export const FONTS: { id: ReaderFont; label: string; sample: string }[] = [
  { id: "serif", label: "Serif", sample: "Georgia, 明體" },
  { id: "sans", label: "Sans", sample: "Segoe UI, 黑體" },
  { id: "kai", label: "Kai", sample: "楷體" },
];

/** CSS 的 font-family（中文的後備字型照 Windows 內建的排） */
export const FONT_STACKS: Record<ReaderFont, string> = {
  serif: '"Iowan Old Style", Georgia, "Noto Serif TC", "Source Han Serif TC", "PMingLiU", "MingLiU", serif',
  sans: '"Segoe UI Variable Text", "Segoe UI", "Microsoft JhengHei UI", "Microsoft JhengHei", sans-serif',
  kai: 'Georgia, "BiauKai", "DFKai-SB", "標楷體", "KaiTi", "STKaiti", serif',
};

export const DEFAULT_LOOK: ReaderLook = { theme: "auto", font: "serif", size: 18, spacing: 1, margin: 1, justify: true, layout: "paged" };

const pick = <T>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);

/** 存起來的設定 → `ReaderLook`（缺的、不認得的用預設；字級找最接近的一級） */
export function parseLook(raw: string | null): ReaderLook {
  let o: Record<string, unknown> = {};
  try {
    const v = raw ? JSON.parse(raw) : null;
    if (v && typeof v === "object") o = v;
  } catch {
    /* 壞掉就用預設 */
  }
  const n = Number(o.size);
  const size = Number.isFinite(n) && n > 0 ? FONT_SIZES.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a)) : DEFAULT_LOOK.size;
  return {
    theme: pick(o.theme, THEMES.map((t) => t.id), DEFAULT_LOOK.theme),
    font: pick(o.font, FONTS.map((f) => f.id), DEFAULT_LOOK.font),
    size,
    spacing: pick(o.spacing, [0, 1, 2] as const, DEFAULT_LOOK.spacing),
    margin: pick(o.margin, [0, 1, 2] as const, DEFAULT_LOOK.margin),
    justify: typeof o.justify === "boolean" ? o.justify : DEFAULT_LOOK.justify,
    layout: pick(o.layout, ["paged", "scroll"] as const, DEFAULT_LOOK.layout),
  };
}

/** 字級大一級或小一級（到頭就不變） */
export function stepSize(size: number, dir: 1 | -1): number {
  const i = FONT_SIZES.indexOf(size);
  const at = i < 0 ? FONT_SIZES.indexOf(DEFAULT_LOOK.size) : i;
  return FONT_SIZES[Math.min(FONT_SIZES.length - 1, Math.max(0, at + dir))];
}

/* ─── 讀到哪裡 ─── */

export interface BookPos {
  ch: number;
  /** 這一章讀到的比例（0～1） */
  at: number;
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** 存起來的位置（舊版只存章節號碼）→ `BookPos`，章節超出範圍就拉回來 */
export function parsePos(raw: string | null, chapters: number): BookPos {
  const last = Math.max(0, chapters - 1);
  if (!raw) return { ch: 0, at: 0 };
  let ch = 0;
  let at = 0;
  if (/^\d+$/.test(raw.trim())) ch = Number(raw);
  else {
    try {
      const v = JSON.parse(raw);
      ch = Number(v?.ch) || 0;
      at = clamp01(Number(v?.at));
    } catch {
      /* 壞掉就從頭 */
    }
  }
  return { ch: Math.min(last, Math.max(0, Math.floor(ch))), at };
}

export const formatPos = (p: BookPos) => JSON.stringify({ ch: p.ch, at: Math.round(clamp01(p.at) * 10000) / 10000 });

/** 每一章的份量（拿掉標籤後的字數，最少 1，圖片頁也算一點） */
export function chapterWeights(htmls: string[]): number[] {
  return htmls.map((h) => {
    const text = h.replace(/<[^>]*>/g, "").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, "");
    const imgs = (h.match(/<img\b/gi) ?? []).length;
    return Math.max(1, text.length + imgs * 300);
  });
}

/** 整本書讀到的比例（0～1） */
export function bookProgress(weights: number[], pos: BookPos): number {
  const total = weights.reduce((s, w) => s + w, 0);
  if (!total) return 0;
  const before = weights.slice(0, pos.ch).reduce((s, w) => s + w, 0);
  return clamp01((before + (weights[pos.ch] ?? 0) * clamp01(pos.at)) / total);
}

/** 整本書的比例 → 第幾章、讀到的比例（進度條拖曳用） */
export function seekBook(weights: number[], fraction: number): BookPos {
  const total = weights.reduce((s, w) => s + w, 0);
  if (!weights.length || !total) return { ch: 0, at: 0 };
  let left = clamp01(fraction) * total;
  for (let ch = 0; ch < weights.length; ch++) {
    if (left < weights[ch] || ch === weights.length - 1) return { ch, at: clamp01(left / weights[ch]) };
    left -= weights[ch];
  }
  return { ch: weights.length - 1, at: 1 };
}

/* ─── 翻頁 ─── */

/**
 * 翻頁的版面：可用寬度 `width`、一欄最寬 `maxCol`、欄距 `gap`。
 * 寬到放得下兩欄（每欄至少 `minCol`）就兩頁並排，像打開的書。回傳每一頁（一個對開）的寬度與欄數。
 */
export function spreadLayout(width: number, maxCol: number, gap: number, minCol: number): { columns: 1 | 2; colWidth: number; pageWidth: number } {
  const two = width >= minCol * 2 + gap;
  const columns: 1 | 2 = two ? 2 : 1;
  const colWidth = Math.max(1, Math.min(maxCol, (width - (columns - 1) * gap) / columns));
  return { columns, colWidth, pageWidth: colWidth * columns + gap * (columns - 1) };
}

/** 內容總寬 → 有幾頁（一頁＝一個對開，頁與頁之間也隔一個欄距） */
export function pageCount(scrollWidth: number, pageWidth: number, gap: number): number {
  if (pageWidth <= 0) return 1;
  return Math.max(1, Math.ceil((scrollWidth + gap - 1) / (pageWidth + gap)));
}

/** 比例 → 第幾頁；第幾頁 → 比例（字級改了照比例找回來） */
export const pageOfFraction = (at: number, pages: number) => (pages <= 1 ? 0 : Math.min(pages - 1, Math.round(clamp01(at) * (pages - 1))));
export const fractionOfPage = (page: number, pages: number) => (pages <= 1 ? 0 : clamp01(page / (pages - 1)));
