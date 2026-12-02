import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CopyIcon, FolderIcon, MinusIcon, PlusIcon, TrashIcon, UndoIcon, ArchiveIcon } from "../editor/icons";
import { confirmDialog, toast } from "../ui/dialogs";
import { Menu, MenuRow, MenuSep } from "../ui/Menu";
import { accountLabel, type GitAccount } from "./accounts";
import { errText, gitApi, joinPath, reveal } from "./api";
import { parseDiff, type DiffFile } from "./diff";
import { DiffView } from "./DiffView";
import { changeBadge, groupChanges, parseCommitInfo, splitPath, type FileChange } from "./model";
import { runOp, type RepoData } from "./useRepo";
import { addIgnores, ignoreChoices, LFS_PRESETS, lfsTrack } from "./gitFiles";
import { editRepoFile } from "./RepoSettings";
import { cardByNum, completeTasks, mentionTask, taskKey, taskOfBranch, taskRefs, type RepoTasks } from "./tasks";
import { changeTasks, tasksReady, useRepoTasks } from "./useTasks";

type Side = "conflicted" | "staged" | "unstaged";
const keyOf = (side: Side, path: string) => `${side}\0${path}`;
const sideOf = (key: string) => key.split("\0")[0] as Side;
const pathOf = (key: string) => key.split("\0")[1];

/** 大檔案種類（LFS 預設組合裡有的副檔名）才在右鍵選單提供「Track with LFS」 */
const LFS_EXTS = new Set(LFS_PRESETS.flatMap((p) => p.patterns.map((x) => x.replace(/^\*/, "").toLowerCase())));
const lfsCandidate = (path: string) => {
  const m = /\.[^./]+$/.exec(path);
  return !!m && LFS_EXTS.has(m[0].toLowerCase());
};

/** 合併、cherry-pick 的預設訊息（拿掉 # 開頭的說明） */
const cleanMsg = (m: string) =>
  m
    .split("\n")
    .filter((l) => !l.startsWith("#"))
    .join("\n")
    .trim();

/**
 * 變更（參考 Fork 的 Local Changes 與 GitHub Desktop 的提交框）：左邊是衝突、已暫存、未暫存三組檔案與提交框，右邊是差異。
 */
export function ChangesPane(props: { repo: string; data: RepoData; account: GitAccount | null; reload: () => Promise<void> }) {
  const { repo, data, reload } = props;
  const groups = useMemo(() => groupChanges(data.status?.files ?? []), [data.status]);
  const rows = useMemo(
    () => [
      ...groups.conflicted.map((f) => ({ side: "conflicted" as Side, f })),
      ...groups.staged.map((f) => ({ side: "staged" as Side, f })),
      ...groups.unstaged.map((f) => ({ side: "unstaged" as Side, f })),
    ],
    [groups],
  );
  const [sel, setSel] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // 選的檔案不見了（暫存、提交之後）：跟到另一邊的同一個檔案，不然選第一個
  useEffect(() => {
    const keys = new Set(rows.map((r) => keyOf(r.side, r.f.path)));
    setSel((s) => {
      const kept = s.filter((k) => keys.has(k));
      if (kept.length) return kept.length === s.length ? s : kept;
      const moved = s.map((k) => rows.find((r) => r.f.path === pathOf(k))).filter(Boolean);
      if (moved.length) return [keyOf(moved[0]!.side, moved[0]!.f.path)];
      return rows.length ? [keyOf(rows[0].side, rows[0].f.path)] : [];
    });
  }, [rows]);

  const fileOf = (k: string) => rows.find((r) => keyOf(r.side, r.f.path) === k)?.f;
  const focus = sel.length === 1 ? sel[0] : null;
  const focusFile = focus ? fileOf(focus) : undefined;

  /* ─── 差異 ─── */
  const [diff, setDiff] = useState<DiffFile[] | null>(null);
  const [diffErr, setDiffErr] = useState<string | null>(null);
  const diffKind = focus && focusFile ? (sideOf(focus) === "staged" ? "staged" : focusFile.untracked ? "untracked" : "unstaged") : null;
  useEffect(() => {
    if (!focus || !focusFile || !diffKind) return setDiff(null);
    let alive = true;
    setDiffErr(null);
    const files = focusFile.orig && diffKind === "staged" ? [focusFile.orig, focusFile.path] : [focusFile.path];
    gitApi
      .diff(repo, diffKind, files)
      .then((t) => alive && setDiff(parseDiff(t)))
      .catch((e) => alive && setDiffErr(errText(e)));
    return () => {
      alive = false;
    };
    // data：狀態變了（別的程式改了檔案）就重新讀
  }, [repo, focus, diffKind, data]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ─── 操作 ─── */
  const stage = (paths: string[]) => paths.length && runOp("Couldn't stage", () => gitApi.stage(repo, paths), reload);
  const unstage = (paths: string[]) => paths.length && runOp("Couldn't unstage", () => gitApi.unstage(repo, paths), reload);
  const discard = async (fs: FileChange[]) => {
    if (!fs.length) return;
    const tracked = fs.filter((f) => !f.untracked).map((f) => f.path);
    const untracked = fs.filter((f) => f.untracked).map((f) => f.path);
    const id = await runOp("Couldn't discard changes", () => gitApi.discard(repo, tracked, untracked), reload);
    if (id === undefined) return;
    toast({
      text: fs.length === 1 ? `Discarded changes in ${splitPath(fs[0].path).name}` : `Discarded changes in ${fs.length} files`,
      action: { label: "Undo", run: () => void runOp("Couldn't restore the files", () => gitApi.discardUndo(repo, id), reload) },
    });
  };
  const selected = () => sel.map((k) => ({ side: sideOf(k), f: fileOf(k) })).filter((x): x is { side: Side; f: FileChange } => !!x.f);
  const toggleStage = () => {
    const s = selected();
    if (s.every((x) => x.side === "staged")) void unstage(s.map((x) => x.f.path));
    else void stage(s.filter((x) => x.side !== "staged").map((x) => x.f.path));
  };
  const onPatch = (patch: string, action: "stage" | "unstage" | "discard") => {
    if (action === "discard") {
      void runOp("Couldn't discard", () => gitApi.apply(repo, patch, false, true), reload).then((r) => {
        if (r === undefined) return;
        // 復原：把同一個 patch 正著套回工作目錄
        toast({ text: "Discarded the lines", action: { label: "Undo", run: () => void runOp("Couldn't restore", () => gitApi.apply(repo, patch, false, false), reload) } });
      });
    } else {
      void runOp(action === "stage" ? "Couldn't stage" : "Couldn't unstage", () => gitApi.apply(repo, patch, true, action === "unstage"), reload);
    }
  };

  /* ─── 選取與鍵盤 ─── */
  const click = (k: string, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    const keys = rows.map((r) => keyOf(r.side, r.f.path));
    if (e.shiftKey && anchor) {
      const [a, b] = [keys.indexOf(anchor), keys.indexOf(k)].sort((x, y) => x - y);
      setSel(keys.slice(a, b + 1));
    } else if (e.ctrlKey || e.metaKey) {
      setSel((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
      setAnchor(k);
    } else {
      setSel([k]);
      setAnchor(k);
    }
  };
  const onKey = (e: KeyboardEvent) => {
    const keys = rows.map((r) => keyOf(r.side, r.f.path));
    if (!keys.length) return;
    const at = keys.indexOf(sel[sel.length - 1] ?? "");
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const k = keys[Math.max(0, Math.min(keys.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
      setSel([k]);
      setAnchor(k);
      listRef.current?.querySelector(`[data-key="${CSS.escape(k)}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === " ") {
      e.preventDefault();
      toggleStage();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      const fs = selected().filter((x) => x.side === "unstaged").map((x) => x.f);
      if (fs.length) void discard(fs);
    } else if (e.key === "a" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      setSel(keys);
    } else if (e.key === "Escape" && sel.length > 1) {
      setSel(sel.slice(-1));
    }
  };

  /* ─── 提交 ─── */
  const [summary, setSummary] = useState("");
  const [desc, setDesc] = useState("");
  const [amend, setAmend] = useState(false);
  const [committing, setCommitting] = useState(false);
  /** 在卡片的分支上（`T-12-…`）：提交訊息自動提到它，勾了 Complete 寫成 `Fixes T-12` */
  const tasks = useRepoTasks(repo);
  const taskNum = taskOfBranch(data.status?.branch.branch);
  const taskCard = tasks && taskNum ? cardByNum(tasks, taskNum) : undefined;
  const taskIssue = tasks && taskCard ? tasks.links[taskCard.id]?.issue : undefined;
  const [closeTask, setCloseTask] = useState(false);
  // 合併、cherry-pick 衝突時預先填好 git 的訊息
  const mergeFilled = useRef<string | null>(null);
  useEffect(() => {
    if (data.op && data.mergeMsg && mergeFilled.current !== data.mergeMsg && !summary && !desc) {
      const m = cleanMsg(data.mergeMsg);
      const nl = m.indexOf("\n");
      setSummary(nl < 0 ? m : m.slice(0, nl));
      setDesc(nl < 0 ? "" : m.slice(nl + 1).trim());
      mergeFilled.current = data.mergeMsg;
    }
  }, [data.op, data.mergeMsg]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleAmend = async (on: boolean) => {
    setAmend(on);
    if (on && !summary.trim() && data.status?.branch.oid) {
      const info = parseCommitInfo(await gitApi.commitInfo(repo, data.status.branch.oid).catch(() => ""));
      if (info) {
        setSummary(info.subject);
        setDesc(info.body);
      }
    }
  };
  const nothingStaged = !groups.staged.length;
  const canCommit = !committing && !groups.conflicted.length && (amend || !!summary.trim()) && (amend || !nothingStaged || groups.unstaged.length > 0 || !!data.op);
  const commit = async () => {
    if (!canCommit) return;
    const typed = desc.trim() ? `${summary.trim()}\n\n${desc.trim()}` : summary.trim();
    const message = taskCard && taskNum && !amend ? mentionTask(typed, taskNum, closeTask, taskIssue) : typed;
    setCommitting(true);
    try {
      // 沒有暫存任何檔案：全部暫存再提交（GitHub Desktop 的做法）
      if (nothingStaged && !amend && !data.op && groups.unstaged.length) {
        const ok = await confirmDialog({ title: "Commit all changes?", message: "Nothing is staged. Stage all changed files and commit them?", ok: "Stage all and commit" });
        if (!ok) return;
        await gitApi.stage(repo, groups.unstaged.map((f) => f.path));
      }
      const before = data.status?.branch.oid ?? null;
      const done = await runOp("Couldn't commit", () => gitApi.commit(repo, message, amend, props.account), reload);
      if (done === undefined) return;
      const [s, d, a, ct] = [summary, desc, amend, closeTask];
      setSummary("");
      setDesc("");
      setAmend(false);
      setCloseTask(false);
      mergeFilled.current = null;
      // `Fixes T-12`：卡片打勾、搬到 Done（Undo 時放回去）
      const closes = taskRefs(message)
        .filter((r) => r.close)
        .map((r) => r.num);
      let tasksBefore: RepoTasks | null = null;
      let completed: string[] = [];
      if (closes.length) {
        await tasksReady();
        tasksBefore = changeTasks(repo, (t) => {
          const r = completeTasks(t, closes);
          completed = r.done.map((c) => taskKey(t.links[c.id].num));
          return r.tasks;
        });
      }
      toast({
        text: (a ? "Amended the last commit" : `Committed “${s.trim()}”`) + (completed.length ? ` · completed ${completed.join(", ")}` : ""),
        action: before
          ? {
              label: "Undo",
              run: () =>
                void runOp("Couldn't undo the commit", () => gitApi.reset(repo, before, "soft"), reload).then(() => {
                  setSummary(s);
                  setDesc(d);
                  setCloseTask(ct);
                  if (tasksBefore && completed.length) changeTasks(repo, () => tasksBefore!);
                }),
            }
          : undefined,
      });
    } finally {
      setCommitting(false);
    }
  };
  const commitKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void commit();
    }
  };

  const branch = data.status?.branch.branch;
  const author = props.account ? `${props.account.name} <${props.account.email}>` : data.identity[0] ? `${data.identity[0]} <${data.identity[1]}>` : "";
  const section = (title: string, side: Side, list: FileChange[], all?: { label: string; run: () => void }) =>
    list.length > 0 && (
      <div className="gc-section">
        <div className="gc-section-head">
          <span>
            {title} <span className="gc-count">{list.length}</span>
          </span>
          {all && (
            <button className="gc-all" onClick={all.run}>
              {all.label}
            </button>
          )}
        </div>
        {list.map((f) => {
          const k = keyOf(side, f.path);
          const b = changeBadge(f, side);
          const { name, dir } = splitPath(f.path);
          return (
            <div
              key={k}
              data-key={k}
              className={`gc-row${sel.includes(k) ? " on" : ""}`}
              onPointerDown={(e) => e.button === 0 && click(k, e)}
              onDoubleClick={() => (side === "staged" ? void unstage([f.path]) : void stage([f.path]))}
              onContextMenu={(e) => {
                e.preventDefault();
                if (!sel.includes(k)) setSel([k]);
                setMenu({ x: e.clientX, y: e.clientY });
              }}
              title={f.orig ? `${f.orig} → ${f.path}` : f.path}
            >
              <span className={`gc-badge ${b.kind}`}>{b.letter}</span>
              <span className="gc-name">{name}</span>
              <span className="gc-dir">{dir}</span>
              <button
                className="gc-act"
                title={side === "staged" ? "Unstage" : side === "conflicted" ? "Mark as resolved" : "Stage"}
                aria-label={side === "staged" ? "Unstage" : "Stage"}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => (side === "staged" ? void unstage([f.path]) : void stage([f.path]))}
              >
                {side === "staged" ? <MinusIcon /> : <PlusIcon />}
              </button>
            </div>
          );
        })}
      </div>
    );

  const sx = selected();
  const multi = sx.length > 1;
  return (
    <div className="gc">
      <div className="gc-left">
        {data.op && <OpBanner repo={repo} op={data.op} conflicts={groups.conflicted.length} account={props.account} reload={reload} />}
        <div className="gc-list" ref={listRef} tabIndex={0} onKeyDown={onKey} aria-label="Changed files">
          {!rows.length && (
            <div className="gd-empty">
              <strong>No local changes</strong>
              <br />
              Edit files in this repository and they show up here.
            </div>
          )}
          {section("Conflicts", "conflicted", groups.conflicted, { label: "Mark all resolved", run: () => void stage(groups.conflicted.map((f) => f.path)) })}
          {section("Staged", "staged", groups.staged, { label: "Unstage all", run: () => void unstage(groups.staged.map((f) => f.path)) })}
          {section("Changes", "unstaged", groups.unstaged, { label: "Stage all", run: () => void stage(groups.unstaged.map((f) => f.path)) })}
        </div>
        <div className="gc-commit">
          <input
            className="gc-summary"
            placeholder={amend ? "Amend the last commit" : branch ? `Summary (commit to ${branch})` : "Summary"}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            onKeyDown={commitKey}
            maxLength={500}
          />
          <textarea className="gc-desc" placeholder="Description" value={desc} onChange={(e) => setDesc(e.target.value)} onKeyDown={commitKey} rows={3} />
          {taskCard && taskNum && !amend && (
            <div className="gc-task" title={`The commit message gets “${closeTask ? "Fixes" : "Refs"} ${taskKey(taskNum)}${taskIssue ? ` #${taskIssue}` : ""}” unless it already mentions it`}>
              <span className="gt-task-key">{taskKey(taskNum)}</span>
              <span className="gc-task-title">{taskCard.title || "Untitled"}</span>
              <label className="gc-amend" title="Mark the card as complete with this commit">
                <input type="checkbox" checked={closeTask} onChange={(e) => setCloseTask(e.target.checked)} /> Complete
              </label>
            </div>
          )}
          <div className="gc-commit-foot">
            <label className="gc-amend" title="Replace the last commit with these changes">
              <input type="checkbox" checked={amend} onChange={(e) => void toggleAmend(e.target.checked)} disabled={!data.status?.branch.oid} /> Amend
            </label>
            <button className="ui-btn primary gc-commit-btn" disabled={!canCommit} onClick={() => void commit()} title="Ctrl+Enter">
              {committing ? "Committing…" : data.op === "merge" ? "Commit merge" : amend ? "Amend commit" : nothingStaged && groups.unstaged.length ? "Commit all" : "Commit"}
            </button>
          </div>
          {author && (
            <div className="gc-author" title="Author of the commit">
              {author}
              {props.account && <span className="gc-author-acc"> · {accountLabel(props.account)}</span>}
            </div>
          )}
        </div>
      </div>
      <div className="gc-right">
        {multi ? (
          <div className="gd-empty">
            <strong>{sx.length} files selected</strong>
            <div className="gc-multi">
              {sx.some((x) => x.side !== "staged") && (
                <button className="ui-btn primary" onClick={() => void stage(sx.filter((x) => x.side !== "staged").map((x) => x.f.path))}>
                  Stage
                </button>
              )}
              {sx.some((x) => x.side === "staged") && (
                <button className="ui-btn" onClick={() => void unstage(sx.filter((x) => x.side === "staged").map((x) => x.f.path))}>
                  Unstage
                </button>
              )}
              {sx.some((x) => x.side === "unstaged") && (
                <button className="ui-btn" onClick={() => void discard(sx.filter((x) => x.side === "unstaged").map((x) => x.f))}>
                  Discard
                </button>
              )}
            </div>
          </div>
        ) : focusFile ? (
          <>
            <div className="gd-title">
              <span className="gd-title-name">{focusFile.path}</span>
              {focusFile.orig && <span className="gd-title-from">from {focusFile.orig}</span>}
            </div>
            {sideOf(focus!) === "conflicted" ? (
              <div className="gd-empty">
                <strong>This file has conflicts</strong>
                <br />
                Open it in your editor, keep the parts you want and remove the conflict markers, then mark it as resolved.
                <div className="gc-multi">
                  <button className="ui-btn" onClick={() => void reveal(joinPath(repo, focusFile.path))}>
                    Show in Explorer
                  </button>
                  <button className="ui-btn primary" onClick={() => void stage([focusFile.path])}>
                    Mark as resolved
                  </button>
                </div>
              </div>
            ) : (
              <DiffView files={diff} error={diffErr} mode={diffKind === "staged" ? "staged" : diffKind === "untracked" ? "untracked" : "unstaged"} onPatch={onPatch} />
            )}
          </>
        ) : (
          <div className="gd-empty">Select a file to see what changed.</div>
        )}
      </div>
      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          {sx.some((x) => x.side !== "staged") && <MenuRow icon={<PlusIcon />} label={sx.some((x) => x.side === "conflicted") ? "Mark as resolved" : "Stage"} hint="Space" onClick={() => (setMenu(null), void stage(sx.filter((x) => x.side !== "staged").map((x) => x.f.path)))} />}
          {sx.some((x) => x.side === "staged") && <MenuRow icon={<MinusIcon />} label="Unstage" hint="Space" onClick={() => (setMenu(null), void unstage(sx.filter((x) => x.side === "staged").map((x) => x.f.path)))} />}
          <MenuRow
            icon={<ArchiveIcon />}
            label="Stash these files…"
            onClick={() => {
              setMenu(null);
              void runOp("Couldn't stash", () => gitApi.stashPush(repo, "", sx.some((x) => x.f.untracked), sx.map((x) => x.f.path)), reload);
            }}
          />
          {sx.length === 1 && sx[0].f.untracked && (
            <>
              <MenuSep />
              {ignoreChoices(sx[0].f.path).map((c) => (
                <MenuRow
                  key={c.pattern}
                  label={`Ignore ${c.label.charAt(0).toLowerCase()}${c.label.slice(1)}`}
                  onClick={() => {
                    setMenu(null);
                    void editRepoFile(repo, ".gitignore", (t) => addIgnores(t, [c.pattern]), reload, `Ignoring ${c.pattern}`);
                  }}
                />
              ))}
            </>
          )}
          {sx.length === 1 && lfsCandidate(sx[0].f.path) && (
            <MenuRow
              label={`Track ${sx[0].f.path.slice(sx[0].f.path.lastIndexOf("."))} files with LFS`}
              onClick={() => {
                setMenu(null);
                const ext = `*${sx[0].f.path.slice(sx[0].f.path.lastIndexOf("."))}`;
                void editRepoFile(repo, ".gitattributes", (t) => lfsTrack(t, [ext]), reload, `Tracking ${ext} with LFS`);
              }}
            />
          )}
          <MenuSep />
          <MenuRow icon={<FolderIcon />} label="Show in Explorer" onClick={() => (setMenu(null), void reveal(joinPath(repo, sx[0]?.f.path ?? "")))} />
          <MenuRow icon={<CopyIcon />} label="Copy path" onClick={() => (setMenu(null), void navigator.clipboard.writeText(sx.map((x) => x.f.path).join("\n")))} />
          {sx.some((x) => x.side === "unstaged") && (
            <>
              <MenuSep />
              <MenuRow icon={<TrashIcon />} label="Discard changes" hint="Del" danger onClick={() => (setMenu(null), void discard(sx.filter((x) => x.side === "unstaged").map((x) => x.f)))} />
            </>
          )}
        </Menu>
      )}
    </div>
  );
}

/** 進行中的 merge／cherry-pick／revert／rebase：說明＋Abort（rebase 還有 Continue、Skip） */
function OpBanner(props: { repo: string; op: string; conflicts: number; account: GitAccount | null; reload: () => Promise<void> }) {
  const name = { merge: "Merge", "cherry-pick": "Cherry-pick", revert: "Revert", rebase: "Rebase" }[props.op] ?? props.op;
  const seq = (action: "abort" | "continue" | "skip") =>
    void runOp(`Couldn't ${action} the ${name.toLowerCase()}`, () => gitApi.sequence(props.repo, props.op, action, props.account), props.reload);
  return (
    <div className="gc-op">
      <div className="gc-op-text">
        <strong>{name} in progress.</strong> {props.conflicts ? `Resolve ${props.conflicts} conflict${props.conflicts > 1 ? "s" : ""}, then ${props.op === "rebase" ? "continue" : "commit"}.` : props.op === "rebase" ? "Continue when ready." : "Commit to finish."}
      </div>
      <div className="gc-op-acts">
        {props.op === "rebase" && (
          <>
            <button className="gd-btn" onClick={() => seq("skip")}>
              Skip
            </button>
            <button className="gd-btn primary" onClick={() => seq("continue")} disabled={props.conflicts > 0}>
              Continue
            </button>
          </>
        )}
        <button className="gd-btn" onClick={() => seq("abort")} title={`Cancel the ${name.toLowerCase()} and go back`}>
          <UndoIcon /> Abort
        </button>
      </div>
    </div>
  );
}

