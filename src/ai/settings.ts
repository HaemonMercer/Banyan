// 設定 › AI：每個工作區有沒有開啟、AI 可不可以修改。存在這台裝置（spec「AI 管理資料（MCP）」）。
import { useSyncExternalStore } from "react";
import { loadLocal, saveLocal } from "../ui/app-state";

export interface AiWsSetting {
  on: boolean;
  /** 可以修改（批次 2 起才有寫的工具）；false 是只能讀 */
  write: boolean;
}
const KEY = "banyan.ai";
const OFF: AiWsSetting = { on: false, write: false };

let state: Record<string, AiWsSetting> = loadLocal(KEY, {});
const subs = new Set<() => void>();

export const aiSettingOf = (db: string): AiWsSetting => state[db] ?? OFF;
/** 有沒有任何一個工作區開啟：有才接受連線 */
export const anyAiOn = () => Object.values(state).some((x) => x.on);

export function setAiSetting(db: string, patch: Partial<AiWsSetting>) {
  state = { ...state, [db]: { ...aiSettingOf(db), ...patch } };
  saveLocal(KEY, state);
  for (const f of subs) f();
}

export const subscribeAiSettings = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useAiSettings = () => useSyncExternalStore(subscribeAiSettings, () => state);
