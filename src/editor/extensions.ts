// Markdown Editor 的語法設定（spec「第一步：Markdown 語法」）。
// 編輯器、資料層的 Markdown 轉換、白板上的唯讀顯示都用這一份，所以這裡不放 React 和協作的東西。
import { Extension, InputRule, markInputRule, textblockTypeInputRule, wrappingInputRule, type AnyExtension } from "@tiptap/core";
import { Bold } from "@tiptap/extension-bold";
import { Italic } from "@tiptap/extension-italic";
import { Strike } from "@tiptap/extension-strike";
import { HorizontalRule } from "@tiptap/extension-horizontal-rule";
import { OrderedList, TaskItem, TaskList } from "@tiptap/extension-list";
import { StarterKit } from "@tiptap/starter-kit";
import { CardLink } from "./cardLink";
import { Image } from "./image";

// 內建的粗體、斜體、刪除線規則要求符號前面是空白，中文常常不空格，所以改成「前面不是同一個符號」就好。
export const BOLD_STAR = /(?<!\*)(\*\*(?!\s)([^*]+?)(?<!\s)\*\*)$/;
export const BOLD_UNDERSCORE = /(?<![_\w])(__(?!\s)([^_]+?)(?<!\s)__)$/;
export const ITALIC_STAR = /(?<!\*)(\*(?!\s)([^*]+?)(?<!\s)\*)$/;
export const ITALIC_UNDERSCORE = /(?<![_\w])(_(?!\s)([^_]+?)(?<!\s)_)$/;
export const STRIKE = /(?<!~)(~~(?!\s)([^~]+?)(?<!\s)~~)$/;
export const LINK = /(?<!!)\[([^\]]+)\]\((\S+?)\)$/;

const CjkBold = Bold.extend({
  addInputRules() {
    return [markInputRule({ find: BOLD_STAR, type: this.type }), markInputRule({ find: BOLD_UNDERSCORE, type: this.type })];
  },
});

const CjkItalic = Italic.extend({
  addInputRules() {
    return [markInputRule({ find: ITALIC_STAR, type: this.type }), markInputRule({ find: ITALIC_UNDERSCORE, type: this.type })];
  },
});

const CjkStrike = Strike.extend({
  addInputRules() {
    return [markInputRule({ find: STRIKE, type: this.type })];
  },
});

// 分隔線要打完 --- 再按 Enter 才轉換（見 BlockKeys），所以拿掉打字當下就轉換的規則。
const Divider = HorizontalRule.extend({
  addInputRules() {
    return [];
  },
});

// 編號清單也接受 1) 這種寫法
const Numbered = OrderedList.extend({
  addInputRules() {
    return [
      ...(this.parent?.() ?? []),
      wrappingInputRule({
        find: /^(\d+)\)\s$/,
        type: this.type,
        getAttributes: (m) => ({ start: +m[1] }),
        joinPredicate: (m, node) => node.childCount + node.attrs.start === +m[1],
      }),
    ];
  },
});

/** 打 Markdown 的區塊語法：#### 以下當標題 3。[字](網址) 變連結在 LinkRule */
const ExtraRules = Extension.create({
  name: "banyanRules",
  addInputRules() {
    const { schema } = this.editor;
    return [
      textblockTypeInputRule({ find: /^#{4,6}\s$/, type: schema.nodes.heading, getAttributes: { level: 3 } }),
    ];
  },
});

const LinkRule = Extension.create({
  name: "banyanLinkRule",
  addInputRules() {
    const { schema } = this.editor;
    return [
      new InputRule({
        find: LINK,
        handler: ({ state, range, match }) => {
          const [, text, href] = match;
          const link = schema.marks.link.create({ href });
          state.tr.replaceWith(range.from, range.to, schema.text(text, [link])).removeStoredMark(schema.marks.link);
        },
      }),
    ];
  },
});

/** Enter：--- 變分隔線、``` 變程式碼區塊；程式碼區塊最後一行是空的再按 Enter 就跳出 */
const BlockKeys = Extension.create({
  name: "banyanBlockKeys",
  priority: 200,
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty) return false;
        const parent = $from.parent;
        if (parent.type.name === "paragraph" && $from.parentOffset === parent.content.size) {
          const text = parent.textContent;
          const start = $from.before();
          if (/^(-{3,}|\*{3,}|_{3,})$/.test(text)) {
            return editor
              .chain()
              .deleteRange({ from: start, to: $from.after() })
              .insertContentAt(start, [{ type: "horizontalRule" }, { type: "paragraph" }])
              .setTextSelection(start + 2)
              .run();
          }
          const code = /^```([\w+-]*)$/.exec(text);
          if (code) {
            return editor
              .chain()
              .deleteRange({ from: $from.start(), to: $from.end() })
              .setCodeBlock({ language: code[1] || null } as { language: string })
              .run();
          }
        }
        if (parent.type.name === "codeBlock" && $from.parentOffset === parent.content.size && parent.textContent.endsWith("\n")) {
          return editor
            .chain()
            .command(({ tr }) => {
              tr.delete($from.pos - 1, $from.pos);
              return true;
            })
            .exitCode()
            .run();
        }
        return false;
      },
    };
  },
});

const COMMON = {
  bold: false,
  italic: false,
  strike: false,
  horizontalRule: false,
  orderedList: false,
  underline: false,
  undoRedo: false,
  trailingNode: false,
  dropcursor: false,
  link: {
    openOnClick: false,
    autolink: true,
    linkOnPaste: true,
    defaultProtocol: "https",
    // 標註連結 banyan:anno/… 要留著（spec「標註」）；不用 protocols，免得 linkify 自動把 banyan: 變連結
    isAllowedUri: (url: string, ctx: { defaultValidate(url: string): boolean }) => url.startsWith("banyan:anno/") || ctx.defaultValidate(url),
  },
} as const;

/** 表格的格子：只有段落和行內格式 */
export const inlineExtensions: AnyExtension[] = [
  StarterKit.configure({ ...COMMON, heading: false, blockquote: false, bulletList: false, listItem: false, listKeymap: false, codeBlock: false }),
  CjkBold,
  CjkItalic,
  CjkStrike,
  CardLink,
  LinkRule,
];

/** 編輯器與 Markdown 轉換共用的語法（不含協作、佔位字這些只有編輯器才需要的） */
export const syntaxExtensions: AnyExtension[] = [
  StarterKit.configure({
    ...COMMON,
    heading: { levels: [1, 2, 3] },
    codeBlock: { exitOnTripleEnter: false, defaultLanguage: null },
  }),
  CjkBold,
  CjkItalic,
  CjkStrike,
  Divider,
  Numbered,
  TaskList,
  TaskItem.configure({ nested: true }),
  CardLink,
  Image,
  ExtraRules,
  LinkRule,
  BlockKeys,
];
