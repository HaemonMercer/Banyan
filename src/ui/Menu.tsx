// 「⋯」按鈕打開的小選單，點外面或按 Esc 會關掉。
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";

export interface MenuItem {
  label: string;
  danger?: boolean;
  onSelect(): void;
}

export function MoreMenu({ items, title = "更多", className, align = "right" }: { items: MenuItem[]; title?: string; className?: string; align?: "left" | "right" }) {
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
        <div className={`menu menu-${align}`}>
          {items.map((it) => (
            <button
              key={it.label}
              className={it.danger ? "danger" : ""}
              onClick={() => {
                setOpen(false);
                it.onSelect();
              }}
            >
              {it.label}
            </button>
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
