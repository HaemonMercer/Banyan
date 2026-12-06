import { afterEach, describe, expect, it, vi } from "vitest";
import { serverFetch, serverFits, serverOf, WrongServer } from "./vaultServer";

describe("serverFits", () => {
  it("測試版只連 env 是 test 的伺服器", () => {
    expect(serverFits("test", true)).toBe(true);
    expect(serverFits("production", true)).toBe(false);
    expect(serverFits(undefined, true)).toBe(false);
  });
  it("正式版不連測試用的，沒有 env 的（banyan-vault、舊 Station）照常連", () => {
    expect(serverFits("test", false)).toBe(false);
    expect(serverFits("production", false)).toBe(true);
    expect(serverFits(undefined, false)).toBe(true);
  });
});

describe("serverOf", () => {
  it("取出 /api/v1/ 前面的伺服器網址（含共用空間）", () => {
    expect(serverOf("http://localhost:9301/api/v1/sync?since=0")).toBe("http://localhost:9301");
    expect(serverOf("https://h.ts.net/s/abc/api/v1/login")).toBe("https://h.ts.net/s/abc");
    expect(serverOf("asset://localhost/media/x.png")).toBeNull();
  });
});

describe("serverFetch（Vitest 不是測試版，照正式版的規則）", () => {
  afterEach(() => vi.unstubAllGlobals());

  const stub = (env: string | undefined) => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify(url.endsWith("/api/v1/hello") ? { app: "banyan-vault", env } : { ok: true }), { headers: { "content-type": "application/json" } });
    });
    return calls;
  };

  it("測試用的伺服器整個擋下：只問了 hello，真正的請求（帶 token）沒送出去", async () => {
    const calls = stub("test");
    await expect(serverFetch("http://a.test:9301/api/v1/sync", { headers: { Authorization: "Bearer x" } })).rejects.toBeInstanceOf(WrongServer);
    expect(calls).toEqual(["http://a.test:9301/api/v1/hello"]);
  });

  it("正式的伺服器照常送，hello 只問一次", async () => {
    const calls = stub("production");
    await serverFetch("http://b.test:9300/api/v1/sync");
    await serverFetch("http://b.test:9300/api/v1/index");
    expect(calls).toEqual(["http://b.test:9300/api/v1/hello", "http://b.test:9300/api/v1/sync", "http://b.test:9300/api/v1/index"]);
  });

  it("hello 本身不用先確認", async () => {
    const calls = stub("test");
    await serverFetch("http://c.test:9301/api/v1/hello");
    expect(calls).toEqual(["http://c.test:9301/api/v1/hello"]);
  });
});
