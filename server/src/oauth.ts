// 伺服器的 MCP 的登入（spec「伺服器的 MCP」）：OAuth 2.1，授權碼＋PKCE，AI 工具（Claude、ChatGPT、Gemini 等）自己註冊成 client。
// 同意畫面是前端的頁面（/oauth/authorize），透過 /api/oauth/authorize 問這裡、送出勾選的工作區。
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import { hashToken, newToken, RateLimit } from "./auth.ts";
import { tx, type Role } from "./db.ts";

const MIN = 60_000;
const DAY = 86400_000;
export const ACCESS_MS = 60 * MIN;
export const REFRESH_MS = 60 * DAY;
const CODE_MS = 10 * MIN;
/** AI 呼叫紀錄留多久 */
export const CALLS_KEEP = 30 * DAY;

export class OAuthError extends Error {
  status: number;
  code: string;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** 使用者可以給 AI 讀的工作區（同意畫面列出來的） */
export interface AiWorkspace {
  id: string;
  name: string;
  role: Role;
  members: number;
  /** 擁有者關掉了「成員可以用 AI」，而且自己不是擁有者 */
  off: boolean;
  /** AI 能不能修改（第二批）：不是檢視者，擁有者也沒有關掉「成員的 AI 可以修改」 */
  write: boolean;
}

/** 一個 AI 工具的授權 */
export interface Grant {
  id: string;
  userId: string;
  client: string;
  workspaces: string[];
  /** 可以修改的工作區（第二批）；一定也在 workspaces 裡 */
  writable: string[];
  /** 可以刪除的工作區（第三批）；一定也在 writable 裡 */
  deletable: string[];
}

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
/** 回呼網址：HTTPS，或本機的 http（Claude Code、Codex CLI、Gemini CLI） */
const okRedirect = (u: string) => {
  try {
    const url = new URL(u);
    if (url.hash) return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && LOOPBACK.includes(url.hostname);
  } catch {
    return false;
  }
};

/** 回呼網址和註冊的一樣嗎；本機的 http 不比 port，指令工具每次登入用的 port 可能不同（RFC 8252 7.3） */
export function sameRedirect(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  if (!okRedirect(registered) || !okRedirect(asked)) return false;
  const [a, b] = [new URL(registered), new URL(asked)];
  if (a.protocol !== "http:" || b.protocol !== "http:") return false;
  a.port = b.port = "";
  return a.href === b.href;
}

const isGoogle = (host: string) => /^oauth-redirect(-[a-z0-9]+)?\.googleusercontent\.com$/.test(host);

/** 允許後回到哪裡。名字是 AI 工具自己報的，可以假冒，所以哪一家公司只看回呼網址；認不出來是 null */
export function returnTo(redirectUri: string): { host: string; local: boolean; company: string | null } {
  const url = new URL(redirectUri);
  const host = url.hostname;
  // 本機的工具都回到這台電腦，看不出是哪一家
  if (LOOPBACK.includes(host)) return { host, local: true, company: null };
  const company = host === "claude.ai" || host === "claude.com" ? "Anthropic" : host === "chatgpt.com" ? "OpenAI" : isGoogle(host) ? "Google" : null;
  return { host, local: false, company };
}

const s256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string"))].slice(0, 200) : []);

export interface AuthorizeParams {
  clientId: string;
  redirectUri: string;
  challenge: string;
  state: string;
}

export function createOAuth(db: DatabaseSync, publicUrl: string) {
  const one = <T>(sql: string, ...a: (string | number | null)[]) => db.prepare(sql).get(...a) as T | undefined;
  const all = <T>(sql: string, ...a: (string | number | null)[]) => db.prepare(sql).all(...a) as T[];
  const run = (sql: string, ...a: (string | number | null)[]) => db.prepare(sql).run(...a);
  const registerByIp = new RateLimit(30, 60 * MIN);
  const tokenByIp = new RateLimit(120, MIN);
  const resource = `${publicUrl}/mcp`;

  const clientOf = (id: string) => {
    const c = one<{ id: string; name: string; redirect_uris: string }>("SELECT * FROM oauth_clients WHERE id = ?", id);
    return c ? { id: c.id, name: c.name, redirects: JSON.parse(c.redirect_uris) as string[] } : null;
  };

  /** 這個人現在能給 AI 讀的工作區：還是成員、沒刪除、沒歸檔 */
  const workspacesOf = (userId: string): AiWorkspace[] =>
    all<{ id: string; name: string; role: Role; ai_off: number; ai_write_off: number; members: number }>(
      `SELECT w.id, w.name, m.role, w.ai_off, w.ai_write_off, (SELECT count(*) FROM members x WHERE x.workspace_id = w.id) members
       FROM members m JOIN workspaces w ON w.id = m.workspace_id
       WHERE m.user_id = ? AND w.deleted_at IS NULL AND w.archived_at IS NULL ORDER BY m.joined_at`,
      userId,
    ).map((w) => ({
      id: w.id,
      name: w.name,
      role: w.role,
      members: w.members,
      off: !!w.ai_off && w.role !== "owner",
      write: w.role === "owner" || (w.role === "editor" && !w.ai_write_off),
    }));

  /** 授權裡現在還讀得到的工作區（成員、擁有者的開關、刪除歸檔，每次都重新看） */
  const readable = (g: Grant) => {
    const want = new Set(g.workspaces);
    return workspacesOf(g.userId).filter((w) => want.has(w.id) && !w.off);
  };

  /** 勾的工作區裡，哪些開了「可以修改」而且現在真的能改 */
  const pickLevels = (userId: string, list: string[], write: unknown, del: unknown) => {
    const w = pickWritable(userId, list, write);
    const want = new Set(ids(del));
    return { writable: JSON.stringify(w), deletable: JSON.stringify(w.filter((id) => want.has(id))) };
  };
  const pickWritable = (userId: string, list: string[], chosen: unknown) => {
    const can = new Set(workspacesOf(userId).filter((w) => w.write && !w.off).map((w) => w.id));
    const want = new Set(ids(chosen));
    return list.filter((id) => want.has(id) && can.has(id));
  };

  /** 同意畫面的參數不對時，不能轉回去（可能是假的網址），直接在畫面上說明 */
  function check(q: Record<string, unknown>): AuthorizeParams {
    const str = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : "");
    const client = clientOf(str("client_id"));
    if (!client) throw new OAuthError("invalid_client", "這個連線要求不認得，請回到 AI 工具重新連線。");
    const redirectUri = str("redirect_uri") || (client.redirects.length === 1 ? client.redirects[0] : "");
    if (!client.redirects.some((r) => sameRedirect(r, redirectUri))) throw new OAuthError("invalid_request", "回呼網址不對，請回到 AI 工具重新連線。");
    if (str("response_type") !== "code") throw new OAuthError("unsupported_response_type", "不支援這種登入方式。");
    if (str("code_challenge_method") !== "S256" || !/^[\w-]{43,128}$/.test(str("code_challenge")))
      throw new OAuthError("invalid_request", "連線要求少了安全檢查（PKCE），請更新 AI 工具再試。");
    const res = str("resource");
    if (res && res.replace(/\/+$/, "") !== resource) throw new OAuthError("invalid_target", "這個連線要求不是給這台伺服器的。");
    return { clientId: client.id, redirectUri, challenge: str("code_challenge"), state: str("state") };
  }

  const back = (p: AuthorizeParams, more: Record<string, string>) => {
    const u = new URL(p.redirectUri);
    for (const [k, v] of Object.entries(more)) u.searchParams.set(k, v);
    if (p.state) u.searchParams.set("state", p.state);
    u.searchParams.set("iss", publicUrl);
    return u.toString();
  };

  /** 換一組權杖：存取 1 小時、更新 60 天，只存雜湊。給 keep 就沿用那個更新權杖，到期時間往後延 */
  const issue = (grantId: string, keep?: string) => {
    const access = newToken();
    const refresh = keep ?? newToken();
    const now = Date.now();
    run("DELETE FROM oauth_tokens WHERE expires_at < ?", now);
    run("INSERT INTO oauth_tokens VALUES (?, ?, 'access', ?)", hashToken(access), grantId, now + ACCESS_MS);
    if (keep) run("UPDATE oauth_tokens SET expires_at = ? WHERE hash = ?", now + REFRESH_MS, hashToken(keep));
    else run("INSERT INTO oauth_tokens VALUES (?, ?, 'refresh', ?)", hashToken(refresh), grantId, now + REFRESH_MS);
    return { access_token: access, token_type: "Bearer", expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: "read write" };
  };

  const grantOf = (id: string): Grant | null => {
    const g = one<{ id: string; user_id: string; client_id: string; workspaces: string; writable: string; deletable: string }>("SELECT * FROM oauth_grants WHERE id = ?", id);
    return g ? { id: g.id, userId: g.user_id, client: g.client_id, workspaces: JSON.parse(g.workspaces), writable: JSON.parse(g.writable), deletable: JSON.parse(g.deletable) } : null;
  };

  async function token(body: Record<string, string>) {
    const type = body.grant_type;
    if (type === "authorization_code") {
      const row = one<{ client_id: string; user_id: string; redirect_uri: string; challenge: string; workspaces: string; writable: string; deletable: string }>(
        "DELETE FROM oauth_codes WHERE hash = ? AND expires_at > ? RETURNING *",
        hashToken(body.code ?? ""), Date.now(),
      );
      if (!row || row.client_id !== body.client_id) throw new OAuthError("invalid_grant", "授權碼不對或已經過期");
      if (body.redirect_uri && body.redirect_uri !== row.redirect_uri) throw new OAuthError("invalid_grant", "回呼網址不對");
      if (!body.code_verifier || !same(s256(body.code_verifier), row.challenge)) throw new OAuthError("invalid_grant", "PKCE 驗證失敗");
      if (one<{ disabled: number }>("SELECT disabled FROM users WHERE id = ?", row.user_id)?.disabled !== 0) throw new OAuthError("invalid_grant", "帳號已停用");
      // 同一個 AI 工具重新連線：沿用原本那一列，換成這次勾的工作區
      const id = tx(db, () => {
        const old = one<{ id: string }>("SELECT id FROM oauth_grants WHERE user_id = ? AND client_id = ?", row.user_id, row.client_id);
        if (old) {
          run("UPDATE oauth_grants SET workspaces = ?, writable = ?, deletable = ? WHERE id = ?", row.workspaces, row.writable, row.deletable, old.id);
          return old.id;
        }
        const nid = randomUUID();
        run("INSERT INTO oauth_grants (id, user_id, client_id, workspaces, writable, deletable, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", nid, row.user_id, row.client_id, row.workspaces, row.writable, row.deletable, Date.now());
        return nid;
      });
      return issue(id);
    }
    if (type === "refresh_token") {
      // 更新權杖用一次就換新的；Google 的文件要求不要換，所以只有它沿用同一個
      const old = body.refresh_token ?? "";
      const row = one<{ grant_id: string }>("SELECT grant_id FROM oauth_tokens WHERE hash = ? AND kind = 'refresh' AND expires_at > ?", hashToken(old), Date.now());
      const g = row && grantOf(row.grant_id);
      if (!g || (body.client_id && body.client_id !== g.client)) throw new OAuthError("invalid_grant", "更新權杖不對或已經過期");
      if (one<{ disabled: number }>("SELECT disabled FROM users WHERE id = ?", g.userId)?.disabled !== 0) throw new OAuthError("invalid_grant", "帳號已停用");
      const redirects = clientOf(g.client)?.redirects ?? [];
      if (redirects.length && redirects.every((r) => isGoogle(new URL(r).hostname))) return issue(g.id, old);
      run("DELETE FROM oauth_tokens WHERE hash = ?", hashToken(old));
      return issue(g.id);
    }
    throw new OAuthError("unsupported_grant_type", "不支援這種方式");
  }

  const metadata = () => ({
    issuer: publicUrl,
    authorization_endpoint: `${publicUrl}/oauth/authorize`,
    token_endpoint: `${publicUrl}/oauth/token`,
    registration_endpoint: `${publicUrl}/oauth/register`,
    revocation_endpoint: `${publicUrl}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["read", "write"],
    // 授權的回應一定帶 iss（見 back）；ChatGPT、Codex 看到這個才會用固定的回呼網址
    authorization_response_iss_parameter_supported: true,
  });
  const resourceMeta = () => ({ resource, authorization_servers: [publicUrl], scopes_supported: ["read", "write"], bearer_methods_supported: ["header"], resource_name: "Banyan" });

  return {
    resource,
    resourceMetaUrl: `${publicUrl}/.well-known/oauth-protected-resource/mcp`,
    workspacesOf,
    readable,
    /** 授權裡現在能修改的工作區 */
    writable: (g: Grant) => {
      const want = new Set(g.writable);
      return readable(g).filter((w) => w.write && want.has(w.id));
    },
    /** 授權裡現在能刪除的工作區：能改的才可能能刪 */
    canDelete: (g: Grant, ws: string) => g.deletable.includes(ws) && g.writable.includes(ws) && readable(g).some((w) => w.id === ws && w.write),
    grantOf,
    userName: (id: string) => one<{ name: string }>("SELECT name FROM users WHERE id = ?", id)?.name ?? "以前的成員",
    /** 連線的名字（例如 Claude Code）和連線的人 */
    namesOf: (g: Grant) =>
      one<{ client: string; user: string }>("SELECT c.name client, u.name user FROM oauth_clients c, users u WHERE c.id = ? AND u.id = ?", g.client, g.userId) ?? { client: "AI", user: "" },

    /** 還沒登入時要顯示的名字 */
    clientName: (q: Record<string, unknown>) => clientOf(check(q).clientId)!.name,
    /** 同意畫面要顯示的：哪個 AI 工具、回到哪裡、可以勾的工作區、每個工作區有幾個白板不給讀由呼叫的人補 */
    request(q: Record<string, unknown>, userId: string) {
      const p = check(q);
      const prev = one<{ workspaces: string; writable: string; deletable: string }>("SELECT workspaces, writable, deletable FROM oauth_grants WHERE user_id = ? AND client_id = ?", userId, p.clientId);
      return {
        client: clientOf(p.clientId)!.name,
        back: returnTo(p.redirectUri),
        workspaces: workspacesOf(userId),
        checked: prev ? (JSON.parse(prev.workspaces) as string[]) : [],
        checkedWrite: prev ? (JSON.parse(prev.writable) as string[]) : [],
        checkedDelete: prev ? (JSON.parse(prev.deletable) as string[]) : [],
      };
    },
    /** 按允許或取消：回傳要轉去的網址 */
    decide(q: Record<string, unknown>, userId: string, allow: boolean, chosen: unknown, chosenWrite?: unknown, chosenDelete?: unknown): string {
      const p = check(q);
      if (!allow) return back(p, { error: "access_denied", error_description: "使用者取消了" });
      const ok = new Set(workspacesOf(userId).filter((w) => !w.off).map((w) => w.id));
      const list = ids(chosen).filter((id) => ok.has(id));
      if (!list.length) throw new OAuthError("invalid_request", "至少要勾一個工作區");
      const code = newToken();
      const lv = pickLevels(userId, list, chosenWrite, chosenDelete);
      run("DELETE FROM oauth_codes WHERE expires_at < ?", Date.now());
      run(
        "INSERT INTO oauth_codes (hash, client_id, user_id, redirect_uri, challenge, workspaces, writable, deletable, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        hashToken(code), p.clientId, userId, p.redirectUri, p.challenge, JSON.stringify(list), lv.writable, lv.deletable, Date.now() + CODE_MS,
      );
      return back(p, { code });
    },

    /** MCP 的存取權杖 → 授權；過期、被撤銷、帳號停用都是 null */
    grantOfToken(token: string | undefined): Grant | null {
      if (!token) return null;
      const row = one<{ grant_id: string }>(
        "SELECT t.grant_id FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id JOIN users u ON u.id = g.user_id WHERE t.hash = ? AND t.kind = 'access' AND t.expires_at > ? AND u.disabled = 0",
        hashToken(token), Date.now(),
      );
      return row ? grantOf(row.grant_id) : null;
    },

    /** 記一次呼叫；舊的紀錄順便清掉 */
    logCall(g: Grant, tool: string, workspace: string | null) {
      const now = Date.now();
      run("INSERT INTO ai_calls VALUES (?, ?, ?, ?, ?)", now, g.userId, g.id, tool, workspace);
      run("UPDATE oauth_grants SET used_at = ? WHERE id = ?", now, g.id);
      if (Math.random() < 0.01) run("DELETE FROM ai_calls WHERE at < ?", now - CALLS_KEEP);
    },
    /** 最近一段時間的呼叫數（控制臺） */
    callsSince: (t: number) => one<{ n: number }>("SELECT count(*) n FROM ai_calls WHERE at > ?", t)!.n,

    // ---------- 設定 › AI ----------
    grantsOf(userId: string) {
      const mine = new Map(workspacesOf(userId).map((w) => [w.id, w]));
      return all<{ id: string; name: string; workspaces: string; writable: string; deletable: string; created_at: number; used_at: number | null }>(
        "SELECT g.id, c.name, g.workspaces, g.writable, g.deletable, g.created_at, g.used_at FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_id WHERE g.user_id = ? ORDER BY g.created_at DESC",
        userId,
      ).map((g) => ({
        id: g.id,
        name: g.name,
        workspaces: (JSON.parse(g.workspaces) as string[]).flatMap((id) => {
          const w = mine.get(id);
          const writable = new Set(JSON.parse(g.writable) as string[]);
          const write = writable.has(id) && !!w?.write;
          return w ? [{ id, name: w.name, write, delete: write && (JSON.parse(g.deletable) as string[]).includes(id) }] : [];
        }),
        createdAt: g.created_at,
        usedAt: g.used_at,
      }));
    },
    setGrantWorkspaces(userId: string, id: string, chosen: unknown, chosenWrite?: unknown, chosenDelete?: unknown) {
      const ok = new Set(workspacesOf(userId).filter((w) => !w.off).map((w) => w.id));
      const list = ids(chosen).filter((x) => ok.has(x));
      if (!list.length) throw new OAuthError("invalid_request", "至少要勾一個工作區");
      const lv = pickLevels(userId, list, chosenWrite, chosenDelete);
      return run("UPDATE oauth_grants SET workspaces = ?, writable = ?, deletable = ? WHERE id = ? AND user_id = ?", JSON.stringify(list), lv.writable, lv.deletable, id, userId).changes > 0;
    },
    revokeGrant: (userId: string, id: string) => run("DELETE FROM oauth_grants WHERE id = ? AND user_id = ?", id, userId).changes > 0,
    /** 這個工作區有幾位成員連了 AI（授權裡有這個工作區） */
    connectedIn: (ws: string) =>
      one<{ n: number }>(
        "SELECT count(DISTINCT g.user_id) n FROM oauth_grants g JOIN members m ON m.user_id = g.user_id AND m.workspace_id = ? WHERE EXISTS (SELECT 1 FROM json_each(g.workspaces) WHERE value = ?)",
        ws, ws,
      )!.n,

    /** /.well-known、/oauth 底下不經過前端的網址；處理了回傳 true */
    async handle(req: IncomingMessage, res: ServerResponse, url: URL, ip: string): Promise<boolean> {
      const path = url.pathname;
      const json = (status: number, body: unknown, more: Record<string, string> = {}) => {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*", ...more });
        res.end(JSON.stringify(body));
      };
      if (req.method === "OPTIONS" && (path.startsWith("/.well-known/") || ["/oauth/register", "/oauth/token", "/oauth/revoke"].includes(path))) {
        res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version", "Access-Control-Max-Age": "600" });
        res.end();
        return true;
      }
      if (req.method === "GET" && (path === "/.well-known/oauth-authorization-server" || path === "/.well-known/openid-configuration")) return json(200, metadata()), true;
      if (req.method === "GET" && (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp")) return json(200, resourceMeta()), true;
      const post = req.method === "POST";
      try {
        if (post && path === "/oauth/register") {
          if (!registerByIp.take(ip)) throw new OAuthError("too_many", "註冊太多次了", 429);
          const b = await readBody(req);
          const redirects = ids(b.redirect_uris);
          if (!redirects.length || !redirects.every(okRedirect)) throw new OAuthError("invalid_redirect_uri", "回呼網址要是 HTTPS，或本機的 http");
          const name = (typeof b.client_name === "string" ? b.client_name.trim() : "").slice(0, 60) || "AI 工具";
          const id = randomUUID();
          run("INSERT INTO oauth_clients VALUES (?, ?, ?, ?)", id, name, JSON.stringify(redirects), Date.now());
          json(201, {
            client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: redirects,
            grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none",
          });
          return true;
        }
        if (post && path === "/oauth/token") {
          if (!tokenByIp.take(ip)) throw new OAuthError("too_many", "太多次了", 429);
          const b = await readBody(req);
          const str: Record<string, string> = {};
          for (const [k, v] of Object.entries(b)) if (typeof v === "string") str[k] = v;
          json(200, await token(str));
          return true;
        }
        if (post && path === "/oauth/revoke") {
          const b = await readBody(req);
          const t = typeof b.token === "string" ? b.token : "";
          // 更新權杖被撤銷：整個授權一起拿掉
          const row = one<{ grant_id: string; kind: string }>("DELETE FROM oauth_tokens WHERE hash = ? RETURNING grant_id, kind", hashToken(t));
          if (row?.kind === "refresh") run("DELETE FROM oauth_grants WHERE id = ?", row.grant_id);
          json(200, {});
          return true;
        }
      } catch (e) {
        if (e instanceof OAuthError) json(e.status, { error: e.code, error_description: e.message });
        else {
          console.error(path, e);
          json(500, { error: "server_error" });
        }
        return true;
      }
      return false;
    },
  };
}
export type OAuth = ReturnType<typeof createOAuth>;

/** OAuth 的 body：表單或 JSON 都收 */
async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const p of req) {
    n += p.length;
    if (n > 64 * 1024) throw new OAuthError("invalid_request", "內容太大", 413);
    parts.push(p);
  }
  const text = Buffer.concat(parts).toString();
  if (!text) return {};
  if ((req.headers["content-type"] ?? "").startsWith("application/json")) {
    try {
      const v = JSON.parse(text);
      return v && typeof v === "object" && !Array.isArray(v) ? v : {};
    } catch {
      throw new OAuthError("invalid_request", "格式不對");
    }
  }
  return Object.fromEntries(new URLSearchParams(text));
}
