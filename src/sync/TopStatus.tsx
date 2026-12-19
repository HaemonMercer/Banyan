// 導航列右邊：僅供檢視、在線成員的頭像、同步狀態（設計圖 40、40b、40e）。
import { useUploadCount, useUploadProgress } from "../media/hub";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useApp, useSnapshot } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { Tip } from "../ui/Menu";
import { usePeers, useSync, useSyncApi } from "./ctx";
import type { Peer, Sync } from "./session";
import { ShareDialog, useBoardAccess } from "./ShareDialog";

const MAX = 4;

type Face = Pick<Peer, "client" | "user" | "page">;
/** 每個帳號一個；開了很多視窗時，優先看白板的那個 */
const faces = (s: Sync) => {
  const out = new Map<string, Face>();
  for (const { client, user, page } of s.peers) if (!out.has(user.id) || (page?.kind === "board" && out.get(user.id)!.page?.kind !== "board")) out.set(user.id, { client, user, page });
  return JSON.stringify([...out.values()]);
};

export function TopStatus() {
  const { store, boardId } = useApp();
  const { ws, archive } = useSyncApi();
  const sync = useSync();
  const [sharing, setSharing] = useState(false);
  const access = useBoardAccess(sync, boardId);
  return (
    <>
      {ws.archived ? (
        <span className="view-only">
          <Icon name="archive" size={16} />
          已歸檔，僅供檢視
          {(ws.kind === "local" || ws.role === "owner") && (
            <button className="link-btn" onClick={() => archive(ws, false)}>
              取消歸檔
            </button>
          )}
        </span>
      ) : (
        store.readOnly && (
          <span className="view-only">
            <Icon name="eye" size={16} />
            僅供檢視
          </span>
        )
      )}
      {sync && <Avatars sync={sync} />}
      {/* 分享白板（設計圖 96）：拆開的工作區、看得到的白板才有 */}
      {sync && ws.kind === "remote" && access && (
        <button className="btn small share-btn" onClick={() => setSharing(true)}>
          <Icon name={access.shared ? "people" : "upload"} size={14} />
          分享
        </button>
      )}
      {sync && <Cloud sync={sync} />}
      {sharing && sync && ws.kind === "remote" && <ShareDialog ws={ws} sync={sync} boardId={boardId} onClose={() => setSharing(false)} />}
    </>
  );
}

function Avatars({ sync }: { sync: Sync }) {
  const { store, jumpTo } = useApp();
  const snap = useSnapshot(store);
  const list: Face[] = JSON.parse(usePeers(sync, faces) || "[]");
  if (!list.length) return null;
  const where = (p: Face["page"]) =>
    p?.kind === "board" ? snap.boards[p.id!]?.title || "未命名白板" : p?.kind === "cards" ? "卡片庫" : p?.kind === "graph" ? "關係圖" : p?.kind === "databases" ? "資料庫" : p?.kind === "calendar" ? "行事曆" : "白板";
  const rest = list.slice(MAX);
  return (
    <span className="avatars">
      {list.slice(0, MAX).map((p) => (
        <span key={p.user.id} className="tip-wrap">
          <button
            className="avatar"
            style={{ background: p.user.color }}
            aria-label={p.user.name}
            onClick={() => {
              const now = sync.peers.find((x) => x.client === p.client);
              if (now?.page) jumpTo(now.page.kind === "board" ? { kind: "board", id: now.page.id!, at: now.ptr ?? undefined } : { kind: now.page.kind as "boards" });
            }}
          >
            {[...p.user.name][0]}
          </button>
          <span className="tip two" role="tooltip">
            <b>{p.user.name}</b>
            <span>{where(p.page)}</span>
          </span>
        </span>
      ))}
      {rest.length > 0 && (
        <span className="tip-wrap">
          <span className="avatar more">+{rest.length}</span>
          <span className="tip two" role="tooltip">
            {rest.map((p) => (
              <b key={p.user.id}>{p.user.name}</b>
            ))}
          </span>
        </span>
      )}
    </span>
  );
}

const CLOUD = {
  synced: { icon: "cloudOk", label: "已同步" },
  syncing: { icon: "cloudUp", label: "同步中" },
  offline: { icon: "cloudOff", label: "離線，修改會在連線後同步" },
  auth: { icon: "cloudErr", label: "需要重新登入" },
} as const;

function Cloud({ sync }: { sync: Sync }) {
  const { login } = useSyncApi();
  const status = useSyncExternalStore(sync.subscribe, () => sync.status);
  // 同步中超過 1 秒才顯示
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (status !== "syncing") return;
    const t = setTimeout(() => setSlow(true), 1000);
    return () => clearTimeout(t);
  }, [status]);
  const uploads = useUploadCount();
  const progress = useUploadProgress();
  const base = CLOUD[status === "syncing" && !slow ? "synced" : status];
  // 圖片還在上傳：在同步狀態上顯示（spec「圖片檔存在哪裡、怎麼同步」）
  const c = uploads && (status === "synced" || status === "syncing") ? { icon: "cloudUp" as const, label: `正在上傳 ${uploads} 個檔案${progress !== null ? `・${Math.round(progress * 100)}%` : ""}` } : base;
  return (
    <Tip label={c.label}>
      {status === "auth" ? (
        <button className="icon-btn cloud auth" aria-label={c.label} onClick={login}>
          <Icon name={c.icon} />
        </button>
      ) : (
        <span className={`icon-btn cloud ${uploads && status === "synced" ? "syncing" : status}`} role="img" aria-label={c.label}>
          <Icon name={c.icon} />
        </span>
      )}
    </Tip>
  );
}
