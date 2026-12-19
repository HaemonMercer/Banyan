// Word 的文獻引用（Design/office-spec.md「文獻引用」）：讀寫檔案裡的功能變數、插入與修改、跟著重排。
// 存的格式和 Zotero 的 Word 外掛一樣：引用是 ADDIN ZOTERO_ITEM，參考文獻是 ADDIN ZOTERO_BIBL，格式寫在檔案的自訂屬性。
// 編輯器裡，引用是一個 cite 節點；參考文獻是連在一起、bib 不是 null 的幾個段落。
import { isHistoryTransaction } from "@tiptap/pm/history";
import { Slice, type Mark, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { findDup, normalize, stdTitles, type Csl } from "../../refs/csl";
import { citer, isStyle, loadCiter, segText, STYLES, type CiteItem, type CiteStyle, type Seg } from "../../refs/cite/engine";
import { attr, child, el, els, esc, isEl, parseBit, textOf, withKids, type El, type Xml } from "../xml";
import type { WordFile } from "./file";
import { PLAIN } from "./changes";
import { hasSect } from "./write";
import { keepSect } from "./cols";
import { rprOf, segsIn } from "./schema";
import { changeRun, type Styles } from "./styles";

// ---------- 檔案裡的寫法 ----------

/** 引用裡的一篇（CSL_CITATION 的 citationItems） */
export interface Item {
  id: string | number;
  uris?: string[];
  itemData?: Record<string, unknown>;
  locator?: string;
  label?: string;
  prefix?: string;
  suffix?: string;
  "suppress-author"?: boolean;
}
export interface Cite {
  citationID: string;
  properties?: Record<string, unknown>;
  citationItems: Item[];
  schema?: string;
}
export const citeOf = (n: PMNode) => JSON.parse(n.attrs.data as string) as Cite;
export const keyOf = (x: Item) => x.uris?.[0] ?? String(x.id);

const CITE = /^\s*ADDIN ZOTERO_ITEM CSL_CITATION\s+/;
const BIB = /^\s*ADDIN ZOTERO_BIBL\b/;
export const BIB_CODE = ' ADDIN ZOTERO_BIBL {"uncited":[],"omitted":[],"custom":[]} CSL_BIBLIOGRAPHY ';

const run = (rpr: string | null, body: string) => `<w:r>${rpr ?? ""}${body}</w:r>`;
const mark = (rpr: string | null, type: string) => run(rpr, `<w:fldChar w:fldCharType="${type}"/>`);
export const fieldStart = (code: string, rpr: string | null, cut = false) => `${mark(rpr, "begin")}${run(rpr, `<w:${cut ? "delInstrText" : "instrText"} xml:space="preserve">${esc(code)}</w:${cut ? "delInstrText" : "instrText"}>`)}${mark(rpr, "separate")}`;
export const fieldEnd = (rpr: string | null) => mark(rpr, "end");

/** 一小段字的格式；疊在原本的格式上 */
const segRpr = (styles: Styles | null, rpr: string | null, s: Seg) => {
  const out = styles && (s.b || s.i) ? changeRun(styles, rpr, { ...(s.b && { b: true }), ...(s.i && { i: true }) }) : rpr;
  if (!s.sup) return out;
  const e = out ? parseBit(out) : el("w:rPr");
  return rawOf(withKids(e, [...e.kids.filter((k) => !isEl(k) || k.name !== "w:vertAlign"), el("w:vertAlign", { "w:val": "superscript" })]));
};
const rawOf = (e: El): string => `<${e.name}${Object.entries(e.attrs).map(([k, v]) => ` ${k}="${esc(v).replace(/"/g, "&quot;")}"`).join("")}>${e.kids.map((k) => (isEl(k) ? (k.raw ?? rawOf(k)) : esc(k))).join("")}</${e.name}>`;

export function citeXml(styles: Styles | null, n: PMNode, rpr: string | null, cut: boolean): string {
  const segs = segsIn(n);
  const c = citeOf(n);
  const text = segText(segs);
  const code = ` ADDIN ZOTERO_ITEM CSL_CITATION ${JSON.stringify({ ...c, properties: { noteIndex: 0, ...c.properties, formattedCitation: text, plainCitation: text } })} `;
  const t = cut ? "delText" : "t";
  return `${fieldStart(code, rpr, cut)}${segs.map((s) => run(segRpr(styles, rpr, s), `<w:${t} xml:space="preserve">${esc(s.t)}</w:${t}>`)).join("")}${fieldEnd(rpr)}`;
}

/** 一段裡面的引用：從功能變數的開頭到結尾合成一個節點。看不懂的照原樣 */
export function collapse(schema: Schema, styles: Styles, list: PMNode[]): PMNode[] {
  if (!list.some((n) => n.attrs.kind === "instr")) return list;
  const out: PMNode[] = [];
  const around = (n: PMNode) => n.marks.filter((m) => m.type.name !== "r");
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    const node = n.attrs.kind === "fld-begin" ? read(i) : null;
    if (!node) {
      out.push(n);
      continue;
    }
    out.push(node[0]);
    i = node[1];
  }
  return out;

  function read(i: number): [PMNode, number] | null {
    const outer = around(list[i]);
    let code = "";
    let body = false;
    const words: PMNode[] = [];
    for (let k = i + 1; k < list.length; k++) {
      const n = list[k];
      const m = around(n);
      if (m.length !== outer.length || m.some((x, j) => !x.eq(outer[j]))) return null;
      if (n.attrs.kind === "instr" && !body) code += textOf(parseBit(n.attrs.xml as string));
      else if (n.attrs.kind === "fld-separate") body = true;
      else if (n.attrs.kind === "fld-end") {
        const data = parseCite(code);
        if (!data) return null;
        const rpr = rprOf((words[0] ?? list[i]).marks);
        const base = styles.runOf(rpr);
        const segs = words.map((w): Seg => {
          const r = styles.runOf(rprOf(w.marks));
          return { t: w.text!, ...(r.b && !base.b && { b: true }), ...(r.i && !base.i && { i: true }) };
        });
        const marks = (words[0] ?? list[i]).marks;
        return [schema.nodes.cite.create({ data: JSON.stringify(data), segs: JSON.stringify(segs) }, undefined, marks), k];
      } else if (n.isText && body) words.push(n);
      else return null;
    }
    return null;
  }
}

function parseCite(code: string): Cite | null {
  if (!CITE.test(code)) return null;
  try {
    const c = JSON.parse(code.replace(CITE, "").trim()) as Cite;
    return Array.isArray(c.citationItems) && c.citationItems.length && c.citationItems.every((x) => x.itemData) ? { ...c, citationID: String(c.citationID ?? newId()) } : null;
  } catch {
    return null;
  }
}

export interface Bib {
  code: string;
  /** 拿掉功能變數標記的內容 */
  kids: El[];
}
/** 參考文獻的清單在哪幾段；頭尾和別的東西混在一起的不認，照原樣留著 */
export function bibRange(list: El[]): Map<El, Bib> {
  const out = new Map<El, Bib>();
  const kinds = (p: El) => els(p).flatMap((r, i) => (r.name === "w:r" ? els(r).filter((k) => k.name === "w:fldChar" || k.name === "w:instrText").map((k) => ({ i, type: k.name === "w:fldChar" ? attr(k, "w:fldCharType") : "instr", text: textOf(k) })) : []));
  const bare = (p: El, from: number, to: number) => els(p).filter((_, i) => i < from || i > to);
  const isWord = (k: El) => k.name === "w:r" && els(k).some((x) => !["w:rPr", "w:fldChar", "w:instrText", "w:lastRenderedPageBreak"].includes(x.name));
  for (let a = 0; a < list.length; a++) {
    if (list[a].name !== "w:p") continue;
    const marks = kinds(list[a]);
    const code = marks.filter((m) => m.type === "instr").map((m) => m.text).join("");
    const [b, s] = [marks.findIndex((m) => m.type === "begin"), marks.findIndex((m) => m.type === "separate")];
    if (!BIB.test(code) || b !== 0 || s < 0) continue;
    const [from, to] = [marks[0].i, marks[s].i];
    const kids = els(list[a]);
    // 前面有字、標記和字放在同一個 run：不認
    if (kids.slice(0, from).some(isWord) || kids.slice(from, to + 1).some(isWord)) continue;
    const found: [El, Bib][] = [];
    for (let z = a; z < list.length; z++) {
      const p = list[z];
      if (p.name !== "w:p") break;
      const own = z === a ? marks.slice(s + 1) : kinds(p);
      if (own.some((m) => m.type !== "end") || own.length > 1) break;
      const end = own[0];
      const all = els(p);
      if (end && (all.slice(end.i + 1).some(isWord) || isWord(all[end.i]))) break;
      let left = z === a ? bare(p, from, to) : all;
      if (end) left = left.filter((k) => k !== all[end.i]);
      found.push([p, { code, kids: left }]);
      if (end) {
        found.forEach(([k, v]) => out.set(k, v));
        a = z;
        break;
      }
      if (child(child(p, "w:pPr"), "w:sectPr")) break;
    }
  }
  return out;
}

// ---------- 檔案的引用格式 ----------

const ZOTERO = "http://www.zotero.org/styles/";
const ORDER = "citationOrder";
const props = (x: Xml | null) => els(x?.root, "property");
const pref = (x: Xml | null) =>
  props(x)
    .filter((p) => /^ZOTERO_PREF_\d+$/.test(attr(p, "name") ?? ""))
    .sort((a, b) => Number(attr(a, "name")!.slice(12)) - Number(attr(b, "name")!.slice(12)))
    .map((p) => textOf(els(p)[0] ?? p))
    .join("");

/** 檔案用哪一種格式；不在 STYLES 裡的前面加 x:。沒有引用過是空的 */
export function prefsOf(x: Xml | null, doc: PMNode): string {
  const id = /<style\b[^>]*\bid="([^"]*)"/.exec(pref(x))?.[1];
  const own = STYLES.find((s) => id === ZOTERO + s.csl)?.id;
  if (own && own !== "apa") return own;
  if (own) return props(x).some((p) => attr(p, "name") === ORDER && textOf(p).trim() === "zh-first") ? "apa-zh" : "apa";
  return id || citesIn(doc).length ? `x:${id ?? ""}` : "";
}

/** 寫回自訂屬性：Zotero 的設定一格最多 255 個字，分開存 */
export function withPrefs(x: Xml | null, style: string): Xml {
  const root = x?.root ?? el("Properties", { xmlns: "http://schemas.openxmlformats.org/officeDocument/2006/custom-properties", "xmlns:vt": "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes" });
  const old = pref(x);
  const tag = `<style id="${ZOTERO}${STYLES.find((s) => s.id === style)?.csl}" locale="en-US" hasBibliography="1" bibliographyStyleHasBeenSet="1"/>`;
  const data = !isStyle(style) ? old : /<style\b[^>]*\/>/.test(old) ? old.replace(/<style\b[^>]*\/>/, tag) : `<data data-version="3" zotero-version="7.0.0"><session id="${newId()}"/>${tag}<prefs><pref name="fieldType" value="Field"/></prefs></data>`;
  const keep = els(root).filter((p) => !/^ZOTERO_PREF_\d+$/.test(attr(p, "name") ?? "") && attr(p, "name") !== ORDER);
  let pid = keep.reduce((n, p) => Math.max(n, Number(attr(p, "pid")) || 1), 1);
  const add = (name: string, v: string) => keep.push(el("property", { fmtid: "{D5CDD505-2E9C-101B-9397-08002B2CF9AE}", pid: String(++pid), name }, [el("vt:lpwstr", {}, [v])]));
  (data.match(/[\s\S]{1,255}/g) ?? []).forEach((s, i) => add(`ZOTERO_PREF_${i + 1}`, s));
  if (style === "apa-zh") add(ORDER, "zh-first");
  return { head: x?.head ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', root: withKids(root, keep) };
}

// ---------- 文獻庫 → 引用 ----------

const ALPHABET = "23456789ABCDEFGHIJKLMNPQRSTUVWXYZ";
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => ALPHABET[n % ALPHABET.length]).join("");
/** 排版用不到的不存進檔案：筆記、摘要、引用鍵 */
const PRIVATE = ["abstract", "note", "citation-key"];
const dataOf = (id: string, c: Csl) => ({ id, ...Object.fromEntries(Object.entries(stdTitles(c)).filter(([k, v]) => !PRIVATE.includes(k) && v !== undefined)) });

/** Zotero 認文獻的代號：照卡片的 id 算，同一篇永遠一樣 */
function uriOf(cardId: string): string {
  let [a, b] = [0x811c9dc5, 0x1000193];
  for (const ch of cardId) {
    a = Math.imul(a ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
    b = (Math.imul(b, 31) + ch.codePointAt(0)!) >>> 0;
  }
  const part = (n: number) => Array.from({ length: 4 }, (_, i) => ALPHABET[(n >>> (i * 8)) % 33]).join("");
  return `http://zotero.org/users/local/${part(b)}${part(a ^ b)}/items/${part(a)}${part(b)}`;
}
/** 文獻庫的一篇 */
export const itemOf = (cardId: string, c: Csl): Item => ({ id: cardId, uris: [uriOf(cardId)], itemData: dataOf(cardId, c) });
/** Banyan 放進去的（不是別人用 Zotero 插入的） */
export const isOurs = (x: Item) => keyOf(x) === uriOf(String(x.id));
export const cslOf = (x: Item): Csl => normalize(x.itemData ?? {});

/** 文獻庫的一張卡片；merged 是合併到它身上的那幾張 */
export interface LibRef {
  id: string;
  ref?: Csl;
  merged?: string[];
}
/** 這一篇是文獻庫的哪一張卡片 */
export function cardOf(x: Item, refs: LibRef[]): string | null {
  const id = String(x.id);
  const own = refs.find((r) => r.id === id) ?? refs.find((r) => r.merged?.includes(id));
  if (own) return own.id;
  const at = findDup(cslOf(x), refs, (r) => r.ref)?.at;
  return at === undefined ? null : refs[at].id;
}
/** 檔案裡存的和文獻庫現在的不一樣 */
export const stale = (x: Item, c: Csl) => {
  const flat = (o: object) => JSON.stringify(Object.entries(o).filter(([k]) => k !== "id" && !PRIVATE.includes(k)).sort(([a], [b]) => (a < b ? -1 : 1)));
  return flat(cslOf(x)) !== flat(normalize(dataOf("", c)));
};

// ---------- 文件裡的引用 ----------

export interface At {
  node: PMNode;
  pos: number;
}
const isDel = (n: PMNode) => n.marks.some((m) => m.type.name === "del");
const seen = new WeakMap<PMNode, { cites: At[]; bibs: At[][] }>();
/** 引用（修訂裡刪掉的不算）和參考文獻的清單 */
function scan(doc: PMNode): { cites: At[]; bibs: At[][] } {
  const had = seen.get(doc);
  if (had) return had;
  const cites: At[] = [];
  const bibs: At[][] = [];
  let end = -1;
  doc.descendants((node, pos) => {
    if (node.type.name === "frame") return false;
    if (node.type.name === "cite" && !isDel(node)) cites.push({ node, pos });
    if (node.type.name !== "paragraph" || node.attrs.bib === null) return;
    if (pos === end) bibs[bibs.length - 1].push({ node, pos });
    else bibs.push([{ node, pos }]);
    end = pos + node.nodeSize;
    return false;
  });
  const out = { cites, bibs };
  seen.set(doc, out);
  return out;
}
export const citesIn = (doc: PMNode) => scan(doc).cites;
/** 參考文獻的範圍 */
export const bibAt = (doc: PMNode): { from: number; to: number } | null => {
  const g = scan(doc).bibs[0];
  const last = g?.[g.length - 1];
  return last ? { from: g[0].pos, to: last.pos + last.node.nodeSize } : null;
};
/** 選取的範圍整個在參考文獻裡 */
export const inBib = ({ doc, selection: s }: EditorState) => {
  const b = bibAt(doc);
  return !!b && s.from >= b.from && s.to <= b.to;
};
/** 照 id 找引用（改過、搬過之後位置會變） */
export const findCite = (doc: PMNode, id: string) => citesIn(doc).find((c) => citeOf(c.node).citationID === id) ?? null;

const toItem = (x: Item): CiteItem => ({ key: keyOf(x), csl: cslOf(x), locator: x.locator || undefined, label: x.label, prefix: x.prefix?.trim() || undefined, suffix: x.suffix || undefined, yearOnly: !!x["suppress-author"] });

/** 頁碼欄打的字：拿掉「頁」「p.」 */
export const cleanPage = (s: string) => s.trim().replace(/^(pp?\.|頁|第)\s*/i, "").replace(/\s*頁$/, "").replace(/[－–—~～]/g, "-");

// ---------- 插入、修改 ----------

const fresh = (items: Item[]): Cite => ({ citationID: newId(), properties: { noteIndex: 0 }, citationItems: items, schema: "https://github.com/citation-style-language/schema/raw/master/csl-citation.json" });

/** 選好的文獻放進 from 到 to 的位置 */
export function insertCite(state: EditorState, from: number, to: number, items: Item[]): Transaction {
  const marks = state.doc.resolve(from).marks().filter((m: Mark) => ["r", "ins"].includes(m.type.name));
  const tr = state.tr.replaceWith(from, to, state.schema.nodes.cite.create({ data: JSON.stringify(fresh(items)) }, undefined, marks));
  if (!state.doc.attrs.cite) tr.setDocAttribute("cite", "apa");
  return tr.setSelection(TextSelection.create(tr.doc, from + 1)).scrollIntoView();
}

/** 改一個引用裡的文獻；沒有剩下的就整個刪掉 */
export function editCite(state: EditorState, id: string, items: Item[]): Transaction | null {
  const at = findCite(state.doc, id);
  if (!at) return null;
  const { node, pos } = at;
  if (!items.length) return state.tr.delete(pos, pos + 1);
  const data = JSON.stringify({ ...citeOf(node), citationItems: items });
  // 追蹤修訂：刪掉舊的、加上新的，才看得出改了什麼
  if (state.doc.attrs.track) return state.tr.replaceWith(pos, pos + 1, node.type.create({ ...node.attrs, data }, undefined, node.marks));
  return state.tr.setNodeAttribute(pos, "data", data);
}

/** 文獻庫的資料改了：這一篇（keyOf）在檔案裡的每一個地方一起換 */
export function refreshItem(state: EditorState, id: string, c: Csl): Transaction | null {
  const tr = state.tr;
  for (const { node, pos } of citesIn(state.doc)) {
    const d = citeOf(node);
    if (!d.citationItems.some((x) => keyOf(x) === id && stale(x, c))) continue;
    tr.setNodeAttribute(pos, "data", JSON.stringify({ ...d, citationItems: d.citationItems.map((x) => (keyOf(x) === id ? { ...x, itemData: { ...dataOf(String(x.id), c), id: x.id } } : x)) }));
  }
  return tr.docChanged ? tr : null;
}

/** 和文獻庫現在的資料不一樣的：檔案裡的 key → 文獻庫的那一張。只看 Banyan 放的 */
export function staleIn(doc: PMNode, refs: LibRef[]): Map<string, LibRef> {
  const out = new Map<string, LibRef>();
  for (const { node } of citesIn(doc))
    for (const x of citeOf(node).citationItems) {
      if (out.has(keyOf(x)) || !isOurs(x)) continue;
      const card = refs.find((r) => r.id === cardOf(x, refs));
      if (card?.ref && stale(x, card.ref)) out.set(keyOf(x), card);
    }
  return out;
}
/** 全部換成文獻庫現在的資料；合併過的改指向留下的那一篇 */
export function refreshAll(state: EditorState, refs: LibRef[]): Transaction | null {
  const tr = state.tr;
  for (const { node, pos } of citesIn(state.doc)) {
    const d = citeOf(node);
    const next = d.citationItems.map((x) => {
      const card = isOurs(x) ? refs.find((r) => r.id === cardOf(x, refs)) : undefined;
      return card?.ref && (card.id !== String(x.id) || stale(x, card.ref)) ? { ...x, ...itemOf(card.id, card.ref) } : x;
    });
    if (next.some((x, i) => x !== d.citationItems[i])) tr.setNodeAttribute(pos, "data", JSON.stringify({ ...d, citationItems: next }));
  }
  return tr.docChanged ? tr : null;
}

/** 每一篇引用了幾處（卡片 id → 幾處）：記在媒體的資料裡，文獻的「被引用在」用 */
export function countCites(doc: PMNode): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { node } of citesIn(doc)) for (const id of new Set(citeOf(node).citationItems.filter(isOurs).map((x) => String(x.id)))) out[id] = (out[id] ?? 0) + 1;
  return out;
}

/** 插入參考文獻；已經有了就跳過去 */
export function insertBib(f: WordFile): Command {
  return (state, dispatch) => {
    const had = bibAt(state.doc);
    if (had) {
      dispatch?.(state.tr.setSelection(Selection.near(state.doc.resolve(had.from + 1))).scrollIntoView());
      return true;
    }
    const { $from } = state.selection;
    if ($from.depth !== 2 || $from.parent.type.name !== "paragraph") return false; // 表格裡不放
    if (!dispatch) return true;
    const { paragraph } = state.schema.nodes;
    const { styles } = f.look;
    const s = $from.node(1);
    const k = $from.index(1);
    const empty = !$from.parent.content.size;
    let above = empty ? k - 1 : k;
    while (above >= 0 && s.child(above).type.name === "paragraph" && !s.child(above).content.size) above--;
    const titled = above >= 0 && s.child(above).type.name === "paragraph" && styles.heading(s.child(above).attrs.ppr) > 0;
    const h1 = styles.headingId(1);
    const head = titled ? [] : [paragraph.create({ ppr: h1 ? `<w:pPr><w:pStyle w:val="${h1}"/></w:pPr>` : null }, state.schema.text("參考文獻"))];
    const list = paragraph.create({ ppr: bibPpr(styles), bib: BIB_CODE });
    const tr = state.tr.setMeta(PLAIN, true);
    // 後面一定留一段可以打字；分節的記號留在最後一段上
    const last = k === s.childCount - 1;
    const at = empty ? $from.before() : $from.after();
    if (!empty && hasSect($from.parent)) return false;
    tr.insert(at, [...head, list]);
    if (!empty && last) tr.insert(at + [...head, list].reduce((n, x) => n + x.nodeSize, 0), paragraph.create());
    if (!state.doc.attrs.cite) tr.setDocAttribute("cite", "apa");
    const after = at + [...head, list].reduce((n, x) => n + x.nodeSize, 0);
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1))).scrollIntoView());
    return true;
  };
}
/** 檔案的「書目」樣式；沒有就自己凸排 */
const bibPpr = (s: Styles) => {
  const id = [...s.list].find(([, x]) => /^(bibliography|書目|參考文獻)$/i.test(x.name ?? ""))?.[0];
  return id ? `<w:pPr><w:pStyle w:val="${id}"/></w:pPr>` : '<w:pPr><w:ind w:left="480" w:hanging="480"/></w:pPr>';
};

/** 參考文獻變成一般文字 */
export function freeBib(state: EditorState): Transaction {
  const tr = state.tr.setMeta(PLAIN, true);
  scan(state.doc).bibs[0]?.forEach(({ pos }) => tr.setNodeAttribute(pos, "bib", null));
  return tr;
}

/** ⌫、⌦：引用先選起來，再按一次才刪掉；參考文獻選了整份就一起刪 */
export const eraseCite = (dir: -1 | 1): Command => (state, dispatch) => {
  const { selection: s } = state;
  const bib = bibAt(state.doc);
  if (bib && s.from >= bib.from && s.to <= bib.to && !(s instanceof NodeSelection)) {
    if (s.empty) return true;
    if (s.from > bib.from + 1 || s.to < bib.to - 1) return true;
    const $a = state.doc.resolve(bib.from);
    const tail = state.doc.resolve(bib.to).nodeBefore!;
    const { paragraph } = state.schema.nodes;
    // 前後都沒有別的段落、或有分節的記號：留一段空的
    const keep = hasSect(tail) || $a.parent.content.size === bib.to - bib.from;
    const tr = state.tr.setMeta(PLAIN, true);
    dispatch?.(keep ? tr.replaceWith(bib.from, bib.to, paragraph.create({ ppr: keepSect(tail) })) : tr.delete(bib.from, bib.to));
    return true;
  }
  if (!s.empty) return false;
  const n = dir < 0 ? s.$from.nodeBefore : s.$from.nodeAfter;
  if (n?.type.name !== "cite" || isDel(n)) return false;
  dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, dir < 0 ? s.from - 1 : s.from)));
  return true;
};

// ---------- 跟著重排 ----------

const key = new PluginKey<DecorationSet>("wdCite");
const REDO = "wdCiteRedo";

/** 會影響排版的東西 */
const sign = (doc: PMNode) => {
  const { cites, bibs } = scan(doc);
  return cites.length || bibs.length ? JSON.stringify([doc.attrs.cite, cites.map((c) => c.node.attrs.data), bibs.length]) : "";
};
const bibText = (doc: PMNode) => scan(doc).bibs.map((g) => g.map((p) => p.node.textContent).join("\n"));

/** 引用和參考文獻照現在的內容重排；沒有要改的是 null */
export function relay(state: EditorState, f: WordFile, old?: PMNode): Transaction | null {
  const tr = state.tr;
  const { cites, bibs } = scan(state.doc);
  const style = state.doc.attrs.cite as string;
  // 貼上的引用代號會重複：後面的換新的
  const ids = new Set<string>();
  const data = cites.map(({ node, pos }) => {
    let c = citeOf(node);
    if (ids.has(c.citationID)) tr.setNodeAttribute(pos, "data", JSON.stringify((c = { ...c, citationID: newId() })));
    ids.add(c.citationID);
    return c;
  });
  // 一份檔案一個清單：被切成兩半的丟掉後半（前面的會重新列出全部）；貼上的另一份變成一般文字
  const was = old ? scan(old).bibs : [];
  const split = was.length === 1 && was[0].length >= bibs.reduce((n, g) => n + g.length, 0);
  for (const g of bibs.slice(1).reverse())
    for (const { node, pos } of [...g].reverse())
      if (split && !hasSect(node)) tr.delete(pos, pos + node.nodeSize);
      else tr.setNodeAttribute(pos, "bib", null);
  const g = bibs[0];
  // 選了整份刪掉，編輯器會留一段空的：也是刪掉
  const wiped = !!g && g.length === 1 && !g[0].node.content.size && !!old && bibText(old).some(Boolean) && cites.length > 0;
  if (wiped) tr.setNodeMarkup(g[0].pos, undefined, { ...g[0].node.attrs, bib: null, ppr: keepSect(g[0].node) });
  const c = citer(style);
  if (!c || !isStyle(style)) return tr.docChanged ? tr : null;

  const laid = c.lay(style as CiteStyle, data.map((d) => d.citationItems.map(toItem)));
  cites.forEach(({ node, pos }, i) => {
    const segs = JSON.stringify(laid.cites[i]);
    if (segs !== node.attrs.segs) tr.setNodeAttribute(pos, "segs", segs);
  });
  if (g && !wiped) {
    const want = laid.bib.map((b) => b.segs);
    const { styles } = f.look;
    const flat = (n: PMNode) => {
      const out: Seg[] = [];
      n.forEach((k) => {
        const r = styles.runOf(rprOf(k.marks));
        const last = out[out.length - 1];
        const s: Seg = { t: k.type.name === "tab" ? "\t" : (k.text ?? ""), ...(r.b && { b: true }), ...(r.i && { i: true }) };
        if (last && !last.b === !s.b && !last.i === !s.i) last.t += s.t;
        else out.push(s);
      });
      return JSON.stringify(out.map((s) => [s.t, !!s.b, !!s.i]));
    };
    const rows = want.length ? want : [[]];
    if (rows.length !== g.length || rows.some((r, i) => flat(g[i].node) !== JSON.stringify(r.map((s) => [s.t, !!s.b, !!s.i])))) {
      const { paragraph } = state.schema.nodes;
      const first = g[0].node;
      const last = g[g.length - 1].node;
      const base = rprOf(first.firstChild?.marks ?? []);
      const plainRpr = base && changeBack(base);
      const ppr = hasSect(first) ? bibPpr(styles) : (first.attrs.ppr as string | null);
      const nodes = rows.map((r, i) => {
        const text = r.flatMap((s) => {
          const rpr = segRpr(styles, plainRpr, s);
          const marks = rpr ? [state.schema.marks.r.create({ rpr })] : [];
          return s.t.split(/(\t)/).filter(Boolean).map((t) => (t === "\t" ? state.schema.nodes.tab.create(null, undefined, marks) : state.schema.text(t, marks)));
        });
        return paragraph.create({ ppr: i === rows.length - 1 ? keepSect(last, ppr) : ppr, bib: first.attrs.bib }, text);
      });
      // 前後一樣的段落不動，畫面才不會閃
      let a = 0;
      while (a < nodes.length - 1 && a < g.length - 1 && nodes[a].content.eq(g[a].node.content) && nodes[a].attrs.ppr === g[a].node.attrs.ppr) a++;
      const end = g[g.length - 1].pos + last.nodeSize;
      tr.replaceWith(tr.mapping.map(g[a].pos), tr.mapping.map(end), nodes.slice(a));
    }
  }
  return tr.docChanged ? tr : null;
}
/** 拿掉第一段字自己的粗斜體 */
const changeBack = (rpr: string) => {
  const e = parseBit(rpr);
  const kids = e.kids.filter((k) => !isEl(k) || !["w:b", "w:bCs", "w:i", "w:iCs", "w:vertAlign"].includes(k.name));
  return kids.length ? rawOf(withKids(e, kids)) : null;
};

export const citePlugin = (f: WordFile) =>
  new Plugin<DecorationSet>({
    key,
    state: {
      init: (_, s) => deco(s),
      apply: (_, __, ___, s) => deco(s),
    },
    props: {
      decorations: (s) => key.getState(s),
      // 清單裡不能打字；Enter 到清單後面開一段
      handleTextInput: (v) => inBib(v.state),
      // 選整份剪下：貼上時整段整段貼，不會併進別的段落
      transformCopied: (s, v) => (inBib(v.state) ? new Slice(s.content, 0, 0) : s),
      handlePaste: (v) => inBib(v.state),
      handleKeyDown: (v, e) => {
        if (!inBib(v.state) || !["Enter", "Tab"].includes(e.key)) return false;
        const { to } = bibAt(v.state.doc)!;
        if (e.key === "Enter" && !hasSect(v.state.doc.resolve(to).nodeBefore!)) {
          const tr = v.state.tr.insert(to, v.state.schema.nodes.paragraph.create());
          v.dispatch(tr.setSelection(TextSelection.create(tr.doc, to + 1)).scrollIntoView());
        }
        return true;
      },
    },
    appendTransaction: (trs, old, now) => {
      if (trs.some((t) => t.getMeta(REDO))) return relay(now, f);
      if (!trs.some((t) => t.docChanged) || trs.some(isHistoryTransaction) || old.doc.eq(now.doc)) return null;
      const was = sign(old.doc);
      const is = sign(now.doc);
      if (!is || (was === is && bibText(old.doc).join("\f") === bibText(now.doc).join("\f"))) return null;
      return relay(now, f, old.doc);
    },
    // 排版的程式還沒載入：載好再排一次
    view: (v) => {
      const start = sign(v.state.doc);
      const want = () => {
        const style = v.state.doc.attrs.cite as string;
        if (!isStyle(style) || citer(style) || sign(v.state.doc) === start) return;
        void loadCiter(style).then(
          () => !v.isDestroyed && v.dispatch(v.state.tr.setMeta(REDO, true).setMeta("addToHistory", false)),
          () => {},
        );
      };
      return { update: want };
    },
  });

/** 還沒有引用的清單放一行提示（不寫進檔案） */
function deco(s: EditorState): DecorationSet {
  const g = scan(s.doc).bibs[0];
  if (g?.length !== 1 || g[0].node.content.size) return DecorationSet.empty;
  return DecorationSet.create(s.doc, [Decoration.node(g[0].pos, g[0].pos + g[0].node.nodeSize, { class: "none" })]);
}
