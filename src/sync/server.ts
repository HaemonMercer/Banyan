// 跟 Banyan 伺服器說話（帳號、工作區、成員），和這台裝置記得的伺服器與工作區清單。
import { isDemo } from "../demo/mode";
import { loadLocal, saveLocal } from "../ui/app-state";

/** 這一版 Banyan 的資料格式；伺服器的比較新就只能檢視。2：工作區拆成個人空間、白板、分享的東西 */
export const SCHEMA = 2;

export type Role = "owner" | "editor" | "viewer";
export const ROLE_NAMES: Record<Role, string> = { owner: "擁有者", editor: "編輯者", viewer: "檢視者" };

export interface Account {
  id: string;
  name: string;
  email: string;
  /** 伺服器的管理員，可以打開控制臺 */
  admin?: boolean;
}
export interface ServerInfo {
  /** 網址，例如 https://banyan.example */
  url: string;
  user: Account;
}

export interface LocalWs {
  kind: "local";
  name: string;
  /** IndexedDB 的名字，也是這個工作區在這台裝置的代號 */
  db: string;
  /** 歸檔的時間；沒歸檔就沒有 */
  archived?: number | null;
}
export interface RemoteWs {
  kind: "remote";
  db: string;
  id: string;
  name: string;
  role: Role;
  schema: number;
  server: string;
  archived?: number | null;
  /** 有幾個成員 */
  members?: number;
  /** 權限已經分開（個人的卡片庫與媒體庫、白板分享）；沒有是舊的工作區，大家看得到全部 */
  split?: boolean;
}
export type Ws = LocalWs | RemoteWs;

export interface Member extends Account {
  role: Role;
  color: string;
}
export interface Invite {
  id: string;
  role: Role;
  expiresAt: number;
}

export const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

// ---------- 登入權杖：桌面版存在系統的鑰匙圈，網頁版是 cookie ----------

const tokens = new Map<string, string>();
const invoke = async <T,>(cmd: string, args: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);

export async function tokenOf(server: string): Promise<string> {
  if (!isDesktop) return "";
  if (!tokens.has(server)) tokens.set(server, (await invoke<string | null>("token_get", { server })) ?? "");
  return tokens.get(server)!;
}
async function saveToken(server: string, token: string | null) {
  if (!isDesktop) return;
  if (token) {
    tokens.set(server, token);
    await invoke("token_set", { server, token });
  } else {
    tokens.delete(server);
    await invoke("token_delete", { server });
  }
}

// ---------- 請求 ----------

export class ApiError extends Error {
  /** 0：連不上 */
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function call<T>(server: string, method: string, path: string, body?: unknown): Promise<T> {
  const token = await tokenOf(server);
  const binary = body instanceof Uint8Array;
  let res: Response;
  try {
    res = await fetch(server + path, {
      method,
      credentials: "same-origin",
      headers: {
        ...(body === undefined ? {} : { "Content-Type": binary ? "application/octet-stream" : "application/json" }),
        ...(isDesktop ? { "X-Banyan-Client": "desktop" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : binary ? (body as BodyInit) : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "offline", "連不上伺服器");
  }
  const data = await res.json().catch(() => null);
  if (!data) throw new ApiError(0, "offline", "這個網址不是 Banyan 伺服器");
  if (!res.ok) throw new ApiError(res.status, data.error, data.message);
  return data as T;
}

/** 使用者打的網址 → 伺服器網址與邀請代碼 */
export function parseAddress(text: string): { server: string; invite?: string } {
  const t = text.trim();
  let u: URL;
  try {
    // 沒打 http(s)：本機用 http，其他用 https
    u = new URL(/^https?:\/\//i.test(t) ? t : `${/^(localhost|127\.0\.0\.1)([:/]|$)/i.test(t) ? "http" : "https"}://${t}`);
  } catch {
    throw new ApiError(0, "invalid", "網址不對");
  }
  if (u.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(u.hostname)) throw new ApiError(0, "invalid", "網址要用 https 開頭");
  return { server: u.origin, invite: /^\/i\/([\w-]+)$/.exec(u.pathname)?.[1] };
}

export interface Status {
  banyan: true;
  needsSetup: boolean;
  schema: number;
}
export async function serverStatus(server: string): Promise<Status> {
  const s = await call<Status>(server, "GET", "/api/status");
  if (!s.banyan) throw new ApiError(0, "offline", "這個網址不是 Banyan 伺服器");
  return s;
}

/** 這個網頁是不是由 Banyan 伺服器提供的 */
export const hostedStatus = () => (isDesktop ? Promise.resolve(null) : serverStatus(location.origin).catch(() => null));

// ---------- 這台裝置記得的東西 ----------

const SERVERS = "banyan.servers";
const REMOTES = "banyan.workspaces";
const LOCALS = "banyan.locals";
export const DELETED_LOCALS = "banyan.deletedLocals";
export const LOCAL_KEYS = [LOCALS, "banyan.defaultArchived"];
const DEFAULT_ARCHIVED = LOCAL_KEYS[1];
const DEFAULT_GONE = "banyan.defaultGone";
const CURRENT = "banyan.current";
const LAST_LOGIN = "banyan.lastLogin";
const lastWsKey = (server: string) => `banyan.lastWs:${server}`;

/** 上次登入的伺服器與 Email，登出後還記得 */
export const lastLogin = () => loadLocal<{ url: string; email: string } | null>(LAST_LOGIN, null);
/** 這個伺服器上次打開的工作區 */
export const lastWs = (server: string) => loadLocal(lastWsKey(server), "");

/** 試用版叫「試用工作區」，放示範內容（spec「網頁試用版」） */
export const DEFAULT_LOCAL: LocalWs = { kind: "local", name: isDemo ? "試用工作區" : "本機工作區", db: "banyan" };

const defaultLocal = (): LocalWs => {
  const archived = loadLocal<number | null>(DEFAULT_ARCHIVED, null);
  return archived ? { ...DEFAULT_LOCAL, archived } : DEFAULT_LOCAL;
};

export const servers = () => loadLocal<ServerInfo[]>(SERVERS, []);
export const remotes = () => loadLocal<RemoteWs[]>(REMOTES, []);
export const locals = (): LocalWs[] => [...(loadLocal(DEFAULT_GONE, false) ? [] : [defaultLocal()]), ...loadLocal<LocalWs[]>(LOCALS, [])];
export const allWs = (): Ws[] => [...remotes(), ...locals()];
export const currentWs = (): Ws => allWs().find((w) => w.db === loadLocal(CURRENT, "")) ?? anyLocal();
export function setCurrent(ws: Ws) {
  saveLocal(CURRENT, ws.db);
  if (ws.kind === "remote") saveLocal(lastWsKey(ws.server), ws.id);
}

export function addLocal(name: string): LocalWs {
  const ws: LocalWs = { kind: "local", name, db: `banyan-local-${crypto.randomUUID()}` };
  saveLocal(LOCALS, [...loadLocal<LocalWs[]>(LOCALS, []), ws]);
  return ws;
}

/** 歸檔或取消歸檔本機工作區 */
export function archiveLocal(ws: LocalWs, on: boolean): LocalWs {
  const archived = on ? Date.now() : null;
  if (ws.db === DEFAULT_LOCAL.db) saveLocal(DEFAULT_ARCHIVED, archived);
  else saveLocal(LOCALS, loadLocal<LocalWs[]>(LOCALS, []).map((w) => (w.db === ws.db ? { ...w, archived } : w)));
  return { ...ws, archived };
}

/** 一個沒歸檔的本機工作區；沒有就建立一個空白的 */
export const anyLocal = (): LocalWs => locals().find((w) => !w.archived) ?? addLocal(DEFAULT_LOCAL.name);

/** 這個工作區不見之後要打開的：同一個伺服器的優先，其次是其他的，都沒有就建立空白的 */
export const nextWs = (ws: Ws): Ws => otherWs(ws) ?? addLocal(DEFAULT_LOCAL.name);

/** 其他沒歸檔的工作區 */
export function otherWs(ws: Ws): Ws | undefined {
  const rest = allWs().filter((w) => w.db !== ws.db && !w.archived);
  const near = (w: Ws) => (ws.kind === "remote" ? w.kind === "remote" && w.server === ws.server : w.kind === "local");
  return rest.find(near) ?? rest[0];
}

export interface DeletedLocal extends LocalWs {
  deletedAt: number;
}
const KEEP_DELETED = 30 * 86400_000;
/** 刪掉還不到 30 天、可以復原的本機工作區 */
export const deletedLocals = () => loadLocal<DeletedLocal[]>(DELETED_LOCALS, []).filter((w) => Date.now() - w.deletedAt < KEEP_DELETED);

/** 刪除本機工作區：內容留 30 天 */
export function deleteLocal({ kind, name, db, archived }: LocalWs) {
  if (db === DEFAULT_LOCAL.db) saveLocal(DEFAULT_GONE, true);
  else saveLocal(LOCALS, loadLocal<LocalWs[]>(LOCALS, []).filter((w) => w.db !== db));
  saveLocal(DELETED_LOCALS, [...loadLocal<DeletedLocal[]>(DELETED_LOCALS, []).filter((w) => w.db !== db), { kind, name, db, archived, deletedAt: Date.now() }]);
}

export function undeleteLocal({ kind, name, db, archived }: LocalWs): LocalWs {
  const ws: LocalWs = { kind, name, db, archived };
  saveLocal(DELETED_LOCALS, loadLocal<DeletedLocal[]>(DELETED_LOCALS, []).filter((w) => w.db !== db));
  if (db === DEFAULT_LOCAL.db) localStorage.removeItem(DEFAULT_GONE);
  else saveLocal(LOCALS, [...loadLocal<LocalWs[]>(LOCALS, []).filter((w) => w.db !== db), ws]);
  return ws;
}

/** 永久刪掉超過 30 天的本機工作區 */
export async function purgeLocals() {
  const keep = deletedLocals();
  const old = loadLocal<DeletedLocal[]>(DELETED_LOCALS, []).filter((w) => !keep.some((k) => k.db === w.db));
  if (!old.length) return;
  saveLocal(DELETED_LOCALS, keep);
  for (const w of old) await forget(w);
}

export interface WsInfo {
  id: string;
  name: string;
  role: Role;
  schema: number;
  archived?: number | null;
  members?: number;
  deletedAt?: number;
  split?: boolean;
}
const toWs = (s: ServerInfo, w: WsInfo): RemoteWs => ({ kind: "remote", db: `banyan:${new URL(s.url).host}:${s.user.id}:${w.id}`, server: s.url, ...w });

const unsyncedKey = (db: string) => `banyan.unsynced.${db}`;
const firstKey = (db: string) => `banyan.hasCopy.${db}`;
/** 這台裝置還有沒送到伺服器的修改 */
export const hasUnsynced = (db: string) => loadLocal(unsyncedKey(db), false);
export const setUnsynced = (db: string, v: boolean) => (v ? saveLocal(unsyncedKey(db), true) : localStorage.removeItem(unsyncedKey(db)));
/** 這台裝置有沒有完整的副本（曾經同步完成過） */
export const hasCopy = (db: string) => loadLocal(firstKey(db), false);
export const setHasCopy = (db: string) => saveLocal(firstKey(db), true);

/** 忘掉一個工作區並刪掉這台裝置上的副本（要先關掉它） */
export async function forget(ws: Ws) {
  saveLocal(REMOTES, remotes().filter((w) => w.db !== ws.db));
  for (const k of [unsyncedKey(ws.db), firstKey(ws.db), `banyan.page:${ws.db}`, `banyan.recent:${ws.db}`]) localStorage.removeItem(k);
  await new Promise<void>((done) => {
    const r = indexedDB.deleteDatabase(ws.db);
    r.onsuccess = r.onerror = r.onblocked = () => done();
  });
  // 媒體庫的圖片檔
  indexedDB.deleteDatabase(`${ws.db}:media`);
  // 本地歷史
  indexedDB.deleteDatabase(`${ws.db}:history`);
  // 拆開的工作區的每一份文件
  indexedDB.deleteDatabase(`${ws.db}:parts`);
}

/** 向伺服器問最新的工作區清單。不在清單上的回傳在 gone（還沒刪掉副本） */
export async function refresh(server: ServerInfo): Promise<{ list: RemoteWs[]; deleted: WsInfo[]; gone: RemoteWs[] }> {
  const r = await call<{ workspaces: WsInfo[]; deleted: WsInfo[] }>(server.url, "GET", "/api/workspaces");
  const list = r.workspaces.map((w) => toWs(server, w));
  const before = remotes();
  const mine = before.filter((w) => w.server === server.url);
  const gone = mine.filter((w) => !list.some((x) => x.db === w.db));
  saveLocal(REMOTES, [...before.filter((w) => w.server !== server.url), ...list, ...gone.filter((g) => hasUnsynced(g.db))]);
  return { list, deleted: r.deleted, gone };
}

// ---------- 登入 ----------

/** 登入、建立帳號之後：記住伺服器與權杖 */
export async function signedIn(url: string, r: { user: Account; token?: string }): Promise<ServerInfo> {
  const before = servers().find((s) => s.url === url);
  // 換了帳號：原本帳號的工作區不能留在清單上
  // 還有沒送出的修改的留著，打開時會問要不要存到本機
  if (before && before.user.id !== r.user.id) for (const w of remotes().filter((w) => w.server === url && !hasUnsynced(w.db))) await forget(w);
  if (r.token) await saveToken(url, r.token);
  const info: ServerInfo = { url, user: { id: r.user.id, name: r.user.name, email: r.user.email, admin: !!r.user.admin } };
  saveLocal(SERVERS, [...servers().filter((s) => s.url !== url), info]);
  saveLocal(LAST_LOGIN, { url, email: r.user.email });
  return info;
}

/** 問伺服器現在的身分（可能剛變成管理員） */
export async function refreshAccount(s: ServerInfo) {
  const { user } = await call<{ user: Account }>(s.url, "GET", "/api/me");
  saveAccount(s.url, user);
}
export function saveAccount(url: string, user: Account) {
  saveLocal(SERVERS, servers().map((x) => (x.url === url ? { url, user } : x)));
  if (lastLogin()?.url === url) saveLocal(LAST_LOGIN, { url, email: user.email });
}

export async function signOut(url: string) {
  await call(url, "POST", "/api/logout", {}).catch(() => {});
  await saveToken(url, null).catch(() => {});
  saveLocal(SERVERS, servers().filter((s) => s.url !== url));
  for (const w of remotes().filter((w) => w.server === url)) await forget(w);
}

/** 新增工作區；state 是要上傳的內容 */
export async function createRemote(server: ServerInfo, name: string, state: Uint8Array): Promise<RemoteWs> {
  const w = await call<WsInfo>(server.url, "POST", `/api/workspaces?name=${encodeURIComponent(name)}`, state);
  const ws = toWs(server, w);
  saveLocal(REMOTES, [...remotes(), ws]);
  return ws;
}

export function rememberWs(server: ServerInfo, w: WsInfo): RemoteWs {
  const ws = toWs(server, w);
  saveLocal(REMOTES, [...remotes().filter((x) => x.db !== ws.db), ws]);
  return ws;
}
