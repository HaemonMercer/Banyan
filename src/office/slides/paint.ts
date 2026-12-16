// 外觀樣式（設計圖 96d）：填滿、外框、陰影、圓角、箭頭、表格、背景。讀現在的樣子，改成選的樣子；沒改到的照原樣。
import { attr, child, el, els, path as down, setChild, withAttrs, withKids, walk, type El } from "../xml";
import { addRelTo, isShape, type Layout, type Slide } from "./file";
import { background, colorOf, fillOf, isOpen, lineOf, shapeFill, type Ctx } from "./style";
import { tableOf } from "./table";
import type { Line as Pick } from "./TableMarks";
import type { TableChange, TableNow } from "../tables";
import { changeStyle, changeTableStyle, markOf, TABLE_COLORS, tableNow as styleOfTable } from "./tableStyle";

/** key：主題色的名字、"#rrggbb"、"none"；清單以外的（例如調過深淺）是空的 */
export interface Swatch {
  key: string;
  css: string;
}
export interface LineNow {
  color: Swatch | null;
  /** pt；null 是好幾個不一樣 */
  width: number | null;
  dash: Dash | "" | null;
}
export type Dash = "solid" | "dash" | "sysDot";
/** 沒有這個欄位：選的東西不能改這一項。null：好幾個不一樣 */
export interface StyleNow {
  fill?: Swatch | null;
  line?: LineNow;
  shadow?: number | null;
  radius?: number | null;
  arrows?: 0 | 1 | 2 | null;
  head?: boolean | null;
  /** 只選了一個表格 */
  table?: TableNow & { colors: Swatch[] };
  /** 全部都是線條、表格 */
  only?: "line" | "table";
}
export interface StyleChange {
  fill?: string;
  /** null：沒有外框 */
  line?: { color?: string; width?: number; dash?: Dash } | null;
  shadow?: number;
  radius?: number;
  arrows?: 0 | 1 | 2;
  head?: boolean;
  table?: TableChange;
}

export const PALETTE = ["bg1", "tx1", "accent1", "accent2", "accent3", "accent5"];
const PT = 12700;
const ALIAS: Record<string, string> = { lt1: "bg1", dk1: "tx1", lt2: "bg2", dk2: "tx2" };
export const colorEl = (key: string) => (key.startsWith("#") ? el("a:srgbClr", { val: key.slice(1).toUpperCase() }) : el("a:schemeClr", { val: key }));
const solid = (key: string) => (key === "none" ? el("a:noFill") : el("a:solidFill", {}, [colorEl(key)]));
export const paletteOf = (c: Ctx): Swatch[] => PALETTE.map((key) => ({ key, css: colorOf(solid(key), c) ?? "#000" }));

function keyOf(fill: El | undefined): string {
  const k = els(fill)[0];
  if (fill?.name !== "a:solidFill" || !k || els(k).length) return "";
  const v = attr(k, "val") ?? "";
  return k.name === "a:schemeClr" ? (ALIAS[v] ?? v) : k.name === "a:srgbClr" ? `#${v.toLowerCase()}` : "";
}
const FILLS = ["a:noFill", "a:solidFill", "a:gradFill", "a:blipFill", "a:pattFill", "a:grpFill"];
export const fillEl = (e: El | undefined) => els(e).find((k) => FILLS.includes(k.name));
export const swatch = (e: El | undefined, css: string): Swatch => (css === "none" ? { key: "none", css } : { key: keyOf(fillEl(e)), css });
export const setFill = (e: El, key: string, order: string[]) => {
  const f = solid(key);
  return setChild(FILLS.reduce((x, n) => setChild(x, n, null), e), f.name, f, order);
};

const SP = ["a:xfrm", "a:custGeom", "a:prstGeom", ...FILLS, "a:ln", "a:effectLst", "a:effectDag", "a:scene3d", "a:sp3d", "a:extLst"];
export const LN = [...FILLS, "a:prstDash", "a:custDash", "a:round", "a:bevel", "a:miter", "a:headEnd", "a:tailEnd", "a:extLst"];
const FX = ["a:blur", "a:fillOverlay", "a:glow", "a:innerShdw", "a:outerShdw", "a:prstShdw", "a:reflection", "a:softEdge"];
export const TC = ["a:lnL", "a:lnR", "a:lnT", "a:lnB", "a:lnTlToBr", "a:lnBlToTr", "a:cell3D", ...FILLS, "a:headers", "a:extLst"];

// ---------- 線 ----------

export function lineNow(ln: El | undefined, c: Ctx, ref?: El): LineNow {
  const l = lineOf(ln, c, ref);
  const d = attr(child(ln, "a:prstDash"), "val") ?? (child(ln, "a:custDash") ? "" : "solid");
  return {
    color: l ? swatch(ln, l.color) : { key: "none", css: "none" },
    width: Math.round((Number(attr(ln, "w") ?? 9525) / PT) * 100) / 100,
    dash: d === "sysDash" ? "dash" : d === "dot" ? "sysDot" : ["solid", "dash", "sysDot"].includes(d) ? (d as Dash) : "",
  };
}
/** seen：現在看得到線（顏色可能來自圖形的樣式）；看不到時改粗細、線型就補上顏色 */
export function changeLine(ln: El, ch: NonNullable<StyleChange["line"]>, seen: boolean): El {
  let next = ln;
  if (ch.width !== undefined) next = withAttrs(next, { w: Math.round(ch.width * PT) });
  else if (!attr(next, "w") && !seen) next = withAttrs(next, { w: PT });
  if (ch.dash) next = setChild(setChild(next, "a:custDash", null), "a:prstDash", el("a:prstDash", { val: ch.dash }), LN);
  const color = ch.color ?? (seen ? undefined : "tx1");
  return color ? setFill(next, color, LN) : next;
}

// ---------- 陰影、圓角、箭頭 ----------

/** 淡、中、強 */
const SHADOWS = [null, { blur: 8, dist: 2, alpha: 28 }, { blur: 14, dist: 5, alpha: 38 }, { blur: 26, dist: 10, alpha: 50 }];
const shadowNow = (pr: El | undefined): number | null => {
  const s = down(pr, "a:effectLst", "a:outerShdw");
  if (!s) return 0;
  const i = SHADOWS.findIndex((x) => x && Math.abs(x.blur * 9525 - Number(attr(s, "blurRad") ?? 0)) < 10);
  return i < 0 ? null : i;
};
function setShadow(pr: El, n: number): El {
  const s = SHADOWS[n];
  const was = child(pr, "a:effectLst") ?? el("a:effectLst");
  const shdw = s && el("a:outerShdw", { blurRad: s.blur * 9525, dist: s.dist * 9525, dir: 5400000, algn: "t", rotWithShape: 0 }, [el("a:srgbClr", { val: "000000" }, [el("a:alpha", { val: s.alpha * 1000 })])]);
  // 空的 effectLst 留著：才蓋得過圖形樣式帶來的陰影
  return setChild(pr, "a:effectLst", setChild(was, "a:outerShdw", shdw, FX), SP);
}
/** 圓角是短邊的百分之幾；不是方形的沒有 */
function radiusNow(pr: El | undefined): number | undefined {
  const g = child(pr, "a:prstGeom");
  if (attr(g, "prst") === "rect") return 0;
  if (attr(g, "prst") !== "roundRect") return undefined;
  const v = /^val (-?\d+)$/.exec(attr(els(child(g, "a:avLst"), "a:gd").find((x) => attr(x, "name") === "adj"), "fmla") ?? "")?.[1];
  return Math.round(Math.min(50000, Number(v ?? 16667)) / 1000);
}
const setRadius = (pr: El, n: number) =>
  setChild(pr, "a:prstGeom", n ? el("a:prstGeom", { prst: "roundRect" }, [el("a:avLst", {}, [el("a:gd", { name: "adj", fmla: `val ${Math.round(n * 1000)}` })])]) : el("a:prstGeom", { prst: "rect" }, [el("a:avLst")]), SP);
const hasEnd = (ln: El | undefined, k: string) => !["none", undefined].includes(attr(child(ln, k), "type"));

// ---------- 表格 ----------

const on = (e: El | undefined, k: string) => ["1", "true"].includes(attr(e, k) ?? "");
/** 「沒有樣式」的兩種：標題列的樣子寫在格子裡 */
export const PLAIN = ["{2D5ABB26-0587-4C30-8999-92F81FD0307C}", "{5940675A-B579-460E-94D1-54222C63F5DA}"];
const styleId = (t: El) => String(child(child(t, "a:tblPr"), "a:tableStyleId")?.kids[0] ?? PLAIN[0]);
export const isPlain = (e: El) => PLAIN.includes(styleId(tableOf(e)!));
/** 選了欄、列就是那幾格；沒有的話是全部，底色不含標題列 */
const chosen = (t: El, line: Pick | null, skipHead: boolean) => (y: number, x: number) => (line ? (line.axis === "col" ? x : y) === line.at : !(skipHead && y === 0 && on(child(t, "a:tblPr"), "firstRow") && els(t, "a:tr").length > 1));
const EDGES = [["a:lnL", 0, -1], ["a:lnR", 0, 1], ["a:lnT", -1, 0], ["a:lnB", 1, 0]] as const;

export function mapCells(e: El, f: (tc: El, y: number, x: number) => El, pr?: (p: El) => El): El {
  const graphic = child(e, "a:graphic")!;
  const data = child(graphic, "a:graphicData")!;
  const t = child(data, "a:tbl")!;
  let y = -1;
  const next = withKids(t, t.kids.map((k) => {
    if (typeof k === "string") return k;
    if (k.name === "a:tblPr") return pr ? pr(k) : k;
    if (k.name !== "a:tr") return k;
    y++;
    let x = -1;
    return withKids(k, k.kids.map((c) => (typeof c !== "string" && c.name === "a:tc" ? f(c, y, ++x) : c)));
  }));
  return setChild(e, "a:graphic", setChild(graphic, "a:graphicData", setChild(data, "a:tbl", next)));
}
export const tcPr = (tc: El, f: (p: El) => El) => setChild(tc, "a:tcPr", f(child(tc, "a:tcPr") ?? el("a:tcPr")), ["a:txBody", "a:tcPr", "a:extLst"]);
export const RPR = ["a:ln", ...FILLS, "a:effectLst", "a:effectDag", "a:highlight", "a:latin", "a:ea", "a:cs", "a:sym", "a:hlinkClick"];
/** 一格裡所有字的顏色與粗細 */
function inked(tc: El, color: string, b: boolean): El {
  const rpr = (r: El) => setFill(withAttrs(r, { b: b ? 1 : null }), color, RPR);
  const tx = child(tc, "a:txBody");
  if (!tx) return tc;
  return setChild(tc, "a:txBody", withKids(tx, tx.kids.map((p) => {
    if (typeof p === "string" || p.name !== "a:p") return p;
    const kids = p.kids.map((k) => (typeof k === "string" ? k : k.name === "a:endParaRPr" ? rpr(k) : ["a:r", "a:fld", "a:br"].includes(k.name) ? (child(k, "a:rPr") ? setChild(k, "a:rPr", rpr(child(k, "a:rPr")!)) : withKids(k, [rpr(el("a:rPr")), ...k.kids])) : k));
    return withKids(p, child(p, "a:endParaRPr") ? kids : [...kids, rpr(el("a:endParaRPr"))]);
  })));
}
function tableNow(e: El, c: Ctx, line: Pick | null): StyleNow {
  const t = tableOf(e)!;
  const list: StyleNow[] = [];
  const has = chosen(t, line, true);
  els(t, "a:tr").forEach((r, y) => els(r, "a:tc").forEach((tc, x) => {
    if (!has(y, x)) return;
    const p = child(tc, "a:tcPr");
    list.push({ fill: swatch(p, fillOf(p, c)?.css ?? "none"), line: lineNow(child(p, "a:lnB") ?? el("a:ln", {}, [el("a:noFill")]), c) });
  }));
  return { ...merged(list), head: on(child(t, "a:tblPr"), "firstRow") };
}
function changeTable(e: El, ch: StyleChange, line: Pick | null): El {
  const t = tableOf(e)!;
  if (ch.table) return changeTable(changeTableStyle(e, ch.table, line), { ...(ch.table.flags?.head !== undefined && !markOf(e) && !ch.table.style && { head: ch.table.flags.head }) }, line);
  let next = e;
  if (ch.head !== undefined && markOf(e)) next = changeStyle(e, { flags: { head: ch.head } })!;
  else if (ch.head !== undefined) {
    const plain = PLAIN.includes(styleId(t));
    next = mapCells(next, (tc, y) => (y || !plain ? tc : inked(tcPr(tc, (p) => setFill(p, ch.head ? "accent1" : "none", TC)), ch.head ? "bg1" : "tx1", !!ch.head)), (p) => withAttrs(p, { firstRow: ch.head ? 1 : null }));
  }
  if (ch.fill !== undefined) {
    const has = chosen(t, line, true);
    next = mapCells(next, (tc, y, x) => (has(y, x) ? tcPr(tc, (p) => setFill(p, ch.fill!, TC)) : tc));
  }
  if (ch.line !== undefined) {
    const has = chosen(t, line, false);
    // 兩格共用一條邊：兩邊都改，才不會互相蓋掉
    next = mapCells(next, (tc, y, x) =>
      EDGES.reduce((c, [k, dy, dx]) => {
        if (!has(y, x) && !has(y + dy, x + dx)) return c;
        return tcPr(c, (p) => {
          const ln = child(p, k) ?? el(k);
          const seen = !!fillEl(ln) && !child(ln, "a:noFill");
          return setChild(p, k, ch.line ? changeLine(ln, ch.line, seen) : setFill(ln, "none", LN), TC);
        });
      }, tc),
    );
  }
  return next;
}

// ---------- 圖形 ----------

function leafNow(e: El, c: Ctx, line: Pick | null): StyleNow[] {
  if (e.name === "p:grpSp") return e.kids.filter(isShape).flatMap((k) => leafNow(k, c, null));
  if (tableOf(e)) return [{ ...tableNow(e, c, line), only: "table" }];
  if (!["p:sp", "p:pic", "p:cxnSp"].includes(e.name)) return [{}];
  const pr = child(e, "p:spPr");
  const ln = child(pr, "a:ln");
  const now: StyleNow = { line: lineNow(ln, c, down(e, "p:style", "a:lnRef")) };
  if (e.name === "p:cxnSp" || isOpen(pr)) return [{ ...now, only: "line", arrows: hasEnd(ln, "a:headEnd") ? (hasEnd(ln, "a:tailEnd") ? 2 : 1) : hasEnd(ln, "a:tailEnd") ? 1 : 0 }];
  if (e.name === "p:sp") now.fill = swatch(pr, shapeFill(e, c).css);
  now.shadow = shadowNow(pr);
  const r = radiusNow(pr);
  if (r !== undefined) now.radius = r;
  return [now];
}
const same = <T,>(list: T[], eq = (a: T, b: T) => a === b): T | null => (list.every((x) => eq(x, list[0])) ? list[0] : null);
const eqSw = (a: Swatch | null, b: Swatch | null) => a?.key === b?.key && a?.css === b?.css;
function merged(list: StyleNow[]): StyleNow {
  if (list.length < 2) return list[0] ?? {};
  const all = (k: keyof StyleNow) => list.every((x) => x[k] !== undefined);
  return {
    ...(all("fill") && { fill: same(list.map((x) => x.fill!), eqSw) }),
    ...(all("line") && { line: { color: same(list.map((x) => x.line!.color), eqSw), width: same(list.map((x) => x.line!.width)), dash: same(list.map((x) => x.line!.dash)) } }),
    ...(all("shadow") && { shadow: same(list.map((x) => x.shadow!)) }),
    ...(all("radius") && { radius: same(list.map((x) => x.radius!)) }),
    ...(all("arrows") && { arrows: same(list.map((x) => x.arrows!)) }),
    ...(all("head") && { head: same(list.map((x) => x.head!)) }),
    ...(all("only") && { only: same(list.map((x) => x.only!)) ?? undefined }),
  };
}
/** 選的東西現在的樣子；群組看裡面的 */
export const styleNow = (list: El[], c: Ctx, line: Pick | null = null): StyleNow => ({ ...merged(list.flatMap((e) => leafNow(e, c, line))), ...(list.length === 1 && tableOf(list[0]) && { table: { ...styleOfTable(list[0], c, line), colors: TABLE_COLORS.map((k) => ({ key: k, css: colorOf(solid(k), c) ?? "#000" })) } }) });

export function restyle(e: El, ch: StyleChange, c: Ctx, line: Pick | null = null): El {
  if (e.name === "p:grpSp") return withKids(e, e.kids.map((k) => (isShape(k) ? restyle(k, ch, c) : k)));
  if (tableOf(e)) return changeTable(e, ch, line);
  let pr = child(e, "p:spPr");
  if (!pr || !["p:sp", "p:pic", "p:cxnSp"].includes(e.name)) return e;
  const open = e.name === "p:cxnSp" || isOpen(pr);
  const was = child(pr, "a:ln");
  const ln = was ?? el("a:ln");
  if (ch.fill !== undefined && e.name === "p:sp" && !open) pr = setFill(pr, ch.fill, SP);
  if (ch.line !== undefined) pr = setChild(pr, "a:ln", ch.line ? changeLine(ln, ch.line, !!lineOf(was, c, down(e, "p:style", "a:lnRef"))) : setFill(ln, "none", LN), SP);
  if (ch.shadow !== undefined && !open) pr = setShadow(pr, ch.shadow);
  if (ch.radius !== undefined && radiusNow(pr) !== undefined) pr = setRadius(pr, ch.radius);
  if (ch.arrows !== undefined && open) {
    const end = (x: El, k: string, has: boolean) => (hasEnd(x, k) === has ? x : setChild(x, k, has ? el(k, { type: "triangle" }) : null, LN));
    pr = setChild(pr, "a:ln", end(end(child(pr, "a:ln") ?? el("a:ln"), "a:headEnd", ch.arrows === 2), "a:tailEnd", ch.arrows > 0), SP);
  }
  return setChild(e, "p:spPr", pr);
}

// ---------- 背景 ----------

const lum = (key: string, mod: number, off: number) => el("a:schemeClr", { val: key }, [el("a:lumMod", { val: mod * 1000 }), el("a:lumOff", { val: off * 1000 })]);
const grad = (a: El, b: El) => el("a:gradFill", { rotWithShape: 1 }, [el("a:gsLst", {}, [el("a:gs", { pos: 0 }, [a]), el("a:gs", { pos: 100000 }, [b])]), el("a:lin", { ang: 2700000, scaled: 0 })]);
const GRADS = [...["accent1", "accent2", "accent3"].map((k) => grad(lum(k, 20, 80), colorEl(k))), grad(colorEl("#3a3f47"), colorEl("#17181b"))];
export const gradients = (c: Ctx) => GRADS.map((g) => fillOf(el("x", {}, [g]), c)!.css);
const shape = (e: El): unknown => [e.name, e.attrs, els(e).map(shape)];

export interface BgNow {
  /** 投影片自己有設定（不是跟著版面配置） */
  own: boolean;
  color: Swatch;
  /** 第幾個漸層；不是的話 -1 */
  grad: number;
  /** 圖片變淡多少，0–100；不是圖片的話是 null */
  fade: number | null;
}
export type BgChange = { color: string } | { grad: number } | { fade: number } | null;

const bgPr = (s: Slide) => down(s.root, "p:cSld", "p:bg", "p:bgPr");
export function bgNow(s: Slide, l: Layout | undefined, c: Ctx): BgNow {
  const pr = bgPr(s);
  const bg = background(s, l, c);
  const g = child(pr, "a:gradFill");
  const mark = g && JSON.stringify(shape(g));
  const blip = down(pr, "a:blipFill", "a:blip");
  return {
    own: !!down(s.root, "p:cSld", "p:bg"),
    color: { key: keyOf(child(pr, "a:solidFill")), css: bg.css },
    grad: mark ? GRADS.findIndex((x) => JSON.stringify(shape(x)) === mark) : -1,
    fade: blip ? Math.round(100 - Number(attr(child(blip, "a:alphaModFix"), "amt") ?? 100000) / 1000) : null,
  };
}
/** 換背景；原本那張圖片沒有別的地方用就拿掉關聯 */
function putBg(s: Slide, fill: El | null): Slide {
  const had = attr(down(bgPr(s), "a:blipFill", "a:blip"), "r:embed");
  const cSld = child(s.root, "p:cSld")!;
  const bg = fill && el("p:bg", {}, [el("p:bgPr", {}, [fill, el("a:effectLst")])]);
  const root = setChild(s.root, "p:cSld", setChild(cSld, "p:bg", bg, ["p:bg", "p:spTree"]));
  let used = false;
  if (had) walk(root, (e) => Object.entries(e.attrs).forEach(([k, v]) => k.startsWith("r:") && v === had && (used = true)));
  return { ...s, root, rels: had && !used ? s.rels.filter((r) => r.id !== had) : s.rels };
}
const faded = (blip: El, fade: number) => setChild(blip, "a:alphaModFix", fade ? el("a:alphaModFix", { amt: Math.round((100 - fade) * 1000) }) : null, ["a:alphaModFix", "a:duotone", "a:lum", "a:extLst"]);
export function setBg(s: Slide, ch: BgChange): Slide {
  if (!ch) return putBg(s, null);
  if ("color" in ch) return putBg(s, solid(ch.color));
  if ("grad" in ch) return putBg(s, GRADS[ch.grad]);
  const fill = child(bgPr(s), "a:blipFill");
  const blip = child(fill, "a:blip");
  return fill && blip ? putBg(s, setChild(fill, "a:blip", faded(blip, ch.fade))) : s;
}
/** 圖片填滿整張，多的裁掉。target 是檔案裡的圖片 */
export function setBgImage(s: Slide, target: string, pic: { w: number; h: number }, w: number, h: number): Slide {
  const k = Math.max(w / pic.w, h / pic.h);
  const cut = (n: number) => Math.round(Math.max(0, (n - 1) / 2 / n) * 100000) || undefined;
  const [x, y] = [cut((pic.w * k) / w), cut((pic.h * k) / h)];
  const r = addRelTo(putBg(s, null), "image", target);
  return putBg(r.slide, el("a:blipFill", { dpi: 0, rotWithShape: 1 }, [el("a:blip", { "r:embed": r.id }), el("a:srcRect", { l: x, r: x, t: y, b: y }), el("a:stretch", {}, [el("a:fillRect")])]));
}
/** 這一張的背景套用到全部 */
export function bgToAll(slides: Slide[], from: Slide): Slide[] {
  const bg = down(from.root, "p:cSld", "p:bg");
  const rid = attr(down(bgPr(from), "a:blipFill", "a:blip"), "r:embed");
  const target = rid && from.rels.find((r) => r.id === rid)?.target;
  return slides.map((s) => {
    if (s.key === from.key) return s;
    let next = putBg(s, null);
    let mine = bg;
    if (bg && target) {
      const r = addRelTo(next, "image", target);
      next = r.slide;
      const swap = (e: El): El => (e.name === "a:blip" ? withAttrs(e, { "r:embed": r.id }) : withKids(e, e.kids.map((k) => (typeof k === "string" ? k : swap(k)))));
      mine = swap(bg);
    }
    return mine ? { ...next, root: setChild(next.root, "p:cSld", setChild(child(next.root, "p:cSld")!, "p:bg", mine, ["p:bg", "p:spTree"])) } : next;
  });
}
