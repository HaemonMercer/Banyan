import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { ArchiveIcon, CheckboxIcon, ChevronRightIcon, PencilIcon, PlusIcon, WhiteboardIcon } from "../editor/icons";
import { addTaskRow, setTaskTitle, toggleTaskRow, type TaskRow } from "../desk/taskCard";
import { dayTitle } from "../journal/journal";
import type { Docs } from "../journal/useJournals";
import { openPage } from "../pages/pageRef";
import { archiveWidget, editWidget, gatherWidgets, isPending, widgetDoc, type TaskWidget, type WidgetOrigin, type WidgetStore } from "./allTasks";
import { TaskGlyph } from "./TaskGlyph";
import { useViewHtml } from "./useViewHtml";
import "./bujo.css";

type Show = "open" | "done" | "all";
const SHOWS: { id: Show; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "done", label: "Done" },
  { id: "all", label: "All" },
];

/**
 * 頂端列月曆旁的 Tasks：按了打開一個視窗，列出所有白板上的 Task 小組件（`allTasks.ts`），一個小組件一組。
 * 在這裡可以打勾、幫小組件改名、加新的一項、封存（都寫回那張白板）；點來源或內容打開那張白板並選取它。
 * 封存的小組件不列在上面，最下面的「Archived」打開才看得到（可以取消封存）。
 */
export function TasksButton(props: { desks: Docs; dayBoards: Docs; now: string; onOpen: (o: WidgetOrigin) => void }) {
  const { desks, dayBoards, now } = props;
  const [open, setOpen] = useState(false);
  const [show, setShow] = useState<Show>("open");
  const [showArchived, setShowArchived] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: globalThis.MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      // 改名、加項目的輸入框自己處理 Esc
      if (e.key === "Escape" && !e.defaultPrevented) setOpen(false);
    };
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [open]);

  const all = useMemo(
    () => (open ? gatherWidgets({ desks: desks.view, dayBoards: dayBoards.view }) : []),
    [open, desks.view, dayBoards.view],
  );
  const widgets = all.filter((w) => !w.archived);
  const archived = all.filter((w) => w.archived);
  const pending = widgets.reduce((n, w) => n + w.rows.filter(isPending).length, 0);
  const keep = (r: TaskRow) => (show === "all" ? true : show === "open" ? isPending(r) : !isPending(r));
  const shown = show === "done" ? widgets.filter((w) => w.rows.some(keep)) : widgets;

  const stores: Record<WidgetStore, Docs> = { desks, dayBoards };
  const edit = (w: TaskWidget, fn: (text: string) => string) => {
    const { store, key } = widgetDoc(w.origin);
    stores[store].modify(key, (src) => editWidget(src, w.origin, fn));
  };
  const archive = (w: TaskWidget, on: boolean) => {
    const { store, key } = widgetDoc(w.origin);
    stores[store].modify(key, (src) => archiveWidget(src, w.origin, on));
  };
  const go = (o: WidgetOrigin) => {
    setOpen(false);
    props.onOpen(o);
  };

  return (
    <div className="tasks-wrap" ref={ref}>
      <button className={`icon-btn${open ? " on" : ""}`} onClick={() => setOpen((v) => !v)} title="All tasks" aria-label="All tasks" aria-expanded={open}>
        <CheckboxIcon />
      </button>
      {open && (
        <div className="tasks-pop" role="dialog" aria-label="All tasks">
          <div className="tl-head">
            <span className="tl-title">Tasks</span>
            <div className="tl-seg" role="tablist">
              {SHOWS.map((s) => (
                <button key={s.id} role="tab" aria-selected={show === s.id} className={show === s.id ? "on" : ""} onClick={() => setShow(s.id)}>
                  {s.label}
                  {s.id === "open" && pending > 0 && <span className="tl-n">{pending}</span>}
                </button>
              ))}
            </div>
          </div>
          <div className="tl-list">
            {!desks.ready || !dayBoards.ready ? (
              <p className="tl-empty">Loading…</p>
            ) : shown.length === 0 ? (
              <p className="tl-empty">
                {show === "done" ? "Nothing done yet." : archived.length ? "No task lists. The archived ones are below." : "No task lists yet. On a whiteboard, use Insert ▾ → Tasks."}
              </p>
            ) : (
              shown.map((w) => (
                <WidgetGroup
                  key={w.key}
                  widget={w}
                  now={now}
                  rows={w.rows.filter(keep)}
                  canAdd={show !== "done"}
                  onEdit={(fn) => edit(w, fn)}
                  onArchive={() => archive(w, true)}
                  onOpen={() => go(w.origin)}
                />
              ))
            )}
            {archived.length > 0 && (
              <div className={`tl-archived${showArchived ? " open" : ""}`}>
                <button className="tl-archived-toggle" onClick={() => setShowArchived((v) => !v)} aria-expanded={showArchived}>
                  <ChevronRightIcon />
                  <ArchiveIcon />
                  Archived
                  <span className="tl-n">{archived.length}</span>
                </button>
                {showArchived &&
                  archived.map((w) => (
                    <div key={w.key} className="tl-arch-row">
                      <button className="tl-arch-name" onClick={() => go(w.origin)} title="Open this whiteboard">
                        <span className="tl-arch-title">{w.title || "Tasks"}</span>
                        <span className="tl-arch-where">{whereLabel(w.origin, now)}</span>
                      </button>
                      <button className="tl-unarchive" onClick={() => archive(w, false)} title="Show it in Tasks again">
                        Unarchive
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** 小組件在哪裡：「Nov 27 · Whiteboard」或 Desk 檔名 */
function whereLabel(o: WidgetOrigin, now: string): string {
  return o.kind === "dayboard" ? `${dayTitle(o.date, now)} · Whiteboard` : o.file;
}

function WidgetGroup(props: {
  widget: TaskWidget;
  now: string;
  rows: TaskRow[];
  canAdd: boolean;
  onEdit: (fn: (text: string) => string) => void;
  onArchive: () => void;
  onOpen: () => void;
}) {
  const { widget: w } = props;
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(w.title);
  const [draft, setDraft] = useState("");
  const done = w.rows.filter((r) => !isPending(r)).length;
  const rename = () => {
    setRenaming(false);
    if (name.trim() !== w.title) props.onEdit((t) => setTaskTitle(t, name));
  };
  return (
    <section className="tl-group">
      <div className="tl-ghead">
        {renaming ? (
          <input
            className="tl-rename"
            autoFocus
            value={name}
            placeholder="Tasks"
            aria-label="Task list name"
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") {
                e.preventDefault();
                rename();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setName(w.title);
                setRenaming(false);
              }
            }}
          />
        ) : (
          <>
            <button
              className={`tl-name${w.title ? "" : " untitled"}`}
              onClick={() => {
                setName(w.title);
                setRenaming(true);
              }}
              title="Rename this task list"
            >
              {w.title || "Tasks"}
            </button>
            <button
              className="tl-pen"
              onClick={() => {
                setName(w.title);
                setRenaming(true);
              }}
              title="Rename"
              aria-label="Rename this task list"
            >
              <PencilIcon />
            </button>
          </>
        )}
        {w.rows.length > 0 && (
          <span className="tl-gcount">
            {done}/{w.rows.length}
          </span>
        )}
        <button className="tl-archive" onClick={props.onArchive} title="Archive: hide it from Tasks" aria-label="Archive this task list">
          <ArchiveIcon />
        </button>
      </div>
      <button className="tl-src" onClick={props.onOpen} title="Open this whiteboard">
        <WhiteboardIcon />
        <span className="tl-src-name">{whereLabel(w.origin, props.now)}</span>
      </button>
      {props.rows.map((r) => (
        <Row key={r.line} row={r} onToggle={() => props.onEdit((t) => toggleTaskRow(t, r.line))} onOpen={props.onOpen} />
      ))}
      {props.canAdd && (
        <div className="tl-row tl-new">
          <span className="tl-plus">
            <PlusIcon />
          </span>
          <input
            className="tl-add"
            value={draft}
            placeholder="Add a task"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") {
                e.preventDefault();
                const v = draft.trim();
                if (!v) return;
                props.onEdit((t) => addTaskRow(t, v).text);
                setDraft("");
              } else if (e.key === "Escape" && draft) {
                e.preventDefault();
                setDraft("");
              }
            }}
          />
        </div>
      )}
    </section>
  );
}

function Row(props: { row: TaskRow; onToggle: () => void; onOpen: () => void }) {
  const { row } = props;
  const html = useViewHtml(row.text);
  const click = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    e.preventDefault();
    if (a?.classList.contains("page-ref")) openPage(a.getAttribute("data-page") ?? "");
    else if (!a) props.onOpen();
  };
  return (
    <div className={`tl-row t-${row.state}${row.depth ? " sub" : ""}`} style={row.depth ? { paddingLeft: 4 + row.depth * 22 } : undefined}>
      <TaskGlyph state={row.state} box={row.state === "open" || row.state === "done"} onClick={props.onToggle} />
      <span className="tl-text" onClick={click} title="Open on its whiteboard" dangerouslySetInnerHTML={{ __html: html || "&nbsp;" }} />
    </div>
  );
}
