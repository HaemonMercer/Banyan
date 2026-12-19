/**
 * 觸控板捏合縮放（Safari／macOS 桌面版的 WKWebView）。
 *
 * Chrome、Firefox 把捏合變成按著 Ctrl 的 wheel 事件，wheel 處理就接得到；
 * WebKit 不會，它送的是自己的 gesturestart／gesturechange／gestureend，scale 是從手勢開始算的總倍數。
 * 這裡把它換成「這一格相對上一格的倍數」交給 onZoom，和 wheel 縮放共用同一套算法。
 * 其他瀏覽器沒有這些事件，掛上去也不會觸發。
 */
interface GestureLike extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

export function onPinch(el: HTMLElement, onZoom: (factor: number, clientX: number, clientY: number) => void, skip?: (target: Element) => boolean): () => void {
  let last = 1;
  let active = false;
  const start = (ev: Event) => {
    const e = ev as GestureLike;
    // 一定要擋掉，不然 WebKit 會把整頁放大
    e.preventDefault();
    active = !skip?.(e.target as Element);
    last = 1;
  };
  const change = (ev: Event) => {
    const e = ev as GestureLike;
    e.preventDefault();
    if (!active || !(e.scale > 0)) return;
    const factor = e.scale / last;
    last = e.scale;
    if (factor !== 1) onZoom(factor, e.clientX, e.clientY);
  };
  const end = (ev: Event) => {
    ev.preventDefault();
    active = false;
  };
  el.addEventListener("gesturestart", start, { passive: false });
  el.addEventListener("gesturechange", change, { passive: false });
  el.addEventListener("gestureend", end, { passive: false });
  return () => {
    el.removeEventListener("gesturestart", start);
    el.removeEventListener("gesturechange", change);
    el.removeEventListener("gestureend", end);
  };
}
