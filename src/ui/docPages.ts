// 文件的每一頁從內容的哪個位置開始：用看不見的編輯器照一樣的樣式排一次，再去量。
// 不量畫面上那一份，因為別人正在編輯時裡面夾著游標，連結的寫法也不一樣。
import { EditorState } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { CARD_LINK } from "../editor/cardLink";
import { linkSerializer } from "../editor/cardLinkUi";
import { docSchema } from "../editor/markdown";
import { chapterNode } from "../store/docs";
import type { Store } from "../store/doc";
import { PAGE_GAP, pageBox, type PageSetup } from "../store/paper";

/** 第 ch 章每一頁的開頭在這一章的哪個位置，最後多一個結尾；null 是量不出來。pages 是負的就自己數有幾頁 */
export function pageCuts(store: Store, docId: string, ch: number, page: PageSetup, pages: number): number[] | null {
  const chapter = chapterNode(store, docId, ch);
  if (!chapter) return null;
  const box = pageBox(page);
  const step = box.cw + 2 * box.m + PAGE_GAP;
  const host = document.createElement("div");
  host.className = "doc-view";
  host.style.cssText = `position:fixed;inset:auto;left:-100000px;top:0;width:${box.w}px;visibility:hidden;pointer-events:none;--pw:${box.w}px;--ph:${box.h}px;--m:${box.m}px;--cw:${box.cw}px;--ch:${box.ch}px;--gap:${PAGE_GAP}px;--rgap:0px`;
  document.body.append(host);
  const links = linkSerializer(docSchema, store.doc, "view");
  const view = new EditorView(host, {
    state: EditorState.create({ doc: docSchema.node("doc", null, [chapter]) }),
    editable: () => false,
    attributes: { class: "md view doc-body" },
    nodeViews: { [CARD_LINK]: (node) => ({ dom: links.serializeNode(node) as HTMLElement }) },
  });
  try {
    const section = view.dom.querySelector("section")!;
    const left = section.getBoundingClientRect().left;
    if (pages < 0) pages = Math.max(1, Math.round((section.scrollWidth + 2 * box.m + PAGE_GAP) / (box.cw + 2 * box.m + PAGE_GAP)));
    const pageOf = (r: { left: number }) => Math.floor((r.left - left + step / 4) / step);
    /** 裡面第一個在第 n 頁以後的位置；start 是內容開頭在整份的位置 */
    const find = (parent: PMNode, start: number, n: number): number | null => {
      let pos = start;
      for (let i = 0; i < parent.childCount; i++) {
        const node = parent.child(i);
        const dom = view.nodeDOM(pos);
        const rects = dom instanceof HTMLElement ? [...dom.getClientRects()] : [];
        if (rects.length) {
          if (pageOf(rects[0]) >= n) return pos;
          if (pageOf(rects[rects.length - 1]) >= n) {
            if (!node.isTextblock) return find(node, pos + 1, n) ?? pos + node.nodeSize;
            let a = pos + 1;
            let z = pos + node.nodeSize - 1;
            const end = z;
            while (a < z) {
              const mid = (a + z) >> 1;
              if (pageOf(view.coordsAtPos(mid, 1)) >= n) z = mid;
              else a = mid + 1;
            }
            return a < end ? a : pos + node.nodeSize;
          }
        }
        pos += node.nodeSize;
      }
      return null;
    };
    // 整份的第 0 格是章的開頭，所以內容從 1 開始
    return Array.from({ length: pages + 1 }, (_, n) => (n === 0 ? 0 : n === pages ? chapter.content.size : (find(chapter, 1, n) ?? chapter.content.size + 1) - 1));
  } finally {
    view.destroy();
    host.remove();
  }
}
