import { DEMO, isDesktop } from "./platform";
import type { View } from "./views";

/**
 * Banyan 分成四個獨立 App（`Design/Mobile.md`）：Journal、Desk、Drawer，同一份程式碼；
 * 第四個 Git（Git 用戶端，使用者 2026-12-02 決定）只有桌面版（`gitAvailable`）。
 *
 * - 桌面版（Windows、macOS）是整合版（使用者 2026-12-05 決定）：一個 Banyan 有四個 App 的全部功能（`INTEGRATED`），
 *   不交接、別區的畫面直接在這裡打開。
 * - Android 建置時用 `VITE_APP` 決定是哪一個（固定）。
 * - 網頁版（Docker、Vault、Demo）是同一個網站的三個入口：網址的 `?app=desk`，沒寫就是 Journal；`?app=all` 是整合版（開發中預覽用）。
 *
 * 每個 App 都讀全部資料、照常顯示別區的內容；打開別區的畫面一律經 App 的 `navigate` → `openInApp` 交給那個 App。
 */

export type AppId = "journal" | "desk" | "drawer" | "git";

export const APPS: AppId[] = ["journal", "desk", "drawer", "git"];

export const APP_NAMES: Record<AppId, string> = {
  journal: "Banyan Journal",
  desk: "Banyan Desk",
  drawer: "Banyan Drawer",
  git: "Banyan Git",
};

/**
 * Git 要執行本機的 git.exe，只有桌面版；網頁 Demo 用示範儲存庫（`git/demoGit.ts`），
 * 開發中的瀏覽器預覽（`npm run dev`）也用它。網頁版（Docker、Vault）與 Android 沒有。
 */
export const gitAvailable = (): boolean => isDesktop() || DEMO || (import.meta.env.DEV && !import.meta.env.VITE_WEB);

/** 這個平台上有的 App（頁面列、側邊欄的 Apps 用） */
export const availableApps = (): AppId[] => APPS.filter((a) => a !== "git" || gitAvailable());

const isApp = (v: unknown): v is AppId => typeof v === "string" && (APPS as string[]).includes(v);

/**
 * 整合版：`VITE_APP=all`，沒指定 `VITE_APP` 的桌面版，或網址 `?app=all`。
 * 整合版的 `APP` 是 Journal（Journal 原本就用 `com.banyan`，localStorage 鍵沿用它的，上次的畫面、收藏照舊）。
 */
export function resolveIntegrated(env: string | undefined, search: string, desktop: boolean): boolean {
  if (env === "all") return true;
  if (isApp(env)) return false;
  return desktop || new URLSearchParams(search).get("app") === "all";
}

export const INTEGRATED = resolveIntegrated(import.meta.env.VITE_APP, typeof location === "undefined" ? "" : location.search, isDesktop());

/** 視窗標題、使用者資料裡的 App 名稱 */
export const appTitle = (): string => (INTEGRATED ? "Banyan" : APP_NAMES[APP]);

/** 這個 App 裡就有的區塊（側邊欄、分頁列列哪些主要畫面）：整合版是全部 */
export const hasApp = (a: AppId): boolean => (INTEGRATED ? availableApps().includes(a) : a === APP);

/** 建置時固定的 App（`VITE_APP`）；沒有就看網址的 `?app=`，再沒有是 Journal。 */
export function resolveApp(env: string | undefined, search: string): AppId {
  if (isApp(env)) return env;
  const q = new URLSearchParams(search).get("app");
  return isApp(q) ? q : "journal";
}

/** 建置時就決定了是哪個 App（不能用網址換） */
export const FIXED_APP = isApp(import.meta.env.VITE_APP) && !INTEGRATED;

export const APP: AppId = resolveApp(import.meta.env.VITE_APP, typeof location === "undefined" ? "" : location.search);

/** 畫面屬於哪個 App；設定每個 App 都有（null） */
export function appOfView(v: View): AppId | null {
  switch (v.kind) {
    case "day":
    case "page":
    case "bujo":
    case "cards":
      return "journal";
    case "desk":
    case "file":
      return "desk";
    case "drawer":
      return "drawer";
    case "git":
      return "git";
    case "settings":
      return null;
  }
}

/** 這個畫面要交給別的 App 打開（回傳那個 App）；這裡就能打開是 null */
export function foreignApp(v: View, app: AppId = APP, integrated = INTEGRATED): AppId | null {
  if (integrated) return null;
  const a = appOfView(v);
  return a && a !== app ? a : null;
}

/** 每個 App 打開時的預設畫面 */
export function defaultView(app: AppId, today: string): View {
  if (app === "desk") return { kind: "desk" };
  if (app === "drawer") return { kind: "drawer", tab: "library" };
  if (app === "git") return { kind: "git", tab: "changes" };
  return { kind: "day", date: today };
}

/** 各 App 自己的 localStorage 鍵（網頁版三個 App 同一個網站、共用 localStorage） */
export const appKey = (base: string, app: AppId = APP) => (app === "journal" ? base : `${base}@${app}`);

/* ─── 交接：從一個 App 打開另一個 App 的畫面 ─── */

const HANDOFF = "open=";

/** 網頁版換到別的 App 的網址：保留其他參數，畫面放在 hash */
export function appUrl(app: AppId, view: View, href: string): string {
  const url = new URL(href);
  url.searchParams.set("app", app);
  url.hash = HANDOFF + encodeURIComponent(JSON.stringify(view));
  return url.toString();
}

/** 從網址的 hash 讀交接過來的畫面（還沒檢查格式，交給 `parseView`） */
export function handoffOf(hash: string): unknown {
  const h = hash.replace(/^#/, "");
  if (!h.startsWith(HANDOFF)) return null;
  try {
    return JSON.parse(decodeURIComponent(h.slice(HANDOFF.length)));
  } catch {
    return null;
  }
}

/** 啟動時拿交接過來的畫面，並從網址拿掉（重新整理不會再跳一次） */
export function takeHandoff(): unknown {
  if (typeof location === "undefined") return null;
  const v = handoffOf(location.hash);
  if (v !== null) history.replaceState(history.state, "", location.pathname + location.search);
  return v;
}

/**
 * 交給別的 App 打開（桌面版、Android 由 `setAppLauncher` 登記深層連結的做法）。
 * 回傳 false 表示打不開（例如沒裝那個 App），呼叫的一方要提示使用者。
 */
type Launcher = (app: AppId, view: View) => Promise<boolean>;
let launcher: Launcher | null = null;
export const setAppLauncher = (fn: Launcher | null) => (launcher = fn);

export async function openInApp(app: AppId, view: View): Promise<boolean> {
  if (launcher) return launcher(app, view);
  // 建置時固定的 App（桌面版、Android）沒有登記深層連結時打不開；沒固定的（網頁版、開發中）換網址
  if (FIXED_APP) return false;
  location.assign(appUrl(app, view, location.href));
  return true;
}
