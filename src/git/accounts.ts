import type { Remote } from "./model";

/**
 * Banyan Git 的設定：儲存庫清單與帳號（多帳號，參考 GitHub Desktop、Fork）。純函式。
 * 存在 App 設定資料夾的 `git.json`（Rust `git_state_read`／`git_state_write`；本機的，不同步，因為路徑只在這台有意義）。
 * 權杖不在這裡：存在 Windows 認證管理員（`git_token_set`），用帳號的 id 找。
 */

export interface GitAccount {
  id: string;
  /** 顯示的名稱（Work、Personal…） */
  label: string;
  /** github.com、gitlab.com、自架的主機 */
  host: string;
  /** 登入的使用者名稱（HTTPS 帳號；GitHub 的權杖可以留空） */
  username: string;
  /** 提交的作者 */
  name: string;
  email: string;
  /** SSH 金鑰的路徑（遠端是 SSH 時用） */
  sshKey?: string;
}

export interface RepoEntry {
  path: string;
  /**
   * 這個儲存庫用的帳號：帳號 id、`""`＝系統的 git 設定（不用 Banyan 的帳號）、沒有＝依遠端的主機自動選（`accountFor`）
   */
  account?: string;
  /** Pull 時用 rebase（預設 merge） */
  pullRebase?: boolean;
  /** 上次打開的時間（毫秒；清單排序用） */
  opened?: number;
}

export interface GitState {
  repos: RepoEntry[];
  accounts: GitAccount[];
  /** 上次打開的儲存庫 */
  last?: string;
}

export const EMPTY_STATE: GitState = { repos: [], accounts: [] };

const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);

export function parseState(text: string): GitState {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text || "{}");
  } catch {
    return EMPTY_STATE;
  }
  if (!o || typeof o !== "object") return EMPTY_STATE;
  const repos = (Array.isArray(o.repos) ? o.repos : [])
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && typeof r.path === "string" && r.path !== "")
    .map((r) => {
      const e: RepoEntry = { path: r.path as string };
      if (typeof r.account === "string") e.account = r.account;
      if (r.pullRebase === true) e.pullRebase = true;
      if (typeof r.opened === "number") e.opened = r.opened;
      return e;
    });
  const accounts = (Array.isArray(o.accounts) ? o.accounts : [])
    .filter((a): a is Record<string, unknown> => !!a && typeof a === "object" && typeof a.id === "string" && a.id !== "")
    .map((a) => {
      const acc: GitAccount = {
        id: a.id as string,
        label: str(a.label),
        host: str(a.host, "github.com"),
        username: str(a.username),
        name: str(a.name),
        email: str(a.email),
      };
      if (typeof a.sshKey === "string" && a.sshKey) acc.sshKey = a.sshKey;
      return acc;
    });
  const s: GitState = { repos, accounts };
  if (typeof o.last === "string" && repos.some((r) => samePath(r.path, o.last as string))) s.last = o.last;
  return s;
}

export const formatState = (s: GitState) => JSON.stringify(s, null, 2);

/** Windows 的路徑不分大小寫、斜線方向不拘 */
export const samePath = (a: string, b: string) =>
  a.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase() === b.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();

export function addRepo(s: GitState, path: string, now = Date.now()): GitState {
  const has = s.repos.find((r) => samePath(r.path, path));
  const repos = has ? s.repos.map((r) => (r === has ? { ...r, opened: now } : r)) : [...s.repos, { path, opened: now }];
  return { ...s, repos, last: has?.path ?? path };
}

export const removeRepo = (s: GitState, path: string): GitState => {
  const repos = s.repos.filter((r) => !samePath(r.path, path));
  return { ...s, repos, last: s.last && samePath(s.last, path) ? repos[0]?.path : s.last };
};

export const updateRepo = (s: GitState, path: string, patch: Partial<RepoEntry>): GitState => ({
  ...s,
  repos: s.repos.map((r) => (samePath(r.path, path) ? { ...r, ...patch } : r)),
});

export function upsertAccount(s: GitState, a: GitAccount): GitState {
  const has = s.accounts.some((x) => x.id === a.id);
  return { ...s, accounts: has ? s.accounts.map((x) => (x.id === a.id ? a : x)) : [...s.accounts, a] };
}

/** 刪除帳號；指定用它的儲存庫改回自動選 */
export function removeAccount(s: GitState, id: string): GitState {
  return {
    ...s,
    accounts: s.accounts.filter((a) => a.id !== id),
    repos: s.repos.map((r) => (r.account === id ? (({ account: _, ...rest }) => rest)(r) : r)),
  };
}

export const newAccountId = () => `acc-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** 遠端網址 → 主機與擁有者：https://github.com/me/x.git、git@github.com:me/x.git、ssh://git@host:22/me/x */
export function parseRemoteUrl(url: string): { host: string; owner: string; ssh: boolean } | null {
  const u = url.trim();
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)\/?([^/\s]+)\//.exec(u);
  if (scp && !/^[a-z]+:\/\//i.test(u)) return { host: scp[1].toLowerCase(), owner: scp[2], ssh: true };
  try {
    const p = new URL(u);
    if (!p.hostname) return null;
    return { host: p.hostname.toLowerCase(), owner: decodeURIComponent(p.pathname.split("/").filter(Boolean)[0] ?? ""), ssh: p.protocol === "ssh:" };
  } catch {
    return null;
  }
}

/**
 * 這個儲存庫用哪個帳號：指定的優先；`""` 是系統的 git 設定（null）；沒指定時看遠端（origin 優先）的主機，
 * 同一個主機有好幾個帳號（工作、個人的 GitHub）就選使用者名稱等於擁有者的，再沒有用第一個。
 */
export function accountFor(repo: RepoEntry | undefined, accounts: GitAccount[], remotes: Remote[]): GitAccount | null {
  if (repo?.account !== undefined) return repo.account ? (accounts.find((a) => a.id === repo.account) ?? null) : null;
  const ordered = [...remotes].sort((a, b) => (a.name === "origin" ? -1 : b.name === "origin" ? 1 : 0));
  for (const r of ordered) {
    const u = parseRemoteUrl(r.url);
    if (!u) continue;
    const same = accounts.filter((a) => a.host.toLowerCase() === u.host);
    const owner = same.find((a) => a.username && a.username.toLowerCase() === u.owner.toLowerCase());
    if (owner ?? same[0]) return owner ?? same[0];
  }
  return null;
}

/** 交給 Rust 的帳號（`git.rs` 的 `Account`；權杖由 Rust 用 id 自己拿） */
export const accountArg = (a: GitAccount | null) =>
  a ? { id: a.id, name: a.name, email: a.email, username: a.username, sshKey: a.sshKey ?? null } : null;

/**
 * 網路操作被拒（403、驗證失敗、找不到儲存庫）時，在 git 的訊息後面說明用了哪個帳號、該檢查什麼。
 * 不是驗證的問題就原樣回傳。url：遠端網址（說明裡寫擁有者）。
 */
export function explainAuthError(msg: string, account: GitAccount | null, url: string): string {
  if (!/\b40[13]\b|not granted|Authentication failed|could not read Username|Repository not found|Permission denied \(publickey\)/i.test(msg)) return msg;
  const r = parseRemoteUrl(url);
  const host = r?.host ?? "the host";
  const owner = r?.owner || "the owner";
  if (r?.ssh) {
    return `${msg}\n\n${account?.sshKey ? `Banyan Git used the SSH key of ${accountLabel(account)}.` : "Banyan Git used your SSH agent's keys."} Check that the key is added to an account with access to ${owner} on ${host}.`;
  }
  if (!account) {
    return `${msg}\n\nNo Banyan Git account matched ${host}, so the credentials saved in Windows (Git Credential Manager) were used — they may belong to a different account. Add an account for ${host} with a token, or pick one.`;
  }
  const github = host === "github.com";
  return `${msg}\n\nBanyan Git signed in as ${accountLabel(account)}${account.username ? ` (${account.username})` : ""}. If it has no saved token, Windows' saved credentials were used instead.${
    github
      ? ` Otherwise the token can't reach this repository: for a fine-grained token, set Resource owner to ${owner} and give it Contents access (the organization may have to approve it); for a classic token, turn on the repo scope and, if ${owner} uses SSO, choose Configure SSO › Authorize for it.`
      : ` Otherwise check that the token can read and write this repository.`
  }`;
}

/** 帳號的顯示名稱 */
export const accountLabel = (a: GitAccount) => a.label || (a.username ? `${a.username}@${a.host}` : a.host);
