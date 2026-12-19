// 畫面共用的狀態：目前的頁面、選取、右欄、最近打開、對話框與提示，和畫布的控制介面。
import type { IconName } from "./Icon";
import { createContext, useContext, useSyncExternalStore } from "react";
import type { Store, Snapshot } from "../store/doc";
import type { DatabaseItem, DbRef, Rect } from "../store/model";
import { filledCount, linksTo } from "../store/dbActions";
import { wordCount } from "../store/docs";
import { descendantsOf } from "../store/actions";
import type { Layout } from "./layout";
import type { Kind } from "../store/versions";
import type { TemplateWant } from "./Templates";

export type Tool = "select" | "card" | "text" | "section" | "node" | "table" | "database" | "doc" | "office" | "board";

/** 主區域的頁面：白板頁、卡片庫頁、資料庫頁、行事曆頁、或某個白板 */
export type Page = { kind: "boards" } | { kind: "cards" } | { kind: "graph" } | { kind: "refs"; scope?: string } | { kind: "media"; media?: string; folder?: string } | { kind: "databases"; db?: string } | { kind: "calendar" } | { kind: "board"; id: string };

/** 文獻庫頁看哪些：全部、未分類、重複的，或一個收藏集的 id */
export const REFS_ALL = "all";
export const REFS_UNFILED = "unfiled";
export const REFS_DUPS = "dups";

export type PageKind = Exclude<Page["kind"], "board">;

export interface RecentItem {
  /** doc 是文件，id 是文件的 id（不是物件的） */
  kind: "board" | "card" | "doc";
  id: string;
}

export interface ConfirmOpts {
  title: string;
  body?: string;
  /** 列在說明下面的小字 */
  detail?: string;
  note?: string;
  /** 說明下面的下拉選單 */
  choice?: { label: string; value: string; options: { id: string; name: string }[]; set(id: string): void };
  confirmLabel: string;
  cancelLabel?: string;
  /** 取消和確認之間的第三個按鈕：按了先 run 再關掉（confirm 回傳 false） */
  alt?: { label: string; run(): void };
  /** 一定要選一個，不能按 Esc 或點外面關掉 */
  must?: boolean;
  danger?: boolean;
  /** 有給就在左下角顯示「不再詢問」；勾了再按確認時呼叫 */
  dontAsk?: () => void;
}

export interface CanvasApi {
  /** 畫面移到這個物件並閃一下；文件可以指定移到哪一頁（選取那一頁） */
  focusItem(itemId: string, page?: { ch: number; page: number }): void;
  /** 物件的實際範圍（自動高度的卡片用量到的高度） */
  rectOf(itemId: string): Rect | null;
  /** 把卡片放到畫面正中央 */
  placeCards(cardIds: string[]): void;
  /** 這個位置移到畫面正中央 */
  goTo(p: { x: number; y: number }): void;
  /** 視窗上的這個位置在這個物件的範圍裡 */
  overItem(itemId: string, x: number, y: number): boolean;
  /** 把編輯器的區塊放到畫布上變成卡片；不在畫布上是 null */
  /** 這一塊跑到畫面外就移動鏡頭 */
  reveal(r: { left: number; right: number; top: number; bottom: number }): void;
  dropBlock(content: unknown[], x: number, y: number): string | null;
  /** 從白板移除（文件有寫過字會先問） */
  removeItems(ids: string[]): void;
  /** Word、PowerPoint 存成另一份，放在旁邊 */
  copyOffice(itemId: string): void;
}

export interface DocFocusAt {
  itemId: string;
  docId: string;
  /** 從這一頁打開；x、y 是在那張紙上的位置（100% 時的像素），游標放在那裡 */
  at?: DocPageAt;
}

export interface DocPageAt {
  ch: number;
  page: number;
  x?: number;
  y?: number;
}

export interface ToastOpts {
  icon?: IconName | "spin" | "error";
  stay?: boolean;
  /** 第二個按鈕 */
  also?: { label: string; run(): void };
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
  /** 在資料庫頁看這個資料庫；null 是回到清單 */
  showDatabase(dbId: string | null): void;
  /** 打開文獻庫頁，看全部、未分類、重複的或一個收藏集 */
  showRefs(scope?: string): void;
  /**
   * 在媒體庫頁看這份媒體（打開媒體面板）；null 是只打開媒體庫。
   * folder：看哪個資料夾（資料夾 id、"unfiled" 是未分類、null 是全部媒體）；
   * 沒給時已經在媒體庫頁就留在原本的資料夾，從別的地方來就到這份媒體所在的資料夾（spec「媒體庫的資料夾」）
   */
  showMedia(id: string | null, folder?: string | null): void;
  /** 跳到別人所在的頁面與位置 */
  jumpTo(to: { kind: "board"; id: string; at?: { x: number; y: number } } | { kind: PageKind }): void;
  selection: Set<string>;
  setSelection(s: Set<string>): void;
  openCard: string | null;
  setOpenCard(id: string | null): void;
  /** 專注編輯畫面打開的卡片（設計圖 16） */
  focusCard: string | null;
  openFocus(cardId: string): void;
  /** 返回：點連結過來的先回到上一張卡片，最後才離開專注畫面 */
  closeFocus(): void;
  /** 全螢幕打開的文件（spec「文件的全螢幕」）；at 是從哪一頁打開 */
  focusDoc: DocFocusAt | null;
  openDocFocus(itemId: string, at?: DocPageAt): void;
  closeDocFocus(): void;
  /** Word、PowerPoint 的全螢幕（Design/office-spec.md）；at 是從哪一頁、哪一張打開 */
  openOffice(itemId: string, at?: DocPageAt): void;
  /** 不從白板打開：媒體庫、文獻的附件 */
  openOfficeFile(mediaId: string): void;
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
  touchRecent(item: RecentItem): void;
  forgetRecent(item: RecentItem): void;
  confirm(opts: ConfirmOpts): Promise<boolean>;
  /** 提示；可以帶一個按鈕。icon：前面的圖示（spin 是轉圈、error 是紅色驚嘆號）；stay：不自動消失，等下一個提示取代 */
  toast(msg: string, action?: { label: string; run(): void }, opts?: ToastOpts): void;
  canvas: { current: CanvasApi | null };
  /** 歷史裡的唯讀畫布：不記鏡頭、打開時縮放到全部 */
  preview?: boolean;
  /** 打開卡片、文件、白板的歷史（spec「本地歷史」） */
  openHistory(kind: Kind, id: string): void;
  openDeleted(): void;
  /** 選模板的視窗（spec「模板」） */
  openTemplates(want: TemplateWant): void;
  saveTemplate(kind: Kind, id: string): void;
  editTemplate(id: string): void;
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

/** 永久刪除卡片前先詢問（spec「不再詢問」）；存在這台裝置 */
export const ASK_DELETE_CARD = "banyan.askDeleteCard";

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

/** 在畫布上一次刪除好幾個子白板前的確認（spec「刪除子白板」） */
export async function confirmDeleteBoards(app: Pick<AppState, "store" | "confirm">, ids: string[]) {
  const { store } = app;
  const under = (id: string) => descendantsOf(store, id).filter((d) => !ids.includes(d));
  if (ids.length === 1) return confirmDeleteBoard(app, ids[0], under(ids[0]));
  const name = (b: string) => (store.boards.get(b)?.get("title") as string) || "未命名白板";
  const below = [...new Set(ids.flatMap(under))];
  return app.confirm({
    title: `刪除 ${ids.length} 個白板？`,
    body: below.length ? `${ids.map(name).join("、")}，以及 ${below.length} 個下層白板：` : ids.map(name).join("、"),
    detail: below.length ? below.map(name).join("、") : undefined,
    note: "白板上的卡片會留在卡片庫，其他東西一起刪除。刪除後可以用 ⌘Z 復原。",
    confirmLabel: "刪除全部",
    danger: true,
  });
}

/** 刪除白板前的確認：列出會一起刪除的下層白板 */
export async function confirmDeleteBoard(app: Pick<AppState, "store" | "confirm">, id: string, descendants: string[]) {
  const { store } = app;
  const name = (b: string) => (store.boards.get(b)?.get("title") as string) || "未命名白板";
  const dbs = [id, ...descendants].flatMap((b) => Object.values(store.getSnapshot().items[b] ?? {}).filter((i): i is DatabaseItem => i.type === "database"));
  const gone = new Set([id, ...descendants]);
  const links = dbs.flatMap((d) => linksTo(store, d.id)).filter((l) => !gone.has(l.boardId)).length;
  const sources = dbs.filter((d) => !d.source).length;
  const docs = [id, ...descendants].flatMap((b) => Object.values(store.getSnapshot().items[b] ?? {}).flatMap((i) => (i.type === "doc" ? [i.docId] : [])));
  const words = docs.reduce((n, d) => n + wordCount(store, d), 0);
  const ok = await app.confirm({
    title: `刪除白板「${name(id)}」？`,
    body: descendants.length ? `會一起刪除 ${descendants.length} 個下層白板：` : undefined,
    detail: descendants.length ? descendants.map(name).join("、") : undefined,
    note: `${docs.length ? `上面的 ${docs.length} 份文件（${words.toLocaleString()} 字）會一起刪除。` : ""}${sources ? `上面的 ${sources} 個資料庫會一起刪除。` : ""}上面的卡片會留在卡片庫。${links ? `${links} 個資料庫的連結會一起移除。` : ""}${filledCount(store, dbs) ? "在資料庫裡填的屬性會一起刪除。" : ""}刪除後可以用 ⌘Z 復原。`,
    confirmLabel: descendants.length ? "刪除全部" : "刪除",
    danger: true,
  });
  return ok;
}
