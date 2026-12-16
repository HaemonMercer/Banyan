// Word 的修訂：追蹤自己的修改，列出來、接受、拒絕。
// 新增、刪除的字是文字上的標記（ins、del）；段落記號、段落格式、文字格式的修訂照 Word 的寫法存在 ppr、rpr 裡；
// 整列的在表格列的 pr 裡。所以存檔和復原都不用另外處理。
import { Fragment, Mark, Slice, type MarkType, type Node as PMNode } from "@tiptap/pm/model";
import { isHistoryTransaction } from "@tiptap/pm/history";
import { NodeSelection, Plugin, Selection, TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import { removeRow, TableMap } from "@tiptap/pm/tables";
import { AddMarkStep, AttrStep, RemoveMarkStep, ReplaceAroundStep, ReplaceStep } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { child, el, els, isEl, parseBit, setChild, withKids, xmlText, type El } from "../xml";
import { leafText, rprOf } from "./schema";
import { PPR_ORDER, RPR_ORDER, type Styles } from "./styles";

/** 不追蹤這個動作：接受、拒絕、加註解 */
export const PLAIN = "wdPlain";
type Attrs = Record<string, string>;

/** Word 寫的是當地時間，後面的 Z 不算 */
export const timeOf = (s: string | undefined) => (s && Date.parse(s.replace(/Z$/, ""))) || 0;
const stamp = (by: string): Attrs => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return { "w:author": by, "w:date": `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00Z` };
};

// ---------- 段落、文字格式、表格列裡的修訂 ----------

const bits = new Map<string, El>();
const bit = (raw: string) => {
  let e = bits.get(raw);
  if (!e) {
    if (bits.size > 2000) bits.clear();
    bits.set(raw, (e = parseBit(raw)));
  }
  return e;
};
const text = (e: El | null | undefined) => (e && (e.kids.length || Object.keys(e.attrs).length) ? xmlText(e) : null);
const without = (e: El, ...names: string[]) => (e.kids.some((k) => isEl(k) && names.includes(k.name)) ? withKids(e, e.kids.filter((k) => !isEl(k) || !names.includes(k.name))) : e);

/** 段落記號、表格列的修訂 */
export interface Mk {
  ins: Attrs | null;
  del: Attrs | null;
}
const NONE: Mk = { ins: null, del: null };
const MARKS = ["w:ins", "w:del", "w:moveFrom", "w:moveTo"];
const mkOf = (e: El | undefined): Mk => ({ ins: (child(e, "w:ins") ?? child(e, "w:moveTo"))?.attrs ?? null, del: (child(e, "w:del") ?? child(e, "w:moveFrom"))?.attrs ?? null });
const mkEls = (m: Mk) => [m.ins && el("w:ins", m.ins), m.del && el("w:del", m.del)].filter((e): e is El => !!e);

export const paraMark = (ppr: string | null): Mk => (ppr && /<w:(ins|del|moveFrom|moveTo)\b/.test(ppr) ? mkOf(child(bit(ppr), "w:rPr")) : NONE);
export function withParaMark(ppr: string | null, m: Mk): string | null {
  const e = ppr ? bit(ppr) : el("w:pPr");
  const r = without(child(e, "w:rPr") ?? el("w:rPr"), ...MARKS);
  const next = withKids(r, [...mkEls(m), ...r.kids]);
  return text(setChild(e, "w:rPr", next.kids.length ? next : null, PPR_ORDER));
}
export const rowMark = (pr: string): Mk => (/<w:(ins|del)\b/.test(pr) ? mkOf(child(bit(`<x>${pr}</x>`), "w:trPr")) : NONE);
function withRowMark(pr: string, m: Mk): string {
  const all = els(pr ? bit(`<x>${pr}</x>`) : undefined);
  const tr = without(all.find((e) => e.name === "w:trPr") ?? el("w:trPr"), "w:ins", "w:del");
  const change = child(tr, "w:trPrChange");
  const next = withKids(tr, [...without(tr, "w:trPrChange").kids, ...mkEls(m), ...(change ? [change] : [])]);
  return [...all.filter((e) => e.name !== "w:trPr"), ...(next.kids.length ? [next] : [])].map(xmlText).join("");
}

/** 段落自己的格式，不含段落記號、分節和修訂 */
const core = (ppr: string | null) => (ppr ? text(without(bit(ppr), "w:rPr", "w:sectPr", "w:pPrChange")) : null);
const change = (raw: string | null, name: "w:pPrChange" | "w:rPrChange") => (raw?.includes(`<${name}`) ? child(bit(raw), name) : undefined);
const before = (c: El, name: "w:pPr" | "w:rPr") => text(child(c, name));
const dropChange = (raw: string | null, name: "w:pPrChange" | "w:rPrChange") => (change(raw, name) ? text(without(bit(raw!), name)) : raw);

/** 改了段落格式：記下原本的 */
function trackPpr(cur: string | null, next: string | null, by: string): string | null {
  const sect = next ? child(bit(next), "w:sectPr") : undefined;
  const old = change(cur, "w:pPrChange");
  const [a, b] = [core(cur), core(next)];
  const was = old ? before(old, "w:pPr") : a;
  const note = (b !== a && b !== was && paraMark(cur).ins?.["w:author"] !== by) || (b === a && old) ? (old ?? el("w:pPrChange", stamp(by), [a ? bit(a) : el("w:pPr")])) : null;
  let e = b ? bit(b) : el("w:pPr");
  e = setChild(e, "w:rPr", (cur && child(bit(cur), "w:rPr")) || null, PPR_ORDER);
  e = setChild(e, "w:sectPr", sect ?? null, PPR_ORDER);
  return text(setChild(e, "w:pPrChange", note, PPR_ORDER));
}
/** 改了文字格式：記下原本的 */
function trackRpr(cur: string | null, next: string | null, by: string): string | null {
  const old = change(cur, "w:rPrChange");
  const a = dropChange(cur, "w:rPrChange");
  const b = dropChange(next, "w:rPrChange");
  const was = old ? before(old, "w:rPr") : a;
  if (b === was) return b;
  return text(setChild(b ? bit(b) : el("w:rPr"), "w:rPrChange", old ?? el("w:rPrChange", stamp(by), [a ? bit(a) : el("w:rPr")]), RPR_ORDER));
}

// ---------- 標記 ----------

const openOf = (m: Mark) => JSON.parse(m.attrs.open as string) as Attrs;
const authorOf = (m: Mark | undefined) => (m ? openOf(m)["w:author"] : undefined);
const find = (n: PMNode, name: string) => n.marks.find((m) => m.type.name === name);
const make = (t: MarkType, by: string) => t.create({ open: JSON.stringify(stamp(by)) });
const hasSect = (n: PMNode) => ((n.attrs.ppr as string | null) ?? "").includes("<w:sectPr");
/** 儲存格、內容控制項的最後一段：段落記號不能刪 */
const isCellEnd = (parent: PMNode, i: number) => parent.type.name === "table_cell" && i === parent.childCount - 1;
const setPpr = (tr: Transaction, pos: number, ppr: string | null) => void (tr.doc.nodeAt(pos)!.attrs.ppr !== ppr && tr.setNodeAttribute(pos, "ppr", ppr));
const setRpr = (tr: Transaction, from: number, to: number, rpr: string | null) => {
  const { r } = tr.doc.type.schema.marks;
  if (rpr) tr.addMark(from, to, r.create({ rpr }));
  else tr.removeMark(from, to, r);
};

/** 兩段合成一段。keep：原本的段落格式用前面的還是後面的；空的那一段不算 */
function joinAt(tr: Transaction, pos: number, keep: "a" | "b", sure = false): boolean {
  const a = tr.doc.nodeAt(pos)!;
  const at = pos + a.nodeSize;
  const b = tr.doc.resolve(at).nodeAfter;
  if (b?.type.name !== "paragraph" || hasSect(a)) return false;
  const from = sure ? (keep === "a" ? a : b) : !a.content.size ? b : !b.content.size ? a : keep === "a" ? a : b;
  // 段落記號是後面那一段的
  const tail = b.attrs.ppr ? bit(b.attrs.ppr as string) : undefined;
  let e = from.attrs.ppr ? bit(from.attrs.ppr as string) : el("w:pPr");
  for (const k of ["w:rPr", "w:sectPr"]) e = setChild(e, k, child(tail, k) ?? null, PPR_ORDER);
  tr.join(at);
  setPpr(tr, pos, text(e));
  for (const k of ["pre", "post"]) if (b.attrs[k]) tr.setNodeAttribute(pos, k, `${a.attrs[k]}${b.attrs[k]}`);
  return true;
}

// ---------- 追蹤 ----------

/** 要刪掉的範圍：自己新增的真的刪掉，其他的標成刪除。回傳範圍現在的結尾。
 * into：範圍剛好到一段的結尾、而那個段落記號是自己加的，所以接進了下一段（結尾在段落裡面） */
function markDeleted(tr: Transaction, from: number, to: number, by: string, free: boolean): { end: number; into: boolean } {
  let into = false;
  const { del } = tr.doc.type.schema.marks;
  const ops: { pos: number; run(): void }[] = [];
  const mine = (m: Mk) => m.ins?.["w:author"] === by;
  const inside = (pos: number, n: PMNode) => pos >= from && pos + n.nodeSize <= to;
  tr.doc.nodesBetween(from, to, (n, pos, parent, i) => {
    // 目錄、看不懂的區塊不能記成修訂：留著
    if (n.type.name === "frame" || n.type.name === "opaque") return false;
    const cut = () => void ops.push({ pos, run: () => void tr.delete(pos, pos + n.nodeSize) });
    if (n.type.name === "table" && inside(pos, n)) {
      let all = true;
      n.forEach((r) => void (all &&= mine(rowMark(r.attrs.pr as string))));
      if (all) return cut(), false;
    }
    if (n.type.name === "table_row" && inside(pos, n)) {
      const m = rowMark(n.attrs.pr as string);
      if (!m.del) ops.push({ pos, run: () => void tr.setNodeAttribute(pos, "pr", withRowMark(n.attrs.pr as string, { ...m, del: stamp(by) })) });
    }
    if (n.type.name === "paragraph") {
      const end = pos + n.nodeSize - 1;
      if (end < from || end >= to || hasSect(n) || isCellEnd(parent!, i)) return true;
      const m = paraMark(n.attrs.ppr as string | null);
      if (mine(m)) {
        let all = true;
        n.forEach((k) => void (all &&= authorOf(find(k, "ins")) === by));
        if (pos >= from && all && parent!.childCount > 1) return cut(), false;
        if (end + 1 < to) ops.push({ pos: end, run: () => void joinAt(tr, pos, "b") });
        else if (free && pos >= from) ops.push({ pos: end, run: () => void (into = joinAt(tr, pos, "b")) });
      } else if (!m.del) ops.push({ pos: end, run: () => setPpr(tr, pos, withParaMark(tr.doc.nodeAt(pos)!.attrs.ppr as string | null, { ...m, del: stamp(by) })) });
      return true;
    }
    if (!n.isInline) return true;
    const a = Math.max(from, pos);
    const b = Math.min(to, pos + n.nodeSize);
    if (a >= b || find(n, "del")) return false;
    if (authorOf(find(n, "ins")) === by) ops.push({ pos: a, run: () => void tr.delete(a, b) });
    else ops.push({ pos: a, run: () => void tr.addMark(a, b, make(del, by)) });
    return false;
  });
  const at = tr.steps.length;
  ops.sort((a, b) => b.pos - a.pos).forEach((o) => o.run());
  return { end: tr.mapping.slice(at).map(to, -1), into };
}

/** 剛放進來的範圍標成新增 */
function markInserted(tr: Transaction, from: number, to: number, by: string, tail: Mk | null) {
  const { ins, del } = tr.doc.type.schema.marks;
  const near = [tr.doc.resolve(from).nodeBefore, tr.doc.resolve(to).nodeAfter].map((n) => n && n.isInline && find(n, "ins")).find((m) => m && authorOf(m) === by);
  const mark = near || make(ins, by);
  tr.removeMark(from, to, del);
  tr.doc.nodesBetween(from, to, (n, pos, parent, i) => {
    if (n.type.name === "frame" || n.type.name === "opaque") return false;
    const end = pos + n.nodeSize - 1;
    if (n.type.name === "table_row" && pos >= from && end < to) tr.setNodeAttribute(pos, "pr", withRowMark(n.attrs.pr as string, { ins: stamp(by), del: null }));
    if (n.type.name === "paragraph") {
      const ppr = n.attrs.ppr as string | null;
      if (end >= from && end < to) setPpr(tr, pos, withParaMark(dropChange(ppr, "w:pPrChange"), isCellEnd(parent!, i) ? NONE : { ins: stamp(by), del: null }));
      // 分成兩段：原本的段落記號在後面那一段
      else if (pos >= from && tail) setPpr(tr, pos, withParaMark(ppr, tail));
    }
    if (!n.isInline) return true;
    const a = Math.max(from, pos);
    const b = Math.min(to, pos + n.nodeSize);
    if (a >= b) return false;
    const rpr = rprOf(n.marks);
    if (change(rpr, "w:rPrChange")) setRpr(tr, a, b, dropChange(rpr, "w:rPrChange"));
    if (authorOf(find(n, "ins")) !== by) tr.addMark(a, b, mark);
    return false;
  });
}

/** 只有一層層的空殼，一頭沒有關上：刪掉整段又接到別段中間時，編輯器用它補上開頭或結尾。不是真的內容 */
function isShell(s: Slice): boolean {
  let depth = 0;
  let f = s.content;
  while (f.childCount === 1 && !f.firstChild!.isLeaf) {
    depth++;
    f = f.firstChild!.content;
  }
  return depth > 0 && !f.childCount && (s.openStart === depth || s.openEnd === depth);
}

const isTracking = (doc: PMNode) => !!doc.attrs.track;
export const setTracking = (state: EditorState, on: boolean) => state.tr.setDocAttribute("track", on).setMeta("addToHistory", false);

/**
 * 把一個修改換成追蹤的版本。追蹤的文件只比原本的多：刪掉的都還在。
 * kept 記下多出來的在原本的哪裡、有多長，後面步驟的位置照它換算。
 */
export function track(state: EditorState, tr: Transaction, by: string): Transaction {
  if (!tr.docChanged || !isTracking(state.doc) || tr.getMeta(PLAIN) || isHistoryTransaction(tr)) return tr;
  const out = state.tr;
  let kept: { at: number; size: number }[] = [];
  const at = (p: number, after: boolean) => kept.reduce((n, k) => (k.at < p || (after && k.at === p) ? n + k.size : n), p);
  /** 只有刪除時，游標要放在刪掉的字前面還是後面 */
  let caret: number | null = null;

  tr.steps.forEach((step, i) => {
    const doc = tr.docs[i];
    if (step instanceof ReplaceStep) {
      const { from: f, to: t, slice } = step;
      const one = slice.content.childCount === 1 ? slice.content.firstChild : null;
      const had = doc.nodeAt(f);
      const F = at(f, true);
      const T = t > f ? at(t, false) : F;
      // 調整圖片大小：Word 也不記
      if (one?.type.name === "image" && had?.type.name === "image" && t === f + 1 && one.attrs.rid === had.attrs.rid) return void out.step(new ReplaceStep(F, T, slice));
      const shell = t > f && isShell(slice);
      const { end, into } = t > f ? markDeleted(out, F, T, by, !slice.size || shell) : { end: F, into: false };
      let size = 0;
      if (slice.size && !shell) {
        const $e = out.doc.resolve(end);
        const tail = $e.parent.type.name === "paragraph" ? paraMark($e.parent.attrs.ppr as string | null) : null;
        const was = out.doc.content.size;
        let ok = false;
        try {
          ok = !out.maybeStep(new ReplaceStep(end, end, slice)).failed;
        } catch {
          // 兩頭的深度不一樣：讓編輯器找放得下的地方
        }
        if (!ok) out.replace(end, end, slice);
        size = out.doc.content.size - was;
        if (size > 0) markInserted(out, end, end + size, by, tail);
      }
      kept = [
        ...kept.filter((k) => k.at <= f),
        { at: f, size: end - F - (shell ? slice.size : 0) - (into ? 1 : 0) },
        { at: f + slice.size, size: shell ? 0 : size - slice.size },
        ...kept.filter((k) => k.at > f && k.at >= t).map((k) => ({ ...k, at: k.at - (t - f) + slice.size })),
      ].filter((k) => k.size);
      const old = state.selection;
      caret = (!slice.size || shell) && !i && old.empty ? (old.from >= t ? F : end) : null;
      return;
    }
    caret = null;
    /** 位置 pos 的段落換了屬性；合起來的其實還是好幾段，都要改 */
    const repara = (pos: number, size: number, attrs: Record<string, unknown>) => {
      const was = doc.nodeAt(pos)!.attrs;
      const [a, b] = [at(pos, true), at(pos + size, false)];
      let first = true;
      out.doc.nodesBetween(a, b, (n, p) => {
        if (n.type.name !== "paragraph") return n.type.name !== "frame";
        if ("ppr" in attrs && attrs.ppr !== was.ppr) setPpr(out, p, trackPpr(n.attrs.ppr as string | null, attrs.ppr as string | null, by));
        if (first) for (const k of ["pre", "post"]) if (k in attrs && attrs[k] !== was[k]) out.setNodeAttribute(p, k, attrs[k]);
        return (first = false);
      });
    };
    if (step instanceof AttrStep) {
      const n = doc.nodeAt(step.pos);
      if (n?.type.name === "paragraph") repara(step.pos, n.nodeSize, { [step.attr]: step.value });
      else out.setNodeAttribute(at(step.pos, true), step.attr, step.value);
    } else if (step instanceof ReplaceAroundStep) {
      const n = doc.nodeAt(step.from);
      const to = step.slice.content.firstChild;
      if (n?.type.name === "paragraph" && to?.type === n.type && step.slice.content.childCount === 1 && step.insert === 1 && step.to === step.from + n.nodeSize && step.gapFrom === step.from + 1) repara(step.from, n.nodeSize, to.attrs);
      else out.step(new ReplaceAroundStep(at(step.from, true), at(step.to, false), at(step.gapFrom, false), at(step.gapTo, true), step.slice, step.insert));
    } else if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) {
      const [a, b] = [at(step.from, true), at(step.to, false)];
      const add = step instanceof AddMarkStep;
      if (step.mark.type.name !== "r") return void (add ? out.addMark(a, b, step.mark) : out.removeMark(a, b, step.mark));
      out.doc.nodesBetween(a, b, (n, p) => {
        if (n.type.name === "frame") return false;
        if (!n.isInline || n.type.name === "raw" || find(n, "del")) return true;
        const cur = rprOf(n.marks);
        if (!add && cur !== step.mark.attrs.rpr) return true;
        const next = add ? (step.mark.attrs.rpr as string) : null;
        setRpr(out, Math.max(a, p), Math.min(b, p + n.nodeSize), authorOf(find(n, "ins")) === by ? dropChange(next, "w:rPrChange") : trackRpr(cur, next, by));
        return true;
      });
    } else out.step(step);
  });

  const { selection: s } = tr;
  const max = out.doc.content.size;
  const spot = (p: number) => out.doc.resolve(Math.min(max, Math.max(0, p)));
  if (caret !== null) out.setSelection(Selection.near(spot(caret), -1));
  else if (s instanceof TextSelection) {
    const [a, h] = [spot(at(s.anchor, true)), spot(at(s.head, true))];
    out.setSelection(a.parent.inlineContent && h.parent.inlineContent ? TextSelection.create(out.doc, a.pos, h.pos) : Selection.near(h));
  } else if (s instanceof NodeSelection && spot(at(s.from, true)).nodeAfter?.type === s.node.type) out.setSelection(NodeSelection.create(out.doc, at(s.from, true)));
  else out.setSelection(Selection.near(spot(at(s.head, true))));
  if (tr.storedMarksSet) out.setStoredMarks(tr.storedMarks);
  for (const [k, v] of Object.entries((tr as unknown as { meta: Record<string, unknown> }).meta)) out.setMeta(k, v);
  if (tr.scrolledIntoView) out.scrollIntoView();
  return out;
}

/** 追蹤時在段落開頭按 ⌫、結尾按 ⌦：段落記號標成刪除，游標移過去 */
export const trackedJoin = (dir: -1 | 1): Command => (state, dispatch) => {
  const { $from, empty } = state.selection;
  const n = $from.parent;
  if (!isTracking(state.doc) || !empty || n.type.name !== "paragraph" || $from.parentOffset !== (dir < 0 ? 0 : n.content.size)) return false;
  const edge = dir < 0 ? $from.before() : $from.after();
  const other = dir < 0 ? state.doc.resolve(edge).nodeBefore : state.doc.resolve(edge).nodeAfter;
  if (other?.type.name !== "paragraph") return false;
  dispatch?.(state.tr.delete(edge - 1, edge + 1).scrollIntoView());
  return true;
};

const cleanCopy = (f: Fragment): Fragment => {
  const out: PMNode[] = [];
  f.forEach((n) => void (!find(n, "del") && out.push(n.isText ? n : n.copy(cleanCopy(n.content)))));
  return Fragment.from(out);
};

/** 打字接著用的標記、複製時不帶刪掉的字、段落記號與表格列的樣子 */
export const changePlugin = (me: () => string) =>
  new Plugin<DecorationSet>({
    state: {
      init: (_, s) => looks(s.doc),
      apply: (tr, old) => (tr.docChanged ? looks(tr.doc) : old),
    },
    appendTransaction: (_, __, s) => {
      const { $from, empty } = s.selection;
      if (!empty || !$from.parent.inlineContent) return null;
      const cur = s.storedMarks ?? $from.marks();
      const { ins, del } = s.schema.marks;
      let want = cur.filter((m) => m.type !== del && m.type !== ins);
      if (isTracking(s.doc)) {
        const own = cur.find((m) => m.type === ins);
        want = (authorOf(own) === me() ? own! : make(ins, me())).addToSet(want) as Mark[];
      }
      return Mark.sameSet(cur, want) ? null : s.tr.setStoredMarks(want);
    },
    props: {
      decorations(s) {
        return this.getState(s);
      },
      transformCopied: (s) => {
        let hit = false;
        s.content.descendants((n) => void (hit ||= !!find(n, "del")));
        if (!hit) return s;
        const f = cleanCopy(s.content);
        return f.size ? new Slice(f, s.openStart, s.openEnd) : Slice.empty;
      },
      handleDOMEvents: {
        // 選了字再用輸入法打字：先把選的標成刪除，不然輸入法的字會被重畫打斷
        compositionstart: (v) => {
          if (isTracking(v.state.doc) && !v.state.selection.empty) v.dispatch(v.state.tr.deleteSelection());
          return false;
        },
      },
    },
  });

/** 段落記號與表格列的樣子（「¶」會佔位置，量分頁時也要有） */
export function looks(doc: PMNode): DecorationSet {
  const out: Decoration[] = [];
  doc.descendants((n, pos) => {
    if (n.type.name === "frame") return false;
    const m = n.type.name === "paragraph" ? paraMark(n.attrs.ppr as string | null) : n.type.name === "table_row" ? rowMark(n.attrs.pr as string) : NONE;
    if (m.ins || m.del) out.push(Decoration.node(pos, pos + n.nodeSize, { class: m.del ? "wd-end-del" : "wd-end-ins" }));
    return !n.isTextblock;
  });
  return DecorationSet.create(doc, out);
}

// ---------- 列出來、接受、拒絕 ----------

interface Piece {
  kind: "ins" | "del" | "endIns" | "endDel" | "fmt" | "para" | "rowIns" | "rowDel";
  from: number;
  to: number;
}
export interface Change {
  by: string;
  at: number;
  from: number;
  to: number;
  /** 刪掉的字、新增的字；換段是 \n */
  was: string;
  now: string;
  /** 格式改了什麼 */
  note: string;
  pieces: Piece[];
}

const listed = new WeakMap<PMNode, Change[]>();
/** 照文件裡的順序。同一個人連在一起的新增和刪除是一項 */
export function changesOf(doc: PMNode, styles: Styles): Change[] {
  const had = listed.get(doc);
  if (had) return had;
  const out: Change[] = [];
  let words: Change | null = null;
  let look: Change | null = null;
  /** 上一段剛改了段落格式 */
  let para: Change | null = null;
  const add = (last: Change | null, who: Attrs, p: Piece, was = "", now = "", note = ""): Change => {
    const by = who["w:author"] ?? "";
    if (last && last.by === by && last.note === note) {
      last.pieces.push(p);
      last.to = Math.max(last.to, p.to);
      last.was += was;
      last.now += now;
      last.at = Math.max(last.at, timeOf(who["w:date"]));
      return last;
    }
    const c = { by, at: timeOf(who["w:date"]), from: p.from, to: p.to, was, now, note, pieces: [p] };
    out.push(c);
    return c;
  };
  const textIn = (n: PMNode) => n.textBetween(0, n.content.size, " ", (k) => (k.type.name === "cite" ? leafText(k) : (k.attrs.text as string) || "")).trim();
  doc.descendants((n, pos) => {
    const end = pos + n.nodeSize;
    if (n.type.name === "frame" || n.type.name === "opaque") return (words = look = para = null), false;
    if (n.type.name === "table_row") {
      const m = rowMark(n.attrs.pr as string);
      look = para = null;
      if (m.del) words = add(words, m.del, { kind: "rowDel", from: pos, to: end }, `${textIn(n)}\n`);
      else if (m.ins) words = add(words, m.ins, { kind: "rowIns", from: pos, to: end }, "", `${textIn(n)}\n`);
      else return (words = null), true;
      return false;
    }
    if (n.type.name !== "paragraph") return true;
    const ppr = n.attrs.ppr as string | null;
    const pc = change(ppr, "w:pPrChange");
    para = pc ? add(para, pc.attrs, { kind: "para", from: pos, to: end }, "", "", paraNote(styles, before(pc, "w:pPr"), core(ppr))) : null;
    n.forEach((k, o) => {
      const from = pos + 1 + o;
      const p = { from, to: from + k.nodeSize };
      const t = k.isText ? k.text! : k.type.name === "image" ? "［圖片］" : k.type.name === "tab" ? "\t" : k.type.name === "br" ? "\n" : k.type.name === "cite" ? leafText(k) : ((k.attrs.text as string) ?? "");
      const [d, i] = [find(k, "del"), find(k, "ins")];
      if (d || i) {
        look = null;
        words = d ? add(words, openOf(d), { kind: "del", ...p }, t) : add(words, openOf(i!), { kind: "ins", ...p }, "", t);
        return;
      }
      if (k.type.name === "raw" && !t) return;
      words = null;
      const rpr = rprOf(k.marks);
      const rc = change(rpr, "w:rPrChange");
      look = rc ? add(look, rc.attrs, { kind: "fmt", ...p }, "", "", runNote(styles, before(rc, "w:rPr"), dropChange(rpr, "w:rPrChange"))) : null;
    });
    const m = paraMark(ppr);
    const p = { from: pos, to: end };
    if (m.del) words = add(words, m.del, { kind: "endDel", ...p }, "\n");
    else if (m.ins) words = add(words, m.ins, { kind: "endIns", ...p }, "", "\n");
    else words = null;
    return false;
  });
  // 段落記號的位置用那一段的開頭會蓋到前面沒改的字：從第一個改的地方算
  for (const c of out) c.from = Math.min(...c.pieces.map((p) => (p.kind === "endDel" || p.kind === "endIns" ? p.to - 1 : p.from)));
  out.sort((a, b) => a.from - b.from);
  listed.set(doc, out);
  return out;
}

const ALIGN: Record<string, string> = { center: "置中", right: "靠右", end: "靠右", both: "左右對齊", distribute: "分散對齊", left: "靠左", start: "靠左" };
function runNote(s: Styles, was: string | null, now: string | null): string {
  const [a, b] = [s.runOf(was), s.runOf(now)];
  const out: string[] = [];
  for (const [k, name] of [["b", "粗體"], ["i", "斜體"], ["u", "底線"], ["strike", "刪除線"]] as const) if (!!a[k] !== !!b[k]) out.push(b[k] ? name : `取消${name}`);
  if (b.size && a.size !== b.size) out.push(`${b.size} 點`);
  const font = (x: typeof a) => x.ea || x.latin;
  if (font(b) && font(a) !== font(b)) out.push(font(b)!);
  if (a.color !== b.color) out.push("文字顏色");
  if (a.hl !== b.hl) out.push("底色");
  return `格式：${out.join("、") || "文字"}`;
}
function paraNote(s: Styles, was: string | null, now: string | null): string {
  const [a, b] = [s.paraOf(was).p, s.paraOf(now).p];
  const out: string[] = [];
  if (a.style !== b.style) out.push(s.choices().find((c) => c.id === (b.style ?? s.defaultPara))?.name ?? "段落樣式");
  if (a.num !== b.num || a.lvl !== b.lvl) out.push(b.num && b.num !== "0" ? "清單" : "取消清單");
  else if (a.left !== b.left || a.first !== b.first || a.right !== b.right) out.push("縮排");
  if (a.align !== b.align) out.push(ALIGN[b.align ?? "left"] ?? "對齊");
  if (a.line !== b.line || a.lineRule !== b.lineRule) out.push("行距");
  return `段落格式：${out.join("、") || "其他"}`;
}

/** 接受或拒絕一項 */
export function settle(state: EditorState, c: Change, yes: boolean): Transaction {
  return apply(state.tr.setMeta(PLAIN, true), c.pieces, yes);
}

/** 接受或拒絕全部，合成一個動作，⌘Z 一次復原 */
export function settleAll(state: EditorState, styles: Styles, yes: boolean): Transaction {
  const tr = state.tr.setMeta(PLAIN, true);
  // 通常一輪就做完；別人加了又有人刪的有兩層，做完外面那層才看得到裡面的
  for (let i = 0; i < 10; i++) {
    const pieces = changesOf(tr.doc, styles).flatMap((c) => c.pieces);
    if (!pieces.length) break;
    apply(tr, pieces, yes);
  }
  return tr;
}

function apply(tr: Transaction, pieces: Piece[], yes: boolean): Transaction {
  const { ins, del } = tr.doc.type.schema.marks;
  /** 整段刪掉了：裡面的不用再做 */
  let done = Infinity;
  // 同一段的段落格式先做：段落記號做完，這一段可能已經合併掉
  for (const p of [...pieces].sort((a, b) => b.to - a.to || b.from - a.from || +(b.kind === "para") - +(a.kind === "para"))) {
    if (p.from >= done) continue;
    const gone = p.kind.toLowerCase().includes("del") === yes;
    const n = tr.doc.nodeAt(p.from)!;
    if (p.kind === "ins" || p.kind === "del") {
      if (gone) tr.delete(p.from, p.to);
      else {
        tr.removeMark(p.from, p.to, p.kind === "ins" ? ins : del);
        const rpr = rprOf(n.marks);
        if (p.kind === "ins" && change(rpr, "w:rPrChange")) setRpr(tr, p.from, p.to, dropChange(rpr, "w:rPrChange"));
      }
    } else if (p.kind === "fmt") {
      const rpr = rprOf(n.marks);
      setRpr(tr, p.from, p.to, yes ? dropChange(rpr, "w:rPrChange") : before(change(rpr, "w:rPrChange")!, "w:rPr"));
    } else if (p.kind === "para") {
      const ppr = n.attrs.ppr as string;
      if (yes) setPpr(tr, p.from, dropChange(ppr, "w:pPrChange"));
      else {
        const old = before(change(ppr, "w:pPrChange")!, "w:pPr");
        let e = old ? bit(old) : el("w:pPr");
        for (const k of ["w:rPr", "w:sectPr"]) e = setChild(e, k, child(bit(ppr), k) ?? null, PPR_ORDER);
        setPpr(tr, p.from, text(e));
      }
    } else if (p.kind === "rowIns" || p.kind === "rowDel") {
      const $r = tr.doc.resolve(p.from);
      if (gone) dropRow(tr, $r.before(), $r.index());
      else {
        tr.setNodeAttribute(p.from, "pr", withRowMark(n.attrs.pr as string, { ...rowMark(n.attrs.pr as string), [p.kind === "rowIns" ? "ins" : "del"]: null }));
        // 列裡面的字跟著一起
        tr.removeMark(p.from, p.to, p.kind === "rowIns" ? ins : del);
        n.descendants((k, o) => {
          const m = k.type.name === "paragraph" ? paraMark(k.attrs.ppr as string | null) : NONE;
          if (m.ins || m.del) setPpr(tr, p.from + 1 + o, withParaMark(k.attrs.ppr as string | null, { ...m, [p.kind === "rowIns" ? "ins" : "del"]: null }));
          return !k.isTextblock;
        });
      }
    } else {
      // 段落記號：從後面往前做，這一段前面的位置都還沒變
      const key = p.kind === "endIns" ? "ins" : "del";
      const ppr = n.attrs.ppr as string | null;
      // 這一段的字等一下會全部刪掉：留後面那一段的格式
      const cut = pieces.reduce((k, x) => (x.kind === (yes ? "del" : "ins") && x.from > p.from && x.to < p.to ? k + x.to - x.from : k), 0);
      const empty = cut === n.content.size;
      if (gone && (empty && cut ? joinAt(tr, p.from, "b", true) : joinAt(tr, p.from, key === "ins" ? "b" : "a"))) continue;
      if (gone && empty && !hasSect(n) && tr.doc.resolve(p.from).parent.childCount > 1) {
        tr.delete(p.from, p.from + n.nodeSize);
        done = p.from;
      } else setPpr(tr, p.from, withParaMark(ppr, { ...paraMark(ppr), [key]: null }));
    }
  }
  return tr;
}

function dropRow(tr: Transaction, pos: number, row: number) {
  const table = tr.doc.nodeAt(pos)!;
  if (table.childCount > 1) return void removeRow(tr, { map: TableMap.get(table), table, tableStart: pos + 1 } as Parameters<typeof removeRow>[1], row);
  const alone = tr.doc.resolve(pos).parent.childCount === 1;
  if (alone) tr.replaceWith(pos, pos + table.nodeSize, tr.doc.type.schema.nodes.paragraph.create());
  else tr.delete(pos, pos + table.nodeSize);
}
