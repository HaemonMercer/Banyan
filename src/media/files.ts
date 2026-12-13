// 媒體庫的檔案存在這台裝置的 IndexedDB（spec「圖片檔存在哪裡、怎麼同步」）。
// 每個工作區一個資料庫 `<工作區的 db>:media`，key 是媒體 id。
export interface StoredFile {
  /** 原檔；網頁書籤、嵌入影片沒有；從伺服器只下載了封面時也還沒有 */
  blob: Blob | null;
  /** 長邊 512 的縮圖（圖片）或封面（影片、PDF、網頁）；圖片本身就很小時沒有 */
  thumb: Blob | null;
  /** 網頁書籤、嵌入影片：只有封面 */
  link?: boolean;
  mime: string;
  /** 已經傳到伺服器（本機工作區一直是 false，用不到） */
  uploaded: boolean;
}

const STORE = "files";

export class FileStore {
  private db: Promise<IDBDatabase>;

  constructor(name: string) {
    this.db = new Promise((resolve, reject) => {
      const req = indexedDB.open(`${name}:media`, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    // 打不開時（例如私密瀏覽）只是存不了，不要變成沒處理的錯誤
    this.db.catch(() => {});
  }

  private async run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req ? req.result : (undefined as T));
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  get = (id: string) => this.run<StoredFile | undefined>("readonly", (s) => s.get(id));
  put = (id: string, f: StoredFile) => this.run<IDBValidKey>("readwrite", (s) => s.put(f, id)).then(() => {});
  delete = (id: string) => this.run<undefined>("readwrite", (s) => s.delete(id));
  keys = () => this.run<IDBValidKey[]>("readonly", (s) => s.getAllKeys()).then((k) => k as string[]);

  async markUploaded(id: string) {
    const f = await this.get(id);
    if (f && !f.uploaded) await this.put(id, { ...f, uploaded: true });
  }

  /** 還沒傳到伺服器的 */
  async pending(): Promise<string[]> {
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const out: string[] = [];
      const req = db.transaction(STORE).objectStore(STORE).openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve(out);
        if (!(c.value as StoredFile).uploaded) out.push(c.key as string);
        c.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  async close() {
    (await this.db.catch(() => null))?.close();
  }
}

/** 整個工作區的圖片檔一起刪掉（永久刪除工作區時） */
export function dropFiles(name: string) {
  indexedDB.deleteDatabase(`${name}:media`);
}
