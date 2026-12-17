// 拆開的工作區在這台裝置的副本：好幾份 Yjs 文件放在同一個 IndexedDB（不必每份開一個資料庫）。
// 每份文件的修改一筆一筆記下來，累積多了合成一筆。
import * as Y from "yjs";

const STORE = "updates";
const COMPACT_AT = 300;

interface Row {
  id?: number;
  part: string;
  data: Uint8Array;
}

const req = <T,>(r: IDBRequest<T>) =>
  new Promise<T>((ok, fail) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });

/** 和 y-indexeddb 不同：把修改的來源記成這個，同步時才知道是從裝置讀出來的 */
export const FROM_DEVICE = Symbol("partsDb");

export class PartsDb {
  private db: Promise<IDBDatabase>;
  private counts = new Map<string, number>();
  private docs = new Map<string, { doc: Y.Doc; off: () => void }>();
  private closed = false;

  constructor(readonly name: string) {
    this.db = new Promise((ok, fail) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        const s = r.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
        s.createIndex("part", "part");
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
  }

  /** 已經存在這台裝置的文件 */
  async parts(): Promise<string[]> {
    const db = await this.db;
    const out: string[] = [];
    await new Promise<void>((ok, fail) => {
      const c = db.transaction(STORE).objectStore(STORE).index("part").openKeyCursor(null, "nextunique");
      c.onsuccess = () => {
        if (!c.result) return ok();
        out.push(String(c.result.key));
        c.result.continue();
      };
      c.onerror = () => fail(c.error);
    });
    return out;
  }

  /** 讀出這份文件存的內容，之後的修改也存起來 */
  async bind(part: string, doc: Y.Doc) {
    const db = await this.db;
    const rows = (await req(db.transaction(STORE).objectStore(STORE).index("part").getAll(part))) as Row[];
    if (rows.length)
      Y.transact(
        doc,
        () => {
          for (const r of rows) Y.applyUpdate(doc, r.data);
        },
        FROM_DEVICE,
        false,
      );
    this.counts.set(part, rows.length);
    const onUpdate = (u: Uint8Array, origin: unknown) => {
      if (origin === FROM_DEVICE || this.closed) return;
      void this.put(part, u, doc);
    };
    doc.on("update", onUpdate);
    this.docs.set(part, { doc, off: () => doc.off("update", onUpdate) });
    // 第一次存：整份記下來（例如剛新增的白板）
    if (!rows.length) await this.put(part, Y.encodeStateAsUpdate(doc), doc);
  }

  private async put(part: string, data: Uint8Array, doc: Y.Doc) {
    const db = await this.db;
    const t = db.transaction(STORE, "readwrite");
    t.objectStore(STORE).add({ part, data } satisfies Row);
    await new Promise((ok) => (t.oncomplete = t.onerror = ok));
    const n = (this.counts.get(part) ?? 0) + 1;
    this.counts.set(part, n);
    if (n >= COMPACT_AT) await this.compact(part, doc);
  }

  private async compact(part: string, doc: Y.Doc) {
    const db = await this.db;
    const t = db.transaction(STORE, "readwrite");
    const s = t.objectStore(STORE);
    const keys = await req(s.index("part").getAllKeys(part));
    for (const k of keys) s.delete(k);
    s.add({ part, data: Y.encodeStateAsUpdate(doc) } satisfies Row);
    await new Promise((ok) => (t.oncomplete = t.onerror = ok));
    this.counts.set(part, 1);
  }

  /** 沒有權限了：這份從裝置刪掉 */
  async drop(part: string) {
    this.docs.get(part)?.off();
    this.docs.delete(part);
    this.counts.delete(part);
    const db = await this.db;
    const t = db.transaction(STORE, "readwrite");
    const s = t.objectStore(STORE);
    for (const k of await req(s.index("part").getAllKeys(part))) s.delete(k);
    await new Promise((ok) => (t.oncomplete = t.onerror = ok));
  }

  async close() {
    this.closed = true;
    this.docs.forEach((d) => d.off());
    this.docs.clear();
    (await this.db.catch(() => null))?.close();
  }
}
