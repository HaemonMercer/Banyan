/**
 * 按下之後跟著指標走（拖曳、框選、改大小、拖控點）：在 window 掛 pointermove／pointerup，放開時自己拿掉。
 * 所有拖曳一律用它，不要再自己 addEventListener／removeEventListener 一對一對寫。
 */

export interface TrackOptions {
  /** pointercancel 也當成放開（觸控被系統拿走時） */
  cancel?: boolean;
  /** 拖曳中的按鍵（例如 Esc 取消）；呼叫回傳的 stop() 結束 */
  key?: (e: KeyboardEvent) => void;
  /** 按鍵在捕捉階段收 */
  keyCapture?: boolean;
  /** 掛在哪裡（預設 window；用了 setPointerCapture 的元素可以掛在自己身上） */
  target?: EventTarget;
}

/** 開始跟著指標；`up` 在拿掉所有處理之後才呼叫。回傳 stop()：提早結束（不呼叫 up）。 */
export function trackPointer(
  move: (e: PointerEvent) => void,
  up?: (e: PointerEvent) => void,
  opts: TrackOptions = {},
): () => void {
  const t = opts.target ?? window;
  const mv = move as EventListener;
  const end = ((e: PointerEvent) => {
    stop();
    up?.(e);
  }) as EventListener;
  const key = opts.key as EventListener | undefined;
  let on = true;
  function stop() {
    if (!on) return;
    on = false;
    t.removeEventListener("pointermove", mv);
    t.removeEventListener("pointerup", end);
    if (opts.cancel) t.removeEventListener("pointercancel", end);
    if (key) window.removeEventListener("keydown", key, !!opts.keyCapture);
  }
  t.addEventListener("pointermove", mv);
  t.addEventListener("pointerup", end);
  if (opts.cancel) t.addEventListener("pointercancel", end);
  if (key) window.addEventListener("keydown", key, !!opts.keyCapture);
  return stop;
}
