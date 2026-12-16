// 本地歷史（spec「本地歷史」）：在這台裝置上自動記下卡片、文件、白板以前的樣子。
// 監聽 Yjs 的 afterTransaction，存在每個工作區自己的 IndexedDB（<工作區的 db>:history），不同步。
import * as Y from "yjs";
import { isLoose, type Store } from "./doc";
import { capture, exists, isEmpty, nameOf, stable, whereIs, type Data, type DocData, type From, type Kind } from "./versions";

export interface Version {
  id: string;
  kind: Kind;
  /** 卡片、文件、白板的 id */
  target: string;
  /** kind:target，查同一個東西的版本用 */
  key: string;
  name: string;
  /** 第一次修改的時間 */
  start: number;
  /** 最後一次修改的時間 */
  at: number;
  /** 這是刪除當下的樣子：刪除的時間 */
  deleted?: number;
  /** 原本在哪裡 */
  from?: From;
  /** 內容的指紋：一樣就不重複記 */
  hash: string;
  /** 壓縮後的位元組 */
  size: number;
}

/** 存放的地方（測試時放在記憶體） */
export interface Backend {
  put(v: Version, data?: Uint8Array): Promise<void>;
  remove(ids: string[]): Promise<void>;
  byKey(key: string): Promise<Version[]>;
  all(): Promise<Version[]>;
  data(id: string): Promise<Uint8Array | null>;
  close(): void;
}

const SEC = 1000;
const MIN = 60 * SEC;
const DAY = 24 * 60 * MIN;
/** 停這麼久沒有改，就結束這個版本 */
export const IDLE = 5 * MIN;
/** 一個版本最多包含這麼久的修改 */
export const LONGEST = 10 * MIN;
/** 停止修改這麼久就先寫進裝置 */
export const SETTLE = 5 * SEC;
const KEEP_ALL = 7 * DAY;
export const KEEP = 90 * DAY;
export const MAX_BYTES = 200 * 1024 * 1024;

const keyOf = (kind: Kind, id: string) => `${kind}:${id}`;
const split = (key: string): [Kind, string] => [key.slice(0, key.indexOf(":")) as Kind, key.slice(key.indexOf(":") + 1)];
const newest = (a: Version, b: Version) => b.at - a.at || b.start - a.start;

// ---------- 壓縮與指紋 ----------

const pipe = async (data: Uint8Array, t: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(t as unknown as TransformStream<Uint8Array, Uint8Array>)).arrayBuffer());
/** 第一個位元組：1 是壓縮過的，0 是沒有 */
async function pack(text: string): Promise<Uint8Array> {
  const raw = new TextEncoder().encode(text);
  const zip = typeof CompressionStream !== "undefined";
  const body = zip ? await pipe(raw, new CompressionStream("deflate-raw")) : raw;
  const out = new Uint8Array(body.length + 1);
  out[0] = zip ? 1 : 0;
  out.set(body, 1);
  return out;
}
async function unpack(data: Uint8Array): Promise<string> {
  const body = data.subarray(1);
  return new TextDecoder().decode(data[0] ? await pipe(body, new DecompressionStream("deflate-raw")) : body);
}

/** 兩個 32 位元的雜湊加長度；只用來比同一個東西的前後兩個版本 */
function hashOf(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}-${text.length}`;
}

// ---------- 留多久 ----------

/** 這個時間是哪一天（當地時間） */
const dayOf = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/** 該刪掉哪些（spec「留多久」）：alive 是還在不在 */
export function expired(list: Version[], now: number, alive: (v: Version) => boolean, max = MAX_BYTES): string[] {
  const out = new Set<string>();
  const groups = new Map<string, Version[]>();
  for (const v of list) groups.set(v.key, [...(groups.get(v.key) ?? []), v]);
  for (const vs of groups.values()) {
    vs.sort(newest);
    const on = alive(vs[0]);
    const gone = on ? 0 : Math.max(...vs.map((v) => v.deleted ?? 0));
    if (gone && now - gone > KEEP) {
      vs.forEach((v) => out.add(v.id));
      continue;
    }
    const days = new Set<string>();
    vs.forEach((v, i) => {
      const age = now - v.at;
      const day = dayOf(v.at);
      // 最新的一個一定留著
      if (i > 0 && (age > KEEP || (age > KEEP_ALL && days.has(day)))) out.add(v.id);
      days.add(day);
    });
  }
  const rest = list.filter((v) => !out.has(v.id)).sort((a, b) => -newest(a, b));
  let total = rest.reduce((n, v) => n + v.size, 0);
  for (const v of rest) {
    if (total <= max) break;
    out.add(v.id);
    total -= v.size;
  }
  return [...out];
}

// ---------- 記錄 ----------

interface Open {
  id: string;
  start: number;
  last: number;
  timer?: ReturnType<typeof setTimeout>;
}

export class History {
  private open = new Map<string, Open>();
  private queue: Promise<unknown> = Promise.resolve();
  /** 剛才由 noteDelete 記過的 */
  private noted = new Set<string>();
  private dead = false;
  private total = 0;
  private cleaner: ReturnType<typeof setInterval>;

  constructor(
    private readonly store: Store,
    private readonly db: Backend,
    private readonly max = MAX_BYTES,
  ) {
    store.doc.on("afterTransaction", this.onTransaction);
    store.history = this;
    this.cleaner = setInterval(() => void this.clean(), 60 * MIN);
    (this.cleaner as unknown as { unref?(): void }).unref?.();
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onHide);
    void this.clean();
  }

  /** 照順序做；失敗（瀏覽器不讓存）就算了，不影響編輯 */
  private run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    const p = this.queue.then(fn).catch((e) => void console.warn("歷史沒有記下來", e));
    this.queue = p;
    return p;
  }

  private onHide = () => {
    if (document.hidden) void this.flush();
  };

  /** 這次修改動到哪些卡片、文件、白板 */
  private onTransaction = (tx: Y.Transaction) => {
    if (!tx.changed.size) return;
    const { cards, docs, boards } = this.store;
    const hit = new Set<string>();
    const gone = new Set<string>();
    tx.changed.forEach((keys, type) => {
      let t = type as unknown as Y.AbstractType<unknown>;
      let top: string | null = null;
      while (t._item) {
        top = t._item.parentSub;
        t = t._item.parent as Y.AbstractType<unknown>;
      }
      const root = t as unknown;
      const kind: Kind | null = root === cards ? "card" : root === docs ? "doc" : root === boards ? "board" : null;
      if (!kind) return;
      for (const id of (type as unknown) === root ? keys : [top]) {
        if (!id || (kind === "board" && isLoose(id))) continue;
        (exists(this.store, kind, id) ? hit : gone).add(keyOf(kind, id));
      }
    });
    hit.forEach((k) => this.touched(k));
    gone.forEach((k) => {
      this.drop(k);
      if (!this.noted.delete(k)) void this.run(() => this.markDeleted(k));
    });
    this.noted.clear();
  };

  private touched(key: string) {
    const now = Date.now();
    let o = this.open.get(key);
    if (o && (now - o.last > IDLE || now - o.start > LONGEST)) {
      this.drop(key);
      o = undefined;
    }
    if (!o) this.open.set(key, (o = { id: crypto.randomUUID(), start: now, last: now }));
    o.last = now;
    clearTimeout(o.timer);
    o.timer = setTimeout(() => void this.save(key), SETTLE);
    (o.timer as unknown as { unref?(): void }).unref?.();
  }

  private drop(key: string) {
    clearTimeout(this.open.get(key)?.timer);
    this.open.delete(key);
  }

  /** 把進行中的版本寫進裝置 */
  private save(key: string): Promise<unknown> {
    const o = this.open.get(key);
    if (!o) return Promise.resolve();
    clearTimeout(o.timer);
    o.timer = undefined;
    return this.write(key, { id: o.id, start: o.start, at: o.last });
  }

  /** 內容要馬上取出來（之後可能又改了），寫入排隊做 */
  private write(key: string, v: { id: string; start: number; at: number; deleted?: number }, deleting = false): Promise<unknown> {
    const [kind, target] = split(key);
    const data = capture(this.store, kind, target, deleting);
    if (!data || (deleting && isEmpty(kind, data))) return Promise.resolve();
    const text = stable(data);
    const meta: Omit<Version, "size"> = { ...v, kind, target, key, name: nameOf(this.store, kind, target), hash: hashOf(text), from: whereIs(this.store, kind, target) };
    return this.run(async () => {
      const all = (await this.db.byKey(key)).sort(newest);
      const mine = all.find((x) => x.id === v.id);
      const prev = all.find((x) => x.id !== v.id);
      if (prev?.hash === meta.hash) {
        // 和上一個版本一樣：不記；刪除的話記在上一個版本上
        if (mine) await this.remove([mine]);
        if (v.deleted) await this.db.put({ ...prev, deleted: v.deleted, from: meta.from });
        return;
      }
      if (mine?.hash === meta.hash) {
        if (v.deleted) await this.db.put({ ...mine, deleted: v.deleted, from: meta.from });
        return;
      }
      const bytes = await pack(text);
      await this.store_({ ...meta, size: bytes.length }, bytes);
      this.total += bytes.length - (mine?.size ?? 0);
      if (this.total > this.max) await this.tidy();
    });
  }

  /** 空間滿了：刪掉最舊的一成再試一次 */
  private async store_(v: Version, bytes: Uint8Array) {
    try {
      await this.db.put(v, bytes);
    } catch {
      const old = (await this.db.all()).sort((a, b) => -newest(a, b));
      await this.remove(old.slice(0, Math.max(1, Math.ceil(old.length / 10))));
      await this.db.put(v, bytes);
    }
  }

  private async remove(list: Version[]) {
    if (!list.length) return;
    await this.db.remove(list.map((v) => v.id));
    this.total -= list.reduce((n, v) => n + v.size, 0);
  }

  private async markDeleted(key: string) {
    const last = (await this.db.byKey(key)).sort(newest)[0];
    if (last) await this.db.put({ ...last, deleted: Date.now() });
  }

  private async tidy() {
    const all = await this.db.all();
    this.total = all.reduce((n, v) => n + v.size, 0);
    const ids = new Set(expired(all, Date.now(), (v) => exists(this.store, v.kind, v.target), this.max));
    await this.remove(all.filter((v) => ids.has(v.id)));
  }

  /** 刪掉過期的；沒開著的時候被刪掉的（別的裝置刪的）補上刪除時間 */
  clean() {
    return this.run(async () => {
      const last = new Map<string, Version>();
      for (const v of (await this.db.all()).sort(newest)) if (!last.has(v.key)) last.set(v.key, v);
      for (const v of last.values()) if (!v.deleted && !exists(this.store, v.kind, v.target)) await this.db.put({ ...v, deleted: Date.now() });
      await this.tidy();
    });
  }

  // ---------- 給其他地方用 ----------

  /** 打開了這個東西：還沒有歷史就先記一個，第一次修改之前的樣子才找得回來 */
  opened(kind: Kind, target: string) {
    const key = keyOf(kind, target);
    if (this.dead || !exists(this.store, kind, target) || (kind === "board" && isLoose(target)) || this.open.has(key)) return;
    const data = capture(this.store, kind, target);
    if (!data || isEmpty(kind, data)) return;
    const now = Date.now();
    const text = stable(data);
    const meta = { id: crypto.randomUUID(), kind, target, key, name: nameOf(this.store, kind, target), start: now, at: now, hash: hashOf(text), from: whereIs(this.store, kind, target) };
    void this.run(async () => {
      if ((await this.db.byKey(key)).length) return;
      const bytes = await pack(text);
      await this.store_({ ...meta, size: bytes.length }, bytes);
      this.total += bytes.length;
    });
  }

  /** 要刪除了（還沒刪）：記下刪除當下的樣子 */
  noteDelete(kind: Kind, target: string) {
    const key = keyOf(kind, target);
    if (this.dead || !exists(this.store, kind, target) || (kind === "board" && isLoose(target))) return;
    const now = Date.now();
    const o = this.open.get(key);
    void this.write(key, { id: o?.id ?? crypto.randomUUID(), start: o?.start ?? now, at: now, deleted: now }, true);
    this.noted.add(key);
  }

  /** 結束目前的版本：還原、取代全部之前 */
  async cut(kind: Kind, target: string) {
    const key = keyOf(kind, target);
    const p = this.save(key);
    this.drop(key);
    await p;
  }

  /** 這個東西的版本，新的在前；和目前一樣的最新一個不列 */
  async list(kind: Kind, target: string): Promise<Version[]> {
    const key = keyOf(kind, target);
    await this.save(key);
    await this.queue;
    const all = ((await this.run(() => this.db.byKey(key))) ?? []).sort(newest);
    const now = capture(this.store, kind, target);
    return now && all[0]?.hash === hashOf(stable(now)) ? all.slice(1) : all;
  }

  async read<T extends Data>(id: string): Promise<T | null> {
    const bytes = await this.run(() => this.db.data(id));
    return bytes ? (JSON.parse(await unpack(bytes)) as T) : null;
  }

  /** 最近刪除的，剛刪的在前；跟著白板一起刪掉的文件不另外列 */
  async deleted(): Promise<Version[]> {
    await this.queue;
    const last = new Map<string, Version>();
    for (const v of ((await this.run(() => this.db.all())) ?? []).sort(newest)) if (!last.has(v.key)) last.set(v.key, v);
    const list = [...last.values()].filter((v) => v.deleted && Date.now() - v.deleted < KEEP && !exists(this.store, v.kind, v.target));
    const boards = new Map(list.filter((v) => v.kind === "board").map((v) => [v.target, v.deleted!]));
    const along = (v: Version) => v.kind === "doc" && Math.abs((boards.get(v.from?.boardId ?? "") ?? -Infinity) - v.deleted!) < SEC;
    return list.filter((v) => !along(v)).sort((a, b) => b.deleted! - a.deleted! || a.name.localeCompare(b.name));
  }

  /** 刪除當下的文件內容（還原白板時一起放回去） */
  async docs(ids: string[]): Promise<Record<string, DocData>> {
    const out: Record<string, DocData> = {};
    for (const id of ids) {
      const v = ((await this.run(() => this.db.byKey(keyOf("doc", id)))) ?? []).sort(newest)[0];
      const d = v && (await this.read<DocData>(v.id));
      if (d) out[id] = d;
    }
    return out;
  }

  /** 進行中的都先寫進裝置 */
  async flush() {
    await Promise.all([...this.open.keys()].filter((k) => this.open.get(k)!.timer).map((k) => this.save(k)));
    await this.queue;
  }

  async close() {
    if (this.dead) return;
    this.dead = true;
    this.store.doc.off("afterTransaction", this.onTransaction);
    if (this.store.history === this) this.store.history = null;
    clearInterval(this.cleaner);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onHide);
    await this.flush();
    [...this.open.keys()].forEach((k) => this.drop(k));
    this.db.close();
  }
}

// ---------- 存放的地方 ----------

const done = <T,>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
const finished = (tx: IDBTransaction) =>
  new Promise<void>((ok, no) => {
    tx.oncomplete = () => ok();
    tx.onerror = tx.onabort = () => no(tx.error);
  });

export function openBackend(name: string): Backend {
  const ready = (async () => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("versions", { keyPath: "id" }).createIndex("key", "key");
      req.result.createObjectStore("data");
    };
    const db = await done(req);
    // 別的視窗要刪掉這個工作區時讓開
    db.onversionchange = () => db.close();
    return db;
  })();
  ready.catch(() => {});
  return {
    async put(v, data) {
      const db = await ready;
      const tx = db.transaction(["versions", "data"], "readwrite");
      tx.objectStore("versions").put(v);
      if (data) tx.objectStore("data").put(data, v.id);
      await finished(tx);
    },
    async remove(ids) {
      const db = await ready;
      const tx = db.transaction(["versions", "data"], "readwrite");
      for (const id of ids) {
        tx.objectStore("versions").delete(id);
        tx.objectStore("data").delete(id);
      }
      await finished(tx);
    },
    byKey: async (key) => done((await ready).transaction("versions").objectStore("versions").index("key").getAll(key) as IDBRequest<Version[]>),
    all: async () => done((await ready).transaction("versions").objectStore("versions").getAll() as IDBRequest<Version[]>),
    data: async (id) => ((await done((await ready).transaction("data").objectStore("data").get(id))) as Uint8Array | undefined) ?? null,
    close: () => void ready.then((db) => db.close(), () => {}),
  };
}

export function memoryBackend(): Backend {
  const versions = new Map<string, Version>();
  const data = new Map<string, Uint8Array>();
  return {
    put: async (v, d) => {
      versions.set(v.id, v);
      if (d) data.set(v.id, d);
    },
    remove: async (ids) => ids.forEach((id) => (versions.delete(id), data.delete(id))),
    byKey: async (key) => [...versions.values()].filter((v) => v.key === key),
    all: async () => [...versions.values()],
    data: async (id) => data.get(id) ?? null,
    close: () => {},
  };
}
