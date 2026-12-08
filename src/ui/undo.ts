/**
 * 復原歷史（白板、Draw、Excel、Tasks 看板、編輯器共用）：past／future 兩疊，記住的是整個狀態。
 * `gesture` 給 `gesture.ts` 的 `sameGesture`（拖數字欄一次拖曳只記一筆）。
 */

export interface UndoHistory<T> {
  past: T[];
  future: T[];
  gesture?: number;
}

export const emptyHistory = <T>(): UndoHistory<T> => ({ past: [], future: [] });

/** 記一個復原點：現在的狀態放進 past（最多 limit 筆），清掉重做 */
export function remember<T>(h: UndoHistory<T>, cur: T, limit = 200): void {
  h.past.push(cur);
  if (h.past.length > limit) h.past.shift();
  h.future = [];
}

/** 復原（redo＝重做）：回傳要換成的狀態，現在的狀態放到另一疊；沒得復原是 undefined */
export function undoStep<T>(h: UndoHistory<T>, cur: T, redo = false): T | undefined {
  const from = redo ? h.future : h.past;
  if (!from.length) return undefined;
  const next = from.pop() as T;
  (redo ? h.past : h.future).push(cur);
  return next;
}
