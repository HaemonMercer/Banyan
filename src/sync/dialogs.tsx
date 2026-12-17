// 工作區的對話框：新增、上傳、改名、刪除（設計圖 40c）、備份（設計圖 40d）；設定頁的成員名單。
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { ConfirmOpts } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { Popover } from "../ui/Menu";
import { Actions, Field, messageOf, Modal } from "./Modal";
import { ApiError, call, ROLE_NAMES, servers, type Invite, type Member, type RemoteWs, type Role, type ServerInfo, type WsInfo } from "./server";
import { usePeers } from "./ctx";
import type { Sync } from "./session";

/** 打一行字的對話框 */
export function NameDialog({ title, label, initial = "", note, body, confirm, placeholder, must, danger, onSubmit, onClose }: {
  title: string;
  label: string;
  initial?: string;
  body?: string;
  note?: string;
  confirm: string;
  placeholder?: string;
  /** 要打得一模一樣才能按 */
  must?: string;
  danger?: boolean;
  onSubmit(v: string): Promise<void>;
  onClose(): void;
}) {
  const [v, setV] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (must !== undefined && v.trim() !== must) return setError("名稱不一樣");
    setBusy(true);
    setError("");
    try {
      await onSubmit(v.trim());
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit}>
        {body && <div className="dialog-body">{body}</div>}
        <Field label={label} autoFocus required maxLength={must === undefined ? 300 : undefined} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} />
        {note && <div className="dialog-note">{note}</div>}
        {error && <div className="form-error">{error}</div>}
        <Actions onCancel={onClose} label={confirm} busy={busy} danger={danger} />
      </form>
    </Modal>
  );
}

const ROLE_ICONS = { owner: "people", editor: "text", viewer: "eye" } as const;

const onlineKey = (s: Sync) => s.peers.map((p) => p.user.id).join(",");

/** 設定頁右邊：邀請連結與成員名單（設計圖 44b） */
export function MembersPanel({ ws, server, sync, ask, onGone }: {
  ws: RemoteWs;
  server: ServerInfo;
  /** 正在打開的工作區才有，用來顯示誰在線上 */
  sync: Sync | null;
  ask(o: ConfirmOpts): Promise<boolean>;
  /** 角色變了、已經不是成員或有人被移除：重新載入工作區清單 */
  onGone(): void;
}) {
  const base = `/api/workspaces/${ws.id}`;
  const owner = ws.role === "owner";
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [role, setRole] = useState<Role>("editor");
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  /** 成員可以用 AI（spec「伺服器的 MCP」設計圖 97c） */
  const [ai, setAi] = useState<{ off: boolean; writeOff?: boolean; connected: number } | null>(null);
  const online = usePeers(sync, onlineKey).split(",");

  const load = useCallback(async () => {
    const [m, i] = await Promise.all([
      call<{ members: Member[]; ai?: { off: boolean; writeOff?: boolean; connected: number } }>(server.url, "GET", `${base}/members`),
      owner ? call<{ invites: Invite[] }>(server.url, "GET", `${base}/invites`) : { invites: [] },
    ]);
    setMembers(m.members);
    setAi(m.ai ?? null);
    setInvites(i.invites);
    setOffline(false);
  }, [server.url, base, owner]);
  const act = async (fn: () => Promise<unknown>) => {
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) setOffline(true);
      // 自己的權限變了，或工作區、成員已經不在
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
        onGone();
        void load().catch(() => {});
      }
      setError(messageOf(e));
    }
  };
  useEffect(() => void act(async () => {}), [load]);

  const copy = () =>
    act(async () => {
      let url = link;
      if (!url) {
        url = (await call<{ url: string }>(server.url, "POST", `${base}/invites`, { role })).url;
        setLink(url);
      }
      await navigator.clipboard.writeText(url).then(
        () => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        },
        () => {}, // 不能寫剪貼簿：連結已經顯示，可以自己選取複製
      );
    });
  const days = (t: number) => Math.max(1, Math.ceil((t - Date.now()) / 86400_000));
  if (offline) return <Offline onRetry={() => void act(async () => {})} />;
  if (!members) return error ? <div className="form-error">{error}</div> : null;
  return (
    <>
      {owner && (
        <div className="invite">
          <div className="field">
            <span>邀請連結</span>
            <div className="invite-row">
              <input className="invite-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="邀請連結" />
              <Popover
                align="right"
                button={(_, toggle) => (
                  <button className="btn select" onClick={toggle}>
                    {ROLE_NAMES[role]}
                    <Icon name="chevD" size={14} />
                  </button>
                )}
              >
                {(close) => (
                  <div className="menu-list">
                    {(["editor", "viewer"] as const).map((r) => (
                      <button
                        key={r}
                        onClick={() => {
                          close();
                          if (r !== role) setLink("");
                          setRole(r);
                        }}
                      >
                        {ROLE_NAMES[r]}
                        {r === role && <Icon name="check" size={16} />}
                      </button>
                    ))}
                  </div>
                )}
              </Popover>
              <button className="btn primary" onClick={copy}>
                {copied ? "已複製" : "複製"}
              </button>
            </div>
          </div>
          {invites.map((i) => (
            <div key={i.id} className="invite-item">
              {ROLE_NAMES[i.role]}・{days(i.expiresAt)} 天後到期
              <button
                className="link-btn danger"
                onClick={() =>
                  act(async () => {
                    await call(server.url, "DELETE", `${base}/invites/${i.id}`);
                    setLink("");
                  })
                }
              >
                作廢
              </button>
            </div>
          ))}
        </div>
      )}
      {ai && (
        <div className="ws-ai">
          <Icon name="sparkle" />
          <span className="set-row-text">
            <b>成員可以用 AI</b>
            <small>{owner ? `關掉後，所有成員的 AI 都讀不到這個工作區。現在有 ${ai.connected} 位成員連了 AI。` : "擁有者決定成員能不能用 AI"}</small>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={!ai.off}
            aria-label="成員可以用 AI"
            disabled={!owner}
            className={`db-switch${ai.off ? "" : " on"}`}
            onClick={() => act(() => call(server.url, "PATCH", base, { aiOff: !ai.off }))}
          />
        </div>
      )}
      {ai && (
        // 成員的 AI 可以修改（spec「伺服器的 MCP 第二批」設計圖 98c）：「成員可以用 AI」關掉時一起變灰
        <div className={`ws-ai${ai.off ? " dim" : ""}`}>
          <Icon name="pencil" />
          <span className="set-row-text">
            <b>成員的 AI 可以修改</b>
            <small>{owner ? "關掉後，成員的 AI 只能讀。擁有者自己的 AI 不受影響。" : "擁有者決定成員的 AI 能不能修改"}</small>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={!ai.off && !ai.writeOff}
            aria-label="成員的 AI 可以修改"
            disabled={!owner || ai.off}
            className={`db-switch${!ai.off && !ai.writeOff ? " on" : ""}`}
            onClick={() => act(() => call(server.url, "PATCH", base, { aiWriteOff: !ai.writeOff }))}
          />
        </div>
      )}
      {error && <div className="form-error">{error}</div>}
      <div className="set-label">
        成員<small>{members.length}</small>
      </div>
      <ul className="member-list">
        {members.map((m) => {
          const me = m.id === server.user.id;
          return (
            <li key={m.id}>
              <span className={`avatar big${sync && (me || online.includes(m.id)) ? " online" : ""}`} style={{ background: m.color }}>
                {[...m.name][0]}
              </span>
              <span className="member-name">
                <b>
                  {m.name}
                  {me && "（你）"}
                </b>
                <small>{m.email}</small>
              </span>
              {owner ? (
                <Popover
                  align="right"
                  button={(_, toggle) => (
                    <button className="member-role" onClick={toggle}>
                      {ROLE_NAMES[m.role]}
                      <Icon name="chevD" size={14} />
                    </button>
                  )}
                >
                  {(close) => (
                    <div className="menu-list member-menu">
                      {(["owner", "editor", "viewer"] as const).map((r) => (
                        <button
                          key={r}
                          onClick={() => {
                            close();
                            if (r !== m.role) void act(() => call(server.url, "PATCH", `${base}/members/${m.id}`, { role: r }).then(() => me && onGone()));
                          }}
                        >
                          <span>
                            <Icon name={ROLE_ICONS[r]} size={16} />
                            {ROLE_NAMES[r]}
                          </span>
                          {r === m.role && <Icon name="check" size={16} />}
                        </button>
                      ))}
                      {!me && (
                        <>
                          <div className="menu-sep" />
                          <button
                            className="danger"
                            onClick={async () => {
                              close();
                              if (await ask({ title: `移除${m.name}？`, body: ws.split ? "對方會馬上失去這個工作區。他建立、有分享出去的白板會轉給工作區的擁有者，權限照舊。" : "對方會馬上失去這個工作區。", confirmLabel: "移除", danger: true }))
                                void act(() => call(server.url, "DELETE", `${base}/members/${m.id}`).then(onGone));
                            }}
                          >
                            <span>
                              <Icon name="trash" size={16} />
                              移除
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </Popover>
              ) : (
                <span className="member-role">{ROLE_NAMES[m.role]}</span>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function Offline({ onRetry }: { onRetry(): void }) {
  return (
    <div className="set-offline">
      連不上伺服器
      <button className="btn" onClick={onRetry}>
        重試
      </button>
    </div>
  );
}

interface Backup {
  date: string;
  cards: number;
}

export function BackupsDialog({ ws, server, onRestored, onClose }: { ws: RemoteWs; server: ServerInfo; onRestored(w: WsInfo): void; onClose(): void }) {
  const [list, setList] = useState<Backup[] | null>(null);
  const [pick, setPick] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    call<{ backups: Backup[] }>(server.url, "GET", `/api/workspaces/${ws.id}/backups`).then((r) => setList(r.backups), (e) => setError(messageOf(e)));
  }, [ws.id, server.url]);
  const when = (b: Backup) => {
    const [, m, d] = b.date.split("-").map(Number);
    return `${m}月${d}日`;
  };
  return (
    <Modal title="還原備份" onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            onRestored(await call<WsInfo>(server.url, "POST", `/api/workspaces/${ws.id}/backups/${pick}/restore`, {}));
          } catch (err) {
            setError(messageOf(err));
            setBusy(false);
          }
        }}
      >
        <div className="backup-list">
          {list?.map((b) => (
            <button type="button" key={b.date} className={b.date === pick ? "on" : ""} onClick={() => setPick(b.date)}>
              {when(b)}
              <small>{b.cards} 張卡片</small>
            </button>
          ))}
          {list && !list.length && <div className="dialog-note">還沒有備份</div>}
        </div>
        <div className="dialog-note">會建立一個新的工作區，原本的不變。</div>
        {error && <div className="form-error">{error}</div>}
        <Actions onCancel={onClose} label="還原" busy={busy || !pick} />
      </form>
    </Modal>
  );
}

export const serverOf = (ws: RemoteWs) => servers().find((s) => s.url === ws.server);
