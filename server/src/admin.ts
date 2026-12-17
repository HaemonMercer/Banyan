// 控制臺的 API：監控、備份、用戶的權限（spec「伺服器控制臺」）。只有管理員可以用。
import type { DatabaseSync } from "node:sqlite";
import type { Fail as FailClass, Req } from "./api.ts";
import { hashToken, newToken } from "./auth.ts";
import type { Backups } from "./backup.ts";
import { ROLES, tx, type Role, type User } from "./db.ts";
import type { Docs } from "./docs.ts";
import type { MediaFiles } from "./media.ts";
import { memoryLimit, type Monitor } from "./monitor.ts";
import type { Sync } from "./sync.ts";

const NAMES: Record<Role, string> = { owner: "擁有者", editor: "編輯者", viewer: "檢視者" };

export interface AdminOpts {
  on(spec: string, fn: (r: Req) => unknown): void;
  Fail: typeof FailClass;
  db: DatabaseSync;
  docs: Docs;
  sync: Sync;
  backups: Backups;
  monitor: Monitor;
  media: MediaFiles;
  roleOf(ws: string, user: string): Role | undefined;
  keepOwner(ws: string, user: string): void;
  addMember(ws: string, user: string, role: Role): void;
  addUser(name: string, email: string, hash: string, admin: boolean, note?: string): User;
  /** 檢查名字和 Email */
  person(b: Record<string, unknown>): { name: string; email: string };
  publicUrl: string;
}

/** 新用戶設定密碼的連結多久有效 */
const LINK_MS = 7 * 86400_000;

export function adminRoutes({ on, Fail, db, docs, sync, backups, monitor, media, roleOf, keepOwner, addMember, addUser, person, publicUrl }: AdminOpts) {
  on("GET /api/admin/overview", () => {
    const online = sync.online();
    const rows = db
      .prepare(
        `SELECT w.id, w.name, w.created_at created, (SELECT count(*) FROM members m WHERE m.workspace_id = w.id) members,
         (SELECT updated_at FROM doc_snapshots s WHERE s.workspace_id = w.id) saved FROM workspaces w WHERE w.deleted_at IS NULL`,
      )
      .all() as { id: string; name: string; created: number; members: number; saved: number | null }[];
    const workspaces = rows
      .map((w) => ({
        id: w.id,
        name: w.name,
        members: w.members,
        online: new Set(online.filter((c) => c.ws === w.id).map((c) => c.user)).size,
        size: docs.size(w.id),
        edited: monitor.editedAt(w.id) || Math.max(w.saved ?? 0, w.created),
        mediaUsed: media.used(w.id),
        mediaQuota: media.quotaOf(w.id),
        /** 用的是伺服器的預設上限 */
        mediaDefault: !hasOwnQuota(w.id),
      }))
      .sort((a, b) => b.size - a.size);
    const last = monitor.latest();
    const lastBackup = backups.last();
    const disk = monitor.disk();
    return {
      now: Date.now(),
      started: monitor.started,
      online: new Set(online.map((c) => c.user)).size,
      // 一個視窗會連好幾份文件（個人空間、白板…），用連線算
      windows: new Set(online.map((c) => c.socket)).size,
      dataSize: monitor.dataSize(),
      disk,
      backup: { last: lastBackup, failed: backups.failed },
      cpu: last?.cpu ?? null,
      edits: last?.edits ?? null,
      memory: process.memoryUsage.rss(),
      memoryLimit: memoryLimit(),
      workspaces,
      mediaQuota: media.quota,
      problems: monitor.problems({ lastBackup, since: rows.length ? Math.min(...rows.map((w) => w.created)) : 0, workspaces, disk }),
    };
  });
  on("GET /api/admin/history", (r) => monitor.history(r.query.get("range") ?? ""));
  on("GET /api/admin/events", (r) => monitor.events(r.query.get("problems") === "1", Math.min(1000, Math.max(1, Number(r.query.get("limit")) || 20))));
  on("POST /api/admin/backup", () => {
    if (!backups.tryRun(true)) throw new Fail(500, "backup", "備份失敗");
    return { last: backups.last() };
  });

  // ---------- 工作區的媒體空間（spec「控制臺：工作區的媒體空間」） ----------
  const hasOwnQuota = (ws: string) => (db.prepare("SELECT media_quota q FROM workspaces WHERE id = ?").get(ws) as { q: number | null } | undefined)?.q != null;
  on("PUT /api/admin/workspaces/:id/media-quota", (r) => {
    const ws = db.prepare("SELECT id, name FROM workspaces WHERE id = ? AND deleted_at IS NULL").get(r.params[0]) as { id: string; name: string } | undefined;
    if (!ws) throw new Fail(404, "not_found", "找不到這個工作區");
    const gb = r.body.gb;
    if (gb !== null && (typeof gb !== "number" || !Number.isFinite(gb) || gb < 0.1 || gb > 10000)) throw new Fail(400, "invalid", "上限要在 0.1 到 10000 GB 之間");
    const bytes = gb === null ? null : Math.round(gb * 1024 ** 3);
    media.setQuota(ws.id, bytes);
    note(gb === null ? `${ws.name}的媒體空間改回預設（${gbText(media.quota)}）` : `${ws.name}的媒體空間改成 ${gbText(bytes!)}`);
    return { mediaQuota: media.quotaOf(ws.id), mediaDefault: gb === null };
  });

  // ---------- 用戶 ----------
  on("GET /api/admin/users", () => {
    const users = db.prepare("SELECT id, name, email, admin, disabled, password = '' pending FROM users ORDER BY disabled, created_at").all() as unknown as (User & { disabled: number; pending: number })[];
    const workspaces = db.prepare("SELECT id, name FROM workspaces WHERE deleted_at IS NULL ORDER BY created_at").all() as { id: string; name: string }[];
    const members = db
      .prepare(
        `SELECT m.user_id user, m.workspace_id id, w.name, m.role, m.color,
         m.role = 'owner' AND NOT EXISTS (SELECT 1 FROM members o JOIN users u ON u.id = o.user_id
           WHERE o.workspace_id = m.workspace_id AND o.role = 'owner' AND o.user_id <> m.user_id AND u.disabled = 0) sole
         FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE w.deleted_at IS NULL ORDER BY m.joined_at`,
      )
      .all() as { user: string; id: string; name: string; role: Role; color: string; sole: number }[];
    const online = new Set(sync.online().map((c) => c.user));
    return {
      workspaces,
      users: users.map((u) => {
        const mine = members.filter((m) => m.user === u.id);
        return {
          id: u.id, name: u.name, email: u.email, admin: !!u.admin, disabled: !!u.disabled, pending: !!u.pending, online: online.has(u.id), color: mine[0]?.color ?? "#787774",
          workspaces: mine.map((m) => ({ id: m.id, name: m.name, role: m.role, sole: !!m.sole })),
        };
      }),
    };
  });

  const other = (r: Req) => {
    if (r.params[0] === r.user.id) throw new Fail(409, "self", "不能改自己的權限");
    const u = db.prepare("SELECT id, name, email, admin, disabled FROM users WHERE id = ?").get(r.params[0]) as (User & { disabled: number }) | undefined;
    if (!u) throw new Fail(404, "not_found", "找不到這個用戶");
    return u;
  };
  const workspace = (r: Req) => findWorkspace(r.params[1]);
  const findWorkspace = (id: string) => {
    const w = db.prepare("SELECT id, name FROM workspaces WHERE id = ? AND deleted_at IS NULL").get(id) as { id: string; name: string } | undefined;
    if (!w) throw new Fail(404, "not_found", "找不到這個工作區");
    return w;
  };
  const note = (text: string) => monitor.log("info", "access", text);

  /** 設定密碼的連結；舊的失效 */
  const passwordLink = (userId: string) => {
    const token = newToken();
    db.prepare("DELETE FROM resets WHERE user_id = ?").run(userId);
    db.prepare("INSERT INTO resets VALUES (?, ?, ?)").run(hashToken(token), userId, Date.now() + LINK_MS);
    return `${publicUrl}/reset/${token}`;
  };
  on("POST /api/admin/users", (r) => {
    const { name, email } = person(r.body);
    const { admin, workspace: ws } = r.body;
    const role = r.body.role as Role;
    if (admin !== undefined && typeof admin !== "boolean") throw new Fail(400, "invalid", "格式不對");
    const w = ws ? findWorkspace(String(ws)) : null;
    if (w && !ROLES.includes(role)) throw new Fail(400, "invalid", "沒有這個角色");
    const out = tx(db, () => {
      // 密碼先空白：在對方用連結設定之前，誰都登入不了
      const u = addUser(name, email, "", !!admin, `${r.user.name}新增${admin ? "管理員" : "用戶"}${name}${w ? `，加進「${w.name}」，角色是${NAMES[role]}` : ""}`);
      if (w) addMember(w.id, u.id, role);
      return { id: u.id, url: passwordLink(u.id) };
    });
    if (w) sync.notify(w.id);
    return out;
  });
  on("POST /api/admin/users/:id/link", (r) => {
    const u = other(r);
    if (u.disabled) throw new Fail(409, "disabled", "這個帳號已停用");
    // 已經有密碼的不給，不然管理員可以用來登入別人的帳號
    if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND password = ''").get(u.id)) throw new Fail(409, "has_password", "已經設定好密碼了");
    return { url: tx(db, () => passwordLink(u.id)) };
  });
  on("PATCH /api/admin/users/:id", (r) => {
    const u = other(r);
    const { admin, disabled } = r.body;
    for (const v of [admin, disabled]) if (v !== undefined && typeof v !== "boolean") throw new Fail(400, "invalid", "格式不對");
    tx(db, () => {
      if (admin !== undefined) db.prepare("UPDATE users SET admin = ? WHERE id = ?").run(admin ? 1 : 0, u.id);
      if (disabled !== undefined) db.prepare("UPDATE users SET disabled = ? WHERE id = ?").run(disabled ? 1 : 0, u.id);
      if (disabled) {
        db.prepare("DELETE FROM sessions WHERE user_id = ?").run(u.id);
        db.prepare("DELETE FROM resets WHERE user_id = ?").run(u.id);
      }
    });
    if (disabled) sync.closeSessions((_, id) => id === u.id);
    if (admin !== undefined && admin !== !!u.admin) note(`${r.user.name}把${u.name}改成${admin ? "管理員" : "一般用戶"}`);
    if (disabled !== undefined && disabled !== !!u.disabled) note(`${r.user.name}${disabled ? "停用" : "恢復"}${u.name}的帳號`);
    return {};
  });
  on("PUT /api/admin/users/:id/workspaces/:ws", (r) => {
    const u = other(r);
    const w = workspace(r);
    const role = r.body.role as Role;
    if (!ROLES.includes(role)) throw new Fail(400, "invalid", "沒有這個角色");
    const was = roleOf(w.id, u.id);
    if (was === role) return {};
    if (was) {
      if (role !== "owner") keepOwner(w.id, u.id);
      db.prepare("UPDATE members SET role = ? WHERE workspace_id = ? AND user_id = ?").run(role, w.id, u.id);
      sync.memberChanged(w.id, u.id, role);
      note(`${r.user.name}把${u.name}在「${w.name}」改成${NAMES[role]}`);
    } else {
      addMember(w.id, u.id, role);
      sync.notify(w.id);
      note(`${r.user.name}把${u.name}加進「${w.name}」，角色是${NAMES[role]}`);
    }
    return {};
  });
  on("DELETE /api/admin/users/:id/workspaces/:ws", (r) => {
    const u = other(r);
    const w = workspace(r);
    if (!roleOf(w.id, u.id)) throw new Fail(404, "not_found", "找不到這個成員");
    keepOwner(w.id, u.id);
    db.prepare("DELETE FROM members WHERE workspace_id = ? AND user_id = ?").run(w.id, u.id);
    sync.memberChanged(w.id, u.id, null);
    note(`${r.user.name}把${u.name}移出「${w.name}」`);
    return {};
  });
}

/** 給紀錄看的 GB 數字：最多兩位小數 */
const gbText = (bytes: number) => `${+(bytes / 1024 ** 3).toFixed(2)} GB`;
