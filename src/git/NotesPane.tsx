import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CodeIcon, CommitIcon, NoteIcon, SearchIcon } from "../editor/icons";
import { errText, gitApi } from "./api";
import { codeLabel, type CodeRef } from "./codeRef";
import { CommitNotes, showNote } from "./CommitNotes";
import { fullDate, RefBadges } from "./HistoryPane";
import { parseCommitInfo, parseLog, parseNameStatus, relativeTime, shortSha, splitPath, type Commit, type CommitFile, type CommitInfo } from "./model";
import { allNotes, commitAxis, entrySummary, groupByFile, matchNote, rangeText, type AxisCommit, type NoteEntry } from "./noteIndex";
import { noteTitle } from "./notes";
import { useRepoNotes } from "./useNotes";
import type { RepoData } from "./useRepo";

type GroupBy = "commit" | "file";
const GROUP_KEY = "banyan.git.notesGroup";
/** 時間軸只列有筆記的提交 */
const ONLY_KEY = "banyan.git.notesOnly";
const loadPref = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const savePref = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 記不住也沒關係 */
  }
};
/** 時間軸一次讀幾個提交（和 History 一樣） */
const PAGE = 400;

/** 選取的筆記；id 空的是時間軸上的提交本身 */
type Pick = { sha: string; id: string };
const pickKey = (p: Pick) => `${p.sha}:${p.id}`;

/**
 * Notes 頁：這個儲存庫所有提交的筆記，依提交或依引用的檔案分組（`noteIndex.ts`）。左邊清單、右邊是選的提交的筆記
 * （和 History 的 Note 分頁同一個 `CommitNotes`，可以直接改）。清單上的行號標籤與筆記裡的引用都交給 History 打開那段程式碼。
 * 依提交是提交的時間軸（`commitAxis`）：每個提交一個節點，有筆記的節點標出來；點了提交才展開它的筆記、右邊打開它的筆記
 * （沒有筆記的提交也可以直接寫）。
 */
export function NotesPane(props: { repo: string; data: RepoData; onShowCommit: (sha: string, code?: CodeRef) => void }) {
  const { repo } = props;
  const notes = useRepoNotes(repo);
  const [group, setGroupRaw] = useState<GroupBy>(() => (loadPref(GROUP_KEY) === "file" ? "file" : "commit"));
  const setGroup = (g: GroupBy) => {
    setGroupRaw(g);
    savePref(GROUP_KEY, g);
  };
  const [onlyNotes, setOnlyRaw] = useState(() => loadPref(ONLY_KEY) === "1");
  const setOnly = (v: boolean) => {
    setOnlyRaw(v);
    savePref(ONLY_KEY, v ? "1" : "0");
  };
  const [q, setQ] = useState("");
  const searching = q.trim() !== "";
  const [sel, setSel] = useState<Pick | null>(null);
  /** 時間軸上展開的提交 */
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const listRef = useRef<HTMLDivElement>(null);

  /* ─── 時間軸的提交（所有分支，和 History 一樣一次讀一頁）；參照變了從頭讀 ─── */
  const [history, setHistory] = useState<Commit[] | null>(null);
  const [more, setMore] = useState(false);
  const logRun = useRef(0);
  const loadHistory = (skip: number) => {
    const run = skip ? logRun.current : ++logRun.current;
    gitApi
      .log(repo, [], skip, PAGE)
      .then((t) => parseLog(t))
      .catch(() => [] as Commit[])
      .then((list) => {
        if (run !== logRun.current) return;
        setHistory((prev) => (skip && prev ? [...prev, ...list] : list));
        setMore(list.length === PAGE);
      });
  };
  useEffect(() => {
    loadHistory(0);
  }, [repo, props.data.refsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const commitBy = useMemo(() => new Map((history ?? []).map((c) => [c.sha, c])), [history]);

  /* ─── 提交的資料（標題、作者、時間）：有筆記的提交一個一個讀，讀不到（rebase 掉了）是 null ─── */
  const [infos, setInfos] = useState<Record<string, CommitInfo | null>>({});
  const entries = useMemo(() => (notes ? allNotes(notes) : []), [notes]);
  const shas = useMemo(() => [...new Set(entries.map((e) => e.sha))], [entries]);
  // 問過的（還在讀的也算）；參照變了（fetch、rebase）從頭讀
  const asked = useRef({ key: "", shas: new Set<string>() });
  useEffect(() => {
    const key = `${repo}\n${props.data.refsKey}`;
    if (asked.current.key !== key) {
      asked.current = { key, shas: new Set() };
      setInfos({});
    }
    const mine = asked.current;
    for (const sha of shas) {
      if (mine.shas.has(sha)) continue;
      mine.shas.add(sha);
      gitApi
        .commitInfo(repo, sha)
        .then((t) => parseCommitInfo(t))
        .catch(() => null)
        .then((info) => asked.current === mine && setInfos((m) => ({ ...m, [sha]: info })));
    }
  }, [shas, repo, props.data.refsKey]);
  /** 提交的資料：時間軸讀到的，或一個一個問的（rebase 掉的是 null） */
  const commitOf = (sha: string): Commit | null | undefined => commitBy.get(sha) ?? infos[sha];
  const infoText = (sha: string) => {
    const i = commitOf(sha);
    return i ? `${i.subject}\n${i.author}\n${i.email}` : "";
  };

  const shown = useMemo(() => entries.filter((e) => matchNote(e, q, infoText(e.sha))), [entries, q, infos, commitBy]); // eslint-disable-line react-hooks/exhaustive-deps
  // 搜尋時只列有找到筆記的提交，而且都展開
  const axis = useMemo(
    () => (group === "commit" ? commitAxis((history ?? []).map((c) => c.sha), shown, onlyNotes || searching, (s) => commitOf(s)?.time) : null),
    [group, history, shown, onlyNotes, searching, infos], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const byFile = useMemo(() => (group === "file" ? groupByFile(shown) : null), [group, shown]);
  const isOpen = (c: AxisCommit) => c.notes.length > 0 && (searching || open.has(c.sha));
  const setOpenOne = (sha: string, on: boolean) =>
    setOpen((s) => {
      if (s.has(sha) === on) return s;
      const n = new Set(s);
      if (on) n.add(sha);
      else n.delete(sha);
      return n;
    });

  // 畫面上的順序（上下鍵）：時間軸是提交，展開的再加上它的筆記
  const order = useMemo<Pick[]>(() => {
    const out: Pick[] = [];
    const push = (e: NoteEntry) => out.push({ sha: e.sha, id: e.note.id });
    if (byFile) {
      for (const f of byFile.files) for (const h of f.hits) push(h.entry);
      for (const e of byFile.unlinked) push(e);
    } else if (axis)
      for (const c of [...axis.rows, ...axis.rest]) {
        out.push({ sha: c.sha, id: "" });
        if (isOpen(c)) for (const n of c.notes) out.push({ sha: c.sha, id: n.id });
      }
    return out;
  }, [byFile, axis, open, searching]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (byFile) {
      // 選的筆記不見了（刪掉、搜尋不到）就選第一份
      if (sel && order.some((p) => pickKey(p) === pickKey(sel))) return;
      setSel(order[0] ?? null);
    } else if (sel && history && !order.some((p) => p.sha === sel.sha)) {
      // 時間軸：點了才看，提交不在軸上了就不選
      setSel(null);
    }
  }, [order]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (p: Pick) => {
    if (p.id) showNote(repo, p.sha, p.id);
    setSel(p);
  };
  /** 點時間軸上的提交：選它（右邊打開它的筆記）並展開；已經選了的再點一次收起來 */
  const clickCommit = (c: AxisCommit) => {
    const cur = sel?.sha === c.sha;
    if (c.notes.length && !searching) setOpenOne(c.sha, !(cur && open.has(c.sha)));
    setSel({ sha: c.sha, id: cur ? sel.id : "" });
  };
  const reveal = (p: Pick) => requestAnimationFrame(() => listRef.current?.querySelector(`[data-pick="${pickKey(p)}"]`)?.scrollIntoView({ block: "nearest" }));
  const onKey = (e: KeyboardEvent) => {
    // 時間軸：右鍵展開、左鍵收起（在筆記上是回到它的提交）
    if (axis && sel && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      e.preventDefault();
      if (e.key === "ArrowRight") setOpenOne(sel.sha, true);
      else if (sel.id && !searching) {
        const p = { sha: sel.sha, id: "" };
        setSel(p);
        reveal(p);
      } else setOpenOne(sel.sha, false);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = sel ? order.findIndex((p) => pickKey(p) === pickKey(sel)) : -1;
    const n = order[i < 0 ? 0 : Math.max(0, Math.min(order.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (!n) return;
    choose(n);
    reveal(n);
  };

  const selKey = sel ? pickKey(sel) : "";
  const noteRow = (e: NoteEntry, rowKey: string, extra?: ReactNode) => {
    const k = pickKey({ sha: e.sha, id: e.note.id });
    const sum = entrySummary(e.note.text);
    return (
      <div
        key={rowKey}
        data-pick={k}
        role="option"
        aria-selected={k === selKey}
        className={`gnp-row${k === selKey ? " on" : ""}`}
        onPointerDown={(ev) => ev.button === 0 && choose({ sha: e.sha, id: e.note.id })}
      >
        <NoteIcon className="gnp-icon" />
        <span className="gnp-main">
          <span className="gnp-title">{noteTitle(e.note)}</span>
          {sum && <span className="gnp-sum">{sum}</span>}
          {extra}
        </span>
        {e.note.updated > 0 && (
          <span className="gnp-when" title={`Edited ${fullDate(e.note.updated / 1000)}`}>
            {relativeTime(e.note.updated / 1000)}
          </span>
        )}
      </div>
    );
  };
  const commitLabel = (sha: string) => {
    const i = commitOf(sha);
    if (i === null) return <span className="gnp-missing">Commit not found (rebased or not fetched)</span>;
    return <span className="gnp-subject">{i?.subject ?? "…"}</span>;
  };

  /** 時間軸上的一個提交：節點（有筆記的標出來）、標題、參照、筆記數；展開時下面是它的筆記 */
  const commitRow = (c: AxisCommit) => {
    const info = commitOf(c.sha);
    const n = c.notes.length;
    const opened = isOpen(c);
    const k = pickKey({ sha: c.sha, id: "" });
    const state = k === selKey ? " on" : sel?.sha === c.sha ? " cur" : "";
    return (
      <section key={c.sha} className={`gnp-tl${n ? " has" : ""}${opened ? " open" : ""}`}>
        <div
          data-pick={k}
          role="option"
          aria-selected={k === selKey}
          aria-expanded={n ? opened : undefined}
          className={`gnp-tl-commit${state}`}
          title={info ? `${info.subject}\n${info.author} · ${fullDate(info.time)}\n${c.sha}` : c.sha}
          onPointerDown={(ev) => ev.button === 0 && clickCommit(c)}
        >
          <span className="gnp-tl-dot" aria-hidden />
          <span className="gnp-tl-main">
            {commitLabel(c.sha)}
            {info && info.refs.length > 0 && <RefBadges refs={info.refs} />}
          </span>
          {n > 0 && (
            <span className="gnp-tl-count" title={`${n} note${n > 1 ? "s" : ""} — click to ${opened ? "hide" : "show"}`}>
              <NoteIcon />
              {n}
            </span>
          )}
          {info && <span className="gnp-meta">{relativeTime(info.time)}</span>}
        </div>
        {opened && c.notes.map((note) => noteRow({ sha: c.sha, note }, `${c.sha}|${note.id}`))}
      </section>
    );
  };

  const total = shown.length;
  return (
    <div className="gh gnp">
      <div className="gh-list-col">
        <div className="gh-tools">
          <label className="gh-search">
            <SearchIcon />
            <input value={q} placeholder="Search notes" onChange={(e) => setQ(e.target.value)} spellCheck={false} data-no-predict />
          </label>
          <div className="gnp-seg" role="radiogroup" aria-label="Group by">
            <span className="gnp-seg-label">Group by</span>
            <button role="radio" aria-checked={group === "commit"} className={group === "commit" ? "on" : ""} onClick={() => setGroup("commit")}>
              <CommitIcon />
              Commit
            </button>
            <button role="radio" aria-checked={group === "file"} className={group === "file" ? "on" : ""} onClick={() => setGroup("file")} title="Group by the files the notes reference">
              <CodeIcon />
              File
            </button>
          </div>
          {group === "commit" && (
            <button
              className={`gnp-only${onlyNotes ? " on" : ""}`}
              aria-pressed={onlyNotes}
              onClick={() => setOnly(!onlyNotes)}
              title={onlyNotes ? "Showing only commits with notes — click to show every commit" : "Show only commits with notes"}
            >
              <NoteIcon />
              With notes
            </button>
          )}
        </div>
        <div className="gh-list gnp-list" ref={listRef} tabIndex={0} onKeyDown={onKey} role="listbox" aria-label="Notes">
          {!notes ? (
            <div className="gd-empty gd-loading">Loading…</div>
          ) : axis ? (
            axis.rows.length || axis.rest.length ? (
              <>
                <div className="gnp-axis">{axis.rows.map(commitRow)}</div>
                {more && !searching && (
                  <button className="gd-more" onClick={() => loadHistory(history?.length ?? 0)}>
                    Load more commits
                  </button>
                )}
                {axis.rest.length > 0 && (
                  <section className="gnp-group gnp-rest">
                    <div className="gnp-head muted" title="Notes on commits that aren't in the history above: older ones not loaded yet, or rebased away">
                      <NoteIcon />
                      <span className="gnp-file">
                        <span>Other commits with notes</span>
                      </span>
                      <span className="gs-n">{axis.rest.length}</span>
                    </div>
                    <div className="gnp-axis">{axis.rest.map(commitRow)}</div>
                  </section>
                )}
              </>
            ) : !history ? (
              <div className="gd-empty gd-loading">Loading…</div>
            ) : (
              <div className="gd-empty">{searching ? "No notes match." : onlyNotes && history.length ? "No commits have notes yet. Turn off “With notes” and pick a commit to write one." : "No commits yet."}</div>
            )
          ) : !entries.length ? (
            <div className="gd-empty">No notes yet. Pick a commit in History and write in its Note tab.</div>
          ) : !total ? (
            <div className="gd-empty">No notes match.</div>
          ) : byFile ? (
            <>
              {byFile.files.map((f) => {
                const { dir, name } = splitPath(f.path);
                return (
                  <section key={f.path} className="gnp-group">
                    <div className="gnp-head" title={f.path}>
                      <CodeIcon />
                      <span className="gnp-file">
                        <span className="gnp-name">{name}</span>
                        {dir && <span className="gnp-dir">{dir}</span>}
                      </span>
                      <span className="gs-n">{f.hits.length}</span>
                    </div>
                    {f.hits.map((h) =>
                      noteRow(
                        h.entry,
                        `${f.path}|${h.entry.sha}|${h.entry.note.id}`,
                        <span className="gnp-refs">
                          {h.refs.map((r) => (
                            <button
                              key={codeLabel(r)}
                              className="gnp-range"
                              title={`Open ${codeLabel(r)} in History`}
                              onPointerDown={(ev) => ev.stopPropagation()}
                              onClick={() => props.onShowCommit(h.entry.sha, r)}
                            >
                              {rangeText(r) ? `L${rangeText(r)}` : "whole file"}
                            </button>
                          ))}
                          <span className="gnp-on">
                            {shortSha(h.entry.sha)} · {commitLabel(h.entry.sha)}
                          </span>
                        </span>,
                      ),
                    )}
                  </section>
                );
              })}
              {byFile.unlinked.length > 0 && (
                <section className="gnp-group">
                  <div className="gnp-head muted">
                    <NoteIcon />
                    <span className="gnp-file">
                      <span className="gnp-name">No code references</span>
                    </span>
                    <span className="gs-n">{byFile.unlinked.length}</span>
                  </div>
                  {byFile.unlinked.map((e) =>
                    noteRow(
                      e,
                      `|${e.sha}|${e.note.id}`,
                      <span className="gnp-refs">
                        <span className="gnp-on">
                          {shortSha(e.sha)} · {commitLabel(e.sha)}
                        </span>
                      </span>,
                    ),
                  )}
                </section>
              )}
            </>
          ) : null}
        </div>
      </div>
      <div className="gh-detail-col">
        {sel && notes ? (
          <NoteDetail
            key={sel.sha}
            repo={repo}
            sha={sel.sha}
            id={sel.id}
            info={commitOf(sel.sha)}
            data={props.data}
            onShowCommit={props.onShowCommit}
            onActive={(id) => {
              setSel({ sha: sel.sha, id });
              // 在沒有筆記的提交寫了第一份：時間軸上展開它
              setOpenOne(sel.sha, true);
            }}
          />
        ) : (
          <div className="gd-empty">{axis ? "Click a commit on the timeline to see its notes." : entries.length ? "Select a note." : ""}</div>
        )}
      </div>
    </div>
  );
}

/** 右邊：選的筆記所在提交的一組筆記（可以直接改），上面是提交的資料與「Show in History」 */
function NoteDetail(props: {
  repo: string;
  sha: string;
  id: string;
  info: Commit | null | undefined;
  data: RepoData;
  onShowCommit: (sha: string, code?: CodeRef) => void;
  onActive: (id: string) => void;
}) {
  const notes = useRepoNotes(props.repo);
  const [files, setFiles] = useState<CommitFile[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const { info } = props;
  // 挑選框把這個提交改了的檔案排前面
  useEffect(() => {
    if (!info) return;
    let alive = true;
    gitApi
      .commitFiles(props.repo, info.sha, info.parents[0] ?? null)
      .then((t) => alive && setFiles(parseNameStatus(t)))
      .catch((e) => alive && setErr(errText(e)));
    return () => {
      alive = false;
    };
  }, [info, props.repo]);
  return (
    <div className="gh-detail">
      <div className="gh-note-head gnp-detail-head">
        <div className="gnp-detail-text">
          <div className="gh-note-subject">{info ? info.subject : info === null ? "Commit not found" : "…"}</div>
          <div className="gh-note-meta">
            {info && (
              <>
                <span>{info.author}</span>
                <span>·</span>
                <span>{fullDate(info.time)}</span>
                <span>·</span>
              </>
            )}
            <button className="gh-sha-btn" title="Copy SHA" onClick={() => void navigator.clipboard.writeText(props.sha)}>
              {shortSha(props.sha)}
            </button>
            {info && info.refs.length > 0 && <RefBadges refs={info.refs} />}
            {err && <span className="gnp-missing">{err}</span>}
          </div>
        </div>
        {info && (
          <button className="gd-btn" onClick={() => props.onShowCommit(props.sha)} title="Open this commit in History">
            <CommitIcon />
            Show in History
          </button>
        )}
      </div>
      {notes && (
        <CommitNotes
          repo={props.repo}
          sha={props.sha}
          notes={notes}
          files={files}
          onOpenCode={(ref) => props.onShowCommit(props.sha, ref)}
          remotes={props.data.remotes}
          show={props.id || undefined}
          onActive={props.onActive}
        />
      )}
    </div>
  );
}
