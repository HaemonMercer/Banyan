// 畫面用的：目前的工作區、同步，和工作區選單的動作。
import { createContext, useCallback, useContext, useSyncExternalStore } from "react";
import type { RemoteWs, Ws } from "./server";
import type { Sync } from "./session";

export interface SyncApi {
  ws: Ws;
  sync: Sync | null;
  /** 這台裝置沒有離線副本 */
  noCopy: boolean;
  switchTo(ws: Ws): void;
  newWorkspace(): void;
  /** 打開設定頁 */
  settings(): void;
  login(): void;
  /** 歸檔（先確認）或取消歸檔 */
  archive(ws: Ws, on: boolean): void;
  /** 刪除工作區（先確認） */
  remove(ws: Ws): void;
  /** 離開伺服器的工作區（先確認） */
  leave(ws: RemoteWs): void;
  /** 試用版：試用工作區換回示範內容（先確認） */
  resetDemo(): void;
}

export const SyncCtx = createContext<SyncApi | null>(null);
export const useSyncApi = () => useContext(SyncCtx)!;
/** 目前工作區的同步；本機工作區是 null */
export const useSync = (): Sync | null => useContext(SyncCtx)?.sync ?? null;

const nothing = () => () => {};
/** 從在線的人取出需要的部分；轉成字串比較，沒變就不重畫 */
export function usePeers(sync: Sync | null, pick: (s: Sync) => string): string {
  return useSyncExternalStore(sync?.subscribe ?? nothing, useCallback(() => (sync ? pick(sync) : ""), [sync, pick]));
}
