import { isTauri } from "@tauri-apps/api/core";
import { WEB } from "./backend";

/**
 * 平台判斷集中在這裡（重構盤點 3.4，`Design/RefactorAudit.md`）。介面看「能不能做某件事」，不要自己判斷是哪個平台：
 *
 * - 原生 App（桌面版＋Android）：`isNativeApp()`；其中手機、平板的：`isMobileApp()`
 * - 桌面版（Tauri，不是手機）：`isDesktop()`
 * - 網頁版（Docker 版、Vault 提供的）：`WEB`
 * - 網頁 Demo（GitHub Pages，資料在 localStorage）：`DEMO`
 * - 只有觸控的裝置（手機、平板）：`touchOnly()`
 *
 * 資料指令一律用 `backend.ts` 的 `call`／`hasBackend`，不看這裡。
 */

export { WEB };

export const DEMO = import.meta.env.VITE_DEMO === "1";

/**
 * 測試版＝開發中的 Banyan（`npm run tauri dev`、`npm run dev`／`dev:web`；打包出來的正式版不是，Vitest 也不算）。
 * 只連測試用的 Station（`drawer/vaultServer.ts`）；桌面版的本機資料夾也分開（Rust `lib.rs` 的 `SHARED_ID` 看 `tauri::is_dev()`）。
 */
export const TEST_BUILD = import.meta.env.DEV && import.meta.env.MODE !== "test";

/** 原生 App（Tauri：桌面版與 Android）。有 Rust 後端、asset protocol、深層連結、外掛的地方用它。 */
export const isNativeApp = (): boolean => isTauri();

/** 手機、平板的原生 App（Tauri 的 Android；之後的 iOS）。 */
export const isMobileApp = (): boolean => isTauri() && typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

/** 桌面版（Tauri，不是手機）。只給桌面版才有的功能用：原生檔案拖放、檔案總管、選資料夾、存到下載資料夾、更新、Tailscale。 */
export const isDesktop = (): boolean => isTauri() && !isMobileApp();

/** 只有觸控、沒有滑鼠的裝置（手機、平板）。 */
export function touchOnly(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches;
}
