import { searchWords } from "../util/basics";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftIcon, CodeIcon, CopyIcon, LinkIcon, OpenIcon } from "../editor/icons";
import { toast } from "../ui/dialogs";
import { useMenuPosition, usePopoverClose } from "../ui/popover";
import { errText, gitApi } from "./api";
import { CodeLines } from "./CodeLines";
import { highlightLines, type LineSel } from "./codeText";
import { codeLabel, codeRefMarkdown, langOf, normRef, sliceLines, webLink, type CodeRef } from "./codeRef";
import { splitPath, type CommitFile, type Remote } from "./model";

/**
 * 筆記的程式碼引用的介面：挑選框（Code）、提交裡的整個檔案（點引用打開）、引用的預覽卡（滑過引用）。
 * 引用的格式與純函式在 `codeRef.ts`，一行一行的程式碼在 `CodeLines.tsx`。
 */

/* ─── 提交裡的檔案內容：同一個提交的同一個檔案不會變，記住就好 ─── */

const cache = new Map<string, Promise<string>>();
const CACHE_MAX = 60;

/** 提交裡某個檔案的內容（二進位檔丟錯誤） */
export function fileText(repo: string, sha: string, path: string): Promise<string> {
  const key = `${repo}\n${sha}\n${path}`;
  let p = cache.get(key);
  if (!p) {
    p = gitApi.fileAt(repo, sha, path).then((t) => {
      if (t.includes("\0")) throw "Binary file — no text to show.";
      return t;
    });
    // 失敗的不記（下次再試）
    p.catch(() => cache.delete(key));
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, p);
  }
  return p;
}

/** 讀檔案並上色成一行一行（換了檔案才重新讀） */
function useFileLines(repo: string, sha: string, path: string | null): { lines: string[] | null; text: string | null; err: string | null } {
  const [state, setState] = useState<{ key: string; text: string | null; err: string | null }>({ key: "", text: null, err: null });
  const key = path ? `${repo}\n${sha}\n${path}` : "";
  useEffect(() => {
    if (!path) return;
    let alive = true;
    setState({ key, text: null, err: null });
    fileText(repo, sha, path)
      .then((t) => alive && setState({ key, text: t, err: null }))
      .catch((e) => alive && setState({ key, text: null, err: errText(e) }));
    return () => {
      alive = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const text = state.key === key ? state.text : null;
  const lines = useMemo(() => (text === null || !path ? null : highlightLines(text, langOf(path))), [text, path]);
  return { lines, text, err: state.key === key ? state.err : null };
}

/** 網頁上的永久連結（origin，沒有就第一個遠端） */
export function webLinkFor(remotes: Remote[], sha: string, ref: CodeRef) {
  const r = remotes.find((x) => x.name === "origin") ?? remotes[0];
  return r ? webLink(r.url, sha, ref) : null;
}

const copy = (text: string, what: string) =>
  navigator.clipboard.writeText(text).then(
    () => toast({ text: `Copied ${what}` }),
    () => toast({ text: "Couldn't copy" }),
  );

/** 選的行 → 引用的 Markdown（附上那幾行程式碼） */
const refMarkdown = (path: string, text: string, sel: LineSel | null, withCode: boolean) => {
  const ref = normRef({ path, start: sel?.start, end: sel?.end });
  return codeRefMarkdown(ref, withCode ? sliceLines(text.replace(/\n$/, ""), ref.start, ref.end ?? ref.start) : undefined);
};

/* ─── 挑程式碼（Code）：先挑檔案，再在預覽上點、拖曳選行 ─── */

/** 整個檔案附上程式碼的上限（再長要選行） */
const WHOLE_MAX = 200;

export function CodePicker(props: {
  repo: string;
  sha: string;
  files: CommitFile[] | null;
  anchor: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onInsert: (md: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  usePopoverClose(ref, props.onClose, { anchor: props.anchor });
  const r = props.anchor.current?.getBoundingClientRect();
  const pos = useMenuPosition(ref, r ? r.right - 520 : 0, r ? r.bottom + 6 : 0);
  const [q, setQ] = useState("");
  const [all, setAll] = useState<string[] | null>(null);
  const [allErr, setAllErr] = useState<string | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [sel, setSel] = useState<LineSel | null>(null);
  const [withCode, setWithCode] = useState(true);
  const [cursor, setCursor] = useState(0);
  /** 打行號時捲到那一行（拖曳選行時不捲） */
  const [jump, setJump] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    gitApi
      .treeFiles(props.repo, props.sha)
      .then((t) => alive && setAll(t.split("\0").filter(Boolean)))
      .catch((e) => alive && setAllErr(errText(e)));
    return () => {
      alive = false;
    };
  }, [props.repo, props.sha]);
  const file = useFileLines(props.repo, props.sha, path);

  const changed = useMemo(() => (props.files ?? []).filter((f) => f.status !== "D").map((f) => f.path), [props.files]);
  const words = searchWords(q);
  const match = (p: string) => words.every((w) => p.toLowerCase().includes(w));
  const shownChanged = changed.filter(match);
  const others = (all ?? []).filter((p) => !changed.includes(p) && match(p));
  const LIMIT = 200;
  const flat = [...shownChanged, ...others.slice(0, LIMIT)];

  const open = (p: string) => {
    setPath(p);
    setSel(null);
  };
  const back = () => {
    setPath(null);
    setSel(null);
    requestAnimationFrame(() => search.current?.focus());
  };
  const count = file.lines?.length ?? 0;
  const tooLong = withCode && !sel && count > WHOLE_MAX;
  const add = () => {
    if (!path || file.text === null || tooLong) return;
    props.onInsert(refMarkdown(path, file.text, sel, withCode));
  };
  /** 行號輸入框：改了就改選取（超出範圍夾回來） */
  const setLines = (from: string, to: string) => {
    const a = Number(from) || 0;
    const b = Number(to) || 0;
    if (!a && !b) return setSel(null);
    const clamp = (n: number) => Math.max(1, Math.min(count || n, n));
    const s = clamp(a || b);
    const e = clamp(b || a);
    setSel({ start: Math.min(s, e), end: Math.max(s, e) });
    setJump(Math.min(s, e));
  };

  const row = (p: string, i: number, status?: string) => {
    const { name, dir } = splitPath(p);
    return (
      <button key={p} className={`gc-row${i === cursor ? " cur" : ""}`} onClick={() => open(p)} onPointerEnter={() => setCursor(i)} title={p}>
        {status && <span className={`gc-badge ${status === "A" ? "add" : status === "R" ? "ren" : "mod"}`}>{status === "A" ? "+" : status === "R" ? "→" : "•"}</span>}
        <span className="gc-name">{name}</span>
        <span className="gc-dir">{dir}</span>
      </button>
    );
  };

  // editor-ui：焦點移到這裡時編輯器不結束編輯，引用放在編輯中的段落後面
  return createPortal(
    <div className="popover gn-pick editor-ui" ref={ref} style={{ left: pos.left, top: pos.top }} role="dialog" aria-label="Reference code">
      {!path ? (
        <>
          <input
            ref={search}
            className="gn-pick-search"
            autoFocus
            value={q}
            placeholder="Find a file in this commit"
            onChange={(e) => (setQ(e.target.value), setCursor(0))}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => Math.max(0, Math.min(flat.length - 1, c + (e.key === "ArrowDown" ? 1 : -1))));
              } else if (e.key === "Enter" && flat[cursor]) {
                e.preventDefault();
                open(flat[cursor]);
              }
            }}
            spellCheck={false}
            data-no-predict
          />
          <div className="gn-pick-list">
            {shownChanged.length > 0 && <div className="gn-pick-head">Changed in this commit</div>}
            {shownChanged.map((p, i) => row(p, i, props.files?.find((f) => f.path === p)?.status))}
            <div className="gn-pick-head">{changed.length ? "Other files" : "Files"}</div>
            {allErr && <div className="gh-faint gn-pick-note">{allErr}</div>}
            {!all && !allErr && <div className="gh-faint gn-pick-note">Loading…</div>}
            {others.slice(0, LIMIT).map((p, i) => row(p, shownChanged.length + i))}
            {others.length > LIMIT && <div className="gh-faint gn-pick-note">{others.length - LIMIT} more — type to narrow down.</div>}
            {all && !flat.length && <div className="gh-faint gn-pick-note">No files match.</div>}
          </div>
          <div className="gn-pick-tip gh-faint">Pick a file, then click or drag over lines to reference them.</div>
        </>
      ) : (
        <>
          <div className="gn-pick-file">
            <button className="icon-btn" onClick={back} title="Back to the file list" aria-label="Back to the file list">
              <ArrowLeftIcon />
            </button>
            <span className="gn-pick-path" title={path}>
              {path}
            </span>
          </div>
          <div className="gn-pick-preview">
            {file.err ? (
              <div className="gd-empty">{file.err}</div>
            ) : file.lines ? (
              <CodeLines lines={file.lines} sel={sel} onSel={setSel} scrollTo={jump} />
            ) : (
              <div className="gd-empty gd-loading">Loading…</div>
            )}
          </div>
          <div className="gn-pick-foot">
            <div className="gn-pick-row">
              <span className="gn-pick-label">{codeLabel(normRef({ path, start: sel?.start, end: sel?.end }))}</span>
              <label className="gn-pick-lines">
                Lines
                <input value={sel?.start ?? ""} onChange={(e) => setLines(e.target.value.replace(/\D/g, ""), String(sel?.end ?? ""))} placeholder="from" inputMode="numeric" data-no-predict />
                –
                <input value={sel && sel.end !== sel.start ? sel.end : ""} onChange={(e) => setLines(String(sel?.start ?? ""), e.target.value.replace(/\D/g, ""))} placeholder="to" inputMode="numeric" data-no-predict />
              </label>
            </div>
            <div className="gn-pick-row">
              <label className="gn-pick-check">
                <input type="checkbox" checked={withCode} onChange={(e) => setWithCode(e.target.checked)} />
                Include the code
              </label>
              {tooLong && <span className="gn-pick-err">Select lines, or turn this off — the file has {count} lines.</span>}
              <span className="gn-pick-acts">
                <button className="gd-btn" onClick={props.onClose}>
                  Cancel
                </button>
                <button className="gd-btn primary" disabled={file.text === null || tooLong} onClick={add}>
                  {sel ? `Add ${sel.end - sel.start + 1} line${sel.end > sel.start ? "s" : ""}` : "Add whole file"}
                </button>
              </span>
            </div>
          </div>
        </>
      )}
    </div>,
    document.body,
  );
}

/* ─── 提交裡的整個檔案（引用指到沒改的檔案，或差異裡沒有的行）：選行可以再放進筆記 ─── */

export function CodeFileView(props: {
  repo: string;
  sha: string;
  code: CodeRef;
  hint: string;
  remotes: Remote[];
  onClose: () => void;
  /** 選的行放進筆記 */
  onAdd: (md: string) => void;
}) {
  const { path, start, end } = props.code;
  const file = useFileLines(props.repo, props.sha, path);
  const focus = start ? { start, end: end ?? start } : null;
  const [sel, setSel] = useState<LineSel | null>(null);
  useEffect(() => setSel(null), [path, start, end]);
  const link = webLinkFor(props.remotes, props.sha, sel ? { path, ...sel } : props.code);
  return (
    <>
      <div className="gn-file-head">
        <CodeIcon />
        <span className="gn-file-path" title={path}>
          {codeLabel(sel ? { path, ...sel } : props.code)}
        </span>
        <span className="gh-faint gn-file-hint">{sel ? "" : props.hint}</span>
        {sel && file.text !== null && (
          <button className="gd-btn primary" onClick={() => (props.onAdd(refMarkdown(path, file.text!, sel, true)), setSel(null))} title="Reference these lines in this commit's note, with the code">
            Add {sel.end - sel.start + 1} line{sel.end > sel.start ? "s" : ""} to note
          </button>
        )}
        {link && (
          <button className="icon-btn" onClick={() => void copy(link.url, `${link.site} link`)} title={`Copy a ${link.site} link to ${sel ? "these lines" : "this"} at this commit`} aria-label={`Copy ${link.site} link`}>
            <LinkIcon />
          </button>
        )}
        <button className="gd-btn" onClick={props.onClose}>
          Back to changes
        </button>
      </div>
      {file.err ? (
        <div className="gd-empty">{file.err}</div>
      ) : file.lines ? (
        <CodeLines lines={file.lines} sel={sel} onSel={setSel} focus={focus} scrollTo={start ?? null} />
      ) : (
        <div className="gd-empty gd-loading">Loading…</div>
      )}
    </>
  );
}

/* ─── 滑過引用的預覽卡：那幾行程式碼（前後各多兩行）、Open、複製網頁連結與路徑 ─── */

/** 預覽卡最多幾行 */
const CARD_MAX = 30;

export function CodeCard(props: {
  repo: string;
  sha: string;
  code: CodeRef;
  /** 引用在畫面上的位置 */
  at: { x: number; y: number; bottom: number };
  remotes: Remote[];
  onOpen: () => void;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { path, start, end } = props.code;
  const file = useFileLines(props.repo, props.sha, path);
  const below = props.at.bottom + 6;
  const pos = useMenuPosition(ref, props.at.x, below);
  const last = end ?? start ?? 0;
  const from = start ? Math.max(1, start - 2) : 1;
  const to = start ? Math.min(file.lines?.length ?? last, last + 2, from + CARD_MAX - 1) : Math.min(file.lines?.length ?? 0, 12);
  const cut = start ? last + 2 > to : (file.lines?.length ?? 0) > to;
  const link = webLinkFor(props.remotes, props.sha, props.code);
  return createPortal(
    <div
      ref={ref}
      className="popover gn-card editor-ui"
      style={{ left: pos.left, top: pos.top }}
      onPointerEnter={props.onEnter}
      onPointerLeave={props.onLeave}
      onMouseDown={(e) => e.preventDefault()}
      role="tooltip"
    >
      <div className="gn-card-head">
        <CodeIcon />
        <span className="gn-file-path" title={path}>
          {codeLabel(props.code)}
        </span>
      </div>
      <div className="gn-card-code">
        {file.err ? (
          <div className="gd-empty">{file.err}</div>
        ) : file.lines ? (
          <>
            <CodeLines lines={file.lines.slice(from - 1, to)} first={from} focus={start ? { start, end: last } : null} />
            {cut && <div className="gh-faint gn-card-more">…</div>}
          </>
        ) : (
          <div className="gd-empty gd-loading">Loading…</div>
        )}
      </div>
      <div className="gn-card-acts">
        <button className="gd-btn primary" onClick={props.onOpen}>
          <OpenIcon />
          Open
        </button>
        {link && (
          <button className="gd-btn" onClick={() => void copy(link.url, `${link.site} link`)} title={link.url}>
            <LinkIcon />
            Copy {link.site} link
          </button>
        )}
        <button className="gd-btn" onClick={() => void copy(codeLabel(props.code), "path")}>
          <CopyIcon />
          Copy path
        </button>
      </div>
    </div>,
    document.body,
  );
}
