// 抓網址的標題、摘要、封面、網站圖示（spec「媒體庫：影片、嵌入影片、PDF、網頁與其他檔案」）。
// 網頁版的瀏覽器不能跨網站讀，所以由伺服器代抓。不抓內網位址，回應大小和時間都有上限。
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export interface Unfurled {
  /** 轉址之後的網址 */
  url: string;
  title: string;
  desc: string;
  /** 網站名稱 */
  site: string;
  /** 封面圖（data URL）；沒有是空字串 */
  image: string;
  /** 網站圖示（data URL） */
  icon: string;
  /** 能不能被別的網頁嵌入（X-Frame-Options、CSP frame-ancestors） */
  frameable: boolean;
}

const TIMEOUT = 8000;
const MAX_HTML = 1536 * 1024;
const MAX_IMAGE = 3 * 1024 * 1024;
const MAX_ICON = 100 * 1024;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Banyan/1.0";

export class UnfurlError extends Error {}

/** 內網、本機、保留的位址 */
export function isPrivate(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const x = ip.toLowerCase();
  if (x.startsWith("::ffff:")) return isPrivate(x.slice(7));
  return x === "::" || x === "::1" || x.startsWith("fc") || x.startsWith("fd") || x.startsWith("fe80") || x.startsWith("ff");
}

async function checkHost(u: URL) {
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new UnfurlError("只能抓 http、https 的網址");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) throw new UnfurlError("不能抓內網的網址");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new UnfurlError("找不到這個網站");
  if (addrs.some((a) => isPrivate(a.address))) throw new UnfurlError("不能抓內網的網址");
}

/** 自己跟著轉址走，每一站都檢查不是內網 */
async function get(raw: string, accept: string): Promise<Response> {
  let url = new URL(raw);
  for (let i = 0; i < 5; i++) {
    await checkHost(url);
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "User-Agent": UA, Accept: accept, "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8" } });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      void res.body?.cancel();
      url = new URL(loc, url);
      continue;
    }
    Object.defineProperty(res, "finalUrl", { value: url.href });
    return res;
  }
  throw new UnfurlError("轉址太多次");
}

async function body(res: Response, max: number): Promise<Buffer | null> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > max || !res.body) {
    void res.body?.cancel();
    return null;
  }
  const parts: Uint8Array[] = [];
  let n = 0;
  for await (const p of res.body as unknown as AsyncIterable<Uint8Array>) {
    n += p.length;
    if (n > max) return null;
    parts.push(p);
  }
  return Buffer.concat(parts);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&(\w+);/g, (m, n) => ENTITIES[n] ?? m)
    .replace(/\s+/g, " ")
    .trim();

/** <meta property|name="key" content="..."> 兩種屬性順序都找 */
function meta(html: string, keys: string[]): string {
  for (const key of keys) {
    const k = key.replace(/[.:]/g, (c) => `\\${c}`);
    const re = [new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*content=["']([^"']*)["']`, "i"), new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${k}["']`, "i")];
    for (const r of re) {
      const m = r.exec(html);
      if (m?.[1]) return decode(m[1]);
    }
  }
  return "";
}

function iconHref(html: string): string {
  for (const m of html.matchAll(/<link[^>]+>/gi)) {
    const tag = m[0];
    const rel = /rel=["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? "";
    const href = /href=["']([^"']+)["']/i.exec(tag)?.[1];
    if (href && /(^|\s)(icon|shortcut icon|apple-touch-icon)(\s|$)/.test(rel)) return decode(href);
  }
  return "/favicon.ico";
}

async function dataUrl(raw: string, base: string, max: number): Promise<string> {
  if (!raw) return "";
  try {
    const res = await get(new URL(raw, base).href, "image/*");
    const type = res.headers.get("content-type")?.split(";")[0].trim() ?? "";
    if (!res.ok || !type.startsWith("image/") || type.includes("svg")) {
      void res.body?.cancel();
      return "";
    }
    const buf = await body(res, max);
    return buf?.length ? `data:${type};base64,${buf.toString("base64")}` : "";
  } catch {
    return "";
  }
}

/** 能不能放進 iframe */
function frameable(h: Headers): boolean {
  const xfo = h.get("x-frame-options")?.toLowerCase() ?? "";
  if (xfo.includes("deny") || xfo.includes("sameorigin")) return false;
  const fa = /frame-ancestors([^;]*)/i.exec(h.get("content-security-policy") ?? "")?.[1]?.trim();
  return fa === undefined || fa.split(/\s+/).includes("*");
}

const OEMBED: [RegExp, (u: string) => string][] = [
  [/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//, (u) => `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(u)}`],
  [/^https?:\/\/(www\.|player\.)?vimeo\.com\//, (u) => `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(u)}`],
];

export async function unfurl(raw: string): Promise<Unfurled> {
  let start: URL;
  try {
    start = new URL(raw);
  } catch {
    throw new UnfurlError("網址不對");
  }
  const oembed = OEMBED.find(([re]) => re.test(start.href));
  if (oembed) {
    try {
      const res = await get(oembed[1](start.href), "application/json");
      const buf = res.ok ? await body(res, 256 * 1024) : null;
      const o = buf ? (JSON.parse(buf.toString()) as { title?: string; author_name?: string; provider_name?: string; thumbnail_url?: string }) : null;
      if (o?.title) {
        const site = o.provider_name ?? "";
        return {
          url: start.href,
          title: o.title,
          desc: o.author_name ?? "",
          site,
          image: await dataUrl(o.thumbnail_url ?? "", start.href, MAX_IMAGE),
          icon: "",
          frameable: true,
        };
      }
    } catch {
      // 抓不到就照一般網頁抓
    }
  }
  const res = await get(start.href, "text/html,application/xhtml+xml");
  const url = (res as Response & { finalUrl?: string }).finalUrl ?? start.href;
  const type = res.headers.get("content-type") ?? "";
  const canFrame = frameable(res.headers);
  if (!res.ok) {
    void res.body?.cancel();
    throw new UnfurlError(`網站回應 ${res.status}`);
  }
  if (!type.includes("html")) {
    void res.body?.cancel();
    return { url, title: decodeURIComponent(new URL(url).pathname.split("/").pop() || new URL(url).hostname), desc: "", site: new URL(url).hostname, image: "", icon: await dataUrl("/favicon.ico", url, MAX_ICON), frameable: canFrame };
  }
  const html = ((await body(res, MAX_HTML)) ?? Buffer.alloc(0)).toString("utf8");
  const title = meta(html, ["og:title", "twitter:title"]) || decode(/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? "") || new URL(url).hostname;
  const [image, icon] = await Promise.all([dataUrl(meta(html, ["og:image", "og:image:url", "twitter:image"]), url, MAX_IMAGE), dataUrl(iconHref(html), url, MAX_ICON)]);
  return {
    url,
    title: title.slice(0, 300),
    desc: meta(html, ["og:description", "description", "twitter:description"]).slice(0, 500),
    site: meta(html, ["og:site_name", "application-name"]) || new URL(url).hostname.replace(/^www\./, ""),
    image,
    icon,
    frameable: canFrame,
  };
}

const MAX_LOOKUP = 2 * 1024 * 1024;

/**
 * 查書目資料（spec「文獻庫與想法」的「新增文獻」）：網頁版的瀏覽器不能連 Crossref、arXiv 這些網站，由伺服器代抓原始的回應。
 * 和抓網址一樣不連內網，大小有上限；怎麼讀回來的資料由前端決定。
 */
export async function fetchForLookup(raw: string, accept: string): Promise<{ ok: boolean; status: number; text: string }> {
  let start: URL;
  try {
    start = new URL(raw);
  } catch {
    throw new UnfurlError("網址不對");
  }
  const res = await get(start.href, accept || "*/*");
  const buf = await body(res, MAX_LOOKUP);
  if (!buf) throw new UnfurlError("回應太大");
  return { ok: res.ok, status: res.status, text: buf.toString("utf8") };
}
