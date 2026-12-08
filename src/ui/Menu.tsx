import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useMenuPosition, usePopoverClose, type PopoverCloseOptions } from "./popover";

/**
 * 右鍵選單、「⋯」選單的基本款（外觀是 editor.css 的 `.popover.block-menu`）：放在 (x, y)、超出視窗往內推，
 * 點外面或 Esc 關掉（`popover.ts`）。新的選單用這個；特別的（搜尋框、子選單）自己畫內容、照樣用 `usePopoverClose`。
 */
export function Menu(props: {
  x: number;
  y: number;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /** y 是選單下緣（往上開） */
  above?: boolean;
  close?: PopoverCloseOptions;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useMenuPosition(ref, props.x, props.y, { above: props.above });
  usePopoverClose(ref, props.onClose, props.close);
  return (
    <div className={`popover block-menu ${props.className ?? ""}`.trim()} role="menu" ref={ref} style={{ position: "fixed", ...pos }}>
      {props.children}
    </div>
  );
}

export function MenuRow(props: { icon?: ReactNode; label: string; hint?: string; danger?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button role="menuitem" className={props.danger ? "danger" : undefined} disabled={props.disabled} onClick={props.onClick}>
      <span className="glyph">{props.icon}</span>
      <span className="label">{props.label}</span>
      {props.hint && <span className="hint">{props.hint}</span>}
    </button>
  );
}

export const MenuSep = () => <div className="popover-sep" />;

// ─── 多層選單（參考 Notion 區塊選單的 Turn into ▸、Color ▸） ─────────────────────────

/**
 * 一個選單裡的子選單：同時只開一個。滑過有子選單的一列稍等一下才打開、滑到別列稍等一下才關
 * （斜斜移到子選單的途中經過別列不會關掉）；點那一列馬上開／關。
 * 選單外框的 `onMouseOver` 接 `over`，沒有子選單的列滑過時才會關掉開著的子選單。
 */
export function useSubMenu() {
  const [open, setOpen] = useState<string | null>(null);
  const timer = useRef(0);
  /** 開著的子選單面板（鍵盤操作用） */
  const panel = useRef<HTMLDivElement | null>(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const set = (id: string | null) => {
    clearTimeout(timer.current);
    setOpen(id);
  };
  const hoverTo = (id: string | null) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(id), id ? 120 : 300);
  };
  /** 指標進了子選單：取消準備中的切換 */
  const hold = () => clearTimeout(timer.current);
  const over = (e: MouseEvent<HTMLElement>) => {
    // React 的事件會從 portal 出去的子選單冒泡上來：只看選單自己 DOM 裡的列
    if (!e.currentTarget.contains(e.target as Node)) return;
    const row = (e.target as Element).closest<HTMLElement>("button, [role=menuitem]");
    if (row && !row.dataset.sub) hoverTo(null);
  };
  return { open, set, hoverTo, hold, over, panel };
}
export type SubMenuControl = ReturnType<typeof useSubMenu>;

/** 有子選單的一列：右邊有「›」，打開時面板放在這一列的右邊（放不下就左邊），太高就自己捲動。 */
export function SubMenu(props: {
  ctl: SubMenuControl;
  id: string;
  icon?: ReactNode;
  label: string;
  /** 列右邊的說明（目前的值） */
  hint?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const row = useRef<HTMLButtonElement>(null);
  const open = props.ctl.open === props.id;
  return (
    <>
      <button
        ref={row}
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        data-sub={props.id}
        className={`sub-row${open ? " open" : ""}`}
        onMouseEnter={() => props.ctl.hoverTo(props.id)}
        onClick={() => props.ctl.set(open ? null : props.id)}
      >
        <span className="glyph">{props.icon}</span>
        <span className="label">{props.label}</span>
        {props.hint != null && <span className="hint">{props.hint}</span>}
        <span className="sub-arrow" aria-hidden="true">
          ›
        </span>
      </button>
      {open && (
        <SubPanel ctl={props.ctl} anchor={row} className={props.className}>
          {props.children}
        </SubPanel>
      )}
    </>
  );
}

function SubPanel(props: { ctl: SubMenuControl; anchor: RefObject<HTMLButtonElement | null>; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  // 子選單疊在選單上面：Esc、點選單別的地方只關子選單（`popover.ts` 的疊層）
  usePopoverClose(ref, () => props.ctl.set(null), { mouse: true, anchor: props.anchor });
  useLayoutEffect(() => {
    props.ctl.panel.current = ref.current;
    return () => {
      if (props.ctl.panel.current === ref.current) props.ctl.panel.current = null;
    };
  });
  useLayoutEffect(() => {
    const el = ref.current;
    const a = props.anchor.current;
    if (!el || !a) return;
    const r = a.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = r.right + 2 + w <= window.innerWidth - 8 ? r.right + 2 : Math.max(8, r.left - w - 2);
    const top = Math.max(8, Math.min(r.top - 6, window.innerHeight - 8 - h));
    setPos({ left, top });
  }, [props.anchor]);
  return createPortal(
    <div
      ref={ref}
      role="menu"
      className={`popover block-menu scroll-menu sub-menu ${props.className ?? ""}`.trim()}
      style={{ position: "fixed", left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? undefined : "hidden" }}
      onMouseEnter={props.ctl.hold}
      onMouseDown={(e) => e.preventDefault()}
    >
      {props.children}
    </div>,
    document.body,
  );
}

const ROWS = "button:not(:disabled)";

/**
 * 多層選單的鍵盤操作（選單打開時在 window 捕捉階段接）：↑↓ 選、→ 或 Enter 打開子選單並進去、
 * ← 回到上一層、Enter 按下選到的那一列；Esc 由 `usePopoverClose` 一層層關。選到的列標上 `data-kb`。
 * 這些鍵不往下傳（選單開著時底下的編輯器、選取不會跟著動）。
 */
export function useMenuKeys(root: RefObject<HTMLElement | null>, ctl: SubMenuControl) {
  const state = useRef({ sub: false, index: -1 });
  const c = useRef(ctl);
  c.current = ctl;
  useEffect(() => {
    const level = () => (state.current.sub && c.current.open ? c.current.panel.current : root.current);
    const rows = (el: HTMLElement | null) => (el ? [...el.querySelectorAll<HTMLElement>(ROWS)] : []);
    const mark = (list: HTMLElement[], i: number) => {
      document.querySelectorAll("[data-kb]").forEach((el) => el.removeAttribute("data-kb"));
      state.current.index = i;
      const el = list[i];
      if (!el) return;
      el.setAttribute("data-kb", "");
      el.scrollIntoView?.({ block: "nearest" });
    };
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || !root.current) return;
      // 選單裡的輸入框（數字欄）：方向鍵、Enter 是它自己的
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea")) return;
      if (!state.current.sub || !c.current.open) state.current.sub = false;
      const list = rows(level());
      const i = state.current.index;
      const cur = list[i];
      const enterSub = (id: string) => {
        c.current.set(id);
        state.current.sub = true;
        // 面板下一次畫好才在 DOM 裡
        requestAnimationFrame(() => mark(rows(c.current.panel.current), 0));
      };
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!list.length) return;
        const d = e.key === "ArrowDown" ? 1 : -1;
        mark(list, i < 0 ? (d > 0 ? 0 : list.length - 1) : (i + d + list.length) % list.length);
      } else if (e.key === "ArrowRight" && cur?.dataset.sub && !state.current.sub) {
        enterSub(cur.dataset.sub);
      } else if (e.key === "ArrowLeft" && state.current.sub) {
        const id = c.current.open;
        c.current.set(null);
        state.current.sub = false;
        const top = rows(root.current);
        mark(top, Math.max(0, top.findIndex((el) => el.dataset.sub === id)));
      } else if (e.key === "Enter" && cur) {
        if (cur.dataset.sub && !state.current.sub) enterSub(cur.dataset.sub);
        else cur.click();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    // 滑鼠一動就交給滑鼠：拿掉鍵盤選的標記
    const move = () => {
      if (state.current.index < 0) return;
      document.querySelectorAll("[data-kb]").forEach((el) => el.removeAttribute("data-kb"));
      state.current.index = -1;
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("mousemove", move, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("mousemove", move, true);
    };
  }, [root]);
}
