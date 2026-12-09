// 畫面共用的狀態：目前的白板、選取、右側面板、和畫布的控制介面。
import { createContext, useContext, useSyncExternalStore } from "react";
import type { Store, Snapshot } from "../store/doc";
import type { Rect } from "../store/model";

export type Tool = "select" | "card" | "text" | "section" | "board";

export interface CanvasApi {
  /** 畫面移到這個物件並閃一下 */
  focusItem(itemId: string): void;
  /** 物件的實際範圍（自動高度的卡片用量到的高度） */
  rectOf(itemId: string): Rect | null;
}

export interface AppState {
  store: Store;
  boardId: string;
  openBoard(id: string, opts?: { push?: boolean; focusCard?: string }): void;
  back: (() => void) | null;
  selection: Set<string>;
  setSelection(s: Set<string>): void;
  openCard: string | null;
  setOpenCard(id: string | null): void;
  tool: Tool;
  setTool(t: Tool): void;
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
