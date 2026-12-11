// 文件的來源標記（spec「文件組件」）：從卡片複製來的最外層區塊，src 是那張卡片的 id。
// 只有文件用；卡片的語法沒有 src，所以內容搬回卡片時標記自然消失。
import { Extension } from "@tiptap/core";

export const SourceMark = Extension.create({
  name: "banyanSource",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading", "blockquote", "codeBlock", "horizontalRule", "bulletList", "orderedList", "taskList"],
        attributes: {
          src: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-src"),
            renderHTML: (a) => (a.src ? { "data-src": a.src as string } : {}),
          },
        },
      },
    ];
  },
});
