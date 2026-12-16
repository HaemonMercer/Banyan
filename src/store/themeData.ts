// 主題的資料檢查；不依賴 Yjs，檔案（office/slides/theme.ts）和工作區（doc.ts）都用這一份。
import type { SlideThemeData } from "./model";

const HEX = /^[0-9a-f]{6}$/i;
export const THEME_NAME_MAX = 40;

/** 從別處來的資料（同步、檔案）：缺的或壞的補上，完全不像主題的是 null */
export function toTheme(v: unknown): SlideThemeData | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const hex = (x: unknown, d: string) => (typeof x === "string" && HEX.test(x) ? x.toUpperCase() : d);
  const font = (x: unknown): [string, string] => {
    const [a, b] = Array.isArray(x) ? x : [];
    return [typeof a === "string" && a ? a : "Calibri", typeof b === "string" && b ? b : "微軟正黑體"];
  };
  if (![o.bg, o.text].every((x) => typeof x === "string" && HEX.test(x))) return null;
  const bg = hex(o.bg, "FFFFFF");
  const text = hex(o.text, "37352F");
  const list = Array.isArray(o.accents) ? o.accents : [];
  return {
    name: typeof o.name === "string" ? o.name.slice(0, THEME_NAME_MAX) : "",
    bg,
    text,
    bg2: hex(o.bg2, bg),
    text2: hex(o.text2, text),
    accents: Array.from({ length: 6 }, (_, i) => hex(list[i], text)),
    major: font(o.major),
    minor: font(o.minor),
  };
}

/** 看起來一不一樣；名字不算 */
export const sameLook = (a: SlideThemeData, b: SlideThemeData) => {
  const key = (t: SlideThemeData) => JSON.stringify([t.bg, t.text, t.bg2, t.text2, t.accents, t.major, t.minor]);
  return key(a) === key(b);
};
