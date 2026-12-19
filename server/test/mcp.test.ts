// 伺服器的 MCP（spec「伺服器的 MCP」第一批）：OAuth 連線、五個只讀的工具、權限。
// 讀資料的工具在 gen/ai.js，要先在專案最上層執行 npm run build:ai。
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import * as Y from "yjs";
import { createBanyan } from "../src/app.ts";

// @ts-expect-error 打包出來的 JS 沒有型別
const ai = await import("../gen/ai.js");

/** 假的書目查詢：只認得一個 DOI */
const crossref = async (u: string) => {
  if (decodeURIComponent(u).toLowerCase().includes("10.1000/neff"))
    return { ok: true, status: 200, text: JSON.stringify({ message: { DOI: "10.1000/neff", type: "journal-article", title: ["Self-compassion"], issued: { "date-parts": [[2003]] } } }) };
  return { ok: false, status: 404, text: "" };
};

let dir: string;
let app: ReturnType<typeof createBanyan>;
let base: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "banyan-mcp-"));
  app = createBanyan({ dataDir: dir, publicUrl: "http://localhost", fetcher: crossref });
  await new Promise<void>((r) => app.sync.server.httpServer.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.sync.server.httpServer.address() as { port: number }).port}`;
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

async function api(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(base + path, {
    method,
    headers: { Origin: "tauri://localhost", ...(body ? { "Content-Type": body instanceof Uint8Array ? "application/octet-stream" : "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body instanceof Uint8Array ? Buffer.from(body) : body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...((await res.json()) as any) };
}
const PW = "test-password";
const setup = async () => (await api("POST", "/api/setup", { code: app.setupCode, name: "林", email: "a@x.tw", password: PW })).token as string;

/** 做一個工作區：一張卡片、一個白板；hide 的話另一張卡片放在不給 AI 讀的白板上 */
/** 建立工作區。split 沒給：改回舊的工作區（大家看得到全部），測 AI 本身的功能；權限另外測 */
async function workspace(token: string, name: string, text: string, hide = false, split = false) {
  const s = new ai.Store(new Y.Doc());
  const A = ai.actions;
  const b = A.createBoard(s, "第二章");
  const card = A.createCard(s, `# ${text}\n\n明知會有壞處，還是自願延後。`);
  A.addItem(s, b, { type: "card", cardId: card, x: 0, y: 0, w: 200, h: 100 });
  let secret = "";
  if (hide) {
    const h = A.createBoard(s, "私人");
    secret = A.createCard(s, "# 秘密日記\n\n拖延的心得");
    A.addItem(s, h, { type: "card", cardId: secret, x: 0, y: 0, w: 200, h: 100 });
    A.setAiHidden(s, h, true);
  }
  const state = Y.encodeStateAsUpdate(s.doc);
  const ws = await api("POST", `/api/workspaces?name=${encodeURIComponent(name)}`, state, token);
  if (!split) {
    for (const t of ["unit_updates", "unit_snapshots", "units", "media_owners"]) app.db.prepare(`DELETE FROM ${t} WHERE workspace_id = ?`).run(ws.id);
    app.db.prepare("UPDATE workspaces SET split_at = NULL, schema = 1 WHERE id = ?").run(ws.id);
    app.docs.replace(ws.id, state);
  }
  return { id: ws.id as string, card, secret };
}

const verifier = "v".repeat(50);
const challenge = createHash("sha256").update(verifier).digest("base64url");
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

/** 走一遍 Claude 連線：註冊、同意（勾 workspaces）、換權杖 */
async function connect(user: string, workspaces: string[], writable: string[] = []) {
  const reg = await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT] }) })).json();
  const q = new URLSearchParams({ client_id: reg.client_id, redirect_uri: REDIRECT, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", state: "st", resource: "http://localhost/mcp" });
  const req = await api("GET", `/api/oauth/authorize?${q}`, undefined, user);
  const { redirect } = await api("POST", "/api/oauth/authorize", { query: q.toString(), allow: true, workspaces, writable }, user);
  const back = new URL(redirect);
  expect(back.searchParams.get("state")).toBe("st");
  const tok = await (
    await fetch(`${base}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code")!, client_id: reg.client_id, redirect_uri: REDIRECT, code_verifier: verifier }),
    })
  ).json();
  return { req, client: reg.client_id as string, access: tok.access_token as string, refresh: tok.refresh_token as string };
}

let rid = 0;
async function rpc(token: string, method: string, params?: object) {
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rid, method, params }),
  });
  return { status: res.status, headers: res.headers, body: res.status === 200 ? ((await res.json()) as any) : null };
}
const tool = async (token: string, name: string, args: object = {}) => {
  const r = (await rpc(token, "tools/call", { name, arguments: args })).body.result;
  return { error: !!r.isError, text: r.content[0].text as string };
};

it("說明文件：Claude 從這裡找到登入的網址", async () => {
  const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  expect(meta.authorization_endpoint).toBe("http://localhost/oauth/authorize");
  expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
  const res = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
  expect(res.resource).toBe("http://localhost/mcp");
  // 沒有權杖：401，告訴 Claude 去哪裡看
  const r = await rpc("nope", "initialize");
  expect(r.status).toBe(401);
  expect(r.headers.get("www-authenticate")).toContain('resource_metadata="http://localhost/.well-known/oauth-protected-resource/mcp"');
});

it("連線之後讀得到勾的工作區，沒勾的、不給讀的白板讀不到", async () => {
  const t = await setup();
  const a = await workspace(t, "我的研究", "拖延的定義", true);
  const b = await workspace(t, "購物", "拖延的清單");
  const c = await connect(t, [a.id]);
  // 同意畫面：列出工作區、幾個白板不給讀，預設不勾
  expect(c.req.client).toBe("Claude");
  expect(c.req.workspaces.map((w: any) => [w.name, w.hiddenBoards])).toEqual([["我的研究", 1], ["購物", 0]]);
  expect(c.req.checked).toEqual([]);

  const init = (await rpc(c.access, "initialize", { protocolVersion: "2025-06-18" })).body.result;
  expect(init.protocolVersion).toBe("2025-06-18");
  expect(init.serverInfo.name).toBe("banyan");
  const tools = (await rpc(c.access, "tools/list")).body.result.tools.map((x: any) => x.name);
  expect(tools).toEqual(["list_workspaces", "search", "read", "read_pdf", "links", "create_cards", "edit_card", "set_values", "add_references"]);

  const list = JSON.parse((await tool(c.access, "list_workspaces")).text);
  expect(list.workspaces).toEqual([{ id: a.id, name: "我的研究", role: "擁有者", members: 1, cards: 1, canEdit: false }]);

  const found = JSON.parse((await tool(c.access, "search", { query: "拖延" })).text);
  expect(found.results.map((h: any) => [h.id, h.workspace.name])).toEqual([[a.card, "我的研究"]]);

  const read = await tool(c.access, "read", { id: a.card });
  expect(read.text).toContain(`workspace: 我的研究（id: ${a.id}）`);
  expect(read.text).toContain("明知會有壞處");
  expect((await tool(c.access, "read", { id: a.secret })).error).toBe(true);
  expect((await tool(c.access, "read", { id: b.card })).error).toBe(true);
  expect((await tool(c.access, "search", { query: "", workspace: b.id })).text).toContain("沒有權限讀這個工作區");
  expect(JSON.parse((await tool(c.access, "links", { id: a.card })).text).card.id).toBe(a.card);
  // 檔案還沒上傳的 PDF
  expect((await tool(c.access, "read_pdf", { id: a.card })).text).toContain("沒有 PDF 附件");
  // 不認得的方法、通知
  expect((await rpc(c.access, "nope")).body.error.code).toBe(-32601);
  const note = await fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${c.access}` }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
  expect(note.status).toBe(202);
});

it("同意畫面的參數不對：不轉回去；取消：轉回去說使用者取消", async () => {
  const t = await setup();
  const a = await workspace(t, "我的研究", "拖延");
  expect((await api("GET", "/api/oauth/authorize?client_id=nope", undefined, t)).status).toBe(400);
  const reg = await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) })).json();
  const q = new URLSearchParams({ client_id: reg.client_id, redirect_uri: "https://evil.example/cb", response_type: "code", code_challenge: challenge, code_challenge_method: "S256" });
  expect((await api("GET", `/api/oauth/authorize?${q}`, undefined, t)).message).toContain("回呼網址不對");
  q.set("redirect_uri", REDIRECT);
  const no = await api("POST", "/api/oauth/authorize", { query: q.toString(), allow: false }, t);
  expect(new URL(no.redirect).searchParams.get("error")).toBe("access_denied");
  expect((await api("POST", "/api/oauth/authorize", { query: q.toString(), allow: true, workspaces: [] }, t)).status).toBe(400);
  // 回呼網址要是 HTTPS 或本機
  const bad = await fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ redirect_uris: ["http://evil.example/cb"] }) });
  expect(bad.status).toBe(400);
  // PKCE 不對換不到權杖
  const { redirect } = await api("POST", "/api/oauth/authorize", { query: q.toString(), allow: true, workspaces: [a.id] }, t);
  const res = await fetch(`${base}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: new URL(redirect).searchParams.get("code")!, client_id: reg.client_id, code_verifier: "w".repeat(50) }),
  });
  expect((await res.json()).error).toBe("invalid_grant");
});

it("更新權杖用一次就換新的；設定 › AI 可以改工作區、中斷連線", async () => {
  const t = await setup();
  const a = await workspace(t, "我的研究", "拖延的定義");
  const b = await workspace(t, "購物", "牛奶");
  const c = await connect(t, [a.id]);
  const refresh = async (token: string) =>
    (await fetch(`${base}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token, client_id: c.client }) })).json();
  const next = await refresh(c.refresh);
  expect(next.access_token).toBeTruthy();
  expect((await refresh(c.refresh)).error).toBe("invalid_grant");

  const conns = await api("GET", "/api/ai", undefined, t);
  expect(conns.url).toBe("http://localhost/mcp");
  expect(conns.grants).toHaveLength(1);
  expect(conns.grants[0]).toMatchObject({ name: "Claude", workspaces: [{ id: a.id, name: "我的研究" }] });
  expect(conns.grants[0].usedAt).toBeNull();
  await tool(next.access_token, "list_workspaces");
  expect((await api("GET", "/api/ai", undefined, t)).grants[0].usedAt).toBeGreaterThan(0);

  const id = conns.grants[0].id;
  await api("PATCH", `/api/ai/grants/${id}`, { workspaces: [b.id] }, t);
  expect(JSON.parse((await tool(next.access_token, "search", { query: "" })).text).results.every((h: any) => h.workspace.id === b.id)).toBe(true);
  await api("DELETE", `/api/ai/grants/${id}`, undefined, t);
  expect((await rpc(next.access_token, "tools/list")).status).toBe(401);
  expect((await refresh(next.refresh_token)).error).toBe("invalid_grant");
});

/** 註冊一個 AI 工具，回傳同意畫面的參數 */
async function register(redirect: string, name?: string) {
  const reg = await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect] }) })).json();
  return new URLSearchParams({ client_id: reg.client_id, redirect_uri: redirect, response_type: "code", code_challenge: challenge, code_challenge_method: "S256" });
}
const exchange = async (body: Record<string, string>) =>
  (await fetch(`${base}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) })).json();

it("其他 AI 工具：從回呼網址看出是哪家，認不出來的另外提醒", async () => {
  const t = await setup();
  const back = async (redirect: string) => (await api("GET", `/api/oauth/authorize?${await register(redirect, "Claude")}`, undefined, t)).back;
  expect((await back(REDIRECT)).company).toBe("Anthropic");
  expect(await back("https://chatgpt.com/connector_platform_oauth_redirect")).toEqual({ host: "chatgpt.com", local: false, company: "OpenAI" });
  expect((await back("https://oauth-redirect.googleusercontent.com/r/x")).company).toBe("Google");
  expect(await back("http://127.0.0.1:5000/callback")).toEqual({ host: "127.0.0.1", local: true, company: null });
  // 名字可以假冒，像的網址也不算
  for (const u of ["https://chatgpt.com.evil.example/cb", "https://claude.ai@evil.example/cb", "https://evil-chatgpt.com/cb", "https://x.googleusercontent.com/cb"]) expect((await back(u)).company).toBeNull();
  // 還沒登入時只看得到名字；沒報名字的是「AI 工具」
  expect(await api("GET", `/api/oauth/client?${await register(REDIRECT)}`)).toEqual({ status: 200, client: "AI 工具" });
  const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  expect(meta.authorization_response_iss_parameter_supported).toBe(true);
});

it("本機的工具：重新登入換了 port 還能用；路徑、主機、HTTPS 的 port 不同就不行", async () => {
  const t = await setup();
  const a = await workspace(t, "我的研究", "拖延");
  const q = await register("http://127.0.0.1:5000/callback", "Codex");
  const ask = (redirect: string) => (q.set("redirect_uri", redirect), api("GET", `/api/oauth/authorize?${q}`, undefined, t));
  expect((await ask("http://127.0.0.1:5000/other")).status).toBe(400);
  expect((await ask("http://localhost:6000/callback")).status).toBe(400);
  expect((await ask("https://127.0.0.1:5000/callback")).status).toBe(400);
  expect((await ask("http://127.0.0.1:6000/callback")).status).toBe(200);
  const { redirect } = await api("POST", "/api/oauth/authorize", { query: q.toString(), allow: true, workspaces: [a.id] }, t);
  const u = new URL(redirect);
  expect(u.host).toBe("127.0.0.1:6000");
  expect(u.searchParams.get("iss")).toBe("http://localhost");
  const tok = await exchange({ grant_type: "authorization_code", code: u.searchParams.get("code")!, client_id: q.get("client_id")!, redirect_uri: "http://127.0.0.1:6000/callback", code_verifier: verifier });
  expect(tok.access_token).toBeTruthy();

  const web = await register("https://chatgpt.com/cb");
  web.set("redirect_uri", "https://chatgpt.com:444/cb");
  expect((await api("GET", `/api/oauth/authorize?${web}`, undefined, t)).status).toBe(400);
});

it("Google 的更新權杖不換，到期時間往後延；撤銷之後不能再用", async () => {
  const t = await setup();
  const a = await workspace(t, "我的研究", "拖延");
  const q = await register("https://oauth-redirect.googleusercontent.com/r/x", "Gemini");
  const { redirect } = await api("POST", "/api/oauth/authorize", { query: q.toString(), allow: true, workspaces: [a.id] }, t);
  const client_id = q.get("client_id")!;
  const tok = await exchange({ grant_type: "authorization_code", code: new URL(redirect).searchParams.get("code")!, client_id, code_verifier: verifier });
  app.db.prepare("UPDATE oauth_tokens SET expires_at = ? WHERE kind = 'refresh'").run(Date.now() + 60_000);
  const again = () => exchange({ grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id });
  const one = await again();
  expect(one.refresh_token).toBe(tok.refresh_token);
  expect(one.access_token).not.toBe(tok.access_token);
  expect((app.db.prepare("SELECT expires_at e FROM oauth_tokens WHERE kind = 'refresh'").get() as { e: number }).e).toBeGreaterThan(Date.now() + 50 * 86400_000);
  expect((await again()).access_token).toBeTruthy();
  await api("DELETE", `/api/ai/grants/${(await api("GET", "/api/ai", undefined, t)).grants[0].id}`, undefined, t);
  expect((await again()).error).toBe("invalid_grant");
});

it("擁有者關掉「成員可以用 AI」：成員的 AI 讀不到；被移出工作區也一樣", async () => {
  const owner = await setup();
  const a = await workspace(owner, "論文小組", "拖延的定義");
  const { url } = await api("POST", `/api/workspaces/${a.id}/invites`, { role: "viewer" }, owner);
  const member = await api("POST", `/api/invites/${url.split("/i/")[1]}/accept`, { name: "陳", email: "b@x.tw", password: PW });
  const c = await connect(member.token, [a.id]);
  expect(JSON.parse((await tool(c.access, "search", { query: "拖延" })).text).total).toBe(1);
  expect((await api("GET", `/api/workspaces/${a.id}/members`, undefined, owner)).ai).toEqual({ off: false, writeOff: false, connected: 1 });

  // 只有擁有者可以關
  expect((await api("PATCH", `/api/workspaces/${a.id}`, { aiOff: true }, member.token)).status).toBe(403);
  await api("PATCH", `/api/workspaces/${a.id}`, { aiOff: true }, owner);
  expect((await tool(c.access, "search", { query: "拖延" })).text).toContain("沒有可以讀的工作區");
  // 同意畫面上變灰
  const reg = await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) })).json();
  const q = new URLSearchParams({ client_id: reg.client_id, redirect_uri: REDIRECT, response_type: "code", code_challenge: challenge, code_challenge_method: "S256" });
  expect((await api("GET", `/api/oauth/authorize?${q}`, undefined, member.token)).workspaces[0].off).toBe(true);
  // 擁有者自己不受影響
  const mine = await connect(owner, [a.id]);
  expect(JSON.parse((await tool(mine.access, "search", { query: "拖延" })).text).total).toBe(1);

  await api("PATCH", `/api/workspaces/${a.id}`, { aiOff: false }, owner);
  expect(JSON.parse((await tool(c.access, "search", { query: "拖延" })).text).total).toBe(1);
  await api("DELETE", `/api/workspaces/${a.id}/members/${member.user.id}`, undefined, owner);
  expect((await tool(c.access, "search", { query: "拖延" })).error).toBe(true);
});

it("正在編輯、還沒存進資料庫的修改也讀得到", async () => {
  const t = await setup();
  const a = await workspace(t, "我的研究", "拖延的定義");
  const c = await connect(t, [a.id]);
  // 模擬有人連著：同步伺服器的記憶體裡有新的卡片
  const live = await app.sync.server.hocuspocus.createDocument(a.id, {} as any, "", {} as any, {} as any);
  const s = new ai.Store(live);
  const fresh = ai.actions.createCard(s, "# 剛寫的筆記\n\n延展心智");
  expect(JSON.parse((await tool(c.access, "search", { query: "延展心智" })).text).results[0].id).toBe(fresh);
});

it("read_pdf：讀伺服器上的檔案，每頁標頁碼", async () => {
  const { readFileSync } = await import("node:fs");
  const t = await setup();
  const pdf = readFileSync(new URL("../../public/demo/banyan-guide.pdf", import.meta.url));
  const id = createHash("sha256").update(pdf).digest("hex");
  const s = new ai.Store(new Y.Doc());
  const card = ai.actions.createCard(s, "# 使用說明");
  ai.makeRefs(s, [card]);
  ai.addMedia(s, { id, kind: "pdf", name: "banyan-guide.pdf", mime: "application/pdf", size: pdf.length, w: 0, h: 0, createdAt: 1, createdBy: "", pages: 1 });
  ai.addAttachments(s, card, [id]);
  const ws = (await api("POST", `/api/workspaces?name=${encodeURIComponent("文獻")}`, Y.encodeStateAsUpdate(s.doc), t)).id as string;
  const c = await connect(t, [ws]);
  // 還沒上傳
  expect((await tool(c.access, "read_pdf", { id: card })).text).toContain("還沒傳到伺服器");
  const up = await fetch(`${base}/api/media/${ws}/${id}?type=application/pdf`, { method: "PUT", headers: { Origin: "tauri://localhost", "Content-Type": "application/octet-stream", Authorization: `Bearer ${t}` }, body: pdf });
  expect(up.status).toBe(200);
  const r = await tool(c.access, "read_pdf", { id: card });
  expect(r.error).toBe(false);
  expect(r.text).toContain("--- 第 1 頁 ---");
  expect(r.text).toContain("Banyan 快速");
});

// ---------- 第二批：寫入與還原 ----------

it("可以修改的工作區：新增卡片、改卡片、補文獻，改的是真正的工作區；沒開「可以修改」的只能讀", async () => {
  const t = await setup();
  const a = await workspace(t, "我的研究", "拖延的定義");
  const b = await workspace(t, "購物", "拖延的清單");
  const c = await connect(t, [a.id, b.id], [a.id]);
  expect(c.req.workspaces.map((w: any) => w.write)).toEqual([true, true]);
  const list = JSON.parse((await tool(c.access, "list_workspaces")).text).workspaces;
  expect(list.map((w: any) => [w.name, w.canEdit])).toEqual([["我的研究", true], ["購物", false]]);

  // 沒給工作區、沒開可以修改：不做
  expect((await tool(c.access, "create_cards", { cards: [{ markdown: "# x" }] })).text).toMatch(/要給 workspace/);
  expect((await tool(c.access, "create_cards", { workspace: b.id, cards: [{ markdown: "# x" }] })).text).toMatch(/沒有允許 AI 修改「購物」/);

  const made = await tool(c.access, "create_cards", { workspace: a.id, cards: [{ markdown: `# Hello World\n\n見 [@拖延的定義](card:${a.card})` }] });
  expect(made.error).toBe(false);
  const id = JSON.parse(made.text.split("\n").slice(1).join("\n")).created[0].id;
  // 存進了工作區（從資料庫重新讀也有）
  expect((await tool(c.access, "read", { id })).text).toContain(`[@拖延的定義](card:${a.card})`);
  expect((await tool(c.access, "edit_card", { workspace: a.id, id: a.card, replace: [{ old: "還是自願延後", new: "還是自願拖延" }] })).error).toBe(false);
  expect((await tool(c.access, "read", { id: a.card })).text).toContain("還是自願拖延");
  const refs = await tool(c.access, "add_references", { workspace: a.id, items: [{ identifier: "10.1000/neff" }] });
  expect(refs.text).toContain("Self-compassion");

  // 連續的修改算同一批
  const bs = await api("GET", `/api/workspaces/${a.id}/ai/batches`, undefined, t);
  expect(bs.batches).toHaveLength(1);
  expect(bs.batches[0]).toMatchObject({ text: "新增 1 張卡片、新增 1 篇文獻等", client: "Claude", userName: "林", mine: true, canUndo: true });
  // 設定 › AI 的「AI 的修改」那一列
  const s = await api("GET", "/api/ai", undefined, t);
  expect(s.changes).toMatchObject({ today: 1, latest: { wsName: "我的研究" } });
  expect(s.grants[0].workspaces.map((w: any) => [w.name, w.write])).toEqual([["我的研究", true], ["購物", false]]);
});

it("還原：整批還原回原樣；之後又有人改過先問；已經刪除的略過", async () => {
  const t = await setup();
  const a = await workspace(t, "我的研究", "拖延的定義");
  const c = await connect(t, [a.id], [a.id]);
  const before = (await tool(c.access, "read", { id: a.card })).text;
  await tool(c.access, "edit_card", { workspace: a.id, id: a.card, append: "AI 加的" });
  const made = await tool(c.access, "create_cards", { workspace: a.id, cards: [{ markdown: "# 新的" }] });
  const id = JSON.parse(made.text.split("\n").slice(1).join("\n")).created[0].id;
  const [batch] = (await api("GET", `/api/workspaces/${a.id}/ai/batches`, undefined, t)).batches;

  // 使用者後來在 Banyan 改了 AI 改過的卡片（直接改伺服器上的文件）
  const conn = await app.sync.server.hocuspocus.openDirectConnection(a.id, { user: { id: "x", name: "x", color: "" }, session: "", locked: false } as any);
  await conn.transact((d) => {
    const s = new ai.Store(d);
    ai.actions.setCardBody(s, a.card, "# 拖延的定義\n\n使用者後來改的");
  });
  await conn.disconnect();
  const ask = await api("POST", `/api/workspaces/${a.id}/ai/batches/${batch.id}/undo`, {}, t);
  expect(ask.later.map((x: any) => x.name)).toEqual(["拖延的定義"]);
  const done = await api("POST", `/api/workspaces/${a.id}/ai/batches/${batch.id}/undo`, { force: true }, t);
  expect(done.batch.undone).toBeTypeOf("number");
  // 內容回到原樣（修改時間是還原的時間）
  const noTime = (x: string) => x.replace(/^updated: .*$/m, "");
  expect(noTime((await tool(c.access, "read", { id: a.card })).text)).toBe(noTime(before));
  expect((await tool(c.access, "read", { id })).text).toMatch(/找不到/);
  // 還原過的那一批不再接下去：下一次修改是新的一批
  await tool(c.access, "edit_card", { workspace: a.id, id: a.card, append: "再一次" });
  expect((await api("GET", `/api/workspaces/${a.id}/ai/batches`, undefined, t)).batches).toHaveLength(2);
});

it("權限：檢視者、擁有者關掉修改，AI 只能讀；能還原的只有本人和擁有者", async () => {
  const owner = await setup();
  const a = await workspace(owner, "論文小組", "拖延的定義");
  const { url } = await api("POST", `/api/workspaces/${a.id}/invites`, { role: "editor" }, owner);
  const ed = (await api("POST", `/api/invites/${url.split("/i/")[1]}/accept`, { name: "陳", email: "b@x.tw", password: PW })).token as string;
  const c = await connect(ed, [a.id], [a.id]);
  expect((await tool(c.access, "edit_card", { workspace: a.id, id: a.card, append: "成員的 AI" })).error).toBe(false);
  const [batch] = (await api("GET", `/api/workspaces/${a.id}/ai/batches`, undefined, owner)).batches;
  expect(batch).toMatchObject({ userName: "陳", mine: false, canUndo: true });

  // 擁有者關掉「成員的 AI 可以修改」
  await api("PATCH", `/api/workspaces/${a.id}`, { aiWriteOff: true }, owner);
  expect((await tool(c.access, "edit_card", { workspace: a.id, id: a.card, append: "x" })).text).toMatch(/擁有者關掉了「成員的 AI 可以修改」/);
  expect((await api("GET", `/api/workspaces/${a.id}/members`, undefined, owner)).ai.writeOff).toBe(true);
  await api("PATCH", `/api/workspaces/${a.id}`, { aiWriteOff: false }, owner);

  // 另一個編輯者看得到這一批，但不能還原別人的
  const { url: u2 } = await api("POST", `/api/workspaces/${a.id}/invites`, { role: "editor" }, owner);
  const other = (await api("POST", `/api/invites/${u2.split("/i/")[1]}/accept`, { name: "王", email: "c@x.tw", password: PW })).token as string;
  const seen = (await api("GET", `/api/workspaces/${a.id}/ai/batches`, undefined, other)).batches;
  expect(seen[0]).toMatchObject({ userName: "陳", canUndo: false });
  expect((await api("POST", `/api/workspaces/${a.id}/ai/batches/${seen[0].id}/undo`, { force: true }, other)).status).toBe(403);

  // 變成檢視者：AI 只能讀
  const me = (await api("GET", "/api/me", undefined, ed)).user?.id ?? (await api("GET", `/api/workspaces/${a.id}/members`, undefined, owner)).members.find((m: any) => m.name === "陳").id;
  await api("PATCH", `/api/workspaces/${a.id}/members/${me}`, { role: "viewer" }, owner);
  expect((await tool(c.access, "edit_card", { workspace: a.id, id: a.card, append: "x" })).text).toMatch(/是檢視者/);
  // 擁有者可以還原成員的 AI 改的
  expect((await api("POST", `/api/workspaces/${a.id}/ai/batches/${seen[0].id}/undo`, { force: true }, owner)).batch.undone).toBeTypeOf("number");
});

it("拆開的工作區：AI 只讀、只改這個人看得到的；別人的 AI 修改紀錄看不到", async () => {
  const owner = await setup();
  const a = await workspace(owner, "論文小組", "拖延的定義", false, true);
  const { url } = await api("POST", `/api/workspaces/${a.id}/invites`, { role: "editor" }, owner);
  const ed = (await api("POST", `/api/invites/${url.split("/i/")[1]}/accept`, { name: "陳", email: "b@x.tw", password: PW })).token as string;
  const mine = await connect(owner, [a.id], [a.id]);
  const theirs = await connect(ed, [a.id], [a.id]);
  // 擁有者的卡片在他的個人空間：自己的 AI 找得到，成員的找不到
  expect(JSON.parse((await tool(mine.access, "search", { query: "拖延" })).text).total).toBe(1);
  expect(JSON.parse((await tool(theirs.access, "search", { query: "拖延" })).text).total).toBe(0);
  expect((await tool(theirs.access, "read", { id: a.card })).text).toMatch(/找不到/);
  expect((await tool(theirs.access, "edit_card", { workspace: a.id, id: a.card, append: "偷改" })).error).toBe(true);
  // 成員的 AI 新增的卡片放進成員自己的個人空間
  const made = await tool(theirs.access, "create_cards", { workspace: a.id, cards: [{ markdown: "# 成員的筆記" }] });
  expect(made.error).toBe(false);
  const id = JSON.parse(made.text.split("\n").slice(1).join("\n")).created[0].id;
  const me = (await api("GET", "/api/me", undefined, ed)).user.id;
  expect(app.docs.load(`${a.id}/u/${me}`).getMap("cards").has(id)).toBe(true);
  expect((await tool(mine.access, "read", { id })).text).toMatch(/找不到/);
  // AI 的修改紀錄：只看得到自己的
  expect((await api("GET", `/api/workspaces/${a.id}/ai/batches`, undefined, owner)).batches).toHaveLength(0);
  expect((await api("GET", `/api/workspaces/${a.id}/ai/batches`, undefined, ed)).batches).toHaveLength(1);
});
