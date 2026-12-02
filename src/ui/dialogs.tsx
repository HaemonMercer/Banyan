import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import "./ui.css";
import { Transfers } from "./Transfers";

/**
 * App 自己的確認框、提示、輸入框與底部提示（重構盤點 2，`Design/RefactorAudit.md`）。
 * 取代瀏覽器原生的 `confirm`／`alert`／`prompt`：每個平台樣子一樣、跟著主題，不會擋住整個執行緒。
 *
 * 用法：`if (!(await confirmDialog({ message, ok: "Delete", danger: true }))) return;`、
 * `toast({ text: "Deleted", action: { label: "Undo", run } })`。畫面由 App 放的 `<UiHost />` 負責。
 *
 * 對話框 portal 到 body、擋住所有指標、鍵盤、剪貼簿事件（跟 `CardsDialog` 一樣：React 事件會沿元件樹冒泡），
 * Esc／Enter 在 window 捕捉階段處理並 `stopPropagation`，下面的選單、白板、編輯器收不到；關掉後焦點回到原本的元素。
 */

export interface ConfirmOptions {
  title?: string;
  message: string;
  /** 確定按鈕的文字（預設 OK） */
  ok?: string;
  /** 取消按鈕的文字；null＝只有一個按鈕（提示） */
  cancel?: string | null;
  /** 刪除這類：確定按鈕是紅色 */
  danger?: boolean;
}

interface DialogReq extends ConfirmOptions {
  /** 有值就是輸入框 */
  input?: string;
  id: number;
  done: (v: string | boolean | null) => void;
}

export interface ToastOptions {
  text: string;
  action?: { label: string; run: () => void };
  /** 顯示多久（毫秒）；有 action 時預設 8 秒，否則 4 秒 */
  ms?: number;
}

/* ─── 狀態（模組裡一份，UiHost 訂閱） ─── */

let dialogs: DialogReq[] = [];
let current: (ToastOptions & { id: number }) | null = null;
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

function open(req: Omit<DialogReq, "done" | "id">): Promise<string | boolean | null> {
  return new Promise((resolve) => {
    const r: DialogReq = {
      ...req,
      id: ++seq,
      done: (v) => {
        dialogs = dialogs.filter((d) => d !== r);
        emit();
        resolve(v);
      },
    };
    dialogs = [...dialogs, r];
    emit();
  });
}

/** 確認框：確定回傳 true，取消、Esc、點外面回傳 false。 */
export const confirmDialog = (o: ConfirmOptions | string): Promise<boolean> =>
  open(typeof o === "string" ? { message: o } : o).then((v) => v === true);

/** 提示（只有 OK）。 */
export const alertDialog = (o: Omit<ConfirmOptions, "cancel"> | string): Promise<void> =>
  open({ ...(typeof o === "string" ? { message: o } : o), cancel: null }).then(() => undefined);

/** 輸入框：回傳輸入的文字，取消回傳 null。 */
export const promptDialog = (o: ConfirmOptions & { value?: string }): Promise<string | null> =>
  open({ ...o, input: o.value ?? "" }).then((v) => (typeof v === "string" ? v : null));

/** 底部提示（同時只有一個，新的取代舊的）。回傳關掉它的函式。 */
export function toast(o: ToastOptions): () => void {
  const id = ++seq;
  current = { ...o, id };
  emit();
  return () => {
    if (current?.id !== id) return;
    current = null;
    emit();
  };
}

/** 測試用：清掉所有狀態 */
export function resetUi() {
  dialogs = [];
  current = null;
  emit();
}

/* ─── 畫面 ─── */

const STOP = (e: { stopPropagation(): void }) => e.stopPropagation();

function DialogView({ req }: { req: DialogReq }) {
  const [text, setText] = useState(req.input ?? "");
  const okRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const textRef = useRef(text);
  textRef.current = text;
  const prompt = req.input !== undefined;
  const finish = useRef((ok: boolean) => req.done(ok ? (prompt ? textRef.current : true) : prompt ? null : false));

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (prompt) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else okRef.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish.current(false);
      } else if (e.key === "Enter" && !e.shiftKey && !(e.target instanceof HTMLButtonElement && e.target.closest(".ui-dialog"))) {
        e.preventDefault();
        e.stopPropagation();
        finish.current(true);
      } else if (!(e.target as Element | null)?.closest?.(".ui-dialog")) e.stopPropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      // 焦點回到原本的元素（Excel 的隱藏輸入框、編輯器）
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [prompt]);

  return createPortal(
    <div
      className="ui-dialog-backdrop"
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) finish.current(false);
      }}
      onPointerUp={STOP}
      onMouseDown={STOP}
      onClick={STOP}
      onDoubleClick={STOP}
      onContextMenu={(e) => {
        e.stopPropagation();
        e.preventDefault();
      }}
      onKeyDown={STOP}
      onKeyUp={STOP}
      onCopy={STOP}
      onCut={STOP}
      onPaste={STOP}
      onWheel={STOP}
    >
      <div className="ui-dialog" role="alertdialog" aria-modal="true" aria-label={req.title ?? req.message}>
        {req.title && <div className="ui-dialog-title">{req.title}</div>}
        <div className="ui-dialog-text">{req.message}</div>
        {prompt && (
          <input
            ref={inputRef}
            className="ui-dialog-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            data-no-predict
          />
        )}
        <div className="ui-dialog-foot">
          {req.cancel !== null && (
            <button className="ui-btn" onClick={() => finish.current(false)}>
              {req.cancel ?? "Cancel"}
            </button>
          )}
          <button ref={okRef} className={`ui-btn primary${req.danger ? " danger" : ""}`} onClick={() => finish.current(true)}>
            {req.ok ?? "OK"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function ToastView({ t }: { t: ToastOptions & { id: number } }) {
  useEffect(() => {
    const timer = setTimeout(() => {
      if (current?.id === t.id) {
        current = null;
        emit();
      }
    }, t.ms ?? (t.action ? 8000 : 4000));
    return () => clearTimeout(timer);
  }, [t]);
  const close = () => {
    if (current?.id !== t.id) return;
    current = null;
    emit();
  };
  return createPortal(
    <div className="ui-toast" role="status">
      <span className="ui-toast-text">{t.text}</span>
      {t.action && (
        <button
          className="ui-toast-btn"
          onClick={() => {
            close();
            t.action!.run();
          }}
        >
          {t.action.label}
        </button>
      )}
    </div>,
    document.body,
  );
}

/** App 根放一個：畫目前的對話框（一次一個，排隊）與底部提示。 */
export function UiHost() {
  const dialog = useSyncExternalStore(subscribe, () => dialogs[0] ?? null);
  const t = useSyncExternalStore(subscribe, () => current);
  return (
    <>
      {dialog && <DialogView key={dialog.id} req={dialog} />}
      {t && <ToastView key={t.id} t={t} />}
      <Transfers />
    </>
  );
}
