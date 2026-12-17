// 確認對話框（設計圖 13）。
import { useEffect, useRef, useState } from "react";
import type { ConfirmOpts } from "./app-state";
import { Icon } from "./Icon";

export function ConfirmDialog({ opts, onClose: close }: { opts: ConfirmOpts; onClose(ok: boolean): void }) {
  const [quiet, setQuiet] = useState(false);
  const quietRef = useRef(quiet);
  quietRef.current = quiet;
  const onClose = (ok: boolean) => {
    if (ok && quietRef.current) opts.dontAsk?.();
    close(ok);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (opts.must) return;
      if (e.key === "Escape") onClose(false);
      if (e.key === "Enter") onClose(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, opts.must]);
  return (
    <div className="dialog-mask" onPointerDown={(e) => e.target === e.currentTarget && !opts.must && onClose(false)}>
      <div className="dialog" role="dialog" aria-modal>
        <div className="dialog-title">{opts.title}</div>
        {opts.body && <div className="dialog-body">{opts.body}</div>}
        {opts.detail && (
          <div className="dialog-detail">
            {opts.detail}
            {opts.detailHint && (
              <div className="dialog-hint">
                <Icon name={opts.detailHint.icon} size={14} />
                {opts.detailHint.text}
              </div>
            )}
          </div>
        )}
        {opts.choice && (
          <select className="dialog-choice" aria-label={opts.choice.label} defaultValue={opts.choice.value} onChange={(e) => opts.choice!.set(e.target.value)}>
            {opts.choice.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
        {opts.note && <div className="dialog-note">{opts.note}</div>}
        <div className="dialog-actions">
          {opts.dontAsk && (
            <label className="dialog-quiet">
              <input type="checkbox" checked={quiet} onChange={(e) => setQuiet(e.target.checked)} />
              不再詢問
            </label>
          )}
          <button className="btn" onClick={() => onClose(false)}>
            {opts.cancelLabel ?? "取消"}
          </button>
          <button autoFocus className={`btn ${opts.danger ? "danger" : "primary"}`} onClick={() => onClose(true)}>
            {opts.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
