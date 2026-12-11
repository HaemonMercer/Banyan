// 編輯器裡跟區塊操作有關的外掛：拖曳／選單時區塊的樣子、鍵盤移動與複製、斜線命令與 @ 的狀態。
import { Extension, type KeyboardShortcutCommand } from "@tiptap/core";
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

// ── 打一個字元叫出選單：斜線命令（/）與雙向連結（@） ──

export interface TriggerState {
  /** 觸發字元的位置 */
  from: number;
  /** 觸發字元後面打的字 */
  query: string;
}
export const slashKey = new PluginKey<TriggerState | null>("banyanSlash");
export const mentionKey = new PluginKey<TriggerState | null>("banyanMention");

interface Trigger {
  key: PluginKey<TriggerState | null>;
  /** 另一個選單開著時不打開 */
  other: PluginKey<TriggerState | null>;
  chars: Set<string>;
  /** 觸發字元前面的文字要符合 */
  opener: RegExp;
  /** 打的字變成這樣就關掉 */
  closer: RegExp;
}

const SLASH: Trigger = {
  key: slashKey,
  other: mentionKey,
  chars: new Set(["/", "／"]),
  opener: /^$|[\s\p{P}]$/u, // 行首、空白或標點後面
  closer: /\s/,
};
const MENTION: Trigger = {
  key: mentionKey,
  other: slashKey,
  chars: new Set(["@", "＠"]),
  opener: /(^|[^A-Za-z0-9])$/, // 英文字母和數字後面不打開，免得打 email 時跳出來
  closer: /^\s/, // 名字可以含空白
};

function inCode(state: EditorState, pos: number) {
  const $ = state.doc.resolve(pos);
  if ($.parent.type.spec.code) return true;
  return $.marks().some((m) => m.type.name === "code");
}

function triggerPlugin({ key, other, chars, opener, closer }: Trigger, keys: SlashKeys) {
  return new Plugin<TriggerState | null>({
    key,
    state: {
      init: () => null,
      apply(tr, prev, old, state) {
        const meta = tr.getMeta(key) as { close?: true; open?: number } | undefined;
        if (meta?.close) return null;
        const sel = state.selection;
        let from: number | null = meta?.open ?? (prev ? tr.mapping.map(prev.from) : null);
        // 剛打了一個觸發字元，而且不在程式碼裡
        if (from == null && tr.docChanged && sel.empty && !tr.getMeta(ySyncPluginKey) && !other.getState(old)) {
          const $ = sel.$head;
          const before = $.parent.textBetween(0, $.parentOffset, "\n", "\n");
          const typed = tr.steps.length === 1 && (tr.steps[0].toJSON() as { slice?: { content?: { text?: string }[] } }).slice?.content;
          const one = typed && typed.length === 1 && typed[0].text;
          if (one && chars.has(one) && chars.has(before.slice(-1)) && opener.test(before.slice(0, -1)) && !inCode(state, sel.head - 1)) {
            from = sel.head - 1;
          }
        }
        if (from == null) return null;
        if (!sel.empty || sel.head <= from) return null;
        const $from = state.doc.resolve(from);
        if ($from.parent !== sel.$head.parent) return null;
        const text = state.doc.textBetween(from, sel.head, "\n", "\n");
        if (!chars.has(text[0]) || closer.test(text.slice(1)) || text.includes("\n")) return null;
        return { from, query: text.slice(1) };
      },
    },
    props: {
      handleKeyDown(view, event) {
        if (!key.getState(view.state)) return false;
        return keys.current?.(event) ?? false;
      },
    },
  });
}

/** 斜線、@ 選單的鍵盤處理（由畫面提供） */
export interface SlashKeys {
  current: ((e: KeyboardEvent) => boolean) | null;
}

/** inline：只有行內文字（表格的格子），沒有斜線命令和區塊操作 */
export function createBlockUi(slashKeys: SlashKeys, mentionKeys: SlashKeys, inline = false) {
  return Extension.create({
    name: "banyanBlockUi",
    priority: 1100, // 斜線選單開著時，Enter、↑↓ 要比其他按鍵處理先拿到
    addKeyboardShortcuts(): Record<string, KeyboardShortcutCommand> {
      if (inline) return { "Mod-d": () => true };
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
        ...(inline ? [] : [triggerPlugin(SLASH, slashKeys)]),
        triggerPlugin(MENTION, mentionKeys),
      ];
    },
  });
}
