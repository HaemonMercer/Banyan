import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseIcon, PencilIcon, PlusIcon, TrashIcon } from "../editor/icons";
import { confirmDialog } from "../ui/dialogs";
import { openPopovers } from "../ui/popover";
import { accountFor, accountLabel, explainAuthError, newAccountId, type GitAccount } from "./accounts";
import { errText, gitApi, pickFile, pickFolder } from "./api";
import { cloneName } from "./model";

/**
 * Banyan Git 的表單對話框外框（外觀是 `ui.css` 的 `.ui-dialog`）：portal 到 body、擋住所有事件，
 * Esc 在 window 捕捉階段關掉（開著選單時讓選單先關），關掉後焦點回到原本的元素。
 */
export function GitDialog(props: { title: string; wide?: boolean; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  const back = useRef<Element | null>(document.activeElement);
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || openPopovers()) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", onKey, true);
    const prev = back.current;
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (prev instanceof HTMLElement) prev.focus();
    };
  }, []);
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return createPortal(
    <div className="ui-dialog-backdrop gt-dialog-back" onPointerDown={(e) => e.target === e.currentTarget && props.onClose()} onKeyDown={stop} onCopy={stop} onPaste={stop}>
      <div className={`ui-dialog gt-dialog${props.wide ? " wide" : ""}`} role="dialog" aria-label={props.title}>
        <div className="gt-dialog-head">
          <div className="ui-dialog-title">{props.title}</div>
          <button className="icon-btn" onClick={props.onClose} title="Close (Esc)" aria-label="Close">
            <CloseIcon />
          </button>
        </div>
        {props.children}
        {props.foot && <div className="ui-dialog-foot">{props.foot}</div>}
      </div>
    </div>,
    document.body,
  );
}

function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="gt-field">
      <span className="gt-field-label">{props.label}</span>
      {props.children}
      {props.hint && <span className="gt-field-hint">{props.hint}</span>}
    </label>
  );
}

/* ─── 帳號 ─── */

const EMPTY_ACCOUNT = (): GitAccount => ({ id: newAccountId(), label: "", host: "github.com", username: "", name: "", email: "" });

/**
 * 帳號管理（多帳號：工作、個人的 GitHub、GitLab、自架主機）。權杖存在 Windows 認證管理員，這裡只知道有沒有存。
 */
export function AccountsDialog(props: {
  accounts: GitAccount[];
  onSave: (a: GitAccount) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
  /** 一打開就編輯新帳號 */
  adding?: boolean;
}) {
  const [tokens, setTokens] = useState<Record<string, boolean>>({});
  const [edit, setEdit] = useState<GitAccount | null>(props.adding ? EMPTY_ACCOUNT() : null);
  const ids = props.accounts.map((a) => a.id).join(",");
  const refreshTokens = () => {
    const list = props.accounts.map((a) => a.id);
    void gitApi
      .tokenHas(list)
      .then((has) => setTokens(Object.fromEntries(list.map((id, i) => [id, has[i]]))))
      .catch(() => {});
  };
  useEffect(refreshTokens, [ids]); // eslint-disable-line react-hooks/exhaustive-deps

  if (edit) {
    return (
      <AccountForm
        account={edit}
        hasToken={!!tokens[edit.id]}
        isNew={!props.accounts.some((a) => a.id === edit.id)}
        onCancel={() => (props.adding && !props.accounts.length ? props.onClose() : setEdit(null))}
        onSave={(a) => {
          props.onSave(a);
          setEdit(null);
          refreshTokens();
        }}
      />
    );
  }
  return (
    <GitDialog
      title="Accounts"
      onClose={props.onClose}
      foot={
        <>
          <button className="ui-btn" onClick={() => setEdit(EMPTY_ACCOUNT())}>
            <PlusIcon /> Add account
          </button>
          <button className="ui-btn primary" onClick={props.onClose}>
            Done
          </button>
        </>
      }
    >
      <p className="ui-dialog-text">Each repository uses the account that matches its remote, or the one you pick in the toolbar. Tokens are kept in Windows Credential Manager.</p>
      <div className="gt-accounts">
        {props.accounts.map((a) => (
          <div key={a.id} className="gt-account">
            <span className="gt-avatar">{(a.label || a.username || a.host)[0]?.toUpperCase()}</span>
            <span className="gt-account-text">
              <span className="gt-account-name">{accountLabel(a)}</span>
              <span className="gt-account-sub">
                {[a.host, a.name && `${a.name} <${a.email}>`, tokens[a.id] ? "token saved" : a.sshKey ? "SSH key" : "no token"].filter(Boolean).join(" · ")}
              </span>
            </span>
            <button className="icon-btn" title="Edit" aria-label={`Edit ${accountLabel(a)}`} onClick={() => setEdit(a)}>
              <PencilIcon />
            </button>
            <button
              className="icon-btn"
              title="Remove"
              aria-label={`Remove ${accountLabel(a)}`}
              onClick={async () => {
                const ok = await confirmDialog({
                  title: `Remove ${accountLabel(a)}?`,
                  message: "Its token is deleted from Windows Credential Manager. Repositories using it switch back to automatic.",
                  ok: "Remove",
                  danger: true,
                });
                if (!ok) return;
                await gitApi.tokenSet(a.id, "").catch(() => {});
                props.onRemove(a.id);
              }}
            >
              <TrashIcon />
            </button>
          </div>
        ))}
        {!props.accounts.length && <div className="gd-empty">No accounts yet. Without one, Banyan Git uses your system Git settings and credential manager.</div>}
      </div>
    </GitDialog>
  );
}

/** GitHub 的權杖查使用者（名稱、Email；Email 沒公開就用 GitHub 的 noreply） */
async function githubUser(token: string): Promise<{ login: string; name: string; email: string }> {
  const r = await fetch("https://api.github.com/user", { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } });
  if (!r.ok) throw new Error(r.status === 401 ? "GitHub didn't accept this token." : `GitHub answered ${r.status}.`);
  const u = (await r.json()) as { login: string; id: number; name: string | null; email: string | null };
  return { login: u.login, name: u.name || u.login, email: u.email || `${u.id}+${u.login}@users.noreply.github.com` };
}

function AccountForm(props: { account: GitAccount; hasToken: boolean; isNew: boolean; onSave: (a: GitAccount) => void; onCancel: () => void }) {
  const [a, setA] = useState(props.account);
  const [token, setToken] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<GitAccount>) => setA((x) => ({ ...x, ...patch }));
  const github = a.host.trim().toLowerCase() === "github.com";
  const verify = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const u = await githubUser(token.trim());
      setA((x) => ({ ...x, username: u.login, name: x.name || u.name, email: x.email || u.email, label: x.label || u.login }));
      setMsg(`Signed in as ${u.login}.`);
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    const out: GitAccount = { ...a, host: a.host.trim().toLowerCase() || "github.com", label: a.label.trim(), username: a.username.trim(), name: a.name.trim(), email: a.email.trim() };
    if (!out.sshKey?.trim()) delete out.sshKey;
    setBusy(true);
    try {
      if (token.trim()) await gitApi.tokenSet(out.id, token.trim());
      props.onSave(out);
    } catch (e) {
      setMsg(`Couldn't save the token: ${errText(e)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <GitDialog
      title={props.isNew ? "Add account" : `Edit ${accountLabel(props.account)}`}
      onClose={props.onCancel}
      foot={
        <>
          <button className="ui-btn" onClick={props.onCancel}>
            Cancel
          </button>
          <button className="ui-btn primary" disabled={busy || !a.host.trim()} onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      <div className="gt-form">
        <Field label="Label" hint="Work, Personal…">
          <input className="ui-dialog-input" value={a.label} onChange={(e) => set({ label: e.target.value })} autoFocus />
        </Field>
        <Field label="Host">
          <input className="ui-dialog-input" value={a.host} onChange={(e) => set({ host: e.target.value })} placeholder="github.com" data-no-assist data-no-predict spellCheck={false} />
        </Field>
        <Field label="Personal access token" hint={props.hasToken ? "A token is saved. Type a new one to replace it." : github ? "GitHub › Settings › Developer settings › Tokens (repo scope)." : "Used as the password for HTTPS remotes."}>
          <span className="gt-inline">
            <input
              className="ui-dialog-input"
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={props.hasToken ? "••••••••" : ""}
              autoComplete="off"
              data-no-assist
              data-no-predict
              spellCheck={false}
            />
            {github && (
              <button className="ui-btn" disabled={!token.trim() || busy} onClick={() => void verify()} title="Fill in the name and email from GitHub">
                Verify
              </button>
            )}
          </span>
        </Field>
        <Field label="Username" hint={github ? "Filled in by Verify." : "The HTTPS user name."}>
          <input className="ui-dialog-input" value={a.username} onChange={(e) => set({ username: e.target.value })} data-no-assist data-no-predict spellCheck={false} />
        </Field>
        <Field label="Commit name">
          <input className="ui-dialog-input" value={a.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="Commit email">
          <input className="ui-dialog-input" type="email" value={a.email} onChange={(e) => set({ email: e.target.value })} data-no-assist data-no-predict spellCheck={false} />
        </Field>
        <Field label="SSH key" hint="For SSH remotes (git@host:…). Leave empty to use your SSH agent.">
          <span className="gt-inline">
            <input className="ui-dialog-input" value={a.sshKey ?? ""} onChange={(e) => set({ sshKey: e.target.value })} placeholder={"C:\\Users\\…\\.ssh\\id_ed25519"} data-no-assist data-no-predict spellCheck={false} />
            <button className="ui-btn" onClick={() => void pickFile("Choose an SSH private key").then((p) => p && set({ sshKey: p }))}>
              Browse…
            </button>
          </span>
        </Field>
        {msg && <div className="gt-msg">{msg}</div>}
      </div>
    </GitDialog>
  );
}

/* ─── Clone ─── */

export function CloneDialog(props: { accounts: GitAccount[]; onDone: (path: string, account: string | undefined) => void; onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [parent, setParent] = useState(() => {
    try {
      return localStorage.getItem("banyan.git.cloneDir") ?? "";
    } catch {
      return "";
    }
  });
  const [name, setName] = useState("");
  const [named, setNamed] = useState(false);
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const shownName = named ? name : cloneName(url);
  // Automatic：跟打開儲存庫時一樣，依網址的主機與擁有者選帳號（沒選到才用 Windows 存的認證）
  const auto = accountFor({ path: "" }, props.accounts, url.trim() ? [{ name: "origin", url: url.trim() }] : []);
  const chosen = account ? (props.accounts.find((a) => a.id === account) ?? null) : auto;
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      const path = await gitApi.clone(url.trim(), parent, shownName, chosen);
      try {
        localStorage.setItem("banyan.git.cloneDir", parent);
      } catch {
        /* 記不住上次的資料夾也沒關係 */
      }
      props.onDone(path, account || undefined);
    } catch (e) {
      setErr(explainAuthError(errText(e), chosen, url.trim()));
    } finally {
      setBusy(false);
    }
  };
  return (
    <GitDialog
      title="Clone a repository"
      onClose={() => !busy && props.onClose()}
      foot={
        <>
          <button className="ui-btn" onClick={props.onClose} disabled={busy}>
            Cancel
          </button>
          <button className="ui-btn primary" disabled={busy || !url.trim() || !parent || !shownName} onClick={() => void go()}>
            {busy ? "Cloning…" : "Clone"}
          </button>
        </>
      }
    >
      <div className="gt-form">
        <Field label="URL" hint="https://github.com/owner/repo.git or git@github.com:owner/repo.git">
          <input className="ui-dialog-input" value={url} onChange={(e) => setUrl(e.target.value)} autoFocus data-no-assist data-no-predict spellCheck={false} />
        </Field>
        <Field label="Into folder">
          <span className="gt-inline">
            <input className="ui-dialog-input" value={parent} onChange={(e) => setParent(e.target.value)} data-no-assist data-no-predict spellCheck={false} />
            <button className="ui-btn" onClick={() => void pickFolder("Clone into…").then((p) => p && setParent(p))}>
              Browse…
            </button>
          </span>
        </Field>
        <Field label="Folder name">
          <input
            className="ui-dialog-input"
            value={shownName}
            onChange={(e) => {
              setNamed(true);
              setName(e.target.value);
            }}
            data-no-assist
            data-no-predict
            spellCheck={false}
          />
        </Field>
        <Field label="Account" hint={chosen ? `Signs in as ${accountLabel(chosen)}` : url.trim() ? "No account for this host — uses the credentials saved in Windows" : undefined}>
          <select className="ui-dialog-input" value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">Automatic (matches the host)</option>
            {props.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(a)}
              </option>
            ))}
          </select>
        </Field>
        {err && <div className="gt-msg error">{err}</div>}
      </div>
    </GitDialog>
  );
}

