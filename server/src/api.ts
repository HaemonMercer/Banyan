// 帳號、工作區、成員、邀請、備份的 HTTP API（spec「伺服器的資料表與 API」）。
import { randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";
import { checkPassword, COOKIE, cookieToken, createSession, hashPassword, hashToken, newToken, RateLimit, SESSION_MS, userOfToken, wasteTime } from "./auth.ts";
import { adminRoutes } from "./admin.ts";
import type { Backups } from "./backup.ts";
import { ROLES, tx, type Role, type User } from "./db.ts";
import { MAX_WORKSPACE, type Docs } from "./docs.ts";
import { MAX_MEDIA, type MediaFiles } from "./media.ts";
import { fetchForLookup, unfurl, UnfurlError } from "./unfurl.ts";
import type { Mcp } from "./mcp.ts";
import type { Monitor } from "./monitor.ts";
import { OAuthError, type OAuth } from "./oauth.ts";
import { desktopOrigin, sameOrigin, SPLIT_SCHEMA, type Sync } from "./sync.ts";
import { unitName, type Access, type Everyone, type Permissions } from "./access.ts";

const DAY = 86400_000;
const INVITE_MS = 7 * DAY;
const COLORS = ["#C14C8A", "#448361", "#D9730D", "#2383E2", "#9065B0", "#CB912F", "#D44C47", "#337EA9", "#9F6B53", "#787774"];

export class Fail extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** 處理函式自己寫好回應了（例如下載圖片），不要再回 JSON */
export const RAW = Symbol("raw");

export interface ApiOpts {
  db: DatabaseSync;
  docs: Docs;
  perms: Permissions;
  sync: Sync;
  backups: Backups;
  monitor: Monitor;
  media: MediaFiles;
  oauth: OAuth;
  mcp: Mcp;
  publicUrl: string;
  trustProxy: boolean;
  setupCode: string;
}

export interface Req {
  req: IncomingMessage;
  res: ServerResponse;
  params: string[];
  query: URLSearchParams;
  user: User;
  token: string;
  body: Record<string, unknown>;
  raw: Buffer;
  ip: string;
  desktop: boolean;
}

export function createApi(o: ApiOpts) {
  const { db, docs, perms, sync, backups, monitor, media, oauth, mcp } = o;
  const loginByIp = new RateLimit(30);
  const loginByMail = new RateLimit(10);
  const inviteByIp = new RateLimit(60);
  const pwByUser = new RateLimit(10);
  const setupByIp = new RateLimit(10);
  const unfurlByUser = new RateLimit(120);
  const lookupByUser = new RateLimit(120);
  const limited = (r: RateLimit, key: string) => {
    if (!r.take(key)) throw new Fail(429, "too_many", "試太多次了，請 15 分鐘後再試");
  };

  const one = <T>(sql: string, ...a: (string | number | null)[]) => db.prepare(sql).get(...a) as T | undefined;
  const all = <T>(sql: string, ...a: (string | number | null)[]) => db.prepare(sql).all(...a) as T[];
  const run = (sql: string, ...a: (string | number | null)[]) => db.prepare(sql).run(...a);
  const needsSetup = () => !one("SELECT 1 FROM users LIMIT 1");

  const str = (v: unknown, label: string, max = 100) => {
    const s = typeof v === "string" ? v.trim() : "";
    if (!s || s.length > max) throw new Fail(400, "invalid", `請填${label}`);
    return s;
  };
  const personName = (v: unknown) => str(v, "名字", 50);
  const personEmail = (v: unknown) => {
    const email = str(v, " Email", 200).toLowerCase();
    if (!/^\S+@\S+$/.test(email)) throw new Fail(400, "invalid", "Email 格式不對");
    return email;
  };
  const person = (b: Record<string, unknown>) => {
    return { name: personName(b.name), email: personEmail(b.email) };
  };
  const account = (b: Record<string, unknown>) => ({ ...person(b), password: password(b.password) });
  const password = (v: unknown) => {
    if (typeof v !== "string" || v.length < 8 || v.length > 200) throw new Fail(400, "invalid", "密碼至少 8 個字");
    return v;
  };

  const secure = o.publicUrl.startsWith("https:");
  /** 登入：網頁版設 cookie，桌面版回傳權杖 */
  const signIn = (r: Req, user: User) => {
    const token = createSession(db, user.id, String(r.req.headers["user-agent"] ?? ""));
    if (!r.desktop) setCookie(r.res, token, SESSION_MS / 1000);
    return { user: pub(user), ...(r.desktop ? { token } : {}) };
  };
  const setCookie = (res: ServerResponse, token: string, age: number) =>
    res.setHeader("Set-Cookie", `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`);
  const pub = (u: User) => ({ id: u.id, name: u.name, email: u.email, admin: !!u.admin });

  const addUser = (name: string, email: string, hash: string, admin: boolean, note = `新帳號：${name}`): User => {
    if (one("SELECT 1 FROM users WHERE email = ?", email)) throw new Fail(409, "email_taken", "這個 Email 已經有帳號，請直接登入");
    const id = randomUUID();
    run("INSERT INTO users (id, name, email, password, admin, created_at) VALUES (?, ?, ?, ?, ?, ?)", id, name, email, hash, admin ? 1 : 0, Date.now());
    monitor.log("info", "account", note);
    return { id, name, email, admin: admin ? 1 : 0 };
  };
  const addMember = (ws: string, userId: string, role: Role) => {
    const used = all<{ color: string }>("SELECT color FROM members WHERE workspace_id = ?", ws).map((m) => m.color);
    const count = (c: string) => used.filter((u) => u === c).length;
    const color = [...COLORS].sort((a, b) => count(a) - count(b))[0];
    run("INSERT INTO members VALUES (?, ?, ?, ?, ?)", ws, userId, role, color, Date.now());
  };
  /** 新的工作區一開始就拆開（spec「權限：個人的卡片庫與媒體庫、白板分享」）：內容全部是建立者的，白板沒有分享 */
  const createWorkspace = (name: string, owner: string, state: Uint8Array | null, split: ((id: string) => void) | null = null) => {
    const id = randomUUID();
    tx(db, () => {
      run("INSERT INTO workspaces (id, name, schema, created_at) VALUES (?, ?, ?, ?)", id, name, SPLIT_SCHEMA, Date.now());
      addMember(id, owner, "owner");
    });
    if (split) split(id);
    else {
      const doc = new Y.Doc();
      if (state) Y.applyUpdate(doc, state);
      perms.split(id, owner, doc, "none");
      claimMedia(id, owner, doc);
    }
    return { id, name, role: "owner" as Role, schema: SPLIT_SCHEMA, split: true };
  };
  /** 內容裡的媒體記成這個人的（下載時看） */
  const claimMedia = (ws: string, user: string, doc: Y.Doc) => {
    const ins = db.prepare("INSERT OR IGNORE INTO media_owners (workspace_id, id, user_id) VALUES (?, ?, ?)");
    doc.getMap("media").forEach((_, k) => ins.run(ws, k, user));
  };

  const roleOf = (ws: string, user: string) => one<{ role: Role }>("SELECT role FROM members WHERE workspace_id = ? AND user_id = ?", ws, user)?.role;
  const need = (r: Req, owner: boolean, deleted = false) => {
    const ws = one<{ id: string; name: string; deleted_at: number | null }>("SELECT id, name, deleted_at FROM workspaces WHERE id = ?", r.params[0]);
    const role = roleOf(r.params[0], r.user.id);
    if (!ws || !role || !!ws.deleted_at !== deleted) throw new Fail(404, "not_found", "找不到這個工作區");
    if (owner && role !== "owner") throw new Fail(403, "forbidden", "只有擁有者可以這樣做");
    return ws;
  };
  /** 至少要留一個擁有者；停用的不算 */
  const keepOwner = (ws: string, userId: string) => {
    if (roleOf(ws, userId) !== "owner") return;
    const { n } = one<{ n: number }>("SELECT count(*) n FROM members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND m.role = 'owner' AND m.user_id <> ? AND u.disabled = 0", ws, userId)!;
    if (!n) throw new Fail(409, "last_owner", "至少要有一個擁有者");
  };
  const inviteOf = (code: string) => {
    const inv = one<{ workspace_id: string; role: Role; name: string; inviter: string }>(
      `SELECT i.workspace_id, i.role, w.name, u.name inviter FROM invites i
       JOIN workspaces w ON w.id = i.workspace_id JOIN users u ON u.id = i.invited_by
       WHERE i.hash = ? AND i.expires_at > ? AND w.deleted_at IS NULL`,
      hashToken(code), Date.now(),
    );
    if (!inv) throw new Fail(404, "invite_gone", "這個邀請連結已經失效");
    return inv;
  };

  type Handler = (r: Req) => unknown;
  const routes: { spec: string; method: string; re: RegExp; auth: boolean | "admin"; fn: Handler }[] = [];
  const on = (spec: string, fn: Handler, auth: boolean | "admin" = true) => {
    const [method, path] = spec.split(" ");
    routes.push({ spec, method, re: new RegExp(`^${path.replace(/:\w+/g, "([\\w-]+)")}$`), auth, fn });
  };

  on("GET /api/health", () => ({ ok: !!one("SELECT 1") }), false);
  on("GET /api/status", () => ({ banyan: true, needsSetup: needsSetup(), schema: SPLIT_SCHEMA }), false);

  on("POST /api/setup", async (r) => {
    limited(setupByIp, r.ip);
    if (!needsSetup()) throw new Fail(409, "done", "這個伺服器已經設定過了");
    const code = Buffer.from(String(r.body.code ?? "").trim().toUpperCase());
    const want = Buffer.from(o.setupCode);
    if (code.length !== want.length || !timingSafeEqual(code, want)) throw new Fail(403, "bad_code", "設定碼不對");
    const a = account(r.body);
    const hash = await hashPassword(a.password);
    if (!needsSetup()) throw new Fail(409, "done", "這個伺服器已經設定過了");
    return signIn(r, addUser(a.name, a.email, hash, true));
  }, false);

  on("POST /api/login", async (r) => {
    const email = str(r.body.email, " Email", 200).toLowerCase();
    try {
      limited(loginByIp, r.ip);
      limited(loginByMail, `${r.ip} ${email}`);
    } catch (e) {
      monitor.log("warn", "login", `登入失敗被擋，來自 ${r.ip}`);
      throw e;
    }
    const pw = String(r.body.password ?? "").slice(0, 200);
    const u = one<User & { password: string; disabled: number }>("SELECT * FROM users WHERE email = ?", email);
    // 密碼空白：管理員剛新增，還沒設定密碼
    if (!u?.password) await wasteTime(pw);
    if (!u?.password || !(await checkPassword(pw, u.password))) throw new Fail(401, "bad_login", "Email 或密碼不對");
    if (u.disabled) throw new Fail(403, "disabled", "這個帳號已停用");
    return signIn(r, u);
  }, false);

  on("POST /api/logout", (r) => {
    const h = hashToken(r.token);
    run("DELETE FROM sessions WHERE hash = ?", h);
    sync.closeSessions((s) => s === h);
    if (!r.desktop) setCookie(r.res, "", 0);
    return {};
  });
  on("GET /api/me", (r) => ({ user: pub(r.user) }));

  /** 改 Email、密碼前再確認一次密碼；打錯不是登入過期，所以不用 401 */
  const confirmPassword = async (r: Req) => {
    limited(pwByUser, r.user.id);
    const row = one<{ password: string }>("SELECT password FROM users WHERE id = ?", r.user.id)!;
    const pw = String(r.body.current ?? "").slice(0, 200);
    if (!row.password || !(await checkPassword(pw, row.password))) throw new Fail(403, "bad_password", "目前的密碼不對");
    return row.password;
  };
  /** 等密碼運算的時候，登入可能已經失效，或密碼已經換掉 */
  const still = (r: Req, stored: string) => {
    if (!userOfToken(db, r.token) || one<{ password: string }>("SELECT password FROM users WHERE id = ?", r.user.id)?.password !== stored) throw new Fail(401, "unauthorized", "請先登入");
  };
  // 改名字，或改 Email（要附目前的密碼 current）
  on("PATCH /api/me", async (r) => {
    const { id } = r.user;
    if (r.body.name !== undefined) {
      const name = personName(r.body.name);
      run("UPDATE users SET name = ? WHERE id = ?", name, id);
      sync.renamed(id, name);
    }
    if (r.body.email !== undefined) {
      const email = personEmail(r.body.email);
      still(r, await confirmPassword(r));
      if (one("SELECT 1 FROM users WHERE email = ? AND id <> ?", email, id)) throw new Fail(409, "email_taken", "這個 Email 已經有帳號");
      run("UPDATE users SET email = ? WHERE id = ?", email, id);
      monitor.log("info", "account", `${r.user.name}更改 Email`);
    }
    return { user: pub(one<User>("SELECT * FROM users WHERE id = ?", id)!) };
  });
  // 改密碼：這台維持登入，其他裝置登出，重設連結作廢
  on("POST /api/me/password", async (r) => {
    const next = password(r.body.password);
    const stored = await confirmPassword(r);
    const hash = await hashPassword(next);
    still(r, stored);
    const h = hashToken(r.token);
    tx(db, () => {
      run("UPDATE users SET password = ? WHERE id = ?", hash, r.user.id);
      run("DELETE FROM sessions WHERE user_id = ? AND hash <> ?", r.user.id, h);
      run("DELETE FROM resets WHERE user_id = ?", r.user.id);
    });
    sync.closeSessions((s, u) => u === r.user.id && s !== h);
    monitor.log("info", "account", `${r.user.name}更改密碼`);
    return {};
  });

  on("POST /api/reset", async (r) => {
    limited(inviteByIp, r.ip);
    const h = hashToken(String(r.body.code ?? ""));
    const pw = password(r.body.password);
    const hash = await hashPassword(pw);
    const row = one<{ user_id: string }>("DELETE FROM resets WHERE hash = ? AND expires_at > ? AND user_id IN (SELECT id FROM users WHERE disabled = 0) RETURNING user_id", h, Date.now());
    if (!row) throw new Fail(404, "gone", "這個重設連結已經失效");
    run("UPDATE users SET password = ? WHERE id = ?", hash, row.user_id);
    run("DELETE FROM sessions WHERE user_id = ?", row.user_id);
    sync.closeSessions((_, u) => u === row.user_id);
    return signIn(r, one<User>("SELECT * FROM users WHERE id = ?", row.user_id)!);
  }, false);

  // ---------- 工作區 ----------
  on("GET /api/workspaces", (r) => {
    const rows = all<{ id: string; name: string; schema: number; role: Role; members: number; archived: number | null; deletedAt: number | null; split: number | null }>(
      "SELECT w.id, w.name, w.schema, m.role, w.archived_at archived, w.deleted_at deletedAt, w.split_at split, (SELECT count(*) FROM members x WHERE x.workspace_id = w.id) members FROM workspaces w JOIN members m ON m.workspace_id = w.id WHERE m.user_id = ? ORDER BY m.joined_at", r.user.id);
    const out = rows.map((w) => ({ ...w, split: !!w.split }));
    return { workspaces: out.filter((w) => !w.deletedAt), deleted: out.filter((w) => w.deletedAt && w.role === "owner") };
  });
  // 內容是 JSON {name} 就新增空的；是 octet-stream 就連 Yjs 文件一起上傳（名稱在網址的 name）
  on("POST /api/workspaces", (r) => {
    if (!r.raw.length) return createWorkspace(str(r.body.name, "名稱"), r.user.id, null);
    const name = str(r.query.get("name"), "名稱");
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, r.raw);
    } catch {
      throw new Fail(400, "invalid", "檔案內容不對");
    }
    return createWorkspace(name, r.user.id, Y.encodeStateAsUpdate(doc));
  });
  on("PATCH /api/workspaces/:id", (r) => {
    const ws = need(r, true);
    const { archived, aiOff, aiWriteOff } = r.body;
    if (archived !== undefined && typeof archived !== "boolean") throw new Fail(400, "invalid", "格式不對");
    // 成員可以用 AI（spec「伺服器的 MCP」）：下一次 AI 呼叫就生效
    if (aiOff !== undefined) {
      if (typeof aiOff !== "boolean") throw new Fail(400, "invalid", "格式不對");
      run("UPDATE workspaces SET ai_off = ? WHERE id = ?", aiOff ? 1 : 0, ws.id);
      monitor.log("info", "workspace", `${r.user.name}${aiOff ? "關掉" : "打開"}工作區「${ws.name}」的成員 AI`);
      return {};
    }
    // 成員的 AI 可以修改（第二批）
    if (aiWriteOff !== undefined) {
      if (typeof aiWriteOff !== "boolean") throw new Fail(400, "invalid", "格式不對");
      run("UPDATE workspaces SET ai_write_off = ? WHERE id = ?", aiWriteOff ? 1 : 0, ws.id);
      monitor.log("info", "workspace", `${r.user.name}${aiWriteOff ? "關掉" : "打開"}工作區「${ws.name}」的成員 AI 修改`);
      return {};
    }
    if (r.body.name !== undefined || archived === undefined) run("UPDATE workspaces SET name = ? WHERE id = ?", str(r.body.name, "名稱"), ws.id);
    if (archived !== undefined) {
      run("UPDATE workspaces SET archived_at = ? WHERE id = ?", archived ? Date.now() : null, ws.id);
      sync.archiveChanged(ws.id);
      monitor.log("info", "workspace", `${r.user.name}${archived ? "歸檔" : "取消歸檔"}工作區「${ws.name}」`);
    } else sync.notify(ws.id);
    return {};
  });
  on("DELETE /api/workspaces/:id", (r) => {
    const ws = need(r, true);
    run("UPDATE workspaces SET deleted_at = ? WHERE id = ?", Date.now(), ws.id);
    sync.closeWorkspace(ws.id);
    monitor.log("info", "workspace", `${r.user.name}刪除工作區「${ws.name}」`);
    return {};
  });
  on("POST /api/workspaces/:id/undelete", (r) => {
    run("UPDATE workspaces SET deleted_at = NULL WHERE id = ?", need(r, true, true).id);
    return {};
  });

  // ---------- 權限：白板分享（spec「權限：個人的卡片庫與媒體庫、白板分享」） ----------
  /** 打開工作區時要連哪些文件、每個白板的分享設定 */
  on("GET /api/workspaces/:id/parts", (r) => {
    const ws = need(r, false);
    if (!perms.isSplit(ws.id)) return { split: false, boards: [], shared: [] };
    return { split: true, ...perms.visible(ws.id, r.user.id) };
  });
  on("PUT /api/workspaces/:id/boards/:board/share", (r) => {
    const ws = need(r, false);
    const board = r.params[1];
    if (!perms.isSplit(ws.id)) throw new Fail(409, "not_split", "這個工作區還沒有分開權限");
    const b = r.body;
    const access = (v: unknown): v is Access => v === "editor" || v === "viewer";
    const everyone = b.everyone === undefined ? undefined : b.everyone === "none" || access(b.everyone) ? (b.everyone as Everyone) : null;
    if (everyone === null) throw new Fail(400, "invalid", "格式不對");
    if (b.follow !== undefined && typeof b.follow !== "boolean") throw new Fail(400, "invalid", "格式不對");
    const members: Record<string, Access | null> = {};
    if (b.members !== undefined) {
      if (!b.members || typeof b.members !== "object") throw new Fail(400, "invalid", "格式不對");
      for (const [u, role] of Object.entries(b.members as Record<string, unknown>)) {
        if (role !== null && !access(role)) throw new Fail(400, "invalid", "沒有這個權限");
        if (role && !roleOf(ws.id, u)) throw new Fail(404, "not_found", "找不到這個成員");
        members[u] = role;
      }
    }
    const owner = b.owner === undefined ? undefined : typeof b.owner === "string" ? b.owner : null;
    if (owner === null) throw new Fail(400, "invalid", "格式不對");
    try {
      perms.share(ws.id, board, r.user.id, { everyone, follow: b.follow as boolean | undefined, members, owner });
    } catch (e) {
      const m = (e as Error).message;
      if (m === "not_found") throw new Fail(404, "not_found", "找不到這個白板");
      if (m === "forbidden") throw new Fail(403, "forbidden", "只有建立者可以分享");
      if (m === "not_member") throw new Fail(404, "not_found", "找不到這個成員");
      throw e;
    }
    sync.accessChanged(ws.id);
    return { split: true, ...perms.visible(ws.id, r.user.id) };
  });
  /** 拆開舊的工作區（擁有者按「開始」）：白板、卡片、媒體都給第一位擁有者，白板整個工作區可編輯 */
  on("POST /api/workspaces/:id/split", (r) => {
    const ws = need(r, true);
    if (perms.isSplit(ws.id)) return {};
    const first = one<{ id: string }>("SELECT user_id id FROM members WHERE workspace_id = ? AND role = 'owner' ORDER BY joined_at", ws.id)!.id;
    const full = docs.load(ws.id);
    perms.split(ws.id, first, full, "editor");
    claimMedia(ws.id, first, full);
    // 伺服器上已經有、但內容裡沒有記的檔案（例如版本）也給他
    db.prepare("INSERT OR IGNORE INTO media_owners SELECT workspace_id, id, ? FROM media WHERE workspace_id = ?").run(first, ws.id);
    run("UPDATE workspaces SET schema = ? WHERE id = ?", SPLIT_SCHEMA, ws.id);
    full.destroy();
    monitor.log("info", "workspace", `${r.user.name}分開了工作區「${ws.name}」的權限`);
    sync.accessChanged(ws.id);
    return {};
  });

  // ---------- 成員 ----------
  on("GET /api/workspaces/:id/members", (r) => {
    need(r, false);
    return {
      members: all("SELECT u.id, u.name, u.email, m.role, m.color FROM members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? ORDER BY m.joined_at", r.params[0]),
      ai: (() => {
        const w = one<{ ai_off: number; ai_write_off: number }>("SELECT ai_off, ai_write_off FROM workspaces WHERE id = ?", r.params[0]);
        return { off: !!w?.ai_off, writeOff: !!w?.ai_write_off, connected: oauth.connectedIn(r.params[0]) };
      })(),
    };
  });
  on("PATCH /api/workspaces/:id/members/:user", (r) => {
    const ws = need(r, true);
    const [, userId] = r.params;
    const role = r.body.role as Role;
    if (!ROLES.includes(role)) throw new Fail(400, "invalid", "沒有這個角色");
    if (!roleOf(ws.id, userId)) throw new Fail(404, "not_found", "找不到這個成員");
    if (role !== "owner") keepOwner(ws.id, userId);
    run("UPDATE members SET role = ? WHERE workspace_id = ? AND user_id = ?", role, ws.id, userId);
    sync.memberChanged(ws.id, userId, role);
    return {};
  });
  on("DELETE /api/workspaces/:id/members/:user", (r) => {
    const userId = r.params[1];
    // 自己離開不用是擁有者
    const ws = need(r, userId !== r.user.id);
    if (!roleOf(ws.id, userId)) throw new Fail(404, "not_found", "找不到這個成員");
    keepOwner(ws.id, userId);
    // 他建立、有分享出去的白板轉給一位擁有者（spec「成員離開或被移除」）
    perms.memberLeft(ws.id, userId);
    run("DELETE FROM members WHERE workspace_id = ? AND user_id = ?", ws.id, userId);
    sync.memberChanged(ws.id, userId, null);
    sync.accessChanged(ws.id);
    return {};
  });

  // ---------- 邀請 ----------
  on("GET /api/workspaces/:id/invites", (r) => ({
    invites: all("SELECT id, role, expires_at expiresAt FROM invites WHERE workspace_id = ? AND expires_at > ? ORDER BY expires_at DESC", need(r, true).id, Date.now()),
  }));
  on("POST /api/workspaces/:id/invites", (r) => {
    const ws = need(r, true);
    const role = r.body.role as Role;
    if (role !== "editor" && role !== "viewer") throw new Fail(400, "invalid", "沒有這個角色");
    const code = newToken();
    const id = randomUUID();
    run("INSERT INTO invites VALUES (?, ?, ?, ?, ?, ?)", id, hashToken(code), ws.id, role, Date.now() + INVITE_MS, r.user.id);
    return { id, url: `${o.publicUrl}/i/${code}` };
  });
  on("DELETE /api/workspaces/:id/invites/:invite", (r) => {
    run("DELETE FROM invites WHERE id = ? AND workspace_id = ?", r.params[1], need(r, true).id);
    return {};
  });
  on("GET /api/invites/:code", (r) => {
    limited(inviteByIp, r.ip);
    const i = inviteOf(r.params[0]);
    return { workspace: i.name, inviter: i.inviter, role: i.role };
  }, false);
  // 已經登入就直接加入；body 有名字、Email、密碼就先建立帳號
  on("POST /api/invites/:code/accept", async (r) => {
    limited(inviteByIp, r.ip);
    inviteOf(r.params[0]);
    let out: object = {};
    let user = r.user;
    if (r.body.email !== undefined) {
      const a = account(r.body);
      const hash = await hashPassword(a.password);
      inviteOf(r.params[0]);
      user = addUser(a.name, a.email, hash, false);
      out = signIn(r, user);
    }
    if (!user) throw new Fail(401, "unauthorized", "請先登入");
    const i = inviteOf(r.params[0]);
    if (!roleOf(i.workspace_id, user.id)) {
      addMember(i.workspace_id, user.id, i.role);
      sync.accessChanged(i.workspace_id);
    }
    const w = one<{ a: number | null; schema: number; split: number | null }>("SELECT archived_at a, schema, split_at split FROM workspaces WHERE id = ?", i.workspace_id)!;
    return { ...out, workspace: { id: i.workspace_id, name: i.name, role: roleOf(i.workspace_id, user.id), schema: w.schema, archived: w.a, split: !!w.split } };
  }, false);

  // ---------- 備份 ----------
  on("GET /api/workspaces/:id/backups", (r) => ({ backups: backups.list(need(r, true).id) }));
  on("POST /api/workspaces/:id/backups/:date/restore", (r) => {
    const ws = need(r, true);
    const date = r.params[1];
    const state = backups.read(ws.id, date);
    if (!state) throw new Fail(404, "not_found", "找不到這份備份");
    const [, m, d] = date.split("-").map(Number);
    const manifest = backups.manifest(ws.id, date);
    const made = createWorkspace(`${ws.name}（${m}月${d}日）`, r.user.id, null, (id) => {
      const full = new Y.Doc();
      Y.applyUpdate(full, state);
      if (manifest) {
        // 拆開後的備份：成員一起帶過去，每個人的個人空間和白板權限照那一天
        for (const x of all<{ user_id: string; role: Role }>("SELECT user_id, role FROM members WHERE workspace_id = ? AND user_id <> ?", ws.id, r.user.id)) addMember(id, x.user_id, x.role);
        perms.restore(id, full, manifest, r.user.id);
        db.prepare("INSERT OR IGNORE INTO media_owners SELECT ?, id, user_id FROM media_owners WHERE workspace_id = ?").run(id, ws.id);
      } else {
        // 拆開前的備份：和搬移一樣，全部給還原的人，白板整個工作區可編輯
        perms.split(id, r.user.id, full, "editor");
        claimMedia(id, r.user.id, full);
      }
    });
    media.copyWorkspace(ws.id, made.id);
    return made;
  });

  // ---------- 媒體庫的圖片檔（spec「媒體庫（Drawer）與貼上圖片」） ----------
  /** 能加圖片的：編輯者以上，工作區沒有歸檔 */
  const editable = (r: Req) => {
    need(r, false);
    const ws = one<{ archived_at: number | null; split_at: number | null }>("SELECT archived_at, split_at FROM workspaces WHERE id = ?", r.params[0])!;
    // 拆開的工作區：檢視者也可以加到自己的媒體庫
    if ((roleOf(r.params[0], r.user.id) === "viewer" && !ws.split_at) || ws.archived_at) throw new Fail(403, "forbidden", "檢視者不能加圖片");
    if (ws.split_at) run("INSERT OR IGNORE INTO media_owners (workspace_id, id, user_id) VALUES (?, ?, ?)", r.params[0], r.params[1], r.user.id);
  };
  /** 拆開的工作區：自己傳過的，或放在看得到的白板上（分享出去的）才能下載 */
  const canSeeMedia = (ws: string, id: string, user: string) => {
    if (!perms.isSplit(ws)) return true;
    if (one("SELECT 1 FROM media_owners WHERE workspace_id = ? AND id = ? AND user_id = ?", ws, id, user)) return true;
    return !!perms.unit(unitName(ws, "s", id)) && !!perms.roleOf(unitName(ws, "s", id), user);
  };
  on("POST /api/media/:ws/missing", (r) => {
    need(r, false);
    const ws = r.params[0];
    const ids = Array.isArray(r.body.ids) ? r.body.ids.filter((x): x is string => typeof x === "string").slice(0, 1000) : [];
    const missing = media.missing(ws, ids);
    // 伺服器已經有的檔案（別人傳過一樣的內容）：拿得出 id 的人本來就有這個檔案，記成也是他的
    if (perms.isSplit(ws)) {
      const ins = db.prepare("INSERT OR IGNORE INTO media_owners (workspace_id, id, user_id) VALUES (?, ?, ?)");
      for (const id of ids) if (!missing.includes(id)) ins.run(ws, id, r.user.id);
    }
    return { missing };
  });
  const mediaFail = (err: string) => new Fail(err === "伺服器空間不夠" ? 507 : 400, "media", err);
  on("PUT /api/media/:ws/:id", (r) => {
    editable(r);
    const [ws, id] = r.params;
    if (r.query.get("thumb")) {
      const err = media.putThumb(ws, id, r.raw, r.query.has("link"));
      if (err) throw mediaFail(err);
      return {};
    }
    const type = r.query.get("type") ?? "";
    // 大檔案分段送：Content-Range: bytes 開始-結束/總長
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(r.req.headers["content-range"] ?? ""));
    if (range) {
      const out = media.putPart(ws, id, type, r.raw, Number(range[1]), Number(range[3]));
      if (out.err === "offset") throw new Fail(409, "offset", String(out.received));
      if (out.err) throw mediaFail(out.err);
      return { received: out.received };
    }
    const err = media.put(ws, id, type, r.raw);
    if (err) throw mediaFail(err);
    return {};
  });
  on("GET /api/media/:ws/:id", (r) => {
    need(r, false);
    if (!canSeeMedia(r.params[0], r.params[1], r.user.id)) throw new Fail(404, "not_found", "伺服器上沒有這個檔案");
    if (!media.send(r.res, r.params[0], r.params[1], r.query.has("thumb"), r.req.headers.range)) throw new Fail(404, "not_found", "伺服器上沒有這個檔案");
    return RAW;
  });
  // 抓網址的標題、封面（網頁版的瀏覽器不能跨網站讀）
  on("POST /api/unfurl", async (r) => {
    if (!unfurlByUser.take(r.user.id)) throw new Fail(429, "too_many", "抓太多次了，請等一下再試");
    const url = typeof r.body.url === "string" ? r.body.url.trim() : "";
    if (!url || url.length > 2000) throw new Fail(400, "invalid", "網址不對");
    try {
      return await unfurl(url);
    } catch (e) {
      throw new Fail(422, "unfurl", e instanceof UnfurlError ? e.message : "抓不到這個網址");
    }
  });
  // 查書目資料（Crossref、Open Library、arXiv、網頁上的書目標記）：網頁版的瀏覽器不能直接連，伺服器代抓原始回應
  on("POST /api/lookup", async (r) => {
    if (!lookupByUser.take(r.user.id)) throw new Fail(429, "too_many", "查太多次了，請等一下再試");
    const url = typeof r.body.url === "string" ? r.body.url.trim() : "";
    const accept = typeof r.body.accept === "string" ? r.body.accept.slice(0, 200) : "";
    if (!url || url.length > 2000) throw new Fail(400, "invalid", "網址不對");
    try {
      return await fetchForLookup(url, accept);
    } catch (e) {
      throw new Fail(422, "lookup", e instanceof UnfurlError ? e.message : "連不上查詢服務");
    }
  });

  // ---------- AI（spec「伺服器的 MCP」） ----------
  const oauthFail = (e: unknown) => (e instanceof OAuthError ? new Fail(400, e.code, e.message) : e);
  /** 同意畫面的參數原樣從網址帶過來 */
  const authQuery = (q: unknown) => Object.fromEntries(new URLSearchParams(typeof q === "string" ? q : ""));
  on("GET /api/oauth/client", (r) => {
    try {
      return { client: oauth.clientName(Object.fromEntries(r.query)) };
    } catch (e) {
      throw oauthFail(e);
    }
  }, false);
  on("GET /api/oauth/authorize", async (r) => {
    try {
      const out = oauth.request(Object.fromEntries(r.query), r.user.id);
      const hidden = await mcp.hiddenBoards(out.workspaces.map((w) => w.id), r.user.id).catch(() => ({}) as Record<string, number>);
      return { ...out, user: pub(r.user), workspaces: out.workspaces.map((w) => ({ ...w, hiddenBoards: hidden[w.id] ?? 0 })) };
    } catch (e) {
      throw oauthFail(e);
    }
  });
  on("POST /api/oauth/authorize", (r) => {
    try {
      const redirect = oauth.decide(authQuery(r.body.query), r.user.id, r.body.allow === true, r.body.workspaces, r.body.writable, r.body.deletable);
      if (r.body.allow === true) monitor.log("info", "account", `${r.user.name}讓 AI 連線`);
      return { redirect };
    } catch (e) {
      throw oauthFail(e);
    }
  });
  on("GET /api/ai", async (r) => {
    const list = oauth.workspacesOf(r.user.id);
    const hidden = await mcp.hiddenBoards(list.map((w) => w.id), r.user.id).catch(() => ({}) as Record<string, number>);
    // 「AI 的修改」那一列：今天幾批、最近一批（所有工作區）
    const start = new Date().setHours(0, 0, 0, 0);
    const today = await mcp.today(list.map((w) => w.id), start, r.user.id);
    const names = new Map(list.map((w) => [w.id, w.name]));
    return {
      url: oauth.resource,
      grants: oauth.grantsOf(r.user.id),
      workspaces: list.map((w) => ({ ...w, hiddenBoards: hidden[w.id] ?? 0 })),
      changes: { today: today.count, latest: today.latest && { ...today.latest, wsName: names.get(today.latest.ws) ?? "" } },
    };
  });
  on("PATCH /api/ai/grants/:id", (r) => {
    try {
      if (!oauth.setGrantWorkspaces(r.user.id, r.params[0], r.body.workspaces, r.body.writable, r.body.deletable)) throw new Fail(404, "not_found", "找不到這個連線");
    } catch (e) {
      throw oauthFail(e);
    }
    return {};
  });
  on("DELETE /api/ai/grants/:id", (r) => {
    if (!oauth.revokeGrant(r.user.id, r.params[0])) throw new Fail(404, "not_found", "找不到這個連線");
    return {};
  });

  // ---------- AI 的修改（spec「伺服器的 MCP 第二批」設計圖 98d、98f） ----------
  /** 能不能還原這一批：連線的本人，或工作區的擁有者；檢視者、歸檔的工作區都不行 */
  const canUndo = (r: Req, batchUser: string) => {
    const role = roleOf(r.params[0], r.user.id);
    const archived = one<{ a: number | null }>("SELECT archived_at a FROM workspaces WHERE id = ?", r.params[0])?.a;
    return !archived && role !== "viewer" && (role === "owner" || batchUser === r.user.id);
  };
  const userNames = (ids: string[]) => {
    const out = new Map<string, string>();
    for (const id of new Set(ids)) out.set(id, one<{ name: string }>("SELECT name FROM users WHERE id = ?", id)?.name ?? "");
    return out;
  };
  on("GET /api/workspaces/:id/ai/batches", async (r) => {
    need(r, false);
    const list = await mcp.batches(r.params[0], r.user.id);
    const names = userNames(list.map((b) => b.user));
    return { batches: list.map((b) => ({ ...b, userName: names.get(b.user) ?? "", mine: b.user === r.user.id, canUndo: canUndo(r, b.user) })) };
  });
  on("GET /api/workspaces/:id/ai/batches/:batch", (r) => {
    need(r, false);
    const b = mcp.batch(r.params[0], r.params[1]);
    // 拆開的工作區：別人的批次是私人的
    if (!b || (perms.isSplit(r.params[0]) && b.user !== r.user.id)) throw new Fail(404, "not_found", "找不到這一批");
    return { batch: b, userName: userNames([b.user]).get(b.user) ?? "", mine: b.user === r.user.id, canUndo: canUndo(r, b.user) };
  });
  on("PATCH /api/workspaces/:id/ai/batches/:batch", async (r) => {
    const ws = need(r, false);
    const b = mcp.batch(ws.id, r.params[1]);
    if (!b || (perms.isSplit(ws.id) && b.user !== r.user.id)) throw new Fail(404, "not_found", "找不到這一批");
    if (!canUndo(r, b.user)) throw new Fail(403, "forbidden", "只有連線的本人和工作區的擁有者可以還原");
    const at = Number(r.body.at);
    if (typeof r.body.undone !== "boolean" || !Number.isFinite(at)) throw new Fail(400, "invalid", "格式不對");
    const only = typeof r.body.only === "string" ? r.body.only : undefined;
    return { batch: await mcp.mark(ws.id, b.id, only, r.body.undone, at) };
  });
  on("POST /api/workspaces/:id/ai/batches/:batch/undo", async (r) => {
    const ws = need(r, false);
    const b = mcp.batch(ws.id, r.params[1]);
    if (!b || (perms.isSplit(ws.id) && b.user !== r.user.id)) throw new Fail(404, "not_found", "找不到這一批");
    if (!canUndo(r, b.user)) throw new Fail(403, "forbidden", "只有連線的本人和工作區的擁有者可以還原");
    const only = typeof r.body.only === "string" ? r.body.only : undefined;
    const out = await mcp.undo(ws.id, r.user.id, b.id, only, r.body.force === true);
    if ("missing" in out) throw new Fail(404, "not_found", "找不到這一批");
    if ("later" in out) return { later: out.later };
    monitor.log("info", "workspace", `${r.user.name}還原了「${ws.name}」的一批 AI 修改`);
    return { batch: out.batch, skipped: out.skipped };
  });

  adminRoutes({ on: (spec, fn) => on(spec, fn, "admin"), Fail, db, docs, sync, backups, monitor, media, roleOf, keepOwner, addMember, addUser, person, publicUrl: o.publicUrl });

  const ipOf = (req: IncomingMessage) => {
    const fwd = o.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim() : "";
    return fwd || req.socket.remoteAddress || "";
  };

  /** 處理 /api 底下的請求 */
  return async function handle(req: IncomingMessage, res: ServerResponse, url: URL) {
    const origin = req.headers.origin;
    const cross = desktopOrigin(origin, req.headers.host, o.publicUrl);
    // 桌面版開發時（tauri dev）經過 vite 轉送的話是同一個來源，用標頭表明身分
    const desktop = cross || req.headers["x-banyan-client"] === "desktop";
    if (cross && origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    let route: (typeof routes)[number] | undefined;
    try {
      if (req.method === "OPTIONS") {
        if (cross) {
          res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE");
          res.setHeader("Access-Control-Allow-Headers", "Content-Type, Content-Range, Authorization, X-Banyan-Client");
          res.setHeader("Access-Control-Max-Age", "600");
        }
        return void res.writeHead(204).end();
      }
      // 別的網站不能借用登入狀態
      if (origin && !cross && !sameOrigin(origin, req.headers.host)) throw new Fail(403, "bad_origin", "來源不對");
      let params: string[] = [];
      route = routes.find((x) => {
        const m = x.method === req.method ? x.re.exec(url.pathname) : null;
        if (m) params = m.slice(1);
        return !!m;
      });
      if (!route) throw new Fail(404, "not_found", "沒有這個功能");
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
      const token = bearer ?? (cross ? undefined : cookieToken(req.headers.cookie));
      const user = userOfToken(db, token);
      if (route.auth && !user) throw new Fail(401, "unauthorized", "請先登入");

      if (route.auth === "admin" && !user?.admin) throw new Fail(403, "forbidden", "只有管理員可以看");

      const binary = req.headers["content-type"] === "application/octet-stream";
      if (binary && !user) throw new Fail(401, "unauthorized", "請先登入");
      const data = await read(req, binary ? (url.pathname.startsWith("/api/media/") ? MAX_MEDIA + 1024 : MAX_WORKSPACE) : 64 * 1024);
      let body: Record<string, unknown> = {};
      if (data.length && !binary) {
        if (!req.headers["content-type"]?.startsWith("application/json")) throw new Fail(415, "invalid", "格式不對");
        try {
          body = JSON.parse(data.toString());
        } catch {
          throw new Fail(400, "invalid", "格式不對");
        }
        if (!body || typeof body !== "object") throw new Fail(400, "invalid", "格式不對");
      }
      const out = await route.fn({
        req, res, params, query: url.searchParams, user: user as User, token: token ?? "", body, raw: binary ? data : Buffer.alloc(0), ip: ipOf(req), desktop,
      });
      if (out !== RAW) json(200, out);
    } catch (e) {
      if (e instanceof Fail) return json(e.status, { error: e.code, message: e.message });
      console.error(req.method, url.pathname, e);
      // 網址裡可能有邀請代碼，只記是哪個功能
      monitor.log("warn", "error", `伺服器錯誤：${route?.spec ?? req.method}`);
      json(500, { error: "server", message: "伺服器發生錯誤" });
    }
  };
}

async function read(req: IncomingMessage, max: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const p of req) {
    n += p.length;
    if (n > max) throw new Fail(413, "too_big", "內容太大");
    parts.push(p);
  }
  return Buffer.concat(parts);
}
