import { createContext, useContext, useEffect, useRef, useState } from "react";
import { clampZoom } from "./wheelZoom";

/**
 * Dock 文件的共同操作（使用者：「優化 Dock 各個類型文件的操作邏輯，統一所有操作邏輯」）。
 * 筆記、Word、簡報、Excel、Draw、Sketch 一律照這裡的規則，不在各自的元件裡另寫一份：
 *
 * - **復原歷史跟著文件**：存在這裡、以文件 id 為鍵（`useKeptRef`），換分頁、分割視窗重掛都還在。
 * - **縮放**：同一組級距（`ZOOM_STEPS`）、同一組按鍵（Ctrl＋=／−／0、Shift＋1 符合畫面），每份文件記住自己的縮放（`useDocZoom`）。
 * - **共同快捷鍵**：Ctrl＋F 尋找、Ctrl＋H 取代、Ctrl＋P 列印、縮放（`docCommandOf`）。由 `DocPane` 統一接
 *   （`useDocCommandRouter`），只交給焦點所在的那份文件（`ownsKeys`）；各種文件用 `useDocCommands` 登記自己怎麼做。
 *   沒登記的指令照舊交給文件自己的按鍵處理（例如 Draw 的畫布縮放）。
 */

// ─── 跟著文件的狀態（復原歷史）：`ui/kept.ts`（編輯器也用，不能 import Desk 的模組） ───

export { forgetKept, keptRef, useKeptRef } from "../ui/kept";

/** 一份文件的某一種復原歷史的鍵（同一份文件裡文字與結構各自一份時用 part 分開） */
export const docHistoryKey = (docId: string, part: string) => `${docId}:${part}`;

// ─── 縮放 ───

/** 縮放選單與 Ctrl＋=／− 的級距（跟 Pages、Word 一樣一格一格跳） */
export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
/** 縮放選單列出的級距 */
export const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** 往上（dir＝1）或往下一格：跳到下一個級距（不在級距上時跳到最近的那一個） */
export function zoomStep(z: number, dir: 1 | -1): number {
  const eps = 0.001;
  const next = dir > 0 ? ZOOM_STEPS.find((s) => s > z + eps) : [...ZOOM_STEPS].reverse().find((s) => s < z - eps);
  return clampZoom(next ?? z);
}

const ZOOM_KEY = "banyan.docZoom.";

/** 讀存起來的縮放（沒有或壞掉是 null） */
export function loadZoom(id: string): number | null {
  try {
    const v = Number(localStorage.getItem(ZOOM_KEY + id));
    return v > 0 && Number.isFinite(v) ? clampZoom(v) : null;
  } catch {
    return null;
  }
}

export function saveZoom(id: string, z: number) {
  try {
    // 100% 也要記：沒記過的文件打開時會自己決定（Word 窄的時候符合寬度），使用者選的 100% 不能被蓋掉
    localStorage.setItem(ZOOM_KEY + id, String(z));
  } catch {
    /* 存不了就只在這次有效 */
  }
}

/**
 * 一份文件的縮放：記在 localStorage（每份文件一個），換分頁、重開都還在。
 * id 是 undefined（不在 Dock 裡，例如白板上的表格、版本歷史的預覽）就不記。
 * 回傳 [縮放, 設定, 有沒有存過]：沒存過的文件可以在打開時自己決定（例如 Word 窄的時候符合寬度）。
 */
export function useDocZoom(id: string | undefined): [number, (z: number) => void, boolean] {
  const [state, setState] = useState(() => ({ id, z: (id && loadZoom(id)) || 1, stored: !!(id && loadZoom(id)) }));
  // 同一個元件換了文件：讀那份的
  const cur = state.id === id ? state : { id, z: (id && loadZoom(id)) || 1, stored: !!(id && loadZoom(id)) };
  if (cur !== state) setState(cur);
  const set = (z: number) => {
    const v = clampZoom(z);
    if (id) saveZoom(id, v);
    setState({ id, z: v, stored: true });
  };
  return [cur.z, set, cur.stored];
}

// ─── 共同快捷鍵 ───

export type DocCommand = "find" | "replace" | "print" | "zoomIn" | "zoomOut" | "zoomReset" | "zoomFit";

/** 文件登記的處理：回傳 false＝這次不處理（按鍵照舊往下傳） */
export type DocCommands = Partial<Record<DocCommand, () => boolean | void>>;

/** 按鍵對應到的共同指令；editable 是按鍵發生在打字的地方（Shift＋1 這種會打出字的鍵就不算） */
export function docCommandOf(
  e: { key: string; code: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean },
  editable: boolean,
): DocCommand | null {
  if (e.altKey) return null;
  const k = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (k === "f" && !e.shiftKey) return "find";
    // macOS 的 ⌘H 是隱藏程式：⌘⇧H 也算取代（Google 文件在 Mac 上就是這樣）
    if (k === "h") return "replace";
    if (k === "p" && !e.shiftKey) return "print";
    if (e.code === "Equal" || e.code === "NumpadAdd" || k === "=" || k === "+") return "zoomIn";
    if (e.code === "Minus" || e.code === "NumpadSubtract" || k === "-" || k === "_") return "zoomOut";
    if (!e.shiftKey && (e.code === "Digit0" || e.code === "Numpad0" || k === "0")) return "zoomReset";
    return null;
  }
  if (!editable && e.shiftKey && (e.code === "Digit1" || e.key === "!")) return "zoomFit";
  return null;
}

/** 這個元素是打字的地方（輸入框、文字框、可編輯的內容） */
export const isEditable = (el: Element | null) => !!el?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false'])");

/**
 * 這份文件（scope 是它的根元素）現在該收鍵盤嗎：焦點或選取在它裡面，
 * 或焦點在它所在的 Dock 群組裡（分頁列），或焦點不在任何地方（body）而它在操作中的群組（`.dock-group.focused`）。
 * 對話框開著時誰都不收。分割視窗開著兩份文件時，按鍵只會給一份。
 */
export function ownsKeys(scope: HTMLElement | null): boolean {
  if (!scope?.isConnected) return false;
  if (document.querySelector(".ui-dialog-backdrop")) return false;
  const a = document.activeElement;
  const group = scope.closest(".dock-group");
  if (a && a !== document.body) return scope.contains(a) || (!!group && group.contains(a));
  const at = document.getSelection()?.anchorNode ?? null;
  if (at && scope.contains(at)) return true;
  return !group || group.classList.contains("focused");
}

/** `DocPane` 給裡面的文件畫面登記共同指令 */
export const DocCommandContext = createContext<{ current: DocCommands } | null>(null);

/**
 * 文件畫面登記自己的共同指令（每次 render 換成最新的函式）。不在 Dock 裡（沒有 `DocPane`）時什麼都不做。
 * 卸載時拿掉自己登記的。
 */
export function useDocCommands(cmds: DocCommands) {
  const box = useContext(DocCommandContext);
  const mine = useRef(cmds);
  mine.current = cmds;
  const names = Object.keys(cmds).sort().join(",");
  useEffect(() => {
    if (!box) return;
    const keys = names.split(",").filter(Boolean) as DocCommand[];
    const wrap: DocCommands = {};
    for (const k of keys) wrap[k] = () => mine.current[k]?.();
    box.current = { ...box.current, ...wrap };
    return () => {
      const next = { ...box.current };
      for (const k of keys) if (next[k] === wrap[k]) delete next[k];
      box.current = next;
    };
  }, [box, names]);
}

/**
 * `DocPane` 用：在 window 的捕捉階段接共同快捷鍵，交給這份文件登記的處理。
 * 只在 `ownsKeys(scope)` 時處理；處理了就不往下傳（文件自己的同一個鍵不會再做一次）。
 */
export function useDocCommandRouter(scope: { current: HTMLElement | null }, box: { current: DocCommands }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const cmd = docCommandOf(e, isEditable(e.target as Element | null));
      if (!cmd) return;
      const fn = box.current[cmd];
      if (!fn || !ownsKeys(scope.current)) return;
      if (e.repeat && !cmd.startsWith("zoom")) return e.preventDefault();
      if (fn() === false) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [scope, box]);
}
