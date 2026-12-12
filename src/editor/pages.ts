// 文件的頁（spec「選取、新增與刪除頁面」）。頁是內容流出來的，沒有存在資料裡；
// 只有「從這裡換新的一頁」要存，用一個看不見的分頁記號。這裡放記號的語法、加頁和刪頁的算法，不碰畫面。
import { Node } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { Row } from "../store/paper";

export const PAGE_BREAK = "pageBreak";

export const PageBreak = Node.create({
  name: PAGE_BREAK,
  group: "block",
  atom: true,
  selectable: false,
  parseHTML: () => [{ tag: "div[data-page-break]" }],
  renderHTML: () => ["div", { "data-page-break": "" }],
  // 換頁（spec「換頁」）：⌘↵
  addKeyboardShortcuts() {
    return {
      "Mod-Enter": ({ editor }) => {
        const tr = pageBreakAt(editor.state);
        if (tr) editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },
});

/** 游標在表格裡：不能換頁 */
export const canBreakAt = (state: EditorState) => {
  const $p = state.selection.$from;
  for (let d = $p.depth; d > 0; d--) if ($p.node(d).type.name.startsWith("table")) return false;
  return $p.depth >= 2;
};

/**
 * 在游標的地方換頁（spec「換頁」）：後面的內容從下一頁的最上面開始，游標放在那裡。
 * 段落、清單從游標的地方斷開；章、子章節的開頭本來就是新的一頁，不放記號。null 是這裡不能換頁。
 */
export function pageBreakAt(state: EditorState): Transaction | null {
  if (!canBreakAt(state)) return null;
  const tr = state.tr;
  if (!tr.selection.empty) tr.deleteSelection();
  const { schema } = state;
  let $q = tr.selection.$from;
  // 在區塊的頭尾：移到外面，不留空殼
  while ($q.depth > 1 && $q.parentOffset === 0) $q = tr.doc.resolve($q.before());
  while ($q.depth > 1 && $q.parentOffset === $q.parent.content.size) $q = tr.doc.resolve($q.after());
  let at: number;
  if ($q.depth > 1) {
    // 從中間斷開，一路斷到章的下面一層
    const depth = $q.depth - 1;
    const top = $q.node(2);
    const index = $q.index(2);
    // 標題斷開：後半段變成內文，不會多一個章節
    tr.split($q.pos, depth, $q.parent.type.name === "heading" && depth === 1 ? [{ type: schema.nodes.paragraph }] : undefined);
    at = $q.pos + depth;
    // 編號接著數
    if (top.type.name === "orderedList") {
      const list = tr.doc.nodeAt(at);
      if (list) tr.setNodeMarkup(at, undefined, { ...list.attrs, start: ((top.attrs.start as number) ?? 1) + index });
    }
  } else at = $q.pos;
  const $at = tr.doc.resolve(at);
  const before = $at.nodeBefore;
  const after = $at.nodeAfter;
  const moveTo = (pos: number) => tr.setSelection(TextSelection.near(tr.doc.resolve(pos), 1));
  const inAfter = tr.selection.$from.depth >= 2 && tr.selection.$from.before(2) === at;
  // 章的開頭、剛換過頁、章或子章節的標題開頭：本來就是新的一頁
  if (!before || isBreak(before) || (inAfter && after && level(after) >= 1 && level(after) <= 2)) return tr;
  if (isBreak(after)) return moveTo(at + 1);
  const add: PMNode[] = [schema.nodes[PAGE_BREAK].create()];
  // 這一段的最後：放一張空白的下一頁
  if (!after || level(after) === 2) add.push(schema.nodes.paragraph.create());
  tr.insert(at, add);
  return moveTo(at + 1);
}

const isBreak = (n: PMNode | null | undefined) => n?.type.name === PAGE_BREAK;
const level = (n: PMNode | null | undefined) => (n?.type.name === "heading" ? (n.attrs.level as number) : 0);

/** 頁屬於哪一段：章本身（sub 是 -1）或第幾個子章節，從第幾頁到第幾頁（不含） */
export function unitAt({ pages, subs }: Row, page: number): { sub: number; start: number; end: number } {
  let sub = -1;
  subs.forEach((n, i) => n <= page && (sub = i));
  return { sub, start: sub < 0 ? 0 : subs[sub], end: subs.find((n) => n > page) ?? pages };
}

/** 子章節從第幾個區塊開始、到第幾個（不含）；sub 是 -1 就是第一個子章節之前 */
export function unitBlocks(chapter: PMNode, sub: number): { start: number; end: number } {
  const h2: number[] = [];
  chapter.forEach((n, _o, i) => void (level(n) === 2 && h2.push(i)));
  return { start: sub < 0 ? 0 : (h2[sub] ?? chapter.childCount), end: h2[sub + 1] ?? chapter.childCount };
}

const offsetOf = (chapter: PMNode, index: number) => {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += chapter.child(i).nodeSize;
  return pos;
};

/** 切成前後兩半；切在清單、段落的頭尾時移到外面，不留空殼 */
function cut(chapter: PMNode, pos: number) {
  let $p = chapter.resolve(pos);
  while ($p.depth && $p.parentOffset === 0) $p = chapter.resolve($p.before());
  while ($p.depth && $p.parentOffset === $p.parent.content.size) $p = chapter.resolve($p.after());
  let right = chapter.content.cut($p.pos);
  const first = right.firstChild;
  // 編號接著數
  if ($p.depth && first?.type.name === "orderedList")
    right = right.replaceChild(0, first.type.create({ ...first.attrs, start: ((first.attrs.start as number) ?? 1) + $p.index(1) }, first.content, first.marks));
  return { left: chapter.content.cut(0, $p.pos), right, inside: $p.depth ? $p.index(0) : -1 };
}

/**
 * 在第 page 頁後面加一張空白頁。cuts 是每一頁從這一章的哪個位置開始（最後多一個結尾）。
 * 回傳新的內容，和空白段落是第幾個區塊。
 */
export function withNewPage(chapter: PMNode, row: Row, page: number, cuts: number[]): { content: Fragment; block: number } {
  const { schema } = chapter.type;
  const unit = unitAt(row, page);
  const last = page >= unit.end - 1;
  const { left, right } = cut(chapter, last ? offsetOf(chapter, unitBlocks(chapter, unit.sub).end) : cuts[page + 1]);
  const br = schema.nodes[PAGE_BREAK].create();
  const add = [br, schema.nodes.paragraph.create()];
  // 加在中間：後面的內容留在下一頁
  if (!last && !isBreak(right.firstChild)) add.push(br);
  return { content: left.append(Fragment.fromArray(add)).append(right), block: left.childCount + 1 };
}

/** 刪掉第 page 頁之後這一章的內容；null 是沒有東西可刪 */
export function withoutPage(chapter: PMNode, row: Row, page: number, cuts: number[]): Fragment | null {
  const unit = unitAt(row, page);
  const blocks = unitBlocks(chapter, unit.sub);
  const start = offsetOf(chapter, blocks.start);
  const head = level(chapter.maybeChild(blocks.start));
  /** 這一段的名稱後面 */
  const body = start + (head === 1 || head === 2 ? chapter.child(blocks.start).nodeSize : 0);
  const end = offsetOf(chapter, blocks.end);
  const only = unit.end - unit.start === 1;
  const first = page === unit.start;
  // 只有這一頁：連名稱一起刪；後面還有子章節的章，章名留著
  let from = first ? (only && !(unit.sub < 0 && row.subs.length) ? start : body) : cuts[page];
  const to = page >= unit.end - 1 ? end : cuts[page + 1];
  const b = cut(chapter, to);
  let right = b.right;
  let pulled = false;
  if (to < end) {
    if (first && isBreak(right.firstChild)) {
      right = right.cut(right.firstChild!.nodeSize);
      pulled = true;
    }
    // 這一頁的分頁記號留給補上來的內容
    else if (!first && isBreak(chapter.nodeAt(from)) && !isBreak(right.firstChild)) from += 1;
  }
  if (from >= to && !pulled) return null;
  const a = cut(chapter, from);
  const tail = a.left.lastChild;
  const next = right.firstChild;
  // 同一段的前後兩半接回去
  if (a.inside >= 0 && a.inside === b.inside && tail && next)
    return a.left.replaceChild(a.left.childCount - 1, tail.copy(tail.content.append(next.content))).append(right.cut(next.nodeSize));
  return a.left.append(right);
}

/** 沒有用的分頁記號：後面是章、子章節、另一個記號，或後面沒有東西 */
export function strayBreaks(chapter: PMNode): number[] {
  const out: number[] = [];
  chapter.forEach((n, offset, i) => {
    const next = chapter.maybeChild(i + 1);
    if (isBreak(n) && (!next || isBreak(next) || level(next) === 2)) out.push(offset);
  });
  return out;
}
