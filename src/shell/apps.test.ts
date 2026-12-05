import { describe, expect, it } from "vitest";
import { appKey, appOfView, appUrl, defaultView, foreignApp, handoffOf, resolveApp, resolveIntegrated } from "./apps";
import { parseView, type View } from "./views";

describe("resolveApp", () => {
  it("建置時固定的優先", () => {
    expect(resolveApp("desk", "?app=drawer")).toBe("desk");
  });
  it("沒固定就看網址，不認得的是 Journal", () => {
    expect(resolveApp(undefined, "?app=drawer")).toBe("drawer");
    expect(resolveApp(undefined, "?app=nope")).toBe("journal");
    expect(resolveApp("", "")).toBe("journal");
  });
});

describe("整合版（桌面版）", () => {
  it("沒指定 App 的桌面版、VITE_APP=all、網址 ?app=all 是整合版", () => {
    expect(resolveIntegrated(undefined, "", true)).toBe(true);
    expect(resolveIntegrated("all", "", false)).toBe(true);
    expect(resolveIntegrated(undefined, "?app=all", false)).toBe(true);
    // 整合版的 APP 是 Journal（沿用它的 localStorage 鍵）
    expect(resolveApp("all", "?app=all")).toBe("journal");
  });
  it("指定了 App（Android）、網頁版的分區網址不是整合版", () => {
    expect(resolveIntegrated("desk", "", true)).toBe(false);
    expect(resolveIntegrated(undefined, "?app=desk", false)).toBe(false);
    expect(resolveIntegrated(undefined, "", false)).toBe(false);
  });
  it("整合版不交接：每個畫面都在這裡打開", () => {
    expect(foreignApp({ kind: "desk" }, "journal", true)).toBeNull();
    expect(foreignApp({ kind: "git", tab: "changes" }, "journal", true)).toBeNull();
    expect(foreignApp({ kind: "desk" }, "journal", false)).toBe("desk");
  });
});

describe("Banyan Git", () => {
  it("第四個 App：網址的 ?app=git、預設畫面是變更", () => {
    expect(resolveApp(undefined, "?app=git")).toBe("git");
    expect(defaultView("git", "2026-12-02")).toEqual({ kind: "git", tab: "changes" });
    expect(foreignApp({ kind: "git", tab: "changes" }, "journal")).toBe("git");
  });
  it("畫面存起來讀得回來，分頁不對用變更", () => {
    expect(parseView({ kind: "git", tab: "history", repo: "D:/a" })).toEqual({ kind: "git", tab: "history", repo: "D:/a" });
    expect(parseView({ kind: "git", tab: "nope" })).toEqual({ kind: "git", tab: "changes" });
  });
});

describe("appOfView", () => {
  it("每個畫面屬於一個 App，設定不屬於任何一個", () => {
    expect(appOfView({ kind: "day", date: "2026-12-01" })).toBe("journal");
    expect(appOfView({ kind: "page", name: "A" })).toBe("journal");
    expect(appOfView({ kind: "bujo" })).toBe("journal");
    expect(appOfView({ kind: "cards" })).toBe("journal");
    expect(appOfView({ kind: "desk" })).toBe("desk");
    expect(appOfView({ kind: "file", name: "F", tab: "dock" })).toBe("desk");
    expect(appOfView({ kind: "drawer", tab: "graph" })).toBe("drawer");
    expect(appOfView({ kind: "git", tab: "history", repo: "D:/code/x" })).toBe("git");
    expect(appOfView({ kind: "settings" })).toBeNull();
  });
  it("foreignApp：別的 App 的畫面才要交接", () => {
    expect(foreignApp({ kind: "desk" }, "journal")).toBe("desk");
    expect(foreignApp({ kind: "desk" }, "desk")).toBeNull();
    expect(foreignApp({ kind: "settings" }, "drawer")).toBeNull();
  });
});

describe("defaultView、appKey", () => {
  it("每個 App 有自己的首頁", () => {
    expect(defaultView("journal", "2026-12-01")).toEqual({ kind: "day", date: "2026-12-01" });
    expect(defaultView("desk", "2026-12-01")).toEqual({ kind: "desk" });
    expect(defaultView("drawer", "2026-12-01")).toEqual({ kind: "drawer", tab: "library" });
  });
  it("Journal 沿用舊的鍵（舊版整合版存的畫面讀得回來），其他加上 App", () => {
    expect(appKey("banyan.view", "journal")).toBe("banyan.view");
    expect(appKey("banyan.view", "desk")).toBe("banyan.view@desk");
  });
});

describe("交接網址", () => {
  it("畫面放在 hash，讀回來一樣；其他參數保留", () => {
    const view: View = { kind: "file", name: "專案 #1", tab: "dock", doc: "d1" };
    const url = new URL(appUrl("desk", view, "https://vault.local/s/x/?app=journal&k=1#old"));
    expect(url.pathname).toBe("/s/x/");
    expect(url.searchParams.get("app")).toBe("desk");
    expect(url.searchParams.get("k")).toBe("1");
    expect(parseView(handoffOf(url.hash))).toEqual(view);
  });
  it("不是交接的 hash 回傳 null", () => {
    expect(handoffOf("")).toBeNull();
    expect(handoffOf("#section")).toBeNull();
    expect(handoffOf("#open=%7Bbad")).toBeNull();
  });
});
