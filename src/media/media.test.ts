import { describe, expect, it } from "vitest";
import { asUrl, embedSrc, normalizeUrl, videoOf } from "./links";
import { fileGroup, fmtBytes, fmtDuration, isExecutable, kindOfFile, mediaMeta } from "./kinds";
import { Sha256 } from "./sha256";
import type { Media } from "../store/model";

describe("網址", () => {
  it("認得一般的網址，不認得其他文字", () => {
    expect(asUrl("https://example.com/a")).toBe("https://example.com/a");
    expect(asUrl("  http://example.com  ")).toBe("http://example.com/");
    expect(asUrl("javascript:alert(1)")).toBeNull();
    expect(asUrl("隨便打的字")).toBeNull();
    expect(asUrl("https://a.com b")).toBeNull();
  });

  it("認得 YouTube、Vimeo、Bilibili 的影片", () => {
    expect(videoOf("https://www.youtube.com/watch?v=arj7oStGLkU&t=10")).toEqual({ provider: "youtube", id: "arj7oStGLkU" });
    expect(videoOf("https://youtu.be/arj7oStGLkU")).toEqual({ provider: "youtube", id: "arj7oStGLkU" });
    expect(videoOf("https://www.youtube.com/shorts/arj7oStGLkU")?.id).toBe("arj7oStGLkU");
    expect(videoOf("https://vimeo.com/76979871")).toEqual({ provider: "vimeo", id: "76979871" });
    expect(videoOf("https://www.bilibili.com/video/BV1xx411c7mD")?.provider).toBe("bilibili");
    expect(videoOf("https://example.com/watch?v=x")).toBeNull();
  });

  it("同一支影片、同一頁網址整理成一樣（拿掉追蹤參數、結尾的 /）", () => {
    expect(normalizeUrl("https://youtu.be/arj7oStGLkU?si=abc")).toBe(normalizeUrl("https://www.youtube.com/watch?v=arj7oStGLkU"));
    expect(normalizeUrl("https://example.com/a/?utm_source=x&b=1")).toBe("https://example.com/a?b=1");
  });

  it("嵌入的播放器網址", () => {
    expect(embedSrc("https://www.youtube.com/watch?v=arj7oStGLkU")).toContain("youtube-nocookie.com/embed/arj7oStGLkU");
    expect(embedSrc("https://vimeo.com/76979871")).toContain("player.vimeo.com/video/76979871");
    expect(embedSrc("https://example.com")).toBeNull();
  });
});

describe("檔案類型", () => {
  it("依 mime 和副檔名分類", () => {
    expect(kindOfFile("image/png", "a.png")).toBe("image");
    expect(kindOfFile("image/svg+xml", "logo.svg")).toBe("image");
    expect(kindOfFile("", "logo.svg")).toBe("image");
    expect(kindOfFile("text/html", "page.html")).toBe("file");
    expect(kindOfFile("video/mp4", "a.mp4")).toBe("video");
    expect(kindOfFile("application/pdf", "a.pdf")).toBe("pdf");
    expect(kindOfFile("audio/mpeg", "a.mp3")).toBe("audio");
    expect(kindOfFile("", "資料.xlsx")).toBe("file");
    expect(fileGroup("xlsx")).toBe("sheet");
    expect(fileGroup("zip")).toBe("zip");
    expect(isExecutable("exe")).toBe(true);
    expect(isExecutable("pdf")).toBe(false);
  });

  it("大小、長度、第二行的字", () => {
    expect(fmtBytes(2.4 * 1024 * 1024)).toBe("2.4 MB");
    expect(fmtDuration(185)).toBe("3:05");
    expect(fmtDuration(3725)).toBe("1:02:05");
    const base: Media = { id: "x", kind: "pdf", name: "a", mime: "application/pdf", size: 1, w: 0, h: 0, createdAt: 0, createdBy: "" };
    expect(mediaMeta({ ...base, pages: 24 })).toBe("PDF・24 頁");
    expect(mediaMeta({ ...base, kind: "web", url: "https://www.psychologytoday.com/x" })).toBe("網頁・psychologytoday.com");
    expect(mediaMeta({ ...base, kind: "audio", mime: "audio/mp4", ext: "m4a", duration: 1450 })).toBe("音訊・24:10");
  });
});

describe("分段算 SHA-256", () => {
  it("和瀏覽器內建的結果一樣（跨過 64 位元組的邊界）", async () => {
    const data = new Uint8Array(1000).map((_, i) => (i * 31) % 256);
    const h = new Sha256();
    h.update(data.subarray(0, 63));
    h.update(data.subarray(63, 500));
    h.update(data.subarray(500));
    const want = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(h.digest()).toBe(want);
  });
});
