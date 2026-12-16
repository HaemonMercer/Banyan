// Word 的格式：把 w:pPr、w:rPr（段落、文字屬性）讀成好用的物件，照樣式的繼承合起來，再變成 CSS。
// 改格式時直接改那一段 XML，所以看不懂的屬性都會留著。
import { attr, child, el, els, parseBit, setChild, withAttrs, withKids, xmlText, type El, type Xml } from "../xml";
import { fontStack, type Theme } from "../pkg";

export interface RunProps {
  b?: boolean;
  i?: boolean;
  u?: boolean;
  strike?: boolean;
  color?: string;
  /** 點 */
  size?: number;
  latin?: string;
  ea?: string;
  hl?: string;
  va?: "super" | "sub" | "";
  caps?: boolean;
  smallCaps?: boolean;
  hidden?: boolean;
  style?: string;
}
export interface ParaProps {
  align?: string;
  /** 以下長度都是點 */
  before?: number;
  after?: number;
  /** 倍數（auto）或點 */
  line?: number;
  lineRule?: string;
  left?: number;
  right?: number;
  /** 首行縮排；負的是凸排 */
  first?: number;
  style?: string;
  num?: string;
  lvl?: number;
  breakBefore?: boolean;
  keepNext?: boolean;
  shade?: string;
  /** 大綱層級 0～8 */
  outline?: number;
  contextual?: boolean;
  borders?: Partial<Record<"top" | "bottom" | "left" | "right", string>>;
}

export const PPR_ORDER = "w:pStyle w:keepNext w:keepLines w:pageBreakBefore w:framePr w:widowControl w:numPr w:suppressLineNumbers w:pBdr w:shd w:tabs w:suppressAutoHyphens w:kinsoku w:wordWrap w:overflowPunct w:topLinePunct w:autoSpaceDE w:autoSpaceDN w:bidi w:adjustRightInd w:snapToGrid w:spacing w:ind w:contextualSpacing w:mirrorIndents w:suppressOverlap w:jc w:textDirection w:textAlignment w:textboxTightWrap w:outlineLvl w:divId w:cnfStyle w:rPr w:sectPr w:pPrChange".split(" ");
export const RPR_ORDER = "w:rStyle w:rFonts w:b w:bCs w:i w:iCs w:caps w:smallCaps w:strike w:dstrike w:outline w:shadow w:emboss w:imprint w:noProof w:snapToGrid w:vanish w:webHidden w:color w:spacing w:w w:kern w:position w:sz w:szCs w:highlight w:u w:effect w:bdr w:shd w:fitText w:vertAlign w:rtl w:cs w:em w:lang w:eastAsianLayout w:specVanish w:oMath w:rPrChange".split(" ");

const pt = (v: string | undefined) => (v === undefined || !/^-?[\d.]+(pt)?$/.test(v) ? undefined : v.endsWith("pt") ? parseFloat(v) : Number(v) / 20);
const on = (e: El | undefined) => (e ? !["0", "false", "off", "none"].includes(attr(e, "w:val") ?? "1") : undefined);
const hexOf = (v: string | undefined) => (v && /^[0-9a-f]{6}$/i.test(v) ? `#${v}` : undefined);
const HL: Record<string, string> = { yellow: "#ffff00", green: "#00ff00", cyan: "#00ffff", magenta: "#ff00ff", blue: "#0000ff", red: "#ff0000", darkBlue: "#000080", darkCyan: "#008080", darkGreen: "#008000", darkMagenta: "#800080", darkRed: "#800000", darkYellow: "#808000", darkGray: "#808080", lightGray: "#c0c0c0", black: "#000000", white: "#ffffff" };

function clean<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

/** 框線變成 CSS；nil、none 是沒有 */
export function border(e: El | undefined): string | undefined {
  if (!e) return undefined;
  const v = attr(e, "w:val");
  if (!v || v === "nil" || v === "none") return "none";
  const w = Math.max(0.5, Number(attr(e, "w:sz") ?? 4) / 8);
  const kind = v === "double" ? "double" : v.startsWith("dot") ? "dotted" : v.includes("ash") ? "dashed" : "solid";
  return `${kind === "double" ? Math.max(2.25, w * 3) : w}pt ${kind} ${hexOf(attr(e, "w:color")) ?? "#000"}`;
}
export const shadeOf = (e: El | undefined) => hexOf(attr(child(e, "w:shd"), "w:fill"));

export interface Level {
  fmt: string;
  text: string;
  start: number;
  left?: number;
  first?: number;
  rpr?: El;
}
interface Style {
  id: string;
  name: string;
  type: string;
  based?: string;
  next?: string;
  ppr?: El;
  rpr?: El;
  el: El;
}

export class Styles {
  readonly list = new Map<string, Style>();
  readonly theme: Theme;
  defaultPara = "";
  private baseRun: RunProps = {};
  private basePara: ParaProps = {};
  private para = new Map<string, { p: ParaProps; r: RunProps }>();
  private run = new Map<string, RunProps>();
  private bits = new Map<string, El>();

  constructor(private xml: Xml | null, theme: Theme) {
    const x = xml;
    this.theme = theme;
    for (const s of els(x?.root, "w:style")) this.add(s);
    const d = child(x?.root, "w:docDefaults");
    this.baseRun = this.readRun(child(child(d, "w:rPrDefault"), "w:rPr"));
    this.basePara = this.readPara(child(child(d, "w:pPrDefault"), "w:pPr"));
  }

  /** 加一個樣式；存檔時用到的才寫進去（with） */
  add(s: El) {
    const id = attr(s, "w:styleId") ?? "";
    const st: Style = { id, name: attr(child(s, "w:name"), "w:val") ?? id, type: attr(s, "w:type") ?? "", based: attr(child(s, "w:basedOn"), "w:val"), next: attr(child(s, "w:next"), "w:val"), ppr: child(s, "w:pPr"), rpr: child(s, "w:rPr"), el: s };
    this.list.set(id, st);
    if (st.type === "paragraph" && ["1", "true"].includes(attr(s, "w:default") ?? "")) this.defaultPara = id;
  }
  /** 加上這些樣式的 styles.xml；本來就都有是 null */
  with(more: El[]): Xml | null {
    const had = new Set(els(this.xml?.root, "w:style").map((s) => attr(s, "w:styleId")));
    const fresh = more.filter((s) => !had.has(attr(s, "w:styleId")));
    if (!fresh.length) return null;
    const x = this.xml ?? { head: "", root: el("w:styles", { "xmlns:w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main" }) };
    return { ...x, root: withKids(x.root, [...x.root.kids, ...fresh]) };
  }

  bit(raw: string | null | undefined): El | undefined {
    if (!raw) return undefined;
    let e = this.bits.get(raw);
    if (!e) this.bits.set(raw, (e = parseBit(raw)));
    return e;
  }

  readRun(e: El | undefined): RunProps {
    if (!e) return {};
    const f = child(e, "w:rFonts");
    const theme = (k: string) => {
      const v = attr(f, k);
      if (!v) return undefined;
      const set = this.theme.fonts[v.startsWith("major") ? "major" : "minor"];
      return (v.includes("EastAsia") ? set.ea : set.latin) || undefined;
    };
    const c = attr(child(e, "w:color"), "w:val");
    const u = attr(child(e, "w:u"), "w:val");
    const sz = attr(child(e, "w:sz"), "w:val");
    const va = attr(child(e, "w:vertAlign"), "w:val");
    return clean<RunProps>({
      b: on(child(e, "w:b")),
      i: on(child(e, "w:i")),
      u: u === undefined ? undefined : u !== "none",
      strike: on(child(e, "w:strike")) ?? on(child(e, "w:dstrike")),
      color: c === "auto" ? "" : hexOf(c),
      size: sz ? Number(sz) / 2 || undefined : undefined,
      latin: theme("w:asciiTheme") ?? attr(f, "w:ascii"),
      ea: theme("w:eastAsiaTheme") ?? attr(f, "w:eastAsia"),
      hl: HL[attr(child(e, "w:highlight"), "w:val") ?? ""] ?? shadeOf(e),
      va: va === undefined ? undefined : va === "superscript" ? "super" : va === "subscript" ? "sub" : "",
      caps: on(child(e, "w:caps")),
      smallCaps: on(child(e, "w:smallCaps")),
      hidden: on(child(e, "w:vanish")),
      style: attr(child(e, "w:rStyle"), "w:val"),
    });
  }

  readPara(e: El | undefined): ParaProps {
    if (!e) return {};
    const sp = child(e, "w:spacing");
    const ind = child(e, "w:ind");
    const num = child(e, "w:numPr");
    const rule = attr(sp, "w:lineRule") ?? "auto";
    const line = attr(sp, "w:line");
    const hang = pt(attr(ind, "w:hanging"));
    const chars = (k: string) => (attr(ind, k) !== undefined && Number(attr(ind, k)) !== 0 ? (Number(attr(ind, k)) / 100) * 12 : undefined);
    const out = attr(child(e, "w:outlineLvl"), "w:val");
    const bdr = child(e, "w:pBdr");
    const lvl = attr(child(num, "w:ilvl"), "w:val");
    return clean<ParaProps>({
      align: attr(child(e, "w:jc"), "w:val"),
      before: attr(sp, "w:beforeAutospacing") === "1" ? 14 : pt(attr(sp, "w:before")),
      after: attr(sp, "w:afterAutospacing") === "1" ? 14 : pt(attr(sp, "w:after")),
      line: line === undefined ? undefined : rule === "auto" ? Number(line) / 240 : pt(line),
      lineRule: line === undefined ? undefined : rule,
      left: pt(attr(ind, "w:left") ?? attr(ind, "w:start")) ?? chars("w:leftChars"),
      right: pt(attr(ind, "w:right") ?? attr(ind, "w:end")),
      first: hang !== undefined ? -hang : (pt(attr(ind, "w:firstLine")) ?? chars("w:firstLineChars")),
      style: attr(child(e, "w:pStyle"), "w:val"),
      num: attr(child(num, "w:numId"), "w:val"),
      lvl: lvl === undefined ? undefined : Number(lvl),
      breakBefore: on(child(e, "w:pageBreakBefore")),
      keepNext: on(child(e, "w:keepNext")),
      shade: shadeOf(e),
      outline: out === undefined ? undefined : Number(out),
      contextual: on(child(e, "w:contextualSpacing")),
      borders: bdr && clean({ top: border(child(bdr, "w:top")), bottom: border(child(bdr, "w:bottom")), left: border(child(bdr, "w:left")), right: border(child(bdr, "w:right")) }),
    });
  }

  /** 一個樣式加上它繼承的全部 */
  private styleProps(id: string | undefined, seen = 0): { p: ParaProps; r: RunProps } {
    const s = id ? this.list.get(id) : undefined;
    if (!s || seen > 20) return { p: {}, r: {} };
    const up = this.styleProps(s.based, seen + 1);
    return { p: { ...up.p, ...this.readPara(s.ppr) }, r: { ...up.r, ...this.readRun(s.rpr) } };
  }

  /** 段落最後的樣子：文件預設 → 樣式 → 直接設定；r 是段落裡文字的預設 */
  paraOf(raw: string | null): { p: ParaProps; r: RunProps } {
    const key = raw ?? "";
    let got = this.para.get(key);
    if (!got) {
      const own = this.readPara(this.bit(raw));
      const st = this.styleProps(own.style ?? this.defaultPara);
      this.para.set(key, (got = { p: { ...this.basePara, ...st.p, ...own }, r: { ...this.baseRun, ...st.r } }));
    }
    return got;
  }

  /** 一段文字自己的格式（含字元樣式），不含段落給的 */
  runOf(raw: string | null): RunProps {
    const key = raw ?? "";
    let got = this.run.get(key);
    if (!got) {
      const own = this.readRun(this.bit(raw));
      this.run.set(key, (got = { ...(own.style ? this.styleProps(own.style).r : {}), ...own }));
    }
    return got;
  }

  /** 標題的層級：1～6；不是標題是 0 */
  heading(raw: string | null): number {
    const { p } = this.paraOf(raw);
    const name = this.list.get(p.style ?? "")?.name ?? "";
    const m = /^(?:heading|標題)\s*(\d)/i.exec(name);
    if (m) return Number(m[1]);
    return p.outline !== undefined && p.outline < 6 ? p.outline + 1 : 0;
  }

  /** 選單裡列出來的段落樣式 */
  choices(): { id: string; name: string }[] {
    const rank = (n: string) => (/^normal$|^內文$/i.test(n) ? 0 : /^title$/i.test(n) ? 1 : /^subtitle$/i.test(n) ? 2 : /^heading \d/i.test(n) ? 3 + Number(n.slice(8)) : 20);
    return [...this.list.values()]
      .filter((s) => s.type === "paragraph" && !child(s.el, "w:semiHidden") && !/^(toc|header|footer|footnote|endnote|annotation|balloon|heading [7-9])/i.test(s.name))
      .sort((a, b) => rank(a.name) - rank(b.name))
      .map((s) => ({ id: s.id, name: styleLabel(s.name) }));
  }
  /** 標題 n 的樣式 id */
  headingId = (n: number) => [...this.list.values()].find((s) => s.type === "paragraph" && s.name.toLowerCase() === `heading ${n}`)?.id;
}

const LABEL: Record<string, string> = { normal: "內文", title: "標題", subtitle: "副標題", quote: "引文", "intense quote": "鮮明引文", "list paragraph": "清單段落", "no spacing": "無間距", caption: "標號", "body text": "本文", bibliography: "書目" };
export const styleLabel = (n: string) => LABEL[n.toLowerCase()] ?? n.replace(/^heading (\d)$/i, "標題 $1");

/** 沒有設行距時，一行的高度是字級的幾倍（Word 用字型自己的行高，這裡取中文字型常見的值） */
const NATURAL = 1.3;

export function runCss(r: RunProps): string {
  const out: string[] = [];
  if (r.b !== undefined) out.push(`font-weight:${r.b ? 700 : 400}`);
  if (r.i !== undefined) out.push(`font-style:${r.i ? "italic" : "normal"}`);
  const deco = [r.u && "underline", r.strike && "line-through"].filter(Boolean);
  if (deco.length) out.push(`text-decoration:${deco.join(" ")}`);
  else if (r.u === false) out.push("text-decoration:none");
  if (r.color !== undefined) out.push(`color:${r.color || "#000"}`);
  if (r.size) out.push(`font-size:${r.size}pt`);
  if (r.latin || r.ea) out.push(`font-family:${fontStack(r.latin, r.ea)}`);
  if (r.hl) out.push(`background:${r.hl}`);
  if (r.va) out.push(`vertical-align:${r.va};font-size:${r.size ? `${r.size * 0.65}pt` : "0.65em"};line-height:0`);
  if (r.caps) out.push("text-transform:uppercase");
  if (r.smallCaps) out.push("font-variant:small-caps");
  if (r.hidden) out.push("display:none");
  return out.join(";");
}

const ALIGN: Record<string, string> = { center: "center", right: "right", end: "right", both: "justify", distribute: "justify", left: "left", start: "left" };

/** 一行的高度。grid：版面的格線（點），中文的 Word 檔常有 */
export function lineCss(p: ParaProps, size: number, grid = 0): string {
  if (p.lineRule === "exact") return `${p.line}pt`;
  const own = size * NATURAL;
  if (p.lineRule === "atLeast") return `${Math.max(p.line ?? 0, own)}pt`;
  const one = grid ? Math.ceil((own - 0.01) / grid) * grid : own;
  return String(Math.round(((one * (p.line ?? 1)) / size) * 1000) / 1000);
}

export function paraCss(p: ParaProps, r: RunProps, grid = 0): string {
  const out = [`margin:${p.before ?? 0}pt calc(${p.right ?? 0}pt + var(--out, 0px)) ${p.after ?? 0}pt ${p.left ?? 0}pt`, `line-height:${lineCss(p, r.size ?? 10, grid)}`, runCss({ ...r, size: r.size ?? 10, hidden: undefined })];
  if (p.first) out.push(`text-indent:${p.first}pt`);
  if (p.align && ALIGN[p.align]) out.push(`text-align:${ALIGN[p.align]}`);
  if (p.align === "distribute") out.push("text-align-last:justify");
  if (p.shade) out.push(`background:${p.shade}`);
  if (p.shade?.toUpperCase() === CODE_BG) out.push(`box-shadow:0 0 0 4pt ${p.shade}`);
  else for (const [k, v] of Object.entries(p.borders ?? {})) out.push(`border-${k}:${v};padding-${k}:1pt`);
  if (p.breakBefore) out.push("break-before:column;-webkit-column-break-before:always");
  if (p.keepNext) out.push("break-after:avoid");
  return out.filter(Boolean).join(";");
}

// ---------- 改格式：直接改 XML ----------

const raw = (e: El) => (e.kids.length || Object.keys(e.attrs).length ? xmlText(e) : null);

/** null 是拿掉自己的設定 */
export type RunChange = Partial<{ b: boolean; i: boolean; u: boolean; strike: boolean | null; color: string | null; size: number; font: string | null; hl: string | null }>;

/** 改一段文字的格式，回傳新的 w:rPr */
export function changeRun(s: Styles, rpr: string | null, c: RunChange): string | null {
  let e = s.bit(rpr) ?? el("w:rPr");
  const flag = (name: string, v: boolean) => {
    e = setChild(e, name, el(name, v ? {} : { "w:val": "0" }), RPR_ORDER);
  };
  if (c.b !== undefined) flag("w:b", c.b), flag("w:bCs", c.b);
  if (c.i !== undefined) flag("w:i", c.i), flag("w:iCs", c.i);
  if (c.strike === null) e = setChild(e, "w:strike", null);
  else if (c.strike !== undefined) flag("w:strike", c.strike);
  if (c.u !== undefined) e = setChild(e, "w:u", el("w:u", { "w:val": c.u ? "single" : "none" }), RPR_ORDER);
  if (c.color !== undefined) e = setChild(e, "w:color", c.color ? el("w:color", { "w:val": c.color.replace("#", "").toUpperCase() }) : null, RPR_ORDER);
  if (c.size !== undefined) for (const n of ["w:sz", "w:szCs"]) e = setChild(e, n, el(n, { "w:val": Math.round(c.size * 2) }), RPR_ORDER);
  if (c.font === null) e = setChild(e, "w:rFonts", null);
  else if (c.font !== undefined) {
    const f = child(e, "w:rFonts") ?? el("w:rFonts");
    e = setChild(e, "w:rFonts", withAttrs(f, { "w:ascii": c.font, "w:hAnsi": c.font, "w:eastAsia": c.font, "w:asciiTheme": null, "w:hAnsiTheme": null, "w:eastAsiaTheme": null }), RPR_ORDER);
  }
  if (c.hl !== undefined) {
    e = setChild(e, "w:highlight", null);
    e = setChild(e, "w:shd", c.hl ? el("w:shd", { "w:val": "clear", "w:color": "auto", "w:fill": c.hl.replace("#", "").toUpperCase() }) : null, RPR_ORDER);
  }
  return raw(e);
}

export type ParaChange = Partial<{ align: string; line: number; style: string; num: { id: string; lvl: number } | null; breakBefore: boolean; ind: { left: number; hanging?: number }; code: true; rule: true; reset: { code: boolean; rule: boolean } }>;

/** 程式碼的底色 */
export const CODE_BG = "#F2F2F0";
const edge = (side: string, size: number, space: number, color: string) => el(`w:${side}`, { "w:val": "single", "w:sz": size, "w:space": space, "w:color": color });

/** 改段落的格式，回傳新的 w:pPr */
export function changePara(s: Styles, ppr: string | null, c: ParaChange): string | null {
  let e = s.bit(ppr) ?? el("w:pPr");
  // 換成別的種類：先拿掉清單、縮排，和自己加的底色、線
  if (c.reset) {
    for (const k of ["w:numPr", "w:ind"]) e = setChild(e, k, null);
    if (c.reset.code) e = setChild(e, "w:shd", null);
    if (c.reset.code || c.reset.rule) e = setChild(e, "w:pBdr", null);
  }
  if (c.style !== undefined) e = setChild(e, "w:pStyle", c.style && c.style !== s.defaultPara ? el("w:pStyle", { "w:val": c.style }) : null, PPR_ORDER);
  if (c.align !== undefined) e = setChild(e, "w:jc", el("w:jc", { "w:val": c.align }), PPR_ORDER);
  if (c.line !== undefined) e = setChild(e, "w:spacing", withAttrs(child(e, "w:spacing") ?? el("w:spacing"), { "w:line": Math.round(c.line * 240), "w:lineRule": "auto" }), PPR_ORDER);
  if (c.breakBefore !== undefined) e = setChild(e, "w:pageBreakBefore", c.breakBefore ? el("w:pageBreakBefore") : null, PPR_ORDER);
  if (c.num !== undefined) {
    // 樣式裡有編號時，要寫 0 才拿得掉
    const inherited = !!s.paraOf(raw(setChild(e, "w:numPr", null))).p.num;
    const num = c.num ?? (inherited ? { id: "0", lvl: 0 } : null);
    e = setChild(e, "w:numPr", num && el("w:numPr", {}, [el("w:ilvl", { "w:val": num.lvl }), el("w:numId", { "w:val": num.id })]), PPR_ORDER);
    // 縮排交給清單的層級
    e = setChild(e, "w:ind", null);
  }
  if (c.ind) e = setChild(e, "w:ind", el("w:ind", { "w:left": c.ind.left, "w:hanging": c.ind.hanging }), PPR_ORDER);
  // 四邊加同色的線，底色才會比字多出一點
  if (c.code) {
    const bg = CODE_BG.slice(1);
    e = setChild(e, "w:pBdr", el("w:pBdr", {}, ["top", "left", "bottom", "right"].map((k) => edge(k, 4, 4, bg))), PPR_ORDER);
    e = setChild(e, "w:shd", el("w:shd", { "w:val": "clear", "w:color": "auto", "w:fill": bg }), PPR_ORDER);
  }
  if (c.rule) e = setChild(e, "w:pBdr", el("w:pBdr", {}, [edge("bottom", 6, 1, "BFBFBF")]), PPR_ORDER);
  return raw(e);
}

/** 拿掉分節（段落分成兩段時，只有後面那段留著） */
export const withoutSect = (s: Styles, ppr: string | null) => {
  const e = s.bit(ppr);
  return e && child(e, "w:sectPr") ? raw(setChild(e, "w:sectPr", null)) : ppr;
};

// ---------- 清單的編號 ----------

export class Numbering {
  private xml: Xml | null;
  private nums = new Map<string, Level[]>();
  private abs = new Map<string, string>();
  dirty = false;

  constructor(x: Xml | null, private styles: Styles) {
    this.xml = x;
    this.read();
  }

  private read() {
    const abstract = new Map(els(this.xml?.root, "w:abstractNum").map((a) => [attr(a, "w:abstractNumId") ?? "", a]));
    const level = (l: El): Level => {
      const p = this.styles.readPara(child(l, "w:pPr"));
      return { fmt: attr(child(l, "w:numFmt"), "w:val") ?? "decimal", text: attr(child(l, "w:lvlText"), "w:val") ?? "", start: Number(attr(child(l, "w:start"), "w:val") ?? 1), left: p.left, first: p.first, rpr: child(l, "w:rPr") };
    };
    this.nums.clear();
    for (const n of els(this.xml?.root, "w:num")) {
      const id = attr(n, "w:numId") ?? "";
      const aid = attr(child(n, "w:abstractNumId"), "w:val") ?? "";
      const levels: Level[] = [];
      for (const l of els(abstract.get(aid), "w:lvl")) levels[Number(attr(l, "w:ilvl") ?? 0)] = level(l);
      for (const o of els(n, "w:lvlOverride")) {
        const i = Number(attr(o, "w:ilvl") ?? 0);
        const own = child(o, "w:lvl");
        if (own) levels[i] = level(own);
        const st = attr(child(o, "w:startOverride"), "w:val");
        if (st !== undefined && levels[i]) levels[i] = { ...levels[i], start: Number(st) };
      }
      this.nums.set(id, levels);
      this.abs.set(id, aid);
    }
  }

  level = (num: string | undefined, lvl = 0): Level | undefined => (num && num !== "0" ? this.nums.get(num)?.[lvl] : undefined);
  /** 用同一份編號的共用計數；有自己起始值的分開數 */
  counterOf = (num: string) => num;
  isBullet = (num: string | undefined, lvl = 0) => this.level(num, lvl)?.fmt === "bullet";

  /** 一份新的清單（項目符號、編號），存檔時寫進 numbering.xml */
  create(bullet: boolean, start = 1): string {
    const ids = (name: string, key: string) => els(this.xml?.root, name).map((e) => Number(attr(e, key)) || 0);
    const aid = Math.max(0, ...ids("w:abstractNum", "w:abstractNumId")) + 1;
    const nid = Math.max(0, ...ids("w:num", "w:numId")) + 1;
    const dots = ["•", "◦", "▪"];
    const fmts = ["decimal", "lowerLetter", "lowerRoman"];
    const abstract = el("w:abstractNum", { "w:abstractNumId": aid }, [
      el("w:multiLevelType", { "w:val": "hybridMultilevel" }),
      ...Array.from({ length: 9 }, (_, i) =>
        el("w:lvl", { "w:ilvl": i }, [
          el("w:start", { "w:val": i ? 1 : start }),
          el("w:numFmt", { "w:val": bullet ? "bullet" : fmts[i % 3] }),
          el("w:lvlText", { "w:val": bullet ? dots[i % 3] : `%${i + 1}.` }),
          el("w:lvlJc", { "w:val": "left" }),
          el("w:pPr", {}, [el("w:ind", { "w:left": 480 * (i + 1), "w:hanging": 480 })]),
        ]),
      ),
    ]);
    const num = el("w:num", { "w:numId": nid }, [el("w:abstractNumId", { "w:val": aid })]);
    const x = this.xml ?? { head: "", root: el("w:numbering", { "xmlns:w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main" }) };
    // abstractNum 一定要排在 num 前面
    const kids = x.root.kids;
    const firstNum = kids.findIndex((k) => typeof k !== "string" && k.name === "w:num");
    const at = firstNum < 0 ? kids.length : firstNum;
    const all = [...kids.slice(0, at), abstract, ...kids.slice(at)];
    const tail = all.findIndex((k) => typeof k !== "string" && k.name === "w:numIdMacAtCleanup");
    this.xml = { head: x.head, root: withKids(x.root, tail < 0 ? [...all, num] : [...all.slice(0, tail), num, ...all.slice(tail)]) };
    this.dirty = true;
    this.read();
    return String(nid);
  }

  get file() {
    return this.xml;
  }
}

const ZH = "〇一二三四五六七八九";
function chinese(n: number): string {
  if (n < 10) return ZH[n];
  if (n < 100) return `${n >= 20 ? ZH[Math.floor(n / 10)] : ""}十${n % 10 ? ZH[n % 10] : ""}`;
  return String(n).replace(/\d/g, (d) => ZH[Number(d)]);
}
function roman(n: number): string {
  const t: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
  let out = "";
  for (const [v, s] of t) while (n >= v) (out += s), (n -= v);
  return out;
}
const letter = (n: number) => String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1);

export function formatNumber(n: number, fmt: string): string {
  if (n < 1) return String(n);
  switch (fmt) {
    case "lowerLetter":
      return letter(n);
    case "upperLetter":
      return letter(n).toUpperCase();
    case "lowerRoman":
      return roman(n);
    case "upperRoman":
      return roman(n).toUpperCase();
    case "decimalZero":
      return String(n).padStart(2, "0");
    case "ideographTraditional":
      return "甲乙丙丁戊己庚辛壬癸"[n - 1] ?? String(n);
    case "decimalEnclosedCircle":
      return n <= 20 ? String.fromCharCode(0x245f + n) : String(n);
    case "none":
      return "";
    default:
      return /chinese|taiwanese|ideograph|japanese/i.test(fmt) ? chinese(n) : String(n);
  }
}
