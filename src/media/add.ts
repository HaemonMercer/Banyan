// 貼上、拖進來、上傳的共用部分：把檔案或網址交給 hub，失敗的原因用提示告訴使用者。
import { mediaHub, type AddResult } from "./hub";
import { mediaFiles } from "./ingest";
import { asUrl } from "./links";

type Toast = (msg: string, action?: undefined, opts?: { icon?: "spin" | "error"; stay?: boolean }) => void;

/** 加進媒體庫；沒有 hub 或檢視者時是 null */
export async function addFiles(files: File[], toast: Toast): Promise<AddResult | null> {
  const hub = mediaHub();
  if (!hub || hub.store.readOnly || !files.length) return null;
  const images = files.every((f) => f.type.startsWith("image/"));
  const what = images ? "張圖片" : "個檔案";
  // 處理需要一點時間（超過 0.3 秒）才提示
  const slow = setTimeout(() => toast(files.length > 1 ? `正在加入 ${files.length} ${what}…` : images ? "正在加入圖片…" : "正在加入檔案…", undefined, { icon: "spin", stay: true }), 300);
  const r = await hub.add(files.map((f) => ({ blob: f, name: f.name })));
  clearTimeout(slow);
  const errors = [...new Set(r.errors)];
  if (errors.length) toast(errors.join("；"), undefined, { icon: "error" });
  else if (r.ids.length) toast(r.ids.length > 1 ? `已加入 ${r.ids.length} ${what}` : images ? "已加入圖片" : "已加入檔案");
  return r;
}

/** 把網址加進媒體庫（網頁書籤或嵌入影片） */
export async function addUrl(url: string, toast?: Toast, bookmark = false): Promise<AddResult | null> {
  const hub = mediaHub();
  if (!hub || hub.store.readOnly) return null;
  const r = await hub.addLink(url, bookmark);
  if (r.errors.length) toast?.(r.errors.join("；"), undefined, { icon: "error" });
  return r;
}

/** 剪貼簿或拖放裡的檔案 */
export function filesOf(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = mediaFiles(data.files);
  return files.length ? files : mediaFiles(data.items);
}

/** 剪貼簿或拖放裡的網址（從瀏覽器拖網址、分頁，或複製了一個網址） */
export function urlOf(data: DataTransfer | null): string | null {
  if (!data) return null;
  const list = data.getData("text/uri-list");
  const first = list
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("#"));
  return asUrl(first ?? "") ?? asUrl(data.getData("text/plain"));
}

/** 拖進來的東西裡有檔案（還看不到是什麼檔案，dragover 時只知道種類） */
export const draggingFiles = (data: DataTransfer | null) => !!data && [...data.types].includes("Files");
/** 拖進來的是網址 */
export const draggingUrl = (data: DataTransfer | null) => !!data && [...data.types].includes("text/uri-list");
