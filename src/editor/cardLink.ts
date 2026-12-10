// 雙向連結（spec「雙向連結（@）」）：連到別張卡片的行內節點，只存對方卡片的 id，名字顯示時才查。
// 這裡是語法定義（資料層也會用，不放 React）；編輯器裡的顯示與 @ 選單在 cardLinkUi.tsx。
import { mergeAttributes, Node } from "@tiptap/core";

export const CARD_LINK = "cardLink";

export const CardLink = Node.create({
  name: CARD_LINK,
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-card-link"),
        renderHTML: (attrs) => ({ "data-card-link": attrs.id }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-card-link]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes({ class: "card-link" }, HTMLAttributes)];
  },
  // 算文字時連結佔一個字，和它在文件裡的長度一樣；也讓只有連結的區塊不會被當成空的
  extendNodeSchema(ext) {
    return ext.name === CARD_LINK ? { leafText: () => "￼" } : {};
  },
  addKeyboardShortcuts() {
    // 整個刪掉，不靠瀏覽器處理不可編輯的元素
    const remove = (dir: -1 | 1) => () => {
      const { state, view } = this.editor;
      const { $head, empty } = state.selection;
      const node = dir < 0 ? $head.nodeBefore : $head.nodeAfter;
      if (!empty || node?.type.name !== CARD_LINK) return false;
      const at = $head.pos;
      view.dispatch(state.tr.delete(Math.min(at, at + dir), Math.max(at, at + dir)).scrollIntoView());
      return true;
    };
    return { Backspace: remove(-1), Delete: remove(1) };
  },
});
