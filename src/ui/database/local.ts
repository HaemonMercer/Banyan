// 資料庫只存在這台裝置的狀態：現在看哪個檢視、哪些分組收合起來。不同步、不能復原。
import { useSyncExternalStore } from "react";
import { loadLocal, saveLocal } from "../app-state";

interface DbLocal {
  view?: string;
  /** 檢視 id → 收合的分組 */
  folded?: Record<string, string[]>;
  /** 檢視 id → 日曆、時間軸翻到哪一天；沒有就是今天 */
  at?: Record<string, string>;
}

const KEY = "banyan.databases";
let all: Record<string, DbLocal> | null = null;
const listeners = new Set<() => void>();
const EMPTY: DbLocal = {};

const load = () => (all ??= loadLocal<Record<string, DbLocal>>(KEY, {}));

export const getLocal = (dbId: string): DbLocal => load()[dbId] ?? EMPTY;

function set(dbId: string, v: DbLocal) {
  all = { ...load(), [dbId]: v };
  saveLocal(KEY, all);
  listeners.forEach((l) => l());
}

export const pickView = (dbId: string, view: string) => set(dbId, { ...getLocal(dbId), view });

export function setFolded(dbId: string, view: string, lane: string, v: boolean) {
  const cur = getLocal(dbId);
  const list = (cur.folded?.[view] ?? []).filter((k) => k !== lane);
  set(dbId, { ...cur, folded: { ...cur.folded, [view]: v ? [...list, lane] : list } });
}

export function setAnchor(dbId: string, view: string, day: string | null) {
  const cur = getLocal(dbId);
  const { [view]: _, ...at } = cur.at ?? {};
  set(dbId, { ...cur, at: day ? { ...at, [view]: day } : at });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useLocal = (dbId: string) => useSyncExternalStore(subscribe, () => getLocal(dbId));

/** 現在看的檢視；刪掉了就是第一個 */
export const currentView = <T extends { id: string }>(dbId: string, views: T[]): T => views.find((v) => v.id === getLocal(dbId).view) ?? views[0];
