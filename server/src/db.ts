// SQLite：帳號、工作區、成員、邀請，和每個工作區的 Yjs 文件（spec「伺服器的資料表與 API」）。
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Role = "owner" | "editor" | "viewer";
export const ROLES: Role[] = ["owner", "editor", "viewer"];

export interface User {
  id: string;
  name: string;
  email: string;
  admin: number;
}

export function openDb(dataDir: string): DatabaseSync {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, "banyan.sqlite"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
      admin INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS resets (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, schema INTEGER NOT NULL, created_at INTEGER NOT NULL, deleted_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS members (
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL, color TEXT NOT NULL, joined_at INTEGER NOT NULL,
      PRIMARY KEY (workspace_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS invites (
      id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      role TEXT NOT NULL, expires_at INTEGER NOT NULL,
      invited_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS doc_snapshots (
      workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE, state BLOB NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doc_updates (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, data BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS doc_updates_ws ON doc_updates (workspace_id, seq);
    -- 拆開的工作區（spec「權限：個人的卡片庫與媒體庫、白板分享」）：一份文件是一筆
    -- name 是「工作區/u/成員」「工作區/b/白板」「工作區/s/卡片、文件組件或媒體」
    CREATE TABLE IF NOT EXISTS units (
      name TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, key TEXT NOT NULL, owner_id TEXT NOT NULL,
      -- 白板才有：上層白板、跟不跟上層、整個工作區的權限（none、viewer、editor）
      parent TEXT, follow INTEGER NOT NULL DEFAULT 1, everyone TEXT NOT NULL DEFAULT 'none',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS units_ws ON units (workspace_id, kind);
    CREATE TABLE IF NOT EXISTS unit_members (
      name TEXT NOT NULL REFERENCES units(name) ON DELETE CASCADE,
      user_id TEXT NOT NULL, role TEXT NOT NULL,
      PRIMARY KEY (name, user_id)
    );
    -- 白板（或分享的卡片）用到哪些卡片、文件組件、媒體：判斷分享的東西誰看得到
    CREATE TABLE IF NOT EXISTS unit_refs (
      name TEXT NOT NULL REFERENCES units(name) ON DELETE CASCADE,
      ref TEXT NOT NULL,
      PRIMARY KEY (name, ref)
    );
    CREATE INDEX IF NOT EXISTS unit_refs_ref ON unit_refs (ref);
    CREATE TABLE IF NOT EXISTS unit_snapshots (
      name TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      state BLOB NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS unit_updates (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, data BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS unit_updates_name ON unit_updates (name, seq);
    -- 誰傳過這個媒體檔（同一個檔案的 id 一樣，可能有好幾個人）
    CREATE TABLE IF NOT EXISTS media_owners (
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      id TEXT NOT NULL, user_id TEXT NOT NULL,
      PRIMARY KEY (workspace_id, id, user_id)
    );
    -- 伺服器的 MCP（spec「伺服器的 MCP」）：Claude 註冊的 client、使用者的授權、權杖、呼叫紀錄
    CREATE TABLE IF NOT EXISTS oauth_clients (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth_codes (
      hash TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL, workspaces TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth_grants (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
      workspaces TEXT NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER,
      UNIQUE (user_id, client_id)
    );
    CREATE TABLE IF NOT EXISTS oauth_tokens (
      hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ai_calls (
      at INTEGER NOT NULL, user_id TEXT NOT NULL, grant_id TEXT NOT NULL, tool TEXT NOT NULL, workspace TEXT
    );
    CREATE INDEX IF NOT EXISTS ai_calls_at ON ai_calls (at);
    -- AI 的修改（spec「伺服器的 MCP 第二批」）：一批一列，內容（改到的卡片修改前後）是 JSON
    CREATE TABLE IF NOT EXISTS ai_batches (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      grant_id TEXT NOT NULL, user_id TEXT NOT NULL, client TEXT NOT NULL,
      at INTEGER NOT NULL, undone INTEGER, data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ai_batches_ws ON ai_batches (workspace_id, at);
  `);
  // 之後才加的欄位：舊的資料庫補上
  const cols = db.prepare("PRAGMA table_info(users)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "disabled")) db.exec("ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0");
  const wsCols = db.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[];
  if (!wsCols.some((c) => c.name === "archived_at")) db.exec("ALTER TABLE workspaces ADD COLUMN archived_at INTEGER");
  // 媒體庫的空間上限（位元組）；空的代表用伺服器的預設值
  if (!wsCols.some((c) => c.name === "media_quota")) db.exec("ALTER TABLE workspaces ADD COLUMN media_quota INTEGER");
  // 拆開的時間；空的是還沒拆（整個工作區一份文件，大家看得到全部）
  if (!wsCols.some((c) => c.name === "split_at")) db.exec("ALTER TABLE workspaces ADD COLUMN split_at INTEGER");
  // 擁有者關掉「成員可以用 AI」（spec「伺服器的 MCP」）
  if (!wsCols.some((c) => c.name === "ai_off")) db.exec("ALTER TABLE workspaces ADD COLUMN ai_off INTEGER NOT NULL DEFAULT 0");
  // 第二批：擁有者關掉「成員的 AI 可以修改」；授權裡可以修改的工作區
  if (!wsCols.some((c) => c.name === "ai_write_off")) db.exec("ALTER TABLE workspaces ADD COLUMN ai_write_off INTEGER NOT NULL DEFAULT 0");
  for (const t of ["oauth_grants", "oauth_codes"]) {
    const c = db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[];
    if (!c.some((x) => x.name === "writable")) db.exec(`ALTER TABLE ${t} ADD COLUMN writable TEXT NOT NULL DEFAULT '[]'`);
    // 第三批：可以刪除的工作區；舊的授權是空的，不會自動多出刪除
    if (!c.some((x) => x.name === "deletable")) db.exec(`ALTER TABLE ${t} ADD COLUMN deletable TEXT NOT NULL DEFAULT '[]'`);
  }
  return db;
}

/** 包成一個 transaction：中途出錯就全部取消 */
export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
