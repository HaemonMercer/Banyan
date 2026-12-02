import { useEffect, useMemo, useState } from "react";
import { TasksView, type TasksExt } from "../desk/TasksView";
import { Section, TBtn, Toolbar } from "../desk/DocChrome";
import { BoardIcon, BranchIcon, CheckboxIcon, CommitIcon, CopyIcon, IssueIcon, OpenIcon, PlusIcon, RefreshIcon, SearchIcon } from "../editor/icons";
import { alertDialog, promptDialog, toast } from "../ui/dialogs";
import { moveCard, parseTasks } from "../desk/tasks";
import { accountLabel, type GitAccount } from "./accounts";
import { errText, gitApi, openUrl } from "./api";
import { gh, ghRepoOf, isGitHubHost, matchIssue, type GhRepo, type Issue, type IssueComment, type IssueState } from "./github";
import { relativeTime, shortSha } from "./model";
import { GitDialog } from "./GitDialogs";
import { addIssueCard, branchForTask, cardOfIssue, commitsByTask, doingList, editBoard, parseTaskCommits, setLink, taskKey, taskOfBranch, type RepoTasks, type TaskCommit } from "./tasks";
import { runOp, type RepoData } from "./useRepo";
import { changeTasks, useRepoTasks } from "./useTasks";
import "../desk/desk.css";

/**
 * 儲存庫的 Tasks 分頁：Board 是 Desk 的任務看板（`TasksView`，每張卡片有編號 `T-12`，檢閱器多一段 Git：分支、提交、GitHub issue），
 * 遠端在 GitHub 時多一個 Issues 檢視（`IssuesPane`：清單、內容與留言、開新的、關閉／重新打開、加到看板、開分支）。
 * 看板只在這台電腦（`useTasks.ts`）；issues 直接讀寫 GitHub（`github.ts`，經 Rust 帶權杖）。
 */

type View = "board" | "issues";
const VIEW_KEY = "banyan.gitTasksView";

export function TasksPane(props: {
  repo: string;
  data: RepoData;
  account: GitAccount | null;
  reload: () => Promise<void>;
  /** 在 History 打開這個提交 */
  onShowCommit: (sha: string) => void;
  onAccounts: () => void;
}) {
  const { repo, data, account } = props;
  const tasks = useRepoTasks(repo);
  const [view, setViewRaw] = useState<View>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "issues" ? "issues" : "board";
    } catch {
      return "board";
    }
  });
  const setView = (v: View) => {
    setViewRaw(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* 記不住也沒關係 */
    }
  };

  // 提到 T-12 的提交（參照變了才重讀）
  const [commits, setCommits] = useState<TaskCommit[]>([]);
  useEffect(() => {
    let alive = true;
    gitApi
      .taskCommits(repo)
      .then((t) => alive && setCommits(parseTaskCommits(t)))
      .catch(() => alive && setCommits([]));
    return () => {
      alive = false;
    };
  }, [repo, data.refsKey]);
  const byTask = useMemo(() => commitsByTask(commits), [commits]);

  // GitHub：origin（或第一個遠端）在 GitHub 上
  const url = data.remotes.find((r) => r.name === "origin")?.url ?? data.remotes[0]?.url ?? "";
  const ghr = useMemo(() => {
    const r = ghRepoOf(url);
    return r && isGitHubHost(r.host, account) ? r : null;
  }, [url, account]);

  const branch = data.status?.branch.branch ?? null;
  const current = taskOfBranch(branch);
  const locals = useMemo(() => new Set(data.refs.filter((r) => r.kind === "local").map((r) => r.name)), [data.refs]);

  if (!tasks) return <div className="gd-empty gd-loading">Loading tasks…</div>;

  const edit = (fn: (t: RepoTasks) => RepoTasks) => changeTasks(repo, fn);

  /** 從卡片開分支：名稱用 T-12-標題，切過去，卡片搬到 Doing */
  const startBranch = async (cardId: string) => {
    const t = changeTasks(repo, (x) => x) ?? tasks;
    const link = t.links[cardId];
    const card = parseTasks(t.board).cards.find((c) => c.id === cardId);
    if (!link || !card) return;
    const name = await promptDialog({
      title: `Start a branch for ${taskKey(link.num)}`,
      message: `Creates the branch from ${branch ?? "the current commit"} and switches to it. Commits on it can mention ${taskKey(link.num)}.`,
      value: branchForTask(link.num, card.title),
      ok: "Create branch",
    });
    if (!name?.trim()) return;
    const ok = await runOp("Couldn't create the branch", () => gitApi.branchCreate(repo, name.trim(), null, true), props.reload);
    if (!ok) return;
    edit((x) => {
      const y = setLink(x, cardId, { branch: name.trim() });
      return card.done ? y : editBoard(y, (b) => (b.lists[0]?.id === card.list ? moveCard(b, cardId, doingList(b) ?? card.list, Infinity) : b));
    });
    toast({ text: `Switched to ${name.trim()}` });
  };

  const ext: TasksExt = {
    cardTag: (c) => {
      const l = tasks.links[c.id];
      if (!l) return null;
      return (
        <span className={`gt-task-key${l.num === current ? " current" : ""}`} title={l.num === current ? `${taskKey(l.num)} — you're on its branch` : taskKey(l.num)}>
          {taskKey(l.num)}
          {l.issue ? <span className="gt-task-issue">#{l.issue}</span> : null}
        </span>
      );
    },
    inspector: (c) => (
      <TaskGit
        key={c.id}
        cardId={c.id}
        tasks={tasks}
        commits={byTask.get(tasks.links[c.id]?.num ?? -1) ?? []}
        branch={branch}
        locals={locals}
        ghr={ghr}
        account={account}
        onStartBranch={() => void startBranch(c.id)}
        onCheckout={(b) => void runOp("Couldn't switch branches", () => gitApi.checkout(repo, b, "branch"), props.reload)}
        onShowCommit={props.onShowCommit}
        onEdit={edit}
        onIssues={() => setView("issues")}
      />
    ),
    toolbar: ghr ? <TBtn icon={<IssueIcon />} label="Issues" title={`GitHub issues of ${ghr.owner}/${ghr.repo}`} onClick={() => setView("issues")} /> : undefined,
  };

  if (view === "issues" && ghr) {
    return (
      <IssuesPane
        repo={repo}
        ghr={ghr}
        account={account}
        tasks={tasks}
        onBoard={() => setView("board")}
        onAccounts={props.onAccounts}
        onEdit={edit}
        onStartBranch={(id) => void startBranch(id)}
      />
    );
  }
  return (
    <div className="gt-tasks">
      <TasksView stateKey={`git:${repo}`} title={repo.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "Repository"} value={tasks.board} onChange={(json) => edit((t) => ({ ...t, board: json }))} ext={ext} />
    </div>
  );
}

/* ─── 卡片檢閱器的 Git 一段 ─── */

function TaskGit(props: {
  cardId: string;
  tasks: RepoTasks;
  commits: TaskCommit[];
  branch: string | null;
  locals: Set<string>;
  ghr: GhRepo | null;
  account: GitAccount | null;
  onStartBranch: () => void;
  onCheckout: (branch: string) => void;
  onShowCommit: (sha: string) => void;
  onEdit: (fn: (t: RepoTasks) => RepoTasks) => void;
  onIssues: () => void;
}) {
  const link = props.tasks.links[props.cardId];
  const [busy, setBusy] = useState(false);
  if (!link) return null;
  const key = taskKey(link.num);
  const b = link.branch;
  const card = parseTasks(props.tasks.board).cards.find((c) => c.id === props.cardId);

  const createIssue = async () => {
    if (!props.ghr || !props.account || !card) return;
    setBusy(true);
    try {
      const issue = await gh.create(props.account, props.ghr, card.title || "Untitled", card.desc ?? "");
      if (!issue) return;
      props.onEdit((t) => setLink(t, props.cardId, { issue: issue.number }));
      toast({ text: `Created issue #${issue.number}`, action: { label: "Open", run: () => void openUrl(issue.url) } });
    } catch (e) {
      void alertDialog({ title: "Couldn't create the issue", message: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Git">
      <div className="gt-tg-row">
        <span className="gt-task-key big">{key}</span>
        <button className="tk-link" title="Copy the task key for a commit message" onClick={() => void navigator.clipboard?.writeText(key)}>
          <CopyIcon /> Copy
        </button>
      </div>
      {b ? (
        <div className="gt-tg-row">
          <BranchIcon />
          <span className="gt-tg-name" title={b}>
            {b}
          </span>
          {b === props.branch ? (
            <span className="gt-tg-tag">Current</span>
          ) : props.locals.has(b) ? (
            <button className="tk-link" onClick={() => props.onCheckout(b)}>
              Check out
            </button>
          ) : (
            <span className="gt-tg-tag muted" title="The branch was deleted or renamed">
              Gone
            </span>
          )}
        </div>
      ) : null}
      {(!b || !props.locals.has(b)) && (
        <button className="ui-btn gt-tg-btn" onClick={props.onStartBranch}>
          <BranchIcon /> Start a branch
        </button>
      )}
      {link.issue ? (
        <div className="gt-tg-row">
          <IssueIcon />
          {props.ghr ? (
            <button className="tk-link gt-tg-name" onClick={() => void openUrl(`https://${props.ghr!.host}/${props.ghr!.owner}/${props.ghr!.repo}/issues/${link.issue}`)}>
              Issue #{link.issue} <OpenIcon />
            </button>
          ) : (
            <span className="gt-tg-name">Issue #{link.issue}</span>
          )}
          <button className="tk-link" title="Keep the issue, stop linking it to this card" onClick={() => props.onEdit((t) => setLink(t, props.cardId, { issue: undefined }))}>
            Unlink
          </button>
        </div>
      ) : (
        props.ghr &&
        props.account && (
          <button className="ui-btn gt-tg-btn" disabled={busy} onClick={() => void createIssue()} title={`Create an issue on ${props.ghr.owner}/${props.ghr.repo} with this card's title and description`}>
            <IssueIcon /> {busy ? "Creating…" : "Create GitHub issue"}
          </button>
        )
      )}
      <div className="gt-tg-commits">
        {props.commits.length ? (
          props.commits.slice(0, 12).map((c) => {
            const closes = c.refs.some((r) => r.num === link.num && r.close);
            return (
              <button key={c.sha} className="gt-tg-commit" title={`${c.subject}\n${c.author} · ${shortSha(c.sha)}${closes ? `\nCompletes ${key}` : ""}`} onClick={() => props.onShowCommit(c.sha)}>
                {closes ? <CheckboxIcon /> : <CommitIcon />}
                <span className="gt-tg-subject">{c.subject}</span>
                <span className="gt-tg-time">{relativeTime(c.time)}</span>
              </button>
            );
          })
        ) : (
          <p className="dc-note">
            Mention <strong>{key}</strong> in a commit message to link it here. “Fixes {key}” completes the card.
          </p>
        )}
        {props.commits.length > 12 && <p className="dc-note">and {props.commits.length - 12} more</p>}
      </div>
    </Section>
  );
}

/* ─── GitHub Issues ─── */

function IssuesPane(props: {
  repo: string;
  ghr: GhRepo;
  account: GitAccount | null;
  tasks: RepoTasks;
  onBoard: () => void;
  onAccounts: () => void;
  onEdit: (fn: (t: RepoTasks) => RepoTasks) => RepoTasks | null;
  onStartBranch: (cardId: string) => void;
}) {
  const { ghr, account } = props;
  const [state, setState] = useState<IssueState>("open");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<number | null>(null);
  const [hasToken, setHasToken] = useState<boolean | null>(null);
  const [creating, setCreating] = useState(false);
  const [n, setN] = useState(0);

  useEffect(() => {
    if (!account) return setHasToken(false);
    let alive = true;
    gitApi
      .tokenHas([account.id])
      .then(([t]) => alive && setHasToken(!!t))
      .catch(() => alive && setHasToken(false));
    return () => {
      alive = false;
    };
  }, [account]);

  const load = async (p: number) => {
    if (!account || !hasToken) return;
    setLoading(true);
    setError(null);
    try {
      const r = await gh.list(account, ghr, state, p);
      setIssues((cur) => (p === 1 ? r.issues : [...cur, ...r.issues.filter((i) => !cur.some((c) => c.number === i.number))]));
      setMore(r.more);
      setPage(p);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load(1);
  }, [state, hasToken, ghr.owner, ghr.repo, n]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = issues.filter((i) => matchIssue(i, q));
  const issue = issues.find((i) => i.number === sel) ?? null;
  const replace = (i: Issue) => setIssues((cur) => cur.map((x) => (x.number === i.number ? i : x)));

  const switcher = (
    <>
      <TBtn icon={<BoardIcon />} label="Board" title="This repository's task board" onClick={props.onBoard} />
      <TBtn icon={<IssueIcon />} label="Issues" title={`GitHub issues of ${ghr.owner}/${ghr.repo}`} on onClick={() => undefined} />
    </>
  );

  if (!account || hasToken === false) {
    return (
      <div className="office gi">
        <Toolbar>{switcher}</Toolbar>
        <div className="gd-empty">
          <strong>Issues need an account with a token</strong>
          <br />
          {account
            ? `${accountLabel(account)} has no saved token. Add one in Accounts (classic token: repo scope; fine-grained: Issues read and write).`
            : `No Banyan Git account is used for ${ghr.host}. Add an account with a token, or pick one for this repository.`}
          <div className="gi-empty-acts">
            <button className="ui-btn primary" onClick={props.onAccounts}>
              Accounts…
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="office gi">
      <Toolbar>
        {switcher}
        <span className="dc-sep" />
        <TBtn icon={<PlusIcon />} label="New issue" title="Create an issue on GitHub" onClick={() => setCreating(true)} />
        <span className="dc-gap" />
        <TBtn icon={<RefreshIcon />} label="Refresh" title="Load the issues again" onClick={() => setN((x) => x + 1)} />
        <TBtn icon={<OpenIcon />} label="GitHub" title="Open the issues on GitHub" onClick={() => void openUrl(`https://${ghr.host}/${ghr.owner}/${ghr.repo}/issues`)} />
      </Toolbar>
      <div className="gi-body">
        <div className="gi-list-col">
          <div className="gh-tools">
            <div className="gi-states" role="tablist" aria-label="Issue state">
              {(["open", "closed", "all"] as const).map((s) => (
                <button key={s} role="tab" aria-selected={state === s} className={state === s ? "on" : ""} onClick={() => setState(s)}>
                  {s === "open" ? "Open" : s === "closed" ? "Closed" : "All"}
                </button>
              ))}
            </div>
            <label className="gh-search">
              <SearchIcon />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter loaded issues" aria-label="Filter issues" />
            </label>
          </div>
          {error && <div className="gt-error">{error}</div>}
          <div className="gi-list" role="listbox" aria-label="Issues">
            {shown.map((i) => {
              const card = cardOfIssue(props.tasks, i.number);
              return (
                <button key={i.number} role="option" aria-selected={sel === i.number} className={`gi-row${sel === i.number ? " on" : ""}`} onClick={() => setSel(i.number)}>
                  <IssueIcon className={`gi-state ${i.state}`} />
                  <span className="gi-main">
                    <span className="gi-title">{i.title || "Untitled"}</span>
                    <span className="gi-meta">
                      #{i.number} · {i.user} · {relativeTime(Math.floor(i.updated / 1000))}
                      {i.comments ? ` · ${i.comments} comment${i.comments > 1 ? "s" : ""}` : ""}
                    </span>
                    {i.labels.length > 0 && (
                      <span className="gi-labels">
                        {i.labels.map((l) => (
                          <span key={l.name} className="gi-label" style={{ ["--gi-c" as string]: `#${l.color}` }}>
                            {l.name}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                  {card && (
                    <span className="gt-task-key" title="On the task board">
                      {taskKey(props.tasks.links[card].num)}
                    </span>
                  )}
                </button>
              );
            })}
            {!loading && !shown.length && !error && <div className="gd-empty">{q ? "No loaded issues match." : state === "open" ? "No open issues." : "No issues."}</div>}
            {loading && <div className="gd-empty gd-loading">Loading issues…</div>}
            {more && !loading && (
              <button className="gd-more" onClick={() => void load(page + 1)}>
                Load more
              </button>
            )}
          </div>
        </div>
        <div className="gi-detail-col">
          {issue ? (
            <IssueDetail
              key={issue.number}
              issue={issue}
              ghr={ghr}
              account={account}
              tasks={props.tasks}
              onChanged={replace}
              onEdit={props.onEdit}
              onStartBranch={props.onStartBranch}
              onShowBoard={props.onBoard}
            />
          ) : (
            <div className="gd-empty">Select an issue to read it, comment, or put it on the task board.</div>
          )}
        </div>
      </div>
      {creating && (
        <NewIssue
          ghr={ghr}
          onClose={() => setCreating(false)}
          onCreate={async (title, body) => {
            const i = await gh.create(account, ghr, title, body);
            if (!i) return;
            setIssues((cur) => [i, ...cur]);
            setSel(i.number);
            setCreating(false);
            toast({ text: `Created issue #${i.number}` });
          }}
        />
      )}
    </div>
  );
}

function IssueDetail(props: {
  issue: Issue;
  ghr: GhRepo;
  account: GitAccount;
  tasks: RepoTasks;
  onChanged: (i: Issue) => void;
  onEdit: (fn: (t: RepoTasks) => RepoTasks) => RepoTasks | null;
  onStartBranch: (cardId: string) => void;
  onShowBoard: () => void;
}) {
  const { issue: i, ghr, account } = props;
  const [comments, setComments] = useState<IssueComment[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const card = cardOfIssue(props.tasks, i.number);

  useEffect(() => {
    let alive = true;
    if (!i.comments) return setComments([]);
    gh.comments(account, ghr, i.number)
      .then((c) => alive && setComments(c))
      .catch(() => alive && setComments([]));
    return () => {
      alive = false;
    };
  }, [i.number, i.comments]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      void alertDialog({ title: "GitHub didn't accept that", message: errText(e) });
    } finally {
      setBusy(null);
    }
  };
  const toggleState = () =>
    act(i.state === "open" ? "Closing…" : "Reopening…", async () => {
      const n = await gh.setState(account, ghr, i.number, i.state === "open" ? "closed" : "open");
      if (n) props.onChanged(n);
    });
  const send = () =>
    act("Commenting…", async () => {
      const body = text.trim();
      if (!body) return;
      await gh.comment(account, ghr, i.number, body);
      setText("");
      setComments(await gh.comments(account, ghr, i.number));
      props.onChanged({ ...i, comments: i.comments + 1 });
    });
  /** 加到看板（已經有就不重複），回傳卡片 id */
  const toBoard = () => {
    let id = card;
    if (!id) {
      props.onEdit((t) => {
        const r = addIssueCard(t, { number: i.number, title: i.title, body: i.body, closed: i.state === "closed" });
        id = r.id;
        return r.tasks;
      });
      if (id) toast({ text: `Added #${i.number} to the board`, action: { label: "Show", run: props.onShowBoard } });
    }
    return id;
  };

  return (
    <div className="gi-detail">
      <div className="gi-head">
        <h2>
          {i.title || "Untitled"} <span className="gi-num">#{i.number}</span>
        </h2>
        <div className="gi-head-meta">
          <span className={`gi-pill ${i.state}`}>
            <IssueIcon /> {i.state === "open" ? "Open" : "Closed"}
          </span>
          <span>
            {i.user} opened {relativeTime(Math.floor(i.created / 1000))}
          </span>
        </div>
        <div className="gi-acts">
          {card ? (
            <button className="ui-btn" onClick={props.onShowBoard} title="This issue is on the task board">
              <BoardIcon /> {taskKey(props.tasks.links[card].num)} on the board
            </button>
          ) : (
            <button className="ui-btn" onClick={() => void toBoard()}>
              <BoardIcon /> Add to board
            </button>
          )}
          <button
            className="ui-btn"
            onClick={() => {
              const id = toBoard();
              if (id) props.onStartBranch(id);
            }}
          >
            <BranchIcon /> Start a branch
          </button>
          <button className="ui-btn" disabled={!!busy} onClick={() => void toggleState()}>
            {busy === "Closing…" || busy === "Reopening…" ? busy : i.state === "open" ? "Close issue" : "Reopen"}
          </button>
          <button className="icon-btn" title="Open on GitHub" aria-label="Open on GitHub" onClick={() => void openUrl(i.url)}>
            <OpenIcon />
          </button>
        </div>
      </div>
      <div className="gi-scroll">
        <article className="gi-post">
          <div className="gi-post-head">{i.user}</div>
          <div className="gi-post-body">{i.body.trim() || <span className="gi-faint">No description.</span>}</div>
        </article>
        {comments === null && <div className="gd-empty gd-loading">Loading comments…</div>}
        {comments?.map((c) => (
          <article key={c.id} className="gi-post">
            <div className="gi-post-head">
              {c.user} <span className="gi-faint">· {relativeTime(Math.floor(c.created / 1000))}</span>
            </div>
            <div className="gi-post-body">{c.body}</div>
          </article>
        ))}
        <div className="gi-reply">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Leave a comment (Markdown) — Ctrl+Enter to send"
            rows={3}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="gi-reply-acts">
            <button className="ui-btn primary" disabled={!text.trim() || !!busy} onClick={() => void send()}>
              {busy === "Commenting…" ? busy : "Comment"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function NewIssue(props: { ghr: GhRepo; onClose: () => void; onCreate: (title: string, body: string) => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await props.onCreate(title.trim(), body.trim());
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <GitDialog
      title={`New issue on ${props.ghr.owner}/${props.ghr.repo}`}
      wide
      onClose={props.onClose}
      foot={
        <>
          <button className="ui-btn" onClick={props.onClose}>
            Cancel
          </button>
          <button className="ui-btn primary" disabled={!title.trim() || busy} onClick={() => void submit()} title="Ctrl+Enter">
            {busy ? "Creating…" : "Create issue"}
          </button>
        </>
      }
    >
      <div
        className="gi-new"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void submit();
        }}
      >
        <input autoFocus className="ui-dialog-input" placeholder="Title" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea className="ui-dialog-input gi-new-body" placeholder="Description (Markdown)" aria-label="Description" rows={8} value={body} onChange={(e) => setBody(e.target.value)} />
        {error && <div className="gt-error">{error}</div>}
      </div>
    </GitDialog>
  );
}
