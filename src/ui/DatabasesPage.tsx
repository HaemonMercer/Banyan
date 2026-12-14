// 資料庫頁（設計圖 43）：左邊是所有資料庫的清單，右邊是點開的那一個。
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { arrange, rowsOf } from "../store/database";
import * as D from "../store/dbActions";
import { isLoose } from "../store/doc";
import { REFS_BOARD } from "../refs/ids";
import type { DatabaseItem, DbRef, ViewKind } from "../store/model";
import { AppCtx, loadLocal, saveLocal, useApp, useSnapshot } from "./app-state";
import { DatabaseView } from "./database/DatabaseView";
import { DbHostCtx, dropAt, nextRow, type DbDrop, type DbHost } from "./database/host";
import { currentView } from "./database/local";
import { KindPick } from "./database/menus";
import { Pop, Row, Sep } from "./database/Pop";
import { LineInput } from "./database/props";
import * as P from "../store/projects";
import { groupByProject, projectOf, type DbGroup } from "../store/projects";
import { Icon } from "./Icon";
import { Tip } from "./Menu";

/** 看過的資料庫，最近的在前面 */
const SEEN = "banyan.databases.seen";
const nameOf = (db: DatabaseItem) => db.title || "未命名資料庫";
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);

export function DatabasesPage() {
  const app = useApp();
  const { store, page, showDatabase, layout } = app;
  const snap = useSnapshot(store);
  const [query, setQuery] = useState("");
  const [naming, setNaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ at: DOMRect; ref: DbRef; page?: "move" } | null>(null);
  const [pmenu, setPmenu] = useState<{ at: DOMRect; id: string } | null>(null);
  const [addMenu, setAddMenu] = useState<DOMRect | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [folds, setFolds] = useState<Record<string, boolean>>(() => loadLocal(FOLDS, {}));
  const [over, setOver] = useState<string | null>(null);
  const narrow = layout === "narrow";
  const openId = page.kind === "databases" ? page.db : undefined;
  const ro = store.readOnly;

  const all = useMemo(
    () =>
      D.allDatabases(store)
        // 文獻庫有自己的頁面（spec「文獻庫與想法」的「左側欄」）
        .filter(({ boardId }) => boardId !== REFS_BOARD)
        .map(({ boardId, db }) => ({ boardId, db, name: nameOf(db), board: isLoose(boardId) ? "" : snap.boards[boardId]?.title || "未命名白板" }))
        .sort((a, b) => a.name.localeCompare(b.name, "zh-Hant")),
    [store, snap],
  );
  const q = query.trim().toLowerCase();
  const rows = all.filter((x) => `${x.name} ${x.board}`.toLowerCase().includes(q));
  const current = all.find((x) => x.db.id === openId);
  const groups = groupByProject(snap, rows, !q);
  const hasProjects = Object.keys(snap.projects).length > 0;
  const currentProject = current ? projectOf(snap, current.db) : null;

  // 沒有指定、或正在看的被刪掉了：換一個
  const before = useRef<string[]>([]);
  useEffect(() => {
    const ids = all.map((x) => x.db.id);
    const list = before.current;
    before.current = ids;
    if (current) return saveLocal(SEEN, [current.db.id, ...loadLocal<string[]>(SEEN, []).filter((id) => id !== current.db.id)].slice(0, 20));
    if (narrow || !ids.length) return void (openId && showDatabase(null));
    const i = openId ? list.indexOf(openId) : -1;
    const near = i < 0 ? loadLocal<string[]>(SEEN, []) : [...list.slice(i + 1), ...list.slice(0, i).reverse()];
    showDatabase(near.find((id) => ids.includes(id)) ?? ids[0]);
  }, [all, current, openId, narrow, showDatabase]);

  /** 收合：專案預設展開，「已歸檔」和歸檔的專案預設收合；正在看的那一個所在的一定展開 */
  const isOpen = (key: string, archived = false) => {
    if (q) return true;
    if (currentProject && (key === currentProject.id || (key === ARCHIVED && currentProject.archived))) return true;
    return folds[key] ?? !archived;
  };
  const toggle = (key: string, archived = false) => {
    const next = { ...folds, [key]: !isOpen(key, archived) };
    setFolds(next);
    saveLocal(FOLDS, next);
  };

  const [kinds, setKinds] = useState<{ at: DOMRect; project?: string } | null>(null);
  const create = (kind: ViewKind) => {
    const project = kinds?.project;
    setKinds(null);
    const id = D.createLooseDatabase(store, kind);
    if (!id) return;
    const made = project && D.allDatabases(store).find((x) => x.db.id === id);
    if (made) P.setDbProject(store, { boardId: made.boardId, dbId: id }, project!);
    setQuery("");
    showDatabase(id);
    setNaming(id);
  };
  const newProject = () => {
    setAddMenu(null);
    const id = P.createProject(store);
    setQuery("");
    setRenaming(id);
  };
  const remove = async (ref: DbRef) => {
    const db = D.getDb(store, ref.boardId, ref.dbId);
    if (!db) return;
    const links = D.linksTo(store, db.id).length;
    const ok = await app.confirm({
      title: `刪除「${nameOf(db)}」？`,
      body: `${links ? `${links} 個連結會一起移除。` : ""}卡片都還在卡片庫，在這裡填的屬性會一起刪除。`,
      confirmLabel: "刪除",
      danger: true,
    });
    if (ok) D.deleteDatabase(store, ref);
  };
  const removeProject = async (id: string) => {
    const p = snap.projects[id];
    if (!p) return;
    const n = all.filter((x) => projectOf(snap, x.db)?.id === id).length;
    const ok = await app.confirm({
      title: `刪除專案「${p.name || "未命名專案"}」？`,
      body: n ? `裡面的 ${n} 個資料庫會移到「沒有專案」，不會刪除。` : "這個專案沒有資料庫。",
      confirmLabel: "刪除",
      danger: true,
    });
    if (ok) P.deleteProject(store, id);
  };
  const archive = (id: string, on: boolean) => {
    P.archiveProject(store, id, on);
    const name = snap.projects[id]?.name || "未命名專案";
    if (on) app.toast(`已歸檔「${name}」`, { label: "復原", run: () => P.archiveProject(store, id, false) });
  };

  // 拖曳：資料庫拖到別段、專案標題拖到別的標題前面
  const dragDb = (ref: DbRef) => ({
    draggable: !ro,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DB_DRAG, JSON.stringify(ref));
      e.dataTransfer.effectAllowed = "move";
    },
  });
  const dropZone = (key: string, onDrop: (e: React.DragEvent) => void, accept = [DB_DRAG]) => ({
    "data-over": over === key || undefined,
    onDragOver: (e: React.DragEvent) => {
      if (!accept.some((k) => e.dataTransfer.types.includes(k))) return;
      e.preventDefault();
      setOver(key);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver((o) => (o === key ? null : o));
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(null);
      onDrop(e);
    },
  });
  const dropInto = (project: string | null) => (e: React.DragEvent) => {
    const raw = e.dataTransfer.getData(DB_DRAG);
    if (raw) P.setDbProject(store, JSON.parse(raw) as DbRef, project);
    const pid = e.dataTransfer.getData(PROJECT_DRAG);
    if (pid && project && pid !== project) P.moveProject(store, pid, P.projectList(snap).findIndex((x) => x.id === project));
  };

  const dbRow = ({ db, boardId, name, board }: (typeof all)[number]) => (
    <li key={db.id} className={`dbs-row${db.id === openId ? " on" : ""}${menu?.ref.dbId === db.id ? " menu" : ""}`} onClick={() => showDatabase(db.id)} {...dragDb({ boardId, dbId: db.id })}>
      <Icon name="database" size={16} />
      <span className="dbs-text">
        <span>{name}</span>
        {(board || hasProjects) && <small>{board || "不在白板上"}</small>}
      </span>
      {!(ro && isLoose(boardId)) && (
        <button
          className="icon-btn"
          aria-label="選項"
          onClick={(e) => {
            e.stopPropagation();
            setMenu({ at: e.currentTarget.getBoundingClientRect(), ref: { boardId, dbId: db.id } });
          }}
        >
          <Icon name="more" size={16} />
        </button>
      )}
    </li>
  );

  const section = (g: DbGroup<(typeof all)[number]>, archived = false) => {
    const key = g.project?.id ?? NO_PROJECT;
    const open = isOpen(key, archived);
    const p = g.project;
    return (
      <li key={key} className={`dbs-sec${archived ? " archived" : ""}`} {...(ro ? {} : dropZone(key, dropInto(p?.id ?? null), p && !archived ? [DB_DRAG, PROJECT_DRAG] : [DB_DRAG]))}>
        <div
          className={`dbs-sec-head${pmenu?.id === key ? " menu" : ""}`}
          onClick={() => renaming !== key && toggle(key, archived)}
          draggable={!!p && !archived && !ro && renaming !== key}
          onDragStart={(e) => {
            if (!p) return;
            e.dataTransfer.setData(PROJECT_DRAG, p.id);
            e.dataTransfer.effectAllowed = "move";
          }}
        >
          <Icon name={open ? "chevD" : "chevR"} size={14} />
          {p && renaming === p.id ? (
            <LineInput
              className="dbs-sec-input"
              value={p.name}
              placeholder="未命名專案"
              onDone={(v) => {
                if (v !== null && v.trim() !== p.name) P.renameProject(store, p.id, v.trim());
                setRenaming(null);
              }}
            />
          ) : (
            <span className={`dbs-sec-name${p ? "" : " none"}`}>{p ? p.name || "未命名專案" : "沒有專案"}</span>
          )}
          <span className="dbs-sec-count">{g.items.length}</span>
          {p && !ro && renaming !== p.id && (
            <span className="dbs-sec-tools">
              {!archived && (
                <Tip label="在這個專案新增資料庫">
                  <button
                    className="icon-btn"
                    aria-label="在這個專案新增資料庫"
                    onClick={(e) => {
                      e.stopPropagation();
                      setKinds({ at: e.currentTarget.getBoundingClientRect(), project: p.id });
                    }}
                  >
                    <Icon name="plus" size={14} />
                  </button>
                </Tip>
              )}
              <button
                className="icon-btn"
                aria-label="專案選項"
                onClick={(e) => {
                  e.stopPropagation();
                  setPmenu({ at: e.currentTarget.getBoundingClientRect(), id: p.id });
                }}
              >
                <Icon name="more" size={14} />
              </button>
            </span>
          )}
        </div>
        {open && (
          <ul className="dbs-sec-rows">
            {g.items.map(dbRow)}
            {!g.items.length && <li className="dbs-sec-empty">沒有資料庫</li>}
          </ul>
        )}
      </li>
    );
  };

  const archivedCount = groups.archived.length;
  const archivedOpen = isOpen(ARCHIVED, true);
  const addProjectMenu = (at: DOMRect) => setAddMenu(at);
  const add = (
    <Tip label="新增">
      <button className={`icon-btn${kinds || addMenu ? " on" : ""}`} aria-label="新增" onClick={(e) => addProjectMenu(e.currentTarget.getBoundingClientRect())}>
        <Icon name="plus" size={18} />
      </button>
    </Tip>
  );
  const moveRef = menu?.ref;
  const moveDb = moveRef && D.getDb(store, moveRef.boardId, moveRef.dbId);
  const moveCur = moveDb ? projectOf(snap, moveDb)?.id ?? null : null;
  const plist = P.projectList(snap);

  return (
    <div className={`dbs${narrow ? " narrow" : ""}`}>
      {!(narrow && current) && (
        <div className="dbs-list">
          <div className="dbs-head">
            資料庫
            {!ro && add}
          </div>
          <label className="dbs-search">
            <Icon name="search" size={16} />
            <input placeholder="搜尋" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQuery("")} />
          </label>
          <ul className="dbs-rows">
            {hasProjects ? groups.live.map((g) => section(g)) : rows.map(dbRow)}
            {archivedCount > 0 && (
              <li className="dbs-arch">
                <div className="dbs-sec-head dbs-arch-head" onClick={() => toggle(ARCHIVED, true)}>
                  <Icon name={archivedOpen ? "chevD" : "chevR"} size={14} />
                  <Icon name="archive" size={14} />
                  <span className="dbs-sec-name">已歸檔（{archivedCount}）</span>
                </div>
                {archivedOpen && <ul className="dbs-sec-rows">{groups.archived.map((g) => section(g, true))}</ul>}
              </li>
            )}
            {all.length > 0 && !rows.length && <li className="dbs-none">沒有符合的資料庫</li>}
            {narrow && !all.length && !hasProjects && <li className="dbs-none">沒有資料庫</li>}
          </ul>
        </div>
      )}
      {current ? (
        <AppCtx.Provider value={{ ...app, boardId: current.boardId }}>
          <DatabasePane
            key={current.db.id}
            db={current.db}
            tag={currentProject?.archived ? "已歸檔" : undefined}
            naming={naming === current.db.id}
            setNaming={(v) => setNaming(v ? current.db.id : null)}
            onRemove={() => void remove({ boardId: current.boardId, dbId: current.db.id })}
          />
        </AppCtx.Provider>
      ) : (
        !narrow &&
        !all.length && (
          <div className="dbs-body">
            <div className="page-empty">
              <div>沒有資料庫</div>
              {!ro && (
                <Tip label="新增資料庫">
                  <button className="btn primary icon-only" aria-label="新增資料庫" onClick={(e) => setKinds({ at: e.currentTarget.getBoundingClientRect() })}>
                    <Icon name="plus" />
                  </button>
                </Tip>
              )}
            </div>
          </div>
        )
      )}
      {addMenu && (
        <Pop at={addMenu} onClose={() => setAddMenu(null)}>
          <Row
            icon="database"
            label="新增資料庫"
            onClick={() => {
              setKinds({ at: addMenu });
              setAddMenu(null);
            }}
          />
          <Row icon="folder" label="新增專案" onClick={newProject} />
        </Pop>
      )}
      {kinds && (
        <Pop at={kinds.at} onClose={() => setKinds(null)}>
          <KindPick onPick={create} />
        </Pop>
      )}
      {pmenu && snap.projects[pmenu.id] && (
        <Pop at={pmenu.at} onClose={() => setPmenu(null)}>
          {snap.projects[pmenu.id].archived ? (
            <Row icon="archive" label="取消歸檔" onClick={() => (archive(pmenu.id, false), setPmenu(null))} />
          ) : (
            <>
              <Row icon="pencil" label="改名" onClick={() => (setRenaming(pmenu.id), setPmenu(null))} />
              <Row icon="archive" label="歸檔" onClick={() => (archive(pmenu.id, true), setPmenu(null))} />
            </>
          )}
          <Row icon="trash" label="刪除專案" danger onClick={() => (void removeProject(pmenu.id), setPmenu(null))} />
        </Pop>
      )}
      {menu && menu.page === "move" && moveRef && (
        <Pop at={menu.at} onClose={() => setMenu(null)}>
          {plist
            .filter((x) => !x.archived)
            .map((x) => (
              <Row key={x.id} icon="folder" label={x.name || "未命名專案"} on={moveCur === x.id} onClick={() => (P.setDbProject(store, moveRef, x.id), setMenu(null))} />
            ))}
          <Row label="沒有專案" on={moveCur === null} onClick={() => (P.setDbProject(store, moveRef, null), setMenu(null))} />
          {plist.some((x) => x.archived) && <Sep />}
          {plist
            .filter((x) => x.archived)
            .map((x) => (
              <Row key={x.id} icon="archive" label={<span className="muted">{x.name || "未命名專案"}</span>} on={moveCur === x.id} onClick={() => (P.setDbProject(store, moveRef, x.id), setMenu(null))} />
            ))}
        </Pop>
      )}
      {menu && !menu.page && (
        <Pop at={menu.at} onClose={() => setMenu(null)}>
          {!ro && (
            <Row
              icon="pencil"
              label="改名"
              onClick={() => {
                showDatabase(menu.ref.dbId);
                setNaming(menu.ref.dbId);
                setMenu(null);
              }}
            />
          )}
          {!isLoose(menu.ref.boardId) && <Row icon="jump" label="在白板上打開" onClick={() => app.openDatabase(menu.ref)} />}
          {!ro && <Row icon="folder" label="移到專案" note={moveCur ? snap.projects[moveCur]?.name || "未命名專案" : undefined} onClick={() => setMenu({ ...menu, page: "move" })} />}
          {!ro && (
            <Row
              icon="trash"
              label="刪除資料庫"
              danger
              onClick={() => {
                void remove(menu.ref);
                setMenu(null);
              }}
            />
          )}
        </Pop>
      )}
    </div>
  );
}

const FOLDS = "banyan.databases.folds";
const NO_PROJECT = "none";
const ARCHIVED = "archived";
const DB_DRAG = "application/x-banyan-db";
const PROJECT_DRAG = "application/x-banyan-project";

type Drag = { ids: string[]; x: number; y: number; drop: DbDrop | null };

/** 拖到資料庫外面放開（文獻庫頁：拖到收藏集上） */
export interface Outside {
  /** 拖到這裡：回傳要不要接（畫面自己標出目標） */
  over(x: number, y: number): boolean;
  drop(cardIds: string[], x: number, y: number): void;
}

/** 右邊：一個資料庫。選取和拖曳在這裡處理，和畫布上一樣。extra 是文獻庫頁多的設定 */
export function DatabasePane({ db, tag, naming, setNaming, onRemove, extra, outside }: { db: DatabaseItem; tag?: string; naming: boolean; setNaming(v: boolean): void; onRemove(): void; extra?: Partial<DbHost>; outside?: Outside }) {
  const app = useApp();
  const { store, boardId, selection, setSelection } = app;
  const snap = useSnapshot(store);
  const body = useRef<HTMLDivElement>(null);
  const anchor = useRef<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const items = snap.items[boardId] ?? {};
  const cardIdOf = (id: string) => {
    const it = items[id];
    return it?.type === "card" ? it.cardId : "";
  };
  const dbEl = () => body.current?.querySelector<HTMLElement>("[data-db]") ?? null;
  const shown = () => [...(dbEl()?.querySelectorAll<HTMLElement>("[data-item]") ?? [])].map((el) => el.dataset.item!);
  const picked = [...selection].filter((id) => items[id]?.type === "card");

  /** 取消還沒放開的拖曳 */
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);

  const innerDown: DbHost["innerDown"] = (e, dbId, id, click) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const order = shown();
    let sel = new Set(picked.filter((k) => order.includes(k)));
    const mod = e.metaKey || e.ctrlKey;
    if (e.shiftKey && anchor.current && order.includes(anchor.current)) {
      const [a, b] = [order.indexOf(anchor.current), order.indexOf(id)].sort((x, y) => x - y);
      sel = new Set(order.slice(a, b + 1));
      setSelection(sel);
    } else {
      anchor.current = id;
      if (mod || e.shiftKey) {
        if (!sel.delete(id)) sel.add(id);
        setSelection(sel);
      } else if (!click && !sel.has(id)) {
        sel = new Set([id]);
        setSelection(sel);
      }
    }
    const extend = mod || e.shiftKey;
    const ids = sel.has(id) ? order.filter((k) => sel.has(k)) : [id];
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    const dropFor = (p: PointerEvent): DbDrop | null => {
      const r = body.current?.getBoundingClientRect();
      const el = dbEl();
      if (!r || !el || p.clientX < r.left || p.clientX > r.right || p.clientY < r.top || p.clientY > r.bottom) return null;
      return dropAt(el, p.clientX, p.clientY, new Set(ids));
    };
    const onMove = (p: PointerEvent) => {
      if (store.readOnly) return;
      moved ||= Math.hypot(p.clientX - start.x, p.clientY - start.y) > 4;
      if (!moved) return;
      const out = !!outside?.over(p.clientX, p.clientY);
      setDrag({ ids, x: p.clientX, y: p.clientY, drop: out ? null : dropFor(p) });
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", stop);
      cancel.current = null;
      outside?.over(-1, -1);
      setDrag(null);
    };
    const onUp = (p: PointerEvent) => {
      stop();
      if (!moved) {
        if (!extend) (click ?? (() => setSelection(new Set([id]))))();
        return;
      }
      if (outside?.over(p.clientX, p.clientY)) {
        outside.over(-1, -1);
        return outside.drop(ids.map(cardIdOf), p.clientX, p.clientY);
      }
      const drop = dropFor(p);
      if (!drop) return;
      store.undo.stopCapturing();
      const r = D.putInDb(store, boardId, ids.map(cardIdOf), drop, ids);
      store.undo.stopCapturing();
      setSelection(new Set(r.ids));
      if (r.hidden) app.toast(`${r.hidden} 張被篩選隱藏`, { label: "清除篩選", run: () => D.updateView(store, boardId, dbId, drop.viewId, { filters: [] }) });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", stop);
    cancel.current = stop;
  };

  const removeRows = (ids: string[]) => {
    store.undo.stopCapturing();
    D.removeRows(store, ids);
    store.undo.stopCapturing();
    setSelection(new Set());
  };

  const host: DbHost = {
    page: true,
    tag,
    selection,
    dragging: new Set(drag?.ids ?? []),
    drop: drag?.drop ?? null,
    flash: null,
    ends: NONE,
    innerDown,
    report: () => {},
    select: (ids) => setSelection(new Set(ids.filter((id) => id !== db.id))),
    takeOut: (_, ids) => {
      if (isLoose(boardId)) return removeRows(ids);
      const order = arrange(db, currentView(db.id, db.views), rowsOf(items, db.id), snap.cards).flatMap((l) => l.rows.map((r) => r.id));
      store.undo.stopCapturing();
      D.takeOut(store, boardId, order.filter((id) => ids.includes(id)), { x: db.x + db.w + 40, y: db.y });
      store.undo.stopCapturing();
      setSelection(new Set());
    },
    removeCards: removeRows,
    removeDb: onRemove,
    ...extra,
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && cancel.current) return cancel.current();
      if (typing(e.target)) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      if (app.focusCard || document.querySelector(".dialog-mask") || !picked.length) return;
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape") setSelection(new Set());
      else if ((e.key === "Delete" || e.key === "Backspace") && !store.readOnly) (extra?.removeCards ?? removeRows)(picked);
      else if (mod && e.key === "Enter" && picked.length === 1) app.setOpenCard(cardIdOf(picked[0]));
      else if (!mod && e.key === "Enter" && picked.length === 1 && extra?.openRow) extra.openRow(cardIdOf(picked[0]));
      else if (!mod && e.key.startsWith("Arrow")) {
        e.preventDefault();
        const el = dbEl();
        const to = el && nextRow(el, picked[0], e.key);
        if (!to) return;
        anchor.current = to;
        setSelection(new Set([to]));
        el.querySelector(`[data-item="${to}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="dbs-body" ref={body} onPointerDown={(e) => e.button === 0 && setSelection(new Set())}>
      <DbHostCtx.Provider value={host}>
        <DatabaseView item={db} lod={false} editing={naming} onEdit={setNaming} />
      </DbHostCtx.Provider>
      {drag &&
        createPortal(
          <>
            {drag.drop?.line && <div className="db-line fixed" style={{ left: drag.drop.line.x, top: drag.drop.line.y, width: drag.drop.line.w, height: drag.drop.line.h }} />}
            <div className="db-ghost fixed" style={{ left: drag.x, top: drag.y }}>
              <span>{snap.cards[cardIdOf(drag.ids[0])]?.name || "未命名卡片"}</span>
              {drag.ids.length > 1 && <em>{drag.ids.length}</em>}
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}

const NONE: ReadonlySet<string> = new Set();
