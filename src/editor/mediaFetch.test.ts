// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchMissingMedia, installMediaFallback, setMediaFetcher } from "./media";

afterEach(() => setMediaFetcher(null));

describe("用到才下載的媒體檔", () => {
  it("同一個檔案只下載一次；不是媒體檔、沒有登記下載的都是 false", async () => {
    const f = vi.fn(async () => true);
    expect(await fetchMissingMedia("media/a.png")).toBe(false);
    setMediaFetcher(f);
    const [a, b] = await Promise.all([fetchMissingMedia("media/a.png"), fetchMissingMedia("media/a.png")]);
    expect([a, b]).toEqual([true, true]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(f).toHaveBeenCalledWith("a.png");
    expect(await fetchMissingMedia("https://x.com/a.png")).toBe(false);
  });

  it("下載失敗算 false", async () => {
    setMediaFetcher(async () => {
      throw new Error("404");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await fetchMissingMedia("media/b.png")).toBe(false);
  });

  it("畫面上的圖片載入失敗：下載後重新載入（asset 網址也認得出檔名）", async () => {
    const f = vi.fn(async () => true);
    setMediaFetcher(f);
    const off = installMediaFallback();
    const img = document.createElement("img");
    img.setAttribute("src", "http://asset.localhost/D%3A%5Cdata%5Cmedia%5Cabc123.jpg");
    document.body.append(img);
    img.dispatchEvent(new Event("error"));
    await new Promise((r) => setTimeout(r, 0));
    expect(f).toHaveBeenCalledWith("abc123.jpg");
    off();
  });
});
