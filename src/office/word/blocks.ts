// Word 段落的種類（標題、清單、待辦、引用、程式碼、分隔線）：怎麼認、怎麼互相轉換。
// 待辦是開頭的文字 ☐／☑ 加縮排；程式碼是等寬字加淺灰底；分隔線是空的段落加下框線。Word 打開也是這個樣子。
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Command, EditorState, Transaction } from "@tiptap/pm/state";
import { canSplit } from "@tiptap/pm/transform";
import type { WordFile } from "./file";
import { rprOf } from "./schema";
import { changePara, changeRun, CODE_BG, withoutSect, type ParaChange, type RunChange, type Styles } from "./styles";

export const MONO = "Courier New";
export const CODE_RUN: RunChange = { font: MONO, hl: CODE_BG };
const MUTED = "#9B9A97";
export const LINK_RUN: RunChange = { color: "#0563C1", u: true };
/** 待辦一層的縮排（twips）；方框掛在字的左邊 */
const STEP = 480;
const HANG = 300;
export const todoInd = (lvl: number) => ({ left: STEP * lvl + HANG, hanging: HANG });

export type Kind = "text" | "h1" | "h2" | "h3" | "bullet" | "number" | "todo" | "quote" | "code";

const isDel = (n: PMNode) => n.marks.some((m) => m.type.name === "del");

/** 待辦：方框在段落裡的哪個位置、勾了沒有。修訂裡刪掉的字不算 */
export function boxOf(n: PMNode): { at: number; done: boolean } | null {
  let out: { at: number; done: boolean } | null = null;
  let found = false;
  n.forEach((k, at) => {
    if (found || isDel(k)) return;
    found = true;
    const m = /^([☐☑])( |$)/.exec(k.text ?? "");
    // 方框後面的空白可能是另一種格式
    if (m && (m[2] || n.textBetween(at + 1, Math.min(n.content.size, at + 2)) === " " || at + 1 === n.content.size)) out = { at, done: m[1] === "☑" };
  });
  return out;
}
const own = (s: Styles, n: PMNode) => s.readPara(s.bit(n.attrs.ppr as string | null));
export const isCode = (s: Styles, n: PMNode) => own(s, n).shade?.toUpperCase() === CODE_BG;
/** 分隔線：空的段落，只有下面一條線 */
export const isRule = (s: Styles, n: PMNode) => {
  const b = own(s, n).borders;
  return !n.content.size && !!b?.bottom && b.bottom !== "none" && !b.top;
};
export const quoteId = (s: Styles) => s.choices().find((x) => x.name === "引文")?.id;
/** 引用；檔案沒有引文的樣式時是縮排 480 */
export const isQuote = (s: Styles, n: PMNode) => {
  const o = own(s, n);
  return /quote|引文/i.test(s.list.get(o.style ?? "")?.name ?? "") || (!quoteId(s) && o.left === STEP / 20 && o.first === undefined && !o.num && !boxOf(n));
};
export const todoLevel = (s: Styles, n: PMNode) => Math.min(8, Math.max(0, Math.round(((own(s, n).left ?? 0) * 20 - HANG) / STEP)));

/** 這一段是哪種清單 */
export const listOf = (f: WordFile, ppr: string | null): "bullet" | "number" | null => {
  const { p } = f.look.styles.paraOf(ppr);
  return p.num && p.num !== "0" && f.numbering.level(p.num, p.lvl) ? (f.numbering.isBullet(p.num, p.lvl) ? "bullet" : "number") : null;
};

/** 選到的段落 */
export const paras = (s: EditorState) => {
  const out: { n: PMNode; pos: number }[] = [];
  // 選了好幾格時，一格是一個範圍
  for (const { $from, $to } of s.selection.ranges)
    s.doc.nodesBetween($from.pos, $to.pos, (n, pos) => {
      if (n.type.name === "paragraph") out.push({ n, pos });
      return n.type.name !== "frame";
    });
  return out;
};

/** 改一段範圍裡文字的格式；c 可以照原本的格式決定 */
export function paint(tr: Transaction, f: WordFile, from: number, to: number, c: RunChange | ((rpr: string | null) => RunChange)) {
  const { r } = tr.doc.type.schema.marks;
  const { styles } = f.look;
  tr.doc.nodesBetween(from, to, (n, pos) => {
    if (n.type.name === "frame") return false;
    if (!n.isInline || n.type.name === "raw") return;
    const a = Math.max(from, pos);
    const b = Math.min(to, pos + n.nodeSize);
    const was = rprOf(n.marks);
    const next = changeRun(styles, was, typeof c === "function" ? c(was) : c);
    if (next === was) return;
    if (next) tr.addMark(a, b, r.create({ rpr: next }));
    else tr.removeMark(a, b, r);
  });
}

/** 做完的字：刪除線；沒有自己顏色的變灰 */
export const doneRun = (s: Styles, rpr: string | null, done: boolean): RunChange => {
  const { color } = s.runOf(rpr);
  return done ? { strike: true, ...(!color && { color: MUTED }) } : { strike: null, ...(color?.toUpperCase() === MUTED && { color: null }) };
};

/** 打勾、取消。pos 是段落的位置 */
export function tick(tr: Transaction, f: WordFile, pos: number, done: boolean): Transaction {
  const n = tr.doc.nodeAt(pos)!;
  const box = boxOf(n);
  if (!box) return tr;
  const at = pos + 1 + box.at;
  const marks = tr.doc.nodeAt(at)!.marks;
  tr.replaceWith(at, at + 1, tr.doc.type.schema.text(done ? "☑" : "☐", marks));
  const { styles } = f.look;
  // 追蹤修訂時舊的方框可能還在，所以重新找一次
  const now = tr.doc.nodeAt(pos)!;
  const from = pos + 1 + boxOf(now)!.at + 2;
  const end = pos + now.nodeSize - 1;
  if (from < end) paint(tr, f, from, end, (r) => doneRun(styles, r, done));
  return tr;
}

/** 拿掉方框和打勾的樣子，縮排不動 */
function unbox(tr: Transaction, f: WordFile, pos: number) {
  const n = tr.doc.nodeAt(pos)!;
  const box = boxOf(n);
  if (!box) return;
  const at = pos + 1 + box.at;
  if (box.done) paint(tr, f, pos + 1, pos + n.nodeSize - 1, (r) => doneRun(f.look.styles, r, false));
  tr.delete(at, Math.min(at + 2, pos + n.nodeSize - 1));
}

/** 接著打「5.」：上面的清單剛好到 4 就接下去 */
function nextNumber(f: WordFile, before: PMNode[]): number {
  const { p } = f.look.styles.paraOf(before[before.length - 1].attrs.ppr);
  let count = 0;
  for (const n of before) {
    const x = f.look.styles.paraOf(n.attrs.ppr ?? null).p;
    if (n.type.name === "paragraph" && x.num === p.num && (x.lvl ?? 0) === 0) count++;
  }
  return count + (f.numbering.level(p.num, 0)?.start ?? 1);
}

/** 把選到的段落變成這一種 */
export const turn = (f: WordFile, kind: Kind, o: { start?: number; done?: boolean } = {}): Command => (state, dispatch) => {
  const { styles } = f.look;
  const list = paras(state);
  const head = /^h\d$/.test(kind) ? styles.headingId(Number(kind[1])) : undefined;
  if (!list.length || (/^h\d$/.test(kind) && !head)) return false;
  if (!dispatch) return true;
  let num: string | undefined;
  if (kind === "bullet" || kind === "number") {
    // 接著上一段的清單
    const $p = state.doc.resolve(list[0].pos);
    const before = $p.nodeBefore;
    if (before?.type.name === "paragraph" && listOf(f, before.attrs.ppr) === kind && ((o.start ?? 1) === 1 || nextNumber(f, $p.parent.content.content.slice(0, $p.index())) === o.start)) num = styles.paraOf(before.attrs.ppr).p.num;
    num ??= f.numbering.create(kind === "bullet", o.start);
  }
  const tr = state.tr;
  const quote = quoteId(styles);
  for (const { n, pos: was } of list) {
    const pos = tr.mapping.map(was);
    const code = isCode(styles, n);
    const box = boxOf(n);
    if (kind !== "todo") unbox(tr, f, pos);
    const end = () => pos + tr.doc.nodeAt(pos)!.nodeSize - 1;
    if (code && kind !== "code") paint(tr, f, pos + 1, end(), { font: null });
    if (kind === "code") paint(tr, f, pos + 1, end(), { font: MONO, hl: null });
    const reset = { reset: { code, rule: isRule(styles, n) } };
    // 標題可以有編號，清單不改標題的樣式
    const body = isQuote(styles, n) ? { style: styles.defaultPara } : {};
    const lvl = listOf(f, n.attrs.ppr) ? (styles.paraOf(n.attrs.ppr).p.lvl ?? 0) : box ? todoLevel(styles, n) : 0;
    const change: ParaChange =
      kind === "bullet" || kind === "number"
        ? { ...reset, ...body, num: { id: num!, lvl } }
        : kind === "todo"
          ? { ...reset, style: styles.defaultPara, num: null, ind: todoInd(lvl) }
          : kind === "quote"
            ? { ...reset, style: quote ?? styles.defaultPara, ...(!quote && { ind: { left: STEP } }) }
            : kind === "code"
              ? { ...reset, style: styles.defaultPara, num: null, code: true }
              : kind === "text"
                ? { ...reset, style: styles.defaultPara, num: null }
                : { ...reset, style: head! };
    tr.setNodeAttribute(pos, "ppr", changePara(styles, n.attrs.ppr, change));
    if (kind === "todo") {
      if (!box) tr.insert(pos + 1, state.schema.text("☐ "));
      if (o.done) tick(tr, f, pos, true);
    }
  }
  if (kind === "todo" && o.done) tr.setStoredMarks([state.schema.marks.r.create({ rpr: changeRun(styles, null, doneRun(styles, null, true))! })]);
  else if (state.storedMarks) tr.setStoredMarks(state.storedMarks);
  dispatch(tr);
  return true;
};

/** 在游標分成兩段；書籤、分節只留在一邊。next 是後面那一段的格式 */
export function splitAt(tr: Transaction, f: WordFile, next: string | null): boolean {
  const { $from } = tr.selection;
  if (!canSplit(tr.doc, $from.pos)) return false;
  const n = $from.parent;
  const before = $from.before();
  tr.split($from.pos, 1, [{ type: n.type, attrs: { src: null, ppr: next, pre: "", post: n.attrs.post } }]);
  tr.setNodeMarkup(before, undefined, { ...n.attrs, ppr: withoutSect(f.look.styles, n.attrs.ppr), post: "" });
  return true;
}
/** 換成內文的格式；分節的記號留著 */
export const bodyPpr = (f: WordFile, n: PMNode) => {
  const { styles } = f.look;
  return changePara(styles, n.attrs.ppr, { reset: { code: isCode(styles, n), rule: isRule(styles, n) }, style: styles.defaultPara, num: null, breakBefore: false });
};
