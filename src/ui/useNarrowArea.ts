import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * 元素（或它的上一層）比 max 窄：版面看自己所在區域的寬度，不看整個視窗
 * （Dock 文件的工具列與檢閱器）。不要改成 container query：會讓裡面 `position: fixed` 的選單跑掉。
 */
export function useNarrowArea(ref: RefObject<HTMLElement | null>, max: number, parent = false): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = parent ? ref.current?.parentElement : ref.current;
    if (!el) return;
    const measure = () => setNarrow(el.clientWidth > 0 && el.clientWidth < max);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, max, parent]);
  return narrow;
}
