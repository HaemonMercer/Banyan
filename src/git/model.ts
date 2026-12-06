/**
 * Banyan Git 的資料（純函式，不碰 React 也不呼叫 git）：把 Rust 指令回傳的 git 原始輸出解析成物件。
 * 格式由 `src-tauri/src/git.rs` 決定（欄位用 \x1f 分開、紀錄用 \x1e 或 NUL 分開），改一邊要一起改另一邊。
 */

export type GitTab = "changes" | "history" | "tasks" | "notes";

/* ─── 狀態（status --porcelain=v2 -z --branch） ─── */

/** porcelain 的一個狀態碼：`.` 沒改、M 修改、A 新增、D 刪除、R 改名、C 複製、T 種類、U 衝突、? 未追蹤 */
export type Code = "." | "M" | "A" | "D" | "R" | "C" | "T" | "U" | "?";

export interface FileChange {
  path: string;
  /** 改名、複製前的路徑 */
  orig?: string;
  /** 索引（暫存區）的狀態 */
  index: Code;
  /** 工作目錄的狀態 */
  worktree: Code;
  untracked?: boolean;
  conflict?: boolean;
}

export interface BranchStatus {
  /** 目前的提交（還沒有任何提交是 null） */
  oid: string | null;
  /** 目前的分支（detached HEAD 是 null） */
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
}

export interface RepoStatus {
  branch: BranchStatus;
  files: FileChange[];
}

const code = (c: string): Code => ("MADRCTU?".includes(c) && c ? (c as Code) : ".");

/** 一行前面固定有 n 個以空白分開的欄位，後面全部是路徑（路徑可以有空白） */
function fieldsThenPath(line: string, n: number): { fields: string[]; path: string } {
  const fields: string[] = [];
  let at = 0;
  for (let i = 0; i < n; i++) {
    const sp = line.indexOf(" ", at);
    if (sp < 0) return { fields, path: "" };
    fields.push(line.slice(at, sp));
    at = sp + 1;
  }
  return { fields, path: line.slice(at) };
}

export function parseStatus(text: string): RepoStatus {
  const branch: BranchStatus = { oid: null, branch: null, upstream: null, ahead: 0, behind: 0 };
  const files: FileChange[] = [];
  const parts = text.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (!line) continue;
    if (line.startsWith("# ")) {
      const [key, ...rest] = line.slice(2).split(" ");
      const val = rest.join(" ");
      if (key === "branch.oid") branch.oid = val === "(initial)" ? null : val;
      else if (key === "branch.head") branch.branch = val === "(detached)" ? null : val;
      else if (key === "branch.upstream") branch.upstream = val;
      else if (key === "branch.ab") {
        const m = /\+(\d+) -(\d+)/.exec(val);
        if (m) [branch.ahead, branch.behind] = [Number(m[1]), Number(m[2])];
      }
      continue;
    }
    const kind = line[0];
    if (kind === "1") {
      const { fields, path } = fieldsThenPath(line, 8);
      files.push({ path, index: code(fields[1][0]), worktree: code(fields[1][1]) });
    } else if (kind === "2") {
      const { fields, path } = fieldsThenPath(line, 9);
      files.push({ path, orig: parts[++i], index: code(fields[1][0]), worktree: code(fields[1][1]) });
    } else if (kind === "u") {
      const { fields, path } = fieldsThenPath(line, 10);
      files.push({ path, index: code(fields[1][0]), worktree: code(fields[1][1]), conflict: true });
    } else if (kind === "?") {
      files.push({ path: line.slice(2), index: ".", worktree: "?", untracked: true });
    }
  }
  return { branch, files };
}

/** 變更清單分成三組（Fork 的 Unstaged／Staged，加上衝突） */
export interface ChangeGroups {
  conflicted: FileChange[];
  staged: FileChange[];
  unstaged: FileChange[];
}

export function groupChanges(files: FileChange[]): ChangeGroups {
  // 照 git 的順序（字碼），不依語系
  const byPath = (a: FileChange, b: FileChange) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return {
    conflicted: files.filter((f) => f.conflict).sort(byPath),
    staged: files.filter((f) => !f.conflict && !f.untracked && f.index !== ".").sort(byPath),
    unstaged: files.filter((f) => !f.conflict && (f.untracked || f.worktree !== ".")).sort(byPath),
  };
}

/** 清單上顯示的一個字母與種類（顏色用） */
export function changeBadge(f: FileChange, side: "staged" | "unstaged" | "conflicted"): { letter: string; kind: "add" | "mod" | "del" | "ren" | "conf" } {
  if (side === "conflicted") return { letter: "!", kind: "conf" };
  if (f.untracked) return { letter: "+", kind: "add" };
  const c = side === "staged" ? f.index : f.worktree;
  if (c === "A" || c === "C") return { letter: "+", kind: "add" };
  if (c === "D") return { letter: "−", kind: "del" };
  if (c === "R") return { letter: "→", kind: "ren" };
  return { letter: "•", kind: "mod" };
}

/* ─── 參照（for-each-ref） ─── */

export interface GitRef {
  kind: "local" | "remote" | "tag";
  /** 短名稱：main、origin/main、v1.0 */
  name: string;
  full: string;
  /** 指向的提交（標籤是剝開後的提交） */
  sha: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** 上游已經刪掉 */
  gone: boolean;
  current: boolean;
  /** 最後提交的時間（秒） */
  date: number;
  subject: string;
}

export function parseRefs(text: string): GitRef[] {
  const out: GitRef[] = [];
  for (const rec of text.split("\x1e")) {
    const r = rec.replace(/^\s+/, "");
    if (!r) continue;
    const [full, oid, peeled, upstream, track, head, date, subject = ""] = r.split("\x1f");
    let kind: GitRef["kind"];
    let name: string;
    if (full.startsWith("refs/heads/")) [kind, name] = ["local", full.slice(11)];
    else if (full.startsWith("refs/remotes/")) [kind, name] = ["remote", full.slice(13)];
    else if (full.startsWith("refs/tags/")) [kind, name] = ["tag", full.slice(10)];
    else continue;
    // origin/HEAD 只是指向預設分支的別名
    if (kind === "remote" && name.endsWith("/HEAD")) continue;
    const ahead = /ahead (\d+)/.exec(track ?? "");
    const behind = /behind (\d+)/.exec(track ?? "");
    out.push({
      kind,
      name,
      full,
      sha: peeled || oid,
      upstream: upstream || null,
      ahead: ahead ? Number(ahead[1]) : 0,
      behind: behind ? Number(behind[1]) : 0,
      gone: (track ?? "").includes("gone"),
      current: head === "*",
      date: Number(date) || 0,
      subject: subject.trim(),
    });
  }
  return out;
}

/** 遠端分支依遠端分組：origin → [origin/main, …] */
export function remoteGroups(refs: GitRef[]): Map<string, GitRef[]> {
  const m = new Map<string, GitRef[]>();
  for (const r of refs) {
    if (r.kind !== "remote") continue;
    const remote = r.name.split("/")[0];
    m.set(remote, [...(m.get(remote) ?? []), r]);
  }
  return m;
}

/** 本機分支名稱 feature/a/b 排成樹的資料夾（Fork 的分支樹）；回傳 [資料夾, 分支]，資料夾是 "" 的在最上層 */
export function branchFolders(refs: GitRef[]): [string, GitRef[]][] {
  const m = new Map<string, GitRef[]>();
  for (const r of refs) {
    const i = r.name.lastIndexOf("/");
    const dir = i < 0 ? "" : r.name.slice(0, i);
    m.set(dir, [...(m.get(dir) ?? []), r]);
  }
  return [...m.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
}

/* ─── 提交（log） ─── */

/** 提交上的參照標籤（`--decorate=full` 的 %D） */
export interface RefLabel {
  kind: "head" | "local" | "remote" | "tag";
  name: string;
  /** HEAD -> main：目前的分支 */
  current?: boolean;
}

export function parseDecorations(d: string): RefLabel[] {
  const out: RefLabel[] = [];
  for (const raw of d.split(", ")) {
    const s = raw.trim();
    if (!s) continue;
    if (s.startsWith("HEAD -> ")) {
      out.push({ kind: "local", name: s.slice(8).replace(/^refs\/heads\//, ""), current: true });
    } else if (s === "HEAD") {
      out.push({ kind: "head", name: "HEAD" });
    } else if (s.startsWith("tag: ")) {
      out.push({ kind: "tag", name: s.slice(5).replace(/^refs\/tags\//, "") });
    } else if (s.startsWith("refs/heads/")) {
      out.push({ kind: "local", name: s.slice(11) });
    } else if (s.startsWith("refs/remotes/")) {
      if (!s.endsWith("/HEAD")) out.push({ kind: "remote", name: s.slice(13) });
    } else if (!s.startsWith("refs/stash")) {
      out.push({ kind: "local", name: s });
    }
  }
  return out;
}

export interface Commit {
  sha: string;
  parents: string[];
  author: string;
  email: string;
  /** 秒 */
  time: number;
  refs: RefLabel[];
  subject: string;
}

export function parseLog(text: string): Commit[] {
  const out: Commit[] = [];
  for (const rec of text.split("\0")) {
    const r = rec.replace(/^\n+/, "");
    if (!r) continue;
    const [sha, parents, author, email, time, refs, ...subject] = r.split("\x1f");
    if (!/^[0-9a-f]{7,64}$/.test(sha)) continue;
    out.push({
      sha,
      parents: parents ? parents.split(" ").filter(Boolean) : [],
      author,
      email,
      time: Number(time) || 0,
      refs: parseDecorations(refs ?? ""),
      subject: subject.join("\x1f"),
    });
  }
  return out;
}

export interface CommitInfo extends Commit {
  committer: string;
  committerEmail: string;
  committerTime: number;
  /** 完整訊息（第一行之後的內容） */
  body: string;
}

export function parseCommitInfo(text: string): CommitInfo | null {
  const [sha, parents, author, email, time, cn, ce, ct, refs, ...msg] = text.split("\x1f");
  if (!sha || !/^[0-9a-f]{7,64}$/.test(sha.trim())) return null;
  const message = msg.join("\x1f").replace(/\s+$/, "");
  const nl = message.indexOf("\n");
  return {
    sha: sha.trim(),
    parents: parents ? parents.split(" ").filter(Boolean) : [],
    author,
    email,
    time: Number(time) || 0,
    committer: cn,
    committerEmail: ce,
    committerTime: Number(ct) || 0,
    refs: parseDecorations(refs ?? ""),
    subject: nl < 0 ? message : message.slice(0, nl),
    body: nl < 0 ? "" : message.slice(nl + 1).replace(/^\n+/, ""),
  };
}

/** 提交改的檔案（`--name-status -z`） */
export interface CommitFile {
  status: Code;
  path: string;
  orig?: string;
}

export function parseNameStatus(text: string): CommitFile[] {
  const parts = text.split("\0");
  const out: CommitFile[] = [];
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i].trim();
    if (!s) continue;
    const c = code(s[0]);
    if (c === "R" || c === "C") {
      out.push({ status: c, orig: parts[i + 1], path: parts[i + 2] });
      i += 2;
    } else {
      out.push({ status: c, path: parts[++i] });
    }
  }
  return out.filter((f) => f.path);
}

/* ─── stash、遠端 ─── */

export interface Stash {
  /** stash@{0} */
  ref: string;
  sha: string;
  time: number;
  message: string;
}

export function parseStashes(text: string): Stash[] {
  return text
    .split("\0")
    .map((r) => r.replace(/^\n+/, ""))
    .filter(Boolean)
    .map((r) => {
      const [ref, sha, time, ...message] = r.split("\x1f");
      return { ref, sha, time: Number(time) || 0, message: message.join("\x1f").trim() };
    })
    .filter((s) => s.ref.startsWith("stash@"));
}

export interface Remote {
  name: string;
  url: string;
}

export function parseRemotes(text: string): Remote[] {
  const out: Remote[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(\S+)\t(\S+) \(fetch\)$/.exec(line.trim());
    if (m && !out.some((r) => r.name === m[1])) out.push({ name: m[1], url: m[2] });
  }
  return out;
}

/* ─── 顯示 ─── */

export const shortSha = (sha: string) => sha.slice(0, 7);

/** 「3 minutes ago」這類相對時間（提交清單用；完整日期在詳細資料） */
export function relativeTime(sec: number, nowMs: number = Date.now()): string {
  const d = Math.max(0, Math.round(nowMs / 1000 - sec));
  if (d < 60) return "just now";
  const unit = (n: number, u: string) => `${n} ${u}${n === 1 ? "" : "s"} ago`;
  if (d < 3600) return unit(Math.floor(d / 60), "minute");
  if (d < 86400) return unit(Math.floor(d / 3600), "hour");
  if (d < 86400 * 30) return unit(Math.floor(d / 86400), "day");
  if (d < 86400 * 365) return unit(Math.floor(d / (86400 * 30)), "month");
  return unit(Math.floor(d / (86400 * 365)), "year");
}

/** 路徑拆成檔名與資料夾（清單上檔名在前、資料夾淡一點） */
export function splitPath(p: string): { name: string; dir: string } {
  const i = p.lastIndexOf("/");
  return i < 0 ? { name: p, dir: "" } : { name: p.slice(i + 1), dir: p.slice(0, i) };
}

/** 儲存庫資料夾的名稱（D:\code\banyan → banyan） */
export const repoName = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;

/** clone 網址 → 預設的資料夾名稱 */
export function cloneName(url: string): string {
  const last = url.trim().replace(/[\\/]+$/, "").split(/[/:\\]/).pop() ?? "";
  return last.replace(/\.git$/i, "");
}

/* ─── 本機快照（`git.rs` 的 git_snapshots；refs/banyan/snapshots/<毫秒>，不會上傳） ─── */

export interface Snapshot {
  /** 毫秒的編號（ref 名稱的最後一段） */
  id: string;
  sha: string;
  /** 拍快照時的 HEAD（沒有提交時是 null）：差異對它算 */
  parent: string | null;
  /** 秒 */
  time: number;
  message: string;
}

export function parseSnapshots(text: string): Snapshot[] {
  const out: Snapshot[] = [];
  for (const rec of text.split("\x1e")) {
    const r = rec.replace(/^\s+/, "");
    if (!r) continue;
    const [ref, sha, parent, time, ...msg] = r.split("\x1f");
    const id = /^refs\/banyan\/snapshots\/(\d+)$/.exec(ref)?.[1];
    if (!id || !/^[0-9a-f]{7,64}$/.test(sha)) continue;
    out.push({ id, sha, parent: parent?.trim().split(" ")[0] || null, time: Number(time) || 0, message: msg.join("\x1f").trim() });
  }
  return out.sort((a, b) => Number(b.id) - Number(a.id));
}
