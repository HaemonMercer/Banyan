// 設定頁：帳號、工作區（設計圖 44、44b、44c、44d）、AI（設計圖 97b）。
import { isDemo } from "../demo/mode";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ASK_DELETE_CARD, loadLocal, saveLocal, type ConfirmOpts } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { useLayout } from "../ui/layout";
import { MoreMenu, type MenuItem } from "../ui/Menu";
import { BackupsDialog, MembersPanel, NameDialog, Offline, serverOf } from "./dialogs";
import { Actions, Field, messageOf, Modal } from "./Modal";
import {
  ApiError, call, deletedLocals, forget, hasUnsynced, isDesktop, locals, refresh, refreshAccount, remotes, ROLE_NAMES, saveAccount, servers,
  type Account, type LocalWs, type RemoteWs, type ServerInfo, type Ws, type WsInfo,
} from "./server";
import type { Opened } from "./session";
import { AiTab } from "../ai/AiSettings";

export type SettingsTab = "account" | "workspaces" | "ai";

interface Props {
  tab: SettingsTab;
  onTab(t: SettingsTab): void;
  /** 變了就重新載入清單 */
  rev: number;
  /** 正在打開的工作區 */
  now: Opened | null;
  ask(o: ConfirmOpts): Promise<boolean>;
  say(msg: string): void;
  onClose(): void;
  onLogin(): void;
  onLogout(s: ServerInfo): void;
  onNew(): void;
  onOpen(w: Ws): void;
  onUpload(w: LocalWs): void;
  onArchive(w: Ws, on: boolean): void;
  onRemove(w: Ws): void;
  onLeave(w: RemoteWs): void;
  onUndelete(s: ServerInfo, w: WsInfo): void;
  onUndeleteLocal(w: LocalWs): void;
  onRestored(s: ServerInfo, w: WsInfo): void;
  onChanged(w: RemoteWs): void;
}

const host = (s: { url: string }) => new URL(s.url).host;

export function Settings(p: Props) {
  const narrow = useLayout() === "narrow";
  const nav = (t: SettingsTab, icon: "user" | "board" | "settings" | "sparkle", label: string) => (
    <button className={`side-nav${p.tab === t ? " on" : ""}`} aria-current={p.tab === t ? "page" : undefined} onClick={() => p.onTab(t)}>
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
  return (
    <div className={`settings${narrow ? " narrow" : ""}`}>
      <aside className="set-side">
        <button className="set-back" onClick={p.onClose}>
          <Icon name="chevL" size={16} />
          設定
        </button>
        <nav>
          {isDemo ? nav("account", "settings", "偏好") : nav("account", "user", "帳號")}
          {nav("workspaces", "board", "工作區")}
          {/* 伺服器的 MCP：試用版沒有伺服器 */}
          {!isDemo && nav("ai", "sparkle", "AI")}
        </nav>
      </aside>
      <main className="set-main">
        {p.tab === "account" ? <AccountTab {...p} /> : p.tab === "ai" ? <AiTab now={p.now} ask={p.ask} say={p.say} open={p.onOpen} close={p.onClose} /> : <WorkspacesTab {...p} narrow={narrow} />}
      </main>
    </div>
  );
}

// ---------- 帳號 ----------

/** 偏好（設計圖 80b）：存在這台裝置 */
function Prefs({ head = true }: { head?: boolean }) {
  const [ask, setAsk] = useState(() => loadLocal(ASK_DELETE_CARD, true));
  const flip = () => {
    saveLocal(ASK_DELETE_CARD, !ask);
    setAsk(!ask);
  };
  return (
    <>
      {head && <h2>偏好</h2>}
      <div className="set-card">
        <div className="set-pref">
          <span>
            <b>永久刪除卡片前先詢問</b>
            <small>關掉時直接刪除，可以用 ⌘Z 或通知上的「復原」還原。只影響這台裝置。</small>
          </span>
          <button type="button" role="switch" aria-checked={ask} aria-label="永久刪除卡片前先詢問" className={`db-switch${ask ? " on" : ""}`} onClick={flip} />
        </div>
      </div>
    </>
  );
}

function AccountTab({ now, say, onLogin, onLogout }: Props) {
  // 試用版沒有帳號，這一頁只放偏好
  if (isDemo)
    return (
      <div className="set-page">
        <h1>偏好</h1>
        <Prefs head={false} />
      </div>
    );
  const list = servers();
  const [url, setUrl] = useState(now?.ws.kind === "remote" ? now.ws.server : list[0]?.url);
  const server = list.find((s) => s.url === url) ?? list[0];
  if (!server)
    return (
      <div className="set-page">
        <h1>帳號</h1>
        <div className="set-card">
          <p>沒有登入伺服器，內容只存在這台裝置。</p>
          <button className="btn primary" onClick={onLogin}>
            登入
          </button>
        </div>
        <Prefs />
      </div>
    );
  return (
    <div className="set-page">
      <h1>
        帳號<small>{host(server)}</small>
      </h1>
      {list.length > 1 && (
        <div className="set-card set-list">
          {list.map((s) => (
            <Row key={s.url} on={s.url === server.url} icon={<span className="avatar big">{[...s.user.name][0]}</span>} title={host(s)} sub={s.user.name} onClick={() => setUrl(s.url)} />
          ))}
        </div>
      )}
      <AccountForm key={server.url} server={server} say={say} />
      <div className="set-actions">
        <button className="btn" onClick={() => onLogout(server)}>
          登出
        </button>
        {isDesktop && (
          <button className="btn" onClick={onLogin}>
            連接伺服器
          </button>
        )}
      </div>
      <Prefs />
    </div>
  );
}

function AccountForm({ server, say }: { server: ServerInfo; say(m: string): void }) {
  const [user, setUser] = useState(server.user);
  const [name, setName] = useState(server.user.name);
  const [nameError, setNameError] = useState("");
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [offline, setOffline] = useState(false);

  const load = async () => {
    try {
      await refreshAccount(server);
      const u = servers().find((s) => s.url === server.url)?.user;
      if (u) {
        setUser(u);
        setName((n) => (n === user.name ? u.name : n));
      }
      setOffline(false);
    } catch (e) {
      setOffline(e instanceof ApiError && e.status === 0);
    }
  };
  useEffect(() => void load(), []);

  const saved = (u: Account) => {
    saveAccount(server.url, u);
    setUser(u);
    say("已儲存");
  };
  const saveName = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNameError("");
    try {
      const { user: u } = await call<{ user: Account }>(server.url, "PATCH", "/api/me", { name });
      saved(u);
      setName(u.name);
    } catch (err) {
      setNameError(messageOf(err));
    }
    setBusy(false);
  };

  if (offline)
    return (
      <div className="set-card">
        <Offline onRetry={() => void load()} />
      </div>
    );
  return (
    <>
      <div className="set-card">
        <div className="set-me">
          <span className="avatar huge">{[...user.name][0]}</span>
          <span className="member-name">
            <b>{user.name}</b>
            <small>{user.email}</small>
          </span>
        </div>
        <form className="set-field" onSubmit={saveName}>
          <Field label="名字" required maxLength={50} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          <button className="btn" disabled={busy || !name.trim() || name.trim() === user.name}>
            儲存
          </button>
        </form>
        {nameError && <div className="form-error">{nameError}</div>}
        <div className="set-field">
          <Field label="Email" readOnly value={user.email} />
          <button className="btn" onClick={() => setChanging(true)}>
            更改
          </button>
        </div>
      </div>
      <h2>更改密碼</h2>
      <PasswordForm server={server} email={user.email} say={say} />
      {changing && (
        <EmailDialog
          server={server}
          email={user.email}
          onClose={() => setChanging(false)}
          onSaved={(u) => {
            setChanging(false);
            saved(u);
          }}
        />
      )}
    </>
  );
}

function PasswordForm({ server, email, say }: { server: ServerInfo; email: string; say(m: string): void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await call(server.url, "POST", "/api/me/password", { current, password: next });
      setCurrent("");
      setNext("");
      say("密碼改好了，其他裝置已登出");
    } catch (err) {
      setError(messageOf(err));
    }
    setBusy(false);
  };
  return (
    <form className="set-card" onSubmit={submit}>
      <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
      <Field label="目前的密碼" type="password" required value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
      <Field label="新密碼" type="password" required minLength={8} maxLength={200} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
      <div className="dialog-note">至少 8 個字。其他裝置會登出。</div>
      {error && <div className="form-error">{error}</div>}
      <div className="dialog-actions">
        <button className="btn primary" disabled={busy}>
          更改密碼
        </button>
      </div>
    </form>
  );
}

function EmailDialog({ server, email, onSaved, onClose }: { server: ServerInfo; email: string; onSaved(u: Account): void; onClose(): void }) {
  const [value, setValue] = useState(email);
  const [current, setCurrent] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onSaved((await call<{ user: Account }>(server.url, "PATCH", "/api/me", { email: value, current })).user);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };
  return (
    <Modal title="更改 Email" onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="新的 Email" type="email" required autoFocus maxLength={200} value={value} onChange={(e) => setValue(e.target.value)} autoComplete="email" />
        <Field label="目前的密碼" type="password" required value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
        {error && <div className="form-error">{error}</div>}
        <Actions onCancel={onClose} label="儲存" busy={busy} />
      </form>
    </Modal>
  );
}

// ---------- 工作區 ----------

function Row({ on, icon, title, sub, dim, action, onClick }: { on?: boolean; icon: ReactNode; title: string; sub?: string; dim?: boolean; action?: ReactNode; onClick?(): void }) {
  const body = (
    <>
      {icon}
      <span className="set-row-text">
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </span>
      {action}
    </>
  );
  const cls = `set-row${on ? " on" : ""}${dim ? " dim" : ""}`;
  return onClick ? (
    <button className={cls} aria-pressed={on} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

const KEEP = 30 * 86400_000;
const left = (deletedAt: number) => `還有 ${Math.max(1, Math.ceil((deletedAt + KEEP - Date.now()) / 86400_000))} 天可以復原`;

function WorkspacesTab(p: Props & { narrow: boolean }) {
  const { now, rev, narrow } = p;
  const [selected, setSelected] = useState(now?.ws.db ?? "");
  /** 窄視窗：正在看右邊 */
  const [showPanel, setShowPanel] = useState(false);
  const [deleted, setDeleted] = useState<{ server: ServerInfo; w: WsInfo }[]>([]);
  const [, redraw] = useState(0);

  const load = async () => {
    const out: typeof deleted = [];
    for (const server of servers()) {
      const r = await refresh(server).catch(() => null);
      out.push(...(r?.deleted ?? []).map((w) => ({ server, w })));
      for (const g of r?.gone ?? []) if (g.db !== now?.ws.db && !hasUnsynced(g.db)) await forget(g);
    }
    return out;
  };
  useEffect(() => {
    let alive = true;
    void load().then((out) => {
      if (!alive) return;
      setDeleted(out);
      redraw((n) => n + 1);
    });
    return () => void (alive = false);
  }, [rev]);

  const list = servers();
  const remote = remotes().filter((w) => list.some((s) => s.url === w.server));
  const local = locals();
  const all: Ws[] = [...remote, ...local];
  const ws = all.find((w) => w.db === selected) ?? all.find((w) => w.db === now?.ws.db) ?? all[0];
  const archived = all.filter((w) => w.archived);
  const gone = deletedLocals();
  const icon = (w: Ws | "local" | "remote") => <Icon name={w === "local" || (typeof w === "object" && w.kind === "local") ? "laptop" : "board"} />;
  const row = (w: Ws) => (
    <Row
      key={w.db}
      on={w.db === ws?.db && !(narrow && !showPanel)}
      dim={!!w.archived}
      icon={icon(w)}
      title={w.name}
      sub={w.kind === "remote" ? `${ROLE_NAMES[w.role]}${w.members ? `・${w.members} 人` : ""}` : undefined}
      onClick={() => (setSelected(w.db), setShowPanel(true))}
    />
  );
  const undo = (run: () => void) => (
    <button className="link-btn" onClick={run}>
      復原
    </button>
  );
  const mine = local.filter((w) => !w.archived);

  return (
    <div className="set-ws">
      {!(narrow && showPanel) && (
        <div className="set-ws-list">
          <div className="set-head">
            <h1>工作區</h1>
            {(list.length > 0 || isDemo) && (
              <button className="btn primary" onClick={p.onNew}>
                新增
              </button>
            )}
          </div>
          <div className="set-card set-list">
            {list.map((s) => (
              <div key={s.url}>
                <div className="menu-label">{host(s)}</div>
                {remote.filter((w) => w.server === s.url && !w.archived).map(row)}
              </div>
            ))}
            {mine.length > 0 && <div className="menu-label">這台裝置</div>}
            {mine.map(row)}
            {archived.length > 0 && (
              <>
                <div className="menu-sep" />
                <div className="menu-label">已歸檔</div>
                {archived.map(row)}
              </>
            )}
            {deleted.length + gone.length > 0 && (
              <>
                <div className="menu-sep" />
                <div className="menu-label">已刪除的工作區</div>
                {deleted.map(({ server, w }) => (
                  <Row key={w.id} dim icon={icon("remote")} title={w.name} sub={w.deletedAt ? left(w.deletedAt) : undefined} action={undo(() => p.onUndelete(server, w))} />
                ))}
                {gone.map((w) => (
                  <Row key={w.db} dim icon={icon("local")} title={w.name} sub={left(w.deletedAt)} action={undo(() => p.onUndeleteLocal(w))} />
                ))}
              </>
            )}
          </div>
        </div>
      )}
      {ws && !(narrow && !showPanel) && <WsPanel key={ws.db} {...p} ws={ws} onBack={narrow ? () => setShowPanel(false) : undefined} />}
    </div>
  );
}

function WsPanel(p: Props & { ws: Ws; onBack?(): void }) {
  const { ws, now } = p;
  const [dialog, setDialog] = useState<"rename" | "backups" | null>(null);
  const server = ws.kind === "remote" ? serverOf(ws) : undefined;
  const owner = ws.kind === "local" || ws.role === "owner";
  const close = () => setDialog(null);

  const archive: MenuItem = ws.archived
    ? { label: "取消歸檔", icon: "archive", onSelect: () => p.onArchive(ws, false) }
    : { label: "歸檔工作區", icon: "archive", onSelect: () => p.onArchive(ws, true) };
  const items: MenuItem[] = [
    ...(ws.kind === "local" && !isDemo ? [{ label: "上傳到伺服器", icon: "cloudUp" as const, onSelect: () => p.onUpload(ws) }] : []),
    ...(ws.kind === "remote" && owner ? [{ label: "還原備份", icon: "undo" as const, onSelect: () => setDialog("backups") }] : []),
    ...(ws.kind === "remote" ? [{ label: "離開工作區", icon: "out" as const, onSelect: () => p.onLeave(ws) }] : []),
    ...(owner ? [archive, { label: "刪除工作區", icon: "trash" as const, danger: true, onSelect: () => p.onRemove(ws) }] : []),
  ];
  const date = ws.archived ? new Date(ws.archived) : null;

  return (
    <section className="set-card set-panel">
      <div className="set-panel-head">
        {p.onBack && (
          <button className="icon-btn" title="返回" onClick={p.onBack}>
            <Icon name="chevL" size={16} />
          </button>
        )}
        <h2>{ws.name}</h2>
        {ws.kind === "remote" && owner && (
          <button className="icon-btn" title="重新命名" onClick={() => setDialog("rename")}>
            <Icon name="pencil" size={16} />
          </button>
        )}
        <span className="grow" />
        <MoreMenu title="工作區選項" items={items} />
      </div>
      {date && (
        <div className="set-archived">
          <Icon name="archive" size={16} />
          <span>
            {date.getMonth() + 1}月{date.getDate()}日歸檔，只能檢視
          </span>
          <button className="btn" onClick={() => p.onOpen(ws)}>
            打開
          </button>
          {owner && (
            <button className="btn" onClick={() => p.onArchive(ws, false)}>
              取消歸檔
            </button>
          )}
        </div>
      )}
      {ws.kind === "remote" && server && !ws.split && !ws.archived && <SplitBanner ws={ws} owner={owner} p={p} onBackups={() => setDialog("backups")} />}
      {ws.kind === "local" && (
        <>
          <p>{isDemo ? "只存在這個瀏覽器，清除瀏覽器資料就會不見。" : "只存在這台裝置。"}</p>
          {!isDemo && (
            <button className="btn" onClick={() => p.onUpload(ws)}>
              上傳到伺服器
            </button>
          )}
        </>
      )}
      {ws.kind === "remote" && server && (
        <MembersPanel key={ws.role} ws={ws} server={server} sync={now?.ws.db === ws.db ? now.sync : null} ask={p.ask} onGone={() => p.onChanged(ws)} />
      )}
      {ws.kind === "remote" && server && dialog === "rename" && (
        <NameDialog
          title="重新命名"
          label="工作區名稱"
          initial={ws.name}
          confirm="儲存"
          onClose={close}
          onSubmit={async (v) => {
            await call(server.url, "PATCH", `/api/workspaces/${ws.id}`, { name: v });
            close();
            p.onChanged(ws);
          }}
        />
      )}
      {ws.kind === "remote" && server && dialog === "backups" && <BackupsDialog ws={ws} server={server} onClose={close} onRestored={(w) => (close(), p.onRestored(server, w))} />}
    </section>
  );
}

/** 舊的工作區：大家看得到全部。擁有者按「開始」才改成個人空間＋分享的白板（spec「權限」的資料搬移） */
function SplitBanner({ ws, owner, p, onBackups }: { ws: RemoteWs; owner: boolean; p: Props; onBackups(): void }) {
  const [busy, setBusy] = useState(false);
  const start = async () => {
    const ok = await p.ask({
      title: "改成個人的卡片庫與媒體庫？",
      body: "白板、卡片、媒體會全部給你，白板設成「整個工作區可編輯」，大家看到的和現在一樣；之後新建的白板預設只有建立者看得到。沒放在白板上的卡片和媒體只有你看得到。這個動作不能復原，建議先下載備份。",
      confirmLabel: "開始",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await call(serverOf(ws)!.url, "POST", `/api/workspaces/${ws.id}/split`, {});
      p.say("已改成個人的卡片庫與媒體庫");
      p.onChanged(ws);
    } catch (e) {
      p.say(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="set-split">
      <Icon name="lock" size={16} />
      <span>
        <b>每個人的卡片庫和媒體庫還沒分開</b>
        <small>{owner ? "改了之後，每個成員有自己的卡片庫和媒體庫，白板由建立者決定分享給誰。" : "工作區的擁有者可以在這裡改成個人的卡片庫和媒體庫。"}</small>
      </span>
      {owner && (
        <>
          <button className="btn" onClick={onBackups}>
            備份
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void start()}>
            開始
          </button>
        </>
      )}
    </div>
  );
}
