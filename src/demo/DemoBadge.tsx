// 試用版的標記（設計圖 90、90a）：工作區名稱旁的「試用」，點開是試用說明。
import { useEffect, useRef } from "react";
import { openUrl } from "../editor/openUrl";
import { Icon } from "../ui/Icon";
import { RELEASES_URL, REPO_URL } from "./mode";

/** 放在工作區按鈕裡的小標籤；按鈕裡不能再放按鈕，所以用 span */
export function DemoTag({ open, onToggle }: { open: boolean; onToggle(): void }) {
  return (
    <span
      className={`demo-tag${open ? " on" : ""}`}
      role="button"
      tabIndex={0}
      title="關於試用版"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
    >
      試用
    </span>
  );
}

export function DemoInfo({ onClose, onReset }: { onClose(): void; onReset(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node) && !(e.target as Element).closest?.(".demo-tag")) onClose();
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
    };
  }, [onClose]);
  const act = (icon: Parameters<typeof Icon>[0]["name"], label: string, run: () => void) => (
    <button onClick={() => (onClose(), run())}>
      <span>
        <Icon name={icon} size={16} />
        {label}
      </span>
    </button>
  );
  return (
    <div className="popover demo-info" ref={ref}>
      <div className="demo-info-head">
        <Icon name="info" size={18} />
        <b>這是 Banyan 的網頁試用版</b>
      </div>
      <p>內容只存在這個瀏覽器，清除瀏覽器資料就會不見；不會上傳到任何地方。</p>
      <div className="menu-sep" />
      <div className="menu-list">
        {act("download", "下載桌面版", () => openUrl(RELEASES_URL))}
        {act("github", "在 GitHub 上查看", () => openUrl(REPO_URL))}
      </div>
      <div className="menu-sep" />
      <div className="menu-list">{act("undo", "重設示範內容", onReset)}</div>
    </div>
  );
}
