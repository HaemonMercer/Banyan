// 快速記下（⌘⇧N，spec「文獻庫與想法」的「快速記下」，設計圖 77）：在任何地方叫出小輸入框，存成一張有想法標籤的卡片。
// 打字時寫在一份暫存的文件裡，按「存起來」才複製成卡片，所以關掉、丟掉都不會在卡片庫留下東西。
import { useEffect, useMemo, useRef } from "react";
import * as Y from "yjs";
import * as A from "../store/actions";
import { RichEditor } from "../editor/RichEditor";
import { useApp } from "./app-state";
import { Icon } from "./Icon";

/** 暫存文件裡有沒有字（標籤拿掉後的文字） */
function hasText(frag: Y.XmlFragment) {
  return frag.toString().replace(/<[^>]*>/g, "").trim() !== "";
}

export function QuickCapture({ onClose }: { onClose(): void }) {
  const app = useApp();
  const { store, toast, setOpenCard } = app;
  const draft = useMemo(() => new Y.Doc().getXmlFragment("draft"), []);
  // 存完、關掉後回到原本的游標位置
  const back = useRef(document.activeElement as HTMLElement | null);
  const closing = useRef(false);

  const close = () => {
    if (closing.current) return;
    closing.current = true;
    onClose();
    requestAnimationFrame(() => back.current?.isConnected && back.current.focus());
  };
  const save = () => {
    if (!hasText(draft)) return close();
    store.undo.stopCapturing();
    const id = A.createCard(store, draft, { idea: true });
    store.undo.stopCapturing();
    close();
    toast("已存成想法", { label: "打開", run: () => setOpenCard(id) });
  };
  const cancel = async () => {
    if (!hasText(draft)) return close();
    const ok = await app.confirm({ title: "丟掉這則想法？", body: "還沒存起來的內容會不見。", confirmLabel: "丟掉", danger: true });
    if (ok) close();
  };

  useEffect(() => () => draft.doc?.destroy(), [draft]);

  return (
    <div
      className="capture-mask"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) void cancel();
      }}
    >
      <div
        className="capture"
        role="dialog"
        aria-label="記下想法"
        onKeyDownCapture={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            save();
          }
        }}
        onKeyDown={(e) => {
          // 斜線、@ 選單開著時編輯器自己會攔下 Esc
          if (e.key === "Escape" && !e.defaultPrevented) {
            e.preventDefault();
            void cancel();
          }
          // 不讓底下的畫布、卡片庫收到（例如 Delete 刪掉選取的物件）
          e.stopPropagation();
        }}
      >
        <div className="capture-head">
          <Icon name="idea" size={14} />
          <span>記下想法</span>
          <span className="grow" />
          <button className="icon-btn" aria-label="關閉" onClick={() => void cancel()}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="capture-body">
          <RichEditor fragment={draft} className="capture-text" placeholder="想到什麼" autoFocus handles={false} />
        </div>
        <div className="capture-foot">
          <span className="capture-hint">
            <Icon name="idea" size={13} />
            存成想法
          </span>
          <span className="grow" />
          <button className="btn small" onClick={save}>
            存起來 <kbd>⌘↵</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}
