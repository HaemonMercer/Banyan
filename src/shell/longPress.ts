/**
 * 觸控長按＝右鍵（重構盤點 3.2）：手指按住不動一段時間，在按的位置送出 `contextmenu`，
 * 所以每個 `onContextMenu` 的右鍵選單在手機、平板上都打得開，元件不用自己處理。
 *
 * - 瀏覽器自己會在長按時送 `contextmenu` 的（Android Chrome、WebView2）：先到的算，另一個擋掉，不會開兩次。
 * - 長按之後放開的那個 click 擋掉，才不會馬上點到剛打開的選單或下面的東西。
 * - 手指移動超過 `MOVE` 就是拖曳或捲動，不算長按。
 */

export const HOLD_MS = 500;
const MOVE = 10;

export function installLongPress(target: Window = window): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start: { x: number; y: number; id: number } | null = null;
  /** 這次按住已經開過選單了（我們送的或瀏覽器送的） */
  let fired = false;
  let synthetic = false;

  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    start = null;
  };

  const down = (e: PointerEvent) => {
    cancel();
    fired = false;
    if (e.pointerType !== "touch" || !e.isPrimary) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    const el = e.target as Element | null;
    timer = setTimeout(() => {
      timer = null;
      if (!start || fired || !el?.isConnected) return;
      fired = true;
      synthetic = true;
      try {
        el.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y, button: 2 }),
        );
      } finally {
        synthetic = false;
      }
    }, HOLD_MS);
  };
  const move = (e: PointerEvent) => {
    if (start && e.pointerId === start.id && Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE) cancel();
  };
  const up = () => cancel();
  const menu = (e: Event) => {
    if (synthetic) return;
    // 瀏覽器自己的長按選單：我們已經開過就擋掉，否則它算數、我們不再送
    if (fired) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (timer) {
      fired = true;
      cancel();
    }
  };
  const click = (e: Event) => {
    if (!fired) return;
    fired = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  target.addEventListener("pointerdown", down, true);
  target.addEventListener("pointermove", move, true);
  target.addEventListener("pointerup", up, true);
  target.addEventListener("pointercancel", up, true);
  target.addEventListener("contextmenu", menu, true);
  target.addEventListener("click", click, true);
  return () => {
    cancel();
    target.removeEventListener("pointerdown", down, true);
    target.removeEventListener("pointermove", move, true);
    target.removeEventListener("pointerup", up, true);
    target.removeEventListener("pointercancel", up, true);
    target.removeEventListener("contextmenu", menu, true);
    target.removeEventListener("click", click, true);
  };
}
