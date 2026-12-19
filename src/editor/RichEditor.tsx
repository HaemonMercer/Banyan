// Markdown Editor（spec「第一步：Markdown 語法」，設計圖 21–21d）。
// RichEditor：可編輯，直接綁定 Yjs 的文件片段，內容即時存進資料、可以多處同時編輯。
// RichView：不編輯時的顯示（白板上的卡片與文字），不建編輯器，比較省。
import { Extension, type AnyExtension } from "@tiptap/core";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Collaboration } from "@tiptap/extension-collaboration";
import { CollaborationCaret } from "@tiptap/extension-collaboration-caret";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor } from "@tiptap/react";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import type { EditorView } from "@tiptap/pm/view";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type * as Y from "yjs";
import { inlineExtensions, syntaxExtensions } from "./extensions";
import { useApp } from "../ui/app-state";
import { CARD_LINK } from "./cardLink";
import { editorCardLink, linkAt, linkSerializer, MentionMenu } from "./cardLinkUi";
import { docExtensions, docSchema, fragmentToJSON, jsonToMarkdown, linkIds, linkTarget, isMarkdown, markdownToJSON, schema } from "./markdown";
import { markSources, sourceDecorations } from "./sourceUi";
import { openUrl } from "./openUrl";
import { openAnnoLink } from "../media/readerNav";
import { BlockHandles, caretOnPage, SlashMenu, type DragOut } from "./BlockTools";
import { useSync } from "../sync/ctx";
import type { Sync } from "../sync/session";
import { ChapterKeys, chapterPos, toChapters, type ChapterAt } from "./chapters";
import { dropLastDoc, keepLastDoc } from "./lastDoc";
import { createBlockUi, type SlashKeys } from "./blockUi";
import { FindExtension } from "./find";
import { hydrateImages, ImageEditing } from "./imageUi";
import { flattenTables } from "./tables";


/** 只有編輯器需要的：復原鍵、貼上 Markdown、複製成 Markdown */
const editorOnly = (doc: Y.Doc, inline: boolean) => Extension.create({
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
            if (inline || !data || data.getData("text/html")) return false; // 網頁內容交給編輯器，只留支援的格式
            const text = data.getData("text/plain");
            if (!text || view.state.selection.$from.parent.type.spec.code || !isMarkdown(text)) return false;
            return editor.commands.insertContent(markdownToJSON(text).content ?? []);
          },
          transformPastedHTML: (html) => (inline ? html : flattenTables(html)),
          clipboardTextSerializer(slice) {
            return jsonToMarkdown({ type: "doc", content: slice.content.toJSON() ?? [] }, doc).trim();
          },
          clipboardSerializer: linkSerializer(editor.schema, doc, "copy"),
          handleClick(_view, _pos, event) {
            const a = (event.target as HTMLElement).closest("a");
            const href = a?.getAttribute("href");
            // 標註連結：點一下就打開檔案、跳到那則標註（spec「記成想法」）
            if (openAnnoLink(href)) return true;
            if (!(event.metaKey || event.ctrlKey)) return false;
            if (!href) return false;
            openUrl(href);
            return true;
          },
        },
      }),
    ];
  },
});

/** 表格的格子：換格、復原、貼上表格都交給表格處理 */
export interface CellKeys {
  key(e: KeyboardEvent, view: EditorView): boolean;
  undo(redo: boolean): void;
  paste(data: DataTransfer): boolean;
}

const cellExtension = (keys: { current: CellKeys | undefined }) =>
  Extension.create({
    name: "banyanCell",
    priority: 1050, // 比 @ 選單（1100）晚、比一般按鍵早
    addProseMirrorPlugins() {
      const editor = this.editor;
      return [
        new Plugin({
          props: {
            handleKeyDown(view, e) {
              // 注音選字的 Enter 不算；WebKit 選完字才送出的那個 Enter 是 229
              if (e.isComposing || e.keyCode === 229) return false;
              const k = e.key.toLowerCase();
              let done = false;
              if ((e.metaKey || e.ctrlKey) && (k === "z" || k === "y")) {
                const redo = k === "y" || e.shiftKey;
                if (redo || !editor.commands.undoInputRule()) keys.current?.undo(redo);
                done = true;
              } else done = keys.current?.key(e, view) ?? false;
              if (done) e.stopPropagation(); // 編輯器馬上會換掉，不要讓畫布再處理一次
              return done;
            },
            handlePaste: (_view, e) => (e.clipboardData && keys.current?.paste(e.clipboardData)) || false,
          },
        }),
      ];
    },
  });

/** 別人的文字游標（設計圖 40）；自己的其他視窗不顯示 */
const carets = (sync: Sync, fragment: Y.XmlFragment) =>
  CollaborationCaret.configure({
    // 拆開的工作區：內容在哪份文件就用那份的連線
    provider: sync.providerOf(fragment.doc),
    user: { id: sync.userId, name: "", color: "#9b9a97" },
    render: (user) => {
      const el = document.createElement("span");
      if (user.id === sync.userId || !user.name) return el;
      el.className = "caret";
      el.style.setProperty("--c", user.color);
      const name = document.createElement("span");
      name.className = "remote-name";
      name.textContent = user.name;
      el.append(name);
      return el;
    },
    selectionRender: (user) => (user.id === sync.userId || !/^#[0-9a-f]{6}$/i.test(user.color) ? {} : { style: `background: ${user.color}33` }),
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
  /** 卡片或文字物件的 id，讓別人知道正在編輯哪個 */
  docId?: string;
  /** 只是顯示（別人正在編輯，要看得到對方的游標） */
  watch?: boolean;
  className?: string;
  /** 整份是空的時候顯示的佔位字 */
  placeholder?: string;
  /** true 等於 end：游標放在最後 */
  autoFocus?: boolean | "start" | "end";
  /** 開始編輯時游標落在畫面上的這個位置（雙擊的地方），scrollTop 是當時捲到哪裡；沒有就放在最後 */
  caretAt?: CaretAt | null;
  /** 游標放到這一章（或它的第 sub 個子章節）的標題；換一個物件就再放一次 */
  startAt?: ChapterAt | null;
  /** 這台裝置改了內容（別的裝置同步過來的、復原的不算） */
  onChange?(): void;
  onBlur?(): void;
  /** 顯示區塊把手（白板上的文字物件不顯示） */
  handles?: boolean;
  /** 放在標題下面、不屬於內容的東西 */
  below?: React.ReactNode;
  /** 表格的格子：只有行內格式 */
  cell?: CellKeys;
  /** 文件：內容有來源標記 */
  doc?: boolean;
  /** 區塊可以拖到外面（文件的段落拖到白板上變成卡片） */
  dragOut?: DragOut;
  /** 另外加的擴充（建立時就決定） */
  extra?: AnyExtension[];
}

export function RichEditor({ fragment, docId, watch, className, placeholder, autoFocus, caretAt, startAt, onChange, onBlur, handles = true, below, cell, doc, dragOut, extra }: EditorProps) {
  // 有沒有「標題下面」在建立編輯器時就決定
  const [hasBelow] = useState(below !== undefined);
  const cb = useRef({ onChange, onBlur });
  cb.current = { onChange, onBlur };
  const inline = !!cell;
  const cellKeys = useRef(cell);
  cellKeys.current = cell;
  const { store, canvas } = useApp();
  const sync = useSync();
  const readOnly = watch || store.readOnly;
  // 本地歷史：第一次打開先記一個版本（不是卡片、文件的會自己略過）
  useEffect(() => {
    if (docId && !watch) store.history?.opened(doc ? "doc" : "card", docId);
  }, [store, docId, doc, watch]);
  useEffect(() => {
    if (!docId || readOnly) return;
    return () => {
      dropLastDoc(docId);
      sync?.setPresence({ edit: null });
    };
  }, [docId, readOnly, sync]);
  const slashKeys = useRef<SlashKeys>({ current: null }).current;
  const mentionKeys = useRef<SlashKeys>({ current: null }).current;
  const editor = useEditor(
    {
      extensions: [
        ...(inline ? inlineExtensions : doc ? docExtensions : syntaxExtensions).filter((e) => e.name !== CARD_LINK),
        editorCardLink(store),
        Collaboration.configure({ fragment }),
        ...(sync ? [carets(sync, fragment)] : []),
        Placeholder.configure({
          placeholder: ({ editor, node }) =>
            node.type.name === "heading" ? `標題 ${node.attrs.level}` : editor.isEmpty ? (placeholder ?? "") : "",
        }),
        editorOnly(store.doc, inline),
        createBlockUi(slashKeys, mentionKeys, inline),
        ...(inline ? [] : [ImageEditing(!readOnly)]),
        ...(inline ? [cellExtension(cellKeys)] : []),
        ...(hasBelow ? [afterTitle] : []),
        ...(doc ? [sourceDecorations(store), ChapterKeys, FindExtension] : []),
        ...(extra ?? []),
      ],
      editable: !readOnly,
      // 文件放在點的地方：先跳到最後會把畫面帶走
      autofocus: autoFocus && !readOnly && !(doc && caretAt) ? (autoFocus === true ? "end" : autoFocus) : false,
      onCreate: ({ editor }) => {
        if (docId && !readOnly) keepLastDoc(docId, editor.state.doc);
        if (!autoFocus || !caretAt || readOnly) return;
        if (doc) return void caretOnPage(editor, caretAt.x, caretAt.y);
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
      editorProps: {
        attributes: { class: `md ${className ?? ""}`, spellcheck: "false" },
        // 文件在白板上：游標跑到畫面外就移動鏡頭（瀏覽器自己捲不到左邊和上面）
        handleScrollToSelection: doc
          ? (view) => {
              // 全螢幕：照一般的捲動
              if (view.dom.closest(".doc-focus")) return false;
              const r = view.coordsAtPos(view.state.selection.head);
              canvas.current?.reveal(r);
              return true;
            }
          : undefined,
      },
      onTransaction: ({ editor, transaction }) => {
        if (docId && !readOnly && transaction.docChanged) keepLastDoc(docId, editor.state.doc);
      },
      onFocus: () => {
        if (docId && !readOnly) sync?.setPresence({ edit: docId });
      },
      onUpdate: ({ transaction }) => {
        if (!transaction.getMeta(ySyncPluginKey)?.isChangeOrigin) cb.current.onChange?.();
      },
      onBlur: () => {
        sync?.setPresence({ edit: null });
        cb.current.onBlur?.();
      },
    },
    [fragment],
  );
  // 表格換格時馬上拿到焦點：autofocus 要等下一個畫面，打得快會漏字
  useLayoutEffect(() => {
    if (!inline || !editor || !autoFocus || readOnly) return;
    editor.commands.setTextSelection(autoFocus === "start" ? 1 : editor.state.doc.content.size);
    editor.view.dom.focus({ preventScroll: true });
  }, [editor]);
  useEffect(() => {
    if (!editor || !startAt || readOnly) return;
    const pos = chapterPos(editor.state.doc, startAt);
    if (pos === null) return;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(pos), -1)).scrollIntoView());
    editor.view.focus();
  }, [editor, startAt]);
  // 文件：點紙上的空白處，游標放到最靠近的文字
  useEffect(() => {
    const view = doc && editor && !readOnly ? editor.view.dom.closest<HTMLElement>(".doc-view") : null;
    if (!view || !editor) return;
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0 || !(e.target as HTMLElement).closest(".doc-paper")) return;
      e.preventDefault();
      caretOnPage(editor, e.clientX, e.clientY);
    };
    view.addEventListener("mousedown", onDown);
    return () => view.removeEventListener("mousedown", onDown);
  }, [doc, editor, readOnly]);
  const slot = hasBelow ? (editor?.storage as unknown as Record<string, { el: HTMLElement } | undefined>)?.banyanAfterTitle?.el : undefined;
  return (
    <LinkTips>
      <EditorContent editor={editor} />
      {slot && createPortal(below, slot)}
      {editor && handles && !readOnly && <BlockHandles editor={editor} dragOut={dragOut} />}
      {editor && !inline && <SlashMenu editor={editor} keys={slashKeys} docId={docId} />}
      {editor && <MentionMenu editor={editor} keys={mentionKeys} fragment={fragment} />}
    </LinkTips>
  );
}

/** 不編輯時的顯示：跟著資料更新 */
export function RichView({ fragment, className, doc }: { fragment: Y.XmlFragment; className?: string; doc?: boolean }) {
  return (
    <LinkTips>
      <CellText fragment={fragment} className={className} doc={doc} />
    </LinkTips>
  );
}

/** 只有內容，沒有連結的提示（表格整個共用一個 LinkTips） */
export function CellText({ fragment, className, doc }: { fragment: Y.XmlFragment; className?: string; doc?: boolean }) {
  const as = doc ? docSchema : schema;
  const { store } = useApp();
  // 連到的卡片改名或被刪除時要重畫
  const names = useSyncExternalStore(store.subscribe, () => {
    const ids = linkIds(fragment);
    return ids.length ? JSON.stringify(ids.map((id) => linkTarget(store.doc, id))) : "";
  });
  const serializer = useMemo(() => linkSerializer(as, store.doc, "view"), [store, as]);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let stopImages = () => {};
    const render = () => {
      stopImages();
      try {
        const json = fragmentToJSON(fragment);
        const node = as.nodeFromJSON(doc ? { type: "doc", content: toChapters(json.content) } : json);
        el.replaceChildren(serializer.serializeFragment(node.content));
        if (doc) markSources(el, store);
        stopImages = hydrateImages(el);
      } catch {
        el.textContent = "";
      }
    };
    render();
    fragment.observeDeep(render);
    return () => {
      fragment.unobserveDeep(render);
      stopImages();
    };
  }, [fragment, names, serializer, as, doc, store]);
  return <div ref={ref} className={`md view ${className ?? ""}`} />;
}

/** 滑過連結時的深色提示：網址與「⌘ 點擊」（設計圖 21d）。Word 的連結是 data-href */
export function useLinkTip() {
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
  return {
    over: {
      onMouseOver: (e: React.MouseEvent) => {
        const a = (e.target as HTMLElement).closest<HTMLElement>("a, [data-href]");
        const href = a?.getAttribute("href") ?? a?.dataset.href;
        if (!a || !href) return setTip(null);
        const r = a.getBoundingClientRect();
        setTip({ href, x: r.left + r.width / 2, y: r.top });
      },
      onMouseLeave: () => setTip(null),
      onMouseDown: () => setTip(null),
    },
    tip:
      tip &&
      createPortal(
        <span className="link-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
          {tip.href.replace(/^https?:\/\//, "")}
          <kbd>⌘ 點擊</kbd>
        </span>,
        document.body,
      ),
  };
}

export function LinkTips({ children }: { children: React.ReactNode }) {
  const { openLink } = useApp();
  const { over, tip } = useLinkTip();
  return (
    <div
      className="md-wrap"
      {...over}
      onClick={(e) => {
        // 連到別張卡片：點一下就打開（白板上沒在編輯的卡片由 Canvas 處理，因為按下時指標已經被畫布接走）
        const id = linkAt(e.target);
        if (id) openLink(id);
      }}
    >
      {children}
      {tip}
    </div>
  );
}
