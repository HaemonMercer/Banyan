// 同步：Hocuspocus 的設定。誰可以連、能不能改、在線成員的名字都在這裡把關。
import type { DatabaseSync } from "node:sqlite";
import { Server, type Connection } from "@hocuspocus/server";
import { cookieToken, hashToken, userOfToken } from "./auth.ts";
import type { Role } from "./db.ts";
import { isUnit, MAX_WORKSPACE, type Docs } from "./docs.ts";
import { parseUnit, type Permissions } from "./access.ts";

/** 資料格式的版本；改了格式就加一，舊版的 Banyan 會變成唯讀 */
export const SCHEMA = 1;
/** 拆開的工作區要這一版以上的 Banyan 才能打開 */
export const SPLIT_SCHEMA = 2;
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
/** 對外網址不是 localhost（例如 Tailscale 的 https）也收開發中的桌面版：只給本機測試用，要明確打開 */
const ALLOW_DEV = process.env.ALLOW_DEV_DESKTOP === "1";
/** 是不是桌面版；開發中的只有架在本機的伺服器（或 ALLOW_DEV_DESKTOP=1）才收 */
export const desktopOrigin = (origin: string | undefined, host: string | undefined, publicUrl: string) =>
  !!origin && !sameOrigin(origin, host) && (DESKTOP_ORIGINS.includes(origin) || (origin === DEV_ORIGIN && (ALLOW_DEV || new URL(publicUrl).hostname === "localhost")));

export interface SyncHooks {
  edited(ws: string): void;
  writeFailed(): void;
  /** 白板用到的東西或上層變了：誰看得到什麼可能跟著變 */
  accessChanged(ws: string): void;
}

export function createSync(db: DatabaseSync, docs: Docs, perms: Permissions, hooks: SyncHooks) {
  /** 文件所屬的工作區 */
  const wsOf = (name: string) => parseUnit(name)?.ws ?? name;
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
      if (isUnit(documentName)) {
        // 拆開的工作區：看這份文件的權限（spec「權限：個人的卡片庫與媒體庫、白板分享」）
        const role = perms.roleOf(documentName, user.id);
        if (!role) throw new Error("forbidden");
        const color = (db.prepare("SELECT color FROM members WHERE workspace_id = ? AND user_id = ?").get(wsOf(documentName), user.id) as { color: string }).color;
        // 卡片放上分享的白板後才建立的「分享的東西」：看得到白板的人要馬上知道有這一份
        if (perms.ensure(documentName, user.id) && parseUnit(documentName)?.kind === "s") hooks.accessChanged(wsOf(documentName));
        const locked = v < SPLIT_SCHEMA || docs.size(wsOf(documentName)) > MAX_WORKSPACE;
        connectionConfig.readOnly = role === "viewer" || locked;
        return { user: { id: user.id, name: user.name, color }, session: hashToken(t), locked } satisfies Ctx;
      }
      const m = db
        .prepare("SELECT m.role, m.color, w.archived_at archived, w.split_at split FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = ? AND m.user_id = ? AND w.deleted_at IS NULL")
        .get(documentName, user.id) as { role: Role; color: string; archived: number | null; split: number | null } | undefined;
      if (!m) throw new Error("forbidden");
      // 已經拆開的工作區，原本那一份只能看（舊版的 Banyan 看到的是拆開前的樣子）
      const locked = v < SCHEMA || docs.size(documentName) > MAX_WORKSPACE || !!m.split;
      connectionConfig.readOnly = m.role === "viewer" || !!m.archived || locked;
      return { user: { id: user.id, name: user.name, color: m.color }, session: hashToken(t), locked } satisfies Ctx;
    },

    async onLoadDocument({ documentName, document }) {
      docs.load(documentName, document);
    },

    async onChange({ documentName, update, document, context }) {
      try {
        docs.append(documentName, update);
        hooks.edited(wsOf(documentName));
        if (isUnit(documentName) && perms.noteChange(documentName, document, (context as Ctx | undefined)?.user?.id ?? null)) hooks.accessChanged(wsOf(documentName));
      } catch (e) {
        // 寫不進去（例如硬碟滿了）：斷線，讓各裝置知道還沒同步；之後會整份重寫
        console.error("寫入失敗", e);
        hooks.writeFailed();
        document.getConnections().forEach(drop);
      }
    },

    async onStoreDocument({ documentName, document }) {
      try {
        if (db.prepare("SELECT 1 FROM workspaces WHERE id = ?").get(wsOf(documentName))) docs.compact(documentName, document);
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

  /** 這個人現在對這份文件的權限；null 是不能再連 */
  const accessOf = (doc: string, userId: string): "editor" | "viewer" | null => {
    if (isUnit(doc)) return perms.roleOf(doc, userId);
    const m = db.prepare("SELECT m.role, w.archived_at archived, w.split_at split FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = ? AND m.user_id = ?").get(doc, userId) as { role: Role; archived: number | null; split: number | null } | undefined;
    if (!m) return null;
    return m.role === "viewer" || m.archived || m.split ? "viewer" : "editor";
  };
  /** 重新算這個工作區每一條連線的權限：沒權限的斷線、唯讀跟著改，並通知重新讀清單 */
  const recheck = (ws: string, only?: string) => {
    for (const c of connections()) {
      if (wsOf(c.document.name) !== ws || (only && c.context.user.id !== only)) continue;
      const a = accessOf(c.document.name, c.context.user.id);
      if (!a) {
        c.sendStateless(JSON.stringify({ type: "access" }));
        drop(c);
        continue;
      }
      c.readOnly = a === "viewer" || c.context.locked;
      c.sendStateless(JSON.stringify({ type: "access" }));
    }
  };

  return {
    server,
    /** 現在的每一條連線：誰、在哪個工作區 */
    online: () => connections().map((c) => ({ ws: wsOf(c.document.name), user: c.context.user.id, socket: c.webSocket as unknown })),
    /** 角色改了或被移除：馬上生效 */
    memberChanged(ws: string, userId: string, _role: Role | null) {
      recheck(ws, userId);
    },
    /** 工作區歸檔或取消歸檔：馬上生效 */
    archiveChanged(ws: string) {
      recheck(ws);
    },
    /** 白板分享改了、白板用到的東西變了：馬上生效 */
    accessChanged(ws: string) {
      recheck(ws);
    },
    /** 改名字：在線狀態跟著換 */
    renamed(userId: string, name: string) {
      for (const c of connections()) if (c.context.user.id === userId) c.context.user.name = name;
    },
    /** 工作區被刪除 */
    closeWorkspace(ws: string) {
      for (const c of connections()) if (wsOf(c.document.name) === ws) drop(c);
    },
    /** 登出、改密碼 */
    closeSessions(match: (session: string, userId: string) => boolean) {
      for (const c of connections()) if (match(c.context.session, c.context.user.id)) drop(c);
    },
    /** AI 改了工作區（spec「伺服器的 MCP 第二批」設計圖 98e）：開著的人顯示提示和紫色外框 */
    aiActivity(ws: string, info: { batch: string; user: string; userName: string; client: string; cards: string[]; items?: string[]; gone?: string }) {
      const msg = JSON.stringify({ type: "ai", ...info });
      // 拆開的工作區：每個視窗連好幾份文件，只送到個人空間那條（一個視窗收到一次）
      for (const c of connections()) if (c.document.name === ws || c.document.name.startsWith(`${ws}/u/`)) c.sendStateless(msg);
    },
    /** 誰正在編輯這個檔案（Word、PowerPoint）；沒有人是 null */
    editing(ws: string, media: string): string | null {
      for (const d of server.hocuspocus.documents.values()) {
        if (wsOf(d.name) !== ws) continue;
        for (const st of d.awareness.getStates().values()) if (st?.edit === media) return (st.user?.name as string) || "有人";
      }
      return null;
    },
    /** 工作區改名、成員變動：通知在線的人重新讀 */
    notify(ws: string) {
      for (const c of connections()) if (wsOf(c.document.name) === ws) c.sendStateless(JSON.stringify({ type: "access" }));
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
