// 同步：Hocuspocus 的設定。誰可以連、能不能改、在線成員的名字都在這裡把關。
import type { DatabaseSync } from "node:sqlite";
import { Server, type Connection } from "@hocuspocus/server";
import { cookieToken, hashToken, userOfToken } from "./auth.ts";
import type { Role } from "./db.ts";
import { MAX_WORKSPACE, type Docs } from "./docs.ts";

/** 資料格式的版本；改了格式就加一，舊版的 Banyan 會變成唯讀 */
export const SCHEMA = 1;
export const MAX_MESSAGE = 20 * 1024 * 1024;

interface Ctx {
  user: { id: string; name: string; color: string };
  session: string;
  /** 因為版本太舊或工作區太大而唯讀 */
  locked: boolean;
}

/** 桌面版（Tauri）的來源：只能用權杖登入，不看 cookie */
const DESKTOP_ORIGINS = ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"];

export const sameOrigin = (origin: string | null | undefined, host: string | null | undefined) => {
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
};

/** 開發中的桌面版（npm run tauri dev） */
const DEV_ORIGIN = "http://localhost:1420";
/** 是不是桌面版；開發中的只有架在本機的伺服器才收 */
export const desktopOrigin = (origin: string | undefined, host: string | undefined, publicUrl: string) =>
  !!origin && !sameOrigin(origin, host) && (DESKTOP_ORIGINS.includes(origin) || (origin === DEV_ORIGIN && new URL(publicUrl).hostname === "localhost"));

export interface SyncHooks {
  edited(ws: string): void;
  writeFailed(): void;
}

export function createSync(db: DatabaseSync, docs: Docs, hooks: SyncHooks) {
  const server = new Server<Ctx>({
    quiet: true,
    stopOnSignals: false,
    debounce: 3000,
    maxDebounce: 15000,
    websocketOptions: { maxPayload: MAX_MESSAGE },

    async onAuthenticate({ token, documentName, requestHeaders, connectionConfig }) {
      // token 是 JSON：t 是權杖（網頁版沒有，用 cookie），v 是資料格式版本
      let t: string | undefined;
      let v = 0;
      try {
        const j = JSON.parse(token);
        if (typeof j.t === "string" && j.t) t = j.t;
        if (typeof j.v === "number") v = j.v;
      } catch {
        throw new Error("unauthorized");
      }
      const origin = requestHeaders.get("origin");
      if (!t && sameOrigin(origin, requestHeaders.get("host"))) t = cookieToken(requestHeaders.get("cookie"));
      const user = userOfToken(db, t);
      if (!user || !t) throw new Error("unauthorized");
      const m = db
        .prepare("SELECT m.role, m.color, w.archived_at archived FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = ? AND m.user_id = ? AND w.deleted_at IS NULL")
        .get(documentName, user.id) as { role: Role; color: string; archived: number | null } | undefined;
      if (!m) throw new Error("forbidden");
      const locked = v < SCHEMA || docs.size(documentName) > MAX_WORKSPACE;
      connectionConfig.readOnly = m.role === "viewer" || !!m.archived || locked;
      return { user: { id: user.id, name: user.name, color: m.color }, session: hashToken(t), locked } satisfies Ctx;
    },

    async onLoadDocument({ documentName, document }) {
      docs.load(documentName, document);
    },

    async onChange({ documentName, update, document }) {
      try {
        docs.append(documentName, update);
        hooks.edited(documentName);
      } catch (e) {
        // 寫不進去（例如硬碟滿了）：斷線，讓各裝置知道還沒同步；之後會整份重寫
        console.error("寫入失敗", e);
        hooks.writeFailed();
        document.getConnections().forEach(drop);
      }
    },

    async onStoreDocument({ documentName, document }) {
      try {
        if (db.prepare("SELECT 1 FROM workspaces WHERE id = ?").get(documentName)) docs.compact(documentName, document);
      } catch (e) {
        hooks.writeFailed();
        throw e;
      }
    },

    async beforeHandleAwareness({ states, removedClients, context, awareness }) {
      if (!context?.user) return;
      // 只能回報自己的狀態；名字和顏色以帳號為準
      for (const [id, st] of states) {
        if (st?.user?.id !== context.user.id) states.delete(id);
        else st.user = context.user;
      }
      for (const id of removedClients) if (awareness.getStates().get(id)?.user?.id !== context.user.id) removedClients.delete(id);
    },
  });

  const connections = (): Connection<Ctx>[] => [...server.hocuspocus.documents.values()].flatMap((d) => d.getConnections() as Connection<Ctx>[]);

  /** 這個人現在能不能改：看角色和工作區有沒有歸檔 */
  const viewOnly = (ws: string, userId: string) => {
    const m = db.prepare("SELECT m.role, w.archived_at archived FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = ? AND m.user_id = ?").get(ws, userId) as { role: Role; archived: number | null } | undefined;
    return !m || m.role === "viewer" || !!m.archived;
  };

  return {
    server,
    /** 現在的每一條連線：誰、在哪個工作區 */
    online: () => connections().map((c) => ({ ws: c.document.name, user: c.context.user.id })),
    /** 角色改了或被移除：馬上生效 */
    memberChanged(ws: string, userId: string, role: Role | null) {
      for (const c of connections()) {
        if (c.document.name !== ws || c.context.user.id !== userId) continue;
        c.readOnly = viewOnly(ws, userId) || c.context.locked;
        c.sendStateless(JSON.stringify({ type: "access" }));
        if (!role) drop(c);
      }
    },
    /** 工作區歸檔或取消歸檔：馬上生效 */
    archiveChanged(ws: string) {
      for (const c of connections()) {
        if (c.document.name !== ws) continue;
        c.readOnly = viewOnly(ws, c.context.user.id) || c.context.locked;
        c.sendStateless(JSON.stringify({ type: "access" }));
      }
    },
    /** 改名字：在線狀態跟著換 */
    renamed(userId: string, name: string) {
      for (const c of connections()) if (c.context.user.id === userId) c.context.user.name = name;
    },
    /** 工作區被刪除 */
    closeWorkspace(ws: string) {
      for (const c of connections()) if (c.document.name === ws) drop(c);
    },
    /** 登出、改密碼 */
    closeSessions(match: (session: string, userId: string) => boolean) {
      for (const c of connections()) if (match(c.context.session, c.context.user.id)) drop(c);
    },
    /** AI 改了工作區（spec「伺服器的 MCP 第二批」設計圖 98e）：開著的人顯示提示和紫色外框 */
    aiActivity(ws: string, info: { batch: string; user: string; userName: string; client: string; cards: string[] }) {
      const msg = JSON.stringify({ type: "ai", ...info });
      for (const c of connections()) if (c.document.name === ws) c.sendStateless(msg);
    },
    /** 工作區改名、成員變動：通知在線的人重新讀 */
    notify(ws: string) {
      for (const c of connections()) if (c.document.name === ws) c.sendStateless(JSON.stringify({ type: "access" }));
    },
  };
}
export type Sync = ReturnType<typeof createSync>;

/** 連 WebSocket 一起關，對方才會重連（重連時再驗證一次） */
function drop(c: Connection) {
  c.close();
  try {
    c.webSocket.close(4403, "closed");
  } catch {
    /* 已經關了 */
  }
}
