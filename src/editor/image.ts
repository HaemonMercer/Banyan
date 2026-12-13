// 媒體區塊（spec「媒體庫（Drawer）與貼上圖片」「卡片內文的區塊」）：引用媒體庫的一份媒體（圖片、影片、PDF、網頁、附件），
// 只存媒體 id、寬度和網頁的樣式。名字還是 image，舊的內容不用轉換。
// 這裡是語法定義（資料層、Markdown 轉換也會用，不放 React）；編輯器裡的顯示、貼上與拖放在 imageUi.ts。
// Markdown：圖片寫成 ![名字](banyan:media/<id>)，其他檔案寫成 [名字](banyan:media/<id>)，貼回 Banyan 會變回媒體區塊；
// 網頁書籤、嵌入影片寫成一般的連結 [標題](網址)。
import { Node } from "@tiptap/core";

export const IMAGE = "image";
export const MEDIA_URL = "banyan:media/";

const TOKEN = "banyanImage";
const LINE = /^ {0,3}!?\[([^\]\n]*)\]\(banyan:media\/([0-9a-f]{64})\)[ \t]*(?:\n|$)/;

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
      /** 網頁書籤的樣子："row" 是一列（小）；null 是卡片 */
      view: {
        default: null,
        parseHTML: (el) => (el.getAttribute("data-view") === "row" ? "row" : null),
        renderHTML: (attrs) => (attrs.view === "row" ? { "data-view": "row" } : {}),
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
    start: (src: string) => src.match(/^ {0,3}!?\[[^\]\n]*\]\(banyan:media\//m)?.index ?? -1,
    tokenize(src: string) {
      const m = LINE.exec(src);
      return m ? { type: TOKEN, raw: m[0], text: m[1], attributes: { media: m[2] } } : undefined;
    },
  },
  parseMarkdown: (token, h) => h.createNode(IMAGE, { media: (token as { attributes?: { media?: string } }).attributes?.media ?? null }, []),
  // jsonToMarkdown 會先補上 name、kind、url
  renderMarkdown: (node) => {
    const name = (node.attrs?.name as string | undefined) ?? "";
    const kind = (node.attrs?.kind as string | undefined) ?? "image";
    const url = node.attrs?.url as string | undefined;
    if ((kind === "web" || kind === "embed") && url) return `[${name}](${url})`;
    return `${kind === "image" ? "!" : ""}[${name}](${MEDIA_URL}${node.attrs?.media ?? ""})`;
  },
});
