/**
 * localStorage 裡的個人偏好與瀏覽狀態（看哪個檢視、排序、欄寬、上次開的地方…）。
 * 存取失敗（隱私模式、空間滿了）不丟錯：記不住也沒關係。新的偏好用這裡的四個函式，不要再各自包 try／catch。
 */

/** 讀原始字串（沒有、讀不到都是 null） */
export function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** 寫原始字串 */
export function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 記不住也沒關係 */
  }
}

/** 讀 JSON；沒有、壞掉、`ok` 不認得的都回傳 fallback */
export function loadJson<T>(key: string, fallback: T, ok: (v: unknown) => boolean): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const v = JSON.parse(raw);
    return ok(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

/** 寫成 JSON */
export const saveJson = (key: string, value: unknown) => writePref(key, JSON.stringify(value));
