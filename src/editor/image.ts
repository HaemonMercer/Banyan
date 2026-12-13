// 圖片區塊（spec「媒體庫（Drawer）與貼上圖片」）：引用媒體庫的一份媒體，只存媒體 id 和寬度。
// 這裡是語法定義（資料層、Markdown 轉換也會用，不放 React）；編輯器裡的顯示、貼上與拖放在 imageUi.tsx。
// Markdown 寫成 ![名字](banyan:media/<id>)，貼回 Banyan 會變回圖片區塊。
import { Node } from "@tiptap/core";

export const IMAGE = "image";
export const MEDIA_URL = "banyan:media/";

const TOKEN = "banyanImage";
const LINE = /^ {0,3}!\[([^\]\n]*)\]\(banyan:media\/([0-9a-f]{64})\)[ \t]*(?:\n|$)/;

export const Image = Node.create({
  name: IMAGE,
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      media: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-media"),
        renderHTML: (attrs) => ({ "data-media": attrs.media }),
      },
      /** 寬度（像素）；null 是預設寬度（原本的寬度，但不超過內文） */
      width: {
        default: null,
        parseHTML: (el) => (el.getAttribute("data-width") ? Number(el.getAttribute("data-width")) : null),
        renderHTML: (attrs) => (attrs.width ? { "data-width": attrs.width } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: "figure[data-media]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["figure", { class: "image-block", ...HTMLAttributes }];
  },
  // 純文字（搜尋、字數）時圖片佔一個字
  extendNodeSchema(ext) {
    return ext.name === IMAGE ? { leafText: () => "￼" } : {};
  },

  // 自己的 token 名字：Markdown 一般的 ![](網址) 也叫 image，不能接到這裡
  markdownTokenName: TOKEN,
  markdownTokenizer: {
    name: TOKEN,
    level: "block",
    start: (src: string) => src.match(/^ {0,3}!\[[^\]\n]*\]\(banyan:media\//m)?.index ?? -1,
    tokenize(src: string) {
      const m = LINE.exec(src);
      return m ? { type: TOKEN, raw: m[0], text: m[1], attributes: { media: m[2] } } : undefined;
    },
  },
  parseMarkdown: (token, h) => h.createNode(IMAGE, { media: (token as { attributes?: { media?: string } }).attributes?.media ?? null }, []),
  renderMarkdown: (node) => `![${(node.attrs?.name as string | undefined) ?? ""}](${MEDIA_URL}${node.attrs?.media ?? ""})`,
});
