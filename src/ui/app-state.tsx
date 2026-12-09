// 畫面共用的狀態：目前的白板、選取、側欄、右側面板、和畫布的控制介面。
import { createContext, useContext, useSyncExternalStore } from "react";
import type { Store, Snapshot } from "../store/doc";
import type { Rect } from "../store/model";

export type Tool = "select" | "card" | "text" | "section" | "board";
export type SidebarTab = "boards" | "cards";

export interface CanvasApi {
  /** 畫面移到這個物件並閃一下 */
  focusItem(itemId: string): void;
  /** 物件的實際範圍（自動高度的卡片用量到的高度） */
  rectOf(itemId: string): Rect | null;
}

export interface AppState {
  store: Store;
  boardId: string;
  /** 從最上層到目前白板的上層白板（麵包屑） */
  trail: string[];
  openBoard(id: string, opts?: { push?: boolean; focusCard?: string }): void;
  /** 回到麵包屑上的第 index 層 */
  backTo(index: number): void;
  selection: Set<string>;
  setSelection(s: Set<string>): void;
  openCard: string | null;
  setOpenCard(id: string | null): void;
  tool: Tool;
  setTool(t: Tool): void;
  sidebarTab: SidebarTab;
  /** 打開側欄並切到指定分頁 */
  showSidebar(tab: SidebarTab): void;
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
