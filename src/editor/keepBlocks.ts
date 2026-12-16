// 桌面版（WebKit）的輸入法送字時，會先刪掉組字中的字再放上選好的字。整份內容只有這些字時，
// 它連外面的段落、紙張也一起刪掉，重建出來的沒有紙張、樣式這些設定。這裡換成只改那一段的字。
import type { Node } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";

/** 有沒有一樣的段落結構（不看文字） */
const sameBlocks = (a: Node, b: Node): boolean => {
  if (!a.sameMarkup(b)) return false;
  if (a.inlineContent) return b.inlineContent;
  return a.childCount === b.childCount && a.content.content.every((n, i) => sameBlocks(n, b.child(i)));
};

/** 在套用（和記錄修訂）之前呼叫；不是這種情況就原樣傳回 */
export function keepBlocks(state: EditorState, tr: Transaction): Transaction {
  if (!tr.docChanged || !tr.getMeta("composition") || sameBlocks(state.doc, tr.doc)) return tr;
  const { $head } = state.selection;
  if (!$head.parent.inlineContent) return tr;
  // 只處理「除了組字的這一段，其他都是空的」
  let rest = 0;
  state.doc.descendants((n) => void (n.isInline && rest++));
  if (rest !== $head.parent.childCount) return tr;
  const blocks: Node[] = [];
  tr.doc.descendants((n) => void (n.inlineContent && blocks.push(n)));
  if (blocks.length !== 1) return tr;
  const old = $head.parent.content;
  const text = blocks[0].content;
  const out = state.tr.setMeta("composition", tr.getMeta("composition"));
  const from = old.findDiffStart(text);
  if (from !== null) {
    const end = old.findDiffEnd(text)!;
    const over = Math.max(0, from - Math.min(end.a, end.b));
    out.replaceWith($head.start() + from, $head.start() + end.a + over, text.cut(from, end.b + over));
  }
  out.setSelection(TextSelection.create(out.doc, $head.start() + Math.min(tr.selection.$head.parentOffset, text.size)));
  return out.setStoredMarks(tr.storedMarks ?? state.storedMarks ?? $head.marks()).scrollIntoView();
}
