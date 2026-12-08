/**
 * 全 App 的鍵盤快捷鍵。編輯器已經用掉 Ctrl+B／I／U／E／K／Z／Y／A、Ctrl+Shift+X，
 * 這裡用 Alt 組合鍵與 Ctrl+\、Ctrl+/，不會跟編輯器衝突。
 * 用 KeyboardEvent.code 判斷按鍵，不受輸入法、鍵盤配置與 Alt 改變 key 的影響。
 */

export type ShortcutAction =
  | "toggle-sidebar"
  | "today"
  | "view-bujo"
  | "view-desk"
  | "view-drawer"
  | "view-cards"
  | "view-git"
  | "back"
  | "forward"
  | "newer-day"
  | "older-day"
  | "favorite"
  | "desk-switch"
  | "settings"
  | "history"
  | "input-scheme"
  | "search"
  | "help";

type KeyLike = Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"> & { key?: string };

/** 有些輸入來源（自動化、某些虛擬鍵盤）沒有 code，就從 key 推回來。 */
function codeOf(e: KeyLike): string {
  if (e.code) return e.code;
  const k = e.key ?? "";
  if (/^[a-z]$/i.test(k)) return `Key${k.toUpperCase()}`;
  if (/^\d$/.test(k)) return `Digit${k}`;
  return { "/": "Slash", "\\": "Backslash", ",": "Comma", "`": "Backquote" }[k] ?? k;
}

const ALT: Record<string, ShortcutAction> = {
  KeyT: "today",
  ArrowLeft: "back",
  ArrowRight: "forward",
  ArrowUp: "newer-day",
  ArrowDown: "older-day",
  KeyS: "favorite",
  KeyD: "desk-switch",
  KeyH: "history",
  KeyF: "search",
  Backquote: "input-scheme",
  Comma: "settings",
};

/** Alt＋數字留給打字（字預測：Alt＋數字直接打數字），切換畫面用 Alt＋Shift＋數字 */
const ALT_SHIFT: Record<string, ShortcutAction> = {
  Digit1: "view-bujo",
  Digit2: "view-desk",
  Digit3: "view-drawer",
  Digit4: "view-cards",
  Digit5: "view-git",
};

const CTRL: Record<string, ShortcutAction> = {
  Backslash: "toggle-sidebar",
  Slash: "help",
};

export function matchShortcut(e: KeyLike): ShortcutAction | null {
  const ctrl = e.ctrlKey || e.metaKey;
  const code = codeOf(e);
  if (e.shiftKey) return e.altKey && !ctrl ? (ALT_SHIFT[code] ?? null) : null;
  if (e.altKey && !ctrl) return ALT[code] ?? null;
  if (ctrl && !e.altKey) return CTRL[code] ?? null;
  return null;
}

/** 快捷鍵一覽（說明視窗用）。 */
export const SHORTCUT_GROUPS: { title: string; items: [keys: string[], label: string][] }[] = [
  {
    title: "Navigate",
    items: [
      [["Alt", "T"], "Today's journal"],
      [["Alt", "Shift", "1"], "Calendar"],
      [["Alt", "Shift", "2"], "Desk"],
      [["Alt", "Shift", "3"], "Drawer"],
      [["Alt", "Shift", "4"], "Card Library"],
      [["Alt", "Shift", "5"], "Git (desktop)"],
      [["Alt", "←"], "Back"],
      [["Alt", "→"], "Forward"],
      [["Alt", "↑"], "Next day's journal"],
      [["Alt", "↓"], "Previous day's journal"],
    ],
  },
  {
    title: "Interface",
    items: [
      [["Alt", "F"], "Search pages, journals and Desk"],
      [["Ctrl", "\\"], "Show/hide sidebar"],
      [["Alt", "S"], "Favorite / unfavorite this page"],
      [["Alt", "D"], "Cycle Whiteboard / Dock / Tasks (Desk file), Library / Files / Graph (Drawer) or Changes / History / Tasks (Git)"],
      [["Alt", "H"], "Version history"],
      [["Alt", ","], "Settings"],
      [["Shift"], "Switch Chinese / English input (tap alone)"],
      [["Alt", "`"], "Switch Cangjie / Quick"],
      [["Alt", "0–9"], "Type a digit (while suggestions are open, 1–9 pick)"],
      [["Ctrl", "/"], "Keyboard shortcuts"],
    ],
  },
  {
    // Git 自己處理（`git/GitView.tsx`），不經過 matchShortcut
    title: "Git",
    items: [
      [["↑/↓"], "Select the previous / next file or commit"],
      [["Space"], "Stage / unstage the selected files"],
      [["Ctrl", "A"], "Select all files"],
      [["Delete"], "Discard changes in the selected files"],
      [["Ctrl", "Enter"], "Commit (in the message box)"],
      [["Double-click"], "Check out a branch"],
      [["Ctrl", "`"], "Show / focus / hide the command line"],
      [["↑/↓"], "Previous / next command (in the command line)"],
      [["Ctrl", "C"], "Stop the running command (in the command line)"],
      [["Ctrl", "L"], "Clear the command line"],
    ],
  },
  {
    // Dock 自己處理（`Dock.tsx`），不經過 matchShortcut
    title: "Dock",
    items: [
      [["Alt", "\\"], "Split right (moves the current tab, or opens the next document)"],
      [["Alt", "Shift", "\\"], "Split down"],
      [["Alt", "Click"], "Open a document to the side"],
      [["Alt", "W"], "Close the current tab"],
      [["Alt", "Shift", "T"], "Reopen the last closed tab"],
      [["Alt", "PgUp/PgDn"], "Previous / next tab"],
      [["Alt", "Shift", "PgUp/PgDn"], "Previous / next group"],
    ],
  },
  {
    // 所有 Dock 文件共用（`desk/docOps.ts`，`DocPane` 統一接，只給焦點所在的文件）
    title: "Documents",
    items: [
      [["Ctrl", "Z"], "Undo (history stays when you switch tabs)"],
      [["Ctrl", "Y"], "Redo (also Ctrl+Shift+Z)"],
      [["Ctrl", "F"], "Find (Note, Word, Slides, Excel)"],
      [["Ctrl", "H"], "Find and replace"],
      [["Ctrl", "P"], "Print or save as PDF"],
      [["Ctrl", "="], "Zoom in"],
      [["Ctrl", "−"], "Zoom out (Excel: delete whole rows or columns when they're selected)"],
      [["Ctrl", "0"], "Actual size"],
      [["Shift", "1"], "Fit"],
      [["Ctrl", "D"], "Duplicate documents, slides, objects or blocks (Excel: fill down)"],
      [["Delete"], "Delete the selection (Undo puts it back)"],
      [["Esc"], "Close, stop editing, then clear the selection"],
      [["F2"], "Rename (in the document list)"],
    ],
  },
  {
    // 白板自己處理（`Whiteboard.tsx`），原本寫在白板下方的提示改放在這裡
    title: "Whiteboard",
    items: [
      [["Double-click"], "Add a sticky note"],
      [["N"], "Add a sticky note"],
      [["J"], "Add cards from journal whiteboards"],
      [["Enter"], "Edit the selected card"],
      [["Delete"], "Remove the selected items"],
      [["Space", "Drag"], "Move around"],
      [["Ctrl", "Scroll"], "Zoom"],
      [["Shift", "1"], "Fit to screen"],
      [["Drag a dot"], "Connect two cards"],
    ],
  },
  {
    title: "Editing",
    items: [
      [["/"], "Block menu (in an empty block)"],
      [["[["], "Link to a page"],
      [["Ctrl", "B"], "Bold"],
      [["Ctrl", "I"], "Italic"],
      [["Ctrl", "U"], "Underline"],
      [["Ctrl", "Shift", "X"], "Strikethrough"],
      [["Ctrl", "E"], "Inline code"],
      [["Ctrl", "K"], "Link"],
      [["Tab"], "Indent"],
      [["Shift", "Enter"], "Line break in block"],
      [["Ctrl", "Z"], "Undo"],
      [["Ctrl", "Y"], "Redo"],
    ],
  },
];
