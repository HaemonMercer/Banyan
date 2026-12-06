import { useMemo, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isDesktop, isNativeApp, TEST_BUILD } from "../shell/platform";
import { call, hasBackend, WEB } from "../shell/backend";
import { MEDIA_PART, mediaUrl, mediaWriter, setMediaFetcher, setMediaStreamer } from "../editor/media";
import { trackTransfer } from "../editor/transfers";
import type { Library } from "./model";
import { applyServer, emptyState, keyOf, KINDS, planPush, pushedChanges, type Op, type ServerRecord, type SyncState } from "./vaultSync";
import { othersOnline, startLive, stopLive } from "./vaultLive";
import { serverFetch, serverFits, WrongServer } from "./vaultServer";
import { applyDocChanges, DOC_KINDS, isDocKind, mediaRefs, OPT_IN_KINDS, planDocPush, sentTexts, type DocKind } from "./vaultDocs";
import type { DocStore } from "../journal/useJournals";
import { META_VERSION, docMeta, isMetaKind, type MetaKind } from "../vault/docMeta";
import { idbAvailable, idbGet, idbSet, idbWrite, persistStorage } from "../vault/idb";
import {
  applyIndexPage,
  digestsOf,
  emptyIndex,
  isLazyKind,
  LAZY_KINDS,
  missingMeta,
  planLazyPush,
  planUploadAll,
  remoteDeleted,
  setIndexEntry,
  staleCopies,
  staleLoaded,
  type OpenedTimes,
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
 *   設定裡開了「Make everything available offline」（`keepAll`）才在每一輪把伺服器有、本機沒有的全部下載。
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
  /**
   * 全部下載到這台（設定的「Make everything available offline」：文件與媒體檔，離線也能看）；預設只下載用到的。
   * 舊版的 `offline` 原本只管媒體檔，後來擴大成所有文件，所以不再沿用（`keepAll` 要使用者重新打開）。
   * 每次登入都從關著開始：登入後不會把所有資料下載到這台。
   */
  keepAll?: boolean;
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
/** 測試版預設連測試用的 Station（`station/compose.test.yml` 開在 9301） */
export const DEFAULT_URL = TEST_BUILD ? "http://localhost:9301" : "http://localhost:9300";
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
      return { url: String(v.url || DEFAULT_URL), user: String(v.user ?? ""), token: on ? token : "", on, keepAll: v.keepAll === true };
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

/** 這台裝置給人看的名稱（側邊欄的使用者資料用） */
export const vaultDeviceName = (): string => deviceName();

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

/**
 * 同步狀態存在 IndexedDB（基準版有每一份文件的完整內容，localStorage 的 5 MB 放不下，放不下時又不會報錯）。
 * 舊版存在 localStorage 的，第一次讀到時搬過來並刪掉。每次同步都重新讀（網頁版開好幾個分頁時拿到最新的），
 * 讀之前先等還沒寫完的。
 */
async function loadState(cfg: VaultConfig, folder: string): Promise<SyncState> {
  await stateWrites;
  const key = stateKey(cfg);
  let v = (await idbGet<StoredState>(key).catch(() => undefined)) ?? null;
  if (!v) {
    try {
      const old = localStorage.getItem(key);
      if (old) {
        v = JSON.parse(old) as StoredState;
        if (await idbAvailable()) {
          await idbSet(key, v);
          localStorage.removeItem(key);
        }
      }
    } catch {
      /* 從頭同步 */
    }
  }
  if (v && typeof v.since === "number" && v.base && typeof v.base === "object" && (v.folder === undefined || v.folder === folder)) {
    return { since: v.since, base: v.base };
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

/** 還沒寫進 IndexedDB 的同步狀態（鍵 → 最新的；一輪同步存很多次，只寫最後一個） */
const dirtyStates = new Map<string, StoredState>();
let stateWrites: Promise<void> = Promise.resolve();

function saveState(cfg: VaultConfig, state: SyncState, folder: string) {
  dirtyStates.set(stateKey(cfg), { ...state, folder });
  stateWrites = stateWrites.then(async () => {
    if (!dirtyStates.size) return;
    const items = [...dirtyStates];
    dirtyStates.clear();
    try {
      await idbWrite(items);
    } catch (e) {
      console.error("Couldn't keep the Vault sync state", e);
      // IndexedDB 用不了（舊的 WebView、隱私模式）：退回 localStorage，放得下就好
      for (const [k, v] of items) {
        try {
          localStorage.setItem(k, JSON.stringify(v));
        } catch {
          /* 記不住就下一輪從頭比對 */
        }
      }
    }
  });
}

/* ─── HTTP ─── */

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await serverFetch(url, init);
  } catch (e) {
    if (e instanceof WrongServer) {
      // 測試版連到正式的伺服器（或反過來）：這台算登出，什麼都不送
      if (loadVaultConfig().on) saveVaultConfig({ ...loadVaultConfig(), on: false, token: "" });
      stopLive();
      throw e;
    }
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

/* ─── 伺服器認得的種類 ─── */

/** 伺服器 `/api/v1/hello` 的 `kinds`（讀不到是 null：不送 `OPT_IN_KINDS`）；過一陣子重新問（伺服器可能更新了） */
let serverKinds: { url: string; at: number; kinds: Set<string> | null } | null = null;
const KINDS_TTL = 10 * 60_000;

async function loadServerKinds(cfg: VaultConfig): Promise<void> {
  const url = base(cfg.url);
  if (serverKinds?.url === url && serverKinds.kinds && Date.now() - serverKinds.at < KINDS_TTL) return;
  let kinds: Set<string> | null = null;
  try {
    const o = await (await request(`${url}/api/v1/hello`, {})).json();
    if (Array.isArray(o?.kinds)) kinds = new Set(o.kinds.filter((k: unknown): k is string => typeof k === "string"));
  } catch {
    /* 舊的伺服器或連不上：只同步大家都認得的種類 */
  }
  serverKinds = { url, at: Date.now(), kinds };
}

/** 這個種類這台伺服器收不收 */
const serverTakes = (kind: DocKind) => !OPT_IN_KINDS.includes(kind) || !!serverKinds?.kinds?.has(kind);
/** 拉變更時要哪些 `OPT_IN_KINDS`（`&with=gitnotes`） */
const withKinds = () => {
  const w = OPT_IN_KINDS.filter((k) => serverKinds?.kinds?.has(k));
  return w.length ? `&with=${w.join(",")}` : "";
};
/**
 * 第一次要某個 `OPT_IN_KINDS`（例如這台剛更新成認得 `gitnotes` 的版本）：伺服器以前沒給這台，
 * 這台的 since 卻已經走過那些紀錄，所以從頭拉一次那個種類（只拉它，不動 since）。每個種類每個資料夾一次；
 * 這一輪是從頭同步的（since 0）就不用。回傳拉到幾筆。
 */
async function catchUpOptIn(cfg: VaultConfig, host: VaultHost, folder: string, fromZero: boolean, apply: (changes: ServerRecord[]) => void): Promise<number> {
  let n = 0;
  const kinds = serverKinds?.kinds;
  if (!kinds) return 0;
  for (const kind of OPT_IN_KINDS) {
    // 這台沒有這種文件（不是桌面版）或還沒讀好：下次再說
    if (!kinds.has(kind) || !host.docs[kind]?.get()) continue;
    const key = `caughtup|${base(cfg.url)}|${cfg.user}|${folder}|${kind}`;
    if (fromZero) {
      await idbSet(key, true);
      continue;
    }
    if (await idbGet<boolean>(key)) continue;
    const skip = [...kinds].filter((k) => k !== kind).join(",");
    const got: ServerRecord[] = [];
    let since = 0;
    for (;;) {
      const page = await api<{ next: number; more: boolean; changes: ServerRecord[] }>(
        cfg,
        `/api/v1/sync?since=${since}&skip=${encodeURIComponent(skip)}&with=${kind}&device=${encodeURIComponent(deviceId())}&name=${encodeURIComponent(deviceName())}`,
      );
      got.push(...page.changes.filter((c) => c.kind === kind));
      since = page.next;
      if (!page.more) break;
    }
    apply(got);
    n += got.length;
    await idbSet(key, true);
  }
  return n;
}

/** Drawer 的紀錄（其他種類——包括這一版還不認得的——不交給 `applyServer`） */
const isLibraryKind = (k: string) => (KINDS as string[]).includes(k);

/** 這一輪讀得到的文件（還沒讀完的種類、伺服器不收的種類不在裡面） */
function docSnapshot(host: VaultHost): [DocKind, DocSource, Record<string, string>][] {
  const out: [DocKind, DocSource, Record<string, string>][] = [];
  for (const kind of DOC_KINDS) {
    if (!serverTakes(kind)) continue;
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
  await loadServerKinds(cfg);
  if (host.lazy) return syncLazy(cfg, host);
  // 剛登入、App 還沒重新載入成用到才下載：不要用整份同步（會把 Vault 上的全部拉到這台），等重新載入
  if (vaultLazy()) return;
  const folder = host.folder ?? "";
  let state = await loadState(cfg, folder);
  if (looksWiped(state, host.getLibrary(), docSnapshot(host).map(([, , all]) => all))) {
    console.warn("Vault: this folder is empty; downloading everything instead of deleting it on the Vault");
    state = emptyState();
  }
  /** 套用伺服器的變更：Drawer 的進文獻庫，文件的寫回各自的來源 */
  const apply = (changes: ServerRecord[], sent?: Map<string, unknown>) => {
    if (!changes.length) return;
    const lib = changes.filter((c) => isLibraryKind(c.kind));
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
  // 所有分頁拉完才一起套用：條目指向的收藏、檔案指向的資料夾可能在後面的分頁，先套用會被 `parseLibrary` 當成不存在而拿掉
  const pulledChanges: ServerRecord[] = [];
  let since = state.since;
  const fromZero = since === 0;
  for (;;) {
    const page = await api<{ next: number; more: boolean; changes: ServerRecord[] }>(cfg, `/api/v1/sync?since=${since}${withKinds()}&device=${encodeURIComponent(deviceId())}&name=${encodeURIComponent(deviceName())}`);
    pulledChanges.push(...page.changes);
    since = page.next;
    if (!page.more) break;
  }
  apply(pulledChanges);
  const pulled = pulledChanges.length + (await catchUpOptIn(cfg, host, folder, fromZero, apply));
  state = { ...state, since };
  saveState(cfg, state, folder);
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
  // 同步狀態寫好才算這一輪完成
  await stateWrites;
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

/** 索引存進 IndexedDB：一輪同步會改很多次，正在寫的時候又改了就等寫完再寫最新的一次（不是每改一次寫一次） */
let ixDirty: string | null = null;
let ixSaving: Promise<void> | null = null;

function persistIx() {
  ixDirty = ixKey(loadVaultConfig(), ixFolder);
  ixSaving ??= (async () => {
    while (ixDirty) {
      const key = ixDirty;
      ixDirty = null;
      await idbSet(key, ix).catch((e) => console.error("Vault: couldn't keep the index", e));
    }
  })().finally(() => (ixSaving = null));
}

function setIx(next: IndexState) {
  ix = next;
  persistIx();
  for (const l of ixListeners) l();
}

/** App 一開始呼叫（知道資料夾的位置才知道用哪一份索引）；在那之前 `vaultDocStore` 的清單等著 */
export async function initVaultIndex(folder: string): Promise<void> {
  ixFolder = folder;
  // 快取裡有還沒送上去的修改：請瀏覽器空間不夠時不要清掉（不一定答應）
  void persistStorage();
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
      touchOpened(kind, key);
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
      local: (key) => local.read(key),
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
  let state = await loadState(cfg, folder);
  // 打開文件時下載的版本記成基準版（還沒有、或比較新才記）
  for (const [key, f] of fetchedBase) {
    const b = state.base[key];
    if (!b || b.rev < f.rev) state = { ...state, base: { ...state.base, [key]: { rev: f.rev, data: { id: key.slice(key.indexOf("/") + 1), text: f.text } } } };
  }
  fetchedBase.clear();
  const apply = (changes: ServerRecord[], sent?: Map<string, unknown>) => {
    if (!changes.length) return;
    const lib = changes.filter((c) => isLibraryKind(c.kind));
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

  // 1b. 使用者按了「Upload everything on this device」：從頭拉索引，Vault 上沒有的全部送上去（`planUploadAll`）
  const upload = uploadRequest;
  if (upload) {
    uploadRequest = null;
    try {
      setIx(emptyIndex());
      await pullIndex(cfg);
      const result: UploadAllResult = { uploaded: 0, onVault: 0, deleted: 0 };
      const ops: Op[] = [];
      for (const kind of LAZY_KINDS) {
        const local = host.lazy?.[kind];
        if (!local) continue;
        const texts: Record<string, string> = {};
        for (const k of await local.list()) {
          // host.lazy 是本機資料夾本身（不是 vaultDocStore），讀不到不會去 Vault 下載
          const t = await local.read(k).catch(() => "");
          if (t.trim()) texts[k] = t;
        }
        const plan = planUploadAll(kind, texts, ix, state);
        // Vault 上沒有、同步狀態卻記得的（換了伺服器）：舊的基準版作廢，送完記新的
        for (const o of plan.ops) {
          if (o.op === "upsert" && o.prev === null) {
            const { [keyOf(kind, o.id)]: _stale, ...rest } = state.base;
            state = { ...state, base: rest };
          }
        }
        ops.push(...plan.ops);
        result.onVault += plan.onVault;
        result.deleted += plan.deleted;
      }
      result.uploaded = await pushOps(ops);
      pushed += result.uploaded;
      await idbSet(adoptedKey(cfg, folder), true);
      upload.resolve(result);
    } catch (e) {
      upload.reject(e);
      throw e;
    }
  }

  // 2. 拉：範本、樣式、Drawer 照舊整份（伺服器略過用到才下載的種類），日記、頁面、白板、Desk 只拉索引
  // 所有分頁拉完才一起套用（理由同 `syncOnce`：參照的收藏、資料夾可能在後面的分頁）
  const eager: ServerRecord[] = [];
  let since = state.since;
  const fromZero = since === 0;
  for (;;) {
    const page = await api<{ next: number; more: boolean; changes: ServerRecord[] }>(
      cfg,
      `/api/v1/sync?since=${since}&skip=${LAZY_KINDS.join(",")}${withKinds()}&device=${encodeURIComponent(deviceId())}&name=${encodeURIComponent(deviceName())}`,
    );
    // 不認得 skip 的伺服器：用到才下載的種類在這裡不處理（看索引）
    eager.push(...page.changes.filter((c) => !isLazyKind(c.kind)));
    since = page.next;
    if (!page.more) break;
  }
  apply(eager);
  let pulled = eager.length + (await catchUpOptIn(cfg, host, folder, fromZero, apply));
  state = { ...state, since };
  saveState(cfg, state, folder);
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
  if (cfg.keepAll) {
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
  // 同步狀態寫好才算這一輪完成
  await stateWrites;
  setStatus({ phase: "idle", last: Date.now(), error: undefined, pushed, pulled, ...files, conflicts: conflicts.length });
}

/* ─── 上次打開的時間（定期清理下載副本用；存在 IndexedDB，依伺服器＋帳號＋資料夾分開） ─── */

const openedKey = (folder: string) => `opened|${vaultScope()}|${folder}`;
let opened: { folder: string; times: Promise<OpenedTimes> } | null = null;
let openedDirty = false;
let openedSaving: Promise<void> | null = null;

function openedTimes(): Promise<OpenedTimes> {
  if (!opened || opened.folder !== ixFolder) {
    const folder = ixFolder;
    opened = { folder, times: idbGet<OpenedTimes>(openedKey(folder)).then((t) => (t && typeof t === "object" ? t : {}), () => ({})) };
  }
  return opened.times;
}

/** 記下改過的時間：連續打開好幾份只寫一次 */
function persistOpened() {
  openedDirty = true;
  const folder = ixFolder;
  openedSaving ??= (async () => {
    while (openedDirty) {
      openedDirty = false;
      await idbSet(openedKey(folder), await openedTimes()).catch((e) => console.error("Vault: couldn't keep when documents were opened", e));
    }
  })().finally(() => (openedSaving = null));
}

function touchOpened(kind: MetaKind, id: string) {
  void openedTimes().then((t) => {
    t[keyOf(kind, id)] = Date.now();
    persistOpened();
  });
}

/**
 * 定期清理：`days` 天沒打開、和 Vault 上一樣的下載副本從這台清掉（打開時再下載）。
 * 改過還沒送出的、正開著（讀進記憶體）的、開了「Make everything available offline」時都不清；不碰 Vault。
 * 不和同步同時進行。回傳清掉幾份。
 */
export async function cleanVaultCopies(days: number, now = Date.now()): Promise<number> {
  const cfg = loadVaultConfig();
  if (!cfg.on || cfg.keepAll || !host?.lazy || days <= 0) return 0;
  while (running) await new Promise((r) => setTimeout(r, 500));
  if (!host?.lazy) return 0;
  running = true;
  try {
    const h = host;
    const folder = h.folder ?? "";
    if (folder !== ixFolder) return 0;
    const state = await loadState(cfg, folder);
    const times = await openedTimes();
    let n = 0;
    for (const kind of LAZY_KINDS) {
      const local = h.lazy?.[kind];
      const loaded = h.docs[kind]?.get();
      // 這一種還沒讀完（不知道哪些開著）就不清
      if (!local || !loaded) continue;
      const cached = await local.list().catch(() => [] as string[]);
      const { stale, unknown } = staleCopies(kind, cached, loaded, times, state, now - days * 86_400_000);
      for (const id of unknown) times[keyOf(kind, id)] = now;
      for (const id of stale) {
        const text = await local.read(id).catch(() => null);
        if (text === null || text !== state.base[keyOf(kind, id)]?.data?.text) continue;
        // 讀的時候有人打開了：留著
        if (id in (h.docs[kind]?.get() ?? {})) continue;
        await local.write(id, "");
        delete times[keyOf(kind, id)];
        n++;
      }
    }
    persistOpened();
    return n;
  } finally {
    running = false;
    if (again) {
      again = false;
      schedule(0);
    }
  }
}

/** 離線模式一輪最多下載幾份 */
const OFFLINE_BATCH = 50;

/**
 * 清掉下載過的文件（Notion 的「清除快取」）：只刪和 Vault 上一樣、這台沒改過的；還沒送上去的修改一律留著。
 * 不碰 Vault。回傳清掉幾份（`removed`）、留下幾份（`kept`：有內容、和 Vault 上的不一樣）；之後重新載入（記憶體裡的文件也要重新讀）。
 */
export async function clearVaultCache(locals: Partial<Record<MetaKind, DocStore>>, folder: string): Promise<{ removed: number; kept: number }> {
  const cfg = loadVaultConfig();
  const state = await loadState(cfg, folder);
  let removed = 0;
  let kept = 0;
  for (const kind of LAZY_KINDS) {
    const local = locals[kind];
    if (!local) continue;
    for (const id of await local.list().catch(() => [] as string[])) {
      const b = state.base[keyOf(kind, id)]?.data?.text;
      const text = await local.read(id).catch(() => null);
      if (typeof b === "string" && text === b) {
        await local.write(id, "");
        removed++;
      } else if (text?.trim()) kept++;
    }
  }
  return { removed, kept };
}

/**
 * 忘掉這台在這個 Vault＋帳號＋資料夾的同步資料（登出並清除資料用）：同步狀態（基準版有每份文件的完整內容）、索引（摘要）、
 * 「整個資料夾送過一次」、打開時間。下次登入就像第一次登入：留下來的文件整個送一次，兩邊不一樣的留這台的版本。
 * 要在 `disconnectVault` 之後呼叫（同步停了才不會又寫回去）；設定的網址、帳號還在，鍵才算得出來。
 */
export async function forgetVaultDevice(folder: string): Promise<void> {
  const cfg = loadVaultConfig();
  await stateWrites;
  dirtyStates.delete(stateKey(cfg));
  try {
    localStorage.removeItem(stateKey(cfg));
  } catch {
    /* 沒有 localStorage 的舊版狀態 */
  }
  await idbWrite([
    [stateKey(cfg), undefined],
    [ixKey(cfg, folder), undefined],
    [adoptedKey(cfg, folder), undefined],
    [openedKey(folder), undefined],
  ]);
}

/* ─── 媒體檔：本機 media/ ↔ Vault（同一個檔名） ─── */

/** 上傳時一次送多少（伺服器分段收，大檔案不用整個讀進記憶體） */
const PART_BYTES = 8 * 1024 * 1024;
/** 同時上傳幾個檔案（小圖片很多時快很多；一個大影片仍是一段一段照順序送） */
const PARALLEL = 3;

/**
 * 讀本機媒體檔的一段（Range）。Tauri 的 asset protocol 一次最多回 1000 KB，回多少算多少；
 * 不支援 Range 的（回 200）就是整個檔案。`total` 是檔案的大小。
 */
async function readRangeHttp(url: string, from: number, len: number): Promise<{ blob: Blob; total: number }> {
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

/** 讀本機媒體檔的一段：桌面版直接請 Rust 讀（一次 8 MB，比 asset protocol 的 1000 KB 一段快）；網頁版用 HTTP Range */
async function readPart(name: string, from: number, len: number): Promise<{ blob: Blob; total: number }> {
  if (!isNativeApp()) {
    const url = mediaUrl(`media/${name}`);
    const pieces: Blob[] = [];
    let got = 0;
    let total = Infinity;
    while (got < len && from + got < total) {
      const r = await readRangeHttp(url, from + got, len - got);
      total = r.total;
      if (!r.blob.size) break;
      pieces.push(r.blob);
      got += r.blob.size;
    }
    return { blob: new Blob(pieces), total };
  }
  const total = await call<number>("media_size", { name });
  const bytes = from < total ? await call<ArrayBuffer>("media_read", { name, offset: from, len }) : new ArrayBuffer(0);
  return { blob: new Blob([bytes]), total };
}

/**
 * 伺服器上這個檔案上傳到哪裡了（上次中斷留下的暫存檔）：送一個不可能的位置（`total + 1`）、沒有內容，
 * 伺服器回 409 和暫存檔的大小（不寫任何東西）；已經完整就是 200。舊版、出錯都從頭開始。
 */
async function resumeAt(cfg: VaultConfig, path: string, total: number): Promise<number | "done"> {
  const res = await request(`${base(cfg.url)}${path}?offset=${total + 1}&total=${total}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${cfg.token}` },
    body: new Blob([]),
  }).catch(() => null);
  if (res?.ok) return (await res.json().catch(() => null))?.done ? "done" : 0;
  if (res?.status !== 409) return 0;
  const size = Number((await res.json().catch(() => null))?.size);
  return Number.isFinite(size) && size >= 0 && size <= total ? size : 0;
}

/** 分段上傳一個媒體檔（`?offset&total`，伺服器滿了才變成正式的檔案）；中斷過的從上次的地方接著送 */
async function uploadMedia(cfg: VaultConfig, name: string): Promise<void> {
  const path = `/api/v1/media/${encodeURIComponent(name)}`;
  const first = await readPart(name, 0, PART_BYTES);
  const total = first.total;
  const t = trackTransfer("upload", name, total);
  try {
    const at = total > PART_BYTES ? await resumeAt(cfg, path, total) : 0;
    if (at === "done") return;
    let offset: number = at;
    for (;;) {
      t.progress(offset);
      const part = offset === 0 ? first.blob : (await readPart(name, offset, PART_BYTES)).blob;
      const res = await api<{ size: number; done: boolean }>(cfg, `${path}?offset=${offset}&total=${total}`, { method: "PUT", body: part });
      if (res.done) return;
      if (res.size <= offset) throw new Error("The upload didn't move forward");
      offset = res.size;
    }
  } finally {
    t.end();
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
  // 同時處理幾個（`PARALLEL`）；一個檔案失敗不擋住其他的（下一輪再試），只有被登出才整輪停下
  const queue = [...refs];
  let out: unknown = null;
  const worker = async () => {
    for (let name = queue.shift(); name !== undefined && !out; name = queue.shift()) {
      try {
        await syncOneMedia(name);
      } catch (e) {
        if (signedOut(e)) {
          out = e;
          return;
        }
        console.error(`Vault: couldn't sync media/${name}`, e);
        mediaFailed.push({ name, error: e instanceof Error ? e.message : String(e) });
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (out) throw out;
  return { uploaded, downloaded, mediaFailed };

  async function syncOneMedia(name: string) {
    const local = await hasLocal(name);
    if (local && !server.has(name)) {
      await uploadMedia(cfg, name);
      uploaded++;
    } else if (!local && server.has(name) && cfg.keepAll) {
      await downloadMedia(cfg, name);
      downloaded++;
    }
  }
}

/**
 * 從 Vault 下載一個媒體檔存進本機 media/。桌面版一邊收一邊一段一段寫進磁碟（`mediaWriter`），
 * 幾 GB 的影片也不用整個放進記憶體。
 */
async function downloadMedia(cfg: VaultConfig, name: string): Promise<void> {
  const ext = name.includes(".") ? name.split(".").pop()! : "bin";
  const res = await request(`${base(cfg.url)}/api/v1/media/${encodeURIComponent(name)}`, { headers: { Authorization: `Bearer ${cfg.token}` } });
  if (!res.ok) {
    if (res.status === 401) await api(cfg, "/api/v1/me"); // 照 api() 的規則處理登出
    throw new Error(`The Vault answered ${res.status}`);
  }
  let saved: string;
  if (!isNativeApp() || !res.body) {
    saved = await call<string>("save_media", await res.blob(), { headers: { "x-ext": ext } });
  } else {
    const t = trackTransfer("download", name, Number(res.headers.get("content-length")) || 0);
    const w = mediaWriter();
    try {
      const reader = res.body.getReader();
      let buf: Uint8Array[] = [];
      let size = 0;
      let done = 0;
      const flush = async () => {
        if (!size) return;
        const all = new Uint8Array(size);
        let at = 0;
        for (const b of buf) {
          all.set(b, at);
          at += b.length;
        }
        await w.write(all);
        done += size;
        t.progress(done);
        buf = [];
        size = 0;
      };
      for (;;) {
        const r = await reader.read();
        if (r.done) break;
        buf.push(r.value);
        size += r.value.length;
        if (size >= MEDIA_PART) await flush();
      }
      await flush();
      if (!done) await w.write(new Uint8Array(0)); // 空的檔案也要有暫存檔
      saved = await w.finish(ext);
    } catch (e) {
      await w.cancel();
      throw e;
    } finally {
      t.end();
    }
  }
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

// 本機沒有的影片、音訊：向 Vault 要一個短期的串流連結（支援 Range，可以邊下載邊播、跳著看），不先下載整個檔案。
// `<video>` 不能帶 Authorization 標頭，所以由 Vault 發一個只能讀這一個檔案、幾個小時後失效的網址。
// 網頁版的 `media/` 本來就是 Vault 的檔案（cookie 登入），不需要。
setMediaStreamer(async (name) => {
  const cfg = loadVaultConfig();
  if (!cfg.on || !cfg.token || !isNativeApp()) return null;
  const r = await api<{ url?: string }>(cfg, `/api/v1/media/${encodeURIComponent(name)}/link`, { method: "POST" }).catch((e) => {
    if (signedOut(e)) throw e;
    return null; // 舊版的 Vault 沒有串流連結、Vault 也沒有這個檔案：改成下載
  });
  return r?.url ? new URL(r.url.replace(/^\//, ""), `${base(cfg.url)}/`).href : null;
});

/** 開關「所有媒體檔都下載到這台」；打開時馬上同步一輪 */
export function setVaultOffline(on: boolean) {
  saveVaultConfig({ ...loadVaultConfig(), keepAll: on });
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

/**
 * 馬上同步一輪並等它結束（登出並清除資料前，先把還沒送的修改送上去）。成功回傳 true；
 * 沒登入、同步還沒開始、失敗（離線）回傳 false——呼叫的人照樣可以清，沒送上去的文件 `clearVaultCache` 會留著。
 */
export async function flushVault(): Promise<boolean> {
  if (!host || !loadVaultConfig().on) return false;
  // 正在同步：等它結束再跑一輪（途中的修改可能不在這一輪裡）
  while (running) await new Promise((r) => setTimeout(r, 100));
  if (timer) clearTimeout(timer);
  timer = null;
  await run();
  return status.phase === "idle";
}

export interface UploadAllResult {
  /** 送上去幾份 */
  uploaded: number;
  /** Vault 上已經有的（不一樣的要打開才合併） */
  onVault: number;
  /** Vault 上刪掉的（不送） */
  deleted: number;
}

let uploadRequest: { resolve: (r: UploadAllResult) => void; reject: (e: unknown) => void } | null = null;

/**
 * 「Upload everything on this device」（Notion 模式）：下一輪同步把這台資料夾裡、Vault 上沒有的日記、頁面、白板、
 * Desk 檔案全部送上去（只加、只改，不刪）。平常只送讀進來的文件，第一次登入才整個資料夾送一次。
 */
export function uploadAllToVault(): Promise<UploadAllResult> {
  if (!host?.lazy || !loadVaultConfig().on) return Promise.reject(new Error("Sign in to a Vault first"));
  uploadRequest?.reject(new Error("Started again"));
  return new Promise((resolve, reject) => {
    uploadRequest = { resolve, reject };
    if (running) again = true;
    else schedule(0);
  });
}

/* ─── 自動找伺服器（使用者只填帳號密碼，像 Home Assistant App 找 homeassistant.local） ─── */

/** Vault 預設的埠號 */
const VAULT_PORT = 9300;
/** 測試用的 Station（`station/compose.test.yml`）的埠號：測試版先找它 */
const TEST_PORT = 9301;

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
  if (TEST_BUILD) add(`http://localhost:${TEST_PORT}`);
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
    const o = await res.json();
    // 測試版只找測試用的 Station，正式版略過測試用的
    return o?.app === "banyan-vault" && serverFits(o.env, TEST_BUILD);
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
  saveVaultConfig({ url: base(url), user: String(body.user ?? ""), token: body.token, on: true, keepAll: false });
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
