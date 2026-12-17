// 分享白板（設計圖 96）：加入成員、整個工作區、有權限的人、子白板跟上層。
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useApp, useSnapshot } from "../ui/app-state";
import { Icon, type IconName } from "../ui/Icon";
import { Popover } from "../ui/Menu";
import { serverOf } from "./dialogs";
import { Modal } from "./Modal";
import { call, type Member, type RemoteWs } from "./server";
import type { BoardAccess, Sync } from "./session";

type Level = "none" | "viewer" | "editor";
const LEVEL_NAMES: Record<Level, string> = { none: "看不到", viewer: "可檢視", editor: "可編輯" };
const LEVEL_ICONS: Record<Level, IconName> = { none: "eyeOff", viewer: "eye", editor: "pencil" };

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const none = () => () => {};
/** 看得到的白板與分享設定，跟著伺服器給的清單重畫；本機、沒拆開的工作區是 undefined */
export function useAccessMap(sync: Sync | null): Map<string, BoardAccess> | undefined {
  const boards = useSyncExternalStore(sync?.subscribe ?? none, () => sync?.boards);
  return sync?.split ? boards : undefined;
}
export function useBoardAccess(sync: Sync | null, id: string): BoardAccess | undefined {
  return useAccessMap(sync)?.get(id);
}

/** 白板頁、左側欄：這個白板分享給誰（設計圖 96b） */
export function shareSummary(sync: Sync, a: BoardAccess, parentVisible: boolean): { icon: IconName; text: string } {
  if (a.follow && a.parent && parentVisible) return { icon: "jump", text: "跟上層" };
  if (a.role !== "owner") {
    const who = sync.members.get(a.owner)?.name ?? "以前的成員";
    return { icon: a.role === "editor" ? "pencil" : "eye", text: `${who}・${a.role === "editor" ? "可編輯" : "可檢視"}` };
  }
  if (a.everyone !== "none") return { icon: "globe", text: "整個工作區" };
  if (a.members.length) return { icon: "people", text: a.members.map((m) => sync.members.get(m.id)?.name ?? "以前的成員").join("、") };
  return { icon: "lock", text: "只有我" };
}

function LevelMenu({ value, levels, onPick, extra }: { value: Level; levels: Level[]; onPick(v: Level): void; extra?: (close: () => void) => ReactNode }) {
  return (
    <Popover
      align="right"
      button={(_, toggle) => (
        <button className="member-role" onClick={toggle}>
          {LEVEL_NAMES[value]}
          <Icon name="chevD" size={14} />
        </button>
      )}
    >
      {(close) => (
        <div className="menu-list member-menu">
          {levels.map((l) => (
            <button
              key={l}
              onClick={() => {
                close();
                if (l !== value) onPick(l);
              }}
            >
              <span>
                <Icon name={LEVEL_ICONS[l]} size={16} />
                {LEVEL_NAMES[l]}
              </span>
              {l === value && <Icon name="check" size={16} />}
            </button>
          ))}
          {extra?.(close)}
        </div>
      )}
    </Popover>
  );
}

export function ShareDialog({ ws, sync, boardId, onClose }: { ws: RemoteWs; sync: Sync; boardId: string; onClose(): void }) {
  const { confirm, store } = useApp();
  const snap = useSnapshot(store);
  const access = useBoardAccess(sync, boardId);
  const board = snap.boards[boardId];
  const parent = board?.parentId ? snap.boards[board.parentId] : undefined;
  const server = serverOf(ws);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState<"editor" | "viewer">(ws.role === "viewer" ? "viewer" : "editor");

  useEffect(() => {
    if (!server) return;
    call<{ members: Member[] }>(server.url, "GET", `/api/workspaces/${ws.id}/members`).then(
      (r) => setMembers(r.members),
      (e) => setError(messageOf(e)),
    );
  }, [server, ws.id]);

  const act = async (change: Parameters<Sync["share"]>[1]) => {
    setBusy(true);
    setError("");
    try {
      await sync.share(boardId, change);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  const byId = useMemo(() => new Map((members ?? []).map((m) => [m.id, m])), [members]);
  if (!access || !server) return null;
  const owner = access.role === "owner";
  const follows0 = !!parent && access.follow;
  // 跟上層：列出上層（一路往上找到自己設定的那層）的權限
  let shown = access;
  for (let b = access, n = 0; follows0 && b.follow && b.parent && n < 50; n++) {
    const up = sync.boards.get(b.parent);
    if (!up) break;
    shown = b = up;
  }
  const me = server.user.id;
  // 工作區的檢視者在白板上最多只能檢視：分享時選不到「可編輯」
  const capOf = (id: string): Level[] => (byId.get(id)?.role === "viewer" ? ["viewer"] : ["editor", "viewer"]);
  const listed = new Set([access.owner, ...shown.members.map((m) => m.id)]);
  const q = query.trim().toLowerCase();
  const matches = q ? (members ?? []).filter((m) => !listed.has(m.id) && (m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q))).slice(0, 6) : [];
  const title = board?.title || "未命名白板";
  const follows = follows0;
  const everyoneBig = shown.everyone === "editor";

  const transfer = async (id: string, close: () => void) => {
    close();
    const m = byId.get(id);
    if (await confirm({ title: `轉給${m?.name ?? "這位成員"}？`, body: "你會變成可編輯。", confirmLabel: "轉讓" })) await act({ owner: id });
  };

  return (
    <Modal title={`分享「${title}」`} wide onClose={onClose}>
      <div className="share-dialog">
        {parent && (
          <div className="share-follow">
            <Icon name="jump" size={16} />
            <span className="share-follow-text">
              <b>{follows ? `跟上層「${parent.title || "未命名白板"}」一樣` : "自己設定"}</b>
              <small>{follows ? "上層的權限改了，這裡跟著改" : "不跟上層的權限"}</small>
            </span>
            {owner && (
              <button className="btn small" disabled={busy} onClick={() => void act({ follow: !follows })}>
                {follows ? "自己設定" : "改回跟上層一樣"}
              </button>
            )}
          </div>
        )}
        {owner && !follows && (
          <form
            className="share-add"
            onSubmit={(e) => {
              e.preventDefault();
              const m = matches[0];
              if (!m) return;
              setQuery("");
              void act({ members: { [m.id]: capOf(m.id).includes(level) ? level : "viewer" } });
            }}
          >
            <div className="share-search">
              <input placeholder="輸入名字或 Email" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
              {matches.length > 0 && (
                <div className="menu-list share-matches">
                  {matches.map((m) => (
                    <button
                      type="button"
                      key={m.id}
                      onClick={() => {
                        setQuery("");
                        void act({ members: { [m.id]: capOf(m.id).includes(level) ? level : "viewer" } });
                      }}
                    >
                      <span className="avatar" style={{ background: m.color }}>
                        {[...m.name][0]}
                      </span>
                      <span className="member-name">
                        <b>{m.name}</b>
                        <small>{m.email}</small>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <LevelMenu value={level} levels={ws.role === "viewer" ? ["viewer"] : ["editor", "viewer"]} onPick={(l) => setLevel(l as "editor" | "viewer")} />
            <button className="btn primary" disabled={busy || !matches.length}>
              分享
            </button>
          </form>
        )}
        {error && <div className="form-error">{error}</div>}
        <ul className="member-list share-list">
          <li>
            <span className="avatar big share-everyone">
              <Icon name="people" size={16} />
            </span>
            <span className="member-name">
              <b>整個工作區</b>
              <small>{members ? `${ws.name}的 ${members.length} 位成員，之後加入的也算` : "之後加入的也算"}</small>
            </span>
            {owner && !follows ? (
              <LevelMenu value={access.everyone} levels={["none", "viewer", "editor"]} onPick={(l) => void act({ everyone: l })} />
            ) : (
              <span className="member-role">{LEVEL_NAMES[shown.everyone]}</span>
            )}
          </li>
          {[access.owner, ...shown.members.map((m) => m.id).filter((id) => id !== access.owner)].map((id) => {
            const m = byId.get(id);
            const isOwner = id === access.owner;
            const role = shown.members.find((x) => x.id === id)?.role ?? "viewer";
            return (
              <li key={id}>
                <span className="avatar big" style={{ background: m?.color ?? "#787774" }}>
                  {[...(m?.name ?? "?")][0]}
                </span>
                <span className="member-name">
                  <b>
                    {m?.name ?? "以前的成員"}
                    {id === me && "（你）"}
                  </b>
                  <small>{m?.email}</small>
                </span>
                {isOwner ? (
                  <span className="member-role">建立者</span>
                ) : owner && !follows ? (
                  <span className="share-role">
                    {everyoneBig && role === "viewer" && <small>（整個工作區已是可編輯）</small>}
                    <LevelMenu
                      value={role}
                      levels={capOf(id)}
                      onPick={(l) => void act({ members: { [id]: l as "editor" | "viewer" } })}
                      extra={(close) => (
                        <>
                          <button onClick={() => void transfer(id, close)}>
                            <span>
                              <Icon name="user" size={16} />
                              轉為建立者
                            </span>
                          </button>
                          <div className="menu-sep" />
                          <button
                            className="danger"
                            onClick={() => {
                              close();
                              void act({ members: { [id]: null } });
                            }}
                          >
                            <span>
                              <Icon name="minus" size={16} />
                              移除
                            </span>
                          </button>
                        </>
                      )}
                    />
                  </span>
                ) : (
                  <span className="member-role">{LEVEL_NAMES[role]}</span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="share-foot">
          <div>
            <Icon name="lock" size={14} />
            只有上面的人看得到這個白板，和放在上面的卡片、圖片。
          </div>
        </div>
      </div>
    </Modal>
  );
}
