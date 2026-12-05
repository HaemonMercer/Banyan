import type { ReactNode } from "react";
import { MoreIcon, SearchIcon, TodayIcon } from "../editor/icons";
import { hasApp } from "./apps";
import { MAIN, MAIN_APP, type MainView } from "./Sidebar";

/**
 * 手機的底部分頁列（`Design/Mobile.md` 5.3 第 2 項；只在 560px 以下顯示，見 shell.css 的 `.tabbar`）：
 * 這個 App 的主要畫面（和側邊欄同一份清單 `MAIN`）＋搜尋＋「More」。More 打開側邊欄抽屜（收藏、最近、別的 App、設定），
 * 所以手機的頂端列不放側邊欄按鈕。打字時（鍵盤開著）藏起來。
 */
export function TabBar(props: {
  /** 現在是哪個主要畫面（不是主要畫面是 null） */
  main: MainView | null;
  isToday: boolean;
  more: boolean;
  onToday: () => void;
  onMain: (v: MainView) => void;
  onSearch: () => void;
  onMore: () => void;
}) {
  const tab = (key: string, label: string, icon: ReactNode, on: boolean, act: () => void) => (
    <button key={key} className={`tb-tab${on ? " on" : ""}`} onClick={act} aria-current={on ? "page" : undefined}>
      {icon}
      <span>{label}</span>
    </button>
  );
  return (
    <nav className="tabbar" aria-label="Main">
      {hasApp("journal") && tab("today", "Today", <TodayIcon />, props.isToday, props.onToday)}
      {MAIN.filter((m) => hasApp(MAIN_APP[m.kind])).map((m) =>
        tab(m.kind, m.label === "Card Library" ? "Cards" : m.label, m.icon, props.main === m.kind, () => props.onMain(m.kind)),
      )}
      {tab("search", "Search", <SearchIcon />, false, props.onSearch)}
      {tab("more", "More", <MoreIcon />, props.more, props.onMore)}
    </nav>
  );
}
