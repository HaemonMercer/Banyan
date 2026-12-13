// 網址：正規化、認出影片平台、抓標題與封面（spec「媒體庫：影片、嵌入影片、PDF、網頁與其他檔案」）。
// 網頁版的瀏覽器不能跨網站讀，由伺服器代抓（/api/unfurl）；桌面版用 Tauri 的 http 自己抓。
import { isDesktop, tokenOf, type Ws } from "../sync/server";

export type Provider = "youtube" | "vimeo" | "bilibili";

export const PROVIDER_NAME: Record<Provider, string> = { youtube: "YouTube", vimeo: "Vimeo", bilibili: "Bilibili" };

const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|msclkid|igshid|si|mc_cid|mc_eid|ref_src|spm|from|share_source|vd_source)$/i;

/** 只有一個 http(s) 網址（貼上、拖進來的文字） */
export function asUrl(text: string): string | null {
  const t = text.trim();
  if (!/^https?:\/\/\S+$/i.test(t) || t.length > 2000) return null;
  try {
    const u = new URL(t);
    return u.hostname.includes(".") || u.hostname === "localhost" ? u.href : null;
  } catch {
    return null;
  }
}

/** 影片平台的網址：哪個平台、影片 id */
export function videoOf(raw: string): { provider: Provider; id: string } | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, "");
  if (host === "youtu.be") {
    const id = u.pathname.slice(1).split("/")[0];
    return /^[\w-]{6,}$/.test(id) ? { provider: "youtube", id } : null;
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const v = u.searchParams.get("v");
    if (v && /^[\w-]{6,}$/.test(v)) return { provider: "youtube", id: v };
    const m = /^\/(shorts|embed|live|v)\/([\w-]{6,})/.exec(u.pathname);
    return m ? { provider: "youtube", id: m[2] } : null;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const m = /\/(?:video\/)?(\d{5,})/.exec(u.pathname);
    return m ? { provider: "vimeo", id: m[1] } : null;
  }
  if (host === "bilibili.com" || host === "b23.tv") {
    const m = /\/video\/(BV[\w]+|av\d+)/i.exec(u.pathname);
    return m ? { provider: "bilibili", id: m[1] } : null;
  }
  return null;
}

/** 同一個東西只有一種寫法：影片平台換成標準網址；去掉追蹤參數、結尾的 / */
export function normalizeUrl(raw: string): string {
  const v = videoOf(raw);
  if (v) return canonical(v.provider, v.id);
  const u = new URL(raw);
  u.hostname = u.hostname.toLowerCase();
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
  let s = u.href;
  if (u.pathname === "/" && !u.search && !u.hash) s = s.replace(/\/$/, "");
  return s;
}

function canonical(p: Provider, id: string): string {
  if (p === "youtube") return `https://www.youtube.com/watch?v=${id}`;
  if (p === "vimeo") return `https://vimeo.com/${id}`;
  return `https://www.bilibili.com/video/${id}`;
}

/** 播放器的網址（點了才載入，autoplay） */
export function embedSrc(url: string): string | null {
  const v = videoOf(url);
  if (!v) return null;
  if (v.provider === "youtube") return `https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&rel=0`;
  if (v.provider === "vimeo") return `https://player.vimeo.com/video/${v.id}?autoplay=1`;
  const bv = v.id.startsWith("BV") ? `bvid=${v.id}` : `aid=${v.id.slice(2)}`;
  return `https://player.bilibili.com/player.html?${bv}&autoplay=1&high_quality=1`;
}

/** 沒抓到封面時的平台封面（YouTube 有固定網址） */
export function fallbackCover(url: string): string | null {
  const v = videoOf(url);
  return v?.provider === "youtube" ? `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg` : null;
}

export interface Unfurled {
  url: string;
  title: string;
  desc: string;
  site: string;
  /** 封面圖：data URL 或網址；沒有是空字串 */
  image: string;
  /** 網站圖示（data URL） */
  icon: string;
  frameable: boolean | null;
}

/** 抓標題、封面。抓不到時丟出錯誤（訊息給使用者看） */
/** 網頁版的本機工作區抓不到標題和封面（spec 已決定 5）：只留網址和網域，不算失敗 */
export class NoFetch extends Error {
  constructor() {
    super("網頁版的本機工作區抓不到標題和封面");
  }
}

export async function unfurl(url: string, ws: Ws | null): Promise<Unfurled> {
  if (isDesktop) return unfurlHere(url);
  if (ws?.kind !== "remote") throw new NoFetch();
  const token = await tokenOf(ws.server);
  const res = await fetch(`${ws.server}/api/unfurl`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ url }),
  });
  const data = (await res.json().catch(() => null)) as (Unfurled & { message?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.message ?? "抓不到這個網址");
  return data;
}

// ---------- 桌面版：自己抓 ----------

async function unfurlHere(url: string): Promise<Unfurled> {
  const { fetch: tfetch } = await import("@tauri-apps/plugin-http");
  const get = (u: string, accept: string) =>
    tfetch(u, { headers: { Accept: accept, "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8" }, signal: AbortSignal.timeout(8000) });
  const v = videoOf(url);
  if (v && v.provider !== "bilibili") {
    const api = v.provider === "youtube" ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}` : `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url)}`;
    const res = await get(api, "application/json").catch(() => null);
    const o = res?.ok ? ((await res.json()) as { title?: string; author_name?: string; provider_name?: string; thumbnail_url?: string }) : null;
    if (o?.title) return { url, title: o.title, desc: o.author_name ?? "", site: o.provider_name ?? PROVIDER_NAME[v.provider], image: await dataUrlOf(get, o.thumbnail_url ?? "", url), icon: "", frameable: true };
  }
  const res = await get(url, "text/html,application/xhtml+xml");
  if (!res.ok) throw new Error(`網站回應 ${res.status}`);
  const final = res.url || url;
  const host = new URL(final).hostname.replace(/^www\./, "");
  if (!(res.headers.get("content-type") ?? "").includes("html")) return { url: final, title: decodeURIComponent(new URL(final).pathname.split("/").pop() || host), desc: "", site: host, image: "", icon: "", frameable: null };
  const html = (await res.text()).slice(0, 1_500_000);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const meta = (...keys: string[]) => {
    for (const k of keys) {
      const c = doc.querySelector(`meta[property="${k}"], meta[name="${k}"]`)?.getAttribute("content")?.trim();
      if (c) return c;
    }
    return "";
  };
  const icon = doc.querySelector('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]')?.getAttribute("href") ?? "/favicon.ico";
  const [image, ico] = await Promise.all([dataUrlOf(get, meta("og:image", "og:image:url", "twitter:image"), final), dataUrlOf(get, icon, final, 100 * 1024)]);
  return {
    url: final,
    title: (meta("og:title", "twitter:title") || doc.title || host).slice(0, 300),
    desc: meta("og:description", "description", "twitter:description").slice(0, 500),
    site: meta("og:site_name", "application-name") || host,
    image,
    icon: ico,
    // 桌面版用子 WebView 顯示，不受嵌入限制
    frameable: null,
  };
}

async function dataUrlOf(get: (u: string, a: string) => Promise<Response>, raw: string, base: string, max = 3 * 1024 * 1024): Promise<string> {
  if (!raw) return "";
  try {
    const res = await get(new URL(raw, base).href, "image/*");
    const type = res.headers.get("content-type")?.split(";")[0] ?? "";
    if (!res.ok || !type.startsWith("image/") || type.includes("svg")) return "";
    const blob = await res.blob();
    if (blob.size > max) return "";
    return await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => resolve("");
      r.readAsDataURL(new Blob([blob], { type }));
    });
  } catch {
    return "";
  }
}
