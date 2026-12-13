// 打開的工作區的圖片檔：從本機讀、在背景上傳、要顯示時才從伺服器下載（spec「圖片檔存在哪裡、怎麼同步」）。
// 一次只開一個工作區，所以用一個全域的 hub；畫面用 useMedia 取得圖片網址與狀態。
import { useEffect, useSyncExternalStore } from "react";
import type { Store } from "../store/doc";
import { addMedia } from "../store/media";
import type { Media } from "../store/model";
import { isDesktop, tokenOf, type Ws } from "../sync/server";
import type { Sync } from "../sync/session";
import { FileStore } from "./files";
import { INGEST_MESSAGES, prepare, type IngestError, type Prepared } from "./ingest";

/**
 * ready：看得到；loading：正在讀或下載；offline：離線又沒下載過；
 * missing：哪裡都找不到（本機工作區少了檔案、伺服器沒有）；deleted：媒體庫裡已經刪掉
 */
export type MediaState = "ready" | "loading" | "offline" | "missing" | "deleted";

export interface MediaView {
  state: MediaState;
  url: string | null;
  /** 還在上傳 */
  uploading: boolean;
  /** 上傳失敗的原因 */
  failed: string | null;
}

export interface AddResult {
  ids: string[];
  /** 新加進媒體庫的（原本就有的不算） */
  fresh: string[];
  media: Media[];
  errors: string[];
}

const RETRY_MS = 30_000;

export class MediaHub {
  readonly files: FileStore;
  private urls = new Map<string, string>();
  private loading = new Map<string, Promise<void>>();
  private missing = new Set<string>();
  private uploading = new Set<string>();
  private failed = new Map<string, string>();
  private listeners = new Set<() => void>();
  private version = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private pumping = false;

  constructor(
    readonly store: Store,
    readonly ws: Ws,
    readonly sync: Sync | null,
  ) {
    this.files = new FileStore(ws.db);
    if (this.remote) {
      void this.pump();
      this.timer = setInterval(() => void this.pump(), RETRY_MS);
      window.addEventListener("online", this.onOnline);
    }
  }

  private get remote() {
    return this.ws.kind === "remote";
  }

  private onOnline = () => {
    this.missing.clear();
    this.emit();
    void this.pump();
  };

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  getVersion = () => this.version;
  private emit() {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  /** 上傳中的張數（左側欄的同步狀態） */
  get uploadCount() {
    return this.uploading.size;
  }

  view(id: string, thumb: boolean): MediaView {
    const url = this.urls.get(key(id, thumb)) ?? null;
    const exists = this.store.media.has(id);
    let state: MediaState;
    if (url) state = "ready";
    else if (!exists) state = "deleted";
    else if (this.missing.has(key(id, thumb))) state = !navigator.onLine && this.remote ? "offline" : "missing";
    else state = "loading";
    return { state: url && !exists ? "deleted" : state, url: exists ? url : null, uploading: this.uploading.has(id), failed: this.failed.get(id) ?? null };
  }

  /** 準備好這張圖片的網址（本機讀不到就下載） */
  request(id: string, thumb: boolean): Promise<void> {
    const k = key(id, thumb);
    if (this.urls.has(k) || this.missing.has(k)) return Promise.resolve();
    let p = this.loading.get(k);
    if (!p) {
      p = this.load(id, thumb).finally(() => this.loading.delete(k));
      this.loading.set(k, p);
    }
    return p;
  }

  private async load(id: string, thumb: boolean) {
    const k = key(id, thumb);
    let f = await this.files.get(id).catch(() => undefined);
    if (!f && this.remote) f = await this.fetchFile(id);
    if (this.closed) return;
    const blob = f && (thumb ? (f.thumb ?? f.blob) : f.blob);
    if (blob) this.urls.set(k, URL.createObjectURL(blob));
    else this.missing.add(k);
    this.emit();
  }

  /** 從伺服器下載原圖和縮圖，存到本機 */
  private async fetchFile(id: string) {
    if (this.ws.kind !== "remote") return undefined;
    try {
      const [orig, small] = await Promise.all([this.get(id, false), this.get(id, true)]);
      if (!orig) return undefined;
      const f = { blob: orig, thumb: small, mime: orig.type || (this.store.media.get(id)?.get("mime") as string) || "", uploaded: true };
      await this.files.put(id, f).catch(() => {});
      return f;
    } catch {
      return undefined;
    }
  }

  private async headers(): Promise<HeadersInit> {
    if (this.ws.kind !== "remote") return {};
    const token = await tokenOf(this.ws.server);
    return { ...(isDesktop ? { "X-Banyan-Client": "desktop" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  private url(id: string) {
    return this.ws.kind === "remote" ? `${this.ws.server}/api/media/${this.ws.id}/${id}` : "";
  }

  private async get(id: string, thumb: boolean): Promise<Blob | null> {
    const res = await fetch(this.url(id) + (thumb ? "?thumb=1" : ""), { credentials: "same-origin", headers: await this.headers() });
    return res.ok ? res.blob() : null;
  }

  /** 把檔案加進媒體庫：存到本機、寫進 Yjs、在背景上傳 */
  async add(files: { blob: Blob; name?: string }[]): Promise<AddResult> {
    const out: AddResult = { ids: [], fresh: [], media: [], errors: [] };
    if (this.store.readOnly) return out;
    const ready: Prepared[] = [];
    for (const f of files) {
      const p = await prepare(f.blob, f.name).catch((): IngestError => "broken");
      if (typeof p === "string") out.errors.push(INGEST_MESSAGES[p]);
      else ready.push(p);
    }
    for (const p of ready) {
      try {
        const had = await this.files.get(p.id);
        if (!had) await this.files.put(p.id, { blob: p.blob, thumb: p.thumb, mime: p.mime, uploaded: false });
      } catch {
        out.errors.push("這台裝置的空間不夠，圖片沒有存下來");
        continue;
      }
      const old = this.store.media.get(p.id);
      const m: Media = old
        ? { id: p.id, name: old.get("name") as string, mime: old.get("mime") as string, size: old.get("size") as number, w: old.get("w") as number, h: old.get("h") as number, createdAt: old.get("createdAt") as number, createdBy: old.get("createdBy") as string }
        : { id: p.id, name: p.name, mime: p.mime, size: p.blob.size, w: p.w, h: p.h, createdAt: Date.now(), createdBy: this.sync?.userId ?? "" };
      if (!addMedia(this.store, m)) out.fresh.push(p.id);
      out.ids.push(p.id);
      out.media.push(m);
      // 剛貼上的馬上看得到
      for (const thumb of [false, true]) {
        const k = key(p.id, thumb);
        this.missing.delete(k);
        if (!this.urls.has(k)) this.urls.set(k, URL.createObjectURL(thumb ? (p.thumb ?? p.blob) : p.blob));
      }
    }
    this.emit();
    if (this.remote && out.ids.length) void this.pump();
    return out;
  }

  /** 把還沒上傳的傳到伺服器 */
  private async pump() {
    if (this.pumping || this.closed || this.ws.kind !== "remote" || this.store.readOnly) return;
    this.pumping = true;
    try {
      const ids = await this.files.pending().catch(() => [] as string[]);
      // 已經從媒體庫刪掉的不用傳
      const todo = ids.filter((id) => this.store.media.has(id));
      todo.forEach((id) => this.uploading.add(id));
      if (todo.length) this.emit();
      for (const id of todo) {
        if (this.closed) break;
        const err = await this.upload(id);
        if (err === "offline") break;
        this.uploading.delete(id);
        if (err) this.failed.set(id, err);
        else {
          this.failed.delete(id);
          await this.files.markUploaded(id).catch(() => {});
        }
        this.emit();
      }
    } finally {
      this.pumping = false;
    }
  }

  /** 回傳錯誤訊息；連不上是 "offline"（等一下再試） */
  private async upload(id: string): Promise<string | null> {
    const f = await this.files.get(id);
    if (!f) return null;
    const send = async (body: Blob, query: string) => {
      const res = await fetch(`${this.url(id)}?${query}`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { ...(await this.headers()), "Content-Type": "application/octet-stream" },
        body,
      });
      if (res.ok) return null;
      const data = (await res.json().catch(() => null)) as { message?: string } | null;
      return data?.message ?? "上傳失敗";
    };
    try {
      const err = await send(f.blob, `type=${encodeURIComponent(f.mime)}`);
      if (err) return err;
      return f.thumb ? await send(f.thumb, "thumb=1") : null;
    } catch {
      return "offline";
    }
  }

  /** 存成檔案（下載） */
  async download(id: string) {
    const m = this.store.media.get(id);
    let f = await this.files.get(id).catch(() => undefined);
    if (!f && this.remote) f = await this.fetchFile(id);
    if (!f) return false;
    const a = document.createElement("a");
    const url = URL.createObjectURL(f.blob);
    a.href = url;
    a.download = `${(m?.get("name") as string) || "圖片"}.${ext(f.mime)}`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  }

  /** 下載全部到這台裝置（要長時間離線的人用）；回傳下載了幾張、幾張失敗 */
  async downloadAll(onProgress?: (done: number, total: number) => void): Promise<{ done: number; failed: number }> {
    const have = new Set(await this.files.keys().catch(() => [] as string[]));
    const todo = [...this.store.media.keys()].filter((id) => !have.has(id));
    let done = 0;
    let failed = 0;
    for (const id of todo) {
      if (this.closed) break;
      if (await this.fetchFile(id)) done++;
      else failed++;
      onProgress?.(done + failed, todo.length);
    }
    this.missing.clear();
    this.emit();
    return { done, failed };
  }

  close() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    window.removeEventListener("online", this.onOnline);
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls.clear();
    void this.files.close();
  }
}

const key = (id: string, thumb: boolean) => `${id}${thumb ? ":t" : ""}`;
const ext = (mime: string) => ({ "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" })[mime] ?? "img";

// ---------- 全域的 hub ----------

let current: MediaHub | null = null;
const hubListeners = new Set<() => void>();

export function setMediaHub(h: MediaHub | null) {
  current = h;
  hubListeners.forEach((l) => l());
}
export const mediaHub = () => current;

const noop = () => () => {};
const zero = () => 0;

/** 一張圖片的網址與狀態；thumb：用縮圖（縮小、格子裡） */
export function useMedia(id: string | null | undefined, thumb = false): MediaView {
  const hub = current;
  useSyncExternalStore(hub?.subscribe ?? noop, hub?.getVersion ?? zero);
  useEffect(() => {
    if (id && hub) void hub.request(id, thumb);
  }, [hub, id, thumb]);
  if (!hub || !id) return { state: "missing", url: null, uploading: false, failed: null };
  return hub.view(id, thumb);
}

/** 上傳中的張數 */
export function useUploadCount(): number {
  const hub = current;
  useSyncExternalStore(hub?.subscribe ?? noop, hub?.getVersion ?? zero);
  return hub?.uploadCount ?? 0;
}

// ---------- 給不在 React 裡的程式（編輯器的圖片區塊）用的 ----------

/** App 啟動時接上：打開媒體庫的某張、顯示提示 */
export const mediaNav = {
  show: (_id: string) => {},
  toast: (_msg: string) => {},
};
