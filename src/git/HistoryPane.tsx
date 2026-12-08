import { searchWords } from "../util/basics";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { BranchIcon, CloseIcon, CopyIcon, NoteIcon, SearchIcon, SnapshotIcon, TagIcon, UndoIcon } from "../editor/icons";
import { dateKey, dayTitle, weekdayShort } from "../journal/journal";
import { alertDialog, confirmDialog, promptDialog, toast } from "../ui/dialogs";
import { Menu, MenuRow, MenuSep } from "../ui/Menu";
import type { GitAccount } from "./accounts";
import { errText, gitApi } from "./api";
import { parseDiff, type DiffFile } from "./diff";
import { DiffView } from "./DiffView";
import { graphColor, graphWidth, layoutGraph, rowSegments, type GraphRow } from "./graph";
import { parseCommitInfo, parseLog, parseNameStatus, relativeTime, shortSha, splitPath, type Commit, type CommitFile, type CommitInfo, type RefLabel, type Remote, type Snapshot } from "./model";
import { codeRefMarkdown, type CodeRef } from "./codeRef";
import { addToNote, CommitNotes } from "./CommitNotes";
import { CodeFileView } from "./CodeRefUi";
import { hasNotes, notesHint, notesOf, notesText, type RepoNotes } from "./notes";
import { useRepoNotes } from "./useNotes";
import { runOp, type RepoData } from "./useRepo";

const PAGE = 400;
/** 右邊看提交的哪一面：改的檔案與差異，或這個提交的筆記（換提交時留在同一面） */
type DetailTab = "changes" | "note";
const DETAIL_KEY = "banyan.git.detail";
const ROW_H = 26;
const LANE_W = 12;

/** 完整的日期時間（日期用 journal.ts，時間 24 小時制） */
export function fullDate(sec: number): string {
  const d = new Date(sec * 1000);
  const k = dateKey(d);
  return `${weekdayShort(k)}, ${dayTitle(k)} ${d.getFullYear()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 提交上的參照標籤 */
export function RefBadges(props: { refs: RefLabel[] }) {
  return (
    <>
      {props.refs.map((r) => (
        <span key={`${r.kind}:${r.name}`} className={`gh-ref ${r.kind}${r.current ? " current" : ""}`} title={r.kind === "remote" ? `Remote branch ${r.name}` : r.kind === "tag" ? `Tag ${r.name}` : r.name}>
          {r.kind === "tag" ? <TagIcon /> : null}
          {r.name}
        </span>
      ))}
    </>
  );
}

/** 一列的提交圖（SVG） */
function GraphCell(props: { row: GraphRow; sha: string; width: number; merge: boolean }) {
  const x = (c: number) => 8 + c * LANE_W;
  const y = (v: 0 | 1 | 2) => (v * ROW_H) / 2;
  const { row } = props;
  return (
    <svg className="gh-graph" width={props.width} height={ROW_H} aria-hidden>
      {rowSegments(row, props.sha).map(([c1, v1, c2, v2, color], i) => {
        const [x1, y1, x2, y2] = [x(c1), y(v1), x(c2), y(v2)];
        const d = x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`;
        return <path key={i} d={d} stroke={graphColor(color)} strokeWidth={2} fill="none" />;
      })}
      <circle cx={x(row.col)} cy={ROW_H / 2} r={props.merge ? 3 : 4} fill={props.merge ? "var(--ed-bg)" : graphColor(row.color)} stroke={graphColor(row.color)} strokeWidth={2} />
    </svg>
  );
}

/**
 * 歷史（參考 Fork 的 commit list）：中間是提交清單與提交圖，右邊是選取的提交的資料、改的檔案與差異。
 * filter：只看某個分支、標籤的歷史（側邊欄點的）；pinned：要顯示的提交（例如 stash），不一定在清單裡。
 */
export function HistoryPane(props: {
  repo: string;
  data: RepoData;
  account: GitAccount | null;
  reload: () => Promise<void>;
  filter: string | null;
  onFilter: (ref: string | null) => void;
  pinned: string | null;
  onPinned: (sha: string | null) => void;
  /** 還原本機快照的檔案（files 空的是全部） */
  onRestoreSnapshot: (s: Snapshot, files: string[]) => void;
  /** 從別的地方（Notes 頁）打開某個提交：有 code 就在 Changes 打開那段程式碼，沒有就看筆記；n 每次不同 */
  jump?: { sha: string; code?: CodeRef; n: number } | null;
}) {
  const { repo, data, reload } = props;
  const [commits, setCommits] = useState<Commit[] | null>(null);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; c: Commit } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const notes = useRepoNotes(repo);
  const [tab, setTabRaw] = useState<DetailTab>(() => {
    try {
      return localStorage.getItem(DETAIL_KEY) === "note" ? "note" : "changes";
    } catch {
      return "changes";
    }
  });
  const setTab = (t: DetailTab) => {
    setTabRaw(t);
    try {
      localStorage.setItem(DETAIL_KEY, t);
    } catch {
      /* 記不住也沒關係 */
    }
  };

  const load = (skip: number) =>
    gitApi
      .log(repo, props.filter ? [props.filter] : [], skip, PAGE)
      .then((t) => {
        const list = parseLog(t);
        setCommits((prev) => (skip && prev ? [...prev, ...list] : list));
        setMore(list.length === PAGE);
        setErr(null);
      })
      .catch((e) => setErr(errText(e)));
  // 參照變了（提交、切換、fetch）才重新讀
  useEffect(() => {
    void load(0);
  }, [repo, props.filter, data.refsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const words = searchWords(q);
  const shown = useMemo(
    // 搜尋也找筆記的內容
    () => (commits ?? []).filter((c) => words.every((w) => `${c.subject}\n${c.author}\n${c.email}\n${c.sha}\n${notes ? notesText(notesOf(notes, c.sha)) : ""}`.toLowerCase().includes(w))),
    [commits, q, words.length ? notes : null], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // 搜尋時提交不連續，不畫提交圖
  const rows = useMemo(() => (words.length ? null : layoutGraph(shown)), [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const gw = rows ? Math.min(12, Math.max(1, ...rows.map(graphWidth))) * LANE_W + 8 : 0;

  useEffect(() => {
    if (props.pinned) return;
    if (!sel || !shown.some((c) => c.sha === sel)) setSel(shown[0]?.sha ?? null);
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = props.pinned ?? sel;
  const jump = props.jump && props.jump.sha === current ? props.jump : null;
  useEffect(() => {
    if (!props.jump) return;
    setTab(props.jump.code ? "changes" : "note");
    const sha = props.jump.sha;
    requestAnimationFrame(() => listRef.current?.querySelector(`[data-sha="${sha}"]`)?.scrollIntoView({ block: "center" }));
  }, [props.jump?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = shown.findIndex((c) => c.sha === sel);
    const n = shown[Math.max(0, Math.min(shown.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (!n) return;
    props.onPinned(null);
    setSel(n.sha);
    listRef.current?.querySelector(`[data-sha="${n.sha}"]`)?.scrollIntoView({ block: "nearest" });
  };

  /* ─── 提交的右鍵選單 ─── */
  const branch = data.status?.branch.branch ?? null;
  const act = async (what: string, c: Commit) => {
    setMenu(null);
    switch (what) {
      case "copy-sha":
        return navigator.clipboard.writeText(c.sha);
      case "copy-msg":
        return navigator.clipboard.writeText(c.subject);
      case "checkout": {
        if (!(await confirmDialog({ title: "Check out this commit?", message: `You'll be on ${shortSha(c.sha)} without a branch (detached HEAD). Create a branch before committing to keep your work.`, ok: "Check out" }))) return;
        return runOp("Couldn't check out", () => gitApi.checkout(repo, c.sha, "detach"), reload);
      }
      case "branch": {
        const name = await promptDialog({ title: "New branch", message: `Create a branch at ${shortSha(c.sha)} and switch to it.`, ok: "Create branch" });
        if (name?.trim()) return runOp("Couldn't create the branch", () => gitApi.branchCreate(repo, name.trim(), c.sha, true), reload);
        return;
      }
      case "tag": {
        const name = await promptDialog({ title: "New tag", message: `Tag ${shortSha(c.sha)}.`, ok: "Create tag" });
        if (name?.trim()) return runOp("Couldn't create the tag", () => gitApi.tagCreate(repo, name.trim(), c.sha, null), reload);
        return;
      }
      case "cherry-pick":
      case "revert": {
        const r = await runOp(what === "revert" ? "Couldn't revert" : "Couldn't cherry-pick", () => gitApi.integrate(repo, what, c.sha, props.account), reload);
        if (r && r.code !== 0) void alertDialog({ title: what === "revert" ? "Revert stopped" : "Cherry-pick stopped", message: `${(r.stderr || r.stdout).trim()}\n\nResolve the conflicts in Changes, then commit — or abort.` });
        return;
      }
      case "soft":
      case "mixed":
      case "hard": {
        if (!branch) return alertDialog("Check out a branch first.");
        const before = data.status?.branch.oid;
        if (what === "hard" && !(await confirmDialog({ title: `Reset ${branch} to ${shortSha(c.sha)}?`, message: "Uncommitted changes in your working folder will be lost.", ok: "Reset", danger: true }))) return;
        const r = await runOp("Couldn't reset", () => gitApi.reset(repo, c.sha, what), reload);
        if (r !== undefined && before && what !== "hard") {
          toast({ text: `Reset ${branch} to ${shortSha(c.sha)}`, action: { label: "Undo", run: () => void runOp("Couldn't undo", () => gitApi.reset(repo, before, "soft"), reload) } });
        }
        return;
      }
    }
  };

  const filterLabel = props.filter;
  return (
    <div className="gh">
      <div className="gh-list-col">
        <div className="gh-tools">
          {filterLabel && (
            <span className="gh-filter" title="Showing the history of this branch">
              <BranchIcon />
              {filterLabel}
              <button className="icon-btn" onClick={() => props.onFilter(null)} title="Show all branches" aria-label="Show all branches">
                <CloseIcon />
              </button>
            </span>
          )}
          <label className="gh-search">
            <SearchIcon />
            <input value={q} placeholder="Search commits" onChange={(e) => setQ(e.target.value)} spellCheck={false} data-no-predict />
          </label>
        </div>
        <div className="gh-list" ref={listRef} tabIndex={0} onKeyDown={onKey} role="listbox" aria-label="Commits">
          {err && <div className="gd-empty">{err}</div>}
          {commits && !shown.length && !err && <div className="gd-empty">{commits.length ? "No commits match." : "No commits yet."}</div>}
          {shown.map((c, i) => {
            const cn = notes ? notesOf(notes, c.sha) : [];
            return (
            <div
              key={c.sha}
              data-sha={c.sha}
              role="option"
              aria-selected={current === c.sha}
              className={`gh-row${current === c.sha ? " on" : ""}`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                props.onPinned(null);
                setSel(c.sha);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                props.onPinned(null);
                setSel(c.sha);
                setMenu({ x: e.clientX, y: e.clientY, c });
              }}
            >
              {rows && <GraphCell row={rows[i]} sha={c.sha} width={gw} merge={c.parents.length > 1} />}
              <span className="gh-subject">
                <RefBadges refs={c.refs} />
                <span className="gh-text">{c.subject}</span>
                {hasNotes(cn) && (
                  <button
                    className="gh-note-mark"
                    title={notesHint(cn)}
                    aria-label="Open the note"
                    onPointerDown={(e) => e.button === 0 && setTab("note")}
                  >
                    <NoteIcon />
                  </button>
                )}
              </span>
              <span className="gh-author">{c.author}</span>
              <span className="gh-date" title={fullDate(c.time)}>
                {relativeTime(c.time)}
              </span>
              <span className="gh-sha">{shortSha(c.sha)}</span>
            </div>
            );
          })}
          {more && !q && (
            <button className="gd-more" onClick={() => void load(commits?.length ?? 0)}>
              Load more commits
            </button>
          )}
        </div>
      </div>
      <div className="gh-detail-col">{current ? (
          <CommitDetail
            key={current}
            repo={repo}
            sha={current}
            onOpen={(s) => (props.onPinned(null), setSel(s))}
            snapshot={data.snapshots.find((s) => s.sha === current) ?? null}
            onRestore={props.onRestoreSnapshot}
            tab={tab}
            onTab={setTab}
            notes={notes}
            remotes={data.remotes}
            jump={jump}
          />
        ) : (
          <div className="gd-empty">Select a commit.</div>
        )}</div>
      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <MenuRow icon={<CopyIcon />} label="Copy SHA" onClick={() => void act("copy-sha", menu.c)} />
          <MenuRow icon={<CopyIcon />} label="Copy message" onClick={() => void act("copy-msg", menu.c)} />
          <MenuSep />
          <MenuRow icon={<BranchIcon />} label="New branch here…" onClick={() => void act("branch", menu.c)} />
          <MenuRow icon={<TagIcon />} label="New tag here…" onClick={() => void act("tag", menu.c)} />
          <MenuRow label="Check out this commit…" onClick={() => void act("checkout", menu.c)} />
          <MenuSep />
          <MenuRow label={branch ? `Cherry-pick into ${branch}` : "Cherry-pick"} disabled={!branch} onClick={() => void act("cherry-pick", menu.c)} />
          <MenuRow icon={<UndoIcon />} label="Revert this commit" onClick={() => void act("revert", menu.c)} />
          <MenuSep />
          <MenuRow label={`Reset ${branch ?? "branch"} here (soft)`} hint="keep changes staged" disabled={!branch} onClick={() => void act("soft", menu.c)} />
          <MenuRow label={`Reset ${branch ?? "branch"} here (mixed)`} hint="keep changes" disabled={!branch} onClick={() => void act("mixed", menu.c)} />
          <MenuRow label={`Reset ${branch ?? "branch"} here (hard)…`} danger disabled={!branch} onClick={() => void act("hard", menu.c)} />
        </Menu>
      )}
    </div>
  );
}

/** 一個提交的資料：訊息、作者、日期、父提交、改的檔案與差異 */
function CommitDetail(props: {
  repo: string;
  sha: string;
  onOpen: (sha: string) => void;
  snapshot: Snapshot | null;
  onRestore: (s: Snapshot, files: string[]) => void;
  tab: DetailTab;
  onTab: (t: DetailTab) => void;
  /** 這個儲存庫的提交筆記（還沒讀好是 null） */
  notes: RepoNotes | null;
  /** 遠端（程式碼引用的網頁連結） */
  remotes: Remote[];
  /** 打開時要看的程式碼（Notes 頁點的引用） */
  jump?: { code?: CodeRef; n: number } | null;
}) {
  const [info, setInfo] = useState<CommitInfo | null>(null);
  const [files, setFiles] = useState<CommitFile[] | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [diff, setDiff] = useState<DiffFile[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  /** 筆記的程式碼引用：改了的檔案在差異上標出那幾行；沒改的檔案直接看提交裡的檔案 */
  const [focus, setFocus] = useState<CodeRef | null>(null);
  const [plain, setPlain] = useState<(CodeRef & { changed?: boolean }) | null>(null);
  const openCode = (ref: CodeRef) => {
    props.onTab("changes");
    if (files?.some((f) => f.path === ref.path)) {
      setPlain(null);
      setFile(ref.path);
      setFocus(ref);
    } else setPlain(ref);
  };
  // 引用的行不在這個檔案的差異裡（沒改到的地方）：改成看整個檔案
  useEffect(() => {
    if (!focus?.start || !diff || focus.path !== file) return;
    const end = focus.end ?? focus.start;
    const shown = diff.some((d) => d.hunks.some((h) => h.lines.some((l) => l.new !== undefined && l.new >= focus.start! && l.new <= end)));
    if (!shown) setPlain({ ...focus, changed: true });
  }, [diff, focus, file]);
  // Notes 頁點的引用：檔案清單讀好後打開（每個 n 一次）
  const jumped = useRef(0);
  useEffect(() => {
    const j = props.jump;
    if (!j?.code || !files || jumped.current === j.n) return;
    jumped.current = j.n;
    openCode(j.code);
  }, [files, props.jump?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const toastAdded = (title: string) => toast({ text: `Added to “${title}”`, action: { label: "Open", run: () => props.onTab("note") } });
  const pickFile = (p: string) => {
    setPlain(null);
    setFocus(null);
    setFile(p);
  };
  useEffect(() => {
    let alive = true;
    gitApi
      .commitInfo(props.repo, props.sha)
      .then(async (t) => {
        const i = parseCommitInfo(t);
        if (!alive || !i) return;
        setInfo(i);
        const fs = parseNameStatus(await gitApi.commitFiles(props.repo, i.sha, i.parents[0] ?? null));
        if (!alive) return;
        setFiles(fs);
        setFile(fs[0]?.path ?? null);
      })
      .catch((e) => alive && setErr(errText(e)));
    return () => {
      alive = false;
    };
  }, [props.repo, props.sha]);
  useEffect(() => {
    if (!info || !file) return setDiff(null);
    let alive = true;
    setDiff(null);
    const f = files?.find((x) => x.path === file);
    gitApi
      .diff(props.repo, "commit", f?.orig ? [f.orig, f.path] : [file], { sha: info.sha, parent: info.parents[0] ?? null })
      .then((t) => alive && setDiff(parseDiff(t)))
      .catch((e) => alive && setErr(errText(e)));
    return () => {
      alive = false;
    };
  }, [info, file]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <div className="gd-empty">{err}</div>;
  if (!info) return <div className="gd-empty gd-loading">Loading…</div>;
  const noted = props.notes ? hasNotes(notesOf(props.notes, info.sha)) : false;
  const tabs = (
    <div className="gh-tabs" role="tablist" aria-label="Commit">
      <button role="tab" aria-selected={props.tab === "changes"} className={`gh-tab${props.tab === "changes" ? " on" : ""}`} onClick={() => props.onTab("changes")}>
        Changes
        {files && <span className="gh-tab-count">{files.length}</span>}
      </button>
      <button role="tab" aria-selected={props.tab === "note"} className={`gh-tab${props.tab === "note" ? " on" : ""}`} onClick={() => props.onTab("note")} title="Your own notes on this commit (saved in your Banyan folder, never pushed to Git)">
        <NoteIcon />
        Note
        {noted && <span className="gh-tab-dot" aria-label="has notes" />}
      </button>
    </div>
  );
  if (props.tab === "note")
    return (
      <div className="gh-detail">
        {tabs}
        <div className="gh-note-head">
          <div className="gh-note-subject">{info.subject}</div>
          <div className="gh-note-meta">
            <span>{info.author}</span>
            <span>·</span>
            <span>{fullDate(info.time)}</span>
            <span>·</span>
            <button className="gh-sha-btn" title="Copy SHA" onClick={() => void navigator.clipboard.writeText(info.sha)}>
              {shortSha(info.sha)}
            </button>
            {info.refs.length > 0 && <RefBadges refs={info.refs} />}
          </div>
        </div>
        {props.notes ? (
          <CommitNotes repo={props.repo} sha={info.sha} notes={props.notes} files={files} onOpenCode={openCode} remotes={props.remotes} />
        ) : (
          <div className="gd-empty gd-loading">Loading…</div>
        )}
      </div>
    );
  return (
    <div className="gh-detail">
      {tabs}
      {props.snapshot && (
        <div className="gh-snap">
          <SnapshotIcon />
          <span className="gh-snap-text">Local snapshot · only on this computer, never pushed</span>
          {file && (
            <button className="gd-btn" onClick={() => props.onRestore(props.snapshot!, [file])} title={`Put ${file} back the way it was in this snapshot`}>
              Restore file
            </button>
          )}
          <button className="gd-btn primary" onClick={() => props.onRestore(props.snapshot!, [])} title="Put every file back the way it was (a backup snapshot is taken first)">
            Restore all
          </button>
        </div>
      )}
      <div className="gh-info">
        <div className="gh-info-subject">{info.subject}</div>
        {info.body && <pre className="gh-info-body">{info.body}</pre>}
        <dl className="gh-meta">
          <dt>Author</dt>
          <dd>
            {info.author} <span className="gh-faint">&lt;{info.email}&gt;</span>
          </dd>
          <dt>Date</dt>
          <dd>{fullDate(info.time)}</dd>
          {(info.committer !== info.author || info.committerTime !== info.time) && (
            <>
              <dt>Committer</dt>
              <dd>
                {info.committer} · {fullDate(info.committerTime)}
              </dd>
            </>
          )}
          <dt>Commit</dt>
          <dd>
            <button className="gh-sha-btn" title="Copy SHA" onClick={() => void navigator.clipboard.writeText(info.sha)}>
              {info.sha.slice(0, 12)}
            </button>
          </dd>
          {info.parents.length > 0 && (
            <>
              <dt>{info.parents.length > 1 ? "Parents" : "Parent"}</dt>
              <dd>
                {info.parents.map((p) => (
                  <button key={p} className="gh-sha-btn" onClick={() => props.onOpen(p)} title="Go to this commit">
                    {shortSha(p)}
                  </button>
                ))}
              </dd>
            </>
          )}
          {info.refs.length > 0 && (
            <>
              <dt>Refs</dt>
              <dd>
                <RefBadges refs={info.refs} />
              </dd>
            </>
          )}
        </dl>
        <div className="gh-files">
          {(files ?? []).map((f) => {
            const { name, dir } = splitPath(f.path);
            const kind = f.status === "A" ? "add" : f.status === "D" ? "del" : f.status === "R" ? "ren" : "mod";
            return (
              <button key={f.path} className={`gc-row${file === f.path ? " on" : ""}`} onClick={() => pickFile(f.path)} title={f.orig ? `${f.orig} → ${f.path}` : f.path}>
                <span className={`gc-badge ${kind}`}>{f.status === "A" ? "+" : f.status === "D" ? "−" : f.status === "R" ? "→" : "•"}</span>
                <span className="gc-name">{name}</span>
                <span className="gc-dir">{dir}</span>
              </button>
            );
          })}
          {files && !files.length && <div className="gh-faint gh-nofiles">No file changes{info.parents.length > 1 ? " against the first parent" : ""}.</div>}
        </div>
      </div>
      <div className="gh-diff">
        {plain ? (
          <CodeFileView
            repo={props.repo}
            sha={info.sha}
            code={plain}
            hint={plain.changed ? "these lines aren't part of the change" : "not changed in this commit"}
            remotes={props.remotes}
            onAdd={(md) => toastAdded(addToNote(props.repo, info.sha, md))}
            onClose={() => (setPlain(null), setFocus(null), setFile(plain.changed ? plain.path : file))}
          />
        ) : (
          file && (
            <DiffView
              files={diff}
              mode="commit"
              focus={focus && focus.path === file && focus.start ? { start: focus.start, end: focus.end ?? focus.start } : null}
              onQuote={(f, lines) => {
                const path = f.newPath ?? f.oldPath ?? file;
                const nums = lines.map((l) => l.new!);
                const md = codeRefMarkdown({ path, start: Math.min(...nums), end: Math.max(...nums) }, lines.map((l) => l.text).join("\n"));
                toastAdded(addToNote(props.repo, info.sha, md));
              }}
            />
          )
        )}
      </div>
    </div>
  );
}
