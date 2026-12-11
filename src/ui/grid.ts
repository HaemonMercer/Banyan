// 白板背景的方格（spec「白板背景隨縮放調整（線條方格）」）：每大格 4 × 4 小格，
// 線的深淺只看它在畫面上的間距，所以縮放換層時不會跳。純計算，畫在 GridBackground。
const BASE = 24;
const STEP = 4;
/** 間距小於 FADE 看不見，到 SOLID 最深 */
const FADE = 12;
const SOLID = 100;

export const lineAlpha = (gap: number) => Math.min(1, Math.max(0, Math.log(gap / FADE) / Math.log(SOLID / FADE)));

/** 這個縮放比例要畫的幾層線，由細到粗；最後一層的線是最深的 */
export function gridLevels(zoom: number): { gap: number; alpha: number }[] {
  let gap = BASE * zoom;
  while (gap <= FADE) gap *= STEP;
  while (gap / STEP > FADE) gap /= STEP;
  const out: { gap: number; alpha: number }[] = [];
  for (; ; gap *= STEP) {
    out.push({ gap, alpha: lineAlpha(gap) });
    if (gap >= SOLID) return out;
  }
}

/** 一個方向上的線的位置；skip：粗一層會畫的那幾條先跳過，線才不會疊兩次 */
export function linesAt(origin: number, gap: number, size: number, skip: boolean): number[] {
  const out: number[] = [];
  for (let i = Math.ceil(-origin / gap); origin + i * gap < size; i++) {
    if (!skip || i % STEP !== 0) out.push(origin + i * gap);
  }
  return out;
}
