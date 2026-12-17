// 「⋯」按鈕打開的小選單，點外面或按 Esc 會關掉。
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export interface MenuItem {
  label: string;
  icon?: IconName;
  danger?: boolean;
  /** 上面畫一條分隔線 */
  sep?: boolean;
  /** 右邊打勾（開關型的項目） */
  checked?: boolean;
  onSelect(): void;
}

export function MoreMenu({
  items,
  title = "更多",
  className,
  align = "right",
  up,
}: {
  items: MenuItem[];
  title?: string;
  className?: string;
  align?: "left" | "right";
  /** 選單往上打開（畫面下方的 Floating Bar 用） */
  up?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
    };
  }, [open]);
  return (
    <div className={`more${className ? ` ${className}` : ""}${open ? " open" : ""}`} ref={ref} onClick={(e) => e.stopPropagation()}>
      <button className="icon-btn" title={title} onClick={() => setOpen(!open)}>
        <Icon name="more" size={16} />
      </button>
      {open && (
        <div className={`menu menu-${align}${up ? " menu-up" : ""}`}>
          {items.map((it) => (
            <Fragment key={it.label}>
            {it.sep && <div className="menu-sep" />}
            <button
              className={it.danger ? "danger" : ""}
              onClick={() => {
                setOpen(false);
                it.onSelect();
              }}
            >
              {it.icon && <Icon name={it.icon} size={16} />}
              {it.label}
              {it.checked && <Icon name="check" size={16} className="menu-check" />}
            </button>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

/** 滑過時顯示的深色小提示，可以帶快捷鍵 */
export function Tip({ label, shortcut, children }: { label: string; shortcut?: string; children: ReactNode }) {
  return (
    <span className="tip-wrap">
      {children}
      <span className="tip" role="tooltip">
        {label}
        {shortcut && <kbd>{shortcut}</kbd>}
      </span>
    </span>
  );
}

/** 點按鈕打開的浮動選單，內容自己畫；點外面或按 Esc 關掉 */
export function Popover({
  button,
  children,
  className,
  align = "left",
  up,
  open: openProp,
  onOpenChange,
}: {
  button: (open: boolean, toggle: () => void) => ReactNode;
  children: (close: () => void) => ReactNode;
  className?: string;
  align?: "left" | "center" | "right";
  up?: boolean;
  open?: boolean;
  onOpenChange?(v: boolean): void;
}) {
  const [own, setOwn] = useState(false);
  const open = openProp ?? own;
  const setOpen = (v: boolean) => (onOpenChange ? onOpenChange(v) : setOwn(v));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      // 從這裡打開的浮動選單（例如日期選單）畫在 body 最後面，點它、在它上面按 Esc 都不算
      if (document.querySelector(".db-pop")) return;
      if (e instanceof KeyboardEvent ? e.key !== "Escape" : ref.current?.contains(e.target as Node)) return;
      // 這一下 Esc 只關選單，不要連底下的打字、選取也離開；選單裡的輸入框自己還要用
      const t = e.target as Element;
      if (e instanceof KeyboardEvent && !(ref.current?.contains(t) && t.matches("input, textarea, [contenteditable=true]"))) e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
    };
  });
  return (
    <div className={`popover-wrap${className ? ` ${className}` : ""}`} ref={ref}>
      {button(open, () => setOpen(!open))}
      {open && <div className={`popover menu-${align}${up ? " menu-up" : ""}`}>{children(() => setOpen(false))}</div>}
    </div>
  );
}
