// 查書目資料時怎麼連到外面：桌面版直接連；網頁版連伺服器的工作區經過 /api/lookup 轉送，本機工作區只能用瀏覽器直接連（有些服務不給連）。
import { isDesktop, tokenOf, type Ws } from "../sync/server";
import type { Fetched, Fetcher } from "./lookup";

export function fetcherFor(ws: Ws | null): Fetcher {
  if (isDesktop) return desktop;
  if (ws?.kind === "remote") return (url, accept) => viaServer(ws.server, url, accept);
  return browser;
}

async function desktop(url: string, accept: string): Promise<Fetched> {
  const { fetch: tfetch } = await import("@tauri-apps/plugin-http");
  const res = await tfetch(url, { headers: { Accept: accept }, signal: AbortSignal.timeout(10000) });
  return { ok: res.ok, status: res.status, text: await res.text() };
}

async function viaServer(server: string, url: string, accept: string): Promise<Fetched> {
  const token = await tokenOf(server);
  const res = await fetch(`${server}/api/lookup`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ url, accept }),
  });
  const data = (await res.json().catch(() => null)) as (Fetched & { message?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.message ?? "連不上查詢服務");
  return data;
}

async function browser(url: string, accept: string): Promise<Fetched> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: accept }, signal: AbortSignal.timeout(10000) });
  } catch {
    throw new Error("網頁版的本機工作區連不上這個查詢服務，可以手動填");
  }
  return { ok: res.ok, status: res.status, text: await res.text() };
}
