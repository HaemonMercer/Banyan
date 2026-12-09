// 確認對話框（設計圖 13）。
import { useEffect } from "react";
import type { ConfirmOpts } from "./app-state";

export function ConfirmDialog({ opts, onClose }: { opts: ConfirmOpts; onClose(ok: boolean): void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose(false);
      if (e.key === "Enter") onClose(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div className="dialog-mask" onPointerDown={(e) => e.target === e.currentTarget && onClose(false)}>
      <div className="dialog" role="dialog" aria-modal>
        <div className="dialog-title">{opts.title}</div>
        {opts.body && <div className="dialog-body">{opts.body}</div>}
        {opts.detail && <div className="dialog-detail">{opts.detail}</div>}
        {opts.note && <div className="dialog-note">{opts.note}</div>}
        <div className="dialog-actions">
          <button className="btn" onClick={() => onClose(false)}>
            取消
          </button>
          <button autoFocus className={`btn ${opts.danger ? "danger" : "primary"}`} onClick={() => onClose(true)}>
            {opts.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
