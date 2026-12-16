// document.xml → 編輯器的文件。每個段落、表格記住原文（origin），存檔時沒改過的直接寫原文。
import type { Mark, Node as PMNode, Schema } from "@tiptap/pm/model";
import type { Package } from "../pkg";
import { attr, child, el, els, isEl, textOf, walk, xmlText, type El, type Kid } from "../xml";
import { bibRange, collapse, type Bib } from "./cite";
import { commentMark, spans } from "./comments";
import type { PageSetup } from "./schema";
import type { Styles } from "./styles";

export interface Origin {
  node: PMNode;
  raw: string;
}

const px = (twips: string | undefined, d = 0) => (twips !== undefined && Number.isFinite(Number(twips)) ? Number(twips) / 15 : d);
const emu = (v: string | undefined) => Math.round(Number(v ?? 0) / 9525);
const A4: PageSetup = { w: 794, h: 1123, top: 96, right: 96, bottom: 96, left: 96, header: 48, footer: 48 };

export function pageOf(sect: El | undefined, prev?: PageSetup): PageSetup {
  if (!sect) return prev ?? A4;
  const sz = child(sect, "w:pgSz");
  const m = child(sect, "w:pgMar");
  const ref = (name: string) => attr(els(sect, name).find((r) => attr(r, "w:type") === "default"), "r:id");
  const side = (k: string, d: number) => Math.round(Math.abs(px(attr(m, k), d)));
  return {
    w: Math.round(px(attr(sz, "w:w"), A4.w)),
    h: Math.round(px(attr(sz, "w:h"), A4.h)),
    top: side("w:top", A4.top),
    right: side("w:right", A4.right),
    bottom: side("w:bottom", A4.bottom),
    left: side("w:left", A4.left),
    header: side("w:header", 48),
    footer: side("w:footer", 48),
    head: ref("w:headerReference") ?? prev?.head,
    foot: ref("w:footerReference") ?? prev?.foot,
  };
}

/** 看不見、放在段落頭尾就好的東西 */
const SILENT = new Set(["w:bookmarkStart", "w:bookmarkEnd", "w:commentRangeStart", "w:commentRangeEnd", "w:permStart", "w:permEnd", "w:moveFromRangeStart", "w:moveFromRangeEnd", "w:moveToRangeStart", "w:moveToRangeEnd", "w:customXmlInsRangeStart", "w:customXmlInsRangeEnd"]);

export class Reader {
  readonly origins: Origin[] = [];
  /** 註腳編號 */
  private notes = { foot: 0, end: 0 };
  /** 可以變成標記的註解，和現在在哪幾則的範圍裡 */
  private spans = new Set<string>();
  private within: string[] = [];
  private lost = false;
  constructor(
    readonly schema: Schema,
    readonly styles: Styles,
    readonly pkg: Package,
    /** 這個部分的名字（找圖片、連結的關聯） */
    readonly part: string,
  ) {}

  private keep(type: "paragraph" | "table", attrs: Record<string, unknown>, content: PMNode[], e: El): PMNode {
    const node = this.schema.nodes[type].create({ ...attrs, src: this.origins.length }, content);
    this.origins.push({ node, raw: xmlText(e) });
    return node;
  }

  document(body: El): PMNode {
    this.spans = spans(body);
    for (;;) {
      this.lost = false;
      this.within = [];
      const doc = this.read(body);
      if (!this.lost && !this.within.length) return doc;
      // 開頭或結尾在看不懂的東西裡：那幾則不標，重讀一次
      this.within.forEach((id) => this.spans.delete(id));
      this.origins.length = 0;
      this.notes = { foot: 0, end: 0 };
    }
  }

  /** 進出註解的範圍；不是的話回傳 false */
  private enter(e: El): boolean {
    const id = attr(e, "w:id") ?? "";
    if (!e.name.startsWith("w:commentRange") || !this.spans.has(id)) return false;
    if (e.name === "w:commentRangeStart") this.within.push(id);
    else if (this.within.includes(id)) this.within = this.within.filter((x) => x !== id);
    else {
      this.spans.delete(id);
      this.lost = true;
    }
    return true;
  }
  private marked = (marks: readonly Mark[]): readonly Mark[] => this.within.reduce((l, id) => commentMark(this.schema, id).addToSet(l), marks);

  private read(body: El): PMNode {
    const kids = els(body);
    const last = kids[kids.length - 1];
    const tail = last?.name === "w:sectPr" ? last : undefined;
    const list = tail ? kids.slice(0, -1) : kids;
    const sectOf = (e: El) => (e.name === "w:p" ? child(child(e, "w:pPr"), "w:sectPr") : undefined);

    // 每一節的紙張寫在那一節的最後
    const pages: { page: PageSetup; next: boolean }[] = [];
    let prev: PageSetup | undefined;
    const ends = list.map(sectOf).filter((s): s is El => !!s);
    for (const s of [...ends, tail]) {
      prev = pageOf(s, prev);
      pages.push({ page: prev, next: attr(child(s, "w:type"), "w:val") !== "continuous" });
    }

    this.bibs = bibRange(list);
    const sections: { page: PageSetup; blocks: PMNode[] }[] = [{ page: pages[0].page, blocks: [] }];
    let at = 0;
    let broke = false;
    list.forEach((e) => {
      const node = this.block(e);
      const cur = sections[sections.length - 1];
      if (node) {
        const ppr = node.type.name === "paragraph" ? (node.attrs.ppr as string | null) : null;
        const h1 = node.type.name === "paragraph" && this.styles.heading(ppr) === 1;
        // 換頁之後的標題 1：新的一列
        if (h1 && cur.blocks.length && (broke || this.styles.paraOf(ppr).p.breakBefore)) sections.push({ page: pages[at].page, blocks: [node] });
        else cur.blocks.push(node);
        if (node.type.name !== "opaque") broke = node.lastChild?.type.name === "br" && node.lastChild.attrs.kind === "page";
      }
      if (sectOf(e)) {
        at++;
        // 同一頁接著排的節不換列
        if (pages[at].next) sections.push({ page: pages[at].page, blocks: [] });
      }
    });
    const { nodes } = this.schema;
    return nodes.doc.create(
      null,
      sections.map((s) => nodes.section.create({ page: JSON.stringify(s.page) }, s.blocks.length ? s.blocks : [nodes.paragraph.create()])),
    );
  }

  /** 頁首、頁尾、儲存格裡的區塊 */
  blocks(e: El): PMNode[] {
    const out = els(e).flatMap((k) => this.block(k) ?? []);
    return out.length ? out : [this.schema.nodes.paragraph.create()];
  }

  private block(e: El): PMNode | null {
    const { nodes } = this.schema;
    if (e.name === "w:p") return this.paragraph(e);
    if (e.name === "w:tbl") return this.table(e) ?? nodes.opaque.create({ xml: xmlText(e), label: "不支援的表格" });
    if (e.name === "w:sdt") {
      const inner = child(e, "w:sdtContent");
      const toc = !!inner && textOf(child(e, "w:sdtPr") ?? "") === "" && xmlText(e).includes("Table of Contents");
      if (inner && els(inner).some((k) => k.name === "w:p" || k.name === "w:tbl")) return nodes.frame.create({ xml: xmlText(e), label: toc ? "目錄" : "" }, this.blocks(inner));
      return nodes.opaque.create({ xml: xmlText(e), label: "不支援的內容" });
    }
    if (e.name === "w:tcPr" || e.name === "w:proofErr") return null;
    return nodes.opaque.create({ xml: xmlText(e), label: SILENT.has(e.name) ? "" : "不支援的內容" });
  }

  /** 參考文獻清單：哪幾段、拿掉功能變數的標記之後的樣子 */
  private bibs = new Map<El, Bib>();

  private paragraph(e: El): PMNode {
    const bib = this.bibs.get(e);
    const ppr = child(e, "w:pPr");
    const kids = (bib ? bib.kids : els(e)).filter((k) => k !== ppr && k.name !== "w:proofErr");
    let a = 0;
    let b = kids.length;
    const edge = (k: El) => SILENT.has(k.name) && !(k.name.startsWith("w:commentRange") && this.spans.has(attr(k, "w:id") ?? ""));
    while (a < b && edge(kids[a])) a++;
    while (b > a && edge(kids[b - 1])) b--;
    const text = (l: El[]) => l.map(xmlText).join("");
    return this.keep("paragraph", { ppr: ppr ? xmlText(ppr) : null, pre: text(kids.slice(0, a)), post: text(kids.slice(b)), bib: bib?.code ?? null }, collapse(this.schema, this.styles, kids.slice(a, b).flatMap((k) => this.inline(k, []))), e);
  }

  private inline(e: El, marks: readonly Mark[]): PMNode[] {
    const { nodes, marks: M } = this.schema;
    if (e.name === "w:r") return this.run(e, this.marked(marks));
    if (this.enter(e)) return [];
    const inside = (mark: Mark) => els(e).flatMap((k) => this.inline(k, mark.addToSet(marks)));
    const open = JSON.stringify(e.attrs);
    if (e.name === "w:hyperlink") {
      const rel = this.pkg.relOf(this.part, attr(e, "r:id"));
      return inside(M.link.create({ open, href: rel?.external ? rel.target : attr(e, "w:anchor") ? `#${attr(e, "w:anchor")}` : "" }));
    }
    if (e.name === "w:ins" || e.name === "w:moveTo") return inside(M.ins.create({ open, tag: e.name }));
    if (e.name === "w:del" || e.name === "w:moveFrom") return inside(M.del.create({ open, tag: e.name }));
    if (e.name === "w:smartTag") return els(e).flatMap((k) => this.inline(k, marks));
    const raw = (text = "", kind = "") => [nodes.raw.create({ xml: xmlText(e), text, kind }, undefined, this.marked(marks))];
    if (e.name === "m:oMath" || e.name === "m:oMathPara") return raw(textOf(e), "math");
    if (e.name === "w:sdt" || e.name === "w:fldSimple") return raw(textOf(child(e, "w:sdtContent") ?? e), attr(e, "w:instr")?.includes("PAGE") ? "page" : "field");
    return raw(SILENT.has(e.name) || e.name === "w:smartTagPr" ? "" : textOf(e));
  }

  private run(e: El, outer: readonly Mark[]): PMNode[] {
    const { nodes, marks: M } = this.schema;
    const rpr = child(e, "w:rPr");
    const marks = rpr ? M.r.create({ rpr: xmlText(rpr) }).addToSet(outer) : outer;
    const out: PMNode[] = [];
    const raw = (k: El, text: string, kind: string) => out.push(nodes.raw.create({ xml: xmlText(el("w:r", {}, [rpr, k])), text, kind }, undefined, marks));
    for (const kid of els(e)) {
      // 刪掉的字換成一般的寫法，存檔時再換回去
      const k = kid.name === "w:delText" ? el("w:t", kid.attrs, kid.kids) : kid.name === "w:delInstrText" ? el("w:instrText", kid.attrs, kid.kids) : kid;
      switch (k.name) {
        case "w:rPr":
        case "w:lastRenderedPageBreak":
          break;
        case "w:t": {
          const t = attr(k, "xml:space") === "preserve" ? textOf(k) : textOf(k).trim();
          if (t) out.push(this.schema.text(t.replace(/\s*\n\s*/g, " "), marks));
          break;
        }
        case "w:tab":
          out.push(nodes.tab.create(null, undefined, marks));
          break;
        case "w:cr":
        case "w:br": {
          const t = attr(k, "w:type");
          out.push(nodes.br.create({ kind: t === "page" || t === "column" ? t : "" }, undefined, marks));
          break;
        }
        case "w:noBreakHyphen":
          out.push(this.schema.text("‑", marks));
          break;
        case "w:drawing": {
          const img = this.image(k, marks);
          if (img) out.push(img);
          else raw(k, shapeText(k), "shape");
          break;
        }
        case "w:footnoteReference":
          raw(k, String(++this.notes.foot), "note");
          break;
        case "w:endnoteReference":
          raw(k, String(++this.notes.end), "note");
          break;
        case "w:fldChar":
          raw(k, "", `fld-${attr(k, "w:fldCharType") ?? ""}`);
          break;
        case "w:instrText":
          raw(k, "", /\b(PAGE|NUMPAGES)\b/.test(textOf(k)) ? `instr ${/NUMPAGES/.test(textOf(k)) ? "pages" : "page"}` : "instr");
          break;
        case "w:sym": {
          const code = parseInt(attr(k, "w:char") ?? "", 16);
          raw(k, code ? String.fromCodePoint(code >= 0xf000 ? code - 0xf000 : code) : "", "sym");
          break;
        }
        case "w:pict":
        case "w:object":
        case "mc:AlternateContent":
          raw(k, shapeText(k), "shape");
          break;
        case "w:commentReference": {
          const id = attr(k, "w:id") ?? "";
          if (!this.spans.has(id)) raw(k, "", `cref-${id}`);
          break;
        }
        default:
          raw(k, "", "");
      }
    }
    return out;
  }

  private image(d: El, marks: readonly Mark[]): PMNode | null {
    const box = child(d, "wp:inline") ?? child(d, "wp:anchor");
    let blip: El | undefined;
    let pics = 0;
    if (box) walk(box, (x) => (x.name === "a:blip" && (blip ??= x), x.name === "pic:pic" && pics++));
    if (!box || pics !== 1 || !blip) return null;
    const size = child(box, "wp:extent");
    const w = emu(attr(size, "cx"));
    const h = emu(attr(size, "cy"));
    return this.schema.nodes.image.create({ xml: xmlText(d), rid: attr(blip, "r:embed") ?? "", w, h, place: box.name === "wp:anchor" ? place(box) : "", alt: attr(child(box, "wp:docPr"), "descr") ?? "" }, undefined, marks);
  }

  private table(e: El): PMNode | null {
    const { nodes } = this.schema;
    const kids = els(e).filter((k) => !SILENT.has(k.name));
    if (kids.some((k) => !["w:tblPr", "w:tblGrid", "w:tr"].includes(k.name))) return null;
    const rows = kids.filter((k) => k.name === "w:tr");
    if (!rows.length || rows.some((r) => els(r).some((k) => !["w:trPr", "w:tblPrEx", "w:tc"].includes(k.name) && !SILENT.has(k.name)))) return null;
    let grid = els(child(e, "w:tblGrid"), "w:gridCol").map((c) => Math.round(px(attr(c, "w:w"))));
    // 先把每一格放到格線上，直的合併算成 rowspan
    interface Cell { tc: El; col: number; span: number; rows: number; skip: boolean }
    const table = rows.map((r): Cell[] => {
      let col = Number(attr(child(child(r, "w:trPr"), "w:gridBefore"), "w:val") ?? 0);
      return els(r, "w:tc").map((tc) => {
        const pr = child(tc, "w:tcPr");
        const span = Math.max(1, Number(attr(child(pr, "w:gridSpan"), "w:val") ?? 1));
        const vm = child(pr, "w:vMerge");
        const cell = { tc, col, span, rows: 1, skip: !!vm && attr(vm, "w:val") !== "restart" };
        col += span;
        return cell;
      });
    });
    const cols = Math.max(...table.map((r) => r.reduce((n, c) => Math.max(n, c.col + c.span), 0)));
    if (grid.length < cols) grid = Array.from({ length: cols }, (_, i) => grid[i] || 100);
    table.forEach((r, y) =>
      r.forEach((c) => {
        if (!c.skip) return;
        for (let up = y - 1; up >= 0; up--) {
          const top = table[up].find((t) => t.col === c.col);
          if (!top) break;
          if (top.skip) continue;
          if (top.span === c.span) return void top.rows++;
          break;
        }
        c.skip = false; // 上面沒有可以接的：當一般的格子
      }),
    );
    if (table.some((r) => !r.some((c) => !c.skip))) return null; // 整列都被合併：編輯器放不下
    const content = table.map((r, y) =>
      nodes.table_row.create(
        { pr: els(rows[y]).filter((k) => k.name === "w:trPr" || k.name === "w:tblPrEx").map(xmlText).join("") },
        r.filter((c) => !c.skip).map((c) => {
          const pr = child(c.tc, "w:tcPr");
          return nodes.table_cell.create({ colspan: c.span, rowspan: c.rows, colwidth: grid.slice(c.col, c.col + c.span), pr: pr ? xmlText(pr) : "" }, this.blocks(c.tc));
        }),
      ),
    );
    const pr = child(e, "w:tblPr");
    return this.keep("table", { pr: pr ? xmlText(pr) : "" }, content, e);
  }
}

/** 浮動的圖片：照水平位置靠左、靠右；蓋在文字上下的照位移放 */
function place(a: El): string {
  const gap = ["distT", "distR", "distB", "distL"].map((k) => `${emu(attr(a, k))}px`).join(" ");
  const h = child(a, "wp:positionH");
  const v = child(a, "wp:positionV");
  const off = (p: El | undefined) => emu(textOf(child(p, "wp:posOffset") ?? "") || "0");
  const align = textOf(child(h, "wp:align") ?? "");
  if (child(a, "wp:wrapNone")) return `position:absolute;margin-left:${off(h)}px;margin-top:${off(v)}px;${attr(a, "behindDoc") === "1" ? "z-index:-1;" : ""}`;
  if (child(a, "wp:wrapTopAndBottom")) return `display:block;margin:${gap};${align === "center" ? "margin-left:auto;margin-right:auto;" : `margin-left:${Math.max(0, off(h))}px;`}`;
  return `float:${align === "right" || off(h) > 200 ? "right" : "left"};margin:${gap};`;
}

function shapeText(k: El): string {
  const out: string[] = [];
  let alt = false;
  const go = (x: Kid) => {
    if (!isEl(x)) return;
    // 同一個圖形常常有新舊兩份，只拿第一份的字
    if (x.name === "mc:Fallback") return void (alt = true);
    if (x.name === "w:t") out.push(textOf(x));
    x.kids.forEach(go);
  };
  go(k);
  void alt;
  return out.join("") || "圖形";
}
