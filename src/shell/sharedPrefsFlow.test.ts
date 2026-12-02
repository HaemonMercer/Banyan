// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/** 假的 .banyan/prefs.json 與目前是哪個 App */
let file = "";
let writes = 0;
let app = "desk";
vi.mock("./backend", () => ({
  call: async (cmd: string, args?: { content: string }) => {
    if (cmd === "prefs_read") return file;
    if (cmd === "prefs_write") {
      writes++;
      file = args!.content;
    }
  },
}));
vi.mock("./platform", () => ({ isDesktop: () => true, isNativeApp: () => true }));
vi.mock("./apps", () => ({
  get APP() {
    return app;
  },
}));

/** 模擬一個 App 啟動：讀共用設定 → App 畫好（寫預設值）→ 開始同步 */
async function launch(name: string, mountDefaults: Record<string, string> = {}) {
  vi.resetModules();
  app = name;
  const m = await import("./sharedPrefs");
  await m.loadSharedPrefs();
  for (const [k, v] of Object.entries(mountDefaults)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
  const stop = m.installSharedPrefs();
  return { m, stop };
}

const prefs = () => (file ? JSON.parse(file) : {});

beforeEach(() => {
  file = "";
  writes = 0;
  localStorage.clear();
});

describe("三個 App 共用的設定", () => {
  it("新裝的 Desk 啟動時寫的預設值不會寫出去（第二次啟動也不會）", async () => {
    let { m, stop } = await launch("desk", { "banyan.favorites": "[]", "banyan.theme": '"system"' });
    await m.saveSharedPrefs();
    stop();
    ({ m, stop } = await launch("desk", { "banyan.favorites": "[]" }));
    await m.saveSharedPrefs();
    stop();
    expect(writes).toBe(0);
  });

  it("Journal 原本的設定寫出去，之後 Desk 讀得到", async () => {
    localStorage.setItem("banyan.favorites", '[{"kind":"page","name":"A"}]');
    let { m, stop } = await launch("journal");
    await m.saveSharedPrefs();
    stop();
    expect(prefs()["banyan.favorites"]).toBe('[{"kind":"page","name":"A"}]');
    localStorage.clear();
    ({ m, stop } = await launch("desk", { "banyan.favorites": "[]" }));
    expect(localStorage.getItem("banyan.favorites")).toBe('[{"kind":"page","name":"A"}]');
    stop();
  });

  it("在一個 App 改了，另一個重新讀時換上並通知；只寫自己改的鍵", async () => {
    file = JSON.stringify({ "banyan.theme": '"light"', "banyan.favorites": "[]" });
    const { m, stop } = await launch("drawer");
    localStorage.setItem("banyan.theme", '"dark"');
    await m.saveSharedPrefs();
    expect(prefs()).toEqual({ "banyan.theme": '"dark"', "banyan.favorites": "[]" });
    // 別的 App 改了收藏
    file = JSON.stringify({ ...prefs(), "banyan.favorites": '[{"kind":"desk"}]' });
    const seen: string[][] = [];
    window.addEventListener(m.PREFS_EVENT, (e) => seen.push((e as CustomEvent<string[]>).detail));
    await m.reloadSharedPrefs();
    expect(localStorage.getItem("banyan.favorites")).toBe('[{"kind":"desk"}]');
    expect(seen).toEqual([["banyan.favorites"]]);
    stop();
  });

  it("這裡也改了、還沒寫出去的鍵，不被別的 App 的值蓋掉", async () => {
    file = JSON.stringify({ "banyan.theme": '"light"' });
    const { m, stop } = await launch("desk");
    localStorage.setItem("banyan.theme", '"dark"');
    file = JSON.stringify({ "banyan.theme": '"system"' });
    await m.reloadSharedPrefs();
    expect(localStorage.getItem("banyan.theme")).toBe('"dark"');
    stop();
  });
});
