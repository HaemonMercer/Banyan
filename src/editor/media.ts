import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { isNativeApp } from "../shell/platform";
import { call, hasBackend, WEB } from "../shell/backend";
import { trackTransfer } from "./transfers";

/**
 * 媒體檔案（圖片、GIF、影片）。
 *
 * 在 App 裡：檔案複製到 App 資料夾的 media/（Rust 指令 save_media、import_media），
 * Markdown 寫相對路徑 `media/檔名`，顯示時換成 asset protocol 的網址。
 * 只有前端（瀏覽器預覽）時：沒有地方存檔，改用 data URL 直接寫進 Markdown。
 *
 * 寫法都是 CommonMark：
 *   圖片、GIF：![說明](media/xxx.png)
 *   影片：HTML 區塊（CommonMark 沒有影片語法）
 *     <video src="media/xxx.mp4" controls>
 *     </video>
 */

export type MediaKind = "image" | "video";

let base: string | null = null;

/** App 啟動時取得 media 資料夾位置（之後顯示圖片才能換成網址）。 */
export async function initMedia(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    base = await invoke<string>("media_dir");
  } catch {
    base = null;
  }
}

const IMAGE_EXT = /^(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i;
const VIDEO_EXT = /^(mp4|webm|ogv|mov|m4v)$/i;

/** 依檔名或 MIME 類型判斷是圖片還是影片。 */
export function kindOf(name: string, type = ""): MediaKind | null {
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  const ext = name.split(".").pop() ?? "";
  if (IMAGE_EXT.test(ext)) return "image";
  if (VIDEO_EXT.test(ext)) return "video";
  return null;
}

function extOf(file: File): string {
  const fromName = file.name.includes(".") ? file.name.split(".").pop()! : "";
  if (fromName) return fromName;
  const sub = file.type.split("/")[1] ?? "bin";
  return sub === "jpeg" ? "jpg" : sub.replace(/\W.*$/, "");
}

function dataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** 大檔案一次送多少到 Rust（分段上傳 `media_part`） */
export const MEDIA_PART = 8 * 1024 * 1024;

const uploadId = () => `u${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * 一段一段寫進 media/（桌面版：`media_part`＋`media_finish`，名稱一樣是內容雜湊）。
 * 大檔案（影片、從 Vault 下載的）不用整個放進記憶體；`write` 要照順序呼叫，最後 `finish` 回傳 `media/檔名`。
 */
export function mediaWriter() {
  const id = uploadId();
  let offset = 0;
  return {
    async write(bytes: ArrayBuffer | Uint8Array) {
      offset = await call<number>("media_part", bytes, { headers: { "x-upload": id, "x-offset": String(offset) } });
    },
    finish: (ext: string) => call<string>("media_finish", { id, ext }),
    cancel: () => call<void>("media_cancel", { id }).catch(() => {}),
  };
}

/** 存一個檔案（貼上、選擇檔案），回傳 Markdown 裡要寫的位置。 */
export async function saveMedia(file: File): Promise<string> {
  if (!hasBackend()) return dataUrl(file);
  // 網頁版：直接送 File（瀏覽器從磁碟串流上傳，伺服器串流寫檔），不讀進記憶體
  if (WEB) return call<string>("save_media", file, { headers: { "x-ext": extOf(file) } });
  if (file.size <= MEDIA_PART) {
    const buf = await file.arrayBuffer();
    return call<string>("save_media", buf, { headers: { "x-ext": extOf(file) } });
  }
  // 桌面版的大檔案：每次讀一段送給 Rust
  const w = mediaWriter();
  const t = trackTransfer("save", file.name, file.size);
  try {
    for (let at = 0; at < file.size; at += MEDIA_PART) {
      await w.write(await file.slice(at, at + MEDIA_PART).arrayBuffer());
      t.progress(Math.min(at + MEDIA_PART, file.size));
    }
    return await w.finish(extOf(file));
  } catch (e) {
    await w.cancel();
    throw e;
  } finally {
    t.end();
  }
}

/** 複製磁碟上的檔案（從檔案總管拖進來的），回傳 Markdown 裡要寫的位置。 */
export async function importMediaPath(path: string): Promise<string> {
  return invoke<string>("import_media", { path });
}

/** `media/檔名` 換成可以顯示的網址；其他（http、data URL）原樣。 */
export function mediaUrl(src: string): string {
  const m = /^media\/([\w.-]+)$/.exec(src);
  if (!m || !base) return src;
  const sep = base.includes("\\") ? "\\" : "/";
  return convertFileSrc(base + sep + m[1]);
}

/** `media/檔名` 在磁碟上的完整路徑（在檔案總管顯示用）；不是 App 裡的媒體檔就是 null。 */
export function mediaFilePath(src: string): string | null {
  const m = /^media\/([\w.-]+)$/.exec(src);
  if (!m || !base) return null;
  const sep = base.includes("\\") ? "\\" : "/";
  return base + sep + m[1];
}

/** 渲染後的 HTML 裡，把 `media/…` 的 src 換成可以顯示的網址（原本的路徑留在 data-src，轉回 Markdown 時用）。 */
export function resolveMedia(html: string): string {
  if (!base || !html.includes("media/")) return html;
  return html.replace(
    /\b(src|poster)="(media\/[\w.-]+)"/g,
    (_, attr: string, src: string) => `${attr}="${mediaUrl(src)}" data-${attr}="${src}"`,
  );
}

/** 顯示用的 HTML 清理設定：允許影片，允許 Tauri 的 asset 網址。 */
/** DOMPurify 的設定。`code:` 是 Git 提交筆記的程式碼引用（`git/codeRef.ts`），不留下來的話編輯一次連結就不見了 */
export const PURIFY = {
  ADD_TAGS: ["video", "source"],
  ADD_ATTR: ["controls", "preload", "playsinline", "loop", "muted", "poster"],
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|asset|blob|code):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
};

const escapeAttr = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAlt = (s: string) => s.replace(/[\\[\]]/g, "\\$&");

/** 插入媒體時的 Markdown（圖片是一個只有圖片的段落，影片是 HTML 區塊）。 */
export function mediaMarkdown(src: string, kind: MediaKind, alt = ""): string {
  if (kind === "video") return `<video src="${escapeAttr(src)}" controls>\n</video>`;
  const dest = /[\s()<>]/.test(src) ? `<${src}>` : src;
  return `![${escapeAlt(alt)}](${dest})`;
}

/** 區塊是不是只有一張圖片或一段影片（點了選取，不進入文字編輯）。 */
export function isMediaBlock(text: string): MediaKind | null {
  const t = text.trim();
  if (/^!\[(?:[^\]\\]|\\.)*\]\((?:[^()\s]+|<[^>]*>)(?:\s+"[^"]*")?\)$/.test(t)) return "image";
  if (/^<video\b[^>]*>\s*<\/video>$/i.test(t)) return "video";
  return null;
}

// ─── 圖說（標題） ───────────────────────────────────────────────
//
// CommonMark 沒有圖說語法，用圖片本身的標題：![說明](media/x.png "圖說")，
// 影片用 title 屬性。編輯器把它顯示在圖片、影片下方；其他軟體會顯示成滑鼠提示。

const IMAGE_BLOCK = /^!\[((?:[^\]\\]|\\.)*)\]\(((?:[^()\s]+|<[^>]*>))(?:\s+"((?:[^"\\]|\\.)*)")?\)$/;
const VIDEO_OPEN = /^(<video\b)([^>]*)(>)/i;

const unescapeMd = (s: string) => s.replace(/\\(.)/g, "$1");
const unescapeHtml = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** 媒體區塊的圖說（沒有就是空字串）；不是媒體區塊時回傳 null。 */
export function mediaCaption(text: string): string | null {
  const t = text.trim();
  const img = IMAGE_BLOCK.exec(t);
  if (img) return img[3] !== undefined ? unescapeMd(img[3]) : "";
  if (isMediaBlock(t) === "video") {
    const m = /\btitle="([^"]*)"/i.exec(t);
    return m ? unescapeHtml(m[1]) : "";
  }
  return null;
}

/** 設定媒體區塊的圖說（空字串表示拿掉）；不是媒體區塊時原樣回傳。 */
export function setMediaCaption(text: string, caption: string): string {
  const cap = caption.replace(/\s*\n\s*/g, " ").trim();
  const t = text.trim();
  const img = IMAGE_BLOCK.exec(t);
  if (img) {
    const title = cap ? ` "${cap.replace(/[\\"]/g, "\\$&")}"` : "";
    return `![${img[1]}](${img[2]}${title})`;
  }
  if (isMediaBlock(t) === "video") {
    return t.replace(VIDEO_OPEN, (_, open: string, attrs: string, close: string) => {
      const rest = attrs.replace(/\s+title="[^"]*"/i, "");
      return open + rest + (cap ? ` title="${escapeAttr(cap)}"` : "") + close;
    });
  }
  return text;
}

/* ─── 用到才下載：本機沒有的媒體檔向 Vault 拿（`drawer/vault.ts` 用 `setMediaFetcher` 登記） ─── */

/** 下載一個媒體檔存進本機 media/（檔名不含 `media/`）；成功是 true */
type MediaFetcher = (name: string) => Promise<boolean>;
let fetcher: MediaFetcher | null = null;
/** 同一個檔案只下載一次（失敗的記住，下次重新整理畫面或重新登入再試） */
const fetching = new Map<string, Promise<boolean>>();

export function setMediaFetcher(f: MediaFetcher | null) {
  fetcher = f;
  fetching.clear();
}

const nameOf = (src: string) => /^media\/([\w.-]+)$/.exec(src)?.[1] ?? null;

/** 本機沒有 `media/檔名`：請 Vault 給一份。不是媒體檔、沒登入 Vault、Vault 也沒有都是 false */
export function fetchMissingMedia(src: string): Promise<boolean> {
  const name = nameOf(src);
  if (!name || !fetcher) return Promise.resolve(false);
  let p = fetching.get(name);
  if (!p) {
    p = fetcher(name).catch((e) => {
      console.error(`Couldn't download media/${name}`, e);
      return false;
    });
    fetching.set(name, p);
    // 失敗的不永遠記住：之後（例如重新登入後）再用到時再試
    void p.then((ok) => !ok && setTimeout(() => fetching.delete(name), 30_000));
  }
  return p;
}

/** 讀一個媒體檔（匯出、預覽用）；本機沒有就先下載 */
export async function fetchMedia(src: string): Promise<Response> {
  const res = await fetch(mediaUrl(src)).catch(() => null);
  if (res?.ok || !nameOf(src)) return res ?? fetch(mediaUrl(src));
  return (await fetchMissingMedia(src)) ? fetch(mediaUrl(src)) : (res ?? fetch(mediaUrl(src)));
}

/** 確定本機有這個媒體檔（直接給網址顯示的預覽用：PDF、網頁）；沒有就下載，拿不到是 false */
export async function ensureMedia(src: string): Promise<boolean> {
  if (!nameOf(src)) return true;
  const res = await fetch(mediaUrl(src), { method: "HEAD" }).catch(() => null);
  return res?.ok ? true : fetchMissingMedia(src);
}

/* ─── 影片直接從 Vault 串流播放（不先下載整個檔案） ─── */

/** 給一個本機沒有的媒體檔一個可以直接播放的網址（Vault 的短期連結，支援 Range）；拿不到是 null */
type MediaStreamer = (name: string) => Promise<string | null>;
let streamer: MediaStreamer | null = null;
/** 拿到的連結記住一陣子（連結本身幾個小時後失效，失效時 `error` 會再要一次） */
const streams = new Map<string, { url: string; at: number }>();
const STREAM_KEEP = 60 * 60 * 1000;

export function setMediaStreamer(s: MediaStreamer | null) {
  streamer = s;
  streams.clear();
}

/** 串流連結的網址形狀（`/api/v1/stream/<token>/<檔名>`）→ 檔名 */
const streamNameOf = (url: string) => /\/api\/v1\/stream\/[\w-]+\/([\w.-]+)(?:[?#].*)?$/.exec(url)?.[1] ?? null;
export const isStreamUrl = (url: string) => streamNameOf(url) !== null;
/** `media/檔名` 的檔名；不是媒體檔是 null */
export const mediaName = (src: string) => nameOf(src);

/** 本機沒有的影片：串流網址；`fresh` 不用記住的（舊的失效了） */
export async function streamUrl(name: string, fresh = false): Promise<string | null> {
  if (!streamer) return null;
  const hit = streams.get(name);
  if (hit && !fresh && Date.now() - hit.at < STREAM_KEEP) return hit.url;
  const url = await streamer(name).catch(() => null);
  if (url) streams.set(name, { url, at: Date.now() });
  else streams.delete(name);
  return url;
}

/** 畫面上的 `<img>`／`<video>` 網址指向的媒體檔名 */
function mediaNameOfUrl(url: string): string | null {
  let s = url;
  try {
    s = decodeURIComponent(url);
  } catch {
    /* 照原樣比對 */
  }
  // 網頁版的網址是相對的 `media/檔名`（前面沒有斜線），桌面版是 asset protocol 的 `…/media/檔名`
  return /(?:^|[\\/])media[\\/]([\w.-]+)(?:[?#].*)?$/.exec(s)?.[1] ?? null;
}

/**
 * 整個畫面的媒體檔載入失敗（本機還沒下載）：下載好再載入一次。圖片、影片在哪裡畫都一樣（編輯器、白板、Drawer…），
 * 不用每個元件自己處理。`error` 不會冒泡，所以在捕捉階段聽。
 */
export function installMediaFallback(): () => void {
  const onError = (e: Event) => {
    const el = e.target;
    if (!(el instanceof HTMLImageElement || el instanceof HTMLMediaElement || el instanceof HTMLSourceElement)) return;
    const url = el.getAttribute("src") ?? "";
    const media = el instanceof HTMLSourceElement ? el.parentElement : el;
    // 影片、音訊：先試著直接從 Vault 串流（邊下載邊播，不等整個檔案）；串流連結失效了再要一次新的
    if (media instanceof HTMLMediaElement) {
      const streamed = streamNameOf(url);
      const name = streamed ?? mediaNameOfUrl(url);
      if (!name) return;
      // 換過兩次還是不行（格式不支援、Vault 連不上）就不再試，不然會一直重來
      const tries = Number(media.dataset.streamTries ?? 0);
      if (streamed && tries >= 2) return;
      void streamUrl(name, !!streamed).then((s) => {
        if (el.getAttribute("src") !== url) return;
        if (s && s !== url) {
          media.dataset.streamTries = String(tries + 1);
          el.setAttribute("src", s);
          media.load();
        } else if (!streamed) {
          void fetchMissingMedia(`media/${name}`).then((ok) => ok && el.getAttribute("src") === url && media.load());
        }
      });
      return;
    }
    const name = mediaNameOfUrl(url);
    if (!name) return;
    void fetchMissingMedia(`media/${name}`).then((ok) => {
      if (!ok || el.getAttribute("src") !== url) return;
      // 圖片重設 src 就會重新載入；影片要 load()
      if (el instanceof HTMLImageElement) el.src = url;
      const video = el instanceof HTMLSourceElement ? el.parentElement : el;
      if (video instanceof HTMLVideoElement) video.load();
    });
  };
  document.addEventListener("error", onError, true);
  return () => document.removeEventListener("error", onError, true);
}
