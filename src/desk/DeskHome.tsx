import { useEffect, useMemo, useRef, useState } from "react";
import {
  ClockIcon,
  DeskIcon,
  DocIcon,
  DrawIcon,
  GalleryIcon,
  ListIcon,
  NoteIcon,
  OpenIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SheetIcon,
  SketchIcon,
  SlidesIcon,
  TemplateIcon,
  TrashIcon,
} from "../editor/icons";
import { RenameField } from "./DeskView";
import type { Docs } from "../journal/useJournals";
import { pageKey } from "../pages/pageRef";
import { parseFile, type DeskFile, type DockDoc } from "./file";
import {
  fileSummary,
  freeName,
  isRecent,
  lastActive,
  matchFile,
  RECENT_DAYS,
  sortDesk,
  timeAgo,
  type DeskScope,
  type DeskSortKey,
  type FileActivity,
} from "./home";
import { loadActivity } from "./store";
import { BoardThumb } from "./BoardThumb";
export { BoardThumb };
import { FILE_TEMPLATES, fileFromTemplate, templateOfFile } from "./deskTemplates";
import { TemplateGallery, type GalleryItem } from "./TemplateGallery";
import { boxSelect, Menu, MenuRow } from "../drawer/ui";
import "./board.css";
import "./desk.css";
import "../drawer/drawer.css";
import { confirmDialog } from "../ui/dialogs";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

type ViewMode = "icons" | "details";
const VIEW_KEY = "banyan.deskHomeView";
const SORT_KEY = "banyan.deskHomeSort";
const SCOPE_KEY = "banyan.deskHomeScope";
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
const isScope = (v: unknown): v is DeskScope => v === "all" || v === "recent" || v === "templates";
const isSort = (v: unknown): v is { key: DeskSortKey; desc: boolean } =>
  !!v && typeof v === "object" && ["name", "docs", "active"].includes((v as { key: string }).key);

const SCOPE_LABEL: Record<DeskScope, string> = { all: "All Files", recent: "Recent", templates: "Templates" };

/**
 * Desk 首頁（側邊欄「Desk」），樣式照 Drawer 的檔案庫：左欄是範圍（All Files、Recent、Templates），
 * 中間是範圍裡的檔案（大圖示＝白板縮圖，或詳細資料，標題列可以排序），右欄是選取的檔案。
 * Templates 列出使用者存的檔案範本，打開＝用它建立新檔案。
 */
export function DeskView(props: {
  files: Docs;
  /** 使用者存的檔案範本（`desk/templates/`） */
  templates: Docs;
  onOpen: (name: string) => void;
  /** content：範本產生的檔案內容 */
  onCreate: (name: string, content: string) => void;
  /** 刪掉這些檔案（App 問一次再刪） */
  onDelete: (names: string[]) => void;
  /** 改名（App 搬檔案、連結與紀錄）；回傳錯誤訊息 */
  onRename: (from: string, to: string) => Promise<string | null>;
}) {
  const { templates } = props;
  const [scope, setScope] = useState<DeskScope>(() => loadLocal(SCOPE_KEY, isScope, "all"));
  const [view, setView] = useState<ViewMode>(() => loadLocal(VIEW_KEY, isView, "icons"));
  const [sort, setSort] = useState(() => loadLocal(SORT_KEY, isSort, { key: "active" as DeskSortKey, desc: true }));
  useEffect(() => saveLocal(SCOPE_KEY, scope), [scope]);
  useEffect(() => saveLocal(VIEW_KEY, view), [view]);
  useEffect(() => saveLocal(SORT_KEY, sort), [sort]);
  // 選取（可以好幾個，跟 Drawer 的檔案庫一樣）；anchor 是 Shift 選一段的起點
  const [sel, setSel] = useState<string[]>([]);
  const anchor = useRef<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; on: "entry" | "blank" } | null>(null);
  // New file：先挑範本（choosing），再打名稱（adding：預設名稱與檔案內容）
  const [choosing, setChoosing] = useState(false);
  const [adding, setAdding] = useState<{ base: string; content: string } | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 3000);
    return () => window.clearTimeout(t);
  }, [notice]);
  const [query, setQuery] = useState("");
  useEffect(() => setQuery(""), [scope]);
  const bodyRef = useRef<HTMLDivElement>(null);
  // 相對時間每分鐘更新；活動紀錄在打開首頁時讀一次（檔案頁會更新它）
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const activity = useMemo<Record<string, FileActivity>>(loadActivity, [props.files.dates]);

  const names = useMemo(() => [...(props.files.dates ?? [])], [props.files.dates]);
  const contents = props.files.view;
  const entries = useMemo(() => names.map((name) => ({ name, file: parseFile(contents[name] ?? "") })), [names, contents]);
  const userTemplates = useMemo(
    () => [...(templates.dates ?? [])].filter((n) => templates.contents[n]?.trim()).sort((a, b) => a.localeCompare(b)),
    [templates.dates, templates.contents],
  );
  const templateEntries = useMemo(
    () => userTemplates.map((name) => ({ name, file: parseFile(templates.contents[name] ?? "") })),
    [userTemplates, templates.contents],
  );
  const inTemplates = scope === "templates";
  const recentCount = useMemo(() => names.filter((n) => isRecent(activity[n], now)).length, [names, activity, now]);
  const shown = useMemo(() => {
    const base = inTemplates ? templateEntries : scope === "recent" ? entries.filter((e) => isRecent(activity[e.name], now)) : entries;
    return sortDesk(
      base.filter((e) => matchFile(e, query)),
      inTemplates ? {} : activity,
      inTemplates && sort.key === "active" ? "name" : sort.key,
      inTemplates && sort.key === "active" ? false : sort.desc,
    );
  }, [inTemplates, templateEntries, scope, entries, activity, now, query, sort]);
  const order = useMemo(() => shown.map((e) => e.name), [shown]);
  const one = sel.length === 1 ? (shown.find((e) => e.name === sel[0]) ?? null) : null;
  const many = sel.length > 1 ? shown.filter((e) => sel.includes(e.name)) : [];

  // 選取的東西不在畫面上了就拿掉
  useEffect(() => {
    if (!sel.every((n) => order.includes(n))) setSel((s) => s.filter((n) => order.includes(n)));
  }, [order, sel]);

  /** 點一下：Shift 選一段、Ctrl 加選／取消、不按就只選它 */
  const pick = (e: React.PointerEvent | React.MouseEvent, name: string) => {
    if (e.shiftKey && anchor.current && order.includes(anchor.current)) {
      const a = order.indexOf(anchor.current);
      const b = order.indexOf(name);
      const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
      setSel(e.ctrlKey || e.metaKey ? [...new Set([...sel, ...range])] : range);
      return;
    }
    anchor.current = name;
    if (e.ctrlKey || e.metaKey) setSel(sel.includes(name) ? sel.filter((x) => x !== name) : [...sel, name]);
    else setSel([name]);
  };

  const gallery = useMemo<GalleryItem[]>(() => {
    if (!choosing) return [];
    const builtin = FILE_TEMPLATES.map((t) => ({ id: "b:" + t.id, label: t.label, hint: t.hint, preview: <FilePreview file={t.make()} /> }));
    const mine = templateEntries.map(({ name: n, file }) => ({
      id: "u:" + n,
      label: n,
      hint: `Your template · ${plural(file.docs.length, "doc")}`,
      preview: <FilePreview file={file} />,
      onDelete: () => deleteTemplate(n),
    }));
    return [...builtin, ...mine];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choosing, templateEntries]);
  const fromTemplate = (n: string) => setAdding({ base: n, content: fileFromTemplate(null, templates.contents[n] ?? "") });
  const pickTemplate = (id: string) => {
    setChoosing(false);
    if (id.startsWith("u:")) fromTemplate(id.slice(2));
    else {
      const t = FILE_TEMPLATES.find((f) => "b:" + f.id === id) ?? FILE_TEMPLATES[0];
      setAdding({ base: t.id === "blank" ? "Untitled" : t.label, content: fileFromTemplate(t.id) });
    }
  };
  async function deleteTemplate(n: string) {
    if (await confirmDialog({ message: `Delete the template “${n}”? Files made from it are kept.`, ok: "Delete", danger: true })) templates.update(n, "");
  }
  /** 把檔案（白板＋Dock）存成範本 */
  const saveTemplate = (name: string) => {
    const tn = freeName(userTemplates, name, pageKey);
    templates.update(tn, templateOfFile(contents[name] ?? ""));
    setNotice(`Saved “${tn}” as a template`);
  };

  /** 打開：檔案就打開，範本就用它建立新檔案 */
  const open = (name: string) => (inTemplates ? fromTemplate(name) : props.onOpen(name));
  /** 刪掉（好幾個也只問一次） */
  const remove = async (list: string[]) => {
    if (!list.length) return;
    if (!inTemplates) return props.onDelete(list);
    if (list.length === 1) return deleteTemplate(list[0]);
    if (await confirmDialog({ message: `Delete ${list.length} templates? Files made from them are kept.`, ok: "Delete", danger: true })) for (const n of list) templates.update(n, "");
  };
  const rename = (from: string, to: string | null) => {
    setRenaming(null);
    bodyRef.current?.focus({ preventScroll: true });
    const t = to?.trim();
    if (!t || t === from) return;
    if (inTemplates) {
      if (userTemplates.some((n) => n !== from && pageKey(n) === pageKey(t))) return setNotice(`A template named “${t}” already exists`);
      templates.update(t, templates.contents[from] ?? "");
      templates.update(from, "");
      setSel([t]);
    } else {
      void props.onRename(from, t).then((err) => (err ? setNotice(err) : setSel([t])));
    }
  };

  const sortBy = (k: DeskSortKey) => setSort((s) => (s.key === k ? { key: k, desc: !s.desc } : { key: k, desc: k !== "name" }));

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, select")) return;
    const cur = anchor.current && sel.includes(anchor.current) ? anchor.current : sel[sel.length - 1];
    const idx = cur === undefined ? -1 : order.indexOf(cur);
    const one1 = sel.length === 1 ? sel[0] : null;
    const step = (d: number) => {
      const next = order[Math.max(0, Math.min(order.length - 1, idx < 0 ? 0 : idx + d))];
      if (!next) return;
      anchor.current = next;
      // Shift＋方向鍵延伸選取
      setSel(e.shiftKey ? [...new Set([...sel, next])] : [next]);
      bodyRef.current?.querySelector(`[data-entry="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" });
    };
    // 大圖示一列有幾個（左右是一格、上下是一列）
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
    } else if (e.key === "Enter" && one1) {
      e.preventDefault();
      open(one1);
    } else if (e.key === "Delete" && sel.length) {
      e.preventDefault();
      remove(sel);
    } else if (e.key === "F2" && one1) {
      e.preventDefault();
      setRenaming(one1);
    } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyA") {
      e.preventDefault();
      setSel(order);
    } else if (e.key === "Escape" && sel.length) {
      e.preventDefault();
      setSel([]);
    }
  };

  const entryProps = (name: string) => ({
    "data-entry": name,
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest("input")) return;
      bodyRef.current?.focus({ preventScroll: true });
      pick(e, name);
    },
    onDoubleClick: (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest("input")) return;
      open(name);
    },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!sel.includes(name)) setSel([name]);
      setMenu({ x: e.clientX, y: e.clientY, on: "entry" });
    },
  });

  const nameOrRename = (name: string) =>
    renaming === name ? (
      <RenameField value={name} className="dr-rename" onDone={(v) => rename(name, v)} />
    ) : (
      <span className="dr-entry-name" title={name}>
        {name}
      </span>
    );

  const head = (k: DeskSortKey, label: string, cls = "") => (
    <button className={`${cls}${sort.key === k ? " sorted" : ""}`} onClick={() => sortBy(k)}>
      {label}
      {sort.key === k && <span className="dr-sort">{sort.desc ? "▾" : "▴"}</span>}
    </button>
  );

  const scopeBtn = (s: DeskScope, icon: React.ReactNode, n: number) => (
    <button className={`dr-scope${scope === s ? " on" : ""}`} onClick={() => setScope(s)}>
      {icon}
      <span className="dr-scope-name">{SCOPE_LABEL[s]}</span>
      {n > 0 && <span className="dr-count">{n}</span>}
    </button>
  );

  const when = (name: string) => {
    const a = activity[name];
    const t = lastActive(a);
    if (!t) return "";
    return `${a?.edited && a.edited >= (a.opened ?? 0) ? "Edited" : "Opened"} ${timeAgo(t, now)}`;
  };
  const what = inTemplates ? "template" : "file";
  const empty = !shown.length;

  return (
    <div className="drawer desk-files">
      <aside className="dr-side">
        <div className="dr-side-head">Desk</div>
        <div className="dr-fixed">
          {scopeBtn("all", <DeskIcon />, names.length)}
          {scopeBtn("recent", <ClockIcon />, recentCount)}
        </div>
        <div className="dr-side-head dr-coll-head">Templates</div>
        <div className="dr-fixed">{scopeBtn("templates", <TemplateIcon />, userTemplates.length)}</div>
      </aside>

      <section className="dr-main dr-files">
        <div className="dr-toolbar">
          <div className="dr-crumbs">
            <span className="dr-crumb here">
              {scope === "all" ? <DeskIcon /> : scope === "recent" ? <ClockIcon /> : <TemplateIcon />} {SCOPE_LABEL[scope]}
            </span>
          </div>
          <label className="dr-search dr-files-search">
            <SearchIcon />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setQuery("")}
              placeholder={`Search ${SCOPE_LABEL[scope]}`}
              spellCheck={false}
            />
          </label>
        </div>
        <div className="dr-toolbar dr-files-actions">
          <button className="dr-btn primary" onClick={() => setChoosing(true)} disabled={!!adding || choosing}>
            <PlusIcon /> New file
          </button>
          {adding && (
            <NewFile
              taken={names}
              base={adding.base}
              onDone={(name) => {
                const content = adding.content;
                setAdding(null);
                if (name) props.onCreate(name, content);
              }}
            />
          )}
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
          className={`dr-files-body dh-files ${view}`}
          ref={bodyRef}
          tabIndex={0}
          onKeyDown={onKey}
          onPointerDown={(e) => {
            // 檔案以外的空白處：拖曳框選（Ctrl／Shift 加選）、點一下取消選取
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
          {view === "details" && !empty && (
            <div className="dr-frow dr-head">
              {head("name", "Name")}
              {head("docs", "Docs")}
              {inTemplates ? <span>Whiteboard</span> : head("active", "Last activity")}
            </div>
          )}
          {view === "icons" ? (
            <div className="dr-tiles">
              {shown.map((e) => (
                <div key={e.name} className={`dr-tile${sel.includes(e.name) ? " on" : ""}`} {...entryProps(e.name)}>
                  <span className="dr-tile-art">
                    <BoardThumb board={e.file.board} />
                  </span>
                  {nameOrRename(e.name)}
                  <span className="dh-tile-meta">
                    {plural(e.file.docs.length, "doc")}
                    {!inTemplates && when(e.name) && ` · ${timeAgo(lastActive(activity[e.name]), now)}`}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            shown.map((e) => (
              <div key={e.name} className={`dr-frow${sel.includes(e.name) ? " on" : ""}`} {...entryProps(e.name)}>
                <span className="dr-fname">
                  <span className="dr-file-glyph">{inTemplates ? <TemplateIcon /> : <DeskIcon />}</span>
                  {nameOrRename(e.name)}
                </span>
                <span>{e.file.docs.length || ""}</span>
                <span>{inTemplates ? fileSummary(e.file).board : when(e.name)}</span>
              </div>
            ))
          )}
          {empty && props.files.ready && (
            <div className="dr-empty">
              {query.trim() ? (
                <>No {what}s match “{query.trim()}”</>
              ) : inTemplates ? (
                <>
                  <strong>No templates yet</strong>
                  Right-click a file and choose Save as template — it shows up here and in New file.
                </>
              ) : scope === "recent" ? (
                <>Files you opened or edited in the last {RECENT_DAYS} days show up here</>
              ) : (
                <>
                  <strong>Your desk is clear</strong>
                  Each file has a Whiteboard for ideas, a Dock for documents and a Tasks board. Click New file to start one.
                </>
              )}
            </div>
          )}
        </div>
        <div className="dr-status">
          {sel.length > 1 ? `${sel.length} of ${shown.length} selected` : plural(shown.length, what)}
          {notice && <span className="dr-notice">{notice}</span>}
        </div>
      </section>

      <aside className="dr-detail">
        {one ? (
          <FileDetail
            key={one.name}
            name={one.name}
            file={one.file}
            template={inTemplates}
            activity={activity[one.name]}
            now={now}
            onOpen={() => open(one.name)}
            onRename={() => setRenaming(one.name)}
            onSaveTemplate={() => saveTemplate(one.name)}
            onDelete={() => remove([one.name])}
          />
        ) : many.length ? (
          <div className="dr-fdetail">
            <strong className="dr-fdetail-name">
              {many.length} {what}s selected
            </strong>
            <div className="dr-attached">
              {many.map((e) => (
                <div key={e.name} className="dr-place">
                  <span className="dr-file-glyph">{inTemplates ? <TemplateIcon /> : <DeskIcon />}</span>
                  <span className="dr-place-text">
                    <span className="dr-place-name">{e.name}</span>
                  </span>
                </div>
              ))}
            </div>
            <div className="dr-actions">
              <button className="dr-btn" onClick={() => setSel([])}>
                Clear selection
              </button>
              <button className="dr-btn danger" onClick={() => remove(sel)}>
                <TrashIcon /> Delete {many.length} {what}s
              </button>
            </div>
          </div>
        ) : (
          <div className="dr-detail-empty">{shown.length ? `${plural(shown.length, what)} · select one to see its details` : ""}</div>
        )}
      </aside>

      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          {menu.on === "entry" && sel.length > 1 ? (
            <>
              <div className="popover-count">
                {sel.length} {what}s selected
              </div>
              <MenuRow
                icon={<TrashIcon />}
                label={inTemplates ? `Delete ${sel.length} templates…` : `Delete ${sel.length} files…`}
                hint="Del"
                danger
                onClick={() => (setMenu(null), remove(sel))}
              />
            </>
          ) : menu.on === "entry" && sel.length === 1 ? (
            <>
              <MenuRow
                icon={inTemplates ? <PlusIcon /> : <OpenIcon />}
                label={inTemplates ? "New file from template" : "Open"}
                hint="Enter"
                onClick={() => (setMenu(null), open(sel[0]))}
              />
              {!inTemplates && <MenuRow icon={<TemplateIcon />} label="Save as template" onClick={() => (setMenu(null), saveTemplate(sel[0]))} />}
              <div className="popover-sep" />
              <MenuRow icon={<PencilIcon />} label="Rename" hint="F2" onClick={() => (setMenu(null), setRenaming(sel[0]))} />
              <MenuRow icon={<TrashIcon />} label={inTemplates ? "Delete template…" : "Delete…"} hint="Del" danger onClick={() => (setMenu(null), remove(sel))} />
            </>
          ) : (
            <MenuRow icon={<PlusIcon />} label="New file…" onClick={() => (setMenu(null), setChoosing(true))} />
          )}
        </Menu>
      )}

      {choosing && (
        <TemplateGallery
          title="Choose a template"
          items={gallery}
          onPick={pickTemplate}
          onClose={() => setChoosing(false)}
          footer="Save any file as a template from its right-click menu."
        />
      )}
    </div>
  );
}

function FileDetail(props: {
  name: string;
  file: DeskFile;
  template: boolean;
  activity: FileActivity | undefined;
  now: number;
  onOpen: () => void;
  onRename: () => void;
  onSaveTemplate: () => void;
  onDelete: () => void;
}) {
  const { file, activity: a } = props;
  const sum = fileSummary(file);
  const stamp = (t: number | undefined) =>
    t ? <dd title={new Date(t).toLocaleString("en-US")}>{timeAgo(t, props.now)}</dd> : <dd className="dr-muted">—</dd>;
  return (
    <div className="dr-fdetail">
      <button className="dr-fdetail-art dh-detail-art" onClick={props.onOpen} title={props.template ? "New file from this template" : "Open"}>
        <BoardThumb board={file.board} />
      </button>
      <strong className="dr-fdetail-name">{props.name}</strong>
      <dl className="dr-fmeta">
        <dt>Whiteboard</dt>
        <dd>{sum.board}</dd>
        <dt>Dock</dt>
        <dd>{sum.docs}</dd>
        {sum.tasks && (
          <>
            <dt>Tasks</dt>
            <dd>{sum.tasks}</dd>
          </>
        )}
        {!props.template && (
          <>
            <dt>Opened</dt>
            {stamp(a?.opened)}
            <dt>Edited</dt>
            {stamp(a?.edited)}
          </>
        )}
      </dl>
      {file.docs.length > 0 && (
        <div className="dr-attached">
          <strong>Documents</strong>
          {file.docs.map((d) => (
            <div key={d.id} className="dr-place">
              <DocKindIcon kind={d.kind} />
              <span className="dr-place-text">
                <span className="dr-place-name">{d.title || "Untitled"}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="dr-actions">
        {props.template ? (
          <button className="dr-btn primary" onClick={props.onOpen}>
            <PlusIcon /> New file from template
          </button>
        ) : (
          <>
            <button className="dr-btn" onClick={props.onOpen}>
              <OpenIcon /> Open
            </button>
            <button className="dr-btn" onClick={props.onSaveTemplate}>
              <TemplateIcon /> Save as template
            </button>
          </>
        )}
        <button className="dr-btn" onClick={props.onRename}>
          <PencilIcon /> Rename
        </button>
        <button className="dr-btn danger" onClick={props.onDelete}>
          <TrashIcon /> {props.template ? "Delete template" : "Delete"}
        </button>
      </div>
    </div>
  );
}

function DocKindIcon(props: { kind: DockDoc["kind"] }) {
  const k = props.kind;
  const Icon = k === "sheet" ? SheetIcon : k === "slides" ? SlidesIcon : k === "draw" ? DrawIcon : k === "sketch" ? SketchIcon : k === "note" ? NoteIcon : DocIcon;
  return (
    <span className={`dr-file-glyph k-${k === "word" ? "doc" : k}`}>
      <Icon />
    </span>
  );
}

/** 範本縮圖：白板縮圖＋ Dock 文件數 */
function FilePreview(props: { file: DeskFile }) {
  return (
    <span className="tgal-file">
      <BoardThumb board={props.file.board} />
      {props.file.docs.length > 0 && <span className="tgal-docs">{props.file.docs.map((d) => d.title).join(" · ")}</span>}
    </span>
  );
}

export function NewFile(props: { taken: string[]; base: string; placeholder?: string; onDone: (name: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const [value, setValue] = useState(() => freeName(props.taken, props.base, pageKey));
  useEffect(() => ref.current?.select(), []);
  const finish = (v: string) => {
    if (done.current) return;
    done.current = true;
    props.onDone(v.trim());
  };
  const exists = props.taken.find((n) => pageKey(n) === pageKey(value.trim()));
  return (
    <div className="dh-new">
      <input
        ref={ref}
        className="dbs-input"
        value={value}
        placeholder={props.placeholder ?? "File name"}
        spellCheck={false}
        aria-label="New file name"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") finish(value);
          else if (e.key === "Escape") finish("");
        }}
        onBlur={() => finish("")}
      />
      <span className="dh-new-hint">{exists ? `Enter opens “${exists}”` : "Enter to create · Esc to cancel"}</span>
    </div>
  );
}
