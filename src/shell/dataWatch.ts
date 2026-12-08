import { isNativeApp } from "./platform";

/**
 * 資料夾被別人改了（桌面版三個 App 同時開著、同步資料夾）：Rust 監看資料夾，發 `data-changed`
 * （`lib.rs` 的 `start_watch`，路徑對應在 `data.rs` 的 `changed_doc`）。App 收到後讓那幾份重新讀（`Docs.refresh`）。
 * 自己寫的也會收到，`refresh` 比對內容後略過。網頁版沒有。
 */

export type ChangedKind = "journals" | "pages" | "dayboards" | "desk" | "drawer" | "styles" | "prefs" | "gitnotes" | "itemboards" | "catalogboards";

export interface ChangedDoc {
  kind: ChangedKind;
  key: string;
}

/** 開始接收；回傳停止的函式 */
export function onDataChanged(fn: (docs: ChangedDoc[]) => void): () => void {
  if (!isNativeApp()) return () => {};
  let alive = true;
  let stop: (() => void) | null = null;
  void import("@tauri-apps/api/event").then(async ({ listen }) => {
    const un = await listen<ChangedDoc[]>("data-changed", (e) => fn(e.payload));
    if (alive) stop = un;
    else un();
  });
  return () => {
    alive = false;
    stop?.();
  };
}
