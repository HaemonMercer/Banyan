// 區塊（spec「第二步：區塊把手、拖曳與斜線命令」）：找出內文裡的區塊、移動、複製、刪除、轉換類型。
// 這裡只處理文件內容，不碰畫面；畫面在 BlockHandles.tsx。
import type { Editor } from "@tiptap/core";
import { Fragment, type Node as PMNode, type ResolvedPos } from "@tiptap/pm/model";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import { Transform } from "@tiptap/pm/transform";
import { PAGE_BREAK } from "./pages";

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
const ITEMS = new Set(["listItem", "taskItem"]);
export const isList = (n: PMNode) => LISTS.has(n.type.name);
/** 最外層：整份內容，或文件裡的一章 */
export const isOuter = (n: PMNode) => n.type.name === "doc" || n.type.name === "chapter";
export const isItem = (n: PMNode) => ITEMS.has(n.type.name);

export interface Block {
  pos: number;
  node: PMNode;
  /** 清單裡第幾層（不在清單裡是 0） */
  level: number;
}

export const blockEnd = (b: Block) => b.pos + b.node.nodeSize;

/** 依文件順序列出所有區塊：最外層的段落、標題、引用、程式碼、分隔線，和每一個清單項目（子項目排在它後面） */
export function listBlocks(doc: PMNode): Block[] {
  const out: Block[] = [];
  const walk = (node: PMNode, start: number, level: number) => {
    node.forEach((child, offset) => {
      const pos = start + offset;
      if (child.type.name === "chapter") walk(child, pos + 1, level);
      else if (isList(child)) walk(child, pos + 1, level + 1);
      else if (child.type.name === PAGE_BREAK) return;
      else if (isItem(child)) {
        out.push({ pos, node: child, level });
        child.forEach((grand, o) => isList(grand) && walk(grand, pos + 1 + o + 1, level + 1));
      } else if (isOuter(node)) out.push({ pos, node: child, level: 0 });
    });
  };
  walk(doc, 0, 0);
  return out;
}

/** 游標所在的區塊：最裡面的清單項目，不在清單裡就是最外層那一個 */
export function blockAt($pos: ResolvedPos): Block | null {
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d);
    if (isItem(node)) return { pos: $pos.before(d), node, level: listLevel($pos, d) };
  }
  const top = $pos.depth >= 1 && isOuter($pos.node(1)) ? 2 : 1;
  if ($pos.depth >= top) return { pos: $pos.before(top), node: $pos.node(top), level: 0 };
  // 游標停在最外層兩個區塊之間（例如選到分隔線）
  const node = $pos.nodeAfter;
  return node ? { pos: $pos.pos, node, level: 0 } : null;
}

function listLevel($pos: ResolvedPos, depth: number) {
  let n = 0;
  for (let d = depth; d > 0; d--) if (isList($pos.node(d))) n++;
  return n;
}

/** 區塊第一行文字的位置（分隔線這種沒有文字的回傳 null） */
export function firstTextPos(b: Block): number | null {
  let pos = b.pos;
  let node = b.node;
  while (!node.isTextblock) {
    if (node.isAtom || !node.firstChild) return null;
    pos += 1;
    node = node.firstChild;
  }
  return pos + 1;
}

export type BlockKind = "paragraph" | "h1" | "h2" | "h3" | "bullet" | "ordered" | "task" | "quote" | "code" | "hr";

export function blockKind(doc: PMNode, b: Block): BlockKind {
  const n = b.node;
  if (isItem(n)) {
    const list = doc.resolve(b.pos).parent.type.name;
    return list === "taskList" ? "task" : list === "orderedList" ? "ordered" : "bullet";
  }
  switch (n.type.name) {
    case "heading":
      return `h${Math.min(3, n.attrs.level)}` as BlockKind;
    case "blockquote":
      return "quote";
    case "codeBlock":
      return "code";
    case "horizontalRule":
      return "hr";
    default:
      return "paragraph";
  }
}

/** 拖曳時能不能放進清單：段落、標題、清單項目可以，其他（程式碼、引用、分隔線）只能放在清單外面 */
export const canEnterList = (n: PMNode) => isItem(n) || n.type.name === "paragraph" || n.type.name === "heading";

/** 刪掉一個區塊要刪的範圍：清單只剩它一個就連清單一起刪 */
function removalRange(doc: PMNode, b: Block): { from: number; to: number } {
  let from = b.pos;
  let to = blockEnd(b);
  let $ = doc.resolve(from);
  while ($.depth > 0 && $.parent.childCount === 1 && (isList($.parent) || (isOuter($.parent) && $.node(-1).childCount > 1))) {
    from = $.before();
    to = $.after();
    $ = doc.resolve(from);
  }
  return { from, to };
}

/** 把區塊換成放得進目標位置的樣子：放進清單變成那個清單的項目，拖出清單變回段落（子項目跟著變成清單） */
function fitInto(container: PMNode, node: PMNode): PMNode[] | null {
  const schema = node.type.schema;
  if (isList(container)) {
    const itemType = container.type.name === "taskList" ? schema.nodes.taskItem : schema.nodes.listItem;
    if (isItem(node)) return [node.type === itemType ? node : itemType.create(null, node.content)];
    if (node.type.name === "paragraph") return [itemType.create(null, node)];
    if (node.type.name === "heading") return [itemType.create(null, schema.nodes.paragraph.create(null, node.content))];
    return null;
  }
  if (isItem(node)) {
    const out: PMNode[] = [];
    node.forEach((c) => out.push(c));
    return out;
  }
  return [node];
}

/**
 * 把區塊 b 移到 insertPos（原本文件裡兩個區塊之間的位置）。
 * 回傳移過去之後的開始位置；放不進去或沒有移動就回傳 null，不改 tr。
 */
export function moveBlock(tr: Transaction, b: Block, insertPos: number): number | null {
  const doc = tr.doc;
  const { from, to } = removalRange(doc, b);
  if (insertPos >= from && insertPos <= to) {
    // 放回自己的位置，或放進自己裡面：不動
    if (insertPos === from || insertPos === to || (insertPos > b.pos && insertPos < blockEnd(b))) return null;
  }
  const nodes = fitInto(doc.resolve(insertPos).parent, b.node);
  if (!nodes) return null;
  // 先在草稿上試，放不進去（內容不合規則）就不改 tr
  const t = new Transform(doc);
  try {
    t.delete(from, to);
    const at = t.mapping.map(insertPos);
    t.insert(at, Fragment.fromArray(nodes));
    t.steps.forEach((s) => tr.step(s));
    return at;
  } catch {
    return null;
  }
}

/** 在區塊後面放一份一樣的，回傳新區塊的位置 */
export function duplicateBlock(tr: Transaction, b: Block): number {
  const at = blockEnd(b);
  tr.insert(at, b.node);
  return at;
}

/** 刪掉區塊；整份只剩它的話留一個空段落 */
export function deleteBlock(tr: Transaction, b: Block) {
  const doc = tr.doc;
  const { from, to } = removalRange(doc, b);
  const $f = doc.resolve(from);
  if (isOuter($f.parent) && from === $f.start() && to === $f.end()) tr.replaceWith(from, to, doc.type.schema.nodes.paragraph.create());
  else tr.delete(from, to);
  const $ = tr.doc.resolve(Math.min(from, tr.doc.content.size));
  tr.setSelection(TextSelection.near($, from > 0 ? -1 : 1));
}

/** 游標所在區塊和上一個／下一個區塊（同一層）交換（⌘⇧↑／⌘⇧↓） */
export function moveBlockBy(tr: Transaction, dir: -1 | 1): boolean {
  const sel = tr.selection;
  const b = blockAt(sel.$from);
  if (!b) return false;
  const $b = tr.doc.resolve(b.pos);
  const index = $b.index();
  const parent = $b.parent;
  const edge = dir < 0 ? index === 0 : index >= parent.childCount - 1;
  // 一章的最後一個往下：到下一章的章名後面
  const next = edge && dir > 0 && parent.type.name === "chapter" ? tr.doc.resolve($b.after()).nodeAfter : null;
  if (edge && !next) return false;
  const target = next ? $b.after() + 1 + next.firstChild!.nodeSize : dir < 0 ? b.pos - parent.child(index - 1).nodeSize : blockEnd(b) + parent.child(index + 1).nodeSize;
  const offsetHead = sel.head - b.pos;
  const offsetAnchor = sel.anchor - b.pos;
  const at = moveBlock(tr, b, target);
  if (at == null) return false;
  tr.setSelection(TextSelection.create(tr.doc, at + offsetAnchor, at + offsetHead));
  return true;
}

/** 把區塊轉換成另一種類型：先還原成一般段落（拿掉清單、引用），再套上新的類型 */
export function convertBlock(editor: Editor, b: Block, kind: BlockKind) {
  const doc = editor.state.doc;
  if (blockKind(doc, b) === kind) return;
  const text = firstTextPos(b);
  if (text == null) return;
  const chain = editor.chain().focus().setTextSelection(text);
  const $ = doc.resolve(text);
  for (let d = $.depth; d > 0; d--) {
    const name = $.node(d).type.name;
    if (name === "listItem" || name === "taskItem") chain.liftListItem(name);
    else if (name === "blockquote") chain.lift("blockquote");
  }
  if (kind !== "code" && kind !== "hr") chain.setParagraph();
  switch (kind) {
    case "h1":
    case "h2":
    case "h3":
      chain.setHeading({ level: +kind[1] as 1 | 2 | 3 });
      break;
    case "bullet":
      chain.toggleBulletList();
      break;
    case "ordered":
      chain.toggleOrderedList();
      break;
    case "task":
      chain.toggleTaskList();
      break;
    case "quote":
      chain.wrapIn("blockquote");
      break;
    case "code":
      chain.setCodeBlock();
      break;
    case "hr":
      chain.setHorizontalRule();
      break;
  }
  chain.run();
}
