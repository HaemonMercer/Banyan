// 來源標記在畫面上的部分：一段段從同一張卡片來的內容，只在最前面顯示一個卡片圖示（樣式在 styles.css 的 .src-head）。
import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Store } from "../store/doc";
import { isOuter } from "./blocks";

const cls = (store: Store, id: string) => `src-head${store.cards.has(id) ? "" : " dead"}`;

/** 編輯器用 */
export const sourceDecorations = (store: Store) =>
  Extension.create({
    name: "banyanSourceUi",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            decorations(state) {
              const out: Decoration[] = [];
              let prev: string | null = null;
              state.doc.descendants((node, pos, parent) => {
                if (node.type.name === "chapter") return void (prev = null);
                if (!parent || !isOuter(parent)) return false;
                const src = (node.attrs.src as string | null) ?? null;
                if (src && src !== prev) out.push(Decoration.node(pos, pos + node.nodeSize, { class: cls(store, src) }));
                prev = src;
                return false;
              });
              return out.length ? DecorationSet.create(state.doc, out) : null;
            },
          },
        }),
      ];
    },
  });

/** 不編輯時的顯示用：root 是內容的最外層 */
export function markSources(root: HTMLElement, store: Store) {
  for (const chapter of root.children as Iterable<Element>) {
    let prev: string | null = null;
    for (const el of chapter.children as Iterable<Element>) {
      const src = el.getAttribute("data-src");
      if (src && src !== prev) el.className = cls(store, src);
      prev = src;
    }
  }
}

/** 點到的是不是來源標記；是就回傳卡片 id。圖示畫在那一段的左邊外面 */
export function sourceAt(e: { target: EventTarget | null; clientX: number; clientY: number }): string | null {
  const el = e.target instanceof Element ? e.target.closest<HTMLElement>(".src-head") : null;
  if (!el) return null;
  const r = el.getClientRects()[0]; // 跨頁的段落，圖示在第一頁
  return e.clientX < r.left && e.clientY < r.top + 40 ? el.dataset.src! : null;
}
