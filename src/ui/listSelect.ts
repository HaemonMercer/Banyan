import { useEffect, useState } from "react";

/**
 * 清單（大圖示、詳細資料）的選取與鍵盤移動共用的部分：Desk 首頁、Git 首頁、Drawer 的文獻庫與檔案庫。
 * 框選是 `drawer/ui.tsx` 的 `boxSelect`。
 */

interface Mods {
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

/**
 * 點一下之後的選取：Shift 從 anchor 選一段（再按 Ctrl／⌘ 是加上去）、Ctrl／⌘ 加選或取消、不按就只選它。
 * `keepSelected`：點在已經選取的項目上不動選取（要拖曳一整組的清單）。選取沒變時回傳原本的 `sel`。
 */
export function clickSelect(e: Mods, id: string, order: string[], sel: string[], anchor: string | null, keepSelected = false): { sel: string[]; anchor: string | null } {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.shiftKey && anchor) {
    const a = order.indexOf(anchor);
    const b = order.indexOf(id);
    if (a >= 0 && b >= 0) {
      const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
      return { sel: ctrl ? [...new Set([...sel, ...range])] : range, anchor };
    }
  }
  if (ctrl) return { sel: sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id], anchor: id };
  return { sel: keepSelected && sel.includes(id) ? sel : [id], anchor: id };
}

/** 大圖示一列有幾個（上下鍵一次跳一列）：數和第一個同一排的 `.dr-tile` */
export function tilesPerRow(root: HTMLElement | null): number {
  const tiles = root?.querySelectorAll<HTMLElement>(".dr-tile");
  if (!tiles?.length) return 1;
  const top = tiles[0].offsetTop;
  let n = 0;
  for (const t of tiles) if (t.offsetTop === top) n++;
  return Math.max(1, n);
}

/** 現在的時間，每 `ms` 更新一次（相對時間「3 minutes ago」用） */
export function useNow(ms = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}
