// Markdown Editor（spec「第一步：Markdown 語法」，設計圖 21–21d）。
// RichEditor：可編輯，直接綁定 Yjs 的文件片段，內容即時存進資料、可以多處同時編輯。
// RichView：不編輯時的顯示（白板上的卡片與文字），不建編輯器，比較省。
import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Collaboration } from "@tiptap/extension-collaboration";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor } from "@tiptap/react";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type * as Y from "yjs";
import { syntaxExtensions } from "./extensions";
import { useApp, useSnapshot } from "../ui/app-state";
import { CARD_LINK } from "./cardLink";
import { editorCardLink, linkAt, linkSerializer, MentionMenu } from "./cardLinkUi";
import { fragmentToJSON, jsonToMarkdown, linkIds, linkTarget, markdownToJSON, schema } from "./markdown";
import { openUrl } from "./openUrl";
import { BlockHandles, SlashMenu } from "./BlockTools";
import { createBlockUi, type SlashKeys } from "./blockUi";

const MARKDOWN_HINT =
  /(^|\n)\s{0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s?|```|~~~|\[[ xX]?\]\s)|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|`[^`]+`|\[[^\]]+\]\([^)]+\)|(^|\n)(-{3,}|\*{3,}|_{3,})\s*(\n|$)/;

/** 只有編輯器需要的：復原鍵、貼上 Markdown、複製成 Markdown */
const editorOnly = (doc: Y.Doc) => Extension.create({
  name: "banyanEditorOnly",
  priority: 1000,
  addKeyboardShortcuts() {
    // 編輯中的 ⌘Z 只復原文字：剛轉換的語法先還原成符號；沒東西可復原也不交給白板
    return {
      "Mod-z": ({ editor }) => editor.commands.undoInputRule() || editor.commands.undo() || true,
      "Mod-Shift-z": ({ editor }) => editor.commands.redo() || true,
      "Mod-y": ({ editor }) => editor.commands.redo() || true,
    };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        props: {
          handlePaste(view, event) {
            const data = event.clipboardData;
            if (!data || data.getData("text/html")) return false; // 網頁內容交給編輯器，只留支援的格式
            const text = data.getData("text/plain");
            if (!text || !MARKDOWN_HINT.test(text)) return false;
            if (view.state.selection.$from.parent.type.spec.code) return false;
            return editor.commands.insertContent(markdownToJSON(text).content ?? []);
          },
          clipboardTextSerializer(slice) {
            return jsonToMarkdown({ type: "doc", content: slice.content.toJSON() ?? [] }, doc).trim();
          },
          clipboardSerializer: linkSerializer(editor.schema, doc, "copy"),
          handleClick(_view, _pos, event) {
            if (!(event.metaKey || event.ctrlKey)) return false;
            const a = (event.target as HTMLElement).closest("a");
            const href = a?.getAttribute("href");
            if (!href) return false;
            openUrl(href);
            return true;
          },
        },
      }),
    ];
  },
});

/** 在標題（最前面的標題）下面放一塊不屬於內容的東西，例如卡片的屬性。
 *  每個編輯器要有自己的一塊：兩個編輯器共用同一個元素會互相搶，變成無限迴圈 */
const afterTitle = Extension.create({
    name: "banyanAfterTitle",
    addStorage() {
      const el = document.createElement("div");
      el.contentEditable = "false";
      el.className = "md-slot";
      return { el };
    },
    addProseMirrorPlugins() {
      const el = this.storage.el as HTMLElement;
      return [
        new Plugin({
          props: {
            decorations(state) {
              const first = state.doc.firstChild;
              const pos = first?.type.name === "heading" ? first.nodeSize : 0;
              return DecorationSet.create(state.doc, [Decoration.widget(pos, el, { side: -1, key: "after-title", stopEvent: () => true, ignoreSelection: true })]);
            },
          },
        }),
      ];
    },
  });

export interface CaretAt {
  x: number;
  y: number;
  scrollTop: number;
}

interface EditorProps {
  fragment: Y.XmlFragment;
  className?: string;
  /** 整份是空的時候顯示的佔位字 */
  placeholder?: string;
  autoFocus?: boolean;
  /** 開始編輯時游標落在畫面上的這個位置（雙擊的地方），scrollTop 是當時捲到哪裡；沒有就放在最後 */
  caretAt?: CaretAt | null;
  /** 這台裝置改了內容（別的裝置同步過來的、復原的不算） */
  onChange?(): void;
  onBlur?(): void;
  /** 顯示區塊把手（白板上的文字物件不顯示） */
  handles?: boolean;
  /** 放在標題下面、不屬於內容的東西 */
  below?: React.ReactNode;
}

export function RichEditor({ fragment, className, placeholder, autoFocus, caretAt, onChange, onBlur, handles = true, below }: EditorProps) {
  // 有沒有「標題下面」在建立編輯器時就決定
  const [hasBelow] = useState(below !== undefined);
  const cb = useRef({ onChange, onBlur });
  cb.current = { onChange, onBlur };
  const { store } = useApp();
  const slashKeys = useRef<SlashKeys>({ current: null }).current;
  const mentionKeys = useRef<SlashKeys>({ current: null }).current;
  const editor = useEditor(
    {
      extensions: [
        ...syntaxExtensions.filter((e) => e.name !== CARD_LINK),
        editorCardLink(store),
        Collaboration.configure({ fragment }),
        Placeholder.configure({
          placeholder: ({ editor, node }) =>
            node.type.name === "heading" ? `標題 ${node.attrs.level}` : editor.isEmpty ? (placeholder ?? "") : "",
        }),
        editorOnly(store.doc),
        createBlockUi(slashKeys, mentionKeys),
        ...(hasBelow ? [afterTitle] : []),
      ],
      autofocus: autoFocus ? "end" : false,
      onCreate: ({ editor }) => {
        if (!autoFocus || !caretAt) return;
        const scroller = editor.view.dom.closest(".scrollable");
        if (scroller) scroller.scrollTop = caretAt.scrollTop;
        // 點在內容外面（卡片的留白）時，算到最靠近的文字
        const r = editor.view.dom.getBoundingClientRect();
        const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
        const hit = editor.view.posAtCoords({
          left: clamp(caretAt.x, r.left + 1, r.right - 1),
          top: clamp(caretAt.y, r.top + 1, r.bottom - 1),
        });
        if (hit) editor.chain().setTextSelection(hit.pos).focus(null, { scrollIntoView: false }).run();
      },
      editorProps: { attributes: { class: `md ${className ?? ""}`, spellcheck: "false" } },
      onUpdate: ({ transaction }) => {
        if (!transaction.getMeta(ySyncPluginKey)?.isChangeOrigin) cb.current.onChange?.();
      },
      onBlur: () => cb.current.onBlur?.(),
    },
    [fragment],
  );
  const slot = hasBelow ? (editor?.storage as unknown as Record<string, { el: HTMLElement } | undefined>)?.banyanAfterTitle?.el : undefined;
  return (
    <LinkTips>
      <EditorContent editor={editor} />
      {slot && createPortal(below, slot)}
      {editor && handles && <BlockHandles editor={editor} />}
      {editor && <SlashMenu editor={editor} keys={slashKeys} />}
      {editor && <MentionMenu editor={editor} keys={mentionKeys} fragment={fragment} />}
    </LinkTips>
  );
}

/** 不編輯時的顯示：跟著資料更新 */
export function RichView({ fragment, className }: { fragment: Y.XmlFragment; className?: string }) {
  const { store } = useApp();
  useSnapshot(store);
  // 連到的卡片改名或被刪除時要重畫
  const names = JSON.stringify(linkIds(fragment).map((id) => linkTarget(store.doc, id)));
  const serializer = useMemo(() => linkSerializer(schema, store.doc, "view"), [store]);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const render = () => {
      try {
        const node = schema.nodeFromJSON(fragmentToJSON(fragment));
        el.replaceChildren(serializer.serializeFragment(node.content));
      } catch {
        el.textContent = "";
      }
    };
    render();
    fragment.observeDeep(render);
    return () => fragment.unobserveDeep(render);
  }, [fragment, names, serializer]);
  return (
    <LinkTips>
      <div ref={ref} className={`md view ${className ?? ""}`} />
    </LinkTips>
  );
}

/** 滑過連結時的深色提示：網址與「⌘ 點擊」（設計圖 21d） */
function LinkTips({ children }: { children: React.ReactNode }) {
  const { openLink } = useApp();
  const [tip, setTip] = useState<{ href: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!tip) return;
    const hide = () => setTip(null);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("wheel", hide, true);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("wheel", hide, true);
    };
  }, [tip]);
  return (
    <div
      className="md-wrap"
      onMouseOver={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        const href = a?.getAttribute("href");
        if (!a || !href) return setTip(null);
        const r = a.getBoundingClientRect();
        setTip({ href, x: r.left + r.width / 2, y: r.top });
      }}
      onMouseLeave={() => setTip(null)}
      onMouseDown={() => setTip(null)}
      onClick={(e) => {
        // 連到別張卡片：點一下就打開（白板上沒在編輯的卡片由 Canvas 處理，因為按下時指標已經被畫布接走）
        const id = linkAt(e.target);
        if (id) openLink(id);
      }}
    >
      {children}
      {tip &&
        createPortal(
          <span className="link-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
            {tip.href.replace(/^https?:\/\//, "")}
            <kbd>⌘ 點擊</kbd>
          </span>,
          document.body,
        )}
    </div>
  );
}
