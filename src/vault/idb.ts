/**
 * 很小的 IndexedDB 包裝（Vault 的索引、同步狀態、網頁版的文件快取可能比 localStorage 放得下的大）：
 * 一個資料庫、一個 store，鍵值存取。存的是結構化複製（不用 JSON 字串化，大的物件也不卡畫面）。
 * 打不開（隱私模式、測試環境）就退回記憶體，功能照常、只是不會留到下次；打得開時不在記憶體另存一份。
 */

const DB = "banyan-vault";
const STORE = "kv";

let opening: Promise<IDBDatabase | null> | null = null;
/** 只有 IndexedDB 打不開時才用 */
const memory = new Map<string, unknown>();

function open(): Promise<IDBDatabase | null> {
  if (!opening) {
    opening = new Promise((resolve) => {
      try {
        if (typeof indexedDB === "undefined") return resolve(null);
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => {
          const db = req.result;
          // 別的分頁要升級資料庫：讓出來，下次用到再打開
          db.onversionchange = () => {
            db.close();
            opening = null;
          };
          resolve(db);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return opening;
}

/** IndexedDB 用得了（用不了的話資料只在記憶體，關掉就沒了） */
export async function idbAvailable(): Promise<boolean> {
  return !!(await open());
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await open();
  if (!db) return memory.get(key) as T | undefined;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE).objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/**
 * 一次寫好幾個鍵（同一個交易：全部成功或全部沒寫）。值是 undefined＝刪掉。
 * 寫不進去（空間不夠）會 reject，呼叫的人決定要不要讓使用者知道。
 */
export async function idbWrite(entries: [string, unknown][]): Promise<void> {
  if (!entries.length) return;
  const db = await open();
  if (!db) {
    for (const [k, v] of entries) {
      if (v === undefined) memory.delete(k);
      else memory.set(k, v);
    }
    return;
  }
  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      for (const [k, v] of entries) {
        if (v === undefined) store.delete(k);
        else store.put(v, k);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Couldn't write to IndexedDB"));
      tx.onabort = () => reject(tx.error ?? new Error("Couldn't write to IndexedDB"));
    } catch (e) {
      reject(e);
    }
  });
}

export function idbSet(key: string, value: unknown): Promise<void> {
  return idbWrite([[key, value]]);
}

export function idbDelete(key: string): Promise<void> {
  return idbWrite([[key, undefined]]);
}

/**
 * 請瀏覽器不要在空間不夠時清掉這個網站的資料（快取裡可能有還沒送上去的修改）。
 * 瀏覽器不一定答應（Chrome 看使用情況，Safari 不支援）；回傳現在是不是受保護的。
 */
export async function persistStorage(): Promise<boolean> {
  try {
    const s = navigator.storage;
    if (!s?.persist) return false;
    if (await s.persisted()) return true;
    return await s.persist();
  } catch {
    return false;
  }
}

export interface StorageUse {
  /** 這個網站用了多少位元組 */
  used: number;
  /** 瀏覽器最多給多少 */
  quota: number;
  /** 空間不夠時不會被清掉 */
  persisted: boolean;
}

/** 這個網站用了多少空間（IndexedDB、快取等全部加起來）；瀏覽器不支援就是 null */
export async function storageUse(): Promise<StorageUse | null> {
  try {
    const s = navigator.storage;
    if (!s?.estimate) return null;
    const [e, persisted] = await Promise.all([s.estimate(), s.persisted?.() ?? Promise.resolve(false)]);
    return { used: e.usage ?? 0, quota: e.quota ?? 0, persisted };
  } catch {
    return null;
  }
}
