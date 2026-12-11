// 用戶頁（設計圖 42c、42d）：身分、工作區角色、停用帳號。
import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Popover, Tip } from "../ui/Menu";
import { Actions, Field, messageOf, Modal } from "../sync/Modal";
import { ApiError, ROLE_NAMES, type Role } from "../sync/server";
import { adminCall, type AdminUser } from "./types";

type Ws = { id: string; name: string };
const ROLES = Object.entries(ROLE_NAMES) as [Role, string][];

export function Users({ me, failed }: { me: string; failed(e: unknown): string }) {
  const [data, setData] = useState<{ users: AdminUser[]; workspaces: Ws[] } | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  /** 要給新用戶的連結 */
  const [link, setLink] = useState<{ title: string; name: string; url: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await adminCall("GET", "users"));
    } catch (e) {
      setError(failed(e));
    }
  }, [failed]);
  useEffect(() => {
    void load();
    const t = setInterval(() => !document.hidden && void load(), 15_000);
    return () => clearInterval(t);
  }, [load]);

  const act = async (method: string, path: string, body?: unknown) => {
    setError("");
    setBusy(true);
    try {
      await adminCall(method, path, body);
    } catch (e) {
      setError(failed(e));
    }
    await load();
    setBusy(false);
  };

  const newLink = async (u: AdminUser) => {
    setError("");
    try {
      const { url } = await adminCall<{ url: string }>("POST", `users/${u.id}/link`, {});
      setLink({ title: "設定密碼的連結", name: u.name, url });
    } catch (e) {
      setError(failed(e));
      await load();
    }
  };

  const q = query.trim().toLowerCase();
  const list = data?.users.filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(q)) ?? [];
  const user = data?.users.find((u) => u.id === selected);
  return (
    <div className={`users${user ? " with-panel" : ""}`}>
      <div className="users-list">
        <div className="users-head">
          <h1>用戶</h1>
          {data && <small>{data.users.length}</small>}
          <span className="grow" />
          <input type="search" placeholder="搜尋" aria-label="搜尋名字或 Email" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="btn primary" disabled={!data} onClick={() => setAdding(true)}>
            新增用戶
          </button>
        </div>
        {error && !user && <div className="form-error">{error}</div>}
        {data && (list.length ? (
          <div className="admin-card user-table">
            <div className="user-th"><span className="grow">名字</span><span>身分</span><span>工作區</span></div>
            {list.map((u) => (
              <button key={u.id} className={`user-row${u.id === selected ? " on" : ""}${u.disabled ? " disabled" : ""}`} aria-pressed={u.id === selected} onClick={() => (setSelected(u.id), setError(""))}>
                <Face u={u} />
                <UserName u={u} me={me} />
                <span>{u.disabled ? "已停用" : u.pending ? <em className="warn">還沒設定密碼</em> : u.admin ? <b>管理員</b> : "一般"}</span>
                <span>{u.workspaces.length}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="admin-card admin-none">找不到</div>
        ))}
      </div>
      {user && data && <UserPanel key={user.id} u={user} me={me} all={data.workspaces} error={error} busy={busy} act={act} onClose={() => setSelected("")} onLink={() => void newLink(user)} />}
      {adding && data && (
        <NewUserDialog
          workspaces={data.workspaces}
          onClose={() => setAdding(false)}
          onAdded={(id, name, url) => {
            setAdding(false);
            setQuery("");
            setError("");
            setSelected(id);
            setLink({ title: `已新增${name}`, name, url });
            void load();
          }}
        />
      )}
      {link && <LinkDialog {...link} onClose={() => setLink(null)} />}
    </div>
  );
}

const Face = ({ u, big }: { u: AdminUser; big?: boolean }) => (
  <span className={`avatar ${big ? "huge" : "big"}${u.online ? " online" : ""}`} style={{ background: u.disabled ? "#c9c8c4" : u.color }}>
    {[...u.name][0]}
  </span>
);
const UserName = ({ u, me }: { u: AdminUser; me: string }) => (
  <span className="member-name">
    <b>{u.name}{u.id === me && "（你）"}</b>
    <small>{u.email}</small>
  </span>
);

/** 下拉選單 */
function Pick<T extends string>({ value, options, onChange, disabled, label }: { value: T; options: [T, string][]; onChange(v: T): void; disabled?: boolean; label: string }) {
  const text = options.find(([v]) => v === value)?.[1] ?? "";
  return (
    <Popover
      className="pick"
      button={(open, toggle) => (
        <button type="button" className="pick-btn" disabled={disabled} aria-haspopup="menu" aria-expanded={open} aria-label={`${label}：${text}`} onClick={toggle}>
          <span>{text}</span>
          {!disabled && <Icon name="chevD" size={14} />}
        </button>
      )}
    >
      {(close) => (
        <div className="menu-list" role="menu">
          {options.map(([v, t]) => (
            <button type="button" key={v} role="menuitemradio" aria-checked={v === value} className={v === value ? "on" : ""} onClick={() => (close(), v !== value && onChange(v))}>
              {t}
              {v === value && <Icon name="check" size={16} />}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}

function UserPanel({ u, me, all, error, busy, act, onClose, onLink }: {
  u: AdminUser;
  me: string;
  all: Ws[];
  error: string;
  busy: boolean;
  act(method: string, path: string, body?: unknown): Promise<void>;
  onClose(): void;
  onLink(): void;
}) {
  const [ask, setAsk] = useState<"disable" | { remove: Ws } | null>(null);
  const [adding, setAdding] = useState(false);
  const self = u.id === me;
  const base = `users/${u.id}`;
  const rest = all.filter((w) => !u.workspaces.some((x) => x.id === w.id));
  const alone = u.workspaces.filter((w) => w.sole);
  return (
    <aside className="user-panel">
      <button className="icon-btn user-close" title="關閉" onClick={onClose}>
        <Icon name="x" size={16} />
      </button>
      <div className="user-title">
        <Face u={u} big />
        <UserName u={u} me={me} />
      </div>
      {error && <div className="form-error">{error}</div>}
      {u.pending && !u.disabled && (
        <div className="user-pending">
          <span className="warn">還沒設定密碼</span>
          <button className="btn small" onClick={onLink}>
            複製新的連結
          </button>
        </div>
      )}
      {u.disabled ? (
        <div className="user-off">已停用</div>
      ) : (
        <>
          <div className="user-label">身分</div>
          <Pick label="身分" value={u.admin ? "admin" : "user"} disabled={self || busy} options={[["admin", "管理員"], ["user", "一般"]]} onChange={(v) => void act("PATCH", base, { admin: v === "admin" })} />
        </>
      )}
      <div className="user-label">工作區</div>
      {u.workspaces.map((w) => {
        const pick = <Pick label={w.name} value={w.role} disabled={self || w.sole || busy} options={ROLES} onChange={(role) => void act("PUT", `${base}/workspaces/${w.id}`, { role })} />;
        return (
          <div key={w.id} className="user-ws">
            <span className="grow">{w.name}</span>
            {!self && w.sole ? <Tip label="至少要有一個擁有者">{pick}</Tip> : pick}
            {!self && !w.sole ? (
              <button className="icon-btn" title={`移出「${w.name}」`} disabled={busy} onClick={() => setAsk({ remove: w })}>
                <Icon name="x" size={16} />
              </button>
            ) : (
              <span className="user-gap" />
            )}
          </div>
        );
      })}
      {!self && rest.length > 0 && (
        <button className="link-btn user-add" onClick={() => setAdding(true)}>
          ＋ 加入工作區
        </button>
      )}
      {!self && (
        <div className="user-foot">
          {u.disabled ? (
            <button className="btn primary" disabled={busy} onClick={() => void act("PATCH", base, { disabled: false })}>
              恢復
            </button>
          ) : (
            <button className="btn user-stop" disabled={busy} onClick={() => setAsk("disable")}>
              停用帳號
            </button>
          )}
        </div>
      )}
      {ask && (
        <ConfirmDialog
          opts={
            ask === "disable"
              ? { title: `停用${u.name}？`, body: "會馬上登出，資料會留著，可以再恢復。", detail: alone.length ? `「${alone.map((w) => w.name).join("」「")}」會沒有擁有者。` : undefined, confirmLabel: "停用", danger: true }
              : { title: `把${u.name}移出「${ask.remove.name}」？`, body: "對方會馬上失去這個工作區。", confirmLabel: "移出", danger: true }
          }
          onClose={(ok) => {
            setAsk(null);
            if (!ok) return;
            if (ask === "disable") void act("PATCH", base, { disabled: true });
            else void act("DELETE", `${base}/workspaces/${ask.remove.id}`);
          }}
        />
      )}
      {adding && (
        <AddDialog
          list={rest}
          onClose={() => setAdding(false)}
          onAdd={(ws, role) => {
            setAdding(false);
            void act("PUT", `${base}/workspaces/${ws}`, { role });
          }}
        />
      )}
    </aside>
  );
}

function AddDialog({ list, onAdd, onClose }: { list: Ws[]; onAdd(ws: string, role: Role): void; onClose(): void }) {
  const [ws, setWs] = useState(list[0].id);
  const [role, setRole] = useState<Role>("editor");
  return (
    <Modal title="加入工作區" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onAdd(ws, role);
        }}
      >
        <div className="add-row">
          <Pick label="工作區" value={ws} options={list.map((w) => [w.id, w.name])} onChange={setWs} />
          <Pick label="角色" value={role} options={ROLES} onChange={(v) => setRole(v as Role)} />
        </div>
        <Actions onCancel={onClose} label="加入" />
      </form>
    </Modal>
  );
}

function NewUserDialog({ workspaces, onAdded, onClose }: { workspaces: Ws[]; onAdded(id: string, name: string, url: string): void; onClose(): void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [admin, setAdmin] = useState("user");
  const [ws, setWs] = useState("");
  const [role, setRole] = useState<Role>("editor");
  const [error, setError] = useState("");
  const [taken, setTaken] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="新增用戶" onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          setTaken(false);
          try {
            const r = await adminCall<{ id: string; url: string }>("POST", "users", { name, email, admin: admin === "admin", ...(ws ? { workspace: ws, role } : {}) });
            onAdded(r.id, name.trim(), r.url);
          } catch (err) {
            if (err instanceof ApiError && err.code === "email_taken") setTaken(true);
            else setError(messageOf(err));
            setBusy(false);
          }
        }}
      >
        <Field label="名字" autoFocus required maxLength={50} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        <Field label="Email" type="email" required maxLength={200} value={email} aria-invalid={taken} onChange={(e) => (setEmail(e.target.value), setTaken(false))} autoComplete="off" />
        {taken && <div className="form-error">這個 Email 已經有帳號</div>}
        <div className="field">
          <span>身分</span>
          <Pick label="身分" value={admin} options={[["admin", "管理員"], ["user", "一般"]]} onChange={setAdmin} />
        </div>
        {workspaces.length > 0 && (
          <div className="field">
            <span>工作區</span>
            <div className="add-row">
              <Pick label="工作區" value={ws} options={[["", "先不加入"], ...workspaces.map((w): [string, string] => [w.id, w.name])]} onChange={setWs} />
              {ws && <Pick label="角色" value={role} options={ROLES} onChange={(v) => setRole(v as Role)} />}
            </div>
          </div>
        )}
        {error && <div className="form-error">{error}</div>}
        <Actions onCancel={onClose} label="新增" busy={busy} />
      </form>
    </Modal>
  );
}

function LinkDialog({ title, name, url, onClose }: { title: string; name: string; url: string; onClose(): void }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(url).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => {}, // 不能寫剪貼簿：連結就在畫面上，可以自己選取
    );
  return (
    <Modal title={title} onClose={onClose}>
      <div className="dialog-body">把連結傳給{name}設定密碼，7 天內有效。</div>
      <div className="field">
        <div className="invite-row">
          <input className="invite-link" readOnly value={url} aria-label="設定密碼的連結" onFocus={(e) => e.currentTarget.select()} />
          <button className="btn primary" autoFocus onClick={copy}>
            {copied ? "已複製" : "複製"}
          </button>
        </div>
      </div>
      <div className="dialog-actions">
        <button className="btn" onClick={onClose}>
          完成
        </button>
      </div>
    </Modal>
  );
}
