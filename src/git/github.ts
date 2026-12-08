import { searchWords } from "../util/basics";
import type { GitAccount } from "./accounts";
import { gitApi } from "./api";

/**
 * GitHub Issues（REST API）。請求一律經過 Rust 的 `git_github`（權杖從認證管理員拿、只允許 issues 的路徑），
 * 這裡是網址、解析的純函式與幾個包好的呼叫。拉取要求（pull request）在 issues API 裡也會出現，`parseIssues` 濾掉。
 */

export interface GhRepo {
  host: string;
  owner: string;
  repo: string;
}

export interface IssueLabel {
  name: string;
  /** 不含 # 的色碼 */
  color: string;
}

export interface Issue {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  user: string;
  labels: IssueLabel[];
  comments: number;
  /** 毫秒 */
  created: number;
  updated: number;
  url: string;
}

export interface IssueComment {
  id: number;
  user: string;
  body: string;
  created: number;
}

/** 遠端網址 → GitHub 的儲存庫（https://github.com/me/app.git、git@github.com:me/app.git）；不是 owner/repo 形式是 null */
export function ghRepoOf(url: string): GhRepo | null {
  const u = url.trim();
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)\/?([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(u);
  if (scp && !/^[a-z]+:\/\//i.test(u)) return clean(scp[1], scp[2], scp[3]);
  try {
    const p = new URL(u);
    const [owner, repo] = p.pathname.split("/").filter(Boolean);
    return owner && repo ? clean(p.hostname, decodeURIComponent(owner), decodeURIComponent(repo).replace(/\.git$/, "")) : null;
  } catch {
    return null;
  }
}

const NAME = /^[A-Za-z0-9_.-]+$/;
const clean = (host: string, owner: string, repo: string): GhRepo | null =>
  NAME.test(owner) && NAME.test(repo) && repo !== "." && repo !== ".." ? { host: host.toLowerCase(), owner, repo } : null;

/** 這個主機是 GitHub（github.com，或帳號設的主機——GitHub Enterprise） */
export const isGitHubHost = (host: string, account: GitAccount | null) => host === "github.com" || (!!account && account.host.toLowerCase() === host && /github/i.test(host));

const time = (v: unknown) => (typeof v === "string" ? Date.parse(v) || 0 : 0);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const login = (v: unknown) => (v && typeof v === "object" ? str((v as Record<string, unknown>).login) : "");

export function parseIssue(o: Record<string, unknown>): Issue | null {
  if (typeof o.number !== "number" || o.pull_request) return null;
  return {
    number: o.number,
    title: str(o.title),
    body: str(o.body),
    state: o.state === "closed" ? "closed" : "open",
    user: login(o.user),
    labels: (Array.isArray(o.labels) ? o.labels : [])
      .filter((l): l is Record<string, unknown> => !!l && typeof l === "object")
      .map((l) => ({ name: str(l.name), color: /^[0-9a-f]{6}$/i.test(str(l.color)) ? str(l.color) : "888888" })),
    comments: typeof o.comments === "number" ? o.comments : 0,
    created: time(o.created_at),
    updated: time(o.updated_at),
    url: str(o.html_url),
  };
}

/** issues 清單的 JSON（陣列）；拉取要求不算 */
export function parseIssues(json: string): Issue[] {
  try {
    const a = JSON.parse(json);
    return Array.isArray(a) ? a.map((o) => (o && typeof o === "object" ? parseIssue(o) : null)).filter((x): x is Issue => !!x) : [];
  } catch {
    return [];
  }
}

export function parseComments(json: string): IssueComment[] {
  try {
    const a = JSON.parse(json);
    return (Array.isArray(a) ? a : [])
      .filter((o): o is Record<string, unknown> => !!o && typeof o === "object" && typeof o.id === "number")
      .map((o) => ({ id: o.id as number, user: login(o.user), body: str(o.body), created: time(o.created_at) }));
  } catch {
    return [];
  }
}

export type IssueState = "open" | "closed" | "all";

const base = (r: GhRepo) => `/repos/${r.owner}/${r.repo}/issues`;
export const issuesPath = (r: GhRepo, state: IssueState, page: number) => `${base(r)}?state=${state}&sort=updated&per_page=50&page=${page}`;

/** 本頁滿 50 筆（含濾掉的拉取要求）就可能還有下一頁 */
export const PAGE = 50;

export function rawCount(json: string): number {
  try {
    const a = JSON.parse(json);
    return Array.isArray(a) ? a.length : 0;
  } catch {
    return 0;
  }
}

/** issues 清單裡的搜尋：每個字都要出現在標題、內文、號碼或標籤 */
export function matchIssue(i: Issue, q: string): boolean {
  const words = searchWords(q);
  if (!words.length) return true;
  const hay = [`#${i.number}`, i.title, i.body, i.user, ...i.labels.map((l) => l.name)].join("\n").toLowerCase();
  return words.every((w) => hay.includes(w));
}

/* ─── 呼叫 ─── */

export const gh = {
  list: async (a: GitAccount, r: GhRepo, state: IssueState, page: number) => {
    const res = await gitApi.github(a, r.host, "GET", issuesPath(r, state, page));
    return { issues: parseIssues(res.body), more: rawCount(res.body) >= PAGE };
  },
  get: async (a: GitAccount, r: GhRepo, n: number) => {
    const res = await gitApi.github(a, r.host, "GET", `${base(r)}/${n}`);
    return parseIssue(JSON.parse(res.body));
  },
  create: async (a: GitAccount, r: GhRepo, title: string, body: string) => {
    const res = await gitApi.github(a, r.host, "POST", base(r), { title, body });
    return parseIssue(JSON.parse(res.body));
  },
  setState: async (a: GitAccount, r: GhRepo, n: number, state: "open" | "closed") => {
    const res = await gitApi.github(a, r.host, "PATCH", `${base(r)}/${n}`, { state });
    return parseIssue(JSON.parse(res.body));
  },
  comments: async (a: GitAccount, r: GhRepo, n: number) => parseComments((await gitApi.github(a, r.host, "GET", `${base(r)}/${n}/comments?per_page=100`)).body),
  comment: async (a: GitAccount, r: GhRepo, n: number, body: string) => {
    await gitApi.github(a, r.host, "POST", `${base(r)}/${n}/comments`, { body });
  },
};
