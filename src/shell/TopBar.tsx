import type { ReactNode } from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CalendarIcon,
  ClockIcon,
  DeskIcon,
  DocIcon,
  DrawerIcon,
  GalleryIcon,
  SettingsIcon,
  SidebarIcon,
  StarIcon,
  TrashIcon,
} from "../editor/icons";
import { viewTitle, type View } from "./views";

/** 頂端列標題旁的圖示 */
function ViewIcon({ view }: { view: View }) {
  const Icon =
    view.kind === "desk" || view.kind === "file"
      ? DeskIcon
      : view.kind === "drawer"
        ? DrawerIcon
        : view.kind === "cards"
          ? GalleryIcon
          : view.kind === "bujo" || view.kind === "day"
            ? CalendarIcon
            : view.kind === "settings"
              ? SettingsIcon
              : DocIcon;
  return <Icon className="doc-icon" />;
}

export interface TopBarProps {
  view: View;
  now: string;
  /** 內容往下捲了（加底線） */
  scrolled: boolean;
  /** 側邊欄收起來時才有「顯示側邊欄」 */
  sidebar: boolean;
  onShowSidebar: () => void;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  /** 取代預設的標題文字（Desk 檔案的標題可以改名） */
  title?: ReactNode;
  /** 收藏星號：沒有就是這個畫面不能收藏 */
  star?: { on: boolean; toggle: () => void } | null;
  /** 標題右邊的分頁切換（日記／白板、Desk 檔案、Drawer） */
  tabs?: ReactNode;
  saved: boolean;
  /** 字數；null 不顯示 */
  words: number | null;
  /** 右邊的其他按鈕（誰也在這裡、月曆、Tasks） */
  tools?: ReactNode;
  /** 版本歷史：沒有就是這個畫面沒有 */
  history?: { on: boolean; toggle: () => void } | null;
  /** 刪除：沒有就是不能刪 */
  onDelete?: (() => void) | null;
}

/** 頂端列（重構盤點 1.4：從 App.tsx 拆出來）：左邊是瀏覽與標題，右邊是儲存狀態與這個畫面的動作 */
export function TopBar(p: TopBarProps) {
  const { view } = p;
  return (
    <header className={`topbar${p.scrolled ? " scrolled" : ""}`} data-view={view.kind}>
      <div className="crumbs">
        {!p.sidebar && (
          <button className="icon-btn sidebar-btn" onClick={p.onShowSidebar} title="Show sidebar (Ctrl+\)">
            <SidebarIcon />
          </button>
        )}
        <div className="history-btns">
          <button className="icon-btn" disabled={!p.canBack} onClick={p.onBack} title="Back (Alt+←)">
            <ArrowLeftIcon />
          </button>
          <button className="icon-btn" disabled={!p.canForward} onClick={p.onForward} title="Forward (Alt+→)">
            <ArrowRightIcon />
          </button>
        </div>
        <ViewIcon view={view} />
        {p.title ?? <span className="doc-title">{viewTitle(view, p.now)}</span>}
        {p.star && (
          <button
            className={`icon-btn star-btn${p.star.on ? " on" : ""}`}
            onClick={p.star.toggle}
            title={p.star.on ? "Remove from favorites (Alt+S)" : "Add to favorites (Alt+S)"}
            aria-pressed={p.star.on}
          >
            <StarIcon filled={p.star.on} />
          </button>
        )}
        {p.tabs}
      </div>
      <div className="actions">
        {/* 儲存狀態只剩圓點：綠色是已儲存、灰色閃爍是儲存中（文字在提示與螢幕閱讀器裡） */}
        <span
          className={`save-state${p.saved ? "" : " saving"}`}
          role="status"
          aria-label={p.saved ? "Saved" : "Saving…"}
          title={p.saved ? "Saved" : "Saving…"}
        />
        {p.words !== null && <span className="stat">{p.words.toLocaleString()} words</span>}
        {p.tools}
        {p.history && (
          <button
            className={`icon-btn${p.history.on ? " on" : ""}`}
            onClick={p.history.toggle}
            title="Version history (Alt+H)"
            aria-pressed={p.history.on}
          >
            <ClockIcon />
          </button>
        )}
        {p.onDelete && (
          <button
            className="icon-btn delete-btn"
            onClick={p.onDelete}
            title={view.kind === "day" ? "Delete this journal" : view.kind === "file" ? "Delete this file" : "Delete this page"}
          >
            <TrashIcon />
          </button>
        )}
      </div>
    </header>
  );
}
