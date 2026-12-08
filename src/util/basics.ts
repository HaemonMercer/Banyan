/**
 * 所有模組共用的小工具：純函式、不 import 任何模組（所以編輯器、Desk、Drawer、Git 都能用，不會互相拉進來）。
 * 新的「到處都要的一行函式」加在這裡，不要再在各個檔案裡各寫一份。
 */

/* ─── HTML／XML 跳脫 ─── */

/** 文字放進 HTML／XML 的內容：`&`、`<`、`>` */
export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** 文字放進雙引號的屬性值（放在內容裡也可以）：再加上 `"` */
export const escapeAttr = (s: string) => escapeHtml(s).replace(/"/g, "&quot;");

/* ─── 數字 ─── */

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** 留小數一位（存檔的座標） */
export const round1 = (n: number) => Math.round(n * 10) / 10;

/** 留小數兩位（路徑、圖表的座標） */
export const round2 = (n: number) => Math.round(n * 100) / 100;

/** 兩位數：`7` → `07` */
export const pad2 = (n: number) => String(n).padStart(2, "0");

/* ─── id、名稱 ─── */

/** 隨機的 id（白板的卡片、心智圖的主題、試算表的表格…） */
export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

let seq = 0;
/** 有前綴、照時間排的 id（Drawer 的條目、收藏、檔案…）；同一毫秒裡也不重複 */
export function stampId(prefix: string): string {
  seq = (seq + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 去掉重複的（順序照舊） */
export const uniq = <T>(xs: T[]) => [...new Set(xs)];

/**
 * 不跟 `taken` 重複的名稱：base、base 2、base 3…（不分大小寫；`key` 可以換成別的比對方式）。
 */
export function uniqueName(taken: Iterable<string>, base: string, key: (s: string) => string = (s) => s.toLowerCase()): string {
  const used = new Set([...taken].map(key));
  if (!used.has(key(base))) return base;
  for (let i = 2; ; i++) if (!used.has(key(`${base} ${i}`))) return `${base} ${i}`;
}

/* ─── 檔名 ─── */

/** 副檔名（小寫、不含點；沒有就是空字串） */
export const extOf = (name: string) => (/\.([^./\\]+)$/.exec(name)?.[1] ?? "").toLowerCase();

/** 路徑的最後一段 */
export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** 檔案或 Blob → data URL */
export function readDataUrl(blob: Blob): Promise<string> {
  return new Promise((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => bad(r.error);
    r.readAsDataURL(blob);
  });
}

/* ─── 讀 JSON 時的驗證 ─── */

/** 有限的數字，否則 d */
export const numOr = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** 字串，否則 d */
export const strOr = (v: unknown, d = "") => (typeof v === "string" ? v : d);

/* ─── 其他 ─── */

/** 試算表的欄名：0 → A、25 → Z、26 → AA */
export function colName(c: number): string {
  let s = "";
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** 搜尋的字（小寫、用空白分開；空的查詢是空陣列） */
export const searchWords = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);

/** 接到的錯誤 → 給使用者看的文字 */
export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `3 files`、`1 file` */
export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
