import { useMemo, useRef } from "react";

/**
 * 跟著某個東西（Dock 文件）而不是跟著元件的狀態：存在模組裡、以 key 為鍵，元件卸載（換 Dock 分頁、分割視窗重掛）
 * 再掛上拿回同一份。Dock 文件的復原歷史一律用它（`desk/docOps.ts` 的 `docHistoryKey`）。
 */
/** 最多記幾份文件的狀態（最久沒用的先丟） */
const KEEP = 40;
const kept = new Map<string, { current: unknown }>();

/** 取得（沒有就建立）以 key 為鍵的 ref；key 是 undefined 時每次掛上都是新的（跟 useRef 一樣）。 */
export function keptRef<T>(key: string, make: () => T): { current: T } {
  let box = kept.get(key);
  if (box) kept.delete(key);
  else box = { current: make() };
  // 重新放到最後：Map 的順序就是最近用過的順序
  kept.set(key, box);
  while (kept.size > KEEP) kept.delete(kept.keys().next().value as string);
  return box as { current: T };
}

/** 測試用 */
export function forgetKept() {
  kept.clear();
}

/**
 * 像 `useRef`，但有 key 時內容存在模組裡、以 key 為鍵：元件卸載（換 Dock 分頁）再掛上拿回同一份。
 * 復原歷史一律用它（`docHistoryKey(文件 id, 種類)`），換分頁回來還能 Ctrl＋Z。
 */
export function useKeptRef<T>(key: string | undefined, make: () => T): { current: T } {
  const local = useRef<{ current: T } | null>(null);
  return useMemo(() => {
    if (key) return keptRef(key, make);
    local.current ??= { current: make() };
    return local.current;
    // make 只在建立時用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

