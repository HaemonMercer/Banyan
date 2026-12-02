// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchMissingMedia, installMediaFallback, isStreamUrl, setMediaFetcher, setMediaStreamer } from "./media";
import { SHOW_FROM, trackTransfer, transfers } from "./transfers";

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

describe("影片直接從 Vault 串流", () => {
  afterEach(() => setMediaStreamer(null));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const video = (src: string) => {
    const v = document.createElement("video");
    v.setAttribute("src", src);
    v.load = vi.fn();
    document.body.append(v);
    return v;
  };

  it("本機沒有的影片換成串流連結，不下載整個檔案", async () => {
    const fetcher = vi.fn(async () => true);
    setMediaFetcher(fetcher);
    setMediaStreamer(async (name) => `http://vault/api/v1/stream/tok1/${name}`);
    const off = installMediaFallback();
    const v = video("http://asset.localhost/D%3A%5Cdata%5Cmedia%5Cbig01.mp4");
    v.dispatchEvent(new Event("error"));
    await tick();
    expect(v.getAttribute("src")).toBe("http://vault/api/v1/stream/tok1/big01.mp4");
    expect(v.load).toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    off();
  });

  it("串流連結失效就要新的，換兩次還不行就停（不會一直重來）", async () => {
    let n = 0;
    const streamer = vi.fn(async (name: string) => `http://vault/api/v1/stream/t${++n}/${name}`);
    setMediaStreamer(streamer);
    const off = installMediaFallback();
    const v = video("http://asset.localhost/D%3A%5Cdata%5Cmedia%5Cbig02.mp4");
    for (let i = 0; i < 5; i++) {
      v.dispatchEvent(new Event("error"));
      await tick();
    }
    // 第一個連結＋失效後換一次新的，之後不再要
    expect(streamer).toHaveBeenCalledTimes(2);
    expect(v.getAttribute("src")).toBe("http://vault/api/v1/stream/t2/big02.mp4");
    off();
  });

  it("沒有串流（沒登入、舊版的 Vault）就照舊下載", async () => {
    const fetcher = vi.fn(async () => true);
    setMediaFetcher(fetcher);
    setMediaStreamer(async () => null);
    const off = installMediaFallback();
    const v = video("http://asset.localhost/D%3A%5Cdata%5Cmedia%5Cbig03.mp4");
    v.dispatchEvent(new Event("error"));
    await tick();
    await tick();
    expect(fetcher).toHaveBeenCalledWith("big03.mp4");
    expect(isStreamUrl("http://v/api/v1/stream/abc/x.mp4")).toBe(true);
    expect(isStreamUrl("http://asset.localhost/media/x.mp4")).toBe(false);
    off();
  });
});

describe("大檔案的傳輸進度", () => {
  it("小檔案不記；大檔案記到結束", () => {
    trackTransfer("save", "small.png", 1000).end();
    expect(transfers()).toEqual([]);
    const t = trackTransfer("upload", "big.mp4", SHOW_FROM * 4);
    t.progress(SHOW_FROM);
    expect(transfers()).toMatchObject([{ kind: "upload", name: "big.mp4", done: SHOW_FROM }]);
    t.end();
    expect(transfers()).toEqual([]);
  });
});
