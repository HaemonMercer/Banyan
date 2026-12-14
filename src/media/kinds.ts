// 媒體的類型：從檔案判斷、上限、顯示用的文字與圖示（spec「媒體庫：影片、嵌入影片、PDF、網頁與其他檔案」）。
import type { Media, MediaKind } from "../store/model";

const MB = 1024 * 1024;

export const KIND_LABEL: Record<MediaKind, string> = {
  image: "圖片",
  video: "影片",
  embed: "嵌入影片",
  pdf: "PDF",
  web: "網頁",
  audio: "音訊",
  file: "附件",
};

/** 篩選選單的順序 */
export const KINDS: MediaKind[] = ["image", "video", "embed", "pdf", "web", "audio", "file"];

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|avi|ogv)$/i;
const AUDIO_EXT = /\.(mp3|m4a|wav|ogg|oga|aac|flac|opus)$/i;
const HEIC = /^image\/hei[cf]/;
const HEIC_EXT = /\.(heic|heif)$/i;

export const SVG = "image/svg+xml";
/** 是 SVG 檔（看類型或副檔名） */
export const isSvg = (mime: string, name = "") => mime === SVG || /\.svgz?$/i.test(name);

/** 從檔案判斷類型；SVG 是圖片（只放在 <img> 裡顯示）；HTML 這些當附件（不在 Banyan 裡顯示） */
export function kindOfFile(mime: string, name = ""): MediaKind {
  if (IMAGE_TYPES.includes(mime) || isSvg(mime, name) || HEIC.test(mime) || HEIC_EXT.test(name)) return "image";
  if (mime.startsWith("video/") || VIDEO_EXT.test(name)) return "video";
  if (mime.startsWith("audio/") || AUDIO_EXT.test(name)) return "audio";
  if (mime === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
  return "file";
}

/** 單一檔案上限：圖片 20 MB、影片 1 GB、其他 200 MB（伺服器也照這個擋） */
export const limitOf = (kind: MediaKind) => (kind === "image" ? 20 * MB : kind === "video" ? 1024 * MB : 200 * MB);
export const limitText = (kind: MediaKind) => (kind === "image" ? "圖片太大（上限 20 MB）" : kind === "video" ? "影片太大（上限 1 GB）" : "檔案太大（上限 200 MB）");

/** 副檔名（小寫，不含點） */
export const extOf = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? "";

/** 附件的圖示類別與顏色 */
export type FileGroup = "doc" | "sheet" | "slide" | "zip" | "code" | "audio" | "other";
export function fileGroup(ext: string, kind?: MediaKind): FileGroup {
  if (kind === "audio") return "audio";
  if (/^(docx?|odt|rtf|pages|txt|md)$/.test(ext)) return "doc";
  if (/^(xlsx?|ods|csv|tsv|numbers)$/.test(ext)) return "sheet";
  if (/^(pptx?|odp|key)$/.test(ext)) return "slide";
  if (/^(zip|rar|7z|tar|gz|tgz|bz2|xz)$/.test(ext)) return "zip";
  if (/^(js|ts|tsx|jsx|py|r|rb|go|rs|java|c|cpp|h|swift|kt|json|ya?ml|html?|css|sh|sql|ipynb)$/.test(ext)) return "code";
  return "other";
}

/** 可以執行的檔案：打開前先問 */
export const isExecutable = (ext: string) => /^(app|exe|msi|bat|cmd|com|sh|command|pkg|dmg|scr|ps1|vbs|jar|apk)$/.test(ext);

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < MB) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  if (n < 1024 * MB) return `${(n / MB).toFixed(n < 10 * MB ? 1 : 0)} MB`;
  return `${(n / 1024 / MB).toFixed(1)} GB`;
}

/** 3:05、1:02:03 */
export function fmtDuration(sec: number | undefined): string {
  if (!sec || !isFinite(sec)) return "";
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const p = (x: number) => String(x).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`;
}

export const hostOf = (url = "") => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** 格子、清單裡的第二行：「類型・長度／頁數／網域」 */
export function mediaMeta(m: Media): string {
  const parts: string[] = [m.kind === "file" ? fileTypeLabel(m) : KIND_LABEL[m.kind]];
  if (m.kind === "image" && m.w) parts.push(`${m.w}×${m.h}`);
  if (m.kind === "video" || m.kind === "audio" || m.kind === "embed") {
    const d = fmtDuration(m.duration);
    if (d) parts.push(d);
  }
  if (m.kind === "pdf" && m.pages) parts.push(`${m.pages} 頁`);
  if (m.kind === "web") parts.push(hostOf(m.url));
  if (m.kind === "embed" && m.site) parts.push(m.site);
  if (m.kind === "file") parts.push(fmtBytes(m.size));
  return parts.filter(Boolean).join("・");
}

/** 附件、音訊的類型字：DOCX、MP3 */
export function fileTypeLabel(m: Pick<Media, "name" | "mime" | "kind" | "ext">): string {
  const ext = fileExt(m);
  return ext ? ext.toUpperCase() : KIND_LABEL[m.kind];
}

/** 附件記的副檔名：名字裡沒有（已經去掉了）就從 mime 推 */
export function fileExt(m: Pick<Media, "mime" | "ext">): string {
  if (m.ext) return m.ext;
  const sub = m.mime.split("/")[1] ?? "";
  const known: Record<string, string> = {
    "vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    msword: "doc",
    "vnd.ms-excel": "xls",
    "vnd.ms-powerpoint": "ppt",
    mpeg: "mp3",
    "x-m4a": "m4a",
    mp4: "mp4",
    "x-zip-compressed": "zip",
    plain: "txt",
    "svg+xml": "svg",
    "octet-stream": "",
  };
  return known[sub] ?? (sub.length <= 5 ? sub : "");
}
