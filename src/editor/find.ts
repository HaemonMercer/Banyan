// 尋找與取代（spec「尋找與取代」）：在一份文件的編輯器裡找字、標出來、換掉。
// 找到的字用裝飾標出來（不改內容）；尋找列（ui/FindBar）透過這裡的函式操作，不直接碰編輯器。
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { redo, undo, yUndoPluginKey } from "@tiptap/y-tiptap";

export interface Hit {
  from: number;
  to: number;
}

export interface FindQuery {
  text: string;
  /** 大小寫要相同 */
  cs: boolean;
  /** 現在是第幾個 */
  current: number;
}

interface FindState extends FindQuery {
  hits: Hit[];
  deco: DecorationSet;
}

const findKey = new PluginKey<FindState>("find");

/** 整份裡所有符合的地方：一段一段找，不跨段落；粗體、連結裡的字照樣找得到 */
export function findHits(doc: PMNode, text: string, cs: boolean): Hit[] {
  const out: Hit[] = [];
  if (!text) return out;
  const q = cs ? text : text.toLowerCase();
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let s = "";
    /** 第 i 個字在文件裡的位置 */
    const at: number[] = [];
    node.forEach((child, off) => {
      const start = pos + 1 + off;
      if (child.isText) for (let i = 0; i < child.text!.length; i++) (s += child.text![i]), at.push(start + i);
      // 卡片連結這類的東西不算字
      else (s += "￼"), at.push(start);
    });
    const hay = cs ? s : s.toLowerCase();
    for (let i = hay.indexOf(q); i >= 0 && hay.length === s.length; i = hay.indexOf(q, i + q.length)) out.push({ from: at[i], to: at[i + q.length - 1] + 1 });
    return false;
  });
  return out;
}

const deco = (doc: PMNode, hits: Hit[], current: number) =>
  DecorationSet.create(doc, hits.map((h, i) => Decoration.inline(h.from, h.to, { class: i === current ? "find-hit current" : "find-hit" })));

/** 每個裝了尋找的編輯器 */
const views = new Set<EditorView>();
const listeners = new Set<() => void>();
let version = 0;
const notify = () => {
  version++;
  listeners.forEach((l) => l());
};
/** 給 useSyncExternalStore：找到的東西或編輯器變了 */
export const onFindChange = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
export const findVersion = () => version;

/** 在 el 裡面的那個編輯器 */
export const viewIn = (el: Element | null | undefined): EditorView | null => (el && [...views].find((v) => el.contains(v.dom))) || null;

export const FindExtension = Extension.create({
  name: "banyanFind",
  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findKey,
        state: {
          init: () => ({ text: "", cs: false, current: 0, hits: [], deco: DecorationSet.empty }),
          apply(tr, v, _old, state) {
            const meta = tr.getMeta(findKey) as Partial<FindQuery> | undefined;
            if (!meta && !tr.docChanged) return v;
            const q = { ...v, ...meta };
            const hits = meta?.text !== undefined || meta?.cs !== undefined || tr.docChanged ? findHits(state.doc, q.text, q.cs) : v.hits;
            const current = Math.max(0, Math.min(hits.length - 1, q.current));
            return { text: q.text, cs: q.cs, current, hits, deco: deco(state.doc, hits, current) };
          },
        },
        props: { decorations: (state) => findKey.getState(state)?.deco },
        view(view) {
          views.add(view);
          notify();
          return {
            update(v, prev) {
              if (findKey.getState(v.state) !== findKey.getState(prev)) notify();
            },
            destroy() {
              views.delete(view);
              notify();
            },
          };
        },
      }),
    ];
  },
});

export const findState = (view: EditorView): FindState | undefined => findKey.getState(view.state);

export function setFind(view: EditorView, q: Partial<FindQuery>) {
  view.dispatch(view.state.tr.setMeta(findKey, q).setMeta("addToHistory", false));
}

/** 第一個在游標後面的 */
export const hitAfter = (hits: Hit[], pos: number) => Math.max(0, hits.findIndex((h) => h.from >= pos));

/** 取代要自己成為一步復原，不和前後打的字併在一起 */
const cut = (view: EditorView) => yUndoPluginKey.getState(view.state)?.undoManager.stopCapturing();

/** 在尋找列裡按 ⌘Z：復原文件，不是復原輸入框 */
export function undoDoc(view: EditorView, again: boolean) {
  return (again ? redo : undo)(view.state);
}

/** 換掉現在這一個，跳到下一個；保留原來的樣式 */
export function replaceOne(view: EditorView, text: string): boolean {
  const s = findState(view);
  const hit = s?.hits[s.current];
  if (!s || !hit) return false;
  const tr = view.state.tr.insertText(text, hit.from, hit.to);
  const next = hitAfter(findHits(tr.doc, s.text, s.cs), hit.from + text.length);
  cut(view);
  view.dispatch(tr.setMeta(findKey, { current: next }));
  cut(view);
  return true;
}

/** 全部換掉，一次就能復原；回傳換了幾個 */
export function replaceAll(view: EditorView, text: string): number {
  const s = findState(view);
  if (!s?.hits.length) return 0;
  const tr = view.state.tr;
  for (const h of [...s.hits].reverse()) tr.insertText(text, h.from, h.to);
  cut(view);
  view.dispatch(tr.setMeta(findKey, { current: 0 }));
  cut(view);
  return s.hits.length;
}

/** 結束尋找：游標停在現在這一個 */
export function endFind(view: EditorView, select: boolean) {
  const s = findState(view);
  const hit = s?.hits[s.current];
  const tr = view.state.tr.setMeta(findKey, { text: "" }).setMeta("addToHistory", false);
  if (select && hit && view.editable) tr.setSelection(TextSelection.create(tr.doc, hit.from, hit.to));
  view.dispatch(tr);
  if (select && hit && view.editable) view.focus();
}
