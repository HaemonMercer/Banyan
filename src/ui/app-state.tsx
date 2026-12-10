// 畫面共用的狀態：目前的頁面、選取、右欄、最近打開、對話框與提示，和畫布的控制介面。
import { createContext, useContext, useSyncExternalStore } from "react";
import type { Store, Snapshot } from "../store/doc";
import type { DatabaseItem, DbRef, Rect } from "../store/model";
import { filledCount, linksTo } from "../store/dbActions";
import type { Layout } from "./layout";

export type Tool = "select" | "card" | "text" | "section" | "node" | "database" | "board";

/** 主區域的頁面：白板頁、卡片庫頁、資料庫頁、或某個白板 */
export type Page = { kind: "boards" } | { kind: "cards" } | { kind: "databases" } | { kind: "board"; id: string };

export type PageKind = Exclude<Page["kind"], "board">;

export interface RecentItem {
  kind: "board" | "card";
  id: string;
}

export interface ConfirmOpts {
  title: string;
  body?: string;
  /** 列在說明下面的小字 */
  detail?: string;
  note?: string;
  confirmLabel: string;
  danger?: boolean;
}

export interface CanvasApi {
  /** 畫面移到這個物件並閃一下 */
  focusItem(itemId: string): void;
  /** 物件的實際範圍（自動高度的卡片用量到的高度） */
  rectOf(itemId: string): Rect | null;
  /** 把卡片放到畫面正中央 */
  placeCards(cardIds: string[]): void;
}

export interface AppState {
  store: Store;
  page: Page;
  /** 目前打開的白板；不在白板上時是空字串 */
  boardId: string;
  openBoard(id: string, opts?: { focusCard?: string; focusItem?: string }): void;
  /** 打開資料庫所在的白板，移到它並選取 */
  openDatabase(ref: DbRef): void;
  openPage(kind: PageKind): void;
  selection: Set<string>;
  setSelection(s: Set<string>): void;
  openCard: string | null;
  setOpenCard(id: string | null): void;
  /** 專注編輯畫面打開的卡片（設計圖 16） */
  focusCard: string | null;
  openFocus(cardId: string): void;
  /** 返回：點連結過來的先回到上一張卡片，最後才離開專注畫面 */
  closeFocus(): void;
  /** 打開 @ 連結的卡片：專注編輯中就換成那張，否則開在卡片面板 */
  openLink(cardId: string): void;
  tool: Tool;
  setTool(t: Tool): void;
  /** 視窗寬度決定的版面 */
  layout: Layout;
  /** 白板上的卡片庫右欄是否展開（窄的時候是浮出來） */
  libOpen: boolean;
  setLibOpen(v: boolean): void;
  recent: RecentItem[];
  forgetRecent(item: RecentItem): void;
  confirm(opts: ConfirmOpts): Promise<boolean>;
  /** 提示；可以帶一個按鈕 */
  toast(msg: string, action?: { label: string; run(): void }): void;
  canvas: { current: CanvasApi | null };
}

export const AppCtx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(AppCtx);
  if (!v) throw new Error("AppCtx missing");
  return v;
}

export function useSnapshot(store: Store): Snapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

/** 存在這台裝置的設定（不同步） */
export function loadLocal<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

export function saveLocal(key: string, v: unknown) {
  localStorage.setItem(key, JSON.stringify(v));
}

/** 時間的顯示：今天 14:20、昨天、12月7日 */
export function formatTime(t: number): string {
  if (!t) return "";
  const d = new Date(t);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = 86400000;
  if (t >= today.getTime()) return `今天 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (t >= today.getTime() - day) return "昨天";
  if (d.getFullYear() !== today.getFullYear()) return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 刪除白板前的確認：列出會一起刪除的下層白板 */
export async function confirmDeleteBoard(app: Pick<AppState, "store" | "confirm">, id: string, descendants: string[]) {
  const { store } = app;
  const name = (b: string) => (store.boards.get(b)?.get("title") as string) || "未命名白板";
  const dbs = [id, ...descendants].flatMap((b) => Object.values(store.getSnapshot().items[b] ?? {}).filter((i): i is DatabaseItem => i.type === "database"));
  const gone = new Set([id, ...descendants]);
  const links = dbs.flatMap((d) => linksTo(store, d.id)).filter((l) => !gone.has(l.boardId)).length;
  const ok = await app.confirm({
    title: `刪除白板「${name(id)}」？`,
    body: descendants.length ? `會一起刪除 ${descendants.length} 個下層白板：` : undefined,
    detail: descendants.length ? descendants.map(name).join("、") : undefined,
    note: `上面的卡片會留在卡片庫。${links ? `${links} 個資料庫的連結會一起移除。` : ""}${filledCount(store, dbs) ? "在資料庫裡填的屬性會一起刪除。" : ""}刪除後可以用 ⌘Z 復原。`,
    confirmLabel: descendants.length ? "刪除全部" : "刪除",
    danger: true,
  });
  return ok;
}
