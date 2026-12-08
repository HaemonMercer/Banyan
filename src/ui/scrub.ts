/**
 * 拖曳改數值（參考 Figma、Sketch 的數字欄）：在數字欄或它的名稱上按住左右拖。
 * 往右變大、往左變小，每 `SCRUB_PX` 像素一級；Shift 一次十級、Alt 十分之一級。
 * 沒有拖（只是點一下）就照常進入打字。
 */
import { useRef, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { beginGesture, endGesture } from "./gesture";

/** 拖多少像素算一級 */
export const SCRUB_PX = 2;
/** 移動超過這麼多才算拖曳（以下是點一下） */
export const SCRUB_SLOP = 3;

export interface ScrubRange {
  step?: number;
  min?: number;
  max?: number;
  /** 小數點後幾位（預設 2；0 是整數） */
  digits?: number;
}

/** 修飾鍵換算成每一級的倍數 */
export function scrubFactor(mods: { shiftKey?: boolean; altKey?: boolean }): number {
  return mods.shiftKey ? 10 : mods.altKey ? 0.1 : 1;
}

/** 限制範圍、四捨五入到 digits 位 */
export function clampValue(n: number, r: ScrubRange): number {
  if (r.min !== undefined) n = Math.max(r.min, n);
  if (r.max !== undefined) n = Math.min(r.max, n);
  const p = 10 ** (r.digits ?? 2);
  return Math.round(n * p) / p;
}

/** 從 start 拖了 dx 像素之後的值 */
export function scrubValue(start: number, dx: number, r: ScrubRange, factor = 1): number {
  const levels = Math.trunc(dx / SCRUB_PX);
  return clampValue(start + levels * (r.step ?? 1) * factor, r);
}

interface Drag {
  id: number;
  /** 這一段的起點（換修飾鍵時重新起算，數值才不會跳） */
  x: number;
  base: number;
  factor: number;
  last: number;
  moved: boolean;
}

/**
 * 掛在包住數字欄的元素上（通常是 `<label>`）：
 * 按下時擋掉 mousedown 的預設動作，焦點不會離開編輯器（作用在選取的文字的欄位才拿得到選取）；
 * 拖了就連續呼叫 `onScrub`（同一次拖曳只記一個復原點，見 `gesture.ts`），沒拖就是 `onClick`（進入打字）。
 * 打字中（輸入框有焦點）在輸入框裡按下是選字，不處理。
 */
export function useScrub(o: ScrubRange & {
  input: RefObject<HTMLInputElement | null>;
  /** 開始拖的值 */
  value: () => number;
  onScrub: (n: number) => void;
  onClick: () => void;
  disabled?: boolean;
}) {
  const opts = useRef(o);
  opts.current = o;
  const drag = useRef<Drag | null>(null);
  const typing = (e: { target: EventTarget }) => {
    const input = opts.current.input.current;
    return !!input && document.activeElement === input && e.target === input;
  };
  const finish = (e: ReactPointerEvent, click: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (d.moved) {
      endGesture();
      document.body.classList.remove("num-scrubbing");
    } else if (click) opts.current.onClick();
  };
  return {
    onMouseDown: (e: ReactMouseEvent) => {
      if (!opts.current.disabled && e.button === 0 && !typing(e)) e.preventDefault();
    },
    onPointerDown: (e: ReactPointerEvent) => {
      const c = opts.current;
      if (c.disabled || e.button !== 0 || typing(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const base = c.value();
      drag.current = { id: e.pointerId, x: e.clientX, base, factor: scrubFactor(e), last: base, moved: false };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      if (!d.moved) {
        if (Math.abs(e.clientX - d.x) < SCRUB_SLOP) return;
        d.moved = true;
        // 從開始拖的地方算，不要先跳一級
        d.x += Math.sign(e.clientX - d.x) * SCRUB_SLOP;
        beginGesture();
        document.body.classList.add("num-scrubbing");
      }
      const factor = scrubFactor(e);
      if (factor !== d.factor) {
        d.base = d.last;
        d.x = e.clientX;
        d.factor = factor;
      }
      const n = scrubValue(d.base, e.clientX - d.x, opts.current, factor);
      if (n !== d.last) {
        d.last = n;
        opts.current.onScrub(n);
      }
    },
    onPointerUp: (e: ReactPointerEvent) => finish(e, true),
    onPointerCancel: (e: ReactPointerEvent) => finish(e, false),
  };
}
