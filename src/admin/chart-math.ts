/** 縱軸的最大值：1、2、5 開頭的整數，至少是 min */
export function chartTop(max: number, min: number, whole = false): number {
  const v = Math.max(max, min);
  const p = 10 ** Math.floor(Math.log10(v));
  let top = [1, 2, 4, 5, 10].map((k) => k * p).find((k) => k >= v)!;
  // 中間那條格線也要是整數
  if (whole && top % 2) top += 1;
  return top;
}

export const chartX = (t: number, now: number, span: number, width: number) => (span ? Math.min(width, Math.max(0, ((t - (now - span)) / span) * width)) : 0);

/** 隔太久沒有資料（伺服器停過）就斷開 */
export function segments(points: [number, number][], step: number): [number, number][][] {
  const out: [number, number][][] = [];
  points.forEach((p, i) => {
    if (i && p[0] - points[i - 1][0] <= step * 2.5) out[out.length - 1].push(p);
    else out.push([p]);
  });
  return out;
}
