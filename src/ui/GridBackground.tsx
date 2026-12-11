// 白板的方格背景（設計圖 48）。用 canvas 畫：CSS 背景的格子間距不是整數時，線會忽粗忽細。
import { useLayoutEffect, useRef, useState } from "react";
import type { Camera } from "./geometry";
import { gridLevels, linesAt } from "./grid";

export function GridBackground({ cam }: { cam: Camera }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 和 .world 的位移在同一格畫面更新，線才會跟內容一起動
  useLayoutEffect(() => {
    const el = ref.current!;
    const g = el.getContext("2d");
    if (!g || !size.w || !size.h) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(size.w * dpr);
    const h = Math.round(size.h * dpr);
    if (el.width !== w) el.width = w;
    if (el.height !== h) el.height = h;
    g.clearRect(0, 0, w, h);
    g.fillStyle = getComputedStyle(el).color;
    const line = Math.max(1, Math.round(dpr));
    const levels = gridLevels(cam.z);
    levels.forEach(({ gap, alpha }, i) => {
      const skip = i < levels.length - 1;
      g.globalAlpha = alpha;
      for (const x of linesAt(cam.x, gap, size.w, skip)) g.fillRect(Math.round(x * dpr), 0, line, h);
      for (const y of linesAt(cam.y, gap, size.h, skip)) g.fillRect(0, Math.round(y * dpr), w, line);
    });
    g.globalAlpha = 1;
  }, [cam, size]);

  return <canvas ref={ref} className="grid-bg" aria-hidden="true" />;
}
