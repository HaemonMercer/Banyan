// 行事曆頁記在這台裝置的設定（spec「行事曆」已決定 3）：哪些打勾、顏色、用哪個日期、順序、目前看哪種檢視與哪一天。
import { useSyncExternalStore } from "react";
import { EMPTY_SETTINGS, type CalSettings } from "../store/calendar";
import { loadLocal, saveLocal } from "./app-state";

export type CalMode = "day" | "week" | "month";
export interface CalState extends CalSettings {
  mode: CalMode;
  /** 正在看的那一天；沒有就是今天 */
  at?: string;
}

const KEY = "banyan.calendar";
// 從沒存過：清單從空的開始。存過但沒有 added（改版前）：留給行事曆頁搬（migrateAdded）
const saved = loadLocal<Partial<CalState> | null>(KEY, null);
let state: CalState = saved ? { ...EMPTY_SETTINGS, mode: "week", added: undefined, ...saved } : { ...EMPTY_SETTINGS, mode: "week" };
const subs = new Set<() => void>();

export function setCal(patch: Partial<CalState> | ((s: CalState) => Partial<CalState>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  saveLocal(KEY, state);
  subs.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

export const useCalState = () => useSyncExternalStore(subscribe, () => state);
