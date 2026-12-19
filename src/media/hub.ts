// 打開的工作區的媒體檔案：從本機讀、在背景上傳、要顯示時才從伺服器下載（spec「圖片檔存在哪裡、怎麼同步」）。
// 一次只開一個工作區，所以用一個全域的 hub；畫面用 useMedia 取得網址與狀態。
// 縮圖（thumb）：圖片的縮圖，影片、PDF、網頁的封面。原檔（影片、PDF、音訊、附件）要用到時才下載。
import { useEffect, useSyncExternalStore } from "react";
import * as Y from "yjs";
import type { Store } from "../store/doc";
import { addMedia, blobCites, contentIds, contentOf, officeKind, setContent } from "../store/media";
import type { Media } from "../store/model";
import { isDesktop, tokenOf, type Ws } from "../sync/server";
import type { Sync } from "../sync/session";
import { FileStore, type StoredFile } from "./files";
import { prepare, prepareSvg, sha256, thumbOf, type Prepared } from "./ingest";
import { hostOf, SVG } from "./kinds";
import { normalizeUrl, PROVIDER_NAME, unfurl, videoOf, NoFetch } from "./links";
import { sha256Text } from "./sha256";

/**
 * ready：看得到；loading：正在讀或下載；offline：離線又沒下載過；
 * missing：哪裡都找不到（本機工作區少了檔案、伺服器沒有、沒有封面）；deleted：媒體庫裡已經刪掉
 */
export type MediaState = "ready" | "loading" | "offline" | "missing" | "deleted";

export interface MediaView {
  state: MediaState;
  url: string | null;
  /** 還在上傳 */
  uploading: boolean;
  /** 上傳的進度 0～1（大檔案分段傳） */
  progress: number | null;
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
/** 大於這個就分段上傳 */
const CHUNK = 8 * 1024 * 1024;
/** 抓到的標題、封面寫回去，不算進復原紀錄 */
export const META = "banyan-media-meta";

export class MediaHub {
  readonly files: FileStore;
  private urls = new Map<string, string>();
  private loading = new Map<string, Promise<void>>();
  private missing = new Set<string>();
  private uploading = new Map<string, number | null>();
  private failed = new Map<string, string>();
  private fetching = new Set<string>();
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
    // 之前當附件加進來的 SVG 改成圖片（spec「SVG 也當圖片」已決定 1）；工作區同步進來時也檢查
    this.stopSvg = store.subscribe(this.checkSvg);
    setTimeout(this.checkSvg, 0);
    if (this.remote) {
      void this.pump();
      this.timer = setInterval(() => void this.pump(), RETRY_MS);
      window.addEventListener("online", this.onOnline);
    }
  }

  private stopSvg: () => void;
  /** 試過轉換的 SVG 附件（這次打開只試一次） */
  private svgTried = new Set<string>();

  private checkSvg = () => {
    if (this.closed || this.store.readOnly) return;
    for (const m of Object.values(this.store.getSnapshot().media))
      if (m.kind === "file" && (m.ext === "svg" || m.mime === SVG) && !this.svgTried.has(m.id)) {
        this.svgTried.add(m.id);
        void this.svgToImage(m.id);
      }
  };

  /** 一個 SVG 附件改成圖片：補上大小與縮圖，白板上高度跟著內容的物件改成照比例的高度 */
  private async svgToImage(id: string) {
    const blob = await this.blobOf(id).catch(() => null);
    // 離線、還沒下載：下次打開再試
    if (!blob || this.closed) return;
    const name = this.store.getSnapshot().media[id]?.name ?? "";
    const p = await prepareSvg(new Blob([blob], { type: SVG }), `${name}.svg`).catch(() => null);
    // 壞掉的 SVG 就留著當附件
    if (!p || this.closed || this.store.readOnly) return;
    try {
      const had = await this.files.get(id);
      await this.files.put(id, { blob: p.blob, thumb: p.thumb, mime: SVG, uploaded: !this.remote || !p.thumb ? (had?.uploaded ?? true) : false });
    } catch {
      return;
    }
    const y = this.store.media.get(id);
    if (!y || y.get("kind") !== "file") return;
    this.store.run(() => {
      y.set("kind", "image");
      y.set("mime", SVG);
      y.set("w", p.w);
      y.set("h", p.h);
      y.delete("ext");
      this.store.boards.forEach((b) => {
        const items = b.get("items") as Y.Map<Y.Map<unknown>> | undefined;
        items?.forEach((it) => {
          if (it.get("type") !== "image" || it.get("media") !== id || typeof it.get("h") === "number") return;
          const w = (it.get("w") as number) || p.w;
          it.set("h", Math.max(1, Math.round((w * p.h) / p.w)));
        });
      });
    }, META);
    this.show(id, p.blob, p.thumb);
    void this.pump();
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

  /** 上傳中的檔案數（左側欄的同步狀態） */
  get uploadCount() {
    return this.uploading.size;
  }

  /** 上傳中的總進度 0～1；只有小檔案時是 null */
  get uploadProgress(): number | null {
    const p = [...this.uploading.values()].filter((x): x is number => x !== null);
    return p.length ? p.reduce((a, b) => a + b, 0) / p.length : null;
  }

  private kindOf(id: string) {
    return (this.store.media.get(id)?.get("kind") as Media["kind"] | undefined) ?? "image";
  }

  view(id: string, thumb: boolean): MediaView {
    const url = this.urls.get(key(id, thumb)) ?? null;
    const exists = this.store.media.has(id);
    let state: MediaState;
    if (url) state = "ready";
    else if (!exists) state = "deleted";
    else if (this.missing.has(key(id, thumb))) state = !navigator.onLine && this.remote ? "offline" : "missing";
    else state = "loading";
    return {
      state: url && !exists ? "deleted" : state,
      url: exists ? url : null,
      uploading: this.uploading.has(id),
      progress: this.uploading.get(id) ?? null,
      failed: this.failed.get(id) ?? null,
    };
  }

  /** 準備好網址（本機讀不到就下載）；thumb：縮圖或封面 */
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

  /** 原檔（播放、閱讀、下載用）；拿不到是 null */
  async blobOf(id: string): Promise<Blob | null> {
    const c = contentOf(this.store, id);
    if (c !== id) return this.contentBlob(c);
    let f = await this.files.get(id).catch(() => undefined);
    if (!f?.blob && this.remote) f = await this.fetchFile(id, false);
    return f?.blob ? this.typed(id, f.blob) : null;
  }

  /** Office 檔某個版本的內容 */
  async contentBlob(hash: string): Promise<Blob | null> {
    const had = await this.files.get(hash).catch(() => undefined);
    if (had?.blob || !this.remote) return had?.blob ?? null;
    const b = await this.get(hash, false).catch(() => null);
    if (b) await this.files.put(hash, { blob: b, thumb: null, mime: b.type, uploaded: true }).catch(() => {});
    return b;
  }

  /** Office 檔編輯完：存成新的內容並上傳，回傳內容的雜湊 */
  async saveContent(id: string, blob: Blob): Promise<string> {
    const hash = await sha256(blob);
    const had = await this.files.get(hash);
    if (!had?.blob) await this.files.put(hash, { blob, thumb: null, mime: blob.type, uploaded: false });
    this.store.undo.stopCapturing();
    setContent(this.store, id, hash, blob.size, this.sync?.userId ?? "", undefined, blobCites.get(blob));
    this.store.undo.stopCapturing();
    void this.pump();
    return hash;
  }

  /** 主題的版面存成檔案，回傳內容的雜湊；工作區記好之後再叫 push 上傳 */
  async saveSheet(blob: Blob): Promise<string> {
    const hash = await sha256(blob);
    const had = await this.files.get(hash);
    if (!had?.blob) await this.files.put(hash, { blob, thumb: null, mime: blob.type, uploaded: false });
    return hash;
  }
  push = () => void this.pump();

  /** 另外存一份：內容一樣，但之後各改各的 */
  async duplicate(id: string): Promise<Media | null> {
    const m = this.store.getSnapshot().media[id];
    if (m) await this.refreshOffice(id);
    const blob = m && !this.store.readOnly ? await this.blobOf(id) : null;
    if (!m || !blob) return null;
    const { content: _, ...rest } = m;
    const copy: Media = { ...rest, id: newId(), content: contentOf(this.store, id), name: `${m.name} 副本`, createdAt: Date.now(), createdBy: this.sync?.userId ?? "", size: blob.size };
    addMedia(this.store, copy);
    return copy;
  }

  /** 原檔照媒體資料的類型（伺服器把 SVG 當下載送出，類型是 octet-stream） */
  private typed(id: string, blob: Blob): Blob {
    const mime = this.store.media.get(id)?.get("mime") as string | undefined;
    // 縮圖是 WebP（不用換）；伺服器送回的原檔是 octet-stream
    return mime === SVG && !/^image\/(?!svg)/.test(blob.type) && blob.type !== SVG ? new Blob([blob], { type: SVG }) : blob;
  }

  /** 顯示用的網址：SVG 用 data URL（在 <img> 裡不會執行程式；就算被單獨打開也是另一個來源，碰不到 Banyan 的資料），其他用 blob URL */
  private async display(id: string, blob: Blob): Promise<string> {
    const b = this.typed(id, blob);
    if (b.type !== SVG) return URL.createObjectURL(b);
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(b);
    });
  }

  private async load(id: string, thumb: boolean) {
    const k = key(id, thumb);
    const image = this.kindOf(id) === "image";
    let f = await this.files.get(id).catch(() => undefined);
    const have = (x: StoredFile | undefined) => (thumb ? !!x?.thumb || (image && !!x?.blob) : !!x?.blob);
    if (!have(f) && this.remote) f = await this.fetchFile(id, thumb);
    if (this.closed) return;
    // 圖片沒有縮圖時用原圖；其他類型沒有封面就是沒有
    const blob = f && (thumb ? (f.thumb ?? (image ? f.blob : null)) : f.blob);
    const url = blob ? await this.display(id, blob).catch(() => null) : null;
    if (this.closed) return;
    if (url) this.urls.set(k, url);
    else this.missing.add(k);
    this.emit();
  }

  /** 從伺服器下載，存到本機。thumb：只要縮圖或封面（影片不用整支下載）；圖片一律原圖和縮圖一起 */
  private async fetchFile(id: string, thumb: boolean): Promise<StoredFile | undefined> {
    if (this.ws.kind !== "remote") return undefined;
    const kind = this.kindOf(id);
    const link = kind === "web" || kind === "embed";
    try {
      const had = await this.files.get(id).catch(() => undefined);
      const wantOrig = !link && (!thumb || kind === "image");
      const [orig, small] = await Promise.all([
        wantOrig && !had?.blob ? this.get(id, false) : Promise.resolve(had?.blob ?? null),
        had?.thumb ? Promise.resolve(had.thumb) : this.get(id, true),
      ]);
      if (!orig && !small) return had;
      const typed = orig ? this.typed(id, orig) : null;
      const f: StoredFile = { blob: typed, thumb: small, mime: (this.store.media.get(id)?.get("mime") as string) || typed?.type || "", uploaded: true, link };
      await this.files.put(id, f).catch(() => {});
      return f;
    } catch {
      return undefined;
    }
  }

  private async headers(): Promise<Record<string, string>> {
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
      const p = await prepare(f.blob, f.name).catch(() => ({ error: "這個檔案打不開" }));
      if ("error" in p) out.errors.push(p.error);
      else {
        ready.push(p);
        if (p.note) out.errors.push(p.note);
      }
    }
    for (const p of ready) {
      try {
        const had = await this.files.get(p.id);
        if (!had?.blob) await this.files.put(p.id, { blob: p.blob, thumb: p.thumb ?? had?.thumb ?? null, mime: p.mime, uploaded: false });
      } catch {
        out.errors.push("這台裝置的空間不夠，檔案沒有存下來");
        continue;
      }
      let old: Media | undefined = this.store.getSnapshot().media[p.id];
      // 媒體庫裡那份已經改過：當成新的一份，不蓋掉改過的（Design/office-spec.md「邊界情況」）
      const again = officeKind(old) && contentOf(this.store, p.id) !== p.id;
      const file = p.id;
      if (again) {
        old = undefined;
        p.id = newId();
      }
      const m: Media = old ?? {
        id: p.id,
        kind: p.kind,
        name: p.name,
        mime: p.mime,
        size: p.blob.size,
        w: p.w,
        h: p.h,
        createdAt: Date.now(),
        createdBy: this.sync?.userId ?? "",
        ...(p.ext ? { ext: p.ext } : {}),
        ...(again ? { content: file } : {}),
        ...(p.duration ? { duration: Math.round(p.duration * 10) / 10 } : {}),
        ...(p.pages !== undefined ? { pages: p.pages } : {}),
        ...(p.thumb && p.kind !== "image" ? { cover: true } : {}),
      };
      if (!addMedia(this.store, m)) out.fresh.push(p.id);
      out.ids.push(p.id);
      out.media.push(m);
      // 剛加的馬上看得到
      this.show(p.id, p.blob, p.thumb ?? (p.kind === "image" ? p.blob : null));
    }
    this.emit();
    if (this.remote && out.ids.length) void this.pump();
    return out;
  }

  private show(id: string, blob: Blob | null, thumb: Blob | null) {
    for (const [t, b] of [
      [false, blob],
      [true, thumb],
    ] as const) {
      if (!b) continue;
      const k = key(id, t);
      this.missing.delete(k);
      void this.display(id, b).then((url) => {
        if (this.closed) return;
        const old = this.urls.get(k);
        if (old?.startsWith("blob:")) URL.revokeObjectURL(old);
        this.urls.set(k, url);
        this.emit();
      });
    }
  }

  /** 把網址加進媒體庫：影片平台是嵌入影片，其他是網頁書籤；標題、封面在背景抓 */
  /** 加網址：影片平台變成嵌入影片，其他變成網頁書籤；bookmark 時影片平台也當成網頁書籤（另一個 id） */
  async addLink(raw: string, bookmark = false): Promise<AddResult> {
    const out: AddResult = { ids: [], fresh: [], media: [], errors: [] };
    if (this.store.readOnly) return out;
    let url: string;
    try {
      url = normalizeUrl(raw);
    } catch {
      out.errors.push("網址不對");
      return out;
    }
    const v = bookmark ? null : videoOf(url);
    const id = await sha256Text(bookmark && videoOf(url) ? `bookmark:${url}` : url);
    const host = new URL(url).hostname.replace(/^www\./, "");
    const old = this.store.getSnapshot().media[id];
    const m: Media = old ?? {
      id,
      kind: v ? "embed" : "web",
      name: host,
      mime: "",
      size: 0,
      w: 0,
      h: 0,
      createdAt: Date.now(),
      createdBy: this.sync?.userId ?? "",
      url,
      site: v ? PROVIDER_NAME[v.provider] : host,
      fetchedAt: 0,
    };
    if (!addMedia(this.store, m)) out.fresh.push(id);
    out.ids.push(id);
    out.media.push(m);
    if (!old || !old.fetchedAt) void this.refetch(id);
    this.emit();
    return out;
  }

  /** 抓（或重新抓）網址的標題、摘要、網站圖示、封面 */
  async refetch(id: string): Promise<void> {
    const y = this.store.media.get(id);
    const url = y?.get("url") as string | undefined;
    if (!y || !url || this.fetching.has(id) || this.store.readOnly) return;
    this.fetching.add(id);
    this.emit();
    const set = (fields: Record<string, unknown>) => {
      const cur = this.store.media.get(id);
      if (!cur) return;
      this.store.run(() => {
        for (const [k, v] of Object.entries(fields))
          if (v === undefined) cur.delete(k);
          else cur.set(k, v);
      }, META);
    };
    try {
      const u = await unfurl(url, this.ws);
      let cover: { thumb: Blob | null; w: number; h: number } | null = null;
      if (u.image) {
        const blob = await fetch(u.image)
          .then((r) => r.blob())
          .catch(() => null);
        cover = blob ? await thumbOf(blob) : null;
      }
      if (cover?.thumb) {
        await this.files.put(id, { blob: null, thumb: cover.thumb, mime: "", uploaded: false, link: true }).catch(() => {});
        this.show(id, null, cover.thumb);
      }
      const host = new URL(url).hostname.replace(/^www\./, "");
      const name = y.get("name") as string;
      set({
        // 使用者改過名字就不動
        ...(name === host || !name ? { name: u.title || host } : {}),
        desc: u.desc || undefined,
        site: u.site || undefined,
        icon: u.icon && u.icon.length < 60_000 ? u.icon : undefined,
        frame: u.frameable ?? undefined,
        cover: cover?.thumb ? true : (y.get("cover") as boolean | undefined),
        w: cover?.w ?? (y.get("w") as number) ?? 0,
        h: cover?.h ?? (y.get("h") as number) ?? 0,
        fetchedAt: Date.now(),
        fetchError: undefined,
      });
      if (this.remote && cover?.thumb) void this.pump();
    } catch (e) {
      set({ fetchedAt: Date.now(), fetchError: e instanceof NoFetch ? undefined : e instanceof Error ? e.message : "抓不到這個網址" });
    } finally {
      this.fetching.delete(id);
      this.emit();
    }
  }

  isFetching = (id: string) => this.fetching.has(id);

  /** 把還沒上傳的傳到伺服器 */
  private async pump() {
    if (this.pumping || this.closed || this.ws.kind !== "remote" || this.store.readOnly) return;
    this.pumping = true;
    try {
      const ids = await this.files.pending().catch(() => [] as string[]);
      // 已經從媒體庫刪掉的不用傳
      const live = contentIds(this.store);
      const todo = ids.filter((id) => live.has(id));
      todo.forEach((id) => this.uploading.set(id, this.uploading.get(id) ?? null));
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
    type Sent = { error?: string; received?: number; resume?: number };
    const send = async (body: Blob, query: string, range?: string): Promise<Sent> => {
      const res = await fetch(`${this.url(id)}?${query}`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { ...(await this.headers()), "Content-Type": "application/octet-stream", ...(range ? { "Content-Range": range } : {}) },
        body,
      });
      const data = (await res.json().catch(() => null)) as { message?: string; received?: number } | null;
      if (res.ok) return { received: data?.received };
      if (res.status === 409) return { resume: Number(data?.message ?? 0) };
      return { error: data?.message ?? "上傳失敗" };
    };
    try {
      const blob = f.blob;
      const type = `type=${encodeURIComponent(f.mime)}`;
      if (blob && blob.size > CHUNK) {
        // 大檔案分段傳；斷線後伺服器說收到多少，從那裡接著傳
        let at = 0;
        for (let tries = 0; at < blob.size && tries < 10_000; tries++) {
          const end = Math.min(blob.size, at + CHUNK);
          const r = await send(blob.slice(at, end), type, `bytes ${at}-${end - 1}/${blob.size}`);
          if (r.error) return r.error;
          at = r.resume ?? r.received ?? end;
          this.uploading.set(id, at / blob.size);
          this.emit();
        }
      } else if (blob) {
        const r = await send(blob, type);
        if (r.error) return r.error;
      }
      if (f.thumb) {
        const r = await send(f.thumb, f.link ? "thumb=1&link=1" : "thumb=1");
        if (r.error) return r.error;
      }
      return null;
    } catch {
      return "offline";
    }
  }

  /** 下載的檔名：名字加上副檔名 */
  fileName(id: string, mime = ""): string {
    const m = this.store.getSnapshot().media[id];
    const ext = m?.ext || extFromMime(m?.mime || mime || "");
    return `${m?.name || "檔案"}${ext ? `.${ext}` : ""}`;
  }

  /** 存成檔案（下載）；網頁書籤、嵌入影片用瀏覽器開網址 */
  /** Word、PowerPoint：先照資料庫更新同步的表格（Design/office-spec.md「同步的表格」） */
  private async refreshOffice(id: string) {
    if (this.store.readOnly || !officeKind(this.store.getSnapshot().media[id])) return;
    const { refreshSynced } = await import("../office/refreshSync");
    await refreshSynced(this.store, id);
  }

  async download(id: string) {
    const m = this.store.getSnapshot().media[id];
    if (m?.url) return openExternal(m.url);
    await this.refreshOffice(id);
    const blob = await this.blobOf(id);
    if (!blob) return false;
    const a = document.createElement("a");
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = this.fileName(id, blob.type);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  }

  /**
   * 好幾份打包成一個 ZIP 下載（資料夾的「全部下載」，spec「媒體庫的資料夾」）。
   * dir 是在 ZIP 裡的資料夾路徑；網頁書籤、嵌入影片存成 .url 捷徑。回傳下載不到的數量
   */
  async downloadZip(list: { id: string; dir: string }[], name: string): Promise<{ failed: number; total: number }> {
    const { Zip } = await import("../office/zip");
    const files = new Map<string, Uint8Array<ArrayBuffer>>();
    const enc = new TextEncoder();
    const clean = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim() || "未命名";
    const place = (dir: string, file: string) => {
      const dot = file.lastIndexOf(".");
      const [base, ext] = dot > 0 ? [file.slice(0, dot), file.slice(dot)] : [file, ""];
      let path = `${dir}${file}`;
      for (let i = 2; files.has(path); i++) path = `${dir}${base} ${i}${ext}`;
      return path;
    };
    let failed = 0;
    for (const { id, dir } of list) {
      const m = this.store.getSnapshot().media[id];
      if (!m) continue;
      const d = dir ? `${dir.split("/").map(clean).join("/")}/` : "";
      if (m.url) {
        files.set(place(d, `${clean(m.name || hostOf(m.url))}.url`), enc.encode(`[InternetShortcut]\r\nURL=${m.url}\r\n`));
        continue;
      }
      await this.refreshOffice(id);
      const blob = await this.blobOf(id).catch(() => null);
      if (!blob) {
        failed++;
        continue;
      }
      files.set(place(d, clean(this.fileName(id, blob.type))), new Uint8Array(await blob.arrayBuffer()));
    }
    if (files.size) {
      const zip = await Zip.empty().write(files, "application/zip");
      const a = document.createElement("a");
      const url = URL.createObjectURL(zip);
      a.href = url;
      a.download = `${clean(name)}.zip`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
    return { failed, total: list.length };
  }

  /** 用系統預設的程式打開附件：桌面版存到暫存資料夾再打開；網頁版下載 */
  async openFile(id: string) {
    if (!isDesktop) return this.download(id);
    await this.refreshOffice(id);
    const blob = await this.blobOf(id);
    if (!blob) return false;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_temp_file", new Uint8Array(await blob.arrayBuffer()), { headers: { name: encodeURIComponent(this.fileName(id, blob.type)) } });
    return true;
  }

  /** 下載全部到這台裝置（要長時間離線的人用）；回傳下載了幾個、幾個失敗 */
  async downloadAll(onProgress?: (done: number, total: number) => void): Promise<{ done: number; failed: number }> {
    const todo: string[] = [];
    for (const [id, y] of this.store.media) {
      const kind = (y.get("kind") as string) ?? "image";
      const link = kind === "web" || kind === "embed";
      const f = await this.files.get(contentOf(this.store, id)).catch(() => undefined);
      if (link ? !!y.get("cover") && !f?.thumb : !f?.blob) todo.push(id);
    }
    const sheets = new Set<string>();
    for (const t of Object.values(this.store.getSnapshot().slideThemes)) if (t.sheet && !(await this.files.get(t.sheet).catch(() => undefined))?.blob) sheets.add(t.sheet);
    todo.push(...sheets);
    let done = 0;
    let failed = 0;
    for (const id of todo) {
      if (this.closed) break;
      const c = contentOf(this.store, id);
      const f = c === id && !sheets.has(id) ? await this.fetchFile(id, false) : { blob: await this.contentBlob(c), thumb: null };
      if (f?.blob || f?.thumb) done++;
      else failed++;
      onProgress?.(done + failed, todo.length);
    }
    this.missing.clear();
    this.emit();
    return { done, failed };
  }

  close() {
    this.closed = true;
    this.stopSvg();
    if (this.timer) clearInterval(this.timer);
    window.removeEventListener("online", this.onOnline);
    this.urls.forEach((u) => u.startsWith("blob:") && URL.revokeObjectURL(u));
    this.urls.clear();
    void this.files.close();
  }
}

/** 內容不是 id 的媒體（Office 檔的副本）：隨機的 id，長得和雜湊一樣 */
const newId = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
const key = (id: string, thumb: boolean) => `${id}${thumb ? ":t" : ""}`;
const extFromMime = (mime: string) =>
  (
    ({
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/gif": "gif",
      "image/svg+xml": "svg",
      "image/webp": "webp",
      "application/pdf": "pdf",
      "video/mp4": "mp4",
      "video/quicktime": "mov",
      "video/webm": "webm",
      "audio/mpeg": "mp3",
      "audio/mp4": "m4a",
      "audio/x-m4a": "m4a",
      "audio/wav": "wav",
    }) as Record<string, string>
  )[mime] ?? "";

/** 用系統的瀏覽器開網址 */
export async function openExternal(url: string) {
  if (isDesktop) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else window.open(url, "_blank", "noopener,noreferrer");
  return true;
}

/** 媒體寫成 Yjs 的樣子（復原用） */
export const mediaToY = (m: Media) => {
  const y = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(m)) if (k !== "id" && v !== undefined) y.set(k, v);
  return y;
};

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

const NONE: MediaView = { state: "missing", url: null, uploading: false, progress: null, failed: null };

/** 媒體的網址與狀態；thumb：用縮圖或封面（縮小、格子裡、影片的封面）；enabled：false 時先不讀 */
export function useMedia(id: string | null | undefined, thumb = false, enabled = true): MediaView {
  const hub = current;
  useSyncExternalStore(hub?.subscribe ?? noop, hub?.getVersion ?? zero);
  useEffect(() => {
    if (id && hub && enabled) void hub.request(id, thumb);
  }, [hub, id, thumb, enabled]);
  if (!hub || !id) return NONE;
  return hub.view(id, thumb);
}

/** 上傳中的檔案數 */
export function useUploadCount(): number {
  const hub = current;
  useSyncExternalStore(hub?.subscribe ?? noop, hub?.getVersion ?? zero);
  return hub?.uploadCount ?? 0;
}

/** 上傳的總進度（大檔案） */
export function useUploadProgress(): number | null {
  const hub = current;
  useSyncExternalStore(hub?.subscribe ?? noop, hub?.getVersion ?? zero);
  return hub?.uploadProgress ?? null;
}

/** hub 有變化時重畫（抓標題中…） */
export function useHubVersion() {
  const hub = current;
  return useSyncExternalStore(hub?.subscribe ?? noop, hub?.getVersion ?? zero);
}

// ---------- 給不在 React 裡的程式（編輯器的媒體區塊）用的 ----------

/** App 啟動時接上：打開媒體庫的某個、顯示提示、在右欄看網頁、問一句 */
export const mediaNav = {
  show: (_id: string) => {},
  toast: (_msg: string) => {},
  browse: (_id: string) => {},
  confirm: async (_title: string, _body: string): Promise<boolean> => false,
};
