// 整份簡報的主題（設計圖 96d）：只換檔案裡的主題色和字型。換之前的樣子記在主題的擴充欄位，之後還能換回來。
import type { SlideThemeData } from "../../store/model";
import { toTheme } from "../../store/themeData";
import { attr, child, el, els, setChild, withKids, type El, type Xml } from "../xml";

export interface Look {
  /** 空的：檔案原本的顏色，只改主色或字型 */
  id: string;
  accent?: string;
  font?: "sans" | "serif";
  /** 「我的主題」：整份抄在這裡，id 是工作區裡的那一個 */
  custom?: SlideThemeData;
}
interface Kind {
  id: string;
  name: string;
  bg: string;
  text: string;
  bg2: string;
  text2: string;
  accents: string[];
}
const BASE = ["448361", "337EA9", "D9730D", "CB912F", "9065B0", "C14C8A"];
/** 深色底用的，順序和 BASE 一樣 */
const LIGHT = ["8FC4A5", "7FB4D9", "F0A45D", "E0C068", "B79BD6", "E08DB2"];
const lead = (first: string, list: string[]) => [first, ...list.filter((c) => c !== first)].slice(0, 6);
export const THEMES: Kind[] = [
  { id: "white", name: "白", bg: "FFFFFF", text: "37352F", bg2: "F1F1EF", text2: "44546A", accents: BASE },
  { id: "warm", name: "暖灰", bg: "F1EEE8", text: "37352F", bg2: "E3DED4", text2: "6B5D4F", accents: lead("A5653A", BASE) },
  { id: "dark", name: "深色", bg: "23262B", text: "F1F1EF", bg2: "32363D", text2: "C9CCD1", accents: LIGHT },
  { id: "forest", name: "森林", bg: "E6F0E8", text: "1F3A2B", bg2: "D0E2D5", text2: "3F5F4E", accents: lead("2F7A50", BASE.slice(1)) },
  { id: "sea", name: "海", bg: "E4EDF5", text: "1B3247", bg2: "CDDEEC", text2: "3E5A73", accents: lead("337EA9", BASE) },
  { id: "sunset", name: "夕陽", bg: "FCEEE6", text: "4A2A1C", bg2: "F7DCCB", text2: "7A4B35", accents: lead("D9730D", BASE) },
];
/** 把主色換成另一個；自訂的和原本在第一個的對調，六個都留著 */
const swap = (first: string, list: string[]) => {
  const i = list.indexOf(first);
  return i < 0 ? [first, ...list.slice(1)] : list.map((c, k) => (k === 0 ? first : k === i ? list[0] : c));
};
/** 主色：綠、藍、橘、紫、粉 */
export const ACCENTS = [0, 1, 2, 4, 5].map((i) => BASE[i]);
const FONTS = { sans: ["Calibri", "微軟正黑體"], serif: ["Times New Roman", "新細明體"] } as const;

const URI = "{6E0B7B52-3C1B-4D56-9C53-7A1A6F0D2B11}";
const NS = "https://banyan.app/pptx/theme";
const TOP = ["a:themeElements", "a:objectDefaults", "a:extraClrSchemeLst", "a:custClrLst", "a:extLst"];
const noted = (root: El) => els(child(root, "a:extLst"), "a:ext").find((x) => attr(x, "uri") === URI);

/** 檔案裡記著換過的主題 */
export function readLook(root: El | undefined): Look | null {
  const o = root && child(noted(root), "bn:original");
  if (!o) return null;
  const font = attr(o, "font");
  let custom: SlideThemeData | undefined;
  try {
    custom = toTheme(JSON.parse(attr(o, "custom") ?? "null")) ?? undefined;
  } catch {
    // 看不懂就當成沒有，顏色還在主題裡
  }
  return { id: attr(o, "look") ?? "", accent: attr(o, "accent"), font: font === "sans" || font === "serif" ? font : undefined, ...(custom && { custom }) };
}

const setFont = (k: El, [latin, ea]: readonly [string, string]) => setChild(setChild(k, "a:latin", el("a:latin", { typeface: latin })), "a:ea", el("a:ea", { typeface: ea }));

/** 換成這個主題；null 是檔案原本的。map 是母片的顏色對應：深色的檔案底色可能是 dk1 */
export function themed(x: Xml, look: Look | null, map: Record<string, string>): Xml {
  const parts = child(x.root, "a:themeElements");
  if (!parts) return x;
  const was = child(noted(x.root), "bn:original");
  const clr = child(was, "a:clrScheme") ?? child(parts, "a:clrScheme");
  const fonts = child(was, "a:fontScheme") ?? child(parts, "a:fontScheme");
  if (!clr || !fonts) return x;
  let nextClr = clr;
  let nextFonts = fonts;
  if (look) {
    const t = look.custom ?? THEMES.find((k) => k.id === look.id);
    const set: Record<string, string> = {};
    if (t) {
      Object.assign(set, { [map.bg1 ?? "lt1"]: t.bg, [map.tx1 ?? "dk1"]: t.text, [map.bg2 ?? "lt2"]: t.bg2, [map.tx2 ?? "dk2"]: t.text2 });
      t.accents.forEach((c, i) => (set[`accent${i + 1}`] = c));
      Object.assign(set, { hlink: t.accents[1], folHlink: t.accents[4] });
    }
    if (look.accent) {
      const first = look.id === "dark" ? LIGHT[BASE.indexOf(look.accent)] ?? look.accent : look.accent;
      if (t) (look.custom ? swap : lead)(first, t.accents).forEach((c, i) => (set[`accent${i + 1}`] = c));
      else set.accent1 = first;
    }
    nextClr = withKids(clr, clr.kids.map((k) => (typeof k !== "string" && set[k.name.slice(2)] ? el(k.name, {}, [el("a:srgbClr", { val: set[k.name.slice(2)] })]) : k)));
    const pair = look.custom ?? (look.font && { major: FONTS[look.font], minor: FONTS[look.font] });
    if (pair) {
      nextFonts = withKids(fonts, fonts.kids.map((k) => (typeof k !== "string" && /^a:(major|minor)Font$/.test(k.name) ? setFont(k, pair[k.name === "a:majorFont" ? "major" : "minor"]) : k)));
    }
  }
  let root = setChild(x.root, "a:themeElements", setChild(setChild(parts, "a:clrScheme", nextClr), "a:fontScheme", nextFonts));
  const list = els(child(root, "a:extLst")).filter((k) => attr(k, "uri") !== URI);
  if (look) list.push(el("a:ext", { uri: URI }, [el("bn:original", { "xmlns:bn": NS, look: look.id, accent: look.accent, font: look.font, custom: look.custom && JSON.stringify(look.custom) }, [clr, fonts])]));
  root = setChild(root, "a:extLst", list.length ? el("a:extLst", {}, list) : null, TOP);
  return { head: x.head, root };
}

/** 現在的顏色是哪一個主題（檔案本來就長這樣也算） */
export const themeId = (colors: Record<string, string>, map: Record<string, string>) =>
  THEMES.find((t) => colors[map.bg1 ?? "lt1"] === t.bg && colors[map.tx1 ?? "dk1"] === t.text)?.id ?? "";
/** 深色主題用的是調亮的主色，選單上還是標原本那一個 */
export const accentId = (hex: string) => BASE[LIGHT.indexOf(hex)] ?? hex;
export const fontId = (ea: string) => (Object.keys(FONTS) as (keyof typeof FONTS)[]).find((k) => FONTS[k][1] === ea);

/** 現在的樣子整理成一個主題，當成新主題的起點 */
export function asTheme(colors: Record<string, string>, map: Record<string, string>, fonts: { major: { latin: string; ea: string }; minor: { latin: string; ea: string } }, name: string): SlideThemeData {
  const c = (k: string) => colors[k];
  return toTheme({
    name,
    bg: c(map.bg1 ?? "lt1"), text: c(map.tx1 ?? "dk1"), bg2: c(map.bg2 ?? "lt2"), text2: c(map.tx2 ?? "dk2"),
    accents: [1, 2, 3, 4, 5, 6].map((i) => c(`accent${i}`)),
    major: [fonts.major.latin, fonts.major.ea], minor: [fonts.minor.latin, fonts.minor.ea],
  })!;
}

/** 兩個顏色的對比（WCAG，1 到 21） */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, b] = [0, 2, 4].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
