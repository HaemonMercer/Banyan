import type { WidgetOrigin } from "../bujo/allTasks";
import type { CardRef } from "../desk/board";
import type { DeskTab } from "../desk/DeskView";
import type { DrawerTab } from "../drawer/DrawerView";
import type { GraphTarget } from "../drawer/graph";
import type { GitTab } from "../git/model";
import { dayTitle, isDateKey, weekday } from "../journal/journal";
import { APP, appKey, defaultView, foreignApp, takeHandoff, type AppId } from "./apps";
import type { NavTarget } from "./nav";
import type { SearchTarget } from "./search";

/**
 * App 的畫面（重構盤點 1.2、1.4，`Design/RefactorAudit.md`）。純函式，不碰 React。
 *
 * 「打開某個東西」一律先換成 `View` 再交給 App 的 `navigate`：側邊欄（`viewOfTarget`）、白板卡片（`viewOfCardRef`）、
 * 關聯圖（`viewOfGraph`）、Tasks 視窗（`viewOfWidget`）、搜尋（`viewOfSearch`）。白板上要選取、移到中間的卡片是
 * `card`，跟著畫面走（上一頁／下一頁也帶著），不另外存狀態；存到 localStorage 時拿掉（`savedView`）。
 */

/** Desk 檔案與 Drawer 的分頁，存起來的值不對時用第一個 */
const DESK_TABS: DeskTab[] = ["board", "dock", "tasks"];
const DRAWER_TABS: DrawerTab[] = ["library", "files", "graph"];
const GIT_TABS: GitTab[] = ["changes", "history", "tasks", "notes"];

export type View =
  /** tab：日記（沒有）、那天的白板；card：白板上要選取的卡片 */
  | { kind: "day"; date: string; tab?: "board"; card?: string }
  /**
   * Card Library：tab 沒有＝所有日子白板上的卡片，`catalogs`＝所有 Catalog（`journal/catalogs.ts`）；
   * catalog：打開那個 Catalog 的白板（id，`journal/CatalogBoard.tsx`），card：白板上要選取的卡片
   */
  | { kind: "cards"; tab?: "catalogs"; catalog?: string; card?: string }
  | { kind: "bujo" }
  | { kind: "page"; name: string }
  | { kind: "desk" }
  /** tab：文獻庫、檔案庫或關聯圖；item：打開那個條目的白板（`drawer/ItemBoard.tsx`，id），card：白板上要選取的卡片 */
  | { kind: "drawer"; tab: DrawerTab; item?: string; card?: string }
  | { kind: "settings" }
  /** Banyan Git：repo 是儲存庫的資料夾（沒有＝上次的），tab 是變更或歷史 */
  | { kind: "git"; tab: GitTab; repo?: string }
  /** doc：Dock 開著的文件（沒有就用上次在這個檔案開的，再沒有就是第一份）；card：白板上要選取的卡片 */
  | { kind: "file"; name: string; tab: DeskTab; doc?: string; card?: string };

export const VIEW_KEY = "banyan.view";

const str = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/** 存起來的畫面（`VIEW_KEY`、Desk 上次的地方）讀回來；格式不對回傳 null。舊版的畫面換成新的。 */
export function parseView(v: unknown): View | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  switch (o.kind) {
    case "bujo":
    case "desk":
    case "settings":
      return { kind: o.kind };
    case "cards":
      if (str(o.catalog)) return { kind: "cards", tab: "catalogs", catalog: o.catalog };
      return o.tab === "catalogs" ? { kind: "cards", tab: "catalogs" } : { kind: "cards" };
    // 舊的資料庫畫面已經併進 Desk
    case "databases":
    case "database":
      return { kind: "desk" };
    case "drawer": {
      const tab = DRAWER_TABS.includes(o.tab as DrawerTab) ? (o.tab as DrawerTab) : "library";
      return str(o.item) ? { kind: "drawer", tab, item: o.item } : { kind: "drawer", tab };
    }
    case "git": {
      const tab = GIT_TABS.includes(o.tab as GitTab) ? (o.tab as GitTab) : "changes";
      return str(o.repo) ? { kind: "git", tab, repo: o.repo } : { kind: "git", tab };
    }
    case "day":
      if (typeof o.date !== "string" || !isDateKey(o.date)) return null;
      // 舊的日記 All cards 分頁變成獨立的 Card Library
      if (o.tab === "cards") return { kind: "cards" };
      return o.tab === "board" ? { kind: "day", date: o.date, tab: "board" } : { kind: "day", date: o.date };
    case "page":
      return str(o.name) ? { kind: "page", name: o.name } : null;
    case "file": {
      if (!str(o.name)) return null;
      const tab = DESK_TABS.includes(o.tab as DeskTab) ? (o.tab as DeskTab) : "board";
      return tab === "dock" && str(o.doc) ? { kind: "file", name: o.name, tab, doc: o.doc } : { kind: "file", name: o.name, tab };
    }
  }
  return null;
}

/** 存起來的樣子：要選取的卡片只在當下有意義，不存 */
export function savedView(v: View): View {
  if ((v.kind === "day" || v.kind === "file" || v.kind === "drawer" || v.kind === "cards") && v.card) {
    const { card: _, ...rest } = v;
    return rest;
  }
  return v;
}

/**
 * 打開 App 時的畫面：別的 App 交接過來的（`takeHandoff`）、這個 App 上次的、預設的。
 * 存起來的畫面不屬於這個 App（例如舊版整合版存的）就用預設的。
 */
export function loadView(today: string, app: AppId = APP): View {
  const mine = (v: View | null) => (v && !foreignApp(v, app) ? v : null);
  const handed = mine(parseView(takeHandoff()));
  if (handed) return handed;
  try {
    const v = mine(parseView(JSON.parse(localStorage.getItem(appKey(VIEW_KEY, app)) ?? "null")));
    if (v) return v;
  } catch {
    /* 沒存過或格式不對就用這個 App 的預設畫面 */
  }
  return defaultView(app, today);
}

export const sameView = (a: View, b: View) => JSON.stringify(a) === JSON.stringify(b);

/* ─── 各種「打開」換成畫面 ─── */

/** 側邊欄的收藏、最近 */
export function viewOfTarget(t: NavTarget): View {
  switch (t.kind) {
    case "day":
      return { kind: "day", date: t.date };
    case "page":
      return { kind: "page", name: t.name };
    case "file":
      return { kind: "file", name: t.name, tab: "board" };
    case "doc":
      return { kind: "file", name: t.file, tab: "dock", doc: t.id };
  }
}

/** 白板卡片的「打開」；Drawer 的標註（`annot`）不是畫面，回傳 null（App 交給連結處理） */
export function viewOfCardRef(r: CardRef): View | null {
  switch (r.kind) {
    case "page":
      return { kind: "page", name: r.name };
    case "day":
      return { kind: "day", date: r.date };
    case "dayboard":
      return { kind: "day", date: r.date, tab: "board" };
    case "daycard":
      return { kind: "day", date: r.date, tab: "board", card: r.card };
    // 文獻區段：打開那天的白板、選取那個區段
    case "daysection":
      return { kind: "day", date: r.date, tab: "board", card: r.section };
    default:
      return null;
  }
}

/** Drawer 條目的白板（文獻庫連按兩下、每天白板上文獻區段的標籤） */
export const viewOfItemBoard = (id: string, card?: string): View => (card ? { kind: "drawer", tab: "library", item: id, card } : { kind: "drawer", tab: "library", item: id });

/** 某天白板上的某張卡片（Card Library、Tasks 視窗、關聯圖） */
/** Catalog 的白板（Card Library 的 Catalogs、白板上 Catalog 區段的標籤） */
export const viewOfCatalog = (id: string, card?: string): View => (card ? { kind: "cards", tab: "catalogs", catalog: id, card } : { kind: "cards", tab: "catalogs", catalog: id });

export const viewOfDayCard = (date: string, card: string): View => ({ kind: "day", date, tab: "board", card });

/** Desk 檔案白板上的某張卡片 */
export const viewOfFileCard = (name: string, card: string): View => ({ kind: "file", name, tab: "board", card });

/** Drawer 關聯圖上點的文件或卡片；條目在 Drawer 自己處理，回傳 null */
export function viewOfGraph(t: GraphTarget): View | null {
  switch (t.kind) {
    case "page":
      return { kind: "page", name: t.name };
    case "day":
      return { kind: "day", date: t.date };
    case "doc":
      return { kind: "file", name: t.file, tab: "dock", doc: t.doc };
    case "card":
      return t.board.kind === "day" ? viewOfDayCard(t.board.date, t.card) : viewOfFileCard(t.board.name, t.card);
    default:
      return null;
  }
}

/** 頂端列 Tasks 視窗的 Task 小組件 */
export const viewOfWidget = (o: WidgetOrigin): View =>
  o.kind === "dayboard" ? viewOfDayCard(o.date, o.card) : viewOfFileCard(o.file, o.card);

/** 搜尋結果 */
export function viewOfSearch(t: SearchTarget): View {
  switch (t.kind) {
    case "page":
      return { kind: "page", name: t.name };
    case "day":
      return { kind: "day", date: t.date };
    case "dayboard":
      return { kind: "day", date: t.date, tab: "board" };
    case "file":
      return { kind: "file", name: t.name, tab: "board" };
    case "doc":
      return { kind: "file", name: t.file, tab: "dock", doc: t.doc };
  }
}

/** 換到某一天：正在看白板就停在白板（行事曆、月曆、Alt＋←／→、搜尋到的日記） */
export const viewOfDay = (date: string, from: View): View =>
  from.kind === "day" && from.tab === "board" ? { kind: "day", date, tab: "board" } : { kind: "day", date };

/* ─── 畫面的資料 ─── */

/** 側邊欄「主要畫面」：Desk 的檔案算在「Desk」；日記與頁面不屬於任何主要畫面 */
export function mainOf(view: View): "bujo" | "desk" | "drawer" | "cards" | "git" | null {
  if (view.kind === "file") return "desk";
  return view.kind === "bujo" || view.kind === "desk" || view.kind === "drawer" || view.kind === "cards" || view.kind === "git" ? view.kind : null;
}

/** 可以收藏、記進最近的目標（Dock 開著的文件由 App 另外算） */
export function targetOf(view: View): NavTarget | null {
  if (view.kind === "day") return { kind: "day", date: view.date };
  if (view.kind === "page" || view.kind === "file") return { kind: view.kind, name: view.name };
  return null;
}

/** 頂端列的標題 */
export function viewTitle(view: View, now: string): string {
  switch (view.kind) {
    case "day":
      return `${weekday(view.date)}, ${dayTitle(view.date, now)}`;
    case "page":
    case "file":
      return view.name;
    case "desk":
      return "Desk";
    case "drawer":
      return "Drawer";
    case "cards":
      return "Card Library";
    case "settings":
      return "Settings";
    case "git":
      // 儲存庫的資料夾名稱；首頁是 Git
      return view.repo ? (view.repo.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "Git") : "Git";
    case "bujo":
      return "Calendar";
  }
}

/** `<main class="page …">` 的版面 class */
export function pageClass(view: View): string {
  if (view.kind === "bujo") return "page-cal";
  if (view.kind === "file" || (view.kind === "day" && view.tab === "board") || (view.kind === "drawer" && view.item) || (view.kind === "cards" && view.catalog)) return "page-board";
  if (view.kind === "cards") return "page-cards";
  if (view.kind === "drawer" || view.kind === "desk") return "page-drawer";
  if (view.kind === "git") return "page-git";
  return "";
}

/** 這個畫面在 Vault 上是哪一份文件（多人同時編輯時「誰也在這裡」用；和同步紀錄的「種類/id」一樣） */
export function vaultDocOf(view: View): string {
  switch (view.kind) {
    case "day":
      return view.tab === "board" ? `dayboards/${view.date}` : `journals/${view.date}`;
    case "page":
      return `pages/${view.name}`;
    case "file":
      return `desk/${view.name}`;
    case "drawer":
      return view.item ? `itemboards/${view.item}` : "drawer";
    case "cards":
      return view.catalog ? `catalogboards/${view.catalog}` : "";
    default:
      return "";
  }
}

/** `journals/2026-11-30` → 給人看的說明（「誰也在這裡」的提示） */
export function describeVaultDoc(doc: string, now: string): string {
  const i = doc.indexOf("/");
  const [kind, id] = i < 0 ? [doc, ""] : [doc.slice(0, i), doc.slice(i + 1)];
  if (kind === "journals" && isDateKey(id)) return `${dayTitle(id, now)} journal`;
  if (kind === "dayboards" && isDateKey(id)) return `${dayTitle(id, now)} board`;
  if (kind === "pages") return id;
  if (kind === "desk") return `${id} (Desk)`;
  if (kind === "drawer") return "Drawer";
  if (kind === "itemboards") return "Drawer item whiteboard";
  if (kind === "catalogboards") return "Catalog whiteboard";
  return doc;
}
