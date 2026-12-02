import { APP } from "./apps";
import { call } from "./backend";
import { isNativeApp } from "./platform";

/**
 * 三個 App 共用的偏好設定（`Design/Mobile.md` 第 3 節）。桌面版的 Journal、Desk、Drawer 各有自己的 WebView，
 * localStorage 互相看不到；這些鍵另外存在資料夾的 `.banyan/prefs.json`（Rust `prefs_read`／`prefs_write`）：
 * 啟動時讀進 localStorage（`loadSharedPrefs`，畫面出來之前），自己改了的寫回去（`saveSharedPrefs`，只寫自己改的鍵，
 * 不會蓋掉別的 App 剛改的），別的 App 改了重新讀（`reloadSharedPrefs`，發 `PREFS_EVENT` 讓畫面跟著換）。
 * 網頁版三個 App 是同一個網站、本來就共用 localStorage，不用這個。
 *
 * Vault 的登入（`banyan.vault`）不共用：每個 App 各自登入，在 Vault 上是不同的裝置。
 */

export const SHARED_PREFS = [
  "banyan.theme",
  "banyan.favorites",
  "banyan.recents",
  "banyan.typing",
  "banyan.cjkPunct",
  "banyan.predict",
  "banyan.predictFolder",
  "banyan.imeChinese",
  "banyan.customColors",
  "banyan.cleanup",
  "banyan.cleanupLast",
  "banyan.word.spell",
  "banyan.deskLast",
  "banyan.deskActivity",
  "banyan.drawerTab",
  "banyan.drawerUi",
];

/** 別的 App 改了共用的設定：detail 是改了的鍵 */
export const PREFS_EVENT = "banyan-prefs";

export type Prefs = Record<string, string>;

/** prefs.json 的內容（格式不對當成空的；只留字串值） */
export function parsePrefs(text: string): Prefs {
  try {
    const o = JSON.parse(text) as unknown;
    if (!o || typeof o !== "object" || Array.isArray(o)) return {};
    return Object.fromEntries(Object.entries(o).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return {};
  }
}

/** 自己這邊改了的鍵：現在的值和上次同步的不一樣（null＝拿掉了） */
export function changedPrefs(last: Partial<Prefs>, now: Partial<Prefs>, keys = SHARED_PREFS): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const k of keys) if ((now[k] ?? null) !== (last[k] ?? null)) out[k] = now[k] ?? null;
  return out;
}

/** 把改了的鍵寫進檔案的內容（null 拿掉） */
export function applyPrefs(file: Prefs, changes: Record<string, string | null>): Prefs {
  const out = { ...file };
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

/* ─── 執行期 ─── */

/** 上次和檔案同步時的值（讀進來的或寫出去的） */
let last: Partial<Prefs> = {};
/**
 * 檔案裡沒有、這個 App 啟動時自己寫的預設值（新裝的 Desk 寫上空的收藏、system 主題）：不算「改了」，
 * 否則會蓋掉 Journal 裡使用者真正的設定。Journal 啟動前 localStorage 就有的（舊版整合版的設定）照樣寫出去。
 */
let defaults: Partial<Prefs> = {};
/** 啟動前 localStorage 就有、檔案裡沒有的鍵 */
let preexisting = new Set<string>();
let active = false;

/** 比較「改了沒」的基準：上次同步的值，沒有就是啟動時的預設值 */
const baseOf = (): Partial<Prefs> => {
  const out: Partial<Prefs> = { ...defaults };
  for (const k of SHARED_PREFS) if (k in last) out[k] = last[k];
  return out;
};

function snapshot(): Partial<Prefs> {
  const out: Partial<Prefs> = {};
  for (const k of SHARED_PREFS) {
    try {
      const v = localStorage.getItem(k);
      if (v !== null) out[k] = v;
    } catch {
      /* 讀不到就當成沒有 */
    }
  }
  return out;
}

function setLocal(k: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* 寫不進去就算了，下次啟動再讀 */
  }
}

const readFile = () => call<string>("prefs_read").then(parsePrefs);

/** 啟動時（畫面出來之前）：檔案裡有的鍵放進 localStorage。檔案還沒有的（第一次）保留這個 App 原本的值，之後寫出去 */
export async function loadSharedPrefs(): Promise<void> {
  if (!isNativeApp()) return;
  let file: Prefs;
  try {
    file = await readFile();
  } catch {
    return;
  }
  active = true;
  const before = snapshot();
  // 只有 Journal（沿用舊版整合版的識別碼與 localStorage）的舊設定要寫出去；Desk、Drawer 之前留下的只是它們自己的預設值
  preexisting = APP === "journal" ? new Set(SHARED_PREFS.filter((k) => !(k in file) && k in before)) : new Set();
  for (const k of SHARED_PREFS) if (k in file) setLocal(k, file[k]);
  last = Object.fromEntries(SHARED_PREFS.filter((k) => k in file).map((k) => [k, file[k]]));
}

let saving: Promise<void> = Promise.resolve();

/** 自己改了的鍵寫進檔案（先讀檔案，只改那幾個鍵） */
export function saveSharedPrefs(): Promise<void> {
  if (!active) return saving;
  saving = saving.then(async () => {
    const now = snapshot();
    const changes = changedPrefs(baseOf(), now);
    if (!Object.keys(changes).length) return;
    try {
      const file = await readFile();
      await call("prefs_write", { content: JSON.stringify(applyPrefs(file, changes), null, 1) });
      const next = { ...last };
      for (const [k, v] of Object.entries(changes)) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      last = next;
    } catch (err) {
      console.warn("Couldn't save shared preferences", err);
    }
  });
  return saving;
}

/** 別的 App 改了檔案：檔案裡變了、這裡沒改的鍵換上去，通知畫面 */
export function reloadSharedPrefs(): Promise<void> {
  if (!active) return saving;
  saving = saving.then(async () => {
    let file: Prefs;
    try {
      file = await readFile();
    } catch {
      return;
    }
    const now = snapshot();
    const base = baseOf();
    const changed: string[] = [];
    for (const k of SHARED_PREFS) {
      const v = file[k] ?? null;
      if (v === (last[k] ?? null)) continue;
      // 這裡也改了、還沒寫出去：留這裡的（下次寫出去）
      if ((now[k] ?? null) !== (base[k] ?? null)) continue;
      setLocal(k, v);
      if (v === null) delete last[k];
      else last[k] = v;
      changed.push(k);
    }
    if (changed.length) window.dispatchEvent(new CustomEvent(PREFS_EVENT, { detail: changed }));
  });
  return saving;
}

/** 定期與離開視窗時寫出去；回到視窗時讀別的 App 改的。回傳停止的函式 */
export function installSharedPrefs(): () => void {
  if (!active) return () => {};
  // App 第一次畫好時寫的預設值當成基準（見 `defaults`）
  const now = snapshot();
  defaults = {};
  for (const k of SHARED_PREFS) if (!(k in last) && !preexisting.has(k) && k in now) defaults[k] = now[k];
  const save = () => void saveSharedPrefs();
  const back = () => void saveSharedPrefs().then(reloadSharedPrefs);
  const timer = setInterval(save, 5_000);
  window.addEventListener("blur", save);
  window.addEventListener("beforeunload", save);
  window.addEventListener("focus", back);
  return () => {
    clearInterval(timer);
    window.removeEventListener("blur", save);
    window.removeEventListener("beforeunload", save);
    window.removeEventListener("focus", back);
  };
}
