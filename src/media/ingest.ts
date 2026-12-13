// 把貼上、拖進來、上傳的檔案變成媒體庫可以收的樣子：判斷類型、檢查大小、算雜湊，
// 再依類型準備：圖片（HEIC 轉 JPEG、尺寸、縮圖）、影片（封面、長度）、音訊（長度）、PDF（頁數、第一頁封面）。
import type { MediaKind } from "../store/model";
import { extOf, kindOfFile, limitOf, limitText } from "./kinds";
import { pdfCover, toBlob } from "./pdf";
import { sha256 } from "./sha256";

export { sha256 };
export const THUMB = 512;
/** 影片、PDF 的封面長邊 */
export const COVER = 640;
const HEIC = /^image\/hei[cf]/;
const HEIC_NAME = /\.(heic|heif)$/i;

export interface Prepared {
  id: string;
  kind: MediaKind;
  blob: Blob;
  /** 縮圖或封面；沒有是 null */
  thumb: Blob | null;
  mime: string;
  name: string;
  /** 副檔名（附件、音訊、影片） */
  ext: string;
  w: number;
  h: number;
  duration?: number;
  pages?: number;
}

/** 失敗的原因（給使用者看） */
export interface IngestError {
  error: string;
}

/** 剪貼簿、拖放裡的檔案（所有類型；資料夾、空的不算） */
export function mediaFiles(list: FileList | File[] | DataTransferItemList | null | undefined): File[] {
  if (!list) return [];
  const out: File[] = [];
  for (const x of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const f = x instanceof File ? x : x.kind === "file" ? x.getAsFile() : null;
    // 資料夾拖進來是沒有類型、大小 0 的檔案
    if (f && (f.size > 0 || f.type)) out.push(f);
  }
  return out;
}

export async function prepare(file: Blob, fileName = ""): Promise<Prepared | IngestError> {
  const kind = kindOfFile(file.type, fileName);
  if (kind === "image") return prepareImage(file, fileName);
  if (file.size > limitOf(kind)) return { error: limitText(kind) };
  const ext = extOf(fileName);
  const base = { kind, blob: file, mime: file.type || "application/octet-stream", name: baseName(fileName, kind), ext, thumb: null, w: 0, h: 0 };
  const id = await sha256(file);
  if (kind === "video") {
    const v = await videoInfo(file).catch(() => null);
    return { ...base, id, w: v?.w ?? 0, h: v?.h ?? 0, duration: v?.duration, thumb: v?.cover ?? null };
  }
  if (kind === "audio") {
    const duration = await audioDuration(file).catch(() => undefined);
    return { ...base, id, duration };
  }
  if (kind === "pdf") {
    const p = await pdfCover(file).catch(() => null);
    return { ...base, id, mime: "application/pdf", w: p?.w ?? 0, h: p?.h ?? 0, pages: p?.pages ?? 0, thumb: p?.cover ?? null };
  }
  return { ...base, id };
}

async function prepareImage(file: Blob, fileName: string): Promise<Prepared | IngestError> {
  let blob = file;
  let mime = file.type;
  const heic = HEIC.test(mime) || HEIC_NAME.test(fileName);
  let img: HTMLImageElement;
  try {
    img = await load(blob);
  } catch {
    // HEIC：WebKit 看得懂，Chrome 看不懂
    return { error: heic ? "不支援這種圖片格式" : "這張圖片打不開" };
  }
  if (heic) {
    const jpeg = await draw(img, img.naturalWidth, img.naturalHeight, "image/jpeg", 0.9);
    if (!jpeg) return { error: "不支援這種圖片格式" };
    blob = jpeg;
    mime = "image/jpeg";
  }
  if (blob.size > limitOf("image")) return { error: limitText("image") };
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return { error: "這張圖片打不開" };
  const s = Math.min(1, THUMB / Math.max(w, h));
  // 小圖不做縮圖；GIF 一律做一張靜止的（縮小時停在第一格）
  const thumb = s < 1 || mime === "image/gif" ? await draw(img, Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)), "image/webp", 0.85) : null;
  const id = await sha256(blob);
  return { id, kind: "image", blob, thumb, mime, name: baseName(fileName, "image"), ext: "", w, h };
}

/** 檔名去掉副檔名；剪貼簿貼上的沒有名字，用「圖片 2026-12-13 14.05」 */
export function baseName(name?: string, kind: MediaKind = "image", now = new Date()): string {
  const n = name?.replace(/\.[^.]+$/, "").trim();
  // 截圖工具貼上的檔名常常是 image.png
  if (n && !/^(image|圖片|圖像)$/i.test(n)) return n;
  const p = (x: number) => String(x).padStart(2, "0");
  const label = { image: "圖片", video: "影片", audio: "錄音", pdf: "PDF", file: "檔案", web: "網頁", embed: "影片" }[kind];
  return `${label} ${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}.${p(now.getMinutes())}`;
}

function load(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  return new Promise<HTMLImageElement>((resolve, reject) => {
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  }).finally(() => URL.revokeObjectURL(url));
}

/** 圖片做成縮圖（網頁的封面也用） */
export async function thumbOf(blob: Blob, max = COVER): Promise<{ thumb: Blob | null; w: number; h: number } | null> {
  try {
    const img = await load(blob);
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const thumb = await draw(img, Math.max(1, Math.round(img.naturalWidth * s)), Math.max(1, Math.round(img.naturalHeight * s)), "image/webp", 0.85);
    return { thumb, w: img.naturalWidth, h: img.naturalHeight };
  } catch {
    return null;
  }
}

function draw(img: HTMLImageElement, w: number, h: number, type: string, quality: number): Promise<Blob | null> {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return Promise.resolve(null);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, w, h);
  return new Promise((resolve) =>
    c.toBlob((b) => {
      // 不會編 WebP 的（WebKit）會給 PNG；縮圖改用 JPEG 比較小，透明的地方填白
      if (b && type === "image/webp" && b.type !== "image/webp") {
        ctx.globalCompositeOperation = "destination-over";
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, w, h);
        c.toBlob(resolve, "image/jpeg", quality);
      } else resolve(b);
    }, type, quality),
  );
}

/** 影片的大小、長度、封面（第一個有畫面的影格，大約 1 秒處）。瀏覽器播不了的格式會失敗 */
function videoInfo(blob: Blob): Promise<{ w: number; h: number; duration: number; cover: Blob | null }> {
  const url = URL.createObjectURL(blob);
  const v = document.createElement("video");
  v.muted = true;
  v.preload = "auto";
  v.playsInline = true;
  return new Promise<{ w: number; h: number; duration: number; cover: Blob | null }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), 15000);
    v.onerror = () => {
      clearTimeout(timer);
      reject(new Error("video"));
    };
    v.onloadedmetadata = () => {
      v.currentTime = Math.min(1, (v.duration || 0) * 0.1);
    };
    v.onseeked = async () => {
      clearTimeout(timer);
      const w = v.videoWidth;
      const h = v.videoHeight;
      let cover: Blob | null = null;
      if (w && h) {
        const s = Math.min(1, COVER / Math.max(w, h));
        const c = document.createElement("canvas");
        c.width = Math.round(w * s);
        c.height = Math.round(h * s);
        c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
        cover = await toBlob(c).catch(() => null);
      }
      resolve({ w, h, duration: isFinite(v.duration) ? v.duration : 0, cover });
    };
    v.src = url;
  }).finally(() => {
    v.removeAttribute("src");
    v.load();
    URL.revokeObjectURL(url);
  });
}

function audioDuration(blob: Blob): Promise<number> {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("audio");
  a.preload = "metadata";
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), 10000);
    a.onloadedmetadata = () => {
      clearTimeout(timer);
      resolve(isFinite(a.duration) ? a.duration : 0);
    };
    a.onerror = () => {
      clearTimeout(timer);
      reject(new Error("audio"));
    };
    a.src = url;
  }).finally(() => URL.revokeObjectURL(url));
}
