// 把貼上、拖進來、上傳的檔案變成媒體庫可以收的樣子：檢查格式與大小、HEIC 轉 JPEG、算雜湊、量尺寸、做縮圖。
export const MAX_BYTES = 20 * 1024 * 1024;
export const THUMB = 512;
/** 直接收的格式 */
export const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const HEIC = /^image\/hei[cf]/;
const HEIC_NAME = /\.(heic|heif)$/i;

export interface Prepared {
  id: string;
  blob: Blob;
  thumb: Blob | null;
  mime: string;
  name: string;
  w: number;
  h: number;
}

export type IngestError = "type" | "size" | "broken";

export const INGEST_MESSAGES: Record<IngestError, string> = {
  type: "不支援這種圖片格式",
  size: "圖片太大（上限 20 MB）",
  broken: "這張圖片打不開",
};

/** 剪貼簿、拖放裡的檔案，有圖片的（包含格式不支援的，才能提示） */
export function imageFiles(list: FileList | File[] | DataTransferItemList | null | undefined): File[] {
  if (!list) return [];
  const out: File[] = [];
  for (const x of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const f = x instanceof File ? x : x.kind === "file" ? x.getAsFile() : null;
    if (f && (f.type.startsWith("image/") || HEIC_NAME.test(f.name))) out.push(f);
  }
  return out;
}

export async function prepare(file: Blob, fileName?: string): Promise<Prepared | IngestError> {
  let blob = file;
  let mime = file.type;
  const heic = HEIC.test(mime) || (!!fileName && HEIC_NAME.test(fileName));
  if (!heic && !TYPES.includes(mime)) return "type";
  let img: HTMLImageElement;
  try {
    img = await load(blob);
  } catch {
    // HEIC：WebKit 看得懂，Chrome 看不懂
    return heic ? "type" : "broken";
  }
  if (heic) {
    const jpeg = await draw(img, img.naturalWidth, img.naturalHeight, "image/jpeg", 0.9);
    if (!jpeg) return "type";
    blob = jpeg;
    mime = "image/jpeg";
  }
  if (blob.size > MAX_BYTES) return "size";
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return "broken";
  const s = Math.min(1, THUMB / Math.max(w, h));
  // 小圖不做縮圖；GIF 一律做一張靜止的（縮小時停在第一格）
  const thumb = s < 1 || mime === "image/gif" ? await draw(img, Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)), "image/webp", 0.85) : null;
  const id = await sha256(blob);
  return { id, blob, thumb, mime, name: baseName(fileName), w, h };
}

export async function sha256(blob: Blob): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 檔名去掉副檔名；剪貼簿貼上的沒有名字，用「圖片 2026-12-13 14.05」 */
export function baseName(name?: string, now = new Date()): string {
  const n = name?.replace(/\.[^.]+$/, "").trim();
  // 截圖工具貼上的檔名常常是 image.png
  if (n && !/^(image|圖片|圖像)$/i.test(n)) return n;
  const p = (x: number) => String(x).padStart(2, "0");
  return `圖片 ${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}.${p(now.getMinutes())}`;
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
