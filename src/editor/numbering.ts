/**
 * 有編號清單的編號格式（參考 Word 的「定義新的編號格式」）：每一層自己一種，改一層不動它的子清單。
 *
 * 格式＝種類（數字、小寫／大寫英文字母、小寫／大寫羅馬數字、中文數字）＋標點（`1.`、半括號 `1)`、括號 `(1)`、頓號 `1、`）。
 * 存在包住整份清單的區塊樣式裡，一層一個自訂屬性 `--ol-1: bn-lower-alpha-paren`（`blockStyle.ts` 的 `BlockStyle.ol`）：
 * 值就是 editor.css 的 @counter-style 名稱，所以畫面、嵌入、列印直接用；別的 Markdown 軟體不認得，照常顯示 1. 2.。
 * 原始碼的編號照舊是 Markdown 的 `1.`、`2.`。同一份清單裡同一層的子清單（在不同的父項目下）一起變，像 Word。
 * 沒設定的層：editor.css 在 `.md-editor` 上的預設（1. → a. → i.，往下重複）。
 *
 * 舊版是整份清單選一組（`--numbering: cjk`，`NUMBERINGS`）：照樣讀、照樣顯示，設定某一層時蓋過那一層。
 */

export type NumKind = "decimal" | "lower-alpha" | "upper-alpha" | "lower-roman" | "upper-roman" | "cjk";
export type NumPunct = "dot" | "paren" | "parens" | "comma";
/** 一種編號格式：`種類-標點`（`lower-alpha-paren`） */
export type NumFormat = `${NumKind}-${NumPunct}`;

/** Word 的編號格式（docx 的 LevelFormat 名稱）與編號文字（%1 是這一層的編號） */
export interface WordLevel {
  format: "DECIMAL" | "LOWER_LETTER" | "LOWER_ROMAN" | "UPPER_LETTER" | "UPPER_ROMAN" | "TAIWANESE_COUNTING_THOUSAND";
  text: string;
}

export const NUM_KINDS: { id: NumKind; label: string; first: string; word: WordLevel["format"] }[] = [
  { id: "decimal", label: "1, 2, 3", first: "1", word: "DECIMAL" },
  { id: "lower-alpha", label: "a, b, c", first: "a", word: "LOWER_LETTER" },
  { id: "upper-alpha", label: "A, B, C", first: "A", word: "UPPER_LETTER" },
  { id: "lower-roman", label: "i, ii, iii", first: "i", word: "LOWER_ROMAN" },
  { id: "upper-roman", label: "I, II, III", first: "I", word: "UPPER_ROMAN" },
  { id: "cjk", label: "一, 二, 三", first: "一", word: "TAIWANESE_COUNTING_THOUSAND" },
];

/** 標點：`%` 是編號 */
export const NUM_PUNCTS: { id: NumPunct; pattern: string }[] = [
  { id: "dot", pattern: "%." },
  { id: "paren", pattern: "%)" },
  { id: "parens", pattern: "(%)" },
  { id: "comma", pattern: "%、" },
];

export const NUMBER_LEVELS = 9;

export const numFormat = (kind: NumKind, punct: NumPunct): NumFormat => `${kind}-${punct}`;

/** 拆開格式（不認得的是 null） */
export function splitFormat(f: string): { kind: NumKind; punct: NumPunct } | null {
  const i = f.lastIndexOf("-");
  const kind = f.slice(0, i) as NumKind;
  const punct = f.slice(i + 1) as NumPunct;
  return NUM_KINDS.some((k) => k.id === kind) && NUM_PUNCTS.some((p) => p.id === punct) ? { kind, punct } : null;
}

/** 選單上的樣子：第一個編號加標點（`a)`、`(一)`） */
export function formatSample(f: NumFormat, n?: string): string {
  const s = splitFormat(f)!;
  const first = n ?? NUM_KINDS.find((k) => k.id === s.kind)!.first;
  return NUM_PUNCTS.find((p) => p.id === s.punct)!.pattern.replace("%", first);
}

/** CSS 的 list-style-type（editor.css 的 @counter-style） */
export const formatCss = (f: NumFormat) => `bn-${f}`;
/** 從 CSS 的值讀回格式（`bn-lower-alpha-paren`；不認得的是 null） */
export const formatOfCss = (v: string): NumFormat | null => (/^bn-[a-z-]+$/.test(v) && splitFormat(v.slice(3)) ? (v.slice(3) as NumFormat) : null);

/** 第 level 層（0 起算）沒設定時的格式：1. → a. → i.，往下重複（editor.css 的 `.md-editor` 預設） */
export const defaultFormat = (level: number): NumFormat => (["decimal-dot", "lower-alpha-dot", "lower-roman-dot"] as const)[level % 3];

/** 在 Word 的格式 */
export function wordLevel(f: NumFormat): WordLevel {
  const s = splitFormat(f)!;
  return { format: NUM_KINDS.find((k) => k.id === s.kind)!.word, text: NUM_PUNCTS.find((p) => p.id === s.punct)!.pattern.replace("%", "%1") };
}

// ─── 舊版：整份清單一組 ─────────────────────────────────────────

export type NumberingId = "default" | "numbers" | "paren" | "upper" | "cjk";

export interface Numbering {
  id: NumberingId;
  label: string;
  /** 各層的格式，往下重複 */
  levels: NumFormat[];
}

export const NUMBERINGS: Numbering[] = [
  { id: "default", label: "1. a. i.", levels: ["decimal-dot", "lower-alpha-dot", "lower-roman-dot"] },
  { id: "numbers", label: "1. 1. 1.", levels: ["decimal-dot"] },
  { id: "paren", label: "1) a) i)", levels: ["decimal-paren", "lower-alpha-paren", "lower-roman-paren"] },
  { id: "upper", label: "I. A. 1. a.", levels: ["upper-roman-dot", "upper-alpha-dot", "decimal-dot", "lower-alpha-dot"] },
  { id: "cjk", label: "一、(一) 1. (1)", levels: ["cjk-comma", "cjk-parens", "decimal-dot", "decimal-parens"] },
];

/** 認得的舊版編號組（不認得的是 undefined） */
export const numberingOf = (id: string | undefined): Numbering | undefined => NUMBERINGS.find((n) => n.id === id);

// ─── 一份清單各層的格式 ─────────────────────────────────────────

/** 區塊樣式裡跟編號有關的部分（`BlockStyle` 的 `numbering`、`ol`） */
export interface ListNumbering {
  numbering?: NumberingId;
  ol?: Partial<Record<number, NumFormat>>;
}

/** 各層實際的格式（舊版的組、再蓋上各層自己設的；都沒有是預設） */
export function levelFormats(s: ListNumbering): NumFormat[] {
  const scheme = numberingOf(s.numbering);
  return Array.from({ length: NUMBER_LEVELS }, (_, i) => s.ol?.[i] ?? (scheme ? scheme.levels[i % scheme.levels.length] : defaultFormat(i)));
}

/** 畫面用的 CSS 變數（`--ol-0`…）：只寫跟預設不同的層 */
export function numberingVars(s: ListNumbering): Record<string, string> {
  const out: Record<string, string> = {};
  if (!s.numbering && !s.ol) return out;
  levelFormats(s).forEach((f, i) => {
    if (s.numbering || s.ol?.[i]) out[`--ol-${i}`] = formatCss(f);
  });
  return out;
}

/** 有沒有不是預設的層（匯出 Word 時要不要另外一組編號定義） */
export const hasNumbering = (s: ListNumbering) => !!numberingOf(s.numbering) || !!(s.ol && Object.keys(s.ol).length);

/** 各層格式的鍵（匯出 Word 時同樣的各層格式共用一組編號定義） */
export const formatsKey = (fs: NumFormat[]) => fs.join(",");

// ─── 項目符號（參考 Word 的「定義新的項目符號」、Google 文件的項目符號庫） ─────────────────

/**
 * 項目符號清單的符號也是一層一種，存法跟編號一樣：一層一個自訂屬性 `--ul-1: bn-ul-diamond`（`BlockStyle.ul`），
 * 值就是 CSS 的 list-style-type（實心圓、空心圓、實心方塊用 CSS 內建的，其他是 editor.css 的 @counter-style）。
 * 沒設定的層：實心圓 → 空心圓 → 實心方塊（再往下都是方塊，editor.css 的 `.md-editor` 預設）。
 */
export type BulletKind = "disc" | "circle" | "square" | "hollow-square" | "diamond" | "hollow-diamond" | "dash" | "arrow" | "check" | "star";

export const BULLETS: { id: BulletKind; label: string; glyph: string }[] = [
  { id: "disc", label: "Filled circle", glyph: "●" },
  { id: "circle", label: "Hollow circle", glyph: "○" },
  { id: "square", label: "Filled square", glyph: "■" },
  { id: "hollow-square", label: "Hollow square", glyph: "□" },
  { id: "diamond", label: "Filled diamond", glyph: "◆" },
  { id: "hollow-diamond", label: "Hollow diamond", glyph: "◇" },
  { id: "dash", label: "Dash", glyph: "–" },
  { id: "arrow", label: "Arrow", glyph: "➤" },
  { id: "check", label: "Check mark", glyph: "✓" },
  { id: "star", label: "Star", glyph: "★" },
];

/** CSS 內建的三種直接用（大小、位置跟一般清單一樣），其他是 editor.css 的 `bn-ul-*` */
const BUILTIN_BULLETS: BulletKind[] = ["disc", "circle", "square"];

export const bulletCss = (b: BulletKind) => (BUILTIN_BULLETS.includes(b) ? b : `bn-ul-${b}`);
/** 從 CSS 的值讀回符號（不認得的是 null） */
export function bulletOfCss(v: string): BulletKind | null {
  const id = v.startsWith("bn-ul-") ? v.slice(6) : BUILTIN_BULLETS.includes(v as BulletKind) ? v : "";
  return BULLETS.some((b) => b.id === id) && bulletCss(id as BulletKind) === v ? (id as BulletKind) : null;
}

/** 第 level 層沒設定時的符號 */
export const defaultBullet = (level: number): BulletKind => (level === 0 ? "disc" : level === 1 ? "circle" : "square");

export const bulletGlyph = (b: BulletKind) => BULLETS.find((x) => x.id === b)!.glyph;

/** 各層實際的符號 */
export const levelBullets = (s: { ul?: Partial<Record<number, BulletKind>> }): BulletKind[] =>
  Array.from({ length: NUMBER_LEVELS }, (_, i) => s.ul?.[i] ?? defaultBullet(i));

/** 有沒有不是預設的層 */
export const hasBullets = (s: { ul?: Partial<Record<number, BulletKind>> }) => !!(s.ul && Object.keys(s.ul).length);
