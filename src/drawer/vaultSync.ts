import { parseLibrary, type Library } from "./model";

/**
 * Banyan Vault 同步的純函式（I/O 在 `vault.ts`）。協定見 banyan-vault 的 `api/src/sync.rs`：
 * 伺服器的紀錄就是文獻庫裡的一筆（條目、收藏、資料夾、檔案），用戶端記住每筆最後從伺服器拿到的版本（`base`），
 * 本機和它不同的就是要推的修改。
 *
 * 比較一律拿「解析過的伺服器版本」（`parseLibrary` 補預設值、拿掉不認得的欄位）和本機比，
 * 所以 Banyan 不認得的欄位不會被當成「本機刪掉了」，推上去時伺服器照樣保留。
 */

export type Kind = "items" | "collections" | "folders" | "files";
export const KINDS: Kind[] = ["items", "collections", "folders", "files"];

export type Rec = Record<string, unknown>;

export interface SyncState {
  /** 拉到哪個修訂號 */
  since: number;
  /** 每筆最後從伺服器拿到的版本（原樣），鍵是 `種類/id` */
  base: Record<string, { rev: number; data: Rec }>;
}

export const emptyState = (): SyncState => ({ since: 0, base: {} });

/** 伺服器送來的一筆變更（拉到的，或推完回傳的）；種類可以是 Drawer 的或文件的（`vaultDocs.ts`） */
export interface ServerRecord {
  kind: string;
  id: string;
  rev: number;
  deleted: boolean;
  data: Rec;
}

export type Op =
  /** `meta`：文件的索引（`vault/docMeta.ts`），伺服器原樣存起來 */
  | { op: "upsert"; kind: string; id: string; data: Rec; prev: Rec | null; meta?: unknown }
  | { op: "delete"; kind: string; id: string; base: number }
  /** 只補索引（舊紀錄沒有），伺服器不改 rev */
  | { op: "meta"; kind: string; id: string; meta: unknown };

export const keyOf = (kind: string, id: string) => `${kind}/${id}`;

const splitKey = (key: string): [Kind, string] => {
  const i = key.indexOf("/");
  return [key.slice(0, i) as Kind, key.slice(i + 1)];
};

/** 鍵排序後的 JSON（伺服器存的 JSON 鍵是排序過的，順序不算差異） */
function canon(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === "object") {
    const out: Rec = {};
    for (const k of Object.keys(v as Rec).sort()) {
      const x = (v as Rec)[k];
      if (x !== undefined) out[k] = canon(x);
    }
    return out;
  }
  return v;
}

export const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

/** 文獻庫 → 每筆紀錄（深複製） */
export function recordsOf(lib: Library): Map<string, Rec> {
  const out = new Map<string, Rec>();
  for (const kind of KINDS) {
    for (const r of lib[kind] as unknown as Rec[]) out.set(keyOf(kind, String(r.id)), JSON.parse(JSON.stringify(r)));
  }
  return out;
}

/** 伺服器版本解析成 Banyan 的樣子（整份一起解析：條目的收藏、檔案的資料夾要看同一份裡有沒有） */
export function normalizedBase(state: SyncState): Map<string, Rec> {
  const raw: Record<Kind, Rec[]> = { items: [], collections: [], folders: [], files: [] };
  for (const [key, { data }] of Object.entries(state.base)) raw[splitKey(key)[0]]?.push(data);
  return recordsOf(parseLibrary(JSON.stringify(raw)));
}

/**
 * 三方合併（和伺服器同樣的規則，最上層的欄位）：本機沒改的欄位用伺服器的；
 * 兩邊都改了用本機的（推上去時伺服器會把它的值記成衝突）。
 */
export function merge3(prev: Rec | undefined, mine: Rec, cur: Rec | undefined): Rec {
  if (!cur) return mine;
  const p = prev ?? {};
  const out: Rec = {};
  for (const k of new Set([...Object.keys(cur), ...Object.keys(mine), ...Object.keys(p)])) {
    const v = same(mine[k], p[k]) ? cur[k] : mine[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * 要推的操作：和伺服器版本不同的（新的、改過的），以及伺服器有、本機沒有的（刪掉的）。
 * 改過的紀錄：本機沒改的欄位送伺服器原本的值（包括 Banyan 不認得的、清單裡面的欄位），`prev` 是伺服器原本的版本，
 * 所以伺服器只會看到真的改了的欄位（不會因為解析時拿掉的東西而以為整個清單都改了、誤報衝突）。
 */
export function planPush(lib: Library, state: SyncState): Op[] {
  const local = recordsOf(lib);
  const base = normalizedBase(state);
  const ops: Op[] = [];
  for (const [key, rec] of local) {
    const b = base.get(key);
    if (b && same(rec, b)) continue;
    const [kind, id] = splitKey(key);
    const raw = state.base[key]?.data;
    if (!b || !raw) {
      ops.push({ op: "upsert", kind, id, data: rec, prev: null });
      continue;
    }
    const data: Rec = {};
    for (const k of new Set([...Object.keys(raw), ...Object.keys(rec)])) {
      const v = same(rec[k], b[k]) ? raw[k] : rec[k];
      if (v !== undefined) data[k] = v;
    }
    ops.push({ op: "upsert", kind, id, data, prev: raw });
  }
  for (const key of base.keys()) {
    if (local.has(key)) continue;
    const [kind, id] = splitKey(key);
    ops.push({ op: "delete", kind, id, base: state.base[key]?.rev ?? 0 });
  }
  return ops;
}

/**
 * 套用伺服器的變更：更新 `base`，本機的紀錄做三方合併（本機改過的欄位保留）。
 * 伺服器刪掉的：本機沒改過就刪，改過就留著（下次推上去會重新建立）。
 * 本機已經刪掉、伺服器改了的：維持刪掉（下次推刪除）。
 * 第一次碰到（本機有、伺服器也有、還沒有基準版）：用伺服器的版本（裝置第一次連上時，本機的舊資料不會蓋掉 Vault 上較新的）。
 * `sent`：剛推上去的新紀錄（推的時候還沒有基準版），推完套用結果時拿它當基準版，推送途中又改的欄位才不會不見。
 */
export function applyServer(lib: Library, state: SyncState, changes: ServerRecord[], sent?: Map<string, Rec>): { lib: Library; state: SyncState } {
  if (!changes.length) return { lib, state };
  const before = normalizedBase(state);
  const next: SyncState = { since: state.since, base: { ...state.base } };
  for (const c of changes) {
    const key = keyOf(c.kind, c.id);
    if (c.deleted) delete next.base[key];
    else next.base[key] = { rev: c.rev, data: c.data };
  }
  const after = normalizedBase(next);
  const local = recordsOf(lib);
  const out = new Map(local);
  const added: string[] = [];
  for (const key of new Set(changes.map((c) => keyOf(c.kind, c.id)))) {
    const p = before.get(key) ?? sent?.get(key);
    const l = local.get(key);
    const n = after.get(key);
    if (!n) {
      if (l && !(p && !same(l, p))) out.delete(key);
    } else if (!l) {
      if (!p) {
        out.set(key, n);
        added.push(key);
      }
    } else {
      out.set(key, p ? merge3(p, l, n) : n);
    }
  }
  const raw: Record<Kind, Rec[]> = { items: [], collections: [], folders: [], files: [] };
  for (const kind of KINDS) {
    for (const r of lib[kind] as unknown as Rec[]) {
      const v = out.get(keyOf(kind, String(r.id)));
      if (v) raw[kind].push(v);
    }
  }
  for (const key of added) raw[splitKey(key)[0]].push(out.get(key)!);
  return { lib: parseLibrary(JSON.stringify({ version: 1, ...raw })), state: next };
}

/** 推完的回傳 → 伺服器的變更（無效的操作略過；「不存在」的刪除當作已刪） */
export function pushedChanges(results: { kind: string; id: string; status: string; record?: { rev: number; deleted: boolean; data: Rec } }[]): ServerRecord[] {
  const out: ServerRecord[] = [];
  for (const r of results) {
    if (r.record) out.push({ kind: r.kind, id: r.id, rev: r.record.rev, deleted: r.record.deleted, data: r.record.data });
    else if (r.status === "missing") out.push({ kind: r.kind, id: r.id, rev: 0, deleted: true, data: {} });
  }
  return out;
}
