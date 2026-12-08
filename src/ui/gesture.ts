/**
 * 一次拖曳＝一個復原點。
 *
 * 拖數字欄改數值（`NumField`）時，數值每變一次就套用一次，畫面才看得到；
 * 復原歷史（編輯器、簡報、Draw、Excel）改的時候問 `sameGesture`：同一次拖曳已經記過，就不再記。
 * 這個檔案不能 import 別的模組（編輯器與 Desk 都用）。
 */

let seq = 0;
let current = 0;

/** 開始一次拖曳（數值第一次改變之前） */
export function beginGesture(): void {
  current = ++seq;
}

/** 拖曳結束 */
export function endGesture(): void {
  current = 0;
}

/**
 * 這次改動是不是同一次拖曳的後續：是就不要再記復原點。
 * h 是那份歷史自己：記住它上次在哪一次拖曳記過。
 */
export function sameGesture(h: { gesture?: number }): boolean {
  if (!current) {
    h.gesture = 0;
    return false;
  }
  if (h.gesture === current) return true;
  h.gesture = current;
  return false;
}
