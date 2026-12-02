import type { Library } from "../drawer/model";
import { purgeTrash } from "../drawer/files";
import { cleanVaultCopies, vaultLazy } from "../drawer/vault";

/**
 * 定期清理不常用的資料（設定的 Cleanup）：一天最多一次，App 啟動一會兒後自動執行，設定裡也可以馬上清。
 * - Drawer 的垃圾桶（條目與檔案）放超過 `trashDays` 天的永久刪除（`files.ts` 的 `purgeTrash`）。
 * - 登入 Vault 時，`copyDays` 天沒打開、和 Vault 一樣的下載副本從這台清掉（`vault.ts` 的 `cleanVaultCopies`）。
 * 天數 0＝不清。設定與上次的結果存在 localStorage（這台裝置自己的）。
 */

export interface CleanupPrefs {
  trashDays: number;
  copyDays: number;
}

export interface CleanupResult {
  at: number;
  items: number;
  files: number;
  copies: number;
}

export const DEFAULT_CLEANUP: CleanupPrefs = { trashDays: 30, copyDays: 30 };
/** 設定畫面的選項（0＝Never） */
export const CLEANUP_DAYS = [7, 14, 30, 60, 90, 0];

const PREFS_KEY = "banyan.cleanup";
const LAST_KEY = "banyan.cleanupLast";
const DAY = 86_400_000;
/** 啟動後等多久才清（不和啟動、第一輪同步搶） */
const START_DELAY = 30_000;

const days = (v: unknown, d: number) => (typeof v === "number" && v >= 0 && Number.isFinite(v) ? Math.round(v) : d);

export function parseCleanupPrefs(json: string | null): CleanupPrefs {
  try {
    const v = JSON.parse(json ?? "null") as Partial<CleanupPrefs> | null;
    if (v && typeof v === "object") return { trashDays: days(v.trashDays, DEFAULT_CLEANUP.trashDays), copyDays: days(v.copyDays, DEFAULT_CLEANUP.copyDays) };
  } catch {
    /* 用預設的 */
  }
  return { ...DEFAULT_CLEANUP };
}

/** 上次清理超過一天（或從來沒清過） */
export const cleanupDue = (last: CleanupResult | null, now: number): boolean => !last || now - last.at >= DAY || last.at > now;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 記不住就只在這次有效 */
  }
}

export const loadCleanupPrefs = (): CleanupPrefs => parseCleanupPrefs(read(PREFS_KEY));

export function lastCleanup(): CleanupResult | null {
  try {
    const v = JSON.parse(read(LAST_KEY) ?? "null") as CleanupResult | null;
    return v && typeof v.at === "number" ? v : null;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
export const subscribeCleanup = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const changed = () => listeners.forEach((l) => l());

export function saveCleanupPrefs(p: CleanupPrefs) {
  write(PREFS_KEY, p);
  changed();
}

/** App 交出文獻庫的讀寫（`startCleanup`） */
interface CleanupHost {
  getLibrary: () => Library;
  modifyLibrary: (fn: (lib: Library) => Library) => void;
}

let host: CleanupHost | null = null;
let busy: Promise<CleanupResult | null> | null = null;

/** 清一次（`force`：不管上次什麼時候清過）；App 還沒交出文獻庫時回傳 null */
export function runCleanup(force = false): Promise<CleanupResult | null> {
  return (busy ??= (async () => {
    const h = host;
    if (!h) return null;
    const now = Date.now();
    if (!force && !cleanupDue(lastCleanup(), now)) return null;
    const prefs = loadCleanupPrefs();
    const result: CleanupResult = { at: now, items: 0, files: 0, copies: 0 };
    if (prefs.trashDays > 0) {
      const r = purgeTrash(h.getLibrary(), prefs.trashDays, now);
      if (r.lib !== h.getLibrary()) h.modifyLibrary((lib) => purgeTrash(lib, prefs.trashDays, now).lib);
      result.items = r.items;
      result.files = r.files;
    }
    if (prefs.copyDays > 0 && vaultLazy()) {
      result.copies = await cleanVaultCopies(prefs.copyDays, now).catch((e) => {
        console.error("Cleanup: couldn't remove downloaded copies", e);
        return 0;
      });
    }
    write(LAST_KEY, result);
    changed();
    return result;
  })().finally(() => (busy = null)));
}

/** App 讀完文獻庫後呼叫（回傳停止的函式）：過一會兒清一次，之後開著也每天清 */
export function startCleanup(h: CleanupHost): () => void {
  host = h;
  const tick = () => void runCleanup().catch((e) => console.error("Cleanup failed", e));
  const first = setTimeout(tick, START_DELAY);
  const daily = setInterval(tick, 60 * 60_000);
  return () => {
    clearTimeout(first);
    clearInterval(daily);
    if (host === h) host = null;
  };
}

/** 給人看的結果（設定畫面） */
export function cleanupText(r: CleanupResult): string {
  const parts = [
    r.items && `${r.items} item${r.items > 1 ? "s" : ""}`,
    r.files && `${r.files} file${r.files > 1 ? "s" : ""}`,
  ].filter(Boolean);
  const out = [parts.length ? `${parts.join(" and ")} removed from the Drawer trash` : "", r.copies ? `${r.copies} downloaded cop${r.copies > 1 ? "ies" : "y"} removed` : ""].filter(Boolean);
  return out.length ? out.join(", ") : "Nothing to clean up";
}
