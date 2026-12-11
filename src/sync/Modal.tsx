// 對話框的外框與輸入欄。
import { useEffect, useRef, type InputHTMLAttributes, type ReactNode } from "react";
import { Icon } from "../ui/Icon";

export function Modal({ title, actions, wide, children, onClose }: { title?: string; actions?: ReactNode; wide?: boolean; children: ReactNode; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    if (!el.contains(document.activeElement)) el.focus();
  }, []);
  return (
    // 按鍵不傳到底下的白板
    <div
      className="dialog-mask"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <div className={`dialog sync-dialog${wide ? " wide" : ""}`} role="dialog" aria-modal tabIndex={-1} ref={ref}>
        {title && (
          <div className="sync-head">
            <div className="dialog-title">{title}</div>
            {actions}
            <button className="icon-btn" title="關閉" onClick={onClose}>
              <Icon name="x" size={16} />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function Field({ label, ...input }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="field">
      <span>{label}</span>
      <input {...input} />
    </label>
  );
}

export function Actions({ onCancel, label, busy, danger }: { onCancel(): void; label: string; busy?: boolean; danger?: boolean }) {
  return (
    <div className="dialog-actions">
      <button type="button" className="btn" onClick={onCancel}>
        取消
      </button>
      <button type="submit" className={`btn ${danger ? "danger" : "primary"}`} disabled={busy}>
        {label}
      </button>
    </div>
  );
}

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
