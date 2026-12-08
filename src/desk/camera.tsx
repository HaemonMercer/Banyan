import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { FitIcon, MinusIcon, PlusIcon } from "../editor/icons";
import { loadJson, saveJson } from "../util/prefs";
import { toWorld, zoomAt, type Camera } from "./board";

/**
 * 可以平移、縮放的畫布的畫面位置（白板、Draw／Sketch 共用）：記在 localStorage、滾輪平移、
 * Ctrl＋滾輪（觸控板捏合）以滑鼠為中心縮放、按鈕縮放、螢幕座標換成畫布座標。
 */

const isCamera = (v: unknown) => {
  const c = v as Camera | null;
  return !!c && [c.x, c.y, c.zoom].every((n) => typeof n === "number" && Number.isFinite(n)) && c.zoom > 0;
};

/** 記住的畫面位置（沒有是 null：第一次打開，呼叫端把全部內容放進畫面） */
export const loadCamera = (key: string): Camera | null => loadJson<Camera | null>(key, null, isCamera);

export interface CameraOptions {
  /** 滾輪在這些元素上不動畫布（工具列、選單） */
  ignore: string;
  /** 不是 Ctrl 的滾輪：回傳 true 讓給裡面的東西自己捲（例如卡片內容） */
  scrollFirst?: (e: WheelEvent) => boolean;
}

export function useCanvasCamera(rootRef: RefObject<HTMLElement | null>, key: string, opts: CameraOptions) {
  const [cam, setCamState] = useState<Camera>(() => loadCamera(key) ?? { x: 80, y: 80, zoom: 1 });
  const camRef = useRef(cam);
  const setCam = useCallback((c: Camera) => {
    camRef.current = c;
    setCamState(c);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => saveJson(key, cam), 300);
    return () => clearTimeout(t);
  }, [key, cam]);

  /** 畫布在螢幕上的位置與大小 */
  const viewport = () => {
    const r = rootRef.current?.getBoundingClientRect();
    return { left: r?.left ?? 0, top: r?.top ?? 0, w: r?.width ?? 800, h: r?.height ?? 600 };
  };
  /** 螢幕座標 → 畫布座標 */
  const worldAt = (clientX: number, clientY: number) => {
    const v = viewport();
    return toWorld(camRef.current, clientX - v.left, clientY - v.top);
  };
  /** 以畫面中央為準縮放 */
  const zoomBy = (factor: number) => {
    const v = viewport();
    setCam(zoomAt(camRef.current, camRef.current.zoom * factor, v.w / 2, v.h / 2));
  };

  /** 縮放到 z（以畫面中央為準；Ctrl＋0、100% 按鈕） */
  const zoomTo = (z: number) => {
    const v = viewport();
    setCam(zoomAt(camRef.current, z, v.w / 2, v.h / 2));
  };

  const optsRef = useRef(opts);
  optsRef.current = opts;
  // 滾輪：平移；Ctrl＋滾輪：以滑鼠為中心縮放。要 passive: false 才能擋掉頁面捲動。
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const o = optsRef.current;
      if ((e.target as HTMLElement).closest?.(o.ignore)) return;
      const c = camRef.current;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const v = el.getBoundingClientRect();
        const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025));
        setCam(zoomAt(c, c.zoom * factor, e.clientX - v.left, e.clientY - v.top));
        return;
      }
      if (o.scrollFirst?.(e)) return;
      e.preventDefault();
      const k = e.deltaMode === 1 ? 16 : 1;
      const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * k;
      const dy = (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * k;
      setCam({ ...c, x: c.x - dx, y: c.y - dy });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [rootRef, setCam]);

  return { cam, camRef, setCam, viewport, worldAt, zoomBy, zoomTo };
}

/** 畫布右下角的縮放按鈕：−、百分比（回到 100%）、＋、放進畫面 */
export function CanvasZoom(props: { zoom: number; onZoom: (factor: number) => void; onReset: () => void; onFit: () => void }) {
  return (
    <div className="board-zoom board-ui">
      <button onClick={() => props.onZoom(1 / 1.2)} title="Zoom out (Ctrl+−)">
        <MinusIcon />
      </button>
      <button className="bz-pct" onClick={props.onReset} title="Reset to 100% (Ctrl+0)">
        {Math.round(props.zoom * 100)}%
      </button>
      <button onClick={() => props.onZoom(1.2)} title="Zoom in (Ctrl+=)">
        <PlusIcon />
      </button>
      <button onClick={props.onFit} title="Fit to screen (Shift+1)">
        <FitIcon />
      </button>
    </div>
  );
}
