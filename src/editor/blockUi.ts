// 編輯器裡跟區塊操作有關的外掛：拖曳／選單時區塊的樣子、鍵盤移動與複製、斜線命令的狀態。
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { blockAt, duplicateBlock, moveBlockBy } from "./blocks";

// ── 區塊的樣子：拖曳中變淡、打開選單時淡藍底 ──

interface Marks {
  dim: number | null;
  selected: number | null;
}
export const blockUiKey = new PluginKey<Marks>("banyanBlockUi");

const mapPos = (p: number | null, tr: { mapping: { mapResult(p: number, a: number): { pos: number; deleted: boolean } } }) => {
  if (p == null) return null;
  const r = tr.mapping.mapResult(p, 1);
  return r.deleted ? null : r.pos;
};

// ── 斜線命令 ──

export interface SlashState {
  /** 「/」的位置 */
  from: number;
  /** 「/」後面打的字 */
  query: string;
}
export const slashKey = new PluginKey<SlashState | null>("banyanSlash");

const SLASH = new Set(["/", "／"]);
// 「/」前面可以是行首、空白或標點
const OPENER = /^$|[\s\p{P}]$/u;

function inCode(state: EditorState, pos: number) {
  const $ = state.doc.resolve(pos);
  if ($.parent.type.spec.code) return true;
  return $.marks().some((m) => m.type.name === "code");
}

/** 斜線選單的鍵盤處理（由畫面提供） */
export interface SlashKeys {
  current: ((e: KeyboardEvent) => boolean) | null;
}

export function createBlockUi(slashKeys: SlashKeys) {
  return Extension.create({
    name: "banyanBlockUi",
    priority: 1100, // 斜線選單開著時，Enter、↑↓ 要比其他按鍵處理先拿到
    addKeyboardShortcuts() {
      return {
        "Mod-Shift-ArrowUp": ({ editor }) => {
          const tr = editor.state.tr;
          if (moveBlockBy(tr, -1)) editor.view.dispatch(tr.scrollIntoView());
          return true;
        },
        "Mod-Shift-ArrowDown": ({ editor }) => {
          const tr = editor.state.tr;
          if (moveBlockBy(tr, 1)) editor.view.dispatch(tr.scrollIntoView());
          return true;
        },
        "Mod-d": ({ editor }) => {
          const b = blockAt(editor.state.selection.$from);
          if (!b) return true;
          const tr = editor.state.tr;
          const offset = editor.state.selection.head - b.pos;
          const at = duplicateBlock(tr, b);
          tr.setSelection(TextSelection.near(tr.doc.resolve(at + offset)));
          editor.view.dispatch(tr.scrollIntoView());
          return true;
        },
      };
    },
    addProseMirrorPlugins() {
      return [
        new Plugin<Marks>({
          key: blockUiKey,
          state: {
            init: () => ({ dim: null, selected: null }),
            apply(tr, prev) {
              const meta = tr.getMeta(blockUiKey) as Partial<Marks> | undefined;
              const next = { dim: mapPos(prev.dim, tr), selected: mapPos(prev.selected, tr) };
              return meta ? { ...next, ...meta } : next;
            },
          },
          props: {
            decorations(state) {
              const { dim, selected } = blockUiKey.getState(state)!;
              const decos: Decoration[] = [];
              for (const [pos, cls] of [
                [dim, "block-dim"],
                [selected, "block-selected"],
              ] as const) {
                const node = pos == null ? null : state.doc.nodeAt(pos);
                if (pos != null && node) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: cls }));
              }
              return decos.length ? DecorationSet.create(state.doc, decos) : null;
            },
          },
        }),
        new Plugin<SlashState | null>({
          key: slashKey,
          state: {
            init: () => null,
            apply(tr, prev, _old, state) {
              const meta = tr.getMeta(slashKey) as { close?: true; open?: number } | undefined;
              if (meta?.close) return null;
              const sel = state.selection;
              let from: number | null = meta?.open ?? (prev ? tr.mapping.map(prev.from) : null);
              // 剛打了一個「/」：在行首、空白或標點後面，而且不在程式碼裡
              if (from == null && tr.docChanged && sel.empty && !tr.getMeta(ySyncPluginKey)) {
                const $ = sel.$head;
                const before = $.parent.textBetween(0, $.parentOffset, "\n", "\n");
                const typed = tr.steps.length === 1 && (tr.steps[0].toJSON() as { slice?: { content?: { text?: string }[] } }).slice?.content;
                const one = typed && typed.length === 1 && typed[0].text;
                if (one && SLASH.has(one) && SLASH.has(before.slice(-1)) && OPENER.test(before.slice(0, -1)) && !inCode(state, sel.head - 1)) {
                  from = sel.head - 1;
                }
              }
              if (from == null) return null;
              if (!sel.empty || sel.head <= from) return null;
              const $from = state.doc.resolve(from);
              if ($from.parent !== sel.$head.parent) return null;
              const text = state.doc.textBetween(from, sel.head, "\n", "\n");
              if (!SLASH.has(text[0]) || /\s/.test(text)) return null;
              return { from, query: text.slice(1) };
            },
          },
          props: {
            handleKeyDown(view, event) {
              if (!slashKey.getState(view.state)) return false;
              return slashKeys.current?.(event) ?? false;
            },
          },
        }),
      ];
    },
  });
}

export const closeSlash = (state: EditorState) => state.tr.setMeta(slashKey, { close: true });
