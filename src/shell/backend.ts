import { invoke, isTauri, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";

/**
 * 資料指令的後端：桌面版是 Tauri 的 `invoke`，Docker 版（`npm run build:web`，`VITE_WEB=1`）
 * 是同一組指令改用 HTTP 送到 `server/`（`POST api/<指令名>`，參數同樣是 camelCase 的 JSON，
 * `save_media` 這類送原始位元組的照樣送，標頭也照傳）。
 *
 * 讀寫資料（日記、頁面、Desk、Drawer、版本歷史、樣式、字預測模型、媒體）一律用 `hasBackend`／`call`；
 * 只有桌面版才有的功能（原生檔案拖放、檔案總管、選本機資料夾、存到下載資料夾、更新）看 `platform.ts` 的 `isDesktop()`。
 */

export const WEB = import.meta.env.VITE_WEB === "1";

/** 有沒有後端可以存資料（沒有就是瀏覽器預覽或網頁 Demo，資料在 localStorage）。 */
export const hasBackend = (): boolean => WEB || isTauri();

let reloading = false;

/** 呼叫資料指令；失敗時跟 Tauri 一樣 reject 錯誤訊息文字。 */
export async function call<T>(cmd: string, args?: InvokeArgs | Blob, options?: InvokeOptions): Promise<T> {
  if (!WEB) return invoke<T>(cmd, args as InvokeArgs, options);
  // 原始位元組：ArrayBuffer 或 Blob／File（File 由瀏覽器從磁碟串流上傳，大影片不用先讀進記憶體）
  const raw = args instanceof ArrayBuffer || ArrayBuffer.isView(args) || (typeof Blob !== "undefined" && args instanceof Blob);
  const headers = new Headers(options?.headers as HeadersInit | undefined);
  headers.set("content-type", raw ? "application/octet-stream" : "application/json");
  const res = await fetch(`api/${encodeURIComponent(cmd)}`, {
    method: "POST",
    headers,
    body: raw ? (args as BodyInit) : JSON.stringify(args ?? {}),
  });
  // Vault 提供的網頁版登出了（在設定按了 Sign out、換了密碼）：重新載入，伺服器會給登入頁
  if (res.status === 401 && !reloading) {
    reloading = true;
    location.reload();
  }
  const text = await res.text();
  if (!res.ok) throw text || `${res.status} ${res.statusText}`;
  return (text ? JSON.parse(text) : undefined) as T;
}
