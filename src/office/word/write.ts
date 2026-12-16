// 編輯器的文件 → document.xml。沒改過的段落、表格寫原文，其他的重新產生。
import { Fragment, type Mark, type Node as PMNode } from "@tiptap/pm/model";
import { TableMap } from "@tiptap/pm/tables";
import { child, el, els, esc, isEl, parseBit, setChild, withAttrs, withKids, xmlText, type El } from "../xml";
import type { Origin } from "./read";
import { BIB_CODE, citeXml, fieldEnd, fieldStart } from "./cite";
import { NEW_LINK, pageOfSection, rprOf, type PageSetup } from "./schema";
import type { Styles } from "./styles";

export const TCPR = "w:cnfStyle w:tcW w:gridSpan w:hMerge w:vMerge w:tcBorders w:shd w:noWrap w:tcMar w:textDirection w:tcFitText w:vAlign w:hideMark".split(" ");

/** 只剩一半的功能變數（刪掉了開頭或結尾），寫出去 Word 會讀錯，一起拿掉 */
function brokenFields(doc: PMNode): Set<PMNode> {
  const bad = new Set<PMNode>();
  const open: PMNode[][] = [];
  doc.descendants((n) => {
    if (n.type.name === "frame") return false;
    if (n.type.name !== "raw") return;
    const kind = n.attrs.kind as string;
    if (kind === "fld-begin") open.push([n]);
    else if (kind.startsWith("instr") || kind === "fld-separate") {
      if (open.length) open[open.length - 1].push(n);
      else bad.add(n);
    } else if (kind === "fld-end" && !open.pop()) bad.add(n);
  });
  open.flat().forEach((n) => bad.add(n));
  return bad;
}

/** 刪掉的小東西（功能變數）換成刪除的寫法 */
const deleted = (xml: string) => {
  const e = parseBit(xml);
  if (e.name !== "w:r") return xml;
  return xmlText(withKids(e, e.kids.map((k) => (isEl(k) && (k.name === "w:t" || k.name === "w:instrText") ? el(k.name === "w:t" ? "w:delText" : "w:delInstrText", k.attrs, k.kids) : k))));
};

/** 註解從哪裡開始、到哪裡結束：段落 → 第幾個子節點 → 編號 */
type Edges = Map<PMNode, Map<number, { s: string[]; e: string[] }>>;
function commentEdges(doc: PMNode, bad: Set<PMNode>): Edges {
  const first = new Map<string, [PMNode, number]>();
  const last = new Map<string, [PMNode, number]>();
  doc.descendants((n, _, parent, i) => {
    if (n.type.name === "frame") return false;
    if (!n.isInline || !parent || bad.has(n)) return;
    for (const m of n.marks) {
      if (m.type.name !== "comment") continue;
      const id = m.attrs.id as string;
      if (!first.has(id)) first.set(id, [parent, i]);
      last.set(id, [parent, i]);
    }
  });
  const out: Edges = new Map();
  const at = ([p, i]: [PMNode, number]) => {
    const map = out.get(p) ?? new Map<number, { s: string[]; e: string[] }>();
    out.set(p, map);
    const x = map.get(i) ?? { s: [], e: [] };
    map.set(i, x);
    return x;
  };
  first.forEach((p, id) => at(p).s.push(id));
  last.forEach((p, id) => at(p).e.push(id));
  return out;
}
/** 這個區塊裡有哪些註解的開頭和結尾：和原檔的不一樣就不能寫原文 */
function edgeKey(n: PMNode, edges: Edges): string {
  if (!edges.size) return "";
  const out: string[] = [];
  const add = (p: PMNode) => edges.get(p)?.forEach((x, i) => out.push(`${i}:${x.s.join()}/${x.e.join()}`));
  add(n);
  if (!n.isTextblock) n.descendants((k) => void (k.isTextblock && add(k)));
  return out.join(" ");
}

export const SECT = "w:headerReference w:footerReference w:footnotePr w:endnotePr w:type w:pgSz w:pgMar w:paperSrc w:pgBorders w:lnNumType w:pgNumType w:cols w:formProt w:vAlign w:noEndnote w:titlePg w:textDirection w:bidi w:rtlGutter w:docGrid w:printerSettings w:sectPrChange".split(" ");
/** 改過的紙張寫回分節的設定 */
export function paperSect(sect: El, page: PageSetup): El {
  const { own } = page;
  if (!own) return sect;
  let out = sect;
  if (own.w && own.h) out = setChild(out, "w:pgSz", withAttrs(child(out, "w:pgSz") ?? el("w:pgSz"), { "w:w": own.w, "w:h": own.h, "w:orient": own.w > own.h ? "landscape" : null, "w:code": null }), SECT);
  if (own.m) {
    const old = child(out, "w:pgMar");
    out = setChild(out, "w:pgMar", withAttrs(old ?? el("w:pgMar"), { "w:top": own.m, "w:right": own.m, "w:bottom": own.m, "w:left": own.m, "w:header": page.header * 15, "w:footer": page.footer * 15, "w:gutter": old?.attrs["w:gutter"] ?? 0 }), SECT);
  }
  return out;
}

export class Writer {
  private bad = new Set<PMNode>();
  private edges: Edges = new Map();
  private was = new Map<number, string>();
  /** 正在寫的這一列，紙張改過的話 */
  private page: PageSetup | null = null;
  constructor(
    private origins: Origin[],
    /** 剛讀進來的樣子 */
    first: PMNode,
    /** 自己加的連結：網址 → 關聯 id */
    private links = new Map<string, string>(),
    private styles: Styles | null = null,
  ) {
    const edges = commentEdges(first, brokenFields(first));
    if (edges.size)
      first.descendants((n) => {
        const key = typeof n.attrs.src === "number" && edgeKey(n, edges);
        if (key) this.was.set(n.attrs.src as number, key);
        return n.type.name !== "frame" && !n.isTextblock;
      });
  }

  body(doc: PMNode): string {
    this.bad = brokenFields(doc);
    const out: string[] = [];
    this.edges = commentEdges(doc, this.bad);
    doc.forEach((s) => {
      const page = pageOfSection(s);
      this.page = page.own ? page : null;
      out.push(this.blocks(s.content));
    });
    return out.join("");
  }

  private blocks(f: Fragment): string {
    const out: string[] = [];
    for (let i = 0; i < f.childCount; i++) {
      const n = f.child(i);
      if (n.attrs.bib === null || n.attrs.bib === undefined) {
        out.push(this.block(n));
        continue;
      }
      // 參考文獻：整份都沒改才寫原文，因為功能變數的頭尾在第一段和最後一段
      const list: PMNode[] = [];
      while (i < f.childCount && f.child(i).attrs.bib != null) list.push(f.child(i++));
      i--;
      const src = (k: PMNode) => k.attrs.src as number | null;
      const at = src(n);
      const same = at !== null && list.every((k, j) => src(k) === at + j && this.same(k)) && this.origins[at - 1]?.node.attrs.bib == null && this.origins[at + list.length]?.node.attrs.bib == null;
      out.push(...list.map((k, j) => (same ? this.origins[src(k)!].raw : this.paragraph(k, j ? "" : fieldStart((k.attrs.bib as string) || BIB_CODE, null), j === list.length - 1 ? fieldEnd(null) : ""))));
    }
    return out.join("");
  }

  private block(n: PMNode): string {
    if (n.type.name === "frame" || n.type.name === "opaque") return n.attrs.xml as string;
    if (this.same(n)) return this.origins[n.attrs.src as number].raw;
    return n.type.name === "table" ? this.table(n) : this.paragraph(n);
  }

  /** 和原檔一樣，可以寫原文 */
  private same(n: PMNode): boolean {
    const was = this.origins[n.attrs.src as number];
    return !!was && was.node.eq(n) && !this.hasBad(n) && edgeKey(n, this.edges) === (this.was.get(n.attrs.src as number) ?? "") && !(this.page && hasSect(n));
  }

  private hasBad(n: PMNode): boolean {
    if (!this.bad.size) return false;
    let hit = false;
    n.descendants((k) => void (hit ||= this.bad.has(k)));
    return hit;
  }

  private paragraph(n: PMNode, before = "", after = ""): string {
    const out: string[] = [];
    let wrap: Mark[] = [];
    let run: { rpr: string | null; text: string } | null = null;
    const flush = () => {
      if (run) out.push(`<w:r>${run.rpr ?? ""}${run.text}</w:r>`);
      run = null;
    };
    const tag = (m: Mark) => (m.type.name === "link" ? "w:hyperlink" : (m.attrs.tag as string));
    const close = (n: number) => wrap.splice(n).reverse().forEach((m) => out.push(`</${tag(m)}>`));
    const edges = this.edges.get(n);
    const starts = (i: number) => edges?.get(i)?.s.forEach((id, k) => (k || flush(), out.push(`<w:commentRangeStart w:id="${id}"/>`)));
    const ends = (i: number) => edges?.get(i)?.e.forEach((id, k) => (k || flush(), out.push(`<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r>`)));
    n.forEach((k, _, i) => {
      if (this.bad.has(k)) return;
      // 由外到裡：連結、新增、刪除
      const want = ["link", "ins", "del"].flatMap((t) => k.marks.find((x) => x.type.name === t) ?? []);
      let same = 0;
      while (same < want.length && wrap[same]?.eq(want[same])) same++;
      if (same < want.length || same < wrap.length) {
        flush();
        close(same);
        for (const m of want.slice(same)) out.push(xmlText(el(tag(m), m.attrs.open === NEW_LINK ? { "r:id": this.links.get(m.attrs.href as string) } : JSON.parse(m.attrs.open as string))).replace(/\/>$/, ">"));
        wrap = want;
      }
      // 搬走的字（moveFrom）Word 還是寫成一般的字
      const cut = want[want.length - 1]?.attrs.tag === "w:del";
      starts(i);
      if (k.type.name === "raw") {
        flush();
        out.push(cut ? deleted(k.attrs.xml as string) : (k.attrs.xml as string));
        ends(i);
        return;
      }
      const rpr = rprOf(k.marks);
      if (k.type.name === "cite") {
        flush();
        out.push(citeXml(this.styles, k, rpr, cut));
        ends(i);
        return;
      }
      if (!run || run.rpr !== rpr) {
        flush();
        run = { rpr, text: "" };
      }
      run.text +=
        k.type.name === "tab"
          ? "<w:tab/>"
          : k.type.name === "br"
            ? k.attrs.kind
              ? `<w:br w:type="${k.attrs.kind}"/>`
              : "<w:br/>"
            : k.type.name === "image"
              ? (k.attrs.xml as string)
              : `<w:${cut ? "delText" : "t"} xml:space="preserve">${esc(k.text ?? "")}</w:${cut ? "delText" : "t"}>`;
      ends(i);
    });
    flush();
    close(0);
    return this.ids(`<w:p>${this.sect((n.attrs.ppr as string | null) ?? "")}${n.attrs.pre}${before}${out.join("")}${after}${n.attrs.post}</w:p>`);
  }

  /** 自己加的修訂還沒有編號：給檔案裡沒用過的 */
  private ids(s: string): string {
    return s.replace(/<w:(?:ins|del|moveTo|moveFrom|rPrChange|pPrChange)(?=\s)(?![^>]*\sw:id=)/g, (m) => {
      this.last ||= this.origins.reduce((n, o) => [...o.raw.matchAll(/ w:id="(\d+)"/g)].reduce((a, x) => Math.max(a, Number(x[1]) < 2e9 ? Number(x[1]) : 0), n), 1000);
      return `${m} w:id="${++this.last}"`;
    });
  }
  private last = 0;

  private sect(ppr: string): string {
    if (!this.page || !ppr.includes("<w:sectPr")) return ppr;
    const e = parseBit(ppr);
    const s = child(e, "w:sectPr");
    return s ? xmlText(setChild(e, "w:sectPr", paperSect(s, this.page))) : ppr;
  }

  private table(n: PMNode): string {
    const map = TableMap.get(n);
    const widths: number[] = Array(map.width).fill(0);
    n.descendants((c, pos) => {
      if (c.type.name !== "table_cell") return c.type.name === "table_row";
      const cw = c.attrs.colwidth as number[] | null;
      const at = map.map.indexOf(pos);
      if (cw && at >= 0) cw.forEach((w, i) => (widths[(at % map.width) + i] ||= w));
      return false;
    });
    const known = widths.filter(Boolean);
    const mean = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 120;
    const grid = widths.map((w) => Math.round((w || mean) * 15));
    const rows: string[] = [];
    for (let y = 0; y < map.height; y++) {
      const cells: string[] = [];
      for (let x = 0; x < map.width; x++) {
        const pos = map.map[y * map.width + x];
        if (!pos || (x > 0 && map.map[y * map.width + x - 1] === pos)) continue;
        const c = n.nodeAt(pos)!;
        const top = y === 0 || map.map[(y - 1) * map.width + x] !== pos;
        const { colspan, rowspan } = c.attrs as { colspan: number; rowspan: number };
        let pr: El = c.attrs.pr ? parseBit(c.attrs.pr as string) : el("w:tcPr");
        if (!child(pr, "w:tcW")) pr = setChild(pr, "w:tcW", el("w:tcW", { "w:w": grid.slice(x, x + colspan).reduce((a, b) => a + b, 0), "w:type": "dxa" }), TCPR);
        pr = setChild(pr, "w:gridSpan", colspan > 1 ? el("w:gridSpan", { "w:val": colspan }) : null, TCPR);
        pr = setChild(pr, "w:vMerge", rowspan > 1 ? el("w:vMerge", top ? { "w:val": "restart" } : {}) : null, TCPR);
        cells.push(`<w:tc>${xmlText(pr)}${top ? this.cell(c) : "<w:p/>"}</w:tc>`);
      }
      rows.push(`<w:tr>${this.rowPr(n.child(y))}${cells.join("")}</w:tr>`);
    }
    return `<w:tbl>${n.attrs.pr || NEW_TABLE}<w:tblGrid>${grid.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rows.join("")}</w:tbl>`;
  }

  private rowPr = (r: PMNode) => {
    // tblPrEx 要在 trPr 前面
    const bits = r.attrs.pr ? els(parseBit(`<x>${r.attrs.pr}</x>`)) : [];
    return bits.sort((a, b) => Number(b.name === "w:tblPrEx") - Number(a.name === "w:tblPrEx")).map((b) => this.ids(xmlText(b))).join("");
  };

  /** 儲存格的最後一定要是段落 */
  private cell(c: PMNode): string {
    const s = this.blocks(c.content);
    return c.lastChild?.type.name === "paragraph" ? s : `${s}<w:p/>`;
  }
}

/** 這一段是一節的最後一段 */
export const hasSect = (n: PMNode) => n.type.name === "paragraph" && ((n.attrs.ppr as string | null) ?? "").includes("<w:sectPr");

/** 沒有屬性的表格：細的黑框線、佔滿內文寬度 */
export const NEW_TABLE = `<w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join("")}</w:tblBorders><w:tblLook w:val="04A0"/></w:tblPr>`;
