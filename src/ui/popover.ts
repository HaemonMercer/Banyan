import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * 選單、浮動視窗共用的行為（重構盤點 2，`Design/RefactorAudit.md`）。外觀照舊用 editor.css 的 `.popover`；
 * 這裡只管「怎麼關」與「放在哪裡」，每個選單自己的 JSX 不用改。
 *
 * - `usePopoverClose`：點外面、Esc 關掉。開著的選單疊成一疊：點在上面那層（子選單、色盤）裡不會關掉下面那層；
 *   Esc 只關最上面那層，而且不再往下傳（下面的對話框、白板、編輯器收不到），App 的確認框開著時不處理。
 * - `useMenuPosition`：放在 (x, y)，超出視窗（或外層元素）就往內推；`above` 是往上開（y 是下緣）。
 */

interface Entry {
  el: () => HTMLElement | null;
}
const stack: Entry[] = [];

/** b 疊在 a 上面：b 在 a 的 DOM 裡面（一起打開時 React 先跑子元件的 effect，順序會反），否則看誰後打開 */
function above(a: Entry, b: Entry): boolean {
  if (a === b) return false;
  const ea = a.el();
  const eb = b.el();
  if (ea && eb && ea !== eb) {
    if (ea.contains(eb)) return true;
    if (eb.contains(ea)) return false;
  }
  return stack.indexOf(b) > stack.indexOf(a);
}

export interface PopoverCloseOptions {
  /** 這些元素上按下不算「外面」（打開這個選單的按鈕，按了自己會切換） */
  ignore?: string;
  /** 外面捲動時關掉（選單是 fixed，跟著內容跑會錯位） */
  scroll?: boolean;
  /** 視窗失去焦點時關掉 */
  blur?: boolean;
  /** 用 mousedown 判斷點外面（裡面的東西在 mousedown 時 preventDefault、不想讓 pointerdown 先關掉的） */
  mouse?: boolean;
  /** false：Esc 由選單自己處理 */
  esc?: boolean;
  /** 選單和打開它的按鈕寫在同一個元件、一直掛著時：只有打開時才算（預設 true） */
  open?: boolean;
  /** 這個元素（打開選單的按鈕，選單 portal 到別處時）裡按下也不算外面 */
  anchor?: RefObject<HTMLElement | null>;
}

export function usePopoverClose(ref: RefObject<HTMLElement | null>, onClose: () => void, opts: PopoverCloseOptions = {}) {
  const close = useRef(onClose);
  close.current = onClose;
  const o = useRef(opts);
  o.current = opts;
  const open = opts.open ?? true;
  useEffect(() => {
    if (!open) return;
    const me: Entry = { el: () => ref.current };
    stack.push(me);
    /** 在這一層或疊在它上面的選單裡 */
    const inside = (t: EventTarget | null) => {
      const n = t as Node | null;
      if (!n) return false;
      if (stack.some((e) => (e === me || above(me, e)) && e.el()?.contains(n))) return true;
      if (o.current.anchor?.current?.contains(n)) return true;
      const sel = o.current.ignore;
      return !!sel && !!(n as Element).closest?.(sel);
    };
    const down = (e: Event) => {
      if (!inside(e.target)) close.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented || o.current.esc === false) return;
      if (stack.some((e) => above(me, e))) return;
      // App 的確認框在最上面：Esc 是它的
      if (document.querySelector(".ui-dialog-backdrop")) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    const scroll = (e: Event) => {
      if (o.current.scroll && !inside(e.target)) close.current();
    };
    const blur = () => {
      if (o.current.blur) close.current();
    };
    const downType = o.current.mouse ? "mousedown" : "pointerdown";
    window.addEventListener(downType, down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener(downType, down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("blur", blur);
      const i = stack.indexOf(me);
      if (i >= 0) stack.splice(i, 1);
    };
    // 只在打開時裝一次；選項、onClose 用 ref 拿最新的
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

export interface MenuPositionOptions {
  /** y 是選單的下緣（往上開） */
  above?: boolean;
  /** 夾在外層元素裡（選單是 absolute、放在那個元素裡的）；沒有就是整個視窗 */
  within?: "parent";
  margin?: number;
}

/** 選單放在 (x, y)，量好大小後往內推到看得見的地方。回傳要寫在 style 上的 left、top。 */
export function useMenuPosition(ref: RefObject<HTMLElement | null>, x: number, y: number, opts: MenuPositionOptions = {}) {
  const [pos, setPos] = useState({ left: x, top: y });
  const { above, within, margin = 8 } = opts;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const host = within === "parent" ? el.parentElement?.getBoundingClientRect() : null;
    const w = host ? host.width : window.innerWidth;
    const h = host ? host.height : window.innerHeight;
    setPos({
      left: Math.max(margin, Math.min(x, w - r.width - margin)),
      top: Math.max(margin, Math.min(above ? y - r.height : y, h - r.height - margin)),
    });
  }, [ref, x, y, above, within, margin]);
  return pos;
}

/** 測試用：目前疊了幾層 */
export const openPopovers = () => stack.length;
