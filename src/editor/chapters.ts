// 文件的章節（spec「文件在白板上的樣貌：頁面按章節」）：內容最外層是一章一章，一個標題 1 就是一章。
// 這裡放章節的語法、JSON 與 Yjs 的整理，以及編輯時自動切章、併章。
import { Extension, Node, type JSONContent } from "@tiptap/core";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, type Transaction } from "@tiptap/pm/state";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { strayBreaks } from "./pages";

export const CHAPTER = "chapter";

/** 文件的最外層：只能放章節 */
export const ChapterDoc = Node.create({ name: "doc", topNode: true, content: "chapter+" });

export const Chapter = Node.create({
  name: CHAPTER,
  content: "block+",
  isolating: true,
  selectable: false,
  parseHTML: () => [{ tag: "section[data-chapter]" }],
  renderHTML: () => ["section", { "data-chapter": "" }, 0],
});

// ---------- JSON ----------

const isH1 = (n: JSONContent) => n.type === "heading" && (n.attrs?.level ?? 1) === 1;

/** 拿掉章節，回到一段一段的內容 */
export const flatten = (content: JSONContent[] = []): JSONContent[] => content.flatMap((n) => (n.type === CHAPTER ? (n.content ?? []) : [n]));

/** 一段一段的內容分成章節 */
export function toChapters(content: JSONContent[] = []): JSONContent[] {
  const out: JSONContent[] = [];
  for (const n of flatten(content)) {
    if (!out.length || isH1(n)) out.push({ type: CHAPTER, content: [] });
    out[out.length - 1].content!.push(n);
  }
  return out.length ? out : [{ type: CHAPTER, content: [{ type: "heading", attrs: { level: 1 } }] }];
}

// ---------- Yjs ----------

const isChapter = (n: unknown): n is Y.XmlElement => n instanceof Y.XmlElement && n.nodeName === CHAPTER;
const startsChapter = (n: unknown) => n instanceof Y.XmlElement && n.nodeName === "heading" && Number(n.getAttribute("level") ?? 1) === 1;
const copies = (list: unknown[]) => list.map((n) => (n as Y.XmlElement).clone() as Y.XmlElement);

function chapterOf(blocks: Y.XmlElement[]) {
  const c = new Y.XmlElement(CHAPTER);
  c.insert(0, blocks);
  return c;
}

/** 整理成「一個標題 1 一章」；本來就對就什麼都不做，回傳有沒有改。要放在 transact 裡 */
export function normalizeChapters(frag: Y.XmlFragment): boolean {
  let changed = false;
  // 還沒有章節的內容：包起來
  for (let i = 0; i < frag.length; ) {
    if (isChapter(frag.get(i))) {
      i++;
      continue;
    }
    let n = 1;
    while (i + n < frag.length && !isChapter(frag.get(i + n))) n++;
    const c = chapterOf(copies(frag.slice(i, i + n)));
    frag.delete(i, n);
    frag.insert(i, [c]);
    changed = true;
    i++;
  }
  for (let i = 0; i < frag.length; i++) {
    const c = frag.get(i) as unknown as Y.XmlElement;
    const kids = c.toArray();
    if (i > 0 && !startsChapter(kids[0])) {
      const prev = frag.get(i - 1) as unknown as Y.XmlElement;
      prev.insert(prev.length, copies(kids));
      frag.delete(i, 1);
      changed = true;
      i -= 2; // 重看上一章：併進來的裡面可能有標題 1
      continue;
    }
    const at = kids.findIndex((k, j) => j > 0 && startsChapter(k));
    if (at > 0) {
      const next = chapterOf(copies(kids.slice(at)));
      c.delete(at, kids.length - at);
      frag.insert(i + 1, [next]);
      changed = true;
    }
  }
  return changed;
}

// ---------- 編輯時 ----------

/** 第幾章；sub 是第幾個子章節，-1 是章本身；有 block 就是第幾個區塊 */
export interface ChapterAt {
  chapter: number;
  sub: number;
  block?: number;
}

/** 這一章（子章節）的標題最後面的位置 */
export function chapterPos(doc: PMNode, at: ChapterAt): number | null {
  let pos: number | null = null;
  doc.forEach((c, offset, i) => {
    if (i !== at.chapter) return;
    let n = -1;
    c.forEach((node, o, j) => {
      const h2 = node.type.name === "heading" && node.attrs.level === 2;
      if (h2) n++;
      if (at.block !== undefined ? j === at.block : at.sub < 0 ? o === 0 : h2 && n === at.sub) pos = offset + 1 + o + node.nodeSize - 1;
    });
  });
  return pos;
}

/** 整理成一個標題 1 一章；不用改就回傳 null */
export function splitChapters(tr: Transaction): Transaction | null {
  const h1 = (n: PMNode | null | undefined) => n?.type.name === "heading" && n.attrs.level === 1;
  let changed = false;
  // 先併：不是標題 1 開頭的章接到上一章後面
  const joins: number[] = [];
  tr.doc.forEach((c, offset, i) => void (i > 0 && !h1(c.firstChild) && joins.push(offset)));
  for (const at of joins.reverse()) {
    tr.join(at);
    changed = true;
  }
  // 再切：章的中間出現標題 1
  const cuts: number[] = [];
  tr.doc.forEach((c, offset) => c.forEach((n, o, i) => void (i > 0 && h1(n) && cuts.push(offset + 1 + o))));
  for (const at of cuts.reverse()) {
    tr.split(at);
    changed = true;
  }
  const stray: number[] = [];
  tr.doc.forEach((c, offset) => strayBreaks(c).forEach((o) => stray.push(offset + 1 + o)));
  for (const at of stray.reverse()) {
    if (tr.doc.resolve(at).parent.childCount < 2) continue;
    tr.delete(at, at + 1);
    changed = true;
  }
  return changed ? tr : null;
}

/** 文件編輯器的行為 */
export const ChapterKeys = Extension.create({
  name: "banyanChapters",
  priority: 150,
  addKeyboardShortcuts() {
    return {
      // 在章名最前面按 ⌫：章名變回段落，這一章就接到上一章後面
      Backspace: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty || $from.depth < 2 || $from.index(0) === 0 || $from.pos !== $from.start(1) + 1 || !$from.parent.isTextblock) return false;
        if ($from.parent.type.name !== "heading") return false;
        editor.view.dispatch(editor.state.tr.setNodeMarkup($from.before(), editor.schema.nodes.paragraph, { src: $from.parent.attrs.src }).scrollIntoView());
        return true;
      },
      // 在一章最後面按 Delete：下一章接上來
      Delete: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty || $from.depth !== 2 || $from.index(0) >= editor.state.doc.childCount - 1 || $from.pos !== $from.end(1) - 1) return false;
        const at = $from.after(1);
        if (!editor.state.doc.resolve(at).nodeAfter?.firstChild?.isTextblock) return false;
        editor.view.dispatch(editor.state.tr.join(at, 2).scrollIntoView());
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        appendTransaction(trs, _old, state) {
          // 別人改的、復原的不動：對方那邊已經整理過了
          if (!editor.isEditable || !trs.some((t) => t.docChanged)) return null;
          if (trs.some((t) => (t.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin)) return null;
          return splitChapters(state.tr);
        },
        props: {
          // 複製了好幾章：貼上時當成一段一段的內容
          transformPasted(slice) {
            if (slice.content.firstChild?.type.name !== CHAPTER) return slice;
            const blocks: PMNode[] = [];
            slice.content.forEach((c) => (c.type.name === CHAPTER ? c.forEach((n) => void blocks.push(n)) : blocks.push(c)));
            return new Slice(Fragment.fromArray(blocks), Math.max(0, slice.openStart - 1), Math.max(0, slice.openEnd - 1));
          },
        },
      }),
    ];
  },
});

