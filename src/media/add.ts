// 貼上、拖進來、上傳的共用部分：把檔案交給 hub，失敗的原因用提示告訴使用者。
import { mediaHub, type AddResult } from "./hub";
import { imageFiles } from "./ingest";

type Toast = (msg: string, action?: undefined, opts?: { icon?: "spin" | "error"; stay?: boolean }) => void;

/** 加進媒體庫；沒有 hub 或檢視者時是 null */
export async function addFiles(files: File[], toast: Toast): Promise<AddResult | null> {
  const hub = mediaHub();
  if (!hub || hub.store.readOnly || !files.length) return null;
  // 處理需要一點時間（超過 0.3 秒）才提示
  const slow = setTimeout(() => toast(files.length > 1 ? `正在加入 ${files.length} 張圖片…` : "正在加入圖片…", undefined, { icon: "spin", stay: true }), 300);
  const r = await hub.add(files.map((f) => ({ blob: f, name: f.name })));
  clearTimeout(slow);
  const errors = [...new Set(r.errors)];
  if (errors.length) toast(errors.join("；"), undefined, { icon: "error" });
  else if (r.ids.length) toast(r.ids.length > 1 ? `已加入 ${r.ids.length} 張圖片` : "已加入圖片");
  return r;
}

/** 剪貼簿或拖放裡的圖片檔 */
export function filesOf(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = imageFiles(data.files);
  return files.length ? files : imageFiles(data.items);
}

/** 拖進來的東西裡有檔案（還看不到是什麼檔案，dragover 時只知道種類） */
export const draggingFiles = (data: DataTransfer | null) => !!data && [...data.types].includes("Files");
