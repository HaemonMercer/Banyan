import { keyOf, type Op, type SyncState } from "../drawer/vaultSync";
import type { DocKind } from "../drawer/vaultDocs";
import { docMeta, isMetaKind, usableMeta, type DocMeta, type MetaKind } from "./docMeta";

/**
 * Notion 模式的同步（純函式；I/O 在 `drawer/vault.ts`）：日記、頁面、每天的白板、Desk 檔案用到才下載。
 *
 * - 索引：`GET /api/v1/index` 拉每一份的 rev、有沒有刪掉、`meta`（`docMeta.ts` 的摘要），存在這台（IndexedDB）。
 *   清單與「看全部文件的功能」（`Docs.view`）用它；內容只有打開（讀進記憶體）的文件才有。
 * - 拉：只有讀進來的文件，索引的 rev 比基準版新，才下載那一份（`GET /api/v1/{kind}/{id}`）再照舊合併。
 * - 推：只看讀進來的文件。沒讀進來＝不知道內容，什麼都不送；**只有讀進來、而且變成空白的才是刪除**
 *   （使用者按了刪除）。所以快取不見了、換到空資料夾，都不會刪掉 Vault 上的東西。
 * - 每一筆 upsert 帶著 `meta`，別台裝置不必下載內容就有索引。舊紀錄沒有索引的，補一下（`{ op: "meta" }`）。
 */

/** 用到才下載的種類（範本、樣式、Drawer 很小，照舊整份同步） */
export const LAZY_KINDS: MetaKind[] = ["journals", "pages", "dayboards", "desk"];
export const isLazyKind = (k: string): k is MetaKind => (LAZY_KINDS as string[]).includes(k);

export interface IndexEntry {
  rev: number;
  deleted: boolean;
  meta: unknown;
}

/** 鍵是 `種類/id` */
export type VaultIndex = Record<string, IndexEntry>;

export interface IndexState {
  /** 索引拉到哪個修訂號 */
  since: number;
  entries: VaultIndex;
}

export const emptyIndex = (): IndexState => ({ since: 0, entries: {} });

export interface IndexChange extends IndexEntry {
  kind: string;
  id: string;
}

/** 併入一頁索引的變更（只記用到才下載的種類） */
export function applyIndexPage(ix: IndexState, changes: IndexChange[], next: number): IndexState {
  const entries = { ...ix.entries };
  for (const c of changes) {
    if (!isLazyKind(c.kind)) continue;
    entries[keyOf(c.kind, c.id)] = { rev: c.rev, deleted: c.deleted, meta: c.meta ?? null };
  }
  return { since: Math.max(ix.since, next), entries };
}

/** 自己剛算好、剛送出的索引（不用等下一次拉） */
export function setIndexEntry(ix: IndexState, kind: string, id: string, e: IndexEntry): IndexState {
  return { ...ix, entries: { ...ix.entries, [keyOf(kind, id)]: e } };
}

/** 這一種在 Vault 上還在的文件 → 摘要（沒有可用的索引時是空字串，等補上） */
export function digestsOf(ix: IndexState, kind: MetaKind): Record<string, string> {
  const out: Record<string, string> = {};
  const prefix = `${kind}/`;
  for (const [key, e] of Object.entries(ix.entries)) {
    if (!key.startsWith(prefix) || e.deleted) continue;
    out[key.slice(prefix.length)] = usableMeta(e.meta) ? e.meta.d : "";
  }
  return out;
}

const baseRev = (state: SyncState, kind: string, id: string) => state.base[keyOf(kind, id)]?.rev;

/** 讀進來的文件裡，Vault 上有比較新的版本（或還沒有基準版）要下載的 */
export function staleLoaded(kind: MetaKind, loaded: Record<string, string>, ix: IndexState, state: SyncState): string[] {
  const out: string[] = [];
  for (const id of Object.keys(loaded)) {
    const e = ix.entries[keyOf(kind, id)];
    if (!e) continue;
    const b = baseRev(state, kind, id);
    if (b === undefined ? !e.deleted : e.rev > b) out.push(id);
  }
  return out;
}

/** Vault 上刪掉了、這台留著快取但沒讀進來的：清掉快取（不是使用者在這台刪的，不送任何東西） */
export function remoteDeleted(kind: MetaKind, loaded: Record<string, string>, ix: IndexState, state: SyncState): string[] {
  const out: string[] = [];
  const prefix = `${kind}/`;
  for (const key of Object.keys(state.base)) {
    if (!key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length);
    if (id in loaded) continue;
    if (ix.entries[key]?.deleted) out.push(id);
  }
  return out;
}

const blank = (s: string | undefined) => !s || !s.trim();

/**
 * 要送出的操作：讀進來的文件和基準版不同的送 upsert（帶 meta）；讀進來、被改成空白（`cleared`：使用者刪的）、
 * 基準版有內容的送刪除。沒讀進來的完全不看；讀進來就是空白的（讀的時候出了差錯）不送。
 */
export function planLazyPush(kind: DocKind, loaded: Record<string, string>, state: SyncState, cleared: (id: string) => boolean = () => false): Op[] {
  const ops: Op[] = [];
  for (const [id, text] of Object.entries(loaded)) {
    const b = state.base[keyOf(kind, id)]?.data?.text;
    const base = typeof b === "string" ? b : undefined;
    if (blank(text)) {
      if (!blank(base) && cleared(id)) ops.push({ op: "delete", kind, id, base: state.base[keyOf(kind, id)].rev });
      continue;
    }
    if (base === text) continue;
    const meta = isMetaKind(kind) ? docMeta(kind, text) : null;
    ops.push({ op: "upsert", kind, id, data: { id, text }, prev: base === undefined ? null : { id, text: base }, ...(meta ? { meta } : {}) });
  }
  return ops;
}

/** Vault 上還在、但沒有可用索引的（舊紀錄、計算規則改版）：讀進來的直接算，其他要先下載 */
export function missingMeta(kind: MetaKind, ix: IndexState): string[] {
  const out: string[] = [];
  const prefix = `${kind}/`;
  for (const [key, e] of Object.entries(ix.entries)) {
    if (key.startsWith(prefix) && !e.deleted && !usableMeta(e.meta)) out.push(key.slice(prefix.length));
  }
  return out;
}

export type { DocMeta };

/** 上次打開的時間（鍵是 `種類/id`）；定期清理下載副本用 */
export type OpenedTimes = Record<string, number>;

/**
 * 很久沒打開、可以從這台清掉的下載副本（定期清理）：快取裡有、沒讀進記憶體、有基準版（Vault 上有一樣的），
 * 上次打開在 `cutoff` 以前。沒記過打開時間的回傳在 `unknown`（呼叫的人記成現在，從現在開始算）。
 * 內容和基準版一不一樣要讀檔才知道，由呼叫的人再比一次（改過、還沒送出的不清）。
 */
export function staleCopies(
  kind: MetaKind,
  cached: string[],
  loaded: Record<string, string>,
  opened: OpenedTimes,
  state: SyncState,
  cutoff: number,
): { stale: string[]; unknown: string[] } {
  const stale: string[] = [];
  const unknown: string[] = [];
  for (const id of cached) {
    const key = keyOf(kind, id);
    if (id in loaded || typeof state.base[key]?.data?.text !== "string") continue;
    const at = opened[key];
    if (at === undefined) unknown.push(id);
    else if (at <= cutoff) stale.push(id);
  }
  return { stale, unknown };
}

/**
 * 「Upload everything on this device」：這台資料夾裡的文件（讀不讀進來都算）對照剛從頭拉的 Vault 索引決定送什麼。
 * - Vault 上沒有：送 upsert（`prev: null`，不管同步狀態記得什麼：同一個網址換了伺服器時，舊的基準版不能當成「Vault 已經有」）。
 * - Vault 上有、基準版就是 Vault 現在的版本、這台改過：照一般的修改送（`prev`＝基準版）。
 * - Vault 上有但這台的基準版不是那一版：要先下載合併，交給打開文件時的一般同步，這裡不送（算 `onVault`）。
 * - Vault 上刪掉的：不送（不把別台刪掉的復活）。
 * 只加、只改，不刪任何東西。
 */
export function planUploadAll(
  kind: MetaKind,
  local: Record<string, string>,
  ix: IndexState,
  state: SyncState,
): { ops: Op[]; onVault: number; deleted: number } {
  const ops: Op[] = [];
  let onVault = 0;
  let deleted = 0;
  for (const [id, text] of Object.entries(local)) {
    if (blank(text)) continue;
    const key = keyOf(kind, id);
    const e = ix.entries[key];
    const meta = docMeta(kind, text);
    const withMeta = meta ? { meta } : {};
    if (!e) {
      ops.push({ op: "upsert", kind, id, data: { id, text }, prev: null, ...withMeta });
      continue;
    }
    if (e.deleted) {
      deleted++;
      continue;
    }
    const b = state.base[key];
    const base = typeof b?.data?.text === "string" ? (b.data.text as string) : undefined;
    if (b && b.rev === e.rev && base !== undefined && base !== text) {
      ops.push({ op: "upsert", kind, id, data: { id, text }, prev: { id, text: base }, ...withMeta });
    } else onVault++;
  }
  return { ops, onVault, deleted };
}
