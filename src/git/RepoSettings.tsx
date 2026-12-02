import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { MoreIcon, PlusIcon, SearchIcon, TrashIcon } from "../editor/icons";
import { toast } from "../ui/dialogs";
import { Menu, MenuRow } from "../ui/Menu";
import type { GitAccount } from "./accounts";
import { errText, gitApi, openUrl } from "./api";
import { GitDialog } from "./GitDialogs";
import {
  addIgnores,
  IGNORE_TEMPLATES,
  LFS_PRESETS,
  lfsTrack,
  parseCheckIgnore,
  parseIgnore,
  parseIgnored,
  parseLfsFiles,
  parseLfsRules,
  removeLine,
  setIgnoreLine,
  toggleIgnore,
  type LfsFile,
  type Preset,
} from "./gitFiles";
import { runOp } from "./useRepo";

export type SettingsTab = "ignore" | "lfs";
type RepoFile = ".gitignore" | ".gitattributes";

/**
 * 改 .gitignore／.gitattributes：寫進檔案，給 Undo（寫回原本的內容）。回傳是否成功。
 * 變更清單的「Ignore」也用它（`ChangesPane`）。
 */
export async function editRepoFile(repo: string, name: RepoFile, fn: (text: string) => string, reload: () => Promise<void>, label: string): Promise<boolean> {
  const before = await gitApi.repoFileRead(repo, name).catch(() => null);
  if (before === null) return false;
  const after = fn(before);
  if (after === before) return true;
  const ok = await runOp(`Couldn't save ${name}`, () => gitApi.repoFileWrite(repo, name, after), reload);
  if (ok === undefined) return false;
  toast({ text: label, action: { label: "Undo", run: () => void runOp(`Couldn't restore ${name}`, () => gitApi.repoFileWrite(repo, name, before), reload) } });
  return true;
}

/**
 * 儲存庫設定（參考 GitHub Desktop 的 Repository settings 與 Fork 的 Git LFS）：
 * Ignore 分頁是 .gitignore 的視覺化編輯（規則清單、範本、試一個路徑、目前被忽略的、已提交卻符合規則的），
 * LFS 分頁是 Git LFS（狀態、管理的規則、預設組合、LFS 的檔案、下載、把既有檔案移進 LFS）。
 * 文字照行改（`gitFiles.ts`），使用者自己寫的註解與順序保留。
 */
export function RepoSettings(props: { repo: string; tab: SettingsTab; account: GitAccount | null; reload: () => Promise<void>; onClose: () => void }) {
  const [tab, setTab] = useState<SettingsTab>(props.tab);
  return (
    <GitDialog title="Repository settings" wide onClose={props.onClose}>
      <div className="rs-tabs" role="tablist">
        {(["ignore", "lfs"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
            {t === "ignore" ? "Ignored files" : "Git LFS"}
          </button>
        ))}
      </div>
      {tab === "ignore" ? <IgnoreTab repo={props.repo} reload={props.reload} /> : <LfsTab repo={props.repo} account={props.account} reload={props.reload} />}
    </GitDialog>
  );
}

/** 讀一個設定檔，改了自己重新讀 */
function useRepoFile(repo: string, name: RepoFile, reload: () => Promise<void>) {
  const [text, setText] = useState<string | null>(null);
  const read = useCallback(() => gitApi.repoFileRead(repo, name).then(setText, () => setText("")), [repo, name]);
  useEffect(() => void read(), [read]);
  const edit = async (fn: (t: string) => string, label: string) => {
    await editRepoFile(repo, name, fn, async () => {
      await reload();
      await read();
    }, label);
    await read();
  };
  return { text, edit, read };
}

function PresetMenu(props: { label: string; presets: Preset[]; onPick: (p: Preset) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        className="ui-btn"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.left, y: r.bottom + 4 });
        }}
      >
        {props.label} ▾
      </button>
      {at && (
        <Menu x={at.x} y={at.y} onClose={() => setAt(null)} className="rs-preset-menu">
          {props.presets.map((p) => (
            <MenuRow key={p.name} label={p.name} hint={`${p.patterns.length}`} onClick={() => (setAt(null), props.onPick(p))} />
          ))}
        </Menu>
      )}
    </>
  );
}

function AddRule(props: { placeholder: string; onAdd: (pattern: string) => void; children?: ReactNode }) {
  const [v, setV] = useState("");
  const add = () => {
    if (!v.trim()) return;
    props.onAdd(v.trim());
    setV("");
  };
  return (
    <div className="rs-add">
      <input
        className="ui-dialog-input"
        value={v}
        placeholder={props.placeholder}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), add())}
        data-no-assist
        data-no-predict
        spellCheck={false}
      />
      <button className="ui-btn primary" onClick={add} disabled={!v.trim()}>
        <PlusIcon /> Add
      </button>
      {props.children}
    </div>
  );
}

/* ─── .gitignore ─── */

function IgnoreTab(props: { repo: string; reload: () => Promise<void> }) {
  const { repo } = props;
  const [ignored, setIgnored] = useState<string[] | null>(null);
  const [tracked, setTracked] = useState<string[]>([]);
  const refresh = useCallback(async () => {
    const [ig, tr] = await Promise.all([gitApi.ignored(repo).catch(() => ""), gitApi.trackedIgnored(repo).catch(() => "")]);
    setIgnored(parseIgnored(ig));
    setTracked(tr.split("\0").filter(Boolean));
  }, [repo]);
  const reloadAll = async () => {
    await props.reload();
    await refresh();
  };
  const { text, edit } = useRepoFile(repo, ".gitignore", reloadAll);
  useEffect(() => void refresh(), [refresh, text]);
  const [editing, setEditing] = useState<number | null>(null);
  const [test, setTest] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const testTimer = useRef(0);
  useEffect(() => {
    window.clearTimeout(testTimer.current);
    if (!test.trim()) return setResult(null);
    testTimer.current = window.setTimeout(() => {
      void gitApi.checkIgnore(repo, test.trim()).then(
        (out) => {
          const m = parseCheckIgnore(out);
          setResult(m ? `Ignored by ${m.source} line ${m.line}: ${m.pattern}` : "Not ignored");
        },
        (e) => setResult(errText(e)),
      );
    }, 250);
  }, [test, text, repo]);

  if (text === null) return <div className="gd-empty gd-loading">Loading…</div>;
  const rows = parseIgnore(text);
  return (
    <div className="rs-body">
      <AddRule placeholder="Add a rule, e.g. *.log or /build/" onAdd={(p) => void edit((t) => addIgnores(t, [p]), `Ignoring ${p}`)}>
        <PresetMenu label="Templates" presets={IGNORE_TEMPLATES} onPick={(p) => void edit((t) => addIgnores(t, p.patterns, p.name), `Added the ${p.name} rules`)} />
      </AddRule>
      <div className="rs-list" aria-label=".gitignore rules">
        {!rows.some((r) => r.kind === "rule") && <div className="gd-empty">No rules yet. Add one, or start from a template.</div>}
        {rows.map((r) =>
          r.kind === "blank" ? null : r.kind === "heading" ? (
            <div key={r.line} className="rs-heading">
              {r.text}
            </div>
          ) : (
            <div key={r.line} className={`rs-row${r.off ? " off" : ""}`}>
              <input
                type="checkbox"
                checked={!r.off}
                title={r.off ? "Turn this rule on" : "Turn this rule off (kept as #off)"}
                onChange={() => void edit((t) => toggleIgnore(t, r.line), r.off ? `Turned on ${r.pattern}` : `Turned off ${r.pattern}`)}
              />
              {editing === r.line ? (
                <input
                  className="rs-edit"
                  autoFocus
                  defaultValue={(r.negate ? "!" : "") + r.pattern}
                  data-no-assist
                  data-no-predict
                  spellCheck={false}
                  onBlur={(e) => {
                    setEditing(null);
                    const v = e.currentTarget.value.trim();
                    if (v !== (r.negate ? "!" : "") + r.pattern) void edit((t) => setIgnoreLine(t, r.line, v, v.startsWith("!")), v ? `Changed to ${v}` : `Removed ${r.pattern}`);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditing(null);
                    }
                  }}
                />
              ) : (
                <code className="rs-pattern" onDoubleClick={() => setEditing(r.line)} title="Double-click to edit">
                  {r.pattern}
                </code>
              )}
              {r.negate && <span className="rs-badge" title="Files matching this are kept even if an earlier rule ignores them">keep</span>}
              <button className="icon-btn" title="Remove this rule" aria-label={`Remove ${r.pattern}`} onClick={() => void edit((t) => removeLine(t, r.line), `Removed ${r.pattern}`)}>
                <TrashIcon />
              </button>
            </div>
          ),
        )}
      </div>
      <label className="rs-test">
        <SearchIcon />
        <input value={test} onChange={(e) => setTest(e.target.value)} placeholder="Test a path, e.g. Build/game.exe" data-no-assist data-no-predict spellCheck={false} />
      </label>
      {result && <div className={`rs-result${result.startsWith("Ignored") ? " hit" : ""}`}>{result}</div>}
      {tracked.length > 0 && (
        <div className="rs-warn">
          <span>
            <strong>{tracked.length} committed file{tracked.length > 1 ? "s" : ""}</strong> match these rules but are still tracked — rules only apply to files that aren't committed yet.
          </span>
          <button
            className="ui-btn"
            onClick={() =>
              void runOp("Couldn't stop tracking", () => gitApi.untrack(repo, tracked), reloadAll).then((r) => {
                if (r) toast({ text: `Stopped tracking ${tracked.length} file${tracked.length > 1 ? "s" : ""} — commit to finish (files stay on disk)` });
              })
            }
            title={tracked.slice(0, 20).join("\n")}
          >
            Stop tracking
          </button>
        </div>
      )}
      <details className="rs-ignored">
        <summary>Ignored right now {ignored ? `(${ignored.length})` : ""}</summary>
        <div className="rs-files">
          {(ignored ?? []).slice(0, 300).map((p) => (
            <div key={p} className="rs-file">
              {p}
            </div>
          ))}
          {ignored && ignored.length > 300 && <div className="rs-file gh-faint">…and {ignored.length - 300} more</div>}
          {ignored && !ignored.length && <div className="rs-file gh-faint">Nothing is ignored.</div>}
        </div>
      </details>
    </div>
  );
}

/* ─── Git LFS ─── */

function LfsTab(props: { repo: string; account: GitAccount | null; reload: () => Promise<void> }) {
  const { repo } = props;
  const [info, setInfo] = useState<{ version: string | null; enabled: boolean; hooks: boolean } | null>(null);
  const [files, setFiles] = useState<LfsFile[] | null>(null);
  const [added, setAdded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    const i = await gitApi.lfsInfo(repo).catch(() => ({ version: null, enabled: false, hooks: false }));
    setInfo(i);
    setFiles(i.version ? parseLfsFiles(await gitApi.lfsFiles(repo).catch(() => "")) : []);
  }, [repo]);
  useEffect(() => void refresh(), [refresh]);
  const reloadAll = async () => {
    await props.reload();
    await refresh();
  };
  const { text, edit } = useRepoFile(repo, ".gitattributes", reloadAll);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  if (!info || text === null) return <div className="gd-empty gd-loading">Loading…</div>;
  const rules = parseLfsRules(text);
  const track = (patterns: string[], label: string) =>
    void edit((t) => lfsTrack(t, patterns), label).then(() => setAdded(true));
  const missing = (files ?? []).filter((f) => !f.present).length;
  const step = async (label: string, title: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      return await runOp(title, fn, reloadAll);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="rs-body">
      {!info.version ? (
        <div className="rs-warn">
          <span>
            <strong>Git LFS isn't installed.</strong> It stores big files (art, audio, video) outside the repository so cloning stays fast.
          </span>
          <button className="ui-btn" onClick={() => void openUrl("https://git-lfs.com")}>
            Download
          </button>
        </div>
      ) : !info.hooks ? (
        <div className="rs-warn">
          <span>
            <strong>LFS isn't turned on in this repository.</strong> Turn it on so pushes upload the big files.
          </span>
          <button className="ui-btn primary" disabled={!!busy} onClick={() => void step("Turning on…", "Couldn't turn on Git LFS", () => gitApi.lfsInstall(repo))}>
            Turn on LFS
          </button>
        </div>
      ) : (
        <div className="rs-status">{info.version.split(" ")[0]} · on in this repository</div>
      )}

      <AddRule placeholder="Track with LFS, e.g. *.psd or Art/**" onAdd={(p) => track([p], `Tracking ${p} with LFS`)}>
        <PresetMenu label="Presets" presets={LFS_PRESETS} onPick={(p) => track(p.patterns, `Tracking ${p.name.toLowerCase()} with LFS`)} />
      </AddRule>
      <div className="rs-list" aria-label="LFS rules">
        {!rules.length && <div className="gd-empty">No files go to LFS yet. Add a pattern or pick a preset.</div>}
        {rules.map((r) => (
          <div key={r.line} className="rs-row">
            <code className="rs-pattern">{r.pattern}</code>
            <button className="icon-btn" title="Stop tracking with LFS" aria-label={`Stop tracking ${r.pattern} with LFS`} onClick={() => void edit((t) => removeLine(t, r.line), `${r.pattern} no longer goes to LFS`)}>
              <TrashIcon />
            </button>
          </div>
        ))}
      </div>
      {added && (
        <div className="rs-warn">
          <span>New rules apply when files are added. Files already committed stay in Git until you re-add them.</span>
          <button
            className="ui-btn"
            disabled={!!busy}
            onClick={() =>
              void step("Re-adding…", "Couldn't re-add the files", () => gitApi.renormalize(repo)).then((r) => {
                if (r) toast({ text: "Staged matching files for LFS — review them in Changes and commit" });
                setAdded(false);
              })
            }
          >
            Move existing files to LFS
          </button>
        </div>
      )}

      <div className="rs-files-head">
        <span>
          LFS files {files ? `(${files.length})` : ""}
          {missing > 0 && <span className="gh-faint"> · {missing} not downloaded</span>}
        </span>
        {missing > 0 && (
          <button className="ui-btn" disabled={!!busy} onClick={() => void step("Downloading…", "Couldn't download LFS files", () => gitApi.lfsPull(repo, props.account))}>
            Download
          </button>
        )}
        <button
          className="icon-btn"
          title="More"
          aria-label="More"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.left, y: r.bottom + 4 });
          }}
        >
          <MoreIcon />
        </button>
        {busy && <span className="gt-busy">{busy}</span>}
      </div>
      <div className="rs-files">
        {(files ?? []).map((f) => (
          <div key={f.path} className="rs-file lfs" title={f.present ? "Downloaded" : "Only a pointer — Download to get the content"}>
            <span className={`rs-dot${f.present ? " on" : ""}`} />
            <span className="rs-file-path">{f.path}</span>
            <span className="gh-faint">{f.size}</span>
          </div>
        ))}
        {files && !files.length && <div className="rs-file gh-faint">No committed files are in LFS.</div>}
      </div>
      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <MenuRow label="Refresh" onClick={() => (setMenu(null), void refresh())} />
          <MenuRow label="Turn on LFS again" hint="git lfs install" onClick={() => (setMenu(null), void step("Turning on…", "Couldn't turn on Git LFS", () => gitApi.lfsInstall(repo)))} />
          <MenuRow label="About Git LFS…" onClick={() => (setMenu(null), void openUrl("https://git-lfs.com"))} />
        </Menu>
      )}
    </div>
  );
}

