import { BLOCK_TYPES } from "./blockTypes";
import {
  NUMBER_LEVELS,
  bulletCss,
  bulletOfCss,
  defaultBullet,
  defaultFormat,
  formatCss,
  formatOfCss,
  levelFormats,
  numberingOf,
  numberingVars,
  type BulletKind,
  type NumFormat,
  type NumberingId,
} from "./numbering";
import type { BlockType } from "./ops";

/**
 * 區塊樣式：每個區塊可以單獨調整外距、內距、字型、字級、行距、框線（參考 Pages 的段落設定與 CSS 的盒子）。
 *
 * 存法跟背景色、對齊一樣：包一層單行的 HTML 區塊標籤，裡面的 Markdown 一字不動：
 *
 *   <div class="box" style="margin: 12pt 0pt 12pt 0pt; padding: 6pt 9pt 6pt 9pt; font-family: Georgia, serif">
 *
 * style 只認得這裡列出的屬性與值（`parseBlockStyle` 丟掉其他的），寫回去一律用 `formatBlockStyle`，
 * 所以同樣的樣式永遠是同一串文字（編輯器狀態用字串比對）。長度一律是 pt（跟 Word 的字級一樣）。
 */

/** 上、右、下、左（pt） */
export type Sides = [number, number, number, number];

export interface BlockStyle {
  margin?: Sides;
  padding?: Sides;
  /** 字型：`BLOCK_FONTS` 的 css */
  font?: string;
  /** 字級（pt） */
  size?: number;
  /** 行距（倍數，1 是單行間距；跟 Word 一樣，畫面上是字高的 1.2 倍） */
  line?: number;
  /** 框線粗細（pt） */
  border?: number;
  /** 框線顏色：`BORDER_COLORS` 的 id 或自訂的 `#rrggbb` */
  borderColor?: string;
  /** 圓角（pt） */
  radius?: number;
  // ─── 字元樣式（整個區塊的文字；標題本來是粗體，所以粗細有「一般」與「粗體」兩種） ───
  /** 粗細：粗體或一般 */
  weight?: "bold" | "normal";
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** 文字顏色：`TEXT_COLORS`（色盤名稱，畫面上是 CSS 變數 --tc-*）或自訂的 `#rrggbb` */
  color?: string;
  /** 字距（pt，可以是負的） */
  tracking?: number;
  /** 首行縮排（pt；整段的第一行往右縮，`text-indent`） */
  firstLine?: number;
  /** 換行處多空的距離（pt；區塊裡手動換行（Shift+Enter）的地方，自動折行不變；自訂屬性 `--br-gap`，畫面靠 `wysiwyg.ts` 的 `BREAK_GAP`） */
  breakGap?: number;
  /**
   * 清單項目之間多空的距離（pt；包住整份清單，同一份清單頂層的項目之間；自訂屬性 `--item-gap`，editor.css 用它）。
   * 使用者：「可以調整子物件之間的間隔 列表如是」；子物件之間是父物件自己設的（「父物件 可以調整其子物件們之間的間距」，`childGap.ts`）
   */
  itemGap?: number;
  /** 舊版：有編號清單整份一組的編號樣式（`numbering.ts` 的 `NUMBERINGS`，自訂屬性 `--numbering`）；新的設定寫在 `ol` */
  numbering?: NumberingId;
  /** 有編號清單某一層自己的編號格式（包住整份清單；`numbering.ts`，一層一個自訂屬性 `--ol-1: bn-lower-alpha-paren`） */
  ol?: Partial<Record<number, NumFormat>>;
  /** 項目符號清單某一層自己的符號（一層一個自訂屬性 `--ul-1: bn-ul-diamond`） */
  ul?: Partial<Record<number, BulletKind>>;
}

/** 文字顏色（跟文字顏色選單同一組，沒有「預設」：拿掉就是預設） */
export const TEXT_COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;

/** 字型選項（css 裡的引號用單引號：整串放在 style="…" 裡） */
export const BLOCK_FONTS: { label: string; css: string }[] = [
  { label: "Sans serif", css: "Calibri, Carlito, 'Segoe UI', sans-serif" },
  { label: "Serif", css: "Cambria, Georgia, 'Times New Roman', serif" },
  { label: "Monospace", css: "Consolas, 'Cascadia Mono', monospace" },
  { label: "Arial", css: "Arial, sans-serif" },
  { label: "Georgia", css: "Georgia, serif" },
  { label: "Times New Roman", css: "'Times New Roman', serif" },
  { label: "Segoe UI", css: "'Segoe UI', sans-serif" },
  { label: "Microsoft JhengHei", css: "'Microsoft JhengHei', sans-serif" },
  { label: "PMingLiU", css: "PMingLiU, serif" },
  { label: "DFKai-SB", css: "DFKai-SB, serif" },
];

/** 框線顏色（畫面上換成 CSS 變數，深色模式也看得清楚） */
export const BORDER_COLORS = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;

const HEX = /^#[0-9a-f]{6}$/i;
const borderVar = (c: string) => (c === "default" ? "var(--ed-faint)" : HEX.test(c) ? c.toLowerCase() : `var(--tc-${c})`);
/** 文字顏色的 CSS 值（色盤是主題變數，自訂的是色碼） */
export const textColorCss = (c: string) => (HEX.test(c) ? c.toLowerCase() : `var(--tc-${c})`);

const LIMIT = { space: 200, size: 200, border: 12, radius: 48 };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
/** 小數最多兩位，去掉多餘的 0 */
const fmt = (n: number) => String(+n.toFixed(2));

function sides(v: string, max: number): Sides | undefined {
  const xs = v.trim().split(/\s+/).map((p) => /^(-?\d+(?:\.\d+)?)pt$/.exec(p));
  if (!xs.length || xs.length > 4 || xs.some((m) => !m)) return undefined;
  const n = xs.map((m) => clamp(Number(m![1]), 0, max));
  // CSS 的縮寫：1 個值四邊一樣；2 個是上下、左右；3 個是上、左右、下
  const [t, r = t, b = t, l = r] = n;
  return [t, r, b, l];
}

const zero = (s?: Sides) => !s || s.every((x) => x === 0);

/** style 屬性 → 樣式（不認得的屬性、值丟掉） */
export function parseBlockStyle(css: string): BlockStyle {
  const out: BlockStyle = {};
  for (const part of css.split(";")) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    const key = part.slice(0, i).trim().toLowerCase();
    const val = part.slice(i + 1).trim();
    if (key === "margin") out.margin = sides(val, LIMIT.space);
    else if (key === "padding") out.padding = sides(val, LIMIT.space);
    else if (key === "font-family") {
      const f = BLOCK_FONTS.find((x) => x.css === val);
      if (f) out.font = f.css;
    } else if (key === "font-size") {
      const m = /^(\d+(?:\.\d+)?)pt$/.exec(val);
      if (m) out.size = clamp(Number(m[1]), 4, LIMIT.size);
    } else if (key === "line-height") {
      const n = Number(val);
      if (val && Number.isFinite(n)) out.line = clamp(+(n / 1.2).toFixed(2), 0.5, 5);
    } else if (key === "border") {
      const m = /^(\d+(?:\.\d+)?)pt solid (?:var\(--(?:tc-([a-z]+)|ed-faint)\)|(#[0-9a-f]{6}))$/i.exec(val);
      if (m && (!m[2] || (BORDER_COLORS as readonly string[]).includes(m[2]))) {
        out.border = clamp(Number(m[1]), 0, LIMIT.border);
        out.borderColor = m[3]?.toLowerCase() ?? m[2] ?? "default";
      }
    } else if (key === "border-radius") {
      const m = /^(\d+(?:\.\d+)?)pt$/.exec(val);
      if (m) out.radius = clamp(Number(m[1]), 0, LIMIT.radius);
    } else if (key === "font-weight") {
      if (val === "700") out.weight = "bold";
      else if (val === "400") out.weight = "normal";
    } else if (key === "font-style") {
      if (val === "italic") out.italic = true;
    } else if (key === "text-decoration") {
      const parts = val.split(/\s+/);
      if (parts.every((x) => x === "underline" || x === "line-through")) {
        if (parts.includes("underline")) out.underline = true;
        if (parts.includes("line-through")) out.strike = true;
      }
    } else if (key === "color") {
      const m = /^var\(--tc-([a-z]+)\)$/.exec(val);
      if (m && (TEXT_COLORS as readonly string[]).includes(m[1])) out.color = m[1];
      else if (HEX.test(val)) out.color = val.toLowerCase();
    } else if (key === "letter-spacing") {
      const m = /^(-?\d+(?:\.\d+)?)pt$/.exec(val);
      if (m) out.tracking = clamp(Number(m[1]), -5, 20);
    } else if (key === "--numbering") {
      const n = numberingOf(val);
      if (n && n.id !== "default") out.numbering = n.id;
    } else if (/^--ol-\d$/.test(key)) {
      const level = Number(key.slice(5));
      const f = formatOfCss(val);
      if (f && level < NUMBER_LEVELS) out.ol = { ...out.ol, [level]: f };
    } else if (/^--ul-\d$/.test(key)) {
      const level = Number(key.slice(5));
      const b = bulletOfCss(val);
      if (b && level < NUMBER_LEVELS) out.ul = { ...out.ul, [level]: b };
    } else if (key === "text-indent") {
      const m = /^(\d+(?:\.\d+)?)pt$/.exec(val);
      if (m) out.firstLine = clamp(Number(m[1]), 0, LIMIT.space);
    } else if (key === "--br-gap") {
      const m = /^(\d+(?:\.\d+)?)pt$/.exec(val);
      if (m) out.breakGap = clamp(Number(m[1]), 0, LIMIT.space);
    } else if (key === "--item-gap") {
      const m = /^(\d+(?:\.\d+)?)pt$/.exec(val);
      if (m) out.itemGap = clamp(Number(m[1]), 0, LIMIT.space);
    }
  }
  return clean(out);
}

/** 拿掉等於預設值的欄位（全部都是預設就是空物件） */
export function clean(s: BlockStyle): BlockStyle {
  const out: BlockStyle = {};
  if (!zero(s.margin)) out.margin = s.margin;
  if (!zero(s.padding)) out.padding = s.padding;
  if (s.font) out.font = s.font;
  if (s.size) out.size = s.size;
  if (s.line) out.line = s.line;
  if (s.border) {
    out.border = s.border;
    out.borderColor = s.borderColor ?? "default";
  }
  if (s.radius) out.radius = s.radius;
  if (s.weight) out.weight = s.weight;
  if (s.italic) out.italic = true;
  if (s.underline) out.underline = true;
  if (s.strike) out.strike = true;
  if (s.color) out.color = s.color;
  if (s.tracking) out.tracking = s.tracking;
  if (s.firstLine) out.firstLine = s.firstLine;
  if (s.breakGap) out.breakGap = s.breakGap;
  if (s.itemGap) out.itemGap = s.itemGap;
  if (s.numbering && s.numbering !== "default") out.numbering = s.numbering;
  const ol = Object.entries(s.ol ?? {}).filter(([, f]) => f);
  if (ol.length) out.ol = Object.fromEntries(ol.sort(([a], [b]) => Number(a) - Number(b)));
  const ul = Object.entries(s.ul ?? {}).filter(([, b]) => b);
  if (ul.length) out.ul = Object.fromEntries(ul.sort(([a], [b]) => Number(a) - Number(b)));
  return out;
}

export const isEmptyStyle = (s: BlockStyle) => Object.keys(clean(s)).length === 0;

/** 樣式 → style 屬性（固定的順序與寫法；空的樣式是空字串） */
export function formatBlockStyle(s: BlockStyle): string {
  const c = clean(s);
  const out: string[] = [];
  const four = (x: Sides) => x.map((n) => `${fmt(n)}pt`).join(" ");
  if (c.margin) out.push(`margin: ${four(c.margin)}`);
  if (c.padding) out.push(`padding: ${four(c.padding)}`);
  if (c.font) out.push(`font-family: ${c.font}`);
  if (c.size) out.push(`font-size: ${fmt(c.size)}pt`);
  if (c.line) out.push(`line-height: ${fmt(c.line * 1.2)}`);
  if (c.border) out.push(`border: ${fmt(c.border)}pt solid ${borderVar(c.borderColor ?? "default")}`);
  if (c.radius) out.push(`border-radius: ${fmt(c.radius)}pt`);
  if (c.weight) out.push(`font-weight: ${c.weight === "bold" ? 700 : 400}`);
  if (c.italic) out.push("font-style: italic");
  if (c.underline || c.strike) out.push(`text-decoration: ${[c.underline && "underline", c.strike && "line-through"].filter(Boolean).join(" ")}`);
  if (c.color) out.push(`color: ${textColorCss(c.color)}`);
  if (c.tracking) out.push(`letter-spacing: ${fmt(c.tracking)}pt`);
  if (c.firstLine) out.push(`text-indent: ${fmt(c.firstLine)}pt`);
  if (c.breakGap) out.push(`--br-gap: ${fmt(c.breakGap)}pt`);
  if (c.itemGap) out.push(`--item-gap: ${fmt(c.itemGap)}pt`);
  if (c.numbering) out.push(`--numbering: ${c.numbering}`);
  for (const [level, f] of Object.entries(c.ol ?? {})) out.push(`--ol-${level}: ${formatCss(f!)}`);
  for (const [level, b] of Object.entries(c.ul ?? {})) out.push(`--ul-${level}: ${bulletCss(b!)}`);
  return out.join("; ");
}

/** 改幾個欄位（undefined 是拿掉那一項）；回傳新的 style 文字 */
export function patchBlockStyle(css: string, patch: Partial<BlockStyle>): string {
  return formatBlockStyle({ ...parseBlockStyle(css), ...patch });
}

/**
 * 有編號清單第 level 層的編號格式（undefined＝回到預設）：只改那一層，子清單不動。
 * 跟預設一樣的不寫。
 */
export function setListLevel(css: string, level: number, f: NumFormat | undefined): string {
  const s = parseBlockStyle(css);
  // 舊版整份一組（`--numbering`）：先換成各層自己的設定，畫面不變
  const ol: Partial<Record<number, NumFormat>> = {};
  levelFormats(s).forEach((x, i) => {
    if (x !== defaultFormat(i)) ol[i] = x;
  });
  if (f && f !== defaultFormat(level)) ol[level] = f;
  else delete ol[level];
  return formatBlockStyle({ ...s, numbering: undefined, ol });
}

/** 項目符號清單第 level 層的符號（undefined＝回到預設）：只改那一層，子清單不動；跟預設一樣的不寫 */
export function setListBullet(css: string, level: number, b: BulletKind | undefined): string {
  const s = parseBlockStyle(css);
  const ul = { ...s.ul };
  if (b && b !== defaultBullet(level)) ul[level] = b;
  else delete ul[level];
  return formatBlockStyle({ ...s, ul });
}

/** 畫面上用的 React style；`--box-inset` 是左內距＋框線，CSS 用它把區塊把手移到框外 */
export function blockStyleCss(css: string): Record<string, string> {
  const s = parseBlockStyle(css);
  const out: Record<string, string> = {};
  const inset = (s.padding?.[3] ?? 0) + (s.border ?? 0);
  if (inset) out["--box-inset"] = `${fmt(inset)}pt`;
  // 編號樣式：各層寫成 CSS 變數，editor.css 依列的層數拿來用
  Object.assign(out, numberingVars(s));
  for (const [level, b] of Object.entries(s.ul ?? {})) out[`--ul-${level}`] = bulletCss(b!);
  // 換行處的間距：editor.css 用 [style*="--br-gap"] 找有設的區塊
  if (s.breakGap) out["--br-gap"] = `${fmt(s.breakGap)}pt`;
  // 清單項目之間：editor.css 用 [style*="--item-gap"] 找有設的清單（子區塊之間是父區塊自己設的，`childGap.ts`）
  if (s.itemGap) out["--item-gap"] = `${fmt(s.itemGap)}pt`;
  for (const part of formatBlockStyle(s).split("; ")) {
    const i = part.indexOf(":");
    if (i < 0 || part.startsWith("--")) continue;
    const key = part.slice(0, i).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
    out[key] = part.slice(i + 1).trim();
  }
  return out;
}

/**
 * 畫面上要加的 class：標題、引言等元素自己設了粗細、字距（editor.css），
 * 區塊樣式有設這些時要讓它們改成跟著外層（`bx-w`、`bx-t`；字級 `bx-s`：標題的字級是 em，不改的話 24 pt 的標題會變成 24 pt 的好幾倍）。
 */
export function blockStyleClasses(css: string): string {
  const s = parseBlockStyle(css);
  return [s.weight && "bx-w", s.tracking !== undefined && "bx-t", s.italic && "bx-i", s.color && "bx-c", s.size && "bx-s"].filter(Boolean).join(" ");
}

// ─── 已存的樣式（參考 Pages 的段落樣式選單） ─────────────────────
//
// 每份 Word、簡報文件自己一份（`DockDoc.styles`）。套用時把樣式的 css 寫進區塊，並記住名稱
// （`<div class="box" data-style="名稱" style="…">`）：沒有樣式清單也照樣顯示；
// 區塊的 css 跟樣式不一樣就是「改過」（檢閱器出現 Update／Revert），Update 改整份文件用到它的區塊。

export interface SavedStyle {
  name: string;
  /** `formatBlockStyle` 寫出的 style 文字 */
  css: string;
  /** 段落類型（標題、內文、引言…）：套用時一起換；沒有就不換 */
  type?: BlockType;
}

const TYPES = new Set<string>(BLOCK_TYPES.map((t) => t.type));

/** 樣式名稱：去掉標籤裡不能有的字元、前後空白，最多 40 字 */
export const cleanStyleName = (name: string) => name.replace(/["<>&]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);

/** 不跟別的樣式撞名（不分大小寫）：「Callout」已經有了就「Callout 2」… */
export function freeStyleName(styles: SavedStyle[], base: string, except?: string): string {
  const name = cleanStyleName(base) || "Style";
  const used = new Set(styles.filter((s) => s.name !== except).map((s) => s.name.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let i = 2; ; i++) if (!used.has(`${name} ${i}`.toLowerCase())) return `${name} ${i}`;
}

/** 讀檔：丟掉壞掉的、重複的，css 重新整理過 */
export function cleanStyles(raw: unknown): SavedStyle[] {
  const out: SavedStyle[] = [];
  for (const o of Array.isArray(raw) ? raw : []) {
    if (!o || typeof o !== "object") continue;
    const name = cleanStyleName(typeof o.name === "string" ? o.name : "");
    if (!name || out.some((s) => s.name.toLowerCase() === name.toLowerCase())) continue;
    const css = formatBlockStyle(parseBlockStyle(typeof o.css === "string" ? o.css : ""));
    out.push(typeof o.type === "string" && TYPES.has(o.type) ? { name, css, type: o.type as BlockType } : { name, css });
  }
  return out;
}

/** 區塊跟它套用的樣式一不一樣（樣式不在清單裡不算改過） */
export function styleModified(styles: SavedStyle[], name: string, css: string): boolean {
  const s = styles.find((x) => x.name === name);
  return !!s && formatBlockStyle(parseBlockStyle(s.css)) !== formatBlockStyle(parseBlockStyle(css));
}

// ─── 字元樣式（參考 Pages 的字元樣式：套用在選取的文字） ─────────
//
// 存成參照 `<span data-cs="名稱">文字</span>`，樣子由共用的樣式表（`charStyleSheet`）決定：
// 改了樣式，所有文件裡用到它的字一起變，不必改寫文件。只有字元方面的屬性（字型、字級、粗細、
// 斜體、底線、刪除線、顏色、字距）。

/** 只留字元方面的屬性 */
export function charOnly(s: BlockStyle): BlockStyle {
  const { font, size, weight, italic, underline, strike, color, tracking } = s;
  return clean({ font, size, weight, italic, underline, strike, color, tracking });
}

/** 拿掉字元方面的屬性，只留版面（間距、縮排、框線…）：套用段落樣式時用，像 Pages 一樣清掉整段自己改的字型、字級、粗細等 */
export function withoutChar(s: BlockStyle): BlockStyle {
  const rest = { ...s };
  for (const k of ["font", "size", "weight", "italic", "underline", "strike", "color", "tracking"] as const) delete rest[k];
  return clean(rest);
}

/** 字元樣式的樣式表：`span[data-cs="名稱"] { … }` */
export function charStyleSheet(list: SavedStyle[]): string {
  return list
    .map((s) => {
      const css = formatBlockStyle(charOnly(parseBlockStyle(s.css)));
      return css ? `span[data-cs="${s.name.replace(/\\/g, "\\\\")}"] { ${css} }` : "";
    })
    .filter(Boolean)
    .join("\n");
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 改名：`<span data-cs="舊">` → `<span data-cs="新">` */
export function renameCharStyle(src: string, from: string, to: string): string {
  return src.replace(new RegExp(`<span data-cs="${escapeRe(from)}">`, "g"), `<span data-cs="${to}">`);
}

/** 拿掉字元樣式：拆掉 `<span data-cs="名稱">` 與配對的 `</span>`，文字留著（裡面還有別的 span 也照樣配對） */
export function removeCharStyle(src: string, name: string): string {
  const open = `<span data-cs="${name}">`;
  let out = src;
  for (let at = out.indexOf(open); at >= 0; at = out.indexOf(open, at)) {
    let depth = 1;
    const tag = /<span\b[^>]*>|<\/span>/g;
    tag.lastIndex = at + open.length;
    let m: RegExpExecArray | null;
    let close = -1;
    while ((m = tag.exec(out))) {
      depth += m[0] === "</span>" ? -1 : 1;
      if (depth === 0) {
        close = m.index;
        break;
      }
    }
    if (close < 0) {
      // 沒有配對的結尾：只拿掉開頭
      out = out.slice(0, at) + out.slice(at + open.length);
      continue;
    }
    out = out.slice(0, at) + out.slice(at + open.length, close) + out.slice(close + "</span>".length);
  }
  return out;
}
