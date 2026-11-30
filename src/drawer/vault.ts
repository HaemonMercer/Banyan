import { useMemo, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "../shell/platform";
import { call, hasBackend, WEB } from "../shell/backend";
import { mediaUrl, setMediaFetcher } from "../editor/media";
import type { Library } from "./model";
import { applyServer, emptyState, keyOf, planPush, pushedChanges, type Op, type ServerRecord, type SyncState } from "./vaultSync";
import { othersOnline, startLive, stopLive } from "./vaultLive";
import { applyDocChanges, DOC_KINDS, isDocKind, mediaRefs, planDocPush, sentTexts, type DocKind } from "./vaultDocs";
import type { DocStore } from "../journal/useJournals";
import { META_VERSION, docMeta, isMetaKind, type MetaKind } from "../vault/docMeta";
import { idbGet, idbSet } from "../vault/idb";
import {
  applyIndexPage,
  digestsOf,
  emptyIndex,
  isLazyKind,
  LAZY_KINDS,
  missingMeta,
  planLazyPush,
  remoteDeleted,
  setIndexEntry,
  staleLoaded,
  type IndexChange,
  type IndexState,
} from "../vault/lazySync";

/**
 * Banyan Vault：所有資料（Drawer、日記、頁面、每天的白板、Desk 檔案與範本、樣式、媒體檔）和自己的資料伺服器
 * （banyan-vault 的 banyan-api，一個容器）同步。像 Notion 一樣在每台裝置都看到同一份，但資料在自己手上。
 *
 * - 登入：伺服器網址＋密碼，`POST /api/v1/login` 換一個這台裝置專用的 token（`Authorization: Bearer`）；
 *   登出時 `DELETE /api/v1/login` 撤銷。token 被拒絕（伺服器換了密碼、撤銷）就算登出，提示重新登入。
 * - 設定（網址、token）存在 localStorage（`banyan.vault`）；同步狀態（`since`、每筆的伺服器版本）依伺服器＋帳號分開存。
 *   本機的資料夾照舊是本體（離線照常用），同步只是把兩邊對齊。
 * - 一輪同步：拉 → 推 → 套用推的結果 → 媒體檔（文件與文獻庫用到的 `media/檔名`：本機有、伺服器沒有的上傳；
 *   檔名是內容雜湊，兩邊同一個名稱）。合併規則：Drawer 在 `vaultSync.ts`、文件在 `vaultDocs.ts`。
 * - 媒體檔用到才下載：畫面要顯示、匯出、預覽本機沒有的檔案時（`editor/media.ts` 的 `fetchMissingMedia`）才向 Vault 拿；
 *   設定裡開了「Keep every file on this device」（`offline`）才在每一輪把伺服器有、本機沒有的全部下載。
 * - 啟動時先登入（`VaultGate.tsx`）：沒登入、也沒選「不用 Vault」（`skipVaultGate`）就先出現登入畫面。
 * - 什麼時候同步：App 啟動、每分鐘、視窗拿回焦點、資料改了之後幾秒（`vaultDataChanged`）。
 * - App 用 `startVaultSync` 交出讀寫文獻庫的方法；設定畫面（`VaultSettings.tsx`）用 `subscribeVault`／`vaultStatus` 看狀態。
 */

export interface VaultConfig {
  /** banyan-api 的網址 */
  url: string;
  /** 伺服器回報的帳號 */
  user: string;
  /** 這台裝置的 token（登出是空的） */
  token: string;
  on: boolean;
  /** 所有媒體檔都下載到這台（離線也能看）；預設只下載用到的 */
  offline?: boolean;
}

export interface VaultHost {
  getLibrary: () => Library;
  /** 同步呼叫 fn（App 的 `modifyLibrary`：拿最新的文獻庫改） */
  modify: (fn: (lib: Library) => Library) => void;
  /** 各種文件（`useDocSource`）；還沒讀完的種類 `get` 回傳 null，這一輪略過 */
  docs: Partial<Record<DocKind, DocSource>>;
  /** 資料夾的位置（桌面版可以換資料夾）：同步狀態屬於某個資料夾，換到別的資料夾要從頭比對，不能把「這裡沒有」當成刪掉 */
  folder?: string;
  /**
   * 用到才下載（Notion 模式，`vaultLazy()`）：日記、頁面、每天的白板、Desk 檔案底下的本機資料夾（快取）。
   * 有它就走 `syncLazy`：`docs` 的這幾種只有讀進來的文件。
   */
  lazy?: Partial<Record<MetaKind, DocStore>>;
}

export interface DocSource {
  /** 全部文件（鍵 → 內容；空白＝沒有）；還沒讀完是 null */
  get: () => Record<string, string> | null;
  /** 寫一份（空字串＝刪掉） */
  set: (key: string, text: string) => void;
  /** 這份是不是被改成空白的（`Docs.cleared`）；用到才下載的同步只把這種當成刪除 */
  cleared?: (key: string) => boolean;
}

/** 把一組 `useDocs` 包成同步用的文件來源：寫入後馬上讀得到（不等重新 render） */
export function useDocSource(docs: {
  contents: Record<string, string>;
  ready: boolean;
  update: (key: string, content: string) => void;
  cleared?: (key: string) => boolean;
}): DocSource {
  const ref = useRef(docs.contents);
  ref.current = docs.contents;
  const ready = useRef(docs.ready);
  ready.current = docs.ready;
  const { update, cleared } = docs;
  return useMemo(
    () => ({
      get: () => (ready.current ? ref.current : null),
      set: (key: string, text: string) => {
        ref.current = { ...ref.current, [key]: text };
        update(key, text);
      },
      cleared,
    }),
    [update, cleared],
  );
}

export interface VaultStatus {
  phase: "off" | "idle" | "syncing" | "error";
  /** 最後一次成功的時間 */
  last?: number;
  error?: string;
  /** 最後一輪推了幾筆、拉到幾筆變更、檔案上傳／下載幾個 */
  pushed: number;
  pulled: number;
  uploaded: number;
  downloaded: number;
  /** 最後一輪沒能上傳／下載的檔案（其他資料照常同步，下一輪再試） */
  mediaFailed?: { name: string; error: string }[];
  /** 伺服器上還沒處理的衝突 */
  conflicts: number;
}

/**
 * Vault 提供的網頁版開在共用空間（`/s/<id>/`）時，設定和個人的分開存（localStorage 是整個網站共用的）。
 * 鍵要和 banyan-vault 的登入頁（`web_login.html`）一樣。
 */
export function spacePrefix(): string {
  return WEB ? (/^\/s\/[a-z0-9-]+/.exec(location.pathname)?.[0] ?? "") : "";
}
const CONFIG_KEY = spacePrefix() ? `banyan.vault@${spacePrefix()}` : "banyan.vault";
const DEVICE_KEY = "banyan.vaultDevice";
const STATE_PREFIX = "banyan.vaultState:";
export const DEFAULT_URL = "http://localhost:9300";
const INTERVAL = 60_000;
const AFTER_EDIT = 3_000;
/** 有別人同時在線上時，修改要快一點送出（多人同時編輯） */
const AFTER_EDIT_LIVE = 400;
/** 收到別台裝置改了東西的通知，等一下下再拉（同一批通知只拉一次） */
const AFTER_REMOTE = 150;

/* ─── 設定與狀態的儲存 ─── */

export function loadVaultConfig(): VaultConfig {
  try {
    const v = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? "null");
    if (v && typeof v === "object") {
      const token = String(v.token ?? "");
      // 舊版（oCIS 登入、App token）的設定不能用了，要重新登入
      const on = v.on === true && /^[0-9a-f]{64}$/.test(token);
      return { url: String(v.url || DEFAULT_URL), user: String(v.user ?? ""), token: on ? token : "", on, offline: v.offline === true };
    }
  } catch {
    /* 讀不到就用預設 */
  }
  return { url: DEFAULT_URL, user: "", token: "", on: false };
}

function saveVaultConfig(cfg: VaultConfig) {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    /* 記不住就只在這次有效 */
  }
}

/** 這台裝置的 id（即時連線的 presence 用來認出自己） */
export const vaultDeviceId = (): string => deviceId();

function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = `banyan-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return "banyan";
  }
}

/** 給人看的裝置名稱（Vault 的驗證頁列出每台裝置用）：桌面版或網頁版＋作業系統 */
function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  const app = "__TAURI_INTERNALS__" in window ? "Desktop" : hasBackend() ? `Web (${location.host})` : `Browser (${location.host})`;
  return os ? `${app} · ${os}` : app;
}

const base = (url: string) => url.trim().replace(/\/+$/, "");
const stateKey = (cfg: VaultConfig) => `${STATE_PREFIX}${base(cfg.url)}|${cfg.user}`;

/** 存起來的同步狀態記住它屬於哪個資料夾（`folder`）；舊版沒記的當成目前這個 */
type StoredState = SyncState & { folder?: string };

function loadState(cfg: VaultConfig, folder: string): SyncState {
  try {
    const v = JSON.parse(localStorage.getItem(stateKey(cfg)) ?? "null") as StoredState | null;
    if (v && typeof v.since === "number" && v.base && typeof v.base === "object" && (v.folder === undefined || v.folder === folder)) {
      return { since: v.since, base: v.base };
    }
  } catch {
    /* 從頭同步 */
  }
  return emptyState();
}

/**
 * 本機什麼都沒有、同步狀態卻記得伺服器上有資料：這是新的（或被清空的）資料夾，不是使用者刪光了。
 * 照舊比對會把伺服器上的全部刪掉，所以從頭同步（全部拉下來）。
 */
export function looksWiped(state: SyncState, lib: Library, docs: Record<string, string>[]): boolean {
  if (!Object.keys(state.base).length) return false;
  const l = lib as unknown as Record<string, unknown>;
  const libCount = ["items", "collections", "folders", "files"].reduce((n, k) => n + (Array.isArray(l[k]) ? (l[k] as unknown[]).length : 0), 0);
  return libCount === 0 && docs.every((all) => Object.values(all).every((t) => !t.trim()));
}

function saveState(cfg: VaultConfig, state: SyncState, folder: string) {
  try {
    localStorage.setItem(stateKey(cfg), JSON.stringify({ ...state, folder } satisfies StoredState));
  } catch (e) {
    console.error("Couldn't keep the Vault sync state", e);
  }
}

/* ─── HTTP ─── */

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(`Couldn't reach ${new URL(url).origin}`);
  }
}

async function api<T>(cfg: VaultConfig, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${cfg.token}`);
  if (typeof init.body === "string") headers.set("content-type", "application/json");
  const res = await request(base(cfg.url) + path, { ...init, headers });
  if (!res.ok) {
    if (res.status === 401) {
      // token 被拒絕（伺服器換了密碼或撤銷了）：算登出
      saveVaultConfig({ ...loadVaultConfig(), on: false, token: "" });
      stopLive();
      throw new Error("The Vault signed this device out. Sign in again.");
    }
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ? `${body.error} (${res.status})` : `The Vault answered ${res.status}`);
  }
  return (res.headers.get("content-type")?.includes("json") ? res.json() : res.arrayBuffer()) as Promise<T>;
}

/* ─── 狀態（設定畫面用） ─── */

let status: VaultStatus = { phase: "off", pushed: 0, pulled: 0, uploaded: 0, downloaded: 0, conflicts: 0 };
const listeners = new Set<() => void>();

function setStatus(patch: Partial<VaultStatus>) {
  status = { ...status, ...patch };
  for (const l of listeners) l();
}

export const subscribeVault = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const vaultStatus = () => status;

/* ─── 同步 ─── */

interface ServerConflict {
  cid: number;
  kind: string;
  id: string;
  field: string;
  kept: unknown;
  lost: unknown;
  at: number;
  device: string;
}

/** 這一輪讀得到的文件（還沒讀完的種類不在裡面） */
function docSnapshot(host: VaultHost): [DocKind, DocSource, Record<string, string>][] {
  const out: [DocKind, DocSource, Record<string, string>][] = [];
  for (const kind of DOC_KINDS) {
    const src = host.docs[kind];
    const all = src?.get();
    if (src && all) out.push([kind, src, all]);
  }
  return out;
}

/** 一次推太多（第一次同步整個資料夾）會超過伺服器的上限，分批送 */
const BATCH_BYTES = 8 * 1024 * 1024;

function batches(ops: Op[]): Op[][] {
  const out: Op[][] = [];
  let cur: Op[] = [];
  let size = 0;
  for (const op of ops) {
    const n = JSON.stringify(op).length;
    if (cur.length && (size + n > BATCH_BYTES || cur.length >= 500)) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(op);
    size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** 一輪同步 */
/** upsert 的文件附上索引（`vault/docMeta.ts`） */
function withMeta(op: Op): Op {
  if (op.op !== "upsert" || !isMetaKind(op.kind) || "meta" in op || typeof op.data.text !== "string") return op;
  const meta = docMeta(op.kind, op.data.text);
  return meta ? { ...op, meta } : op;
}

async function syncOnce(cfg: VaultConfig, host: VaultHost): Promise<void> {
  if (host.lazy) return syncLazy(cfg, host);
  const folder = host.folder ?? "";
  let state = loadState(cfg, folder);
  if (looksWiped(state, host.getLibrary(), docSnapshot(host).map(([, , all]) => all))) {
    console.warn("Vault: this folder is empty; downloading everything instead of deleting it on the Vault");
    state = emptyState();
  }
  /** 套用伺服器的變更：Drawer 的進文獻庫，文件的寫回各自的來源 */
  const apply = (changes: ServerRecord[], sent?: Map<string, unknown>) => {
    if (!changes.length) return;
    const lib = changes.filter((c) => !isDocKind(c.kind));
    if (lib.length) {
      host.modify((l) => {
        const r = applyServer(l, state, lib, sent as Map<string, Record<string, unknown>> | undefined);
        state = r.state;
        return r.lib;
      });
    }
    for (const [kind, src, all] of docSnapshot(host)) {
      if (!changes.some((c) => c.kind === kind)) continue;
      const r = applyDocChanges(kind, all, state, changes, sent as Map<string, string> | undefined);
      state = r.state;
      for (const [key, text] of r.set) src.set(key, text);
    }
  };
  // 拉：先把別台的修改併進來，推的時候基準版才是最新的（不會有假的衝突）
  let pulled = 0;
  for (;;) {
    const page = await api<{ next: number; more: boolean; changes: ServerRecord[] }>(cfg, `/api/v1/sync?since=${state.since}&device=${encodeURIComponent(deviceId())}&name=${encodeURIComponent(deviceName())}`);
    apply(page.changes);
    pulled += page.changes.length;
    state = { ...state, since: page.next };
    saveState(cfg, state, folder);
    if (!page.more) break;
  }
  // 推（文件帶著索引，用到才下載的裝置不必下載內容就有索引）
  const ops: Op[] = [...planPush(host.getLibrary(), state), ...docSnapshot(host).flatMap(([kind, , all]) => planDocPush(kind, all, state))].map(withMeta);
  for (const batch of batches(ops)) {
    const res = await api<{ results: Parameters<typeof pushedChanges>[0] }>(cfg, "/api/v1/sync", {
      method: "POST",
      body: JSON.stringify({ device: deviceId(), ops: batch }),
    });
    const sent = new Map<string, unknown>([
      ...batch.flatMap((o) => (o.op === "upsert" && !isDocKind(o.kind) ? [[keyOf(o.kind, o.id), o.data] as const] : [])),
      ...sentTexts(batch),
    ]);
    apply(pushedChanges(res.results), sent);
    saveState(cfg, state, folder);
  }
  const files = hasBackend() ? await syncMedia(cfg, host) : { uploaded: 0, downloaded: 0, mediaFailed: [] };
  const { conflicts } = await api<{ conflicts: ServerConflict[] }>(cfg, "/api/v1/conflicts");
  setStatus({ phase: "idle", last: Date.now(), error: undefined, pushed: ops.length, pulled, ...files, conflicts: conflicts.length });
}

/* ─── 用到才下載（Notion 模式）：索引、打開才下載、只送讀進來的文件 ─── */

/** 登入 Vault 就是用到才下載（桌面版與 Vault 提供的網頁版；Docker 版沒有 Vault，照舊） */
export function vaultLazy(): boolean {
  return loadVaultConfig().on;
}

/** 這個 Vault＋帳號（網頁版的快取依它分開；共用空間的網址不同） */
export function vaultScope(): string {
  const cfg = loadVaultConfig();
  return `${base(cfg.url)}|${cfg.user}`;
}

/** 索引（存在 IndexedDB，依伺服器＋帳號＋資料夾分開） */
let ix: IndexState = emptyIndex();
let ixFolder = "";
let ixLoaded = false;
let resolveIx: () => void = () => {};
const ixReady = new Promise<void>((r) => (resolveIx = r));
const ixListeners = new Set<() => void>();
/** 這次開 App 之後成功拉過索引（之前存的索引可能是舊的：別台後來新增的文件不在裡面） */
let ixPulled = false;
let pullingIx: Promise<void> | null = null;
/** 打開文件時剛下載的版本：下一輪同步開頭記成基準版（不在同步途中改同步狀態） */
const fetchedBase = new Map<string, { rev: number; text: string }>();

const ixKey = (cfg: VaultConfig, folder: string) => `index|${base(cfg.url)}|${cfg.user}|${folder}`;
const adoptedKey = (cfg: VaultConfig, folder: string) => `adopted|${base(cfg.url)}|${cfg.user}|${folder}`;

function setIx(next: IndexState) {
  ix = next;
  void idbSet(ixKey(loadVaultConfig(), ixFolder), ix);
  for (const l of ixListeners) l();
}

/** App 一開始呼叫（知道資料夾的位置才知道用哪一份索引）；在那之前 `vaultDocStore` 的清單等著 */
export async function initVaultIndex(folder: string): Promise<void> {
  ixFolder = folder;
  const saved = await idbGet<IndexState>(ixKey(loadVaultConfig(), folder));
  ix = saved && typeof saved.since === "number" && saved.entries ? saved : emptyIndex();
  // 第一次（還沒有索引）：先拉一次，清單才完整
  if (!ix.since && loadVaultConfig().on) await pullIndex(loadVaultConfig()).catch((e) => console.error("Vault: couldn't get the index", e));
  ixLoaded = true;
  resolveIx();
  for (const l of ixListeners) l();
}

async function pullIndex(cfg: VaultConfig): Promise<number> {
  let n = 0;
  for (;;) {
    const page = await api<{ next: number; more: boolean; changes: IndexChange[] }>(
      cfg,
      `/api/v1/index?since=${ix.since}&device=${encodeURIComponent(deviceId())}&name=${encodeURIComponent(deviceName())}`,
    );
    n += page.changes.length;
    setIx(applyIndexPage(ix, page.changes, page.next));
    if (!page.more) {
      ixPulled = true;
      return n;
    }
  }
}

/** 從 Vault 下載一份（找不到＝刪掉了） */
async function fetchRecord(cfg: VaultConfig, kind: string, id: string): Promise<ServerRecord> {
  try {
    const r = await api<{ id: string; rev: number; deleted: boolean; data: Record<string, unknown> }>(cfg, `/api/v1/${kind}/${encodeURIComponent(id)}`);
    return { kind, id, rev: r.rev, deleted: r.deleted, data: r.data ?? {} };
  } catch (e) {
    if (e instanceof Error && e.message.includes("404")) return { kind, id, rev: ix.entries[keyOf(kind, id)]?.rev ?? 0, deleted: true, data: {} };
    throw e;
  }
}

/**
 * 用到才下載的文件來源：清單＝Vault 的索引＋這台的快取（還沒送上去的新文件）；
 * 讀＝快取有就用快取（比較舊的話，同步會下載新版再合併），沒有才向 Vault 下載並存進快取；寫＝寫進快取（同步送出）。
 */
export function vaultDocStore(kind: MetaKind, local: DocStore): DocStore {
  const live = () => digestsOf(ix, kind);
  return {
    async list() {
      await ixReady;
      const cached = await local.list().catch(() => [] as string[]);
      // 快取裡、但 Vault 上已經刪掉的不列（同步會清掉快取）
      return [...new Set([...Object.keys(live()), ...cached.filter((k) => !ix.entries[keyOf(kind, k)]?.deleted)])];
    },
    async read(key) {
      const cached = await local.read(key);
      if (cached.trim()) return cached;
      // 索引還沒讀好就判斷「Vault 上沒有」會把有內容的文件當成空白（空白＝刪掉）：一定要等
      await ixReady;
      let e = ix.entries[keyOf(kind, key)];
      if (!e && !ixPulled) {
        // 索引裡沒有，但索引可能是舊的（或離線時根本沒拉到）：先拉一次（同時讀好幾份只拉一次）
        pullingIx ??= pullIndex(loadVaultConfig())
          .then(() => {})
          .catch((err) => console.error("Vault: couldn't get the index", err))
          .finally(() => (pullingIx = null));
        await pullingIx;
        e = ix.entries[keyOf(kind, key)];
      }
      // 還是不能確定 Vault 上有沒有：直接問那一份（找不到＝沒有；連不上就丟錯，不能當成空白）
      if (!e && !ixPulled) e = { rev: 0, deleted: false, meta: null };
      if (!e || e.deleted) return "";
      const rec = await fetchRecord(loadVaultConfig(), kind, key);
      const text = !rec.deleted && typeof rec.data.text === "string" ? rec.data.text : "";
      fetchedBase.set(keyOf(kind, key), { rev: rec.rev, text });
      if (text) await local.write(key, text).catch((err) => console.error("Vault: couldn't keep a copy", key, err));
      return text;
    },
    write: (key, content) => local.write(key, content),
    rename: local.rename ? (from, to) => local.rename!(from, to) : undefined,
    lazy: {
      digests: () => (ixLoaded ? live() : null),
      deleted: (key) => !!ix.entries[keyOf(kind, key)]?.deleted,
      subscribe: (cb) => {
        ixListeners.add(cb);
        return () => void ixListeners.delete(cb);
      },
    },
  };
}

/** 一輪最多補幾份的索引（舊紀錄要先下載才能算） */
const BACKFILL = 25;

async function syncLazy(cfg: VaultConfig, host: VaultHost): Promise<void> {
  const folder = host.folder ?? "";
  if (folder !== ixFolder) await initVaultIndex(folder);
  let state = loadState(cfg, folder);
  // 打開文件時下載的版本記成基準版（還沒有、或比較新才記）
  for (const [key, f] of fetchedBase) {
    const b = state.base[key];
    if (!b || b.rev < f.rev) state = { ...state, base: { ...state.base, [key]: { rev: f.rev, data: { id: key.slice(key.indexOf("/") + 1), text: f.text } } } };
  }
  fetchedBase.clear();
  const apply = (changes: ServerRecord[], sent?: Map<string, unknown>) => {
    if (!changes.length) return;
    const lib = changes.filter((c) => !isDocKind(c.kind));
    if (lib.length) {
      host.modify((l) => {
        const r = applyServer(l, state, lib, sent as Map<string, Record<string, unknown>> | undefined);
        state = r.state;
        return r.lib;
      });
    }
    for (const [kind, src, all] of docSnapshot(host)) {
      if (!changes.some((c) => c.kind === kind)) continue;
      const r = applyDocChanges(kind, all, state, changes, sent as Map<string, string> | undefined);
      state = r.state;
      for (const [key, text] of r.set) src.set(key, text);
    }
  };

  /** 送出一批操作，套用結果（用到才下載的種類順便更新基準版與索引）；回傳送了幾個 */
  const pushOps = async (all: Op[]): Promise<number> => {
    for (const batch of batches(all)) {
      const res = await api<{ results: Parameters<typeof pushedChanges>[0] }>(cfg, "/api/v1/sync", {
        method: "POST",
        body: JSON.stringify({ device: deviceId(), ops: batch }),
      });
      const sent = new Map<string, unknown>([
        ...batch.flatMap((o) => (o.op === "upsert" && !isDocKind(o.kind) ? [[keyOf(o.kind, o.id), o.data] as const] : [])),
        ...sentTexts(batch),
      ]);
      const changes = pushedChanges(res.results);
      apply(changes, sent);
      for (const c of changes) {
        if (!isLazyKind(c.kind)) continue;
        const key = keyOf(c.kind, c.id);
        // 沒讀進來的（第一次送上去的快取）`apply` 不會記基準版，這裡記
        if (c.deleted) {
          const { [key]: _gone, ...rest } = state.base;
          state = { ...state, base: rest };
        } else if (!state.base[key] || state.base[key].rev < c.rev) {
          const op = batch.find((o) => o.kind === c.kind && o.id === c.id);
          const text = typeof c.data?.text === "string" ? c.data.text : op?.op === "upsert" ? String(op.data.text ?? "") : "";
          state = { ...state, base: { ...state.base, [key]: { rev: c.rev, data: { id: c.id, text } } } };
        }
        const op = batch.find((o) => o.kind === c.kind && o.id === c.id);
        const meta = op?.op === "upsert" ? (op.meta ?? null) : (ix.entries[key]?.meta ?? null);
        setIx(setIndexEntry(ix, c.kind, c.id, { rev: c.rev, deleted: c.deleted, meta: c.deleted ? null : meta }));
      }
      saveState(cfg, state, folder);
    }
    return all.length;
  };

  // 1. 第一次在這個資料夾登入：資料夾裡已有的送上去一次（和基準版一樣的不送；只送有內容的，不會刪任何東西）
  let pushed = 0;
  if (!(await idbGet<boolean>(adoptedKey(cfg, folder)))) {
    const ops: Op[] = [];
    for (const kind of LAZY_KINDS) {
      const local = host.lazy?.[kind];
      if (!local) continue;
      const keys = await local.list().catch(() => [] as string[]);
      const texts: Record<string, string> = {};
      for (const k of keys) {
        const t = await local.read(k).catch(() => "");
        if (t.trim()) texts[k] = t;
      }
      ops.push(...planLazyPush(kind, texts, state));
    }
    pushed += await pushOps(ops);
    await idbSet(adoptedKey(cfg, folder), true);
  }

  // 2. 拉：範本、樣式、Drawer 照舊整份（伺服器略過用到才下載的種類），日記、頁面、白板、Desk 只拉索引
  let pulled = 0;
  for (;;) {
    const page = await api<{ next: number; more: boolean; changes: ServerRecord[] }>(
      cfg,
      `/api/v1/sync?since=${state.since}&skip=${LAZY_KINDS.join(",")}&device=${encodeURIComponent(deviceId())}&name=${encodeURIComponent(deviceName())}`,
    );
    // 不認得 skip 的伺服器：用到才下載的種類在這裡不處理（看索引）
    const eager = page.changes.filter((c) => !isLazyKind(c.kind));
    apply(eager);
    pulled += eager.length;
    state = { ...state, since: page.next };
    saveState(cfg, state, folder);
    if (!page.more) break;
  }
  pulled += await pullIndex(cfg);

  // 3. 讀進來的文件有新版本：下載、合併；Vault 上刪掉而沒讀進來的：清掉快取（不送任何東西）
  for (const kind of LAZY_KINDS) {
    const src = host.docs[kind];
    const loaded = src?.get();
    if (!src || !loaded) continue;
    const recs: ServerRecord[] = [];
    for (const id of staleLoaded(kind, loaded, ix, state)) recs.push(await fetchRecord(cfg, kind, id));
    apply(recs);
    for (const id of remoteDeleted(kind, loaded, ix, state)) {
      const { [keyOf(kind, id)]: _gone, ...rest } = state.base;
      state = { ...state, base: rest };
      void host.lazy?.[kind]?.write(id, "").catch(() => {});
    }
    saveState(cfg, state, folder);
  }

  // 4. 推：用到才下載的種類只看讀進來的文件；範本、樣式、Drawer 照舊
  const ops: Op[] = [
    ...planPush(host.getLibrary(), state),
    ...docSnapshot(host).flatMap(([kind, src, all]) =>
      isLazyKind(kind) ? planLazyPush(kind, all, state, src.cleared) : planDocPush(kind, all, state).map(withMeta),
    ),
  ];
  pushed += await pushOps(ops);

  // 5. 舊紀錄補索引（讀進來的直接算，其他先下載）
  // 下載是有限的（一輪 BACKFILL 份）；補不了的（Vault 上其實刪了、內容是空的）在索引裡記好，下一輪不會再卡在前面
  const metaOps: Op[] = [];
  let budget = BACKFILL;
  for (const kind of LAZY_KINDS) {
    const loaded = host.docs[kind]?.get() ?? {};
    for (const id of missingMeta(kind, ix)) {
      if (budget <= 0) break;
      const e = ix.entries[keyOf(kind, id)];
      let text = loaded[id] ?? "";
      if (!text.trim()) {
        budget--;
        const r = await fetchRecord(cfg, kind, id);
        if (r.deleted) {
          if (e) setIx(setIndexEntry(ix, kind, id, { ...e, deleted: true, meta: null }));
          continue;
        }
        text = typeof r.data.text === "string" ? r.data.text : "";
      }
      const meta = docMeta(kind, text);
      if (!meta) {
        // 內容是空的：這台的索引記一個空的摘要（不送出），之後不再下載它
        if (e) setIx(setIndexEntry(ix, kind, id, { ...e, meta: { v: META_VERSION, d: "" } }));
        continue;
      }
      metaOps.push({ op: "meta", kind, id, meta });
      if (e) setIx(setIndexEntry(ix, kind, id, { ...e, meta }));
    }
  }
  if (metaOps.length) await api(cfg, "/api/v1/sync", { method: "POST", body: JSON.stringify({ device: deviceId(), ops: metaOps }) });

  // 6. 「Make everything available offline」：還沒下載的也下載進快取（一輪最多 OFFLINE_BATCH 份，下一輪接著）
  if (cfg.offline) {
    let n = 0;
    for (const kind of LAZY_KINDS) {
      const local = host.lazy?.[kind];
      if (!local) continue;
      const cached = new Set(await local.list().catch(() => [] as string[]));
      for (const id of Object.keys(digestsOf(ix, kind))) {
        if (cached.has(id) || n >= OFFLINE_BATCH) continue;
        const rec = await fetchRecord(cfg, kind, id);
        const text = !rec.deleted && typeof rec.data.text === "string" ? rec.data.text : "";
        if (!text) continue;
        await local.write(id, text);
        state = { ...state, base: { ...state.base, [keyOf(kind, id)]: { rev: rec.rev, data: { id, text } } } };
        n++;
      }
    }
    if (n) saveState(cfg, state, folder);
    if (n >= OFFLINE_BATCH) schedule(AFTER_REMOTE);
  }

  const files = hasBackend() ? await syncMedia(cfg, host) : { uploaded: 0, downloaded: 0, mediaFailed: [] };
  const { conflicts } = await api<{ conflicts: ServerConflict[] }>(cfg, "/api/v1/conflicts");
  setStatus({ phase: "idle", last: Date.now(), error: undefined, pushed, pulled, ...files, conflicts: conflicts.length });
}

/** 離線模式一輪最多下載幾份 */
const OFFLINE_BATCH = 50;

/**
 * 清掉下載過的文件（Notion 的「清除快取」）：只刪和 Vault 上一樣、這台沒改過的；還沒送上去的修改一律留著。
 * 不碰 Vault。回傳清掉幾份；之後重新載入（記憶體裡的文件也要重新讀）。
 */
export async function clearVaultCache(locals: Partial<Record<MetaKind, DocStore>>, folder: string): Promise<number> {
  const cfg = loadVaultConfig();
  const state = loadState(cfg, folder);
  let n = 0;
  for (const kind of LAZY_KINDS) {
    const local = locals[kind];
    if (!local) continue;
    for (const id of await local.list().catch(() => [] as string[])) {
      const b = state.base[keyOf(kind, id)]?.data?.text;
      const text = await local.read(id).catch(() => null);
      if (typeof b === "string" && text === b) {
        await local.write(id, "");
        n++;
      }
    }
  }
  return n;
}

/* ─── 媒體檔：本機 media/ ↔ Vault（同一個檔名） ─── */

/** 上傳時一次送多少（伺服器分段收，大檔案不用整個讀進記憶體） */
const PART_BYTES = 8 * 1024 * 1024;

/**
 * 讀本機媒體檔的一段（Range）。Tauri 的 asset protocol 一次最多回 1000 KB，回多少算多少；
 * 不支援 Range 的（回 200）就是整個檔案。`total` 是檔案的大小。
 */
async function readRange(url: string, from: number, len: number): Promise<{ blob: Blob; total: number }> {
  const res = await fetch(url, { headers: { Range: `bytes=${from}-${from + len - 1}` } });
  const size = /\/(\d+)\s*$/.exec(res.headers.get("content-range") ?? "")?.[1];
  if (res.status === 416 && size) return { blob: new Blob(), total: Number(size) };
  if (!res.ok) throw new Error(`Couldn't read the file (${res.status})`);
  if (res.status !== 206) {
    const all = await res.blob();
    return { blob: all.slice(from, from + len), total: all.size };
  }
  if (!size) throw new Error("Couldn't tell the file's size");
  return { blob: await res.blob(), total: Number(size) };
}

/** 分段上傳一個媒體檔（`?offset&total`，伺服器滿了才變成正式的檔案） */
async function uploadMedia(cfg: VaultConfig, name: string): Promise<void> {
  const url = mediaUrl(`media/${name}`);
  const path = `/api/v1/media/${encodeURIComponent(name)}`;
  let offset = 0;
  let total = Infinity;
  for (;;) {
    const pieces: Blob[] = [];
    let got = 0;
    while (got < PART_BYTES && offset + got < total) {
      const r = await readRange(url, offset + got, PART_BYTES - got);
      total = r.total;
      if (!r.blob.size) break;
      pieces.push(r.blob);
      got += r.blob.size;
    }
    const res = await api<{ size: number; done: boolean }>(cfg, `${path}?offset=${offset}&total=${total}`, { method: "PUT", body: new Blob(pieces) });
    if (res.done) return;
    if (res.size <= offset) throw new Error("The upload didn't move forward");
    offset = res.size;
  }
}

const signedOut = (e: unknown) => e instanceof Error && e.message.startsWith("The Vault signed this device out");

async function syncMedia(cfg: VaultConfig, host: VaultHost): Promise<{ uploaded: number; downloaded: number; mediaFailed: { name: string; error: string }[] }> {
  const texts: string[] = [JSON.stringify(host.getLibrary())];
  for (const [, , all] of docSnapshot(host)) texts.push(...Object.values(all));
  // 用到才下載：沒讀進來的文件看索引的摘要（摘要留著有圖片的行）
  if (host.lazy) for (const kind of LAZY_KINDS) texts.push(...Object.values(digestsOf(ix, kind)));
  const refs = mediaRefs(texts);
  if (!refs.size) return { uploaded: 0, downloaded: 0, mediaFailed: [] };
  // 舊版的後端（Docker 版還沒更新）沒有 media_list：一個一個試讀本機的檔案
  const listed = await call<string[]>("media_list").then(
    (names) => new Set(names),
    () => null,
  );
  const hasLocal = async (name: string) => (listed ? listed.has(name) : !!(await fetch(mediaUrl(`media/${name}`), { method: "HEAD" }).catch(() => null))?.ok);
  const server = new Set((await api<{ names: string[] }>(cfg, "/api/v1/media")).names);
  let uploaded = 0;
  let downloaded = 0;
  const mediaFailed: { name: string; error: string }[] = [];
  for (const name of refs) {
    // 一個檔案失敗不擋住其他的（下一輪再試）；只有被登出才整輪停下
    try {
      await syncOneMedia(name);
    } catch (e) {
      if (signedOut(e)) throw e;
      console.error(`Vault: couldn't sync media/${name}`, e);
      mediaFailed.push({ name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { uploaded, downloaded, mediaFailed };

  async function syncOneMedia(name: string) {
    const local = await hasLocal(name);
    if (local && !server.has(name)) {
      await uploadMedia(cfg, name);
      uploaded++;
    } else if (!local && server.has(name) && cfg.offline) {
      await downloadMedia(cfg, name);
      downloaded++;
    }
  }
}

/** 從 Vault 下載一個媒體檔存進本機 media/ */
async function downloadMedia(cfg: VaultConfig, name: string): Promise<void> {
  const bytes = await api<ArrayBuffer>(cfg, `/api/v1/media/${encodeURIComponent(name)}`);
  const ext = name.includes(".") ? name.split(".").pop()! : "bin";
  const saved = await call<string>("save_media", bytes, { headers: { "x-ext": ext } });
  // 檔名是內容雜湊，存回來一定是同一個名稱。不一樣表示 Vault 上那一份壞了（例如上傳到一半），
  // 不要把參照改成它（改了會同步到每台裝置、蓋掉原本完整的檔案的參照），當成失敗
  if (saved !== `media/${name}`) throw new Error(`The Vault's copy doesn't match its name (got ${saved})`);
}

// 畫面用到本機沒有的媒體檔：向 Vault 拿（沒登入、沒有本機後端、Vault 也沒有就算了）
setMediaFetcher(async (name) => {
  const cfg = loadVaultConfig();
  if (!cfg.on || !hasBackend()) return false;
  await downloadMedia(cfg, name);
  setStatus({ downloaded: status.downloaded + 1 });
  return true;
});

/** 開關「所有媒體檔都下載到這台」；打開時馬上同步一輪 */
export function setVaultOffline(on: boolean) {
  saveVaultConfig({ ...loadVaultConfig(), offline: on });
  setStatus({});
  if (on) schedule(0);
}

/* ─── 啟動時先登入 ─── */

const SKIP_GATE_KEY = "banyan.vaultSkip";

/** 啟動時要不要先出現登入畫面：網頁版有 Vault 自己的登入頁；登入了、或選了不用 Vault 就不用 */
export function needsVaultGate(): boolean {
  if (WEB || loadVaultConfig().on) return false;
  try {
    return localStorage.getItem(SKIP_GATE_KEY) !== "1";
  } catch {
    return false;
  }
}

/** 選「不用 Vault，只存在這台」：之後啟動不再問（設定裡隨時可以登入）；登入時清掉 */
export function skipVaultGate(skip = true) {
  try {
    if (skip) localStorage.setItem(SKIP_GATE_KEY, "1");
    else localStorage.removeItem(SKIP_GATE_KEY);
  } catch {
    /* 記不住就下次再問 */
  }
}

/* ─── 排程 ─── */

let host: VaultHost | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let again = false;

function schedule(delay: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(run, delay);
}

async function run() {
  timer = null;
  const cfg = loadVaultConfig();
  if (!host || !cfg.on) return setStatus({ phase: "off" });
  if (running) {
    again = true;
    return;
  }
  running = true;
  setStatus({ phase: "syncing" });
  try {
    await syncOnce(cfg, host);
  } catch (e) {
    setStatus({ phase: "error", error: e instanceof Error ? e.message : String(e) });
  } finally {
    running = false;
  }
  if (again) {
    again = false;
    schedule(0);
  } else schedule(INTERVAL);
}

/** 別台裝置改了東西（即時連線的通知）：馬上拉 */
function remoteChanged() {
  if (!host) return;
  if (running) again = true;
  else schedule(AFTER_REMOTE);
}

/** 即時連線跟著登入狀態：登入了就連（換了伺服器、token 就重連），登出就斷 */
function live(cfg: VaultConfig) {
  if (cfg.on && host) startLive({ url: base(cfg.url), token: cfg.token, device: deviceId(), name: deviceName() }, remoteChanged);
  else stopLive();
}

/** App 讀完文獻庫後開始（回傳停止的函式） */
export function startVaultSync(h: VaultHost): () => void {
  host = h;
  const onFocus = () => schedule(0);
  window.addEventListener("focus", onFocus);
  schedule(0);
  live(loadVaultConfig());
  return () => {
    window.removeEventListener("focus", onFocus);
    if (timer) clearTimeout(timer);
    timer = null;
    host = null;
    stopLive();
  };
}

/** 資料改了（Drawer、日記、頁面、Desk…）：過幾秒同步（連續修改只同步一次；有別人在線上就快一點） */
export function vaultDataChanged() {
  if (!host || !loadVaultConfig().on) return;
  if (running) again = true;
  else schedule(othersOnline() ? AFTER_EDIT_LIVE : AFTER_EDIT);
}

export function syncVaultNow() {
  schedule(0);
}

/* ─── 自動找伺服器（使用者只填帳號密碼，像 Home Assistant App 找 homeassistant.local） ─── */

/** Vault 預設的埠號 */
const VAULT_PORT = 9300;

/**
 * 可能的伺服器網址，先試的在前：上次用的 → 這台電腦 → 網頁版所在的主機（手機上開的網頁版）→ Tailscale 網路裡上線的機器
 * （`tailscale serve` 用 443 就不用帶埠號，用 9300 就帶）。
 */
export function vaultCandidates(opts: { saved?: string; origin?: string; page?: { protocol: string; hostname: string }; peers?: string[] }): string[] {
  const out: string[] = [];
  const add = (u: string) => {
    const b = base(u);
    if (b && !out.includes(b)) out.push(b);
  };
  if (opts.saved) add(opts.saved);
  // 網頁版：這個網站本身可能就是 Vault（Vault 提供的 Banyan 網頁版）
  if (opts.origin) add(opts.origin);
  add(`http://localhost:${VAULT_PORT}`);
  // 家裡網路的名稱（banyan-vault 的 banyan-lan：mDNS 宣告 banyan.local、80 轉給 Vault）；https 的頁面不能連 http，略過
  const page0 = opts.page;
  if (page0?.protocol !== "https:") add("http://banyan.local");
  const page = opts.page;
  if (page?.hostname && !["localhost", "127.0.0.1", "tauri.localhost"].includes(page.hostname)) {
    if (page.protocol === "https:") {
      add(`https://${page.hostname}:${VAULT_PORT}`);
      add(`https://${page.hostname}`);
    } else add(`http://${page.hostname}:${VAULT_PORT}`);
  }
  for (const p of opts.peers ?? []) {
    add(`https://${p}`);
    add(`https://${p}:${VAULT_PORT}`);
  }
  return out;
}

/** 這個網址是不是 Banyan Vault（不用登入的 `/api/v1/hello`） */
async function isVault(url: string, ms = 3000): Promise<boolean> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(`${url}/api/v1/hello`, { signal: ctl.signal });
    return (await res.json())?.app === "banyan-vault";
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

/** 找伺服器：所有候選一起試，照順序取第一個是 Vault 的；找不到是 null */
export async function findVault(): Promise<string | null> {
  const peers = isDesktop() ? await invoke<string[]>("tailscale_peers").catch(() => []) : [];
  const list = vaultCandidates({ saved: loadVaultConfig().url, origin: WEB ? location.origin + spacePrefix() : undefined, page: location, peers });
  const ok = await Promise.all(list.map((u) => isVault(u)));
  return list.find((_, i) => ok[i]) ?? null;
}

/**
 * 登入：用帳號密碼換這台裝置的 token，成功才存起來並開始同步。
 * 沒給網址就自己找（`findVault`），找不到才請使用者填網址。
 */
export async function connectVault(user: string, password: string, url?: string): Promise<void> {
  if (!url) {
    const found = await findVault();
    if (!found) throw new VaultNotFound();
    url = found;
  }
  const res = await request(`${base(url)}/api/v1/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...(user.trim() ? { user: user.trim() } : {}), password, device: deviceId() }),
  });
  const body = await res.json().catch(() => null);
  if (res.status === 401) throw new Error("Wrong username or password");
  if (!res.ok || typeof body?.token !== "string") throw new Error(body?.error ? `${body.error} (${res.status})` : `The Vault answered ${res.status}`);
  saveVaultConfig({ url: base(url), user: String(body.user ?? ""), token: body.token, on: true, offline: loadVaultConfig().offline });
  skipVaultGate(false);
  setStatus({ phase: "idle", error: undefined });
  // 登入後重新載入、換成用到才下載（`vaultLazy`），這裡不用舊的方式同步
}

/** 自動找不到伺服器（設定畫面改成請使用者填網址） */
export class VaultNotFound extends Error {
  constructor() {
    super("Couldn't find your Vault on this computer or your Tailscale network. Enter its address.");
  }
}

/** 登出：撤銷這台的 token、不再同步（同步狀態留著，之後重新登入同一個伺服器不用從頭來） */
export async function disconnectVault(): Promise<void> {
  const cfg = loadVaultConfig();
  saveVaultConfig({ ...cfg, on: false, token: "" });
  if (timer) clearTimeout(timer);
  timer = null;
  stopLive();
  setStatus({ phase: "off", error: undefined });
  if (cfg.token) await request(`${base(cfg.url)}/api/v1/login`, { method: "DELETE", headers: { Authorization: `Bearer ${cfg.token}` } }).catch(() => {});
}

/* ─── 衝突 ─── */

export type { ServerConflict as VaultConflict };

export function listConflicts(): Promise<ServerConflict[]> {
  return api<{ conflicts: ServerConflict[] }>(loadVaultConfig(), "/api/v1/conflicts").then((r) => r.conflicts);
}

/** 處理完：Keep（留現在的值）就只拿掉；Restore（用被蓋掉的值）先改本機再拿掉，下一輪同步推上去 */
export async function resolveConflict(c: ServerConflict, restore: boolean): Promise<void> {
  if (restore && host && isDocKind(c.kind)) {
    const lost = c.field === "*" ? (c.lost as { text?: unknown } | null)?.text : c.field === "text" ? c.lost : undefined;
    if (typeof lost === "string") host.docs[c.kind]?.set(c.id, lost);
  } else if (restore && host) {
    host.modify((lib) => {
      const list = (lib as unknown as Record<string, Record<string, unknown>[] | undefined>)[c.kind];
      if (!list) return lib;
      const lost = c.lost as Record<string, unknown> | null;
      if (c.field === "*") {
        if (!lost || list.some((r) => r.id === c.id)) return lib;
        return { ...lib, [c.kind]: [...list, lost] } as Library;
      }
      return { ...lib, [c.kind]: list.map((r) => (r.id === c.id ? { ...r, [c.field]: c.lost } : r)) } as Library;
    });
  }
  await api(loadVaultConfig(), `/api/v1/conflicts/${c.cid}`, { method: "DELETE" });
  setStatus({ conflicts: Math.max(0, status.conflicts - 1) });
  if (restore) schedule(AFTER_EDIT);
}

/* ─── 全文搜尋（Notion 模式：沒下載的文件也搜得到） ─── */

/** 問 Vault 的全文搜尋；沒登入或失敗是空的 */
export async function searchVault(q: string, limit = 30): Promise<{ kind: string; id: string; snippet: string }[]> {
  const cfg = loadVaultConfig();
  if (!cfg.on || !q.trim()) return [];
  try {
    const r = await api<{ hits: { kind: string; id: string; snippet: string }[] }>(cfg, `/api/v1/search?q=${encodeURIComponent(q.trim())}&limit=${limit}`);
    return r.hits ?? [];
  } catch (e) {
    console.error("Vault search failed", e);
    return [];
  }
}
