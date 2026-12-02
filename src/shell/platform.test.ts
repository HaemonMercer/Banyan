// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

let tauri = false;
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => tauri }));
const { isDesktop, isMobileApp, isNativeApp } = await import("./platform");

const ua = (s: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(s);
afterEach(() => {
  vi.restoreAllMocks();
  tauri = false;
});

describe("平台判斷", () => {
  it("網頁版：都不是", () => {
    ua("Mozilla/5.0 (Windows NT 10.0) Chrome/130");
    expect([isNativeApp(), isDesktop(), isMobileApp()]).toEqual([false, false, false]);
  });
  it("Windows 的 Tauri：桌面版", () => {
    tauri = true;
    ua("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/130");
    expect([isNativeApp(), isDesktop(), isMobileApp()]).toEqual([true, true, false]);
  });
  it("Android 的 Tauri：手機 App，不是桌面版（不能換資料夾、更新、存到下載資料夾）", () => {
    tauri = true;
    ua("Mozilla/5.0 (Linux; Android 15; Pixel 8) Chrome/130 Mobile");
    expect([isNativeApp(), isDesktop(), isMobileApp()]).toEqual([true, false, true]);
  });
});
