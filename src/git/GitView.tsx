import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  BoardIcon,
  BranchIcon,
  ChevronRightIcon,
  CloudIcon,
  CommitIcon,
  CopyIcon,
  FolderIcon,
  ListIcon,
  MoreIcon,
  NoteIcon,
  PlusIcon,
  RefreshIcon,
  SnapshotIcon,
  TagIcon,
  TerminalIcon,
  TrashIcon,
  UndoIcon,
  UserIcon,
} from "../editor/icons";
import { alertDialog, confirmDialog, promptDialog, toast } from "../ui/dialogs";
import { Menu, MenuRow, MenuSep } from "../ui/Menu";
import {
  accountFor,
  accountLabel,
  addRepo,
  explainAuthError,
  formatState,
  parseState,
  removeAccount,
  removeRepo,
  samePath,
  updateRepo,
  upsertAccount,
  type GitState,
} from "./accounts";
import { errText, gitApi, openUrl, pickFolder, reveal, usingDemo } from "./api";
import { ChangesPane } from "./ChangesPane";
import { AccountsDialog, CloneDialog } from "./GitDialogs";
import { GitHome } from "./GitHome";
import { fullDate, HistoryPane } from "./HistoryPane";
import { RepoSettings, type SettingsTab } from "./RepoSettings";
import { branchFolders, groupChanges, parseSnapshots, relativeTime, remoteGroups, repoName, shortSha, type GitRef, type GitTab, type Snapshot, type Stash } from "./model";
import { runOp, useRepo, type RepoData } from "./useRepo";
import { useRepoTasks } from "./useTasks";
import { GitTerminal } from "./GitTerminal";
import { NotesPane } from "./NotesPane";
import { allNotes } from "./noteIndex";
import { linkNotesRepo, useRepoNotes } from "./useNotes";
import type { CodeRef } from "./codeRef";
import { parseTasks } from "../desk/tasks";
import "./git.css";

/** 右邊的命令列開著沒有 */
const TERM_KEY = "banyan.gitTermOpen";

/** Tasks 分頁借用 Desk 的看板（連 DocChrome 一起），用到才載入 */
const TasksPane = lazy(() => import("./TasksPane").then((m) => ({ default: m.TasksPane })));

/**
 * Banyan Git（第四個 App，只有桌面版；`Design/DesignGuide.md` 2.1）：Git 用戶端，
 * 參考 GitHub Desktop 的簡單（上方的儲存庫、分支、同步，提交框）與 Fork 的功能（分支樹、提交圖、逐段逐行暫存、stash、cherry-pick、reset），
 * 加上多帳號（`accounts.ts`）。畫面是「資料庫」原型的三欄：左邊範圍（變更、歷史、分支、遠端、標籤、stash），中間清單，右邊差異與詳細資料。
 */
export function GitView(props: { tab: GitTab; repo?: string; onNav: (v: { tab: GitTab; repo?: string }) => void }) {
  const [gs, setGs] = useState<GitState | null>(null);
  const [version, setVersion] = useState<string | null | false>(null);
  const [dialog, setDialog] = useState<null | "accounts" | "add-account" | "clone">(null);
  const gsRef = useRef<GitState | null>(null);
  gsRef.current = gs;

  useEffect(() => {
    gitApi.version().then(setVersion, () => setVersion(false));
    gitApi.stateRead().then(
      (t) => setGs(parseState(t)),
      () => setGs(parseState("")),
    );
  }, []);

  const save = (fn: (s: GitState) => GitState) => {
    const cur = gsRef.current;
    if (!cur) return;
    const next = fn(cur);
    gsRef.current = next;
    setGs(next);
    gitApi.stateWrite(formatState(next)).catch((e) => toast({ text: `Couldn't save Git settings: ${errText(e)}` }));
  };

  // 沒有指定儲存庫（或清單裡沒有它）是首頁
  const path = useMemo(() => {
    if (!gs || !props.repo) return null;
    return gs.repos.find((r) => samePath(r.path, props.repo!))?.path ?? null;
  }, [gs, props.repo]);

  const openRepo = (p: string) => {
    save((s) => addRepo(s, p));
    props.onNav({ tab: "changes", repo: p });
  };
  const addExisting = async () => {
    const dir = await pickFolder("Add a repository");
    if (!dir) return;
    try {
      openRepo(await gitApi.root(dir));
    } catch {
      const ok = await confirmDialog({ title: "Not a Git repository", message: `${dir} isn't a Git repository yet. Create one here?`, ok: "Create repository" });
      if (ok) await runOp("Couldn't create the repository", async () => openRepo(await gitApi.init(dir)), async () => {});
    }
  };
  const createNew = async () => {
    const dir = await pickFolder("Create the repository in…");
    if (!dir) return;
    const name = await promptDialog({ title: "New repository", message: `Folder name inside ${dir}`, ok: "Create" });
    if (!name?.trim()) return;
    await runOp("Couldn't create the repository", async () => openRepo(await gitApi.init(`${dir.replace(/[\\/]+$/, "")}\\${name.trim()}`)), async () => {});
  };

  const dialogs = gs && (
    <>
      {(dialog === "accounts" || dialog === "add-account") && (
        <AccountsDialog
          accounts={gs.accounts}
          adding={dialog === "add-account"}
          onSave={(a) => save((s) => upsertAccount(s, a))}
          onRemove={(id) => save((s) => removeAccount(s, id))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "clone" && (
        <CloneDialog
          accounts={gs.accounts}
          onClose={() => setDialog(null)}
          onDone={(p, account) => {
            setDialog(null);
            save((s) => (account ? updateRepo(addRepo(s, p), p, { account }) : addRepo(s, p)));
            props.onNav({ tab: "history", repo: p });
          }}
        />
      )}
    </>
  );

  if (version === false) {
    return (
      <div className="gt-welcome">
        <BranchIcon className="gt-welcome-icon" />
        <h1>Git isn't installed</h1>
        <p>Banyan Git uses Git for Windows. Install it, then come back.</p>
        <div className="gt-welcome-acts">
          <button className="ui-btn primary" onClick={() => void openUrl("https://git-scm.com/download/win")}>
            Download Git
          </button>
          <button className="ui-btn" onClick={() => gitApi.version().then(setVersion, () => setVersion(false))}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (!gs || version === null) return <div className="gt-welcome gd-loading">Loading…</div>;
  if (!path) {
    return (
      <>
        <GitHome
          gs={gs}
          version={version}
          save={save}
          onOpen={openRepo}
          onAdd={() => void addExisting()}
          onClone={() => setDialog("clone")}
          onCreate={() => void createNew()}
          onAccounts={() => setDialog(gs.accounts.length ? "accounts" : "add-account")}
        />
        {dialogs}
      </>
    );
  }
  return (
    <>
      <RepoScreen
        key={path}
        path={path}
        gs={gs}
        tab={props.tab}
        onTab={(tab) => props.onNav({ tab, repo: path })}
        onRepo={(p) => openRepo(p)}
        save={save}
        onAdd={() => void addExisting()}
        onClone={() => setDialog("clone")}
        onCreate={() => void createNew()}
        onAccounts={() => setDialog("accounts")}
        onHome={() => props.onNav({ tab: props.tab })}
        onRemove={() => {
          save((s) => removeRepo(s, path));
          props.onNav({ tab: props.tab });
        }}
      />
      {dialogs}
    </>
  );
}

/** 一個儲存庫：上方的工具列、左邊範圍、右邊變更或歷史 */
function RepoScreen(props: {
  path: string;
  gs: GitState;
  tab: GitTab;
  onTab: (t: GitTab) => void;
  onRepo: (p: string) => void;
  save: (fn: (s: GitState) => GitState) => void;
  onAdd: () => void;
  onClone: () => void;
  onCreate: () => void;
  onAccounts: () => void;
  /** 回到首頁（所有儲存庫） */
  onHome: () => void;
  onRemove: () => void;
}) {
  const { path, gs, save } = props;
  const { data, reload } = useRepo(path);
  const entry = gs.repos.find((r) => samePath(r.path, path));
  const account = accountFor(entry, gs.accounts, data.remotes);
  const [filter, setFilter] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [menu, setMenu] = useState<null | { kind: "repo" | "branch" | "account" | "more"; x: number; y: number }>(null);
  /** 儲存庫設定（.gitignore、Git LFS）開著哪一頁 */
  const [settings, setSettings] = useState<SettingsTab | null>(null);
  /** 右邊的命令列：開著沒有（記住）、按 Ctrl+` 時把焦點放進去 */
  const [term, setTermRaw] = useState(() => {
    try {
      return localStorage.getItem(TERM_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [termFocus, setTermFocus] = useState(0);
  const setTerm = (on: boolean) => {
    setTermRaw(on);
    if (on) setTermFocus((n) => n + 1);
    try {
      localStorage.setItem(TERM_KEY, on ? "1" : "0");
    } catch {
      /* 記不住也沒關係 */
    }
  };
  const termRef = useRef(term);
  termRef.current = term;
  // Ctrl+`：關著就打開；開著但焦點不在裡面就移進去；在裡面就收起來（跟 VS Code 一樣）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key !== "`" || e.altKey || e.shiftKey) return;
      e.preventDefault();
      const inside = !!(document.activeElement as HTMLElement | null)?.closest(".gt-term");
      if (!termRef.current) setTerm(true);
      else if (!inside) setTermFocus((n) => n + 1);
      else setTerm(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 記住打開的時間（清單排序）
  useEffect(() => {
    save((s) => addRepo(s, path));
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  const st = data.status?.branch;
  const branch = st?.branch ?? null;
  const remote = data.remotes.find((r) => r.name === "origin")?.name ?? data.remotes[0]?.name ?? null;
  const changes = data.status ? data.status.files.length : 0;
  const conflicts = data.status ? groupChanges(data.status.files).conflicted.length : 0;
  const tasks = useRepoTasks(path);
  const repoNotes = useRepoNotes(path);
  // 筆記跟著遠端存（同步到 Vault／Station 時每台電腦的路徑不一樣）
  const remoteKey = data.remotes.map((r) => `${r.name}\t${r.url}`).join("\n");
  useEffect(() => {
    if (data.remotes.length) linkNotesRepo(path, data.remotes);
  }, [path, remoteKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const noteCount = useMemo(() => (repoNotes ? allNotes(repoNotes).length : 0), [repoNotes]);
  /** Notes 頁打開某個提交（有 code 就打開那段程式碼） */
  const [jump, setJump] = useState<{ sha: string; code?: CodeRef; n: number } | null>(null);
  const showCommit = (sha: string, code?: CodeRef) => {
    setFilter(null);
    setPinned(sha);
    setJump((j) => ({ sha, code, n: (j?.n ?? 0) + 1 }));
    props.onTab("history");
  };
  const openTasks = useMemo(() => (tasks ? parseTasks(tasks.board).cards.filter((c) => !c.done).length : 0), [tasks?.board]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 網路操作：工具列顯示進行中，失敗時顯示 git 的訊息 */
  const remoteUrl = data.remotes.find((r) => r.name === "origin")?.url ?? data.remotes[0]?.url ?? "";
  const network = async <T,>(label: string, title: string, fn: () => Promise<T>) => {
    setBusy(label);
    try {
      // 被拒時說明用了哪個帳號、該檢查什麼
      return await runOp<T>(title, () => fn().catch((e) => Promise.reject(explainAuthError(errText(e), account, remoteUrl))), reload);
    } finally {
      setBusy(null);
    }
  };
  const fetchAll = () => network("Fetching…", "Couldn't fetch", () => gitApi.fetch(path, account));
  const pull = async () => {
    const r = await network("Pulling…", "Couldn't pull", () => gitApi.pull(path, !!entry?.pullRebase, account));
    if (!r || r.code === 0) return;
    const out = (r.stderr || r.stdout).trim();
    const auth = explainAuthError(out, account, remoteUrl);
    // 被拒（驗證）和衝突要說不同的事
    if (auth !== out) void alertDialog({ title: "Couldn't pull", message: auth });
    else void alertDialog({ title: "Pull stopped", message: `${out}\n\nResolve the conflicts in Changes, then commit — or abort.` });
  };
  const push = async (force = false) => {
    if (!branch) return void alertDialog("You're not on a branch. Create a branch from this commit first.");
    if (!remote) {
      const url = await promptDialog({ title: "Publish repository", message: "This repository has no remote yet. Paste the URL of an empty repository you created on GitHub or another host.", ok: "Add remote and push" });
      if (!url?.trim()) return;
      if ((await runOp("Couldn't add the remote", () => gitApi.remoteSet(path, "origin", url.trim()), reload)) === undefined) return;
    }
    const to = remote ?? "origin";
    setBusy("Pushing…");
    try {
      await gitApi.push(path, to, branch, !st?.upstream, force, account);
      toast({ text: st?.upstream ? `Pushed ${branch}` : `Published ${branch} to ${to}` });
    } catch (e) {
      const msg = errText(e);
      if (!force && /rejected|non-fast-forward|fetch first/i.test(msg)) {
        const ok = await confirmDialog({
          title: "Push rejected",
          message: `${msg}\n\nThe remote has commits you don't have. Pull first, or force push to replace them (with lease: only if nobody pushed since your last fetch).`,
          ok: "Force push",
          danger: true,
        });
        if (ok) return void push(true);
      } else await alertDialog({ title: "Couldn't push", message: explainAuthError(msg, account, remoteUrl) });
    } finally {
      setBusy(null);
      await reload();
    }
  };
  const stash = async () => {
    const message = await promptDialog({ title: "Stash changes", message: "Put your changes (including new files) aside so you can switch branches.", ok: "Stash", value: "" });
    if (message === null) return;
    await runOp("Couldn't stash", () => gitApi.stashPush(path, message, true), reload);
  };

  /* ─── 分支 ─── */
  const checkout = (r: GitRef) => {
    if (r.kind === "local") return runOp("Couldn't switch branches", () => gitApi.checkout(path, r.name, "branch"), reload);
    if (r.kind === "remote") {
      const local = data.refs.find((x) => x.kind === "local" && x.upstream === r.name);
      return local
        ? runOp("Couldn't switch branches", () => gitApi.checkout(path, local.name, "branch"), reload)
        : runOp("Couldn't check out", () => gitApi.checkout(path, r.name, "track"), reload);
    }
    return runOp("Couldn't check out", () => gitApi.checkout(path, r.name, "detach"), reload);
  };
  const newBranch = async (from?: string) => {
    const name = await promptDialog({ title: "New branch", message: from ? `Create a branch from ${from} and switch to it.` : `Create a branch from ${branch ?? "this commit"} and switch to it.`, ok: "Create branch" });
    if (name?.trim()) await runOp("Couldn't create the branch", () => gitApi.branchCreate(path, name.trim().replace(/\s+/g, "-"), from ?? null, true), reload);
  };
  const merge = async (r: GitRef) => {
    const res = await runOp("Couldn't merge", () => gitApi.integrate(path, "merge", r.name, account), reload);
    if (res && res.code !== 0) void alertDialog({ title: "Merge stopped", message: `${(res.stderr || res.stdout).trim()}\n\nResolve the conflicts in Changes, then commit — or abort.` });
    else if (res) toast({ text: `Merged ${r.name} into ${branch}` });
    if (res && res.code !== 0) props.onTab("changes");
  };
  const deleteBranch = async (r: GitRef) => {
    if (r.kind === "remote") {
      const [rem, ...rest] = r.name.split("/");
      const ok = await confirmDialog({ title: `Delete ${r.name}?`, message: `This deletes the branch ${rest.join("/")} on ${rem} for everyone. It can't be undone from here.`, ok: "Delete", danger: true });
      if (ok) await network("Deleting…", "Couldn't delete the remote branch", () => gitApi.pushDelete(path, rem, rest.join("/"), account));
      return;
    }
    if (r.kind === "tag") {
      if ((await runOp("Couldn't delete the tag", () => gitApi.tagDelete(path, r.name), reload)) === undefined) return;
      return toast({ text: `Deleted tag ${r.name}`, action: { label: "Undo", run: () => void runOp("Couldn't restore the tag", () => gitApi.tagCreate(path, r.name, r.sha, null), reload) } });
    }
    // 本機分支：沒合併的要 -D；能用原本的提交建回來，所以給 Undo、不問
    let done: true | string = await gitApi.branchDelete(path, r.name, false).then(
      (): true => true,
      (e) => errText(e),
    );
    if (done !== true && /not fully merged/i.test(done)) {
      const ok = await confirmDialog({ title: `${r.name} isn't merged`, message: "Its commits aren't in any other branch. Delete it anyway? You can still undo right after.", ok: "Delete", danger: true });
      if (!ok) return;
      done = await gitApi.branchDelete(path, r.name, true).then(
        (): true => true,
        (e) => errText(e),
      );
    }
    await reload();
    if (done !== true) return void alertDialog({ title: "Couldn't delete the branch", message: done });
    toast({ text: `Deleted ${r.name}`, action: { label: "Undo", run: () => void runOp("Couldn't restore the branch", () => gitApi.branchCreate(path, r.name, r.sha, false), reload) } });
  };
  const renameBranch = async (r: GitRef) => {
    const to = await promptDialog({ title: "Rename branch", message: `New name for ${r.name}`, value: r.name, ok: "Rename" });
    if (to?.trim() && to.trim() !== r.name) await runOp("Couldn't rename the branch", () => gitApi.branchRename(path, r.name, to.trim()), reload);
  };
  const pushBranch = (r: GitRef) =>
    remote && network("Pushing…", "Couldn't push", () => gitApi.push(path, remote, r.name, !r.upstream, false, account));

  /* ─── 本機快照：不提交、不上傳，整個工作目錄（含新檔案）存起來 ─── */
  const takeSnapshot = async () => {
    const message = await promptDialog({
      title: "Take a local snapshot",
      message: "Saves every file in the working folder, including new ones, on this computer only. Nothing is committed or pushed, and your changes stay as they are.",
      ok: "Save snapshot",
      value: "",
    });
    if (message === null) return;
    const sha = await runOp("Couldn't save the snapshot", () => gitApi.snapshotCreate(path, message, account), reload);
    if (sha === undefined) return;
    toast({
      text: "Saved a local snapshot",
      action: {
        label: "Undo",
        run: async () => {
          const s = parseSnapshots(await gitApi.snapshots(path).catch(() => "")).find((x) => x.sha === sha);
          if (s) await runOp("Couldn't remove the snapshot", () => gitApi.snapshotRef(path, s.id, null), reload);
        },
      },
    });
  };
  /** 換回快照的檔案（files 空的是全部）；先自動拍一張現在的，Undo 換回它 */
  const restoreSnapshot = async (snap: Snapshot, files: string[]) => {
    const before = await runOp("Couldn't restore the snapshot", () => gitApi.snapshotRestore(path, snap.sha, files, true, account), reload);
    if (before === undefined) return;
    const what = files.length === 1 ? files[0].split("/").pop() : files.length ? `${files.length} files` : `“${snap.message || "Snapshot"}”`;
    toast({
      text: `Restored ${what}`,
      action: { label: "Undo", run: () => void runOp("Couldn't undo the restore", () => gitApi.snapshotRestore(path, before, files, false, account), reload) },
    });
    if (!files.length) props.onTab("changes");
  };
  const deleteSnapshot = async (snap: Snapshot) => {
    if ((await runOp("Couldn't delete the snapshot", () => gitApi.snapshotRef(path, snap.id, null), reload)) === undefined) return;
    if (pinned === snap.sha) setPinned(null);
    toast({ text: "Deleted the snapshot", action: { label: "Undo", run: () => void runOp("Couldn't restore the snapshot", () => gitApi.snapshotRef(path, snap.id, snap.sha), reload) } });
  };

  /* ─── stash ─── */
  const stashOp = async (s: Stash, op: "apply" | "pop" | "drop") => {
    const r = await runOp(`Couldn't ${op} the stash`, () => gitApi.stashOp(path, op, s.ref), reload);
    if (!r) return;
    if (r.code !== 0) return void alertDialog({ title: `Couldn't ${op} the stash`, message: (r.stderr || r.stdout).trim() });
    if (op === "drop") toast({ text: "Dropped the stash", action: { label: "Undo", run: () => void runOp("Couldn't restore the stash", () => gitApi.stashOp(path, "store", s.sha, s.message), reload) } });
    if (op !== "drop") props.onTab("changes");
  };

  const showRef = (name: string) => {
    setPinned(null);
    setFilter(name);
    props.onTab("history");
  };

  const menuAt = (kind: "repo" | "branch" | "account" | "more") => (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ kind, x: r.left, y: r.bottom + 4 });
  };
  const locals = data.refs.filter((r) => r.kind === "local");
  const recent = [...gs.repos].sort((a, b) => (b.opened ?? 0) - (a.opened ?? 0));

  return (
    <div className="gt">
      <header className="gt-head">
        <button className="gt-pick" onClick={menuAt("repo")} title={path}>
          <FolderIcon />
          <span className="gt-pick-text">
            <span className="gt-pick-label">Repository</span>
            <span className="gt-pick-value">{repoName(path)}</span>
          </span>
          <ChevronRightIcon className="gt-pick-caret" />
        </button>
        <button className="gt-pick" onClick={menuAt("branch")} title={st?.upstream ? `Tracking ${st.upstream}` : "No upstream branch"}>
          <BranchIcon />
          <span className="gt-pick-text">
            <span className="gt-pick-label">{branch ? "Branch" : "Detached HEAD"}</span>
            <span className="gt-pick-value">{branch ?? (st?.oid ? shortSha(st.oid) : "—")}</span>
          </span>
          <ChevronRightIcon className="gt-pick-caret" />
        </button>
        <div className="gt-sync" role="group" aria-label="Sync">
          <button className="gt-tool" onClick={() => void fetchAll()} disabled={!!busy || !data.remotes.length} title="Fetch from all remotes">
            <RefreshIcon className={busy === "Fetching…" ? "gt-spin" : undefined} />
          </button>
          <button className="gt-tool" onClick={() => void pull()} disabled={!!busy || !st?.upstream} title={st?.upstream ? `Pull from ${st.upstream}${entry?.pullRebase ? " (rebase)" : ""}` : "This branch has no upstream"}>
            <ArrowDownIcon />
            {!!st?.behind && <span className="gt-count">{st.behind}</span>}
          </button>
          <button className="gt-tool" onClick={() => void push()} disabled={!!busy || !branch} title={st?.upstream ? `Push to ${st.upstream}` : remote ? `Publish ${branch ?? "branch"} to ${remote}` : "Publish to a new remote"}>
            <ArrowUpIcon />
            {!!st?.ahead && <span className="gt-count">{st.ahead}</span>}
            {branch && !st?.upstream && <span className="gt-tool-label">Publish</span>}
          </button>
          <button className="gt-tool" onClick={() => void stash()} disabled={!!busy || !changes} title="Stash changes">
            <ArchiveIcon />
          </button>
          <button className="gt-tool" onClick={() => void takeSnapshot()} disabled={!!busy || !changes} title="Take a local snapshot (never pushed)">
            <SnapshotIcon />
          </button>
        </div>
        {busy && <span className="gt-busy">{busy}</span>}
        <span className="gt-spacer" />
        <button className={`gt-tool${term ? " on" : ""}`} onClick={() => setTerm(!term)} title={term ? "Hide the command line (Ctrl+`)" : "Command line (Ctrl+`)"} aria-pressed={term} aria-label="Command line">
          <TerminalIcon />
        </button>
        <button className="gt-acct" onClick={menuAt("account")} title="Account for this repository">
          <span className="gt-avatar">{account ? (account.label || account.username || "?")[0].toUpperCase() : <UserIcon />}</span>
          <span className="gt-acct-text">{account ? accountLabel(account) : "System Git"}</span>
        </button>
        <button className="gt-tool" onClick={menuAt("more")} title="More" aria-label="More">
          <MoreIcon />
        </button>
      </header>
      {usingDemo() && <div className="gt-demo">Demo repository — install Banyan Git on Windows to work with your own repositories.</div>}
      {data.error && <div className="gt-error">{data.error}</div>}

      <div className="gt-main">
      <div className={`gt-body tab-${props.tab}`}>
        <Sidebar
          data={data}
          tab={props.tab}
          openTasks={openTasks}
          noteCount={noteCount}
          changes={changes}
          conflicts={conflicts}
          filter={props.tab === "history" ? filter : null}
          onTab={(t) => {
            if (t === "history") {
              setFilter(null);
              setPinned(null);
            }
            props.onTab(t);
          }}
          onShowRef={showRef}
          onCheckout={(r) => void checkout(r)}
          onMerge={(r) => void merge(r)}
          onNewBranch={(from) => void newBranch(from)}
          onRename={(r) => void renameBranch(r)}
          onDelete={(r) => void deleteBranch(r)}
          onPush={(r) => void pushBranch(r)}
          onStash={(s, op) => void stashOp(s, op)}
          onShowStash={(s) => {
            setFilter(null);
            setPinned(s.sha);
            props.onTab("history");
          }}
          pinned={props.tab === "history" ? pinned : null}
          onShowSnapshot={(s) => {
            setFilter(null);
            setPinned(s.sha);
            props.onTab("history");
          }}
          onRestoreSnapshot={(s) => void restoreSnapshot(s, [])}
          onDeleteSnapshot={(s) => void deleteSnapshot(s)}
          branch={branch}
        />
        {props.tab === "changes" ? (
          <ChangesPane repo={path} data={data} account={account} reload={reload} />
        ) : props.tab === "notes" ? (
          <NotesPane repo={path} data={data} onShowCommit={showCommit} />
        ) : props.tab === "tasks" ? (
          <Suspense fallback={<div className="gd-empty gd-loading">Loading tasks…</div>}>
            <TasksPane
              repo={path}
              data={data}
              account={account}
              reload={reload}
              onAccounts={props.onAccounts}
              onShowCommit={(sha) => {
                setFilter(null);
                setPinned(sha);
                props.onTab("history");
              }}
            />
          </Suspense>
        ) : (
          <HistoryPane
            repo={path}
            data={data}
            account={account}
            reload={reload}
            filter={filter}
            onFilter={setFilter}
            pinned={pinned}
            onPinned={setPinned}
            onRestoreSnapshot={(s, files) => void restoreSnapshot(s, files)}
            jump={jump}
          />
        )}
      </div>
      {term && <GitTerminal repo={path} branch={branch} account={account} reload={reload} focusKey={termFocus} onClose={() => setTerm(false)} />}
      </div>

      {menu?.kind === "repo" && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} className="gt-repo-menu">
          <MenuRow icon={<ListIcon />} label="All repositories" hint="Alt+Shift+5" onClick={() => (setMenu(null), props.onHome())} />
          <MenuSep />
          {recent.map((r) => {
            const on = samePath(r.path, path);
            // 名稱一行、路徑在下面一行（太長從前面截掉，留住資料夾名稱）
            return (
              <button key={r.path} role="menuitem" className={`gt-repo-row${on ? " current" : ""}`} title={r.path} onClick={() => (setMenu(null), on ? undefined : props.onRepo(r.path))}>
                <span className="glyph">{on ? <span className="check">✓</span> : <FolderIcon />}</span>
                <span className="text">
                  <span className="label">{repoName(r.path)}</span>
                  <span className="desc">{r.path}</span>
                </span>
              </button>
            );
          })}
          <MenuSep />
          <MenuRow icon={<PlusIcon />} label="Add existing repository…" onClick={() => (setMenu(null), props.onAdd())} />
          <MenuRow icon={<CloudIcon />} label="Clone repository…" onClick={() => (setMenu(null), props.onClone())} />
          <MenuRow icon={<FolderIcon />} label="Create new repository…" onClick={() => (setMenu(null), props.onCreate())} />
          <MenuSep />
          <MenuRow icon={<FolderIcon />} label="Show in Explorer" onClick={() => (setMenu(null), void reveal(path))} />
          <MenuRow icon={<CopyIcon />} label="Copy path" onClick={() => (setMenu(null), void navigator.clipboard.writeText(path))} />
          <MenuRow icon={<TrashIcon />} label="Remove from list" hint="files stay" onClick={() => (setMenu(null), props.onRemove())} />
        </Menu>
      )}
      {menu?.kind === "branch" && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} className="gt-branch-menu">
          <MenuRow icon={<PlusIcon />} label="New branch…" onClick={() => (setMenu(null), void newBranch())} />
          <MenuSep />
          {locals.map((r) => (
            <MenuRow
              key={r.full}
              icon={r.current ? <CommitIcon /> : <BranchIcon />}
              label={r.name}
              hint={[r.ahead && `↑${r.ahead}`, r.behind && `↓${r.behind}`].filter(Boolean).join(" ")}
              onClick={() => (setMenu(null), r.current ? undefined : void checkout(r))}
            />
          ))}
          {!locals.length && <MenuRow label="No branches yet" disabled onClick={() => {}} />}
        </Menu>
      )}
      {menu?.kind === "account" && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <MenuRow
            icon={entry?.account === undefined ? <CommitIcon /> : <UserIcon />}
            label="Automatic"
            hint="by host"
            onClick={() => {
              setMenu(null);
              save((s) => ({ ...s, repos: s.repos.map((r) => (samePath(r.path, path) ? (({ account: _, ...rest }) => rest)(r) : r)) }));
            }}
          />
          {gs.accounts.map((a) => (
            <MenuRow
              key={a.id}
              icon={entry?.account === a.id ? <CommitIcon /> : <UserIcon />}
              label={accountLabel(a)}
              hint={a.host}
              onClick={() => (setMenu(null), save((s) => updateRepo(s, path, { account: a.id })))}
            />
          ))}
          <MenuRow
            icon={entry?.account === "" ? <CommitIcon /> : <UserIcon />}
            label="System Git"
            hint="git config"
            onClick={() => (setMenu(null), save((s) => updateRepo(s, path, { account: "" })))}
          />
          <MenuSep />
          <MenuRow icon={<UserIcon />} label="Manage accounts…" onClick={() => (setMenu(null), props.onAccounts())} />
        </Menu>
      )}
      {menu?.kind === "more" && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <MenuRow icon={<RefreshIcon />} label="Refresh" onClick={() => (setMenu(null), void reload())} />
          <MenuRow
            icon={entry?.pullRebase ? <CommitIcon /> : <ListIcon />}
            label="Pull with rebase"
            hint={entry?.pullRebase ? "on" : "off"}
            onClick={() => (setMenu(null), save((s) => updateRepo(s, path, { pullRebase: !entry?.pullRebase })))}
          />
          <MenuRow
            icon={<CloudIcon />}
            label={remote ? `Remote URL (${remote})…` : "Add remote…"}
            onClick={async () => {
              setMenu(null);
              const cur = data.remotes.find((r) => r.name === (remote ?? "origin"))?.url ?? "";
              const url = await promptDialog({ title: remote ? `Remote ${remote}` : "Add remote origin", message: "Repository URL (leave empty to remove the remote)", value: cur, ok: "Save" });
              if (url !== null && url.trim() !== cur) await runOp("Couldn't change the remote", () => gitApi.remoteSet(path, remote ?? "origin", url.trim() || null), reload);
            }}
          />
          <MenuSep />
          <MenuRow icon={<FolderIcon />} label="Ignored files…" hint=".gitignore" onClick={() => (setMenu(null), setSettings("ignore"))} />
          <MenuRow icon={<CloudIcon />} label="Git LFS…" hint="large files" onClick={() => (setMenu(null), setSettings("lfs"))} />
          <MenuSep />
          <MenuRow icon={<UserIcon />} label="Manage accounts…" onClick={() => (setMenu(null), props.onAccounts())} />
        </Menu>
      )}
      {settings && <RepoSettings repo={path} tab={settings} account={account} reload={reload} onClose={() => setSettings(null)} />}
    </div>
  );
}

/* ─── 左欄：範圍（參考 Fork 的側邊欄） ─── */

const COLLAPSED_KEY = "banyan.git.collapsed";
function loadCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

function Sidebar(props: {
  data: RepoData;
  tab: GitTab;
  /** 看板上還沒完成的卡片 */
  openTasks: number;
  /** 這個儲存庫的筆記有幾份 */
  noteCount: number;
  /** 筆記數、每個分支被幾則筆記提到 */
  changes: number;
  conflicts: number;
  filter: string | null;
  branch: string | null;
  onTab: (t: GitTab) => void;
  onShowRef: (name: string) => void;
  onCheckout: (r: GitRef) => void;
  onMerge: (r: GitRef) => void;
  onNewBranch: (from: string) => void;
  onRename: (r: GitRef) => void;
  onDelete: (r: GitRef) => void;
  onPush: (r: GitRef) => void;
  onStash: (s: Stash, op: "apply" | "pop" | "drop") => void;
  onShowStash: (s: Stash) => void;
  /** 歷史正在看的提交（快照、stash 亮起來） */
  pinned: string | null;
  onShowSnapshot: (s: Snapshot) => void;
  onRestoreSnapshot: (s: Snapshot) => void;
  onDeleteSnapshot: (s: Snapshot) => void;
}) {
  const { data } = props;
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const [menu, setMenu] = useState<null | { x: number; y: number; ref?: GitRef; stash?: Stash; snap?: Snapshot }>(null);
  const toggle = (k: string) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...n]));
      } catch {
        /* 記不住摺疊也沒關係 */
      }
      return n;
    });
  const locals = data.refs.filter((r) => r.kind === "local");
  const tags = data.refs.filter((r) => r.kind === "tag").sort((a, b) => b.date - a.date || b.name.localeCompare(a.name));
  const remotes = remoteGroups(data.refs);

  const head = (key: string, label: string, icon: ReactNode, count?: number) => (
    <button className={`gs-head${collapsed.has(key) ? " closed" : ""}`} onClick={() => toggle(key)} aria-expanded={!collapsed.has(key)}>
      <ChevronRightIcon className="gs-caret" />
      {icon}
      <span>{label}</span>
      {count !== undefined && <span className="gs-n">{count}</span>}
    </button>
  );
  const refRow = (r: GitRef, label: string, depth: number) => (
    <button
      key={r.full}
      className={`gs-row${r.current ? " current" : ""}${props.filter === r.name ? " on" : ""}`}
      style={{ paddingLeft: 22 + depth * 12 }}
      onClick={() => props.onShowRef(r.name)}
      onDoubleClick={() => !r.current && props.onCheckout(r)}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, ref: r });
      }}
      title={r.current ? `${r.name} (current)` : `${r.name} — double-click to check out`}
    >
      {r.kind === "tag" ? <TagIcon /> : r.current ? <CommitIcon /> : <BranchIcon />}
      <span className="gs-name">{label}</span>
      {r.gone && <span className="gs-badge">gone</span>}
      {!!r.ahead && <span className="gs-badge">↑{r.ahead}</span>}
      {!!r.behind && <span className="gs-badge">↓{r.behind}</span>}
    </button>
  );
  const m = menu?.ref;
  return (
    <nav className="gs" aria-label="Repository">
      <div className="gs-top">
        <button className={`gs-item${props.tab === "changes" ? " on" : ""}`} onClick={() => props.onTab("changes")}>
          <ListIcon />
          <span>Changes</span>
          {props.conflicts > 0 ? <span className="gs-n warn">{props.conflicts}!</span> : props.changes > 0 && <span className="gs-n">{props.changes}</span>}
        </button>
        <button className={`gs-item${props.tab === "history" && !props.filter ? " on" : ""}`} onClick={() => props.onTab("history")}>
          <CommitIcon />
          <span>History</span>
        </button>
        <button className={`gs-item${props.tab === "tasks" ? " on" : ""}`} onClick={() => props.onTab("tasks")}>
          <BoardIcon />
          <span>Tasks</span>
          {props.openTasks > 0 && <span className="gs-n">{props.openTasks}</span>}
        </button>
        <button className={`gs-item${props.tab === "notes" ? " on" : ""}`} onClick={() => props.onTab("notes")}>
          <NoteIcon />
          <span>Notes</span>
          {props.noteCount > 0 && <span className="gs-n">{props.noteCount}</span>}
        </button>
      </div>
      <div className="gs-scroll">
        {head("branches", "Branches", <BranchIcon />, locals.length)}
        {!collapsed.has("branches") &&
          branchFolders(locals).map(([dir, list]) => (
            <div key={dir || "/"}>
              {dir && <div className="gs-folder">{dir}</div>}
              {list.map((r) => refRow(r, dir ? r.name.slice(dir.length + 1) : r.name, dir ? 1 : 0))}
            </div>
          ))}
        {[...remotes.entries()].map(([name, list]) => (
          <div key={name}>
            {head(`remote:${name}`, name, <CloudIcon />, list.length)}
            {!collapsed.has(`remote:${name}`) && list.map((r) => refRow(r, r.name.slice(name.length + 1), 0))}
          </div>
        ))}
        {tags.length > 0 && head("tags", "Tags", <TagIcon />, tags.length)}
        {!collapsed.has("tags") && tags.map((r) => refRow(r, r.name, 0))}
        {data.stashes.length > 0 && head("stashes", "Stashes", <ArchiveIcon />, data.stashes.length)}
        {!collapsed.has("stashes") &&
          data.stashes.map((s) => (
            <button
              key={s.ref}
              className="gs-row"
              style={{ paddingLeft: 22 }}
              onClick={() => props.onShowStash(s)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, stash: s });
              }}
              title={s.message}
            >
              <ArchiveIcon />
              <span className="gs-name">{s.message.replace(/^(On|WIP on) [^:]+: /, "") || s.ref}</span>
            </button>
          ))}
        {data.snapshots.length > 0 && head("snapshots", "Snapshots", <SnapshotIcon />, data.snapshots.length)}
        {!collapsed.has("snapshots") &&
          data.snapshots.map((s) => (
            <button
              key={s.id}
              className={`gs-row${props.pinned === s.sha ? " on" : ""}`}
              style={{ paddingLeft: 22 }}
              onClick={() => props.onShowSnapshot(s)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, snap: s });
              }}
              title={`${s.message || "Snapshot"} — ${fullDate(s.time)} (local only)`}
            >
              <SnapshotIcon />
              <span className="gs-name">{s.message || "Snapshot"}</span>
              <span className="gs-badge">{relativeTime(s.time)}</span>
            </button>
          ))}
      </div>
      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          {m && (
            <>
              <MenuRow icon={<CommitIcon />} label="Show history" onClick={() => (setMenu(null), props.onShowRef(m.name))} />
              {!m.current && (
                <MenuRow icon={<BranchIcon />} label={m.kind === "remote" ? "Check out as local branch" : m.kind === "tag" ? "Check out this tag…" : "Check out"} hint="double-click" onClick={() => (setMenu(null), props.onCheckout(m))} />
              )}
              {props.branch && !m.current && <MenuRow label={`Merge into ${props.branch}`} onClick={() => (setMenu(null), props.onMerge(m))} />}
              <MenuRow icon={<PlusIcon />} label="New branch from here…" onClick={() => (setMenu(null), props.onNewBranch(m.name))} />
              {m.kind === "local" && (
                <>
                  <MenuRow icon={<ArrowUpIcon />} label="Push" onClick={() => (setMenu(null), props.onPush(m))} />
                  <MenuRow label="Rename…" onClick={() => (setMenu(null), props.onRename(m))} />
                </>
              )}
              <MenuRow icon={<CopyIcon />} label="Copy name" onClick={() => (setMenu(null), void navigator.clipboard.writeText(m.name))} />
              {!m.current && (
                <>
                  <MenuSep />
                  <MenuRow icon={<TrashIcon />} label={m.kind === "remote" ? "Delete on remote…" : "Delete"} danger onClick={() => (setMenu(null), props.onDelete(m))} />
                </>
              )}
            </>
          )}
          {menu.snap && (
            <>
              <MenuRow label="Show changes" onClick={() => (setMenu(null), props.onShowSnapshot(menu.snap!))} />
              <MenuRow icon={<UndoIcon />} label="Restore all files" hint="makes a backup first" onClick={() => (setMenu(null), props.onRestoreSnapshot(menu.snap!))} />
              <MenuRow icon={<CopyIcon />} label="Copy SHA" onClick={() => (setMenu(null), void navigator.clipboard.writeText(menu.snap!.sha))} />
              <MenuSep />
              <MenuRow icon={<TrashIcon />} label="Delete" danger onClick={() => (setMenu(null), props.onDeleteSnapshot(menu.snap!))} />
            </>
          )}
          {menu.stash && (
            <>
              <MenuRow label="Show changes" onClick={() => (setMenu(null), props.onShowStash(menu.stash!))} />
              <MenuRow label="Apply" hint="keep the stash" onClick={() => (setMenu(null), props.onStash(menu.stash!, "apply"))} />
              <MenuRow label="Pop" hint="apply and drop" onClick={() => (setMenu(null), props.onStash(menu.stash!, "pop"))} />
              <MenuSep />
              <MenuRow icon={<TrashIcon />} label="Drop" danger onClick={() => (setMenu(null), props.onStash(menu.stash!, "drop"))} />
            </>
          )}
        </Menu>
      )}
    </nav>
  );
}
