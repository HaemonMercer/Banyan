// 正在編輯的 Word 或 PowerPoint：Floating Bar 從這裡讀目前的格式、送出修改。一次只有一份在編輯。
import type { TableTools } from "./TableMenus";
import type { DbThing } from "./dbTable";
import type { JSONContent } from "@tiptap/core";
import { useSyncExternalStore } from "react";
import type { CiteStyle } from "../refs/cite/engine";
import type { PageSetup } from "../store/paper";
import type { ColsChange, ColsNow } from "./word/cols";
import type { PaperNow } from "./word/paper";
import type { StyleChange, StyleNow, Swatch } from "./slides/paint";
import type { BgTools, ThemeNow } from "./slides/StyleMenus";
import type { LayoutTools } from "./slides/LayoutMenu";
import type { AnimTools, TurnTools } from "./slides/PlayMenus";

export interface TextState {
  b: boolean;
  i: boolean;
  u: boolean;
  size: number;
  font: string;
  color: string;
  align: string;
  list: "bullet" | "number" | null;
}
export type TextChange = Partial<TextState>;

export interface WordActive {
  kind: "word";
  itemId: string;
  /** 正在打字；不是的話 Floating Bar 放紙張設定 */
  typing: boolean;
  paper: PaperNow;
  setPaper(c: Partial<PageSetup>): void;
  /** 多欄：現在的設定、改成什麼 */
  cols: ColsNow;
  setCols(c: ColsChange): void;
  /** 引用格式：空的是還沒用過（當成 APA），x: 開頭是檔案自己的格式 */
  cite: string;
  setCite(id: CiteStyle): void;
  text: TextState;
  style: string;
  styles: { id: string; name: string }[];
  line: number;
  set(c: TextChange & { style?: string; line?: number }): void;
  insert(what: "table" | "image" | "break"): void;
  /** 游標在表格裡 */
  table: TableTools | null;
}
export interface SlidesActive {
  kind: "slides";
  itemId: string;
  /** 正在打字 */
  text: TextState | null;
  set(c: TextChange): void;
  /** 主題色，選單的第一排 */
  palette: Swatch[];
  /** 選了東西：現在的樣子 */
  style: StyleNow | null;
  /** more：接著上一步，⌘Z 一起復原 */
  paint(c: StyleChange, more?: boolean): void;
  /** 只選了投影片：背景、主題 */
  bg: BgTools | null;
  theme: ThemeNow | null;
  turn: TurnTools | null;
  /** 只選了一個物件：播放時怎麼出現 */
  anim: AnimTools | null;
  /** 用完滑桿，快捷鍵還給投影片 */
  focus(): void;
  /** 只選了投影片 */
  layouts: LayoutTools | null;
  /** 編輯主題和版面：正在改「主題」那一格 */
  top?: boolean;
  /** 編輯版面：選了一個框 */
  frame?: FrameTools | null;
  /** 編輯主題和版面，什麼都沒選：頁碼的開關 */
  num?: { on: boolean; set(on: boolean): void } | null;
  /** 編輯版面，什麼都沒選：要不要顯示母片上的裝飾 */
  shared?: { on: boolean; set(on: boolean): void } | null;
}
export interface FrameTools {
  kind: "title" | "body" | "pic" | "num";
  /** 內文框：正在設第幾層 */
  level: number;
  setLevel(n: number): void;
  anchor: "t" | "ctr" | "b";
  setAnchor(a: "t" | "ctr" | "b"): void;
  /** 改提示的文字；「主題」和頁碼沒有 */
  prompt?(): void;
  /** 「主題」上的框不能刪 */
  remove?(): void;
}
export type Active = WordActive | SlidesActive;

let now: Active | null = null;
const subs = new Set<() => void>();
export function setActive(a: Active | null, owner?: string) {
  // 別的組件已經接手就不要清掉它的
  if (!a && owner && now?.itemId !== owner) return;
  now = a;
  subs.forEach((s) => s());
}
export const useActive = () =>
  useSyncExternalStore(
    (l) => (subs.add(l), () => void subs.delete(l)),
    () => now,
  );

// ---------- 白板上的每一份：畫布從這裡叫它 ----------

/** 拖到上面的東西會放在哪裡；視窗座標 */
export interface Spot {
  /** 插入線：橫的在段落之間，直的在投影片之間 */
  line?: { x: number; y: number; w: number; h: number };
  /** 圖片會放進去的那一張投影片 */
  box?: { x: number; y: number; w: number; h: number };
  at: unknown;
}
export interface Things {
  /** blocks：內容，標題接在第 level 級標題的底下 */
  cards?: { name: string; blocks(level: number): JSONContent[] }[];
  /** 媒體庫的圖片 */
  images?: string[];
  /** 資料庫：表格或圖表的圖片（Design/office-spec.md「資料庫放進 Word 和 PowerPoint」） */
  db?: DbThing;
}
export interface Handle {
  spot(x: number, y: number, what: "card" | "image" | "database"): Spot | null;
  put(at: unknown, things: Things): Promise<void>;
  play(): void;
  /** PowerPoint 的主題（只選了整份的時候） */
  theme(): ThemeNow;
  history(): void;
  /** 正在編輯的是哪一頁、哪一張 */
  where(): { ch: number; page: number };
  /** 全螢幕的簡報：進入、離開編輯主題和版面 */
  plan(on: boolean): void;
  /** 不在打字時的復原、重做（全螢幕） */
  undo(redo: boolean): void;
}
const handles = new Map<string, Partial<Handle>>();
export const officeHandle = (itemId: string) => handles.get(itemId);
/** 登記這一份做得到的事，回傳取消的函式 */
export function offer(itemId: string, h: Partial<Handle>) {
  const all = handles.get(itemId) ?? {};
  handles.set(itemId, Object.assign(all, h));
  return () => {
    for (const k of Object.keys(h) as (keyof Handle)[]) if (all[k] === h[k]) delete all[k];
    if (!Object.keys(all).length && handles.get(itemId) === all) handles.delete(itemId);
  };
}

// 在白板上按「編輯這個版面」：先打開全螢幕，那邊打開之後再接著做
let asked: { itemId: string; part: string; add: boolean; at: number } | null = null;
export const askPlan = (a: { itemId: string; part: string; add: boolean }) => void (asked = { ...a, at: Date.now() });
export function takePlan(itemId: string) {
  // 太久以前按的不算：那次全螢幕可能沒辦法編輯
  const a = asked?.itemId === itemId && Date.now() - asked.at < 20000 ? asked : null;
  asked = null;
  return a;
}

// ---------- 右欄的註解：哪一份打開了，畫在哪裡 ----------

let side: { id: string | null; slot: HTMLElement | null } = { id: null, slot: null };
const sideSubs = new Set<() => void>();
const setSideState = (c: Partial<typeof side>) => {
  side = { ...side, ...c };
  sideSubs.forEach((s) => s());
};
/** id 是白板上的組件；全螢幕裡的是 `${id}:full` */
export const openSide = (id: string | null) => void (side.id !== id && setSideState({ id }));
export const setSlot = (slot: HTMLElement | null) => setSideState({ slot });
export const useSide = () =>
  useSyncExternalStore(
    (l) => (sideSubs.add(l), () => void sideSubs.delete(l)),
    () => side,
  );

// ---------- 從文獻的「被引用在」跳到檔案裡的引用 ----------

let wanted: { itemId: string; refs: string[]; at: number } | null = null;
const wantSubs = new Set<() => void>();
export function askCite(itemId: string, refs: string[]) {
  wanted = { itemId, refs, at: Date.now() };
  wantSubs.forEach((s) => s());
}
/** 檔案可能還沒打開：打開之後再來問一次 */
export function takeCite(itemId: string) {
  if (wanted?.itemId !== itemId) return null;
  const a = wanted;
  wanted = null;
  return Date.now() - a.at < 20000 ? a.refs : null;
}
export const onAskCite = (l: () => void) => (wantSubs.add(l), () => void wantSubs.delete(l));
