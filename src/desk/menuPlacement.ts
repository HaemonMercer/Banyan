import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * 畫布上的浮動選單（Draw、Sketch）：放在 (x, y)，超出畫布就往裡面推；
 * 按到選單與工具列以外的地方或按 Esc 就關掉。
 */
export function useMenuPlacement(x: number, y: number, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const r = el.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(x, h.width - r.width - 8)), top: Math.max(8, Math.min(y, h.height - r.height - 8)) });
  }, [x, y]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as Element).closest?.(".board-toolbar")) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key);
    };
  });
  return { ref, pos };
}
