// 投影片裡的文字：樣式從母片、版面配置一層一層繼承；編輯時變成編輯器的文件，改完再寫回 a:p。
// 沒改過的段落用原本的節點。
import { Schema, type Node as PMNode } from "@tiptap/pm/model";
import { fontStack } from "../pkg";
import { attr, child, el, els, parseBit, path as down, setChild, textOf, withAttrs, withKids, xmlText, type El } from "../xml";
import { parents, placeholder, type Layout } from "./file";
import { colorOf, type Ctx } from "./style";
import { formatNumber } from "../word/styles";

export interface RProps {
  size?: number;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  strike?: boolean;
  color?: string;
  latin?: string;
  ea?: string;
  base?: number;
}
export interface PProps {
  algn?: string;
  marL?: number;
  indent?: number;
  /** 倍數，或 "12pt" */
  line?: number | string;
  before?: number | string;
  after?: number | string;
  bu?: { char?: string; auto?: string; start?: number } | null;
  buColor?: string;
}

const flag = (v: string | undefined) => (v === undefined ? undefined : v === "1" || v === "true");

export class TextStyle {
  private lists: El[];
  private levels = new Map<number, { p: PProps; r: RProps }>();
  /** 自動縮小 */
  readonly scale: number;
  private lineCut: number;
  readonly body: El | undefined;

  constructor(
    readonly c: Ctx,
    shape: El | undefined,
    /** a:txBody 或 p:txBody */
    tx: El | undefined,
    l: Layout | undefined,
    defaults?: El,
  ) {
    const ups = shape ? parents(shape, l) : [];
    const ph = attr(shape && placeholder(shape), "type") ?? (shape && placeholder(shape) ? "body" : "");
    const st = child(l?.master.root, "p:txStyles");
    const kind = /title/i.test(ph) && ph !== "subTitle" ? "p:titleStyle" : ph && !["dt", "ftr", "sldNum"].includes(ph) ? "p:bodyStyle" : "p:otherStyle";
    const ref = shape && down(shape, "p:style", "a:fontRef");
    this.fontRef = ref && colorOf(ref, c);
    this.lists = [defaults, child(st, kind), ...ups.map((u) => down(u, "p:txBody", "a:lstStyle")).reverse(), child(tx, "a:lstStyle")].filter((x): x is El => !!x);
    const own = child(tx, "a:bodyPr");
    const all = [own, ...ups.map((u) => down(u, "p:txBody", "a:bodyPr"))];
    // 設定一個一個往上找
    this.body = el("a:bodyPr", Object.assign({}, ...[...all].reverse().map((b) => b?.attrs ?? {})), own?.kids ?? []);
    const fit = child(own, "a:normAutofit");
    this.scale = Number(attr(fit, "fontScale") ?? 100000) / 100000;
    this.lineCut = Number(attr(fit, "lnSpcReduction") ?? 0) / 100000;
  }
  private fontRef?: string;

  run(e: El | undefined): RProps {
    if (!e) return {};
    const f = (n: string) => {
      const t = attr(child(e, n), "typeface");
      if (!t) return undefined;
      const m = /^\+(mj|mn)-(lt|ea)/.exec(t);
      return m ? this.c.theme.fonts[m[1] === "mj" ? "major" : "minor"][m[2] === "lt" ? "latin" : "ea"] || undefined : t;
    };
    const out: RProps = { b: flag(attr(e, "b")), i: flag(attr(e, "i")), color: colorOf(child(e, "a:solidFill"), this.c), latin: f("a:latin"), ea: f("a:ea") };
    if (attr(e, "sz")) out.size = Number(attr(e, "sz")) / 100;
    if (attr(e, "u")) out.u = attr(e, "u") !== "none";
    if (attr(e, "strike")) out.strike = attr(e, "strike") !== "noStrike";
    if (attr(e, "baseline")) out.base = Number(attr(e, "baseline")) / 100000;
    for (const k of Object.keys(out) as (keyof RProps)[]) if (out[k] === undefined) delete out[k];
    return out;
  }

  para(e: El | undefined): PProps {
    if (!e) return {};
    const n = (k: string) => (attr(e, k) === undefined ? undefined : Number(attr(e, k)) / 9525);
    const sp = (k: string) => {
      const s = child(e, k);
      const pct = attr(child(s, "a:spcPct"), "val");
      const pts = attr(child(s, "a:spcPts"), "val");
      return pct !== undefined ? Number(pct.replace("%", "000")) / 100000 : pts !== undefined ? `${Number(pts) / 100}pt` : undefined;
    };
    const auto = child(e, "a:buAutoNum");
    const ch = child(e, "a:buChar");
    const out: PProps = {
      algn: attr(e, "algn"),
      marL: n("marL"),
      indent: n("indent"),
      line: sp("a:lnSpc"),
      before: sp("a:spcBef"),
      after: sp("a:spcAft"),
      bu: child(e, "a:buNone") ? null : auto ? { auto: attr(auto, "type") ?? "arabicPeriod", start: Number(attr(auto, "startAt") ?? 1) } : ch ? { char: attr(ch, "char") } : undefined,
      buColor: colorOf(child(e, "a:buClr"), this.c),
    };
    for (const k of Object.keys(out) as (keyof PProps)[]) if (out[k] === undefined) delete out[k];
    return out;
  }

  level(n: number): { p: PProps; r: RProps } {
    let got = this.levels.get(n);
    if (!got) {
      got = { p: {}, r: { size: 18, color: this.fontRef ?? colorOf(el("x", {}, [el("a:schemeClr", { val: "tx1" })]), this.c), latin: this.c.theme.fonts.minor.latin, ea: this.c.theme.fonts.minor.ea } };
      for (const l of this.lists) {
        const lv = child(l, `a:lvl${n + 1}pPr`);
        Object.assign(got.p, this.para(lv));
        Object.assign(got.r, this.run(child(lv, "a:defRPr")));
      }
      if (this.fontRef) got.r.color = this.fontRef;
      this.levels.set(n, got);
    }
    return got;
  }

  paraOf(ppr: El | undefined): { p: PProps; r: RProps; lvl: number } {
    const lvl = Number(attr(ppr, "lvl") ?? 0);
    const l = this.level(lvl);
    return { p: { ...l.p, ...this.para(ppr) }, r: { ...l.r, ...this.run(child(ppr, "a:defRPr")) }, lvl };
  }

  runCss(r: RProps): string {
    const out: string[] = [];
    if (r.size) out.push(`font-size:${Math.round(r.size * this.scale * 100) / 100}pt`);
    if (r.b !== undefined) out.push(`font-weight:${r.b ? 700 : 400}`);
    if (r.i !== undefined) out.push(`font-style:${r.i ? "italic" : "normal"}`);
    const deco = [r.u && "underline", r.strike && "line-through"].filter(Boolean);
    if (deco.length) out.push(`text-decoration:${deco.join(" ")}`);
    if (r.color) out.push(`color:${r.color}`);
    if (r.latin || r.ea) out.push(`font-family:${fontStack(r.latin, r.ea)}`);
    if (r.base) out.push(`vertical-align:${r.base * 100}%;font-size:0.66em;line-height:0`);
    return out.join(";");
  }

  paraCss(ppr: El | undefined, size?: number): string {
    const { p, r } = this.paraOf(ppr);
    const unit = (v: number | string | undefined) => (v === undefined ? "0" : typeof v === "string" ? v : `${v * 1.2}em`);
    const line = typeof p.line === "string" ? p.line : String(Math.max(0.7, (p.line ?? 1) - this.lineCut) * 1.2);
    const indent = p.indent ?? 0;
    return [
      this.runCss({ ...r, size: size ?? r.size }),
      `margin:0;padding:${unit(p.before)} 0 ${unit(p.after)} ${p.marL ?? 0}px`,
      `text-indent:${indent}px;--bu:${Math.max(0, -indent)}px`,
      `line-height:${line}`,
      `text-align:${{ ctr: "center", r: "right", just: "justify", dist: "justify" }[p.algn ?? ""] ?? "left"}`,
      p.buColor && `--bc:${p.buColor}`,
    ].filter(Boolean).join(";");
  }
}

/** 每一段前面的符號或編號 */
export function bullets(list: { p: PProps; lvl: number; empty: boolean }[]): string[] {
  const count: number[] = [];
  return list.map(({ p, lvl, empty }) => {
    count.length = lvl + 1;
    if (!p.bu?.auto) {
      count[lvl] = 0;
      return empty ? "" : (p.bu?.char ?? "").replace(/[-]/g, (c) => ({ "": "▪", "": "➢", "": "✓", "": "❖" })[c] ?? "•");
    }
    if (empty) return "";
    const n = (p.bu.start ?? 1) + (count[lvl] ?? 0);
    count[lvl] = (count[lvl] ?? 0) + 1;
    const t = p.bu.auto;
    const s = formatNumber(n, t.startsWith("alphaLc") ? "lowerLetter" : t.startsWith("alphaUc") ? "upperLetter" : t.startsWith("romanLc") ? "lowerRoman" : t.startsWith("romanUc") ? "upperRoman" : /^ea1/.test(t) ? "chinese" : t.startsWith("circle") ? "decimalEnclosedCircle" : "decimal");
    return t.endsWith("ParenBoth") ? `(${s})` : t.endsWith("ParenR") ? `${s})` : t.endsWith("Plain") ? s : `${s}.`;
  });
}

// ---------- 編輯 ----------

const bit = (raw: string | null | undefined) => (raw ? parseBit(raw) : undefined);

export function textSchema(s: TextStyle): Schema {
  return new Schema({
    nodes: {
      doc: { content: "paragraph+" },
      paragraph: {
        content: "inline*",
        attrs: { src: { default: null }, ppr: { default: null }, end: { default: null } },
        toDOM: (n) => {
          const end = !n.childCount && bit(n.attrs.end);
          return ["p", { style: s.paraCss(bit(n.attrs.ppr), end ? s.run(end).size : undefined) }, 0];
        },
        parseDOM: [{ tag: "p" }, { tag: "li" }, { tag: "div" }, { tag: "h1,h2,h3,h4,h5,h6" }],
      },
      text: { group: "inline" },
      br: { group: "inline", inline: true, selectable: false, toDOM: () => ["br"], parseDOM: [{ tag: "br" }] },
      raw: { group: "inline", inline: true, atom: true, attrs: { xml: {}, text: { default: "" } }, toDOM: (n) => ["span", { contenteditable: "false" }, n.attrs.text as string] },
    },
    marks: {
      r: {
        attrs: { rpr: {} },
        toDOM: (m) => ["span", { style: s.runCss(s.run(bit(m.attrs.rpr))), "data-rpr": m.attrs.rpr }, 0],
        parseDOM: [
          { tag: "span[data-rpr]", getAttrs: (d) => ({ rpr: (d as HTMLElement).getAttribute("data-rpr") }) },
          { tag: "strong,b", getAttrs: () => ({ rpr: '<a:rPr b="1"/>' }) },
          { tag: "em,i", getAttrs: () => ({ rpr: '<a:rPr i="1"/>' }) },
        ],
      },
    },
  });
}

const asRpr = (e: El) => xmlText({ ...e, name: "a:rPr", raw: undefined });

export function readText(tx: El, schema: Schema): { doc: PMNode; from: { node: PMNode; e: El }[] } {
  const { nodes, marks } = schema;
  const from: { node: PMNode; e: El }[] = [];
  const ps = els(tx, "a:p").map((p, src) => {
    const kids = els(p).flatMap((k) => {
      const rpr = child(k, "a:rPr");
      const m = rpr ? [marks.r.create({ rpr: asRpr(rpr) })] : [];
      if (k.name === "a:r") {
        const t = textOf(child(k, "a:t") ?? "");
        return t ? [schema.text(t, m)] : [];
      }
      if (k.name === "a:br") return [nodes.br.create(null, undefined, m)];
      if (k.name === "a:pPr" || k.name === "a:endParaRPr") return [];
      return [nodes.raw.create({ xml: xmlText(k), text: textOf(child(k, "a:t") ?? "") }, undefined, m)];
    });
    const ppr = child(p, "a:pPr");
    const end = child(p, "a:endParaRPr");
    const node = nodes.paragraph.create({ src, ppr: ppr ? xmlText(ppr) : null, end: end ? asRpr(end) : null }, kids);
    from.push({ node, e: p });
    return node;
  });
  return { doc: nodes.doc.create(null, ps.length ? ps : [nodes.paragraph.create()]), from };
}

/** 編輯完的文字寫回 txBody */
export function writeText(tx: El, doc: PMNode, from: { node: PMNode; e: El }[]): El {
  const ps: El[] = [];
  doc.forEach((n) => {
    const was = from[n.attrs.src as number];
    if (was?.node.eq(n)) return void ps.push(was.e);
    const kids: El[] = [];
    const ppr = bit(n.attrs.ppr);
    if (ppr) kids.push(ppr);
    n.forEach((k) => {
      if (k.type.name === "raw") return void kids.push(parseBit(k.attrs.xml as string));
      const rpr = bit(k.marks[0]?.attrs.rpr as string | undefined) ?? el("a:rPr", { lang: "zh-TW" });
      kids.push(k.type.name === "br" ? el("a:br", {}, [rpr]) : el("a:r", {}, [rpr, el("a:t", {}, [k.text ?? ""])]));
    });
    const end = bit(n.attrs.end);
    if (end) kids.push({ name: "a:endParaRPr", attrs: end.attrs, kids: end.kids });
    ps.push(el("a:p", {}, kids));
  });
  return withKids(tx, [...tx.kids.filter((k) => typeof k !== "string" && k.name !== "a:p"), ...ps]);
}

const RPR = ["a:ln", "a:noFill", "a:solidFill", "a:gradFill", "a:blipFill", "a:effectLst", "a:highlight", "a:latin", "a:ea", "a:cs", "a:sym", "a:hlinkClick"];
export type SlideRunChange = Partial<{ b: boolean; i: boolean; u: boolean; color: string; size: number; font: string }>;

export function changeSlideRun(rpr: string | null, c: SlideRunChange): string {
  let e = bit(rpr) ?? el("a:rPr", { lang: "zh-TW" });
  const at: Record<string, string | number> = {};
  if (c.b !== undefined) at.b = c.b ? 1 : 0;
  if (c.i !== undefined) at.i = c.i ? 1 : 0;
  if (c.u !== undefined) at.u = c.u ? "sng" : "none";
  if (c.size !== undefined) at.sz = Math.round(c.size * 100);
  if (Object.keys(at).length) e = withAttrs(e, at);
  if (c.color) {
    e = setChild(e, "a:gradFill", null);
    e = setChild(e, "a:solidFill", el("a:solidFill", {}, [c.color.startsWith("#") ? el("a:srgbClr", { val: c.color.slice(1).toUpperCase() }) : el("a:schemeClr", { val: c.color })]), RPR);
  }
  if (c.font) for (const k of ["a:latin", "a:ea"]) e = setChild(e, k, el(k, { typeface: c.font }), RPR);
  return xmlText(e);
}

export function changeSlidePara(ppr: string | null, c: Partial<{ algn: string; lvl: number; list: "bullet" | "number" | "none" }>): string {
  let e = bit(ppr) ?? el("a:pPr");
  if (c.algn) e = withAttrs(e, { algn: c.algn });
  if (c.lvl !== undefined) e = withAttrs(e, { lvl: c.lvl || null });
  if (c.list) {
    const order = ["a:lnSpc", "a:spcBef", "a:spcAft", "a:buClrTx", "a:buClr", "a:buSzTx", "a:buSzPct", "a:buSzPts", "a:buFontTx", "a:buFont", "a:buNone", "a:buAutoNum", "a:buChar", "a:buBlip", "a:tabLst", "a:defRPr", "a:extLst"];
    for (const k of ["a:buNone", "a:buAutoNum", "a:buChar", "a:buBlip"]) e = setChild(e, k, null);
    const b = c.list === "none" ? el("a:buNone") : c.list === "bullet" ? el("a:buChar", { char: "•" }) : el("a:buAutoNum", { type: "arabicPeriod" });
    e = setChild(e, b.name, b, order);
    e = withAttrs(e, c.list === "none" ? { marL: 0, indent: 0 } : { marL: 342900 + 457200 * Number(attr(e, "lvl") ?? 0), indent: -342900 });
  }
  return xmlText(e);
}
