// Word 的多欄（Design/office-spec.md「多欄排版」）：欄的設定在分節裡，分節寫在一節最後一段的 w:sectPr，最後一節寫在 doc 的 tail。
import type { Node as PMNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { attr, child, el, els, parseBit, setChild, withAttrs, withKids, xmlText, type El } from "../xml";
import { PLAIN } from "./changes";
import { GAPS } from "./gaps";
import { bodyW, pageOfSection, type PageSetup } from "./schema";
import { PPR_ORDER } from "./styles";
import { hasSect, SECT } from "./write";

export interface Cols {
  n: number;
  /** 欄距，twips */
  space: number;
  sep: boolean;
  /** 每一欄不一樣寬；畫面上先用一樣寬 */
  uneven: boolean;
}
export type ColsChange = Partial<Pick<Cols, "n" | "space" | "sep">>;

/** 一欄最窄 2.5 公分 */
const NARROWEST = (2.5 / 2.54) * 96;
/** 自己加的分節：改回來時可以拿掉 */
const MINE = "0BA7BA7A";
/** 同上，而且放分節的空段落也是自己加的：一起拿掉 */
const ADDED = "0BA7BA7B";

const flag = (v: string | undefined) => v !== undefined && !["0", "false", "off"].includes(v);
function colsIn(sect: El): Cols {
  const c = child(sect, "w:cols");
  const own = els(c, "w:col");
  const same = attr(c, "w:equalWidth");
  const uneven = own.length > 1 && same !== undefined && !flag(same);
  const num = (v: string | undefined, d: number) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : d);
  return { n: Math.max(1, uneven ? own.length : num(attr(c, "w:num"), 1)), space: Math.max(0, uneven ? num(attr(own[0], "w:space"), 720) : num(attr(c, "w:space"), 720)), sep: flag(attr(c, "w:sep")), uneven };
}
const seen = new Map<string, { cols: Cols; cont: boolean }>();
function info(xml: string) {
  let x = seen.get(xml);
  if (!x) {
    const e = xml ? parseBit(xml) : el("w:sectPr");
    x = { cols: colsIn(e), cont: attr(child(e, "w:type"), "w:val") === "continuous" };
    if (seen.size > 200) seen.clear();
    seen.set(xml, x);
  }
  return x;
}

interface Block {
  n: PMNode;
  pos: number;
  row: number;
  /** 這一列的第幾個 */
  k: number;
}
interface Sect extends ReturnType<typeof info> {
  /** 第幾個區塊到第幾個（不含） */
  from: number;
  to: number;
  xml: string;
  /** 寫在哪一段上；-1 是檔案最後 */
  at: number;
}
function blocksOf(doc: PMNode): Block[] {
  const out: Block[] = [];
  doc.forEach((s, offset, row) => s.forEach((n, o, k) => void out.push({ n, pos: offset + 1 + o, row, k })));
  return out;
}
const sectXml = (n: PMNode) => {
  const ppr = n.attrs.ppr as string;
  const s = child(parseBit(ppr), "w:sectPr");
  return s ? xmlText(s) : "";
};
function sectsOf(doc: PMNode, blocks = blocksOf(doc)): Sect[] {
  const out: Sect[] = [];
  let from = 0;
  const add = (to: number, xml: string, at: number) => {
    out.push({ from, to, xml, at, ...info(xml) });
    from = to;
  };
  blocks.forEach((b, i) => void (hasSect(b.n) && add(i + 1, sectXml(b.n), b.pos)));
  if (from < blocks.length || !out.length) add(blocks.length, (doc.attrs.tail as string) ?? "", -1);
  return out;
}

export interface Region {
  /** 這一列的第幾個區塊到第幾個（不含） */
  from: number;
  to: number;
  cols: Cols;
  /** 接在同一頁 */
  cont: boolean;
}
const regioned = new WeakMap<PMNode, (Region[] | null)[]>();
/** 每一列分成哪幾塊；整列都是一欄的是 null，照原本的方式排 */
export function regionsOf(doc: PMNode): (Region[] | null)[] {
  const had = regioned.get(doc);
  if (had) return had;
  const out: Region[][] = Array.from({ length: doc.childCount }, () => []);
  const blocks = blocksOf(doc);
  for (const s of sectsOf(doc, blocks))
    for (let i = s.from; i < s.to; i++) {
      const { row, k } = blocks[i];
      const last = out[row][out[row].length - 1];
      if (i > s.from && last) last.to = k + 1;
      else out[row].push({ from: k, to: k + 1, cols: s.cols, cont: i !== s.from || s.cont });
    }
  const done = out.map((r) => (r.some((x) => x.cols.n > 1) ? r : null));
  regioned.set(doc, done);
  return done;
}

export const gapOf = (c: Cols) => c.space / 15;
export const colW = (page: PageSetup, c: Cols) => Math.max(20, (bodyW(page) - gapOf(c) * (c.n - 1)) / c.n);

/** 這個位置的紙；多欄時內文只有一欄寬（放圖片、表格用） */
export function pageAt(doc: PMNode, pos: number): PageSetup {
  const $p = doc.resolve(pos);
  const row = $p.index(0);
  const page = pageOfSection(doc.maybeChild(row));
  const k = $p.depth ? Math.min($p.index(1), $p.node(1).childCount - 1) : 0;
  const r = regionsOf(doc)[row]?.find((x) => k >= x.from && k < x.to);
  return r ? { ...page, right: page.right + bodyW(page) - colW(page, r.cols) } : page;
}
/** 這裡是不是多欄（「換欄」才有用） */
export const manyCols = (doc: PMNode, pos: number) => {
  const $p = doc.resolve(pos);
  const k = $p.index(1);
  return !!regionsOf(doc)[$p.index(0)]?.some((r) => k >= r.from && k < r.to && r.cols.n > 1);
};

// ---------- 選單上的樣子 ----------

export interface ColsNow {
  /** 空字串是「自訂」，null 是好幾種 */
  n: number | "" | null;
  space: number | null;
  sep: boolean | null;
  /** 紙張夠寬、可以選的欄數 */
  fits: number[];
}
/** 要改哪裡：整份、第幾節、選到的字 */
export type Where = "all" | { sect: number } | { from: number; to: number };

/** 選到的字碰到哪幾個區塊 */
function covered(blocks: Block[], from: number, to: number): [number, number] {
  const hit = blocks.flatMap((b, i) => (b.pos < to && b.pos + b.n.nodeSize > from && !(to > from && b.pos + 1 >= to && b.pos >= from) ? [i] : []));
  return hit.length ? [hit[0], hit[hit.length - 1]] : [0, -1];
}
export const sectAt = (doc: PMNode, pos: number) => {
  const blocks = blocksOf(doc);
  const i = blocks.findIndex((b) => pos < b.pos + b.n.nodeSize);
  return Math.max(0, sectsOf(doc, blocks).findIndex((s) => i >= s.from && i < s.to));
};
/** 每一節的第一段在哪裡 */
export const sectStarts = (doc: PMNode) => {
  const blocks = blocksOf(doc);
  return sectsOf(doc, blocks).map((s) => blocks[s.from].pos);
};

export function colsNow(doc: PMNode, where: Where): ColsNow {
  const blocks = blocksOf(doc);
  let list = sectsOf(doc, blocks);
  if (where !== "all" && "sect" in where) list = list.slice(where.sect, where.sect + 1);
  else if (where !== "all") {
    const [a, z] = covered(blocks, where.from, where.to);
    list = list.filter((s) => s.from <= z && s.to > a);
  }
  const same = <T>(f: (c: Cols) => T): T | null => (list.length && list.every((s) => f(s.cols) === f(list[0].cols)) ? f(list[0].cols) : null);
  const narrow = Math.min(...list.map((s) => bodyW(pageOfSection(doc.child(blocks[s.from].row)))));
  const space = same((c) => c.space);
  return {
    n: same((c) => (c.uneven || c.n > 3 ? "" : c.n)),
    space,
    sep: same((c) => c.sep),
    fits: [1, 2, 3].filter((n) => n === 1 || (narrow - ((space ?? GAPS[1].space) / 15) * (n - 1)) / n >= NARROWEST),
  };
}

// ---------- 修改 ----------

function withCols(xml: string, c: ColsChange): string {
  const s = xml ? parseBit(xml) : el("w:sectPr");
  const now = colsIn(s);
  const n = c.n ?? now.n;
  let e = child(s, "w:cols") ?? el("w:cols");
  if (c.n !== undefined || c.space !== undefined) e = withAttrs(withKids(e, []), { "w:num": n > 1 ? n : null, "w:space": c.space ?? now.space, "w:equalWidth": null });
  // 一欄時分隔線的設定留著（看不到）：改回多欄時就和原本一樣
  if (c.sep !== undefined) e = withAttrs(e, { "w:sep": c.sep ? 1 : null });
  return xmlText(setChild(s, "w:cols", e, SECT));
}
const mark = (xml: string, as: string | null) => xmlText(withAttrs(xml ? parseBit(xml) : el("w:sectPr"), { "w:rsidSect": as }));
const mineOf = (xml: string) => [MINE, ADDED].find((k) => !!xml && attr(parseBit(xml), "w:rsidSect") === k) ?? null;
/** 只有第一塊才有的：從哪裡開始、首頁不同、頁碼重新開始 */
function follow(xml: string): string {
  let s = xml ? parseBit(xml) : el("w:sectPr");
  for (const k of ["w:titlePg", "w:pgNumType"]) s = setChild(s, k, null);
  return xmlText(setChild(s, "w:type", el("w:type", { "w:val": "continuous" }), SECT));
}
/** 除了欄和「只有第一塊才有的」之外的設定 */
function rest(xml: string): string {
  let s = xml ? parseBit(xml) : el("w:sectPr");
  for (const k of ["w:titlePg", "w:pgNumType", "w:type", "w:cols"]) s = setChild(s, k, null);
  return xmlText(withKids(withAttrs(s, Object.fromEntries(Object.keys(s.attrs).map((k) => [k, null]))), s.kids));
}
const alike = (a: Sect, b: Sect) => rest(a.xml) === rest(b.xml) && a.cols.n === b.cols.n && a.cols.uneven === b.cols.uneven && !a.cols.uneven && (a.cols.n === 1 || (a.cols.space === b.cols.space && a.cols.sep === b.cols.sep));

const pprWith = (ppr: string | null, xml: string | null) => {
  const e = setChild(ppr ? parseBit(ppr) : el("w:pPr"), "w:sectPr", xml ? parseBit(xml) : null, PPR_ORDER);
  return e.kids.length || Object.keys(e.attrs).length ? xmlText(e) : null;
};
/** 把 n 的分節記號放進 ppr（沒有就是 ppr 自己） */
export const keepSect = (n: PMNode, ppr: string | null = null) => (hasSect(n) ? pprWith(ppr, sectXml(n)) : ppr);
const put = (tr: Transaction, at: number, xml: string | null) => {
  if (at < 0) tr.setDocAttribute("tail", xml ?? "");
  else tr.setNodeAttribute(at, "ppr", pprWith(tr.doc.nodeAt(at)!.attrs.ppr as string | null, xml));
};

/** 在第 i 個區塊後面分節，同一頁接著排。reuse：後面空的段落可以拿來放（不是選到的） */
function splitAfter(tr: Transaction, i: number, reuse: boolean) {
  const blocks = blocksOf(tr.doc);
  const b = blocks[i];
  if (!b || i >= blocks.length - 1 || hasSect(b.n)) return;
  const s = sectsOf(tr.doc, blocks).find((x) => i >= x.from && i < x.to)!;
  const next = blocks[i + 1];
  const spare = reuse && b.n.type.name !== "paragraph" && next.row === b.row && next.n.type.name === "paragraph" && !next.n.content.size;
  // 表格後面空的段落已經有分節：就是這裡
  if (spare && hasSect(next.n)) return;
  const { paragraph } = tr.doc.type.schema.nodes;
  // 後面的先寫，位置才不會跑掉
  put(tr, s.at, follow(s.xml));
  const xml = mark(s.xml, MINE);
  if (b.n.type.name === "paragraph") put(tr, b.pos, xml);
  // 表格不能放分節：放在後面空的段落上，沒有就加一個
  else if (spare && i + 1 < blocks.length - 1) put(tr, next.pos, xml);
  else tr.insert(b.pos + b.n.nodeSize, paragraph.create({ ppr: pprWith(null, mark(s.xml, ADDED)) }));
}

export function changeCols(state: EditorState, where: Where, c: ColsChange): Transaction {
  const tr = state.tr.setMeta(PLAIN, true);
  let hit: (s: Sect, i: number) => boolean = () => true;
  if (where !== "all" && "sect" in where) hit = (_, i) => i === where.sect;
  else if (where !== "all") {
    const blocks = blocksOf(tr.doc);
    const [a, z] = covered(blocks, where.from, where.to);
    if (z < a) return tr;
    const first = blocks[a].pos;
    const last = blocks[z].pos;
    splitAfter(tr, z, true);
    if (a) splitAfter(tr, a - 1, false);
    const [p, q] = [tr.mapping.map(first, 1), tr.mapping.map(last, 1)];
    const now = blocksOf(tr.doc);
    hit = (s) => s.from <= now.findIndex((b) => b.pos === q) && s.to > now.findIndex((b) => b.pos === p);
  }
  sectsOf(tr.doc).forEach((s, i) => {
    if (hit(s, i)) put(tr, s.at, withCols(s.xml, c));
  });
  // 自己加的分節，前後變得一樣就拿掉
  for (;;) {
    const list = sectsOf(tr.doc);
    const i = list.findIndex((s, k) => list[k + 1]?.cont && mineOf(s.xml) && alike(s, list[k + 1]));
    if (i < 0) break;
    put(tr, list[i + 1].at, mark(list[i].xml, mineOf(list[i + 1].xml)));
    const { at, xml } = list[i];
    put(tr, at, null);
    const n = tr.doc.nodeAt(at)!;
    if (mineOf(xml) === ADDED && !n.content.size && !n.attrs.ppr) tr.delete(at, at + n.nodeSize);
  }
  const { from, to } = state.selection;
  const map = (p: number, side: number) => tr.mapping.map(p, side);
  if (state.selection instanceof TextSelection) tr.setSelection(TextSelection.create(tr.doc, map(from, 1), map(to, -1)));
  return tr;
}

/** 第 k 列的後面是不是換了一張紙（不是同一頁接著排的分節） */
export function endsPaper(doc: PMNode, k: number): boolean {
  const blocks = blocksOf(doc);
  const list = sectsOf(doc, blocks);
  return list.some((s, i) => i < list.length - 1 && blocks[s.to - 1].row === k && !list[i + 1].cont);
}
