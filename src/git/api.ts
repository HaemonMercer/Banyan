import { call } from "../shell/backend";
import { isDesktop } from "../shell/platform";
import { accountArg, type GitAccount } from "./accounts";

/**
 * Banyan Git 呼叫 Rust（`src-tauri/src/git.rs`）的唯一入口。桌面版以外（網頁 Demo、開發中的瀏覽器預覽）
 * 換成示範儲存庫 `demoGit.ts`（用到才載入），所以畫面在 Demo 也打得開。
 */

type Args = Record<string, unknown>;

/** 會衝突的操作的結果：結束碼不是 0 不一定是錯誤（merge 衝突），看狀態 */
export interface GitOut {
  code: number;
  stdout: string;
  stderr: string;
}

/** 資料夾 `git/notes/` 的筆記檔：遠端（`github.com/owner/repo`）與沒有遠端的儲存庫（本機路徑）→ 內容 */
export interface NoteFiles {
  remote: Record<string, string>;
  local: Record<string, string>;
}

let demo: Promise<typeof import("./demoGit")> | null = null;

function run<T>(cmd: string, args: Args = {}): Promise<T> {
  if (isDesktop()) return call<T>(cmd, args);
  demo ??= import("./demoGit");
  return demo.then((m) => m.demoCall(cmd, args) as T);
}

export const usingDemo = () => !isDesktop();

const acc = (a: GitAccount | null) => accountArg(a);

export const gitApi = {
  version: () => run<string>("git_version"),
  root: (path: string) => run<string>("git_root", { path }),
  init: (path: string) => run<string>("git_init", { path }),
  clone: (url: string, parent: string, name: string, account: GitAccount | null) => run<string>("git_clone", { url, parent, name, account: acc(account) }),

  status: (repo: string) => run<{ porcelain: string; op: string | null; mergeMsg: string | null }>("git_status", { repo }),
  log: (repo: string, refs: string[], skip: number, limit: number, path?: string) => run<string>("git_log", { repo, refs, skip, limit, path: path ?? null }),
  commitInfo: (repo: string, sha: string) => run<string>("git_commit_info", { repo, sha }),
  /** 提交裡的所有檔案（`ls-tree -r -z --name-only`） */
  treeFiles: (repo: string, sha: string) => run<string>("git_tree_files", { repo, sha }),
  /** 提交裡某個檔案的內容（2 MB 以上回錯誤） */
  fileAt: (repo: string, sha: string, path: string) => run<string>("git_file_at", { repo, sha, path }),
  commitFiles: (repo: string, sha: string, parent: string | null) => run<string>("git_commit_files", { repo, sha, parent }),
  diff: (repo: string, kind: "unstaged" | "staged" | "untracked" | "commit", files: string[], opts: { sha?: string; parent?: string | null; context?: number } = {}) =>
    run<string>("git_diff", { repo, kind, files, sha: opts.sha ?? null, parent: opts.parent ?? null, context: opts.context ?? null }),
  refs: (repo: string) => run<string>("git_refs", { repo }),
  stashes: (repo: string) => run<string>("git_stashes", { repo }),
  remotes: (repo: string) => run<string>("git_remotes", { repo }),
  identity: (repo: string) => run<[string, string]>("git_identity", { repo }),

  stage: (repo: string, files: string[]) => run<void>("git_stage", { repo, files }),
  unstage: (repo: string, files: string[]) => run<void>("git_unstage", { repo, files }),
  apply: (repo: string, patch: string, cached: boolean, reverse: boolean) => run<void>("git_apply", { repo, patch, cached, reverse }),
  discard: (repo: string, tracked: string[], untracked: string[]) => run<string>("git_discard", { repo, tracked, untracked }),
  discardUndo: (repo: string, id: string) => run<void>("git_discard_undo", { repo, id }),
  commit: (repo: string, message: string, amend: boolean, account: GitAccount | null) => run<void>("git_commit", { repo, message, amend, account: acc(account) }),

  checkout: (repo: string, target: string, mode: "branch" | "track" | "detach") => run<void>("git_checkout", { repo, target, mode }),
  branchCreate: (repo: string, name: string, start: string | null, checkout: boolean) => run<void>("git_branch_create", { repo, name, start, checkout }),
  branchDelete: (repo: string, name: string, force: boolean) => run<void>("git_branch_delete", { repo, name, force }),
  branchRename: (repo: string, from: string, to: string) => run<void>("git_branch_rename", { repo, from, to }),
  tagCreate: (repo: string, name: string, target: string, message: string | null) => run<void>("git_tag_create", { repo, name, target, message }),
  tagDelete: (repo: string, name: string) => run<void>("git_tag_delete", { repo, name }),
  integrate: (repo: string, op: "merge" | "cherry-pick" | "revert", target: string, account: GitAccount | null) =>
    run<GitOut>("git_integrate", { repo, op, target, account: acc(account) }),
  sequence: (repo: string, op: string, action: "abort" | "continue" | "skip", account: GitAccount | null) =>
    run<void>("git_sequence", { repo, op, action, account: acc(account) }),
  reset: (repo: string, target: string, mode: "soft" | "mixed" | "hard") => run<void>("git_reset", { repo, target, mode }),

  fetch: (repo: string, account: GitAccount | null, remote?: string) => run<string>("git_fetch", { repo, remote: remote ?? null, account: acc(account) }),
  pull: (repo: string, rebase: boolean, account: GitAccount | null) => run<GitOut>("git_pull", { repo, rebase, account: acc(account) }),
  push: (repo: string, remote: string, branch: string, setUpstream: boolean, force: boolean, account: GitAccount | null) =>
    run<string>("git_push", { repo, remote, branch, setUpstream, force, account: acc(account) }),
  pushDelete: (repo: string, remote: string, branch: string, account: GitAccount | null) => run<void>("git_push_delete", { repo, remote, branch, account: acc(account) }),

  stashPush: (repo: string, message: string, untracked: boolean, files: string[] = []) => run<void>("git_stash_push", { repo, message, untracked, files }),
  stashOp: (repo: string, op: "apply" | "pop" | "drop" | "store", stash: string, message?: string) => run<GitOut>("git_stash_op", { repo, op, stash, message: message ?? null }),
  remoteSet: (repo: string, name: string, url: string | null) => run<void>("git_remote_set", { repo, name, url }),

  /** .gitignore、.gitattributes（只能這兩個；沒有是空字串） */
  repoFileRead: (repo: string, name: ".gitignore" | ".gitattributes") => run<string>("git_repo_file_read", { repo, name }),
  repoFileWrite: (repo: string, name: ".gitignore" | ".gitattributes", text: string) => run<void>("git_repo_file_write", { repo, name, text }),
  ignored: (repo: string) => run<string>("git_ignored", { repo }),
  checkIgnore: (repo: string, path: string) => run<string>("git_check_ignore", { repo, path }),
  trackedIgnored: (repo: string) => run<string>("git_tracked_ignored", { repo }),
  untrack: (repo: string, files: string[]) => run<void>("git_untrack", { repo, files }),
  lfsInfo: (repo: string) => run<{ version: string | null; enabled: boolean; hooks: boolean }>("git_lfs_info", { repo }),
  lfsInstall: (repo: string) => run<void>("git_lfs_install", { repo }),
  lfsFiles: (repo: string) => run<string>("git_lfs_files", { repo }),
  renormalize: (repo: string) => run<void>("git_renormalize", { repo }),
  lfsPull: (repo: string, account: GitAccount | null) => run<void>("git_lfs_pull", { repo, account: acc(account) }),

  /** 本機快照：整個工作目錄（含新檔案）存起來，不提交、不上傳 */
  snapshotCreate: (repo: string, message: string, account: GitAccount | null) => run<string>("git_snapshot_create", { repo, message, account: acc(account) }),
  snapshots: (repo: string) => run<string>("git_snapshots", { repo }),
  /** 換回快照的檔案（files 空的是全部）；backup 時先拍一張現在的，回傳它的 sha */
  snapshotRestore: (repo: string, sha: string, files: string[], backup: boolean, account: GitAccount | null) =>
    run<string>("git_snapshot_restore", { repo, sha, files, backup, account: acc(account) }),
  /** 刪除（sha 是 null）或放回一張快照 */
  snapshotRef: (repo: string, id: string, sha: string | null) => run<void>("git_snapshot_ref", { repo, id, sha }),

  /** 每個儲存庫的任務看板（只在這台電腦；tasks.ts 的 TasksFile） */
  tasksRead: () => run<string>("git_tasks_read"),
  tasksWrite: (text: string) => run<void>("git_tasks_write", { text }),
  /** 提交筆記（只在這台電腦；notes.ts 的 NotesFile） */
  notesRead: () => run<string>("git_notes_read"),
  notesWrite: (text: string) => run<void>("git_notes_write", { text }),
  /** 資料夾 `git/notes/` 的所有筆記檔（遠端的與沒有遠端的） */
  noteFiles: () => run<NoteFiles>("git_note_files"),
  /** 寫一個筆記檔（空字串＝刪掉） */
  noteFileWrite: (key: string, local: boolean, content: string) => run<void>("git_note_write", { key, local, content }),
  /** 訊息提到 T-12 的提交（tasks.ts 的 parseTaskCommits） */
  taskCommits: (repo: string) => run<string>("git_task_commits", { repo }),
  /** GitHub REST API（只有 issues；權杖由 Rust 從認證管理員拿） */
  github: (account: GitAccount, host: string, method: "GET" | "POST" | "PATCH", path: string, body?: unknown) =>
    run<{ status: number; body: string }>("git_github", { account: acc(account), host, method, path, body: body === undefined ? null : JSON.stringify(body) }),

  tokenSet: (id: string, token: string) => run<void>("git_token_set", { id, token }),
  tokenHas: (ids: string[]) => run<boolean[]>("git_token_has", { ids }),
  stateRead: () => run<string>("git_state_read"),
  stateWrite: (text: string) => run<void>("git_state_write", { text }),
};

/* ─── 命令列（GitTerminal.tsx）：輸出用事件 git-cli 一段一段送來 ─── */

export interface CliChunk {
  id: string;
  err: boolean;
  text: string;
}
const cliListeners = new Set<(c: CliChunk) => void>();
let cliListening: Promise<unknown> | null = null;
const emitCli = (c: CliChunk) => cliListeners.forEach((f) => f(c));

/** 收命令列的輸出；回傳取消的函式 */
export function onCliOutput(f: (c: CliChunk) => void): () => void {
  cliListeners.add(f);
  if (isDesktop() && !cliListening) cliListening = import("@tauri-apps/api/event").then((m) => m.listen<CliChunk>("git-cli", (e) => emitCli(e.payload)));
  return () => void cliListeners.delete(f);
}

/** 在儲存庫裡執行使用者打的 git 指令（帶帳號）；回傳結束碼。Demo 用示範的輸出 */
export async function runCli(repo: string, id: string, args: string[], account: GitAccount | null): Promise<number> {
  if (isDesktop()) {
    await cliListening;
    return call<number>("git_cli", { repo, id, args, account: accountArg(account) });
  }
  demo ??= import("./demoGit");
  const r = (await demo).demoCli(args);
  for (const [err, text] of r.out) emitCli({ id, err, text });
  return r.code;
}

export const stopCli = (id: string) => (isDesktop() ? call<void>("git_cli_stop", { id }) : Promise.resolve());

/** 錯誤訊息（Rust 回傳字串，JS 是 Error） */
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).trim() || "Something went wrong.";

/** 選資料夾（桌面版的對話框；Demo 用示範路徑） */
export async function pickFolder(title: string): Promise<string | null> {
  if (!isDesktop()) return "C:\\Demo";
  const { open } = await import("@tauri-apps/plugin-dialog");
  const r = await open({ directory: true, multiple: false, title });
  return typeof r === "string" ? r : null;
}

/** 選檔案（SSH 金鑰） */
export async function pickFile(title: string): Promise<string | null> {
  if (!isDesktop()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const r = await open({ directory: false, multiple: false, title });
  return typeof r === "string" ? r : null;
}

/** 在檔案總管顯示 */
export async function reveal(path: string) {
  if (!isDesktop()) return;
  const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
  await revealItemInDir(path);
}

export async function openUrl(url: string) {
  if (!isDesktop()) {
    window.open(url, "_blank", "noopener");
    return;
  }
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url);
}

/** 儲存庫裡檔案的完整路徑 */
export const joinPath = (repo: string, rel: string) => `${repo.replace(/[\\/]+$/, "")}\\${rel.replace(/\//g, "\\")}`;
