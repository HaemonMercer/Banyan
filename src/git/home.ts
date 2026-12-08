import { searchWords } from "../util/basics";
import { accountFor, samePath, type GitAccount, type RepoEntry } from "./accounts";
import { parseLog, parseRemotes, parseStatus, repoName, type Remote } from "./model";

/**
 * Git 首頁（`GitHome.tsx`，照 Desk 首頁）的純函式：每個儲存庫的摘要、範圍、搜尋、排序。
 */

export interface RepoSummary {
  /** 資料夾不見了或不是儲存庫 */
  missing?: boolean;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** 沒提交的檔案數（含未追蹤） */
  changes: number;
  conflicts: number;
  last: { subject: string; time: number; author: string } | null;
  remotes: Remote[];
}

/** 從 git_status、git_log（1 筆）、git_remotes 的輸出算摘要 */
export function summaryOf(porcelain: string, log: string, remotes: string): RepoSummary {
  const st = parseStatus(porcelain);
  const [c] = parseLog(log);
  return {
    branch: st.branch.branch,
    upstream: st.branch.upstream,
    ahead: st.branch.ahead,
    behind: st.branch.behind,
    changes: st.files.length,
    conflicts: st.files.filter((f) => f.conflict).length,
    last: c ? { subject: c.subject, time: c.time, author: c.author } : null,
    remotes: parseRemotes(remotes),
  };
}

export const MISSING: RepoSummary = { missing: true, branch: null, upstream: null, ahead: 0, behind: 0, changes: 0, conflicts: 0, last: null, remotes: [] };

/** 要處理的：有沒提交的變更、領先或落後上游、衝突、資料夾不見 */
export const needsAttention = (s: RepoSummary | undefined) =>
  !!s && (!!s.missing || s.changes > 0 || s.ahead > 0 || s.behind > 0 || s.conflicts > 0);

/** 範圍：全部、最近打開的、要處理的、某個帳號的、用系統 git 設定的 */
export type HomeScope = "all" | "recent" | "attention" | "system" | `account:${string}`;

export const RECENT_DAYS = 14;
export const isRecentRepo = (r: RepoEntry, now: number) => !!r.opened && now - r.opened < RECENT_DAYS * 86400_000;

export function inScope(scope: HomeScope, r: RepoEntry, s: RepoSummary | undefined, accounts: GitAccount[], now: number): boolean {
  if (scope === "all") return true;
  if (scope === "recent") return isRecentRepo(r, now);
  if (scope === "attention") return needsAttention(s);
  const acc = accountFor(r, accounts, s?.remotes ?? []);
  if (scope === "system") return !acc;
  return acc?.id === scope.slice("account:".length);
}

/** 搜尋：名稱、路徑、分支、遠端網址（每個字都要有） */
export function matchRepo(r: RepoEntry, s: RepoSummary | undefined, q: string): boolean {
  const words = searchWords(q);
  if (!words.length) return true;
  const hay = [repoName(r.path), r.path, s?.branch ?? "", ...(s?.remotes.map((x) => x.url) ?? []), s?.last?.subject ?? ""].join("\n").toLowerCase();
  return words.every((w) => hay.includes(w));
}

export type RepoSortKey = "name" | "opened" | "commit";

export function sortRepos(list: RepoEntry[], sums: Record<string, RepoSummary>, key: RepoSortKey, desc: boolean): RepoEntry[] {
  const val = (r: RepoEntry): string | number =>
    key === "name" ? repoName(r.path).toLowerCase() : key === "opened" ? (r.opened ?? 0) : (sums[r.path]?.last?.time ?? 0);
  return [...list].sort((a, b) => {
    const [x, y] = [val(a), val(b)];
    const c = x < y ? -1 : x > y ? 1 : repoName(a.path).localeCompare(repoName(b.path));
    return desc ? -c : c;
  });
}

/** 從清單拿掉（Undo 用原本的清單放回） */
export const withoutRepos = (repos: RepoEntry[], paths: string[]) => repos.filter((r) => !paths.some((p) => samePath(p, r.path)));

/** 儲存庫的顏色（圖示的底色；同一個名稱一直同一個顏色） */
export function repoColor(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

/** 「↑2 ↓1」這類同步狀態的文字；沒有上游是 null */
export function syncLabel(s: RepoSummary): string | null {
  if (!s.upstream) return null;
  if (!s.ahead && !s.behind) return "Up to date";
  return [s.ahead && `↑${s.ahead}`, s.behind && `↓${s.behind}`].filter(Boolean).join(" ");
}
