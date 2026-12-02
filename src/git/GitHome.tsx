import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BranchIcon,
  ClockIcon,
  CloudIcon,
  CopyIcon,
  FolderIcon,
  GalleryIcon,
  ListIcon,
  OpenIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
  UserIcon,
} from "../editor/icons";
import { boxSelect, Menu, MenuRow } from "../drawer/ui";
import { toast } from "../ui/dialogs";
import { accountFor, accountLabel, type GitAccount, type GitState } from "./accounts";
import { gitApi, reveal } from "./api";
import { graphColor } from "./graph";
import { fullDate } from "./HistoryPane";
import {
  inScope,
  matchRepo,
  MISSING,
  needsAttention,
  RECENT_DAYS,
  repoColor,
  sortRepos,
  summaryOf,
  syncLabel,
  withoutRepos,
  type HomeScope,
  type RepoSortKey,
  type RepoSummary,
} from "./home";
import { relativeTime, repoName } from "./model";
import "../drawer/drawer.css";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const repoCount = (n: number) => `${n} ${n === 1 ? "repository" : "repositories"}`;

type ViewMode = "icons" | "details";
const VIEW_KEY = "banyan.gitHomeView";
const SORT_KEY = "banyan.gitHomeSort";
const SCOPE_KEY = "banyan.gitHomeScope";
function loadLocal<T>(key: string, ok: (v: unknown) => v is T, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null");
    return ok(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
const saveLocal = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* 記不住也沒關係 */
  }
};
const isView = (v: unknown): v is ViewMode => v === "icons" || v === "details";
const isScope = (v: unknown): v is HomeScope => typeof v === "string" && (["all", "recent", "attention", "system"].includes(v) || v.startsWith("account:"));
const isSort = (v: unknown): v is { key: RepoSortKey; desc: boolean } =>
  !!v && typeof v === "object" && ["name", "opened", "commit"].includes((v as { key: string }).key);

/** 每個儲存庫的摘要（一次讀四個；視窗拿到焦點時重新讀） */
function useSummaries(paths: string[]) {
  const [sums, setSums] = useState<Record<string, RepoSummary>>({});
  const key = paths.join("\n");
  const load = useCallback(async () => {
    const queue = [...paths];
    const one = async (p: string) => {
      try {
        const [st, log, rem] = await Promise.all([gitApi.status(p), gitApi.log(p, [], 0, 1).catch(() => ""), gitApi.remotes(p).catch(() => "")]);
        const s = summaryOf(st.porcelain, log, rem);
        setSums((m) => ({ ...m, [p]: s }));
      } catch {
        setSums((m) => ({ ...m, [p]: MISSING }));
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (let p = queue.shift(); p !== undefined; p = queue.shift()) await one(p);
      }),
    );
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);
  return sums;
}

/** 儲存庫的圖示：名稱第一個字，底色依名稱固定 */
function RepoArt(props: { name: string; big?: boolean }) {
  const c = graphColor(repoColor(props.name));
  return (
    <span className={`gh-art${props.big ? " big" : ""}`} style={{ background: `color-mix(in srgb, ${c} 22%, transparent)`, color: c }}>
      {(props.name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase()}
    </span>
  );
}

/** 分支、同步、變更的小徽章 */
function Badges(props: { s: RepoSummary | undefined }) {
  const s = props.s;
  if (!s) return <span className="gh-faint">…</span>;
  if (s.missing) return <span className="gh-badge warn">Folder not found</span>;
  const sync = syncLabel(s);
  return (
    <>
      <span className="gh-badge">
        <BranchIcon /> {s.branch ?? "detached"}
      </span>
      {s.changes > 0 && <span className="gh-badge chg">{plural(s.changes, "change")}</span>}
      {sync && sync !== "Up to date" && <span className="gh-badge sync">{sync}</span>}
    </>
  );
}

/**
 * Git 首頁（照 Desk 首頁，`Design/DesignGuide.md` 的資料庫原型）：左欄範圍（全部、最近、要處理的、各帳號、系統 git），
 * 中間是儲存庫（大圖示或詳細資料，可以排序、搜尋、框選），右欄是選取的儲存庫（分支、同步、最後的提交、遠端、帳號）。
 * 打開＝進到那個儲存庫的 Changes。
 */
export function GitHome(props: {
  gs: GitState;
  version: string;
  save: (fn: (s: GitState) => GitState) => void;
  onOpen: (path: string) => void;
  onAdd: () => void;
  onClone: () => void;
  onCreate: () => void;
  onAccounts: () => void;
}) {
  const { gs } = props;
  const [scope, setScope] = useState<HomeScope>(() => loadLocal(SCOPE_KEY, isScope, "all"));
  const [view, setView] = useState<ViewMode>(() => loadLocal(VIEW_KEY, isView, "icons"));
  const [sort, setSort] = useState(() => loadLocal(SORT_KEY, isSort, { key: "opened" as RepoSortKey, desc: true }));
  useEffect(() => saveLocal(SCOPE_KEY, scope), [scope]);
  useEffect(() => saveLocal(VIEW_KEY, view), [view]);
  useEffect(() => saveLocal(SORT_KEY, sort), [sort]);
  const [sel, setSel] = useState<string[]>([]);
  const anchor = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; on: "entry" | "blank" } | null>(null);
  const [query, setQuery] = useState("");
  useEffect(() => setQuery(""), [scope]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const paths = useMemo(() => gs.repos.map((r) => r.path), [gs.repos]);
  const sums = useSummaries(paths);
  // 帳號不見了的範圍回到全部
  useEffect(() => {
    if (scope.startsWith("account:") && !gs.accounts.some((a) => `account:${a.id}` === scope)) setScope("all");
  }, [scope, gs.accounts]);

  const count = (s: HomeScope) => gs.repos.filter((r) => inScope(s, r, sums[r.path], gs.accounts, now)).length;
  const shown = useMemo(
    () =>
      sortRepos(
        gs.repos.filter((r) => inScope(scope, r, sums[r.path], gs.accounts, now) && matchRepo(r, sums[r.path], query)),
        sums,
        sort.key,
        sort.desc,
      ),
    [gs.repos, gs.accounts, sums, scope, query, sort, now],
  );
  const order = useMemo(() => shown.map((r) => r.path), [shown]);
  useEffect(() => {
    if (!sel.every((p) => order.includes(p))) setSel((s) => s.filter((p) => order.includes(p)));
  }, [order, sel]);
  const one = sel.length === 1 ? (shown.find((r) => r.path === sel[0]) ?? null) : null;

  const pick = (e: React.PointerEvent | React.MouseEvent, p: string) => {
    if (e.shiftKey && anchor.current && order.includes(anchor.current)) {
      const a = order.indexOf(anchor.current);
      const b = order.indexOf(p);
      const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
      setSel(e.ctrlKey || e.metaKey ? [...new Set([...sel, ...range])] : range);
      return;
    }
    anchor.current = p;
    if (e.ctrlKey || e.metaKey) setSel(sel.includes(p) ? sel.filter((x) => x !== p) : [...sel, p]);
    else setSel([p]);
  };

  /** 從清單拿掉（資料夾留著），給 Undo */
  const remove = (list: string[]) => {
    if (!list.length) return;
    const before = gs.repos;
    props.save((s) => ({ ...s, repos: withoutRepos(s.repos, list), last: s.last && list.includes(s.last) ? undefined : s.last }));
    setSel([]);
    toast({
      text: list.length === 1 ? `Removed ${repoName(list[0])} from the list — the folder stays` : `Removed ${list.length} repositories from the list`,
      action: { label: "Undo", run: () => props.save((s) => ({ ...s, repos: before })) },
    });
  };

  const sortBy = (k: RepoSortKey) => setSort((s) => (s.key === k ? { key: k, desc: !s.desc } : { key: k, desc: k !== "name" }));

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, select")) return;
    const cur = anchor.current && sel.includes(anchor.current) ? anchor.current : sel[sel.length - 1];
    const idx = cur === undefined ? -1 : order.indexOf(cur);
    const step = (d: number) => {
      const next = order[Math.max(0, Math.min(order.length - 1, idx < 0 ? 0 : idx + d))];
      if (!next) return;
      anchor.current = next;
      setSel(e.shiftKey ? [...new Set([...sel, next])] : [next]);
      bodyRef.current?.querySelector(`[data-entry="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" });
    };
    const perRow = () => {
      const tiles = bodyRef.current?.querySelectorAll<HTMLElement>(".dr-tile");
      if (!tiles?.length) return 1;
      const top = tiles[0].offsetTop;
      let n = 0;
      for (const t of tiles) if (t.offsetTop === top) n++;
      return Math.max(1, n);
    };
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const d = view === "icons" ? perRow() : 1;
      step(e.key === "ArrowDown" ? d : -d);
    } else if (view === "icons" && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      e.preventDefault();
      step(e.key === "ArrowRight" ? 1 : -1);
    } else if (e.key === "Enter" && sel.length === 1) {
      e.preventDefault();
      props.onOpen(sel[0]);
    } else if (e.key === "Delete" && sel.length) {
      e.preventDefault();
      remove(sel);
    } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyA") {
      e.preventDefault();
      setSel(order);
    } else if (e.key === "Escape" && sel.length) {
      e.preventDefault();
      setSel([]);
    }
  };

  const entryProps = (p: string) => ({
    "data-entry": p,
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      bodyRef.current?.focus({ preventScroll: true });
      pick(e, p);
    },
    onDoubleClick: () => props.onOpen(p),
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!sel.includes(p)) setSel([p]);
      setMenu({ x: e.clientX, y: e.clientY, on: "entry" });
    },
  });

  const scopeLabel = (s: HomeScope): string =>
    s === "all"
      ? "All Repositories"
      : s === "recent"
        ? "Recent"
        : s === "attention"
          ? "Needs Attention"
          : s === "system"
            ? "System Git"
            : (() => {
                const a = gs.accounts.find((x) => `account:${x.id}` === s);
                return a ? accountLabel(a) : "Account";
              })();
  const scopeIcon = (s: HomeScope): ReactNode =>
    s === "all" ? <FolderIcon /> : s === "recent" ? <ClockIcon /> : s === "attention" ? <CloudIcon /> : <UserIcon />;
  const scopeBtn = (s: HomeScope) => {
    const n = count(s);
    return (
      <button key={s} className={`dr-scope${scope === s ? " on" : ""}`} onClick={() => setScope(s)}>
        {scopeIcon(s)}
        <span className="dr-scope-name">{scopeLabel(s)}</span>
        {n > 0 && <span className="dr-count">{n}</span>}
      </button>
    );
  };
  const head = (k: RepoSortKey, label: string) => (
    <button className={sort.key === k ? "sorted" : ""} onClick={() => sortBy(k)}>
      {label}
      {sort.key === k && <span className="dr-sort">{sort.desc ? "▾" : "▴"}</span>}
    </button>
  );
  const lastCommit = (s: RepoSummary | undefined) => (s?.last ? relativeTime(s.last.time, now) : "");

  return (
    <div className="drawer gt-home">
      <aside className="dr-side">
        <div className="dr-side-head">Git</div>
        <div className="dr-fixed">
          {scopeBtn("all")}
          {scopeBtn("recent")}
          {scopeBtn("attention")}
        </div>
        <div className="dr-side-head dr-coll-head">
          Accounts
          <button className="icon-btn" title="Manage accounts" aria-label="Manage accounts" onClick={props.onAccounts}>
            <PlusIcon />
          </button>
        </div>
        <div className="dr-fixed">
          {gs.accounts.map((a) => scopeBtn(`account:${a.id}`))}
          {scopeBtn("system")}
        </div>
        <div className="gt-home-version gh-faint">{props.version}</div>
      </aside>

      <section className="dr-main dr-files">
        <div className="dr-toolbar">
          <div className="dr-crumbs">
            <span className="dr-crumb here">
              {scopeIcon(scope)} {scopeLabel(scope)}
            </span>
          </div>
          <label className="dr-search dr-files-search">
            <SearchIcon />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setQuery("")}
              placeholder={`Search ${scopeLabel(scope)}`}
              spellCheck={false}
              data-no-predict
            />
          </label>
        </div>
        <div className="dr-toolbar dr-files-actions">
          <button className="dr-btn primary" onClick={props.onAdd}>
            <PlusIcon /> Add
          </button>
          <button className="dr-btn" onClick={props.onClone}>
            <CloudIcon /> Clone
          </button>
          <button className="dr-btn" onClick={props.onCreate}>
            <FolderIcon /> New
          </button>
          <div className="dr-seg" role="group" aria-label="View">
            <button className={view === "icons" ? "on" : ""} title="Large icons" onClick={() => setView("icons")}>
              <GalleryIcon />
            </button>
            <button className={view === "details" ? "on" : ""} title="Details" onClick={() => setView("details")}>
              <ListIcon />
            </button>
          </div>
        </div>

        <div
          className={`dr-files-body gt-home-body ${view}`}
          ref={bodyRef}
          tabIndex={0}
          onKeyDown={onKey}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest("[data-entry], button, a, input, .dr-head")) return;
            bodyRef.current?.focus({ preventScroll: true });
            boxSelect(e, { root: e.currentTarget, selector: "[data-entry]", keyOf: (el) => el.dataset.entry, base: sel, onSel: setSel });
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setSel([]);
            setMenu({ x: e.clientX, y: e.clientY, on: "blank" });
          }}
        >
          {view === "details" && shown.length > 0 && (
            <div className="dr-frow dr-head gt-home-row">
              {head("name", "Name")}
              <span>Branch</span>
              <span>Status</span>
              {head("commit", "Last commit")}
            </div>
          )}
          {view === "icons" ? (
            <div className="dr-tiles">
              {shown.map((r) => {
                const s = sums[r.path];
                const name = repoName(r.path);
                return (
                  <div key={r.path} className={`dr-tile gt-tile${sel.includes(r.path) ? " on" : ""}${s?.missing ? " missing" : ""}`} {...entryProps(r.path)} title={r.path}>
                    <span className="dr-tile-art gt-tile-art">
                      <RepoArt name={name} />
                      {needsAttention(s) && !s?.missing && <span className="gt-tile-dot" title="Has changes or unsynced commits" />}
                    </span>
                    <span className="dr-entry-name">{name}</span>
                    <span className="dh-tile-meta gt-tile-meta">
                      <Badges s={s} />
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            shown.map((r) => {
              const s = sums[r.path];
              const name = repoName(r.path);
              return (
                <div key={r.path} className={`dr-frow gt-home-row${sel.includes(r.path) ? " on" : ""}`} {...entryProps(r.path)} title={r.path}>
                  <span className="dr-fname">
                    <RepoArt name={name} />
                    <span className="dr-entry-name">{name}</span>
                  </span>
                  <span>{s?.missing ? "—" : (s?.branch ?? "")}</span>
                  <span>
                    {s?.missing ? "Folder not found" : s ? [s.changes && plural(s.changes, "change"), syncLabel(s)].filter(Boolean).join(" · ") : ""}
                  </span>
                  <span>{lastCommit(s)}</span>
                </div>
              );
            })
          )}
          {!shown.length && (
            <div className="dr-empty">
              {query.trim() ? (
                <>No repositories match “{query.trim()}”</>
              ) : !gs.repos.length ? (
                <>
                  <strong>Add a repository</strong>
                  Work with a folder that's already a Git repository, clone one from GitHub or another host, or start a new one.
                </>
              ) : scope === "recent" ? (
                <>Repositories you opened in the last {RECENT_DAYS} days show up here</>
              ) : scope === "attention" ? (
                <>Everything is committed and in sync</>
              ) : (
                <>No repositories use this account</>
              )}
            </div>
          )}
        </div>
        <div className="dr-status">{sel.length > 1 ? `${sel.length} of ${shown.length} selected` : repoCount(shown.length)}</div>
      </section>

      <aside className="dr-detail">
        {one ? (
          <RepoDetail
            key={one.path}
            path={one.path}
            s={sums[one.path]}
            account={accountFor(one, gs.accounts, sums[one.path]?.remotes ?? [])}
            explicit={one.account !== undefined}
            opened={one.opened}
            now={now}
            onOpen={() => props.onOpen(one.path)}
            onRemove={() => remove([one.path])}
          />
        ) : sel.length > 1 ? (
          <div className="dr-fdetail">
            <strong className="dr-fdetail-name">{sel.length} repositories selected</strong>
            <div className="dr-attached">
              {sel.map((p) => (
                <div key={p} className="dr-place">
                  <RepoArt name={repoName(p)} />
                  <span className="dr-place-text">
                    <span className="dr-place-name">{repoName(p)}</span>
                    <span className="dr-place-where">{p}</span>
                  </span>
                </div>
              ))}
            </div>
            <div className="dr-actions">
              <button className="dr-btn" onClick={() => setSel([])}>
                Clear selection
              </button>
              <button className="dr-btn danger" onClick={() => remove(sel)}>
                <TrashIcon /> Remove {sel.length} from list
              </button>
            </div>
          </div>
        ) : (
          <div className="dr-detail-empty">{shown.length ? `${repoCount(shown.length)} · select one to see its details` : ""}</div>
        )}
      </aside>

      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          {menu.on === "entry" && sel.length === 1 ? (
            <>
              <MenuRow icon={<OpenIcon />} label="Open" hint="Enter" onClick={() => (setMenu(null), props.onOpen(sel[0]))} />
              <MenuRow icon={<FolderIcon />} label="Show in Explorer" onClick={() => (setMenu(null), void reveal(sel[0]))} />
              <MenuRow icon={<CopyIcon />} label="Copy path" onClick={() => (setMenu(null), void navigator.clipboard.writeText(sel[0]))} />
              <div className="popover-sep" />
              <MenuRow icon={<TrashIcon />} label="Remove from list" hint="Del" danger onClick={() => (setMenu(null), remove(sel))} />
            </>
          ) : menu.on === "entry" && sel.length > 1 ? (
            <MenuRow icon={<TrashIcon />} label={`Remove ${sel.length} from list`} hint="Del" danger onClick={() => (setMenu(null), remove(sel))} />
          ) : (
            <>
              <MenuRow icon={<PlusIcon />} label="Add existing repository…" onClick={() => (setMenu(null), props.onAdd())} />
              <MenuRow icon={<CloudIcon />} label="Clone repository…" onClick={() => (setMenu(null), props.onClone())} />
              <MenuRow icon={<FolderIcon />} label="Create new repository…" onClick={() => (setMenu(null), props.onCreate())} />
            </>
          )}
        </Menu>
      )}
    </div>
  );
}

function RepoDetail(props: {
  path: string;
  s: RepoSummary | undefined;
  account: GitAccount | null;
  explicit: boolean;
  opened?: number;
  now: number;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const { s } = props;
  const name = repoName(props.path);
  const origin = s?.remotes.find((r) => r.name === "origin") ?? s?.remotes[0];
  return (
    <div className="dr-fdetail">
      <button className="dr-fdetail-art gt-detail-art" onClick={props.onOpen} title="Open">
        <RepoArt name={name} big />
      </button>
      <strong className="dr-fdetail-name">{name}</strong>
      <span className="gh-faint gt-detail-path">{props.path}</span>
      {s?.missing ? (
        <div className="rs-warn">
          <span>This folder can't be found or isn't a Git repository any more.</span>
        </div>
      ) : (
        <dl className="dr-fmeta">
          <dt>Branch</dt>
          <dd>{s ? (s.branch ?? "Detached HEAD") : "…"}</dd>
          <dt>Sync</dt>
          <dd>{s ? (s.upstream ? `${syncLabel(s)} · ${s.upstream}` : "Not published") : "…"}</dd>
          <dt>Changes</dt>
          <dd>{s ? (s.changes ? `${plural(s.changes, "file")}${s.conflicts ? ` · ${s.conflicts} conflicted` : ""}` : "None") : "…"}</dd>
          <dt>Last commit</dt>
          <dd title={s?.last ? fullDate(s.last.time) : undefined}>{s?.last ? `${s.last.subject} · ${s.last.author}, ${relativeTime(s.last.time, props.now)}` : "—"}</dd>
          <dt>Remote</dt>
          <dd className="gt-detail-url">{origin ? origin.url : "None"}</dd>
          <dt>Account</dt>
          <dd>
            {props.account ? accountLabel(props.account) : "System Git"}
            {!props.explicit && props.account && <span className="gh-faint"> (automatic)</span>}
          </dd>
          <dt>Opened</dt>
          <dd>{props.opened ? relativeTime(Math.floor(props.opened / 1000), props.now) : "—"}</dd>
        </dl>
      )}
      <div className="dr-actions">
        {!s?.missing && (
          <button className="dr-btn primary" onClick={props.onOpen}>
            <OpenIcon /> Open
          </button>
        )}
        {!s?.missing && (
          <button className="dr-btn" onClick={() => void reveal(props.path)}>
            <FolderIcon /> Show in Explorer
          </button>
        )}
        <button className="dr-btn danger" onClick={props.onRemove}>
          <TrashIcon /> Remove from list
        </button>
      </div>
    </div>
  );
}

