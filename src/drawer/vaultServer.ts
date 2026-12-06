import { TEST_BUILD } from "../shell/platform";
import { WEB } from "../shell/backend";

/**
 * 測試版和正式版的伺服器隔離：開發中的 Banyan（`TEST_BUILD`）只連測試用的 Station（`/api/v1/hello` 的 `env` 是 `test`，
 * `station/compose.test.yml` 設了 `STATION_ENV=test`），正式版反過來不連測試用的。
 *
 * 所有送到 Vault／Station 的請求都經過 `serverFetch`：第一次連某個伺服器先問 `/api/v1/hello`，不合就整個擋下（`WrongServer`），
 * 連 token 都不送出去。網頁版連的是提供這個網頁的伺服器本身（Station 給的網頁版），不擋。
 */

/** 這台伺服器能不能連：`env` 是 `/api/v1/hello` 回的（沒有＝正式的；banyan-vault 沒有這個欄位） */
export function serverFits(env: unknown, testBuild: boolean): boolean {
  return (env === "test") === testBuild;
}

/** 請求網址裡伺服器的部分（`https://主機/s/<id>/api/v1/sync` → `https://主機/s/<id>`）；不是 Vault API 的網址是 null */
export function serverOf(url: string): string | null {
  const i = url.indexOf("/api/v1/");
  return i < 0 ? null : url.slice(0, i);
}

export class WrongServer extends Error {
  constructor(testBuild = TEST_BUILD) {
    super(
      testBuild
        ? "This is a test build of Banyan: it only connects to a test Station (STATION_ENV=test, e.g. http://localhost:9301)."
        : "This is a test Station. Only a test build of Banyan can connect to it.",
    );
  }
}

const checked = new Map<string, Promise<void>>();

/** server 和這個網頁同一個來源（比對整個 origin，`http://localhost:1420` 不算 `http://localhost:14200`） */
function sameOrigin(server: string): boolean {
  try {
    return new URL(server || "/", location.href).origin === location.origin;
  } catch {
    return false;
  }
}

/** 這台伺服器合不合（記住結果；連不上或不合下次再問，伺服器可能換了） */
export function ensureServer(server: string): Promise<void> {
  if (WEB && typeof location !== "undefined" && sameOrigin(server)) return Promise.resolve();
  let p = checked.get(server);
  if (!p) {
    p = (async () => {
      let hello: { env?: unknown } | null;
      try {
        hello = await (await fetch(`${server}/api/v1/hello`)).json();
      } catch {
        throw new Error(`Couldn't reach ${new URL(server).origin}`);
      }
      if (!serverFits(hello?.env, TEST_BUILD)) throw new WrongServer();
    })();
    checked.set(server, p);
    p.catch(() => checked.delete(server));
  }
  return p;
}

/** 送到 Vault／Station 的 fetch：先確認伺服器合不合（`/api/v1/hello` 本身不用確認） */
export async function serverFetch(url: string, init?: RequestInit): Promise<Response> {
  const server = serverOf(url);
  if (server !== null && !url.slice(server.length).startsWith("/api/v1/hello")) await ensureServer(server);
  return fetch(url, init);
}
