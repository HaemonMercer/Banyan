import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { createBanyan } from "../src/app.ts";
import { desktopOrigin } from "../src/sync.ts";

let dir: string;
let app: ReturnType<typeof createBanyan>;
let base: string;
const open: (() => void)[] = [];

const start = async () => {
  app = createBanyan({ dataDir: dir, publicUrl: "http://localhost" });
  // 測試用隨機的 port
  await new Promise<void>((r) => app.sync.server.httpServer.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.sync.server.httpServer.address() as { port: number }).port}`;
};
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "banyan-"));
  await start();
});
afterEach(async () => {
  open.splice(0).forEach((f) => f());
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

/** 桌面版的登入方式（權杖），比較好測 */
async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(base + path, {
    method,
    headers: { Origin: "tauri://localhost", ...(body ? { "Content-Type": body instanceof Uint8Array ? "application/octet-stream" : "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body instanceof Uint8Array ? Buffer.from(body) : body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, headers: res.headers, ...((await res.json()) as any) };
}
const PW = "test-password";
const setup = async () => (await call("POST", "/api/setup", { code: app.setupCode, name: "林", email: "A@x.tw", password: PW })).token as string;
const join2 = async (owner: string, ws: string, role: string, email: string) => {
  const { url } = await call("POST", `/api/workspaces/${ws}/invites`, { role }, owner);
  return call("POST", `/api/invites/${url.split("/i/")[1]}/accept`, { name: "陳", email, password: PW });
};
/** 拆開的工作區裡一個分享給整個工作區（可編輯）的白板；同步的測試都連它 */
const B = (ws: string) => `${ws}/b/main`;
function sharedBoard(ws: string) {
  const owner = app.db.prepare("SELECT user_id id FROM members WHERE workspace_id = ? AND role = 'owner' ORDER BY joined_at").get(ws) as { id: string } | undefined;
  if (!owner) return;
  app.db.prepare("INSERT OR IGNORE INTO units (name, workspace_id, kind, key, owner_id, everyone, created_at) VALUES (?, ?, 'b', 'main', ?, 'editor', ?)").run(B(ws), ws, owner.id, Date.now());
}
function connect(ws: string, token: string, doc = new Y.Doc(), v = 2) {
  if (!ws.includes("/")) {
    sharedBoard(ws);
    ws = B(ws);
  }
  const failed = vi.fn();
  const stateless = vi.fn();
  const socket = new HocuspocusProviderWebsocket({ url: `${base.replace("http", "ws")}/sync`, delay: 50, minDelay: 50, maxDelay: 100 });
  const p = new HocuspocusProvider({ websocketProvider: socket, name: ws, document: doc, token: JSON.stringify({ t: token, v }), onAuthenticationFailed: failed, onStateless: stateless });
  p.attach();
  const close = () => (p.destroy(), socket.destroy());
  open.push(close);
  return { p, doc, failed, stateless, socket, close, map: doc.getMap("cards") };
}
const offline = async (...cs: ReturnType<typeof connect>[]) => {
  cs.forEach((c) => c.socket.disconnect());
  await until(() => cs.every((c) => !c.p.isSynced && !c.socket.webSocket));
};
const until = (fn: () => unknown) => vi.waitFor(() => { if (!fn()) throw new Error("還沒"); }, { timeout: 5000, interval: 20 });

it("設定碼：錯的不行，用過就關閉", async () => {
  expect((await call("POST", "/api/setup", { code: "XXXX", name: "a", email: "a@a", password: PW })).status).toBe(403);
  await setup();
  expect((await call("GET", "/api/status")).needsSetup).toBe(false);
  expect((await call("POST", "/api/setup", { code: app.setupCode, name: "a", email: "b@a", password: PW })).status).toBe(409);
});

it("登入、登出、猜密碼的次數限制", async () => {
  const t = await setup();
  expect((await call("POST", "/api/login", { email: "a@x.tw", password: PW })).token).toBeTruthy();
  for (let i = 0; i < 9; i++) expect((await call("POST", "/api/login", { email: "a@x.tw", password: "no" })).status).toBe(401);
  expect((await call("POST", "/api/login", { email: "a@x.tw", password: PW })).status).toBe(429);
  await call("POST", "/api/logout", {}, t);
  expect((await call("GET", "/api/me", undefined, t)).status).toBe(401);
});

it("網頁版用 HttpOnly cookie，拿不到權杖；別的網站不能借用", async () => {
  await setup();
  const res = await fetch(`${base}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "a@x.tw", password: PW }) });
  const cookie = res.headers.get("set-cookie")!;
  expect(cookie).toMatch(/HttpOnly; SameSite=Lax/);
  expect(await res.json()).not.toHaveProperty("token");
  const c = cookie.split(";")[0];
  expect((await fetch(`${base}/api/me`, { headers: { cookie: c } })).status).toBe(200);
  expect((await fetch(`${base}/api/me`, { headers: { cookie: c, Origin: "https://evil.example" } })).status).toBe(403);
  expect((await fetch(`${base}/api/me`, { headers: { cookie: c, Origin: "tauri://localhost" } })).status).toBe(401);
  const ws = new WebSocket(`${base.replace("http", "ws")}/sync`, { headers: { Origin: "https://evil.example" } } as never);
  await new Promise((r) => (ws.onerror = r));
});

it("兩台裝置同步；各自離線修改後合併；伺服器重開資料還在", async () => {
  const t = await setup();
  const { id } = await call("POST", "/api/workspaces", { name: "小組" }, t);
  const a = connect(id, t);
  const b = connect(id, t);
  await until(() => a.p.isSynced && b.p.isSynced);
  a.map.set("1", "甲");
  await until(() => b.map.get("1") === "甲");
  await offline(a, b);
  a.map.set("2", "乙");
  b.map.set("3", "丙");
  await a.socket.connect();
  await b.socket.connect();
  await until(() => a.map.size === 3 && b.map.size === 3);
  a.close();
  b.close();
  await app.close();
  await start();
  const c = connect(id, t);
  await until(() => c.map.size === 3);
});

it("合併更新紀錄之後內容不變", async () => {
  const t = await setup();
  const { id } = await call("POST", "/api/workspaces", { name: "小組" }, t);
  const a = connect(id, t);
  await until(() => a.p.isSynced);
  for (let i = 0; i < 250; i++) a.map.set(String(i), i);
  await until(() => !a.p.hasUnsyncedChanges);
  a.close();
  await until(() => app.sync.server.hocuspocus.documents.size === 0);
  expect((app.db.prepare("SELECT count(*) n FROM unit_updates").get() as any).n).toBe(0);
  expect(app.docs.load(B(id)).getMap("cards").size).toBe(250);
});

it("寫入中強制關掉伺服器，已經確認同步的資料不會不見", async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const d = mkdtempSync(join(tmpdir(), "banyan-kill-"));
  const child = spawn(process.execPath, ["src/main.ts"], { env: { ...process.env, PORT: String(port), DATA_DIR: d }, stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  child.stdout.on("data", (x) => (out += x));
  await until(() => out.includes("設定碼："));
  const keep = base;
  base = `http://127.0.0.1:${port}`;
  const code = /設定碼：(\S+)/.exec(out)![1];
  const { token } = await call("POST", "/api/setup", { code, name: "林", email: "a@x.tw", password: PW });
  const { id } = await call("POST", "/api/workspaces", { name: "小組" }, token);
  const me = (await call("GET", "/api/me", undefined, token)).user.id;
  const a = connect(`${id}/u/${me}`, token);
  await until(() => a.p.isSynced);
  for (let i = 0; i < 50; i++) a.map.set(String(i), i);
  await until(() => !a.p.hasUnsyncedChanges);
  child.kill("SIGKILL");
  a.close();
  base = keep;
  const { openDb } = await import("../src/db.ts");
  const { Docs } = await import("../src/docs.ts");
  const db = openDb(d);
  expect(new Docs(db).load(`${id}/u/${me}`).getMap("cards").size).toBe(50);
  db.close();
  const link = execFileSync(process.execPath, ["src/main.ts", "reset-password", "a@x.tw"], { env: { ...process.env, DATA_DIR: d } }).toString();
  expect(link).toMatch(/\/reset\/\S{40}/);
  rmSync(d, { recursive: true, force: true });
}, 20000);

it("檢視者送修改被拒絕；升成編輯者馬上可以改；移除馬上斷線", async () => {
  const t = await setup();
  const { id } = await call("POST", "/api/workspaces", { name: "小組" }, t);
  const v = await join2(t, id, "viewer", "v@x.tw");
  expect(v.workspace).toMatchObject({ id, role: "viewer" });
  const a = connect(id, t);
  const b = connect(id, v.token);
  await until(() => a.p.isSynced && b.p.isAuthenticated);
  b.map.set("壞", 1);
  a.map.set("好", 1);
  await until(() => b.map.get("好") === 1);
  expect(a.map.get("壞")).toBeUndefined();
  expect(app.docs.load(B(id)).getMap("cards").has("壞")).toBe(false);
  // 離線改完再連上，一樣不收
  await offline(b);
  b.map.set("壞2", 1);
  await b.socket.connect();
  await until(() => b.p.isAuthenticated);
  a.map.set("好2", 1);
  await until(() => b.map.get("好2") === 1);
  expect(a.map.size).toBe(2);

  // 乾淨的檢視者（上面那個留著沒被收的修改，之後的修改會接在它後面）
  b.close();
  const c = connect(id, v.token);
  await until(() => c.p.isAuthenticated && c.map.size === 2);
  await call("PATCH", `/api/workspaces/${id}/members/${v.user.id}`, { role: "editor" }, t);
  await until(() => c.stateless.mock.calls.length);
  c.map.set("可以", 1);
  await until(() => a.map.get("可以") === 1);

  await call("DELETE", `/api/workspaces/${id}/members/${v.user.id}`, undefined, t);
  await until(() => c.failed.mock.calls.length);
  c.map.set("移除後", 1);
  await new Promise((r) => setTimeout(r, 200));
  expect(a.map.has("移除後")).toBe(false);
  expect((await call("GET", `/api/workspaces/${id}/members`, undefined, v.token)).status).toBe(404);
});

it("不是成員、沒有登入、版本太舊", async () => {
  const t = await setup();
  const { id } = await call("POST", "/api/workspaces", { name: "一" }, t);
  const other = await call("POST", "/api/workspaces", { name: "二" }, t);
  const u = await join2(t, id, "editor", "e@x.tw");
  for (const tok of [u.token, "xx", ""]) {
    const c = connect(other.id, tok);
    await until(() => c.failed.mock.calls.length);
    expect(c.p.isSynced).toBe(false);
  }
  const old = connect(id, t, new Y.Doc(), 0);
  const a = connect(id, t);
  await until(() => old.p.isAuthenticated && a.p.isSynced);
  old.map.set("舊", 1);
  a.map.set("新", 1);
  await until(() => old.map.get("新") === 1);
  expect(a.map.has("舊")).toBe(false);
});

it("權限：編輯者不能管理；最後一個擁有者不能離開；作廢的邀請不能用", async () => {
  const t = await setup();
  const { id } = await call("POST", "/api/workspaces", { name: "一" }, t);
  const u = await join2(t, id, "editor", "e@x.tw");
  const me = (await call("GET", "/api/me", undefined, t)).user.id;
  for (const [m, p, b] of [
    ["POST", "/invites", { role: "viewer" }], ["GET", "/invites"], ["PATCH", `/members/${u.user.id}`, { role: "owner" }],
    ["DELETE", `/members/${me}`], ["PATCH", "", { name: "x" }], ["DELETE", ""], ["GET", "/backups"], ["POST", "/backups/2026-01-01/restore", {}],
  ] as const) expect((await call(m, `/api/workspaces/${id}${p}`, b, u.token)).status).toBe(403);
  expect((await call("DELETE", `/api/workspaces/${id}/members/${me}`, undefined, t)).error).toBe("last_owner");
  expect((await call("PATCH", `/api/workspaces/${id}/members/${me}`, { role: "viewer" }, t)).error).toBe("last_owner");
  expect((await call("POST", `/api/workspaces/${id}/invites`, { role: "owner" }, t)).status).toBe(400);
  const inv = await call("POST", `/api/workspaces/${id}/invites`, { role: "viewer" }, t);
  const code = inv.url.split("/i/")[1];
  expect(await call("GET", `/api/invites/${code}`)).toMatchObject({ workspace: "一", inviter: "林", role: "viewer" });
  // 已經是成員再接受：角色不變
  expect((await call("POST", `/api/invites/${code}/accept`, {}, u.token)).workspace.role).toBe("editor");
  await call("DELETE", `/api/workspaces/${id}/invites/${inv.id}`, undefined, t);
  expect((await call("GET", `/api/invites/${code}`)).status).toBe(404);
  // 自己離開
  expect((await call("DELETE", `/api/workspaces/${id}/members/${u.user.id}`, undefined, u.token)).status).toBe(200);
});

it("在線成員：名字以帳號為準，不能冒充別人", async () => {
  const t = await setup();
  const { id } = await call("POST", "/api/workspaces", { name: "一" }, t);
  const u = await join2(t, id, "viewer", "e@x.tw");
  const me = (await call("GET", "/api/me", undefined, t)).user;
  const a = connect(id, t);
  const b = connect(id, u.token);
  await until(() => a.p.isSynced && b.p.isAuthenticated);
  a.p.setAwarenessField("user", { id: me.id, name: "林" });
  b.p.setAwarenessField("user", { id: u.user.id, name: "假名" });
  await until(() => a.p.awareness!.getStates().get(b.doc.clientID)?.user);
  expect(a.p.awareness!.getStates().get(b.doc.clientID)!.user).toMatchObject({ id: u.user.id, name: "陳" });
  b.p.setAwarenessField("user", { id: me.id, name: "林" });
  b.p.setAwarenessField("x", 1);
  await new Promise((r) => setTimeout(r, 200));
  expect(a.p.awareness!.getStates().get(b.doc.clientID)?.user.id).toBe(u.user.id);
});

it("上傳、刪除與復原、備份還原成新的工作區", async () => {
  const t = await setup();
  const doc = new Y.Doc();
  doc.getMap("cards").set("1", "甲");
  const w = await call("POST", `/api/workspaces?name=${encodeURIComponent("我的研究")}`, Y.encodeStateAsUpdate(doc), t);
  expect(w).toMatchObject({ name: "我的研究", role: "owner" });
  expect((await call("POST", "/api/workspaces?name=x", new Uint8Array([9, 9, 9]), t)).status).toBe(400);
  app.backups.run("2026-12-10");
  const me = (await call("GET", "/api/me", undefined, t)).user.id;
  // 上傳的內容全部在自己的個人空間
  const a = connect(`${w.id}/u/${me}`, t);
  await until(() => a.map.get("1") === "甲");
  a.map.delete("1");
  await until(() => !a.p.hasUnsyncedChanges);
  expect((await call("GET", `/api/workspaces/${w.id}/backups`, undefined, t)).backups).toEqual([{ date: "2026-12-10", cards: 1 }]);
  const r = await call("POST", `/api/workspaces/${w.id}/backups/2026-12-10/restore`, {}, t);
  expect(r.name).toBe("我的研究（12月10日）");
  expect(app.perms.merged(r.id).getMap("cards").get("1")).toBe("甲");
  expect(app.docs.load(`${r.id}/u/${me}`).getMap("cards").get("1")).toBe("甲");
  for (let d = 1; d <= 31; d++) app.backups.run(`2027-01-${String(d).padStart(2, "0")}`);
  expect((await call("GET", `/api/workspaces/${w.id}/backups`, undefined, t)).backups).toHaveLength(30);

  await call("DELETE", `/api/workspaces/${w.id}`, undefined, t);
  let l = await call("GET", "/api/workspaces", undefined, t);
  expect([l.workspaces.length, l.deleted.length]).toEqual([1, 1]);
  await until(() => a.failed.mock.calls.length);
  await call("POST", `/api/workspaces/${w.id}/undelete`, {}, t);
  l = await call("GET", "/api/workspaces", undefined, t);
  expect([l.workspaces.length, l.deleted.length]).toEqual([2, 0]);
});

it("重設密碼後，舊的登入失效", async () => {
  const t = await setup();
  const { hashToken, newToken } = await import("../src/auth.ts");
  const code = newToken();
  const u = app.db.prepare("SELECT id FROM users").get() as { id: string };
  app.db.prepare("INSERT INTO resets VALUES (?, ?, ?)").run(hashToken(code), u.id, Date.now() + 1000);
  expect((await call("POST", "/api/reset", { code, password: "brand-new-pw" })).token).toBeTruthy();
  expect((await call("POST", "/api/reset", { code, password: "brand-new-pw" })).status).toBe(404);
  expect((await call("GET", "/api/me", undefined, t)).status).toBe(401);
  expect((await call("POST", "/api/login", { email: "a@x.tw", password: PW })).status).toBe(401);
});

// ---------- 控制臺 ----------
const people = async () => {
  const owner = await setup();
  const ws = (await call("POST", "/api/workspaces", { name: "論文" }, owner)).id as string;
  const other = await join2(owner, ws, "editor", "b@x.tw");
  return { owner, ws, token: other.token as string, id: other.user.id as string, me: (await call("GET", "/api/me", undefined, owner)).user.id as string };
};

it("控制臺只有管理員能用", async () => {
  const { owner, token, id, ws } = await people();
  const all: [string, string, unknown?][] = [["GET", "/api/admin/overview"], ["GET", "/api/admin/history?range=1h"], ["GET", "/api/admin/events"], ["POST", "/api/admin/backup", {}], ["GET", "/api/admin/users"], ["POST", "/api/admin/users", { name: "x", email: "x@x.tw" }], ["POST", `/api/admin/users/${id}/link`, {}], ["PATCH", `/api/admin/users/${id}`, { admin: true }], ["PUT", `/api/admin/users/${id}/workspaces/${ws}`, { role: "owner" }], ["DELETE", `/api/admin/users/${id}/workspaces/${ws}`], ["PUT", `/api/admin/workspaces/${ws}/media-quota`, { gb: 1 }]];
  for (const [m, p, b] of all) {
    expect((await call(m, p, b)).status).toBe(401);
    expect((await call(m, p, b, token)).status).toBe(403);
  }
  expect((await call("GET", "/api/admin/overview", undefined, owner)).status).toBe(200);
});

it("監控：在線、修改、備份、紀錄", async () => {
  const { owner, ws, token } = await people();
  const c = connect(ws, token);
  await until(() => c.p.isSynced);
  c.map.set("x", 1);
  await until(() => app.monitor.editedAt(ws) > 0);
  app.monitor.sample();
  let o = await call("GET", "/api/admin/overview", undefined, owner);
  expect(o).toMatchObject({ online: 1, windows: 1, edits: 1, problems: [], backup: { last: 0 } });
  expect(o.workspaces).toMatchObject([{ name: "論文", members: 2, online: 1 }]);
  expect(o.disk.free).toBeGreaterThan(0);
  expect((await call("GET", "/api/admin/history?range=1h", undefined, owner)).points).toHaveLength(1);

  expect((await call("POST", "/api/admin/backup", {}, owner)).status).toBe(200);
  c.map.set("y", 1);
  await until(() => app.docs.load(B(ws)).getMap("cards").size === 2);
  expect((await call("POST", "/api/admin/backup", {}, owner)).status).toBe(200);
  // 今天那份換成新的，不會變成兩份
  expect(app.backups.list(ws)).toMatchObject([{ cards: 2 }]);
  o = await call("GET", "/api/admin/overview", undefined, owner);
  expect(Date.now() - o.backup.last).toBeLessThan(60_000);

  for (let i = 0; i < 12; i++) await call("POST", "/api/login", { email: "no@x.tw", password: "no" });
  const { events } = await call("GET", "/api/admin/events?problems=1", undefined, owner);
  expect(events).toMatchObject([{ level: "warn", n: 2 }]);
  expect(JSON.stringify(events)).not.toContain("no@x.tw");
  expect((await call("GET", "/api/admin/overview", undefined, owner)).problems).toMatchObject([{ level: "warn" }]);
  expect((await call("GET", "/api/admin/events?limit=2", undefined, owner)).more).toBe(true);
});

it("監控：判斷有沒有問題", () => {
  const G = 1024 ** 3, H = 3600_000, now = Date.now();
  const ok = { lastBackup: now - H, since: now - 100 * H, workspaces: [{ name: "a", size: 1 }], disk: { free: 50 * G, total: 100 * G } };
  const levels = (o: Partial<typeof ok>) => app.monitor.problems({ ...ok, ...o }).map((p) => p.level);
  expect(levels({})).toEqual([]);
  expect(levels({ disk: { free: 5 * G, total: 100 * G } })).toEqual(["warn"]);
  expect(levels({ disk: { free: 0.5 * G, total: 100 * G } })).toEqual(["bad"]);
  expect(levels({ lastBackup: now - 28 * H })).toEqual(["warn"]);
  expect(levels({ lastBackup: now - 49 * H })).toEqual(["bad"]);
  expect(levels({ lastBackup: 0, since: now - H })).toEqual([]);
  expect(levels({ lastBackup: 0, workspaces: [], since: 0 })).toEqual([]);
  expect(levels({ workspaces: [{ name: "a", size: 450 * 1024 ** 2 }] })).toEqual(["warn"]);
  expect(levels({ workspaces: [{ name: "a", size: 501 * 1024 ** 2 }], disk: { free: 5 * G, total: 100 * G } })).toEqual(["bad", "warn"]);
  app.monitor.log("bad", "write", "有資料寫不進去");
  expect(levels({})).toEqual(["bad"]);
});

it("用戶權限：改身分、改角色、加入、移出，馬上生效", async () => {
  const { owner, ws, token, id, me } = await people();
  const c = connect(ws, token);
  await until(() => c.p.isSynced);
  const put = (w: string, role: string, t = owner, u = id) => call("PUT", `/api/admin/users/${u}/workspaces/${w}`, { role }, t);
  expect((await put(ws, "viewer")).status).toBe(200);
  await until(() => c.stateless.mock.calls.length);
  c.map.set("no", 1);
  await new Promise((r) => setTimeout(r, 200));
  expect(app.docs.load(B(ws)).getMap("cards").size).toBe(0);

  // 不用邀請就加入
  const ws2 = (await call("POST", "/api/workspaces", { name: "另一個" }, owner)).id;
  expect((await put(ws2, "editor")).status).toBe(200);
  expect((await call("GET", "/api/workspaces", undefined, token)).workspaces).toHaveLength(2);
  expect((await put(ws2, "boss")).status).toBe(400);
  expect((await put("nope", "editor")).status).toBe(404);

  // 自己的不能改；別的管理員也不能把最後一個擁有者降級或移出
  expect((await put(ws, "viewer", owner, me)).status).toBe(409);
  expect((await call("PATCH", `/api/admin/users/${me}`, { admin: false }, owner)).status).toBe(409);
  expect((await call("PATCH", `/api/admin/users/${me}`, { disabled: true }, owner)).status).toBe(409);
  await call("PATCH", `/api/admin/users/${id}`, { admin: true }, owner);
  expect((await call("GET", "/api/admin/overview", undefined, token)).status).toBe(200);
  expect((await put(ws, "editor", token, me)).status).toBe(409);
  expect((await call("DELETE", `/api/admin/users/${me}/workspaces/${ws}`, undefined, token)).status).toBe(409);
  expect((await put(ws, "owner", token, id)).status).toBe(409);

  expect((await call("DELETE", `/api/admin/users/${id}/workspaces/${ws}`, undefined, owner)).status).toBe(200);
  expect((await call("GET", "/api/workspaces", undefined, token)).workspaces).toHaveLength(1);
  await call("PATCH", `/api/admin/users/${id}`, { admin: false }, owner);
  expect((await call("GET", "/api/admin/overview", undefined, token)).status).toBe(403);
  const { events } = await call("GET", "/api/admin/events", undefined, owner);
  expect(events.map((e: any) => e.text)).toContain("林把陳改成管理員");
});

it("停用帳號：馬上登出、斷線，不能再登入；恢復後資料還在", async () => {
  const { owner, ws, token, id } = await people();
  const c = connect(ws, token);
  await until(() => c.p.isSynced);
  app.db.prepare("INSERT INTO resets VALUES (?, ?, ?)").run((await import("../src/auth.ts")).hashToken("rst"), id, Date.now() + 1e6);
  await call("PUT", `/api/admin/users/${id}/workspaces/${ws}`, { role: "owner" }, owner);
  expect((await call("PATCH", `/api/admin/users/${id}`, { disabled: true }, owner)).status).toBe(200);
  await until(() => c.failed.mock.calls.length);
  expect((await call("GET", "/api/me", undefined, token)).status).toBe(401);
  expect(await call("POST", "/api/login", { email: "b@x.tw", password: PW })).toMatchObject({ status: 403, message: "這個帳號已停用" });
  expect((await call("POST", "/api/login", { email: "b@x.tw", password: "wrong-one" })).status).toBe(401);
  expect((await call("POST", "/api/reset", { code: "rst", password: "new-password" })).status).toBe(404);
  // 停用的擁有者不算：剩下的那個不能離開
  expect((await call("DELETE", `/api/workspaces/${ws}/members/${(await call("GET", "/api/me", undefined, owner)).user.id}`, undefined, owner)).status).toBe(409);

  await call("PATCH", `/api/admin/users/${id}`, { disabled: false }, owner);
  const back = await call("POST", "/api/login", { email: "b@x.tw", password: PW });
  expect((await call("GET", "/api/workspaces", undefined, back.token)).workspaces).toMatchObject([{ role: "owner" }]);
});

it("舊的資料庫會補上停用欄位，帳號不變", async () => {
  await setup();
  app.db.exec("ALTER TABLE users DROP COLUMN disabled");
  await app.close();
  await start();
  expect((await call("POST", "/api/login", { email: "a@x.tw", password: PW })).token).toBeTruthy();
});

it("歷史：24 小時每 10 分鐘合成一個點", async () => {
  const t = Math.floor(Date.now() / 600_000) * 600_000 - 3600_000;
  const add = (app.monitor as any).db.prepare("INSERT INTO samples VALUES (?, ?, 1, 1, 1)");
  for (let i = 0; i < 20; i++) add.run(t + i * 60_000, i);
  expect(app.monitor.history("24h").points).toEqual([[t, 4.5, 1, 1, 1], [t + 600_000, 14.5, 1, 1, 1]]);
});

it("新增用戶：用連結設定密碼才能登入；設定好之後管理員不能再拿連結", async () => {
  const { owner, ws } = await people();
  const add = (b: object) => call("POST", "/api/admin/users", { name: "張", email: "C@x.tw", ...b }, owner);
  expect((await add({ email: "b@x.tw" })).error).toBe("email_taken");
  expect((await add({ email: "壞" })).status).toBe(400);
  expect((await add({ workspace: "nope", role: "viewer" })).status).toBe(404);
  expect((await add({ workspace: ws, role: "boss" })).status).toBe(400);
  const a = await add({ workspace: ws, role: "viewer" });
  expect(a.status).toBe(200);
  for (const password of ["", "x", "........"]) expect((await call("POST", "/api/login", { email: "c@x.tw", password })).status).toBe(401);
  const pending = async () => (await call("GET", "/api/admin/users", undefined, owner)).users.find((u: any) => u.id === a.id).pending;
  expect(await pending()).toBe(true);

  // 新的連結會讓舊的失效
  const b = await call("POST", `/api/admin/users/${a.id}/link`, {}, owner);
  const use = (url: string) => call("POST", "/api/reset", { code: url.split("/reset/")[1], password: PW });
  expect((await use(a.url)).status).toBe(404);
  const t = (await use(b.url)).token;
  expect((await call("GET", "/api/workspaces", undefined, t)).workspaces).toMatchObject([{ id: ws, role: "viewer" }]);
  expect((await call("POST", "/api/login", { email: "c@x.tw", password: PW })).token).toBeTruthy();
  expect(await pending()).toBe(false);
  expect((await call("POST", `/api/admin/users/${a.id}/link`, {}, owner)).status).toBe(409);
  const log = JSON.stringify((await call("GET", "/api/admin/events", undefined, owner)).events);
  expect(log).toContain("林新增用戶張");
  expect(log).not.toContain("/reset/");
});

it("開發中的桌面版（tauri dev）可以登入與同步；架在網路上的伺服器不收", async () => {
  await setup();
  const Origin = "http://localhost:1420";
  const pre = await fetch(`${base}/api/login`, { method: "OPTIONS", headers: { Origin } });
  expect(pre.headers.get("access-control-allow-origin")).toBe(Origin);
  const login = (o = Origin) => fetch(`${base}/api/login`, { method: "POST", headers: { Origin: o, "Content-Type": "application/json" }, body: JSON.stringify({ email: "a@x.tw", password: PW }) });
  const res = await login();
  expect(res.headers.get("set-cookie")).toBeNull();
  const { token } = (await res.json()) as any;
  expect(token).toBeTruthy();
  const web = await fetch(`${base}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "a@x.tw", password: PW }) });
  const cookie = web.headers.get("set-cookie")!.split(";")[0];
  // 只認權杖，不能借用瀏覽器的登入狀態
  expect((await fetch(`${base}/api/me`, { headers: { Origin, cookie } })).status).toBe(401);
  const ws = new WebSocket(`${base.replace("http", "ws")}/sync`, { headers: { Origin } } as never);
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
  ws.close();
  expect((await login("http://localhost:1421")).status).toBe(403);
  expect(desktopOrigin(Origin, "banyan.example", "https://banyan.example")).toBe(false);
});

it("帳號：改名字、Email、密碼；改密碼只留這台登入", async () => {
  const t = await setup();
  const { id } = await call("POST", "/api/workspaces", { name: "小組" }, t);
  const other = (await call("POST", "/api/login", { email: "a@x.tw", password: PW })).token;
  const c = connect(id, t);
  await until(() => c.p.isSynced);
  expect((await call("PATCH", "/api/me", { name: " 林二 " }, t)).user.name).toBe("林二");
  expect((await call("GET", `/api/workspaces/${id}/members`, undefined, t)).members[0].name).toBe("林二");
  await join2(t, id, "editor", "b@x.tw");

  expect(await call("PATCH", "/api/me", { email: "c@x.tw", current: "no" }, t)).toMatchObject({ status: 403, error: "bad_password" });
  expect((await call("PATCH", "/api/me", { email: "B@x.tw", current: PW }, t)).error).toBe("email_taken");
  expect((await call("PATCH", "/api/me", { email: "亂打", current: PW }, t)).status).toBe(400);
  expect((await call("PATCH", "/api/me", { email: "C@x.tw", current: PW }, t)).user.email).toBe("c@x.tw");

  expect((await call("POST", "/api/me/password", { current: "no", password: "new-password" }, t)).status).toBe(403);
  expect((await call("POST", "/api/me/password", { current: PW, password: "short" }, t)).status).toBe(400);
  expect((await call("POST", "/api/me/password", { current: PW, password: "new-password" }, t)).status).toBe(200);
  expect((await call("GET", "/api/me", undefined, t)).status).toBe(200);
  expect((await call("GET", "/api/me", undefined, other)).status).toBe(401);
  expect((await call("POST", "/api/login", { email: "c@x.tw", password: PW })).status).toBe(401);
  expect((await call("POST", "/api/login", { email: "c@x.tw", password: "new-password" })).status).toBe(200);
  expect((await call("PATCH", "/api/me", { name: "x" })).status).toBe(401);
});

it("歸檔：所有人馬上只能檢視；取消後恢復；只有擁有者可以", async () => {
  const t = await setup();
  const { id } = await call("POST", "/api/workspaces", { name: "小組" }, t);
  const u = await join2(t, id, "editor", "b@x.tw");
  const a = connect(id, t);
  const b = connect(id, u.token);
  await until(() => a.p.isSynced && b.p.isSynced);
  expect((await call("PATCH", `/api/workspaces/${id}`, { archived: true }, u.token)).status).toBe(403);
  expect((await call("PATCH", `/api/workspaces/${id}`, { archived: true }, t)).status).toBe(200);
  await until(() => b.stateless.mock.calls.length);
  const list = (await call("GET", "/api/workspaces", undefined, u.token)).workspaces;
  expect(list[0]).toMatchObject({ id, members: 2, role: "editor" });
  expect(list[0].archived).toBeGreaterThan(0);

  // 連著的人、重新連的人、改角色的人都不能改
  await call("PATCH", `/api/workspaces/${id}/members/${u.user.id}`, { role: "owner" }, t);
  b.map.set("x", 1);
  a.map.set("y", 1);
  const c = connect(id, t);
  await until(() => c.p.isSynced);
  c.map.set("z", 1);
  await new Promise((r) => setTimeout(r, 200));
  const d = connect(id, t);
  await until(() => d.p.isSynced);
  expect(d.map.size).toBe(0);

  await call("PATCH", `/api/workspaces/${id}`, { archived: false }, t);
  expect((await call("GET", "/api/workspaces", undefined, t)).workspaces[0].archived).toBeNull();
  d.map.set("ok", 1);
  const e = connect(id, t);
  await until(() => e.map.has("ok"));

  // 刪除再復原，仍是歸檔的
  await call("PATCH", `/api/workspaces/${id}`, { archived: true }, t);
  await call("DELETE", `/api/workspaces/${id}`, undefined, t);
  expect((await call("GET", "/api/workspaces", undefined, t)).deleted[0].deletedAt).toBeGreaterThan(0);
  await call("POST", `/api/workspaces/${id}/undelete`, {}, t);
  expect((await call("GET", "/api/workspaces", undefined, t)).workspaces[0].archived).toBeGreaterThan(0);
});

it("媒體庫的圖片：上傳、下載、檢視者不能傳、檢查內容、沒用到的過一段時間清掉", async () => {
  const { createHash } = await import("node:crypto");
  const t = await setup();
  const ws = (await call("POST", "/api/workspaces?name=img", Y.encodeStateAsUpdate(new Y.Doc()), t)).id as string;
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]);
  const id = createHash("sha256").update(png).digest("hex");
  const raw = (method: string, path: string, body?: Uint8Array, token = t) =>
    fetch(base + path, { method, headers: { Origin: "tauri://localhost", Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/octet-stream" } : {}) }, body: body ? Buffer.from(body) : undefined });

  expect((await call("POST", `/api/media/${ws}/missing`, { ids: [id] }, t)).missing).toEqual([id]);
  // 內容和 id 不合
  expect((await raw("PUT", `/api/media/${ws}/${"0".repeat(64)}?type=image/png`, png)).status).toBe(400);
  // 縮圖要原圖先在
  expect((await raw("PUT", `/api/media/${ws}/${id}?thumb=1`, new Uint8Array([7]))).status).toBe(400);
  expect((await raw("PUT", `/api/media/${ws}/${id}?type=image/png`, png)).status).toBe(200);
  expect((await raw("PUT", `/api/media/${ws}/${id}?thumb=1`, new Uint8Array([7, 7]))).status).toBe(200);
  expect((await call("POST", `/api/media/${ws}/missing`, { ids: [id] }, t)).missing).toEqual([]);

  const got = await raw("GET", `/api/media/${ws}/${id}`);
  expect(got.headers.get("content-type")).toBe("image/png");
  expect(got.headers.get("cache-control")).toContain("immutable");
  expect(new Uint8Array(await got.arrayBuffer())).toEqual(png);
  expect(new Uint8Array(await (await raw("GET", `/api/media/${ws}/${id}?thumb=1`)).arrayBuffer())).toEqual(new Uint8Array([7, 7]));
  expect((await raw("GET", `/api/media/${ws}/${"a".repeat(64)}`)).status).toBe(404);

  // 別人的媒體庫看不到；檢視者也可以傳到自己的媒體庫；不是成員看不到
  const viewer = (await join2(t, ws, "viewer", "v@x.tw")).token as string;
  expect((await raw("GET", `/api/media/${ws}/${id}`, undefined, viewer)).status).toBe(404);
  const png2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9]);
  const id2 = createHash("sha256").update(png2).digest("hex");
  const png3 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 8]);
  const id3 = createHash("sha256").update(png3).digest("hex");
  expect((await raw("PUT", `/api/media/${ws}/${id3}?type=image/png`, png3, viewer)).status).toBe(200);
  expect((await raw("GET", `/api/media/${ws}/${id3}`, undefined, viewer)).status).toBe(200);
  expect((await raw("GET", `/api/media/${ws}/${id3}`)).status).toBe(404);
  const other = await setupOther(t);
  expect((await raw("GET", `/api/media/${ws}/${id}`, undefined, other)).status).toBe(404); // 不是成員：當作沒有這個工作區

  // 文件的媒體庫裡沒有這張：第一次整理記下時間，超過 31 天才刪
  const now = Date.now();
  app.media.sweep(now);
  expect((await raw("GET", `/api/media/${ws}/${id}`)).status).toBe(200);
  app.media.sweep(now + 32 * 86400_000);
  expect((await raw("GET", `/api/media/${ws}/${id}`)).status).toBe(404);

  // 文件的媒體庫裡有的不會刪
  expect((await raw("PUT", `/api/media/${ws}/${id2}?type=image/png`, png2)).status).toBe(200);
  const a = connect(ws, t);
  await until(() => a.p.isSynced);
  a.doc.getMap("media").set(id2, new Y.Map());
  await until(() => !a.p.hasUnsyncedChanges);
  app.media.sweep(now);
  app.media.sweep(now + 40 * 86400_000);
  expect((await raw("GET", `/api/media/${ws}/${id2}`)).status).toBe(200);

  // Office 檔目前的內容、歷史裡的版本都算用到；不在裡面的會清掉
  const office = [10, 11, 12, 13].map((n) => new Uint8Array([0x50, 0x4b, 3, 4, n]));
  const hash = office.map((b) => createHash("sha256").update(b).digest("hex"));
  for (const [i, b] of office.entries()) expect((await raw("PUT", `/api/media/${ws}/${hash[i]}?type=application/zip`, b)).status).toBe(200);
  const word = new Y.Map<unknown>();
  a.doc.getMap("media").set("f".repeat(64), word);
  word.set("content", hash[0]);
  word.set("revs", new Y.Map([["r1", { content: hash[1] }]]));
  // 「我的主題」的版面也算
  a.doc.getMap("slideThemes").set("t1", new Y.Map([["sheet", hash[3]]]));
  await until(() => !a.p.hasUnsyncedChanges);
  app.media.sweep(now);
  app.media.sweep(now + 40 * 86400_000);
  expect(await Promise.all(hash.map(async (h) => (await raw("GET", `/api/media/${ws}/${h}`)).status))).toEqual([200, 200, 404, 200]);

  // 備份還原成新的工作區：圖片也跟著過去
  app.backups.run("2026-12-12");
  const restored = (await call("POST", `/api/workspaces/${ws}/backups/2026-12-12/restore`, {}, t)).id as string;
  expect((await raw("GET", `/api/media/${restored}/${id2}`)).status).toBe(200);
});

it("媒體庫的其他檔案：分段上傳、續傳、Range、危險的類型當下載、網頁書籤的封面", async () => {
  const { createHash } = await import("node:crypto");
  const t = await setup();
  const ws = (await call("POST", "/api/workspaces?name=files", Y.encodeStateAsUpdate(new Y.Doc()), t)).id as string;
  const raw = (method: string, path: string, body?: Uint8Array, headers: Record<string, string> = {}) =>
    fetch(base + path, { method, headers: { Origin: "tauri://localhost", Authorization: `Bearer ${t}`, ...(body ? { "Content-Type": "application/octet-stream" } : {}), ...headers }, body: body ? Buffer.from(body) : undefined });
  const hash = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

  // 分段上傳：一段一段接，最後一段核對雜湊
  const video = new Uint8Array(1000).map((_, i) => i % 251);
  const vid = hash(video);
  const part = (from: number, to: number) => raw("PUT", `/api/media/${ws}/${vid}?type=video/mp4`, video.slice(from, to), { "Content-Range": `bytes ${from}-${to - 1}/1000` });
  expect(await (await part(0, 400)).json()).toEqual({ received: 400 });
  // 斷線後從錯的地方接：伺服器說收到多少
  const off = await part(600, 1000);
  expect(off.status).toBe(409);
  expect((await off.json()).message).toBe("400");
  expect(await (await part(400, 1000)).json()).toEqual({ received: 1000 });
  const all = await raw("GET", `/api/media/${ws}/${vid}`);
  expect(all.headers.get("content-type")).toBe("video/mp4");
  expect(new Uint8Array(await all.arrayBuffer())).toEqual(video);
  // Range：影片拖進度
  const r = await raw("GET", `/api/media/${ws}/${vid}`, undefined, { Range: "bytes=10-19" });
  expect(r.status).toBe(206);
  expect(r.headers.get("content-range")).toBe("bytes 10-19/1000");
  expect(new Uint8Array(await r.arrayBuffer())).toEqual(video.slice(10, 20));
  expect((await raw("GET", `/api/media/${ws}/${vid}`, undefined, { Range: "bytes=5000-" })).status).toBe(416);
  // 分段的內容和 id 不合
  const bad = hash(new Uint8Array([1]));
  expect((await raw("PUT", `/api/media/${ws}/${bad}?type=video/mp4`, video.slice(0, 10), { "Content-Range": "bytes 0-9/10" })).status).toBe(400);
  // 太大
  expect((await raw("PUT", `/api/media/${ws}/${bad}?type=application/zip`, video.slice(0, 10), { "Content-Range": `bytes 0-9/${300 * 1024 * 1024}` })).status).toBe(400);

  // HTML、SVG 收得下，但一律當下載，不在伺服器的網址下顯示
  const html = new TextEncoder().encode("<script>alert(1)</script>");
  const hid = hash(html);
  expect((await raw("PUT", `/api/media/${ws}/${hid}?type=text/html`, html)).status).toBe(200);
  const h = await raw("GET", `/api/media/${ws}/${hid}`);
  expect(h.headers.get("content-type")).toBe("application/octet-stream");
  expect(h.headers.get("content-disposition")).toBe("attachment");
  expect(h.headers.get("x-content-type-options")).toBe("nosniff");

  // 網頁書籤：沒有原檔，只有封面
  const link = hash(new TextEncoder().encode("https://example.com/"));
  expect((await raw("PUT", `/api/media/${ws}/${link}?thumb=1`, new Uint8Array([3]))).status).toBe(400);
  expect((await raw("PUT", `/api/media/${ws}/${link}?thumb=1&link=1`, new Uint8Array([3, 3]))).status).toBe(200);
  expect(new Uint8Array(await (await raw("GET", `/api/media/${ws}/${link}?thumb=1`)).arrayBuffer())).toEqual(new Uint8Array([3, 3]));
  expect((await raw("GET", `/api/media/${ws}/${link}`)).status).toBe(404);

  // 抓網址：不抓內網
  expect((await call("POST", "/api/unfurl", { url: "http://127.0.0.1:8787/" }, t)).status).toBe(422);
  expect((await call("POST", "/api/unfurl", { url: "file:///etc/passwd" }, t)).status).toBe(422);
  expect((await call("POST", "/api/unfurl", { url: "https://example.com" })).status).toBe(401);

  // 查書目資料：一樣不抓內網，要登入
  expect((await call("POST", "/api/lookup", { url: "http://127.0.0.1:8787/", accept: "application/json" }, t)).status).toBe(422);
  expect((await call("POST", "/api/lookup", { url: "" }, t)).status).toBe(400);
  expect((await call("POST", "/api/lookup", { url: "https://api.crossref.org/works/10.1/x" })).status).toBe(401);
});

it("內網位址", async () => {
  const { isPrivate } = await import("../src/unfurl.ts");
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.1", "172.20.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1", "0.0.0.0"]) expect(isPrivate(ip)).toBe(true);
  for (const ip of ["8.8.8.8", "172.32.0.1", "2001:4860:4860::8888"]) expect(isPrivate(ip)).toBe(false);
});

/** 另一個帳號（不是這個工作區的成員）：在別的工作區當成員 */
async function setupOther(owner: string) {
  const ws = (await call("POST", "/api/workspaces?name=other", Y.encodeStateAsUpdate(new Y.Doc()), owner)).id as string;
  return (await join2(owner, ws, "editor", "o@x.tw")).token as string;
}

it("控制臺改工作區的圖片空間：比已用的小也可以存，之後不能再加；可以改回預設", async () => {
  const { createHash } = await import("node:crypto");
  const t = await setup();
  const ws = (await call("POST", "/api/workspaces?name=img", Y.encodeStateAsUpdate(new Y.Doc()), t)).id as string;
  const put = (data: Uint8Array) =>
    fetch(`${base}/api/media/${ws}/${createHash("sha256").update(data).digest("hex")}?type=image/png`, { method: "PUT", headers: { Origin: "tauri://localhost", Authorization: `Bearer ${t}`, "Content-Type": "application/octet-stream" }, body: Buffer.from(data) });
  expect((await put(new Uint8Array(1000).fill(1))).status).toBe(200);
  const row = async () => (await call("GET", "/api/admin/overview", undefined, t)).workspaces.find((w: { id: string }) => w.id === ws);
  expect(await row()).toMatchObject({ mediaUsed: 1000, mediaQuota: 5 * 1024 ** 3, mediaDefault: true });

  for (const gb of [0, 0.05, 20000, "1"]) expect((await call("PUT", `/api/admin/workspaces/${ws}/media-quota`, { gb }, t)).status).toBe(400);
  expect((await call("PUT", `/api/admin/workspaces/${"x".repeat(10)}/media-quota`, { gb: 1 }, t)).status).toBe(404);
  expect((await call("PUT", `/api/admin/workspaces/${ws}/media-quota`, { gb: 0.1 }, t)).status).toBe(200);
  expect(await row()).toMatchObject({ mediaQuota: Math.round(0.1 * 1024 ** 3), mediaDefault: false });
  // 比已用的小（API 最小 0.1 GB，比測試的檔案大，所以直接改）
  app.media.setQuota(ws, 500);
  expect((await put(new Uint8Array(10).fill(2))).status).toBe(507);
  expect((await row()).mediaUsed).toBe(1000); // 已經有的不動
  const events = (await call("GET", "/api/admin/events?limit=5", undefined, t)).events.map((e: { text: string }) => e.text);
  expect(events).toContain("img的媒體空間改成 0.1 GB");

  expect((await call("PUT", `/api/admin/workspaces/${ws}/media-quota`, { gb: null }, t)).status).toBe(200);
  expect(await row()).toMatchObject({ mediaQuota: 5 * 1024 ** 3, mediaDefault: true });
  expect((await put(new Uint8Array(10).fill(2))).status).toBe(200);
});

// ---------- 權限：個人的卡片庫與媒體庫、白板分享 ----------
/** 白板文件：boards 裡一個白板，items 放卡片 */
function boardDoc(doc: Y.Doc, id: string, o: { parent?: string | null; cards?: string[] } = {}) {
  doc.transact(() => {
    const b = new Y.Map<unknown>();
    doc.getMap("boards").set(id, b);
    b.set("title", id);
    b.set("parent", o.parent ?? null);
    const items = new Y.Map<unknown>();
    b.set("items", items);
    for (const c of o.cards ?? []) items.set(`i-${c}`, new Y.Map<unknown>([["type", "card"], ["cardId", c]]));
  });
}

it("個人空間只有自己；白板預設只有建立者，分享後照權限，取消馬上斷線", async () => {
  const t = await setup();
  const { id } = await call("POST", "/api/workspaces", { name: "小組" }, t);
  const me = (await call("GET", "/api/me", undefined, t)).user.id;
  const u = await join2(t, id, "editor", "e@x.tw");
  // 別人的個人空間連不上，自己的可以
  const peek = connect(`${id}/u/${me}`, u.token);
  await until(() => peek.failed.mock.calls.length);
  const mine = connect(`${id}/u/${u.user.id}`, u.token);
  await until(() => mine.p.isSynced);

  // 建立者第一次連上就建立白板
  const a = connect(`${id}/b/X`, t);
  await until(() => a.p.isSynced);
  boardDoc(a.doc, "X");
  await until(() => !a.p.hasUnsyncedChanges);
  const no = connect(`${id}/b/X`, u.token);
  await until(() => no.failed.mock.calls.length);
  expect((await call("GET", `/api/workspaces/${id}/parts`, undefined, u.token)).boards).toEqual([]);
  // 只有建立者能分享
  expect((await call("PUT", `/api/workspaces/${id}/boards/X/share`, { everyone: "editor" }, u.token)).status).toBe(403);

  // 分享成可檢視：連得上但不能改
  expect((await call("PUT", `/api/workspaces/${id}/boards/X/share`, { members: { [u.user.id]: "viewer" } }, t)).status).toBe(200);
  const b = connect(`${id}/b/X`, u.token);
  await until(() => b.p.isSynced && b.doc.getMap("boards").has("X"));
  b.doc.getMap("cards").set("壞", 1);
  a.doc.getMap("cards").set("好", 1);
  await until(() => b.doc.getMap("cards").get("好") === 1);
  expect(app.docs.load(`${id}/b/X`).getMap("cards").has("壞")).toBe(false);
  const parts = await call("GET", `/api/workspaces/${id}/parts`, undefined, u.token);
  expect(parts.boards).toMatchObject([{ id: "X", owner: me, role: "viewer", shared: true }]);

  // 整個工作區可編輯：比較大的算（換一條乾淨的連線：上面被拒絕的修改之後的修改會接在它後面）
  b.close();
  const b2 = connect(`${id}/b/X`, u.token);
  await until(() => b2.p.isSynced && b2.doc.getMap("cards").has("好"));
  await call("PUT", `/api/workspaces/${id}/boards/X/share`, { everyone: "editor" }, t);
  await until(() => b2.stateless.mock.calls.length);
  b2.doc.getMap("cards").set("可以", 1);
  await until(() => a.doc.getMap("cards").get("可以") === 1);

  // 都拿掉：馬上斷線
  await call("PUT", `/api/workspaces/${id}/boards/X/share`, { everyone: "none", members: { [u.user.id]: null } }, t);
  await until(() => b2.failed.mock.calls.length);
  expect((await call("GET", `/api/workspaces/${id}/parts`, undefined, u.token)).boards).toEqual([]);
});

it("分享的卡片：看得到放它的白板才連得上；子白板跟上層", async () => {
  const t = await setup();
  const { id } = await call("POST", "/api/workspaces", { name: "小組" }, t);
  const u = await join2(t, id, "editor", "e@x.tw");
  const a = connect(`${id}/b/X`, t);
  const card = connect(`${id}/s/C`, t);
  const sub = connect(`${id}/b/Y`, t);
  await until(() => a.p.isSynced && card.p.isSynced && sub.p.isSynced);
  card.doc.getMap("cards").set("C", new Y.Map<unknown>([["createdAt", 1]]));
  boardDoc(a.doc, "X");
  boardDoc(sub.doc, "Y", { parent: "X", cards: ["C"] });
  await until(() => !a.p.hasUnsyncedChanges && !card.p.hasUnsyncedChanges && !sub.p.hasUnsyncedChanges);

  const no = connect(`${id}/s/C`, u.token);
  await until(() => no.failed.mock.calls.length);
  // 分享上層：子白板和上面的卡片都看得到
  await call("PUT", `/api/workspaces/${id}/boards/X/share`, { members: { [u.user.id]: "editor" } }, t);
  const parts = await call("GET", `/api/workspaces/${id}/parts`, undefined, u.token);
  expect(parts.boards.map((x: any) => x.id).sort()).toEqual(["X", "Y"]);
  expect(parts.shared).toMatchObject([{ id: "C", role: "editor" }]);
  const c = connect(`${id}/s/C`, u.token);
  await until(() => c.p.isSynced && c.doc.getMap("cards").has("C"));

  // 子白板改成自己設定、拿掉這個人：卡片也看不到了
  await call("PUT", `/api/workspaces/${id}/boards/Y/share`, { follow: false }, t);
  expect((await call("GET", `/api/workspaces/${id}/parts`, undefined, u.token)).boards.map((x: any) => x.id).sort()).toEqual(["X", "Y"]);
  await call("PUT", `/api/workspaces/${id}/boards/Y/share`, { members: { [u.user.id]: null } }, t);
  await until(() => c.failed.mock.calls.length);
  expect((await call("GET", `/api/workspaces/${id}/parts`, undefined, u.token)).shared).toEqual([]);
});

it("轉讓建立者；成員離開時有分享的白板轉給擁有者", async () => {
  const t = await setup();
  const { id } = await call("POST", "/api/workspaces", { name: "小組" }, t);
  const me = (await call("GET", "/api/me", undefined, t)).user.id;
  const u = await join2(t, id, "editor", "e@x.tw");
  for (const k of ["P", "Q"]) {
    const c = connect(`${id}/b/${k}`, u.token);
    await until(() => c.p.isSynced);
  }
  await call("PUT", `/api/workspaces/${id}/boards/P/share`, { everyone: "viewer" }, u.token);
  expect((await call("PUT", `/api/workspaces/${id}/boards/Q/share`, { owner: me }, u.token)).status).toBe(200);
  let parts = await call("GET", `/api/workspaces/${id}/parts`, undefined, t);
  expect(parts.boards.find((b: any) => b.id === "Q")).toMatchObject({ role: "owner" });
  expect((await call("GET", `/api/workspaces/${id}/parts`, undefined, u.token)).boards.find((b: any) => b.id === "Q")).toMatchObject({ role: "editor" });
  await call("DELETE", `/api/workspaces/${id}/members/${u.user.id}`, undefined, t);
  parts = await call("GET", `/api/workspaces/${id}/parts`, undefined, t);
  expect(parts.boards.find((b: any) => b.id === "P")).toMatchObject({ owner: me, role: "owner" });
});

it("舊的工作區：擁有者按開始才拆開，全部給第一位擁有者，白板整個工作區可編輯", async () => {
  const t = await setup();
  const me = (await call("GET", "/api/me", undefined, t)).user.id;
  const id = "legacy-ws";
  app.db.prepare("INSERT INTO workspaces (id, name, schema, created_at) VALUES (?, '舊的', 1, ?)").run(id, Date.now());
  app.db.prepare("INSERT INTO members VALUES (?, ?, 'owner', '#000', ?)").run(id, me, Date.now());
  const full = new Y.Doc();
  boardDoc(full, "X", { cards: ["C"] });
  full.getMap("cards").set("C", new Y.Map<unknown>([["createdAt", 1]]));
  full.getMap("cards").set("D", new Y.Map<unknown>([["createdAt", 2]]));
  full.getMap("boards").set("loose:refs", new Y.Map<unknown>());
  app.docs.replace(id, Y.encodeStateAsUpdate(full));
  const u = await join2(t, id, "editor", "e@x.tw");
  expect((await call("GET", "/api/workspaces", undefined, t)).workspaces[0]).toMatchObject({ split: false });
  expect((await call("POST", `/api/workspaces/${id}/split`, {}, u.token)).status).toBe(403);
  expect((await call("POST", `/api/workspaces/${id}/split`, {}, t)).status).toBe(200);
  expect((await call("GET", "/api/workspaces", undefined, t)).workspaces[0]).toMatchObject({ split: true, schema: 2 });
  expect(app.docs.load(`${id}/u/${me}`).getMap("cards").has("D")).toBe(true);
  expect(app.docs.load(`${id}/u/${me}`).getMap("boards").has("loose:refs")).toBe(true);
  expect(app.docs.load(`${id}/s/C`).getMap("cards").has("C")).toBe(true);
  const parts = await call("GET", `/api/workspaces/${id}/parts`, undefined, u.token);
  expect(parts).toMatchObject({ split: true, boards: [{ id: "X", owner: me, role: "editor", everyone: "editor" }], shared: [{ id: "C", role: "editor" }] });
});

it("分享之後才建立的卡片文件：看得到白板的人馬上收到通知", async () => {
  const t = await setup();
  const { id } = await call("POST", "/api/workspaces", { name: "小組" }, t);
  const u = await join2(t, id, "editor", "e@x.tw");
  const a = connect(`${id}/b/X`, t);
  await until(() => a.p.isSynced);
  boardDoc(a.doc, "X", { cards: ["C"] });
  await until(() => !a.p.hasUnsyncedChanges);
  await call("PUT", `/api/workspaces/${id}/boards/X/share`, { members: { [u.user.id]: "editor" } }, t);
  const b = connect(`${id}/b/X`, u.token);
  await until(() => b.p.isSynced);
  const before = b.stateless.mock.calls.length;
  const c = connect(`${id}/s/C`, t);
  await until(() => c.p.isSynced);
  await until(() => b.stateless.mock.calls.length > before);
  expect((await call("GET", `/api/workspaces/${id}/parts`, undefined, u.token)).shared).toMatchObject([{ id: "C" }]);
});
