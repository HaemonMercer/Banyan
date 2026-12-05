import type { ReactNode } from "react";
import { BanyanMark, BranchIcon, DeskIcon, DrawerIcon, KeyboardIcon, SearchIcon, SettingsIcon, TodayIcon } from "../editor/icons";
import { APP, APP_NAMES, INTEGRATED, availableApps, type AppId } from "./apps";

const ICONS: Record<AppId, ReactNode> = { journal: <TodayIcon />, desk: <DeskIcon />, drawer: <DrawerIcon />, git: <BranchIcon /> };
const KEYS: Record<AppId, string> = { journal: "Alt+Shift+1", desk: "Alt+Shift+2", drawer: "Alt+Shift+3", git: "Alt+Shift+5" };

/**
 * 桌面版的底部頁面列（參考 DaVinci Resolve 的 page bar；560px 以下換成手機的 `TabBar`）：
 * 左邊品牌、中間的 App（Journal、Desk、Drawer，桌面版還有 Git；現在這個亮起來；點別的經 App 的 `navigate` 交接，
 * 整合版（桌面版）是同一個視窗裡換區塊，亮起來的是目前畫面所屬的 `current`）、
 * 右邊搜尋、快捷鍵、設定。
 */
export function PageBar(props: {
  settings: boolean;
  /** 目前畫面屬於哪一區（整合版用；設定畫面是 null） */
  current: AppId | null;
  onApp: (app: AppId) => void;
  onSearch: () => void;
  onHelp: () => void;
  onSettings: () => void;
}) {
  return (
    <footer className="pagebar">
      <div className="pb-side">
        <BanyanMark className="pb-logo" />
        <span className="pb-brand">Banyan</span>
      </div>
      <nav className="pb-pages" aria-label="Apps">
        {availableApps().map((a) => {
          const on = INTEGRATED ? a === props.current : a === APP;
          const name = APP_NAMES[a].replace("Banyan ", "");
          return (
            <button
              key={a}
              className={`pb-page${on ? " on" : ""}`}
              onClick={() => props.onApp(a)}
              aria-current={on ? "page" : undefined}
              title={on || INTEGRATED ? `${name} (${KEYS[a]})` : `Open ${APP_NAMES[a]}`}
            >
              {ICONS[a]}
              <span>{name}</span>
            </button>
          );
        })}
      </nav>
      <div className="pb-side pb-end">
        <button className="icon-btn" onClick={props.onSearch} title="Search (Alt+F)" aria-label="Search">
          <SearchIcon />
        </button>
        <button className="icon-btn" onClick={props.onHelp} title="Keyboard shortcuts (Ctrl+/)" aria-label="Keyboard shortcuts">
          <KeyboardIcon />
        </button>
        <button className={`icon-btn${props.settings ? " on" : ""}`} onClick={props.onSettings} title="Settings (Alt+,)" aria-label="Settings">
          <SettingsIcon />
        </button>
      </div>
    </footer>
  );
}
