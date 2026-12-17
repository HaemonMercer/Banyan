// 桌面版：接住 Rust 轉來的 MCP 訊息（src-tauri/src/mcp.rs），交給 handle，回覆送回去。
// App 打開工作區時用 setAiWorkspace 告訴這裡現在是哪一個；設定 › AI 用 useAiStatus 看連線。
import { useSyncExternalStore } from "react";
import pkg from "../../package.json";
import { mediaHub } from "../media/hub";
import type { Store } from "../store/doc";
import { handle } from "./mcp";
import { aiSettingOf, anyAiOn, subscribeAiSettings } from "./settings";

interface Current {
  store: Store;
  db: string;
  name: string;
}
interface Conn {
  /** AI 是誰（initialize 帶來的 clientInfo.name），還不知道是 null */
  client: string | null;
  /** 上一次呼叫工具時的工作區，換了要告訴 AI */
  lastDb: string | null;
}
export interface AiStatus {
  /** 正在接受連線 */
  listening: boolean;
  /** 打不開連線的原因 */
  error: string | null;
  conns: { conn: number; client: string | null }[];
  workspace: string | null;
}

let current: Current | null = null;
let started = false;
const conns = new Map<number, Conn>();
let status: AiStatus = { listening: false, error: null, conns: [], workspace: null };
const subs = new Set<() => void>();

function publish(patch: Partial<AiStatus> = {}) {
  status = { ...status, ...patch, conns: [...conns].map(([conn, c]) => ({ conn, client: c.client })), workspace: current?.name ?? null };
  for (const f of subs) f();
}

export function setAiWorkspace(store: Store, ws: { db: string; name: string }): () => void {
  const me = { store, db: ws.db, name: ws.name };
  current = me;
  publish();
  return () => {
    if (current === me) current = null;
    publish();
  };
}

export const useAiStatus = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => status,
  );

/** 從一則訊息看出 AI 是誰：initialize，或 Banyan 比 AI 晚打開時轉送程式補送的 banyan/hello */
function clientOf(line: string): string | null {
  try {
    const m = JSON.parse(line);
    if (m?.method === "initialize" || m?.method === "banyan/hello") return String(m.params?.clientInfo?.name ?? "") || null;
  } catch {
    /* 壞掉的訊息交給 handle 回錯誤 */
  }
  return null;
}

export async function startAiBridge() {
  if (started || !("__TAURI_INTERNALS__" in window)) return;
  started = true;
  const [{ listen }, { invoke }] = await Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/core")]);

  // 有任何一個工作區開啟才接受連線
  const sync = () =>
    invoke<boolean>("mcp_listen", { on: anyAiOn() }).then(
      (listening) => publish({ listening, error: null }),
      (e) => publish({ listening: false, error: String(e) }),
    );
  subscribeAiSettings(() => void sync());

  await listen<{ conn: number; open: boolean }>("mcp-conn", ({ payload }) => {
    if (payload.open) conns.set(payload.conn, { client: null, lastDb: null });
    else conns.delete(payload.conn);
    publish();
  });
  await listen<{ conn: number; line: string }>("mcp-request", async ({ payload }) => {
    const c = conns.get(payload.conn) ?? { client: null, lastDb: null };
    conns.set(payload.conn, c);
    const who = clientOf(payload.line);
    if (who && who !== c.client) {
      c.client = who;
      publish();
    }
    const cur = current;
    // 換了工作區：之前讀到的 id 不能再用
    let note: string | undefined;
    if (cur && /"tools\/call"/.test(payload.line)) {
      if (c.lastDb && c.lastDb !== cur.db) note = `注意：Banyan 換了工作區，現在是「${cur.name}」。之前讀到的 id 都不能再用，請重新 search。`;
      c.lastDb = cur.db;
    }
    const reply = await handle(
      {
        store: cur?.store ?? null,
        workspace: cur?.name ?? "",
        enabled: cur ? aiSettingOf(cur.db).on : false,
        version: pkg.version,
        blob: (id) => mediaHub()?.blobOf(id) ?? Promise.resolve(null),
        note,
      },
      payload.line,
    );
    if (reply) void invoke("mcp_reply", { conn: payload.conn, line: JSON.stringify(reply) }).catch(console.error);
  });
  await sync();
}
