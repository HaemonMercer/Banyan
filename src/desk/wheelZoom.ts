import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Dock 文件用滑鼠縮放（使用者：「Dock中的文件可以用滑鼠控制縮放」）：Ctrl＋滾輪（Mac 是 ⌘；觸控板捏合在
 * Chromium／WebView2 也是帶 ctrlKey 的 wheel），以游標所在的點為中心放大縮小，跟 Pages／Word／瀏覽器一樣。
 * 只改畫面、不改文件。Word、簡報、Excel、筆記共用；Draw、白板有自己的畫布縮放。
 * 觸控螢幕用兩指捏合（index.html 關掉了整頁縮放，文件要自己縮）。
 */

export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 3;

export const clampZoom = (z: number) => Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 100) / 100;

/** 一次 wheel 之後的縮放：往上滾放大、往下縮小；滑鼠一格（約 100px）大約 ×1.22，觸控板的小量連續 */
export function wheelZoom(zoom: number, e: { deltaY: number; deltaMode: number }): number {
  const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
  // 一次最多算一格，免得某些滑鼠一次送很大的量
  const d = Math.max(-120, Math.min(120, px));
  return clampZoom(zoom * Math.exp(-d * 0.002));
}

/**
 * 在 scroller 上接 Ctrl＋滾輪。content 回傳縮放的內容元素（量它的位置，縮放後捲動讓游標下的那一點不動）；
 * 沒有就以捲動區域的左上角為準。
 */
export function useWheelZoom(
  scroller: RefObject<HTMLElement | null>,
  zoom: number,
  setZoom: (z: number) => void,
  content?: () => HTMLElement | null,
  enabled = true,
): void {
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const setRef = useRef(setZoom);
  setRef.current = setZoom;
  const contentRef = useRef(content);
  contentRef.current = content;
  /**
   * 縮放前游標下的元素與游標在它裡面的比例位置：縮放後捲動讓同一個元素的同一點回到游標下。
   * 用元素而不是座標，筆記這種「字變大、重新換行」的內容也對得準；元素不見了才用 content 的比例座標。
   */
  const anchor = useRef<{ x: number; y: number; target: Element | null; fx: number; fy: number; cx: number; cy: number } | null>(null);

  /** 兩指捏合開始時的手指距離與縮放（觸控螢幕；跨重畫要留著，所以放 ref） */
  const pinch = useRef<{ d: number; z: number } | null>(null);

  useEffect(() => {
    const el = scroller.current;
    if (!el || !enabled) return;
    /** 縮放到 next，讓 (x, y) 底下的那一點留在原地（重畫後由下面的 useLayoutEffect 捲回去） */
    const zoomAround = (next: number, x: number, y: number) => {
      const cur = zoomRef.current;
      if (next === cur) return;
      if (anchor.current) {
        // 連續的 wheel 在重畫之前：沿用第一次記下的位置
        anchor.current = { ...anchor.current, x, y };
      } else {
        const hit = document.elementFromPoint(x, y);
        const target = hit && el.contains(hit) && hit !== el ? hit : null;
        const r = target?.getBoundingClientRect();
        const box = (contentRef.current?.() ?? el).getBoundingClientRect();
        anchor.current = {
          x,
          y,
          target,
          fx: r && r.width ? (x - r.left) / r.width : 0,
          fy: r && r.height ? (y - r.top) / r.height : 0,
          cx: (x - box.left) / cur,
          cy: (y - box.top) / cur,
        };
      }
      zoomRef.current = next;
      setRef.current(next);
    };
    const wheel = (e: WheelEvent) => {
      // 裡面的畫布（Draw、別的文件）已經處理過就不管
      if (!(e.ctrlKey || e.metaKey) || e.defaultPrevented) return;
      // 不讓瀏覽器（WebView2）縮放整個畫面
      e.preventDefault();
      zoomAround(wheelZoom(zoomRef.current, e), e.clientX, e.clientY);
    };
    const spread = (e: TouchEvent) => {
      const [a, b] = [e.touches[0], e.touches[1]];
      return { d: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
    };
    const touchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) pinch.current = { d: spread(e).d, z: zoomRef.current };
    };
    const touchMove = (e: TouchEvent) => {
      const p0 = pinch.current;
      if (!p0 || e.touches.length !== 2 || e.defaultPrevented) return;
      e.preventDefault();
      const p = spread(e);
      zoomAround(clampZoom(p0.z * (p.d / p0.d)), p.x, p.y);
    };
    const touchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch.current = null;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("touchstart", touchStart, { passive: true });
    el.addEventListener("touchmove", touchMove, { passive: false });
    el.addEventListener("touchend", touchEnd);
    el.addEventListener("touchcancel", touchEnd);
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("touchstart", touchStart);
      el.removeEventListener("touchmove", touchMove);
      el.removeEventListener("touchend", touchEnd);
      el.removeEventListener("touchcancel", touchEnd);
    };
    // 每次重畫都重新接：捲動區域可能換了元素（例如簡報換檢視）
  });

  useLayoutEffect(() => {
    const el = scroller.current;
    const a = anchor.current;
    anchor.current = null;
    if (!el || !a) return;
    if (a.target?.isConnected) {
      const r = a.target.getBoundingClientRect();
      el.scrollLeft += r.left + a.fx * r.width - a.x;
      el.scrollTop += r.top + a.fy * r.height - a.y;
      return;
    }
    const box = (contentRef.current?.() ?? el).getBoundingClientRect();
    el.scrollLeft += box.left - (a.x - a.cx * zoom);
    el.scrollTop += box.top - (a.y - a.cy * zoom);
  }, [zoom, scroller]);
}
