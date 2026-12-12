// 資料庫頁（設計圖 43）：左邊是所有資料庫的清單，右邊是點開的那一個。
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { arrange, rowsOf } from "../store/database";
import * as D from "../store/dbActions";
import { isLoose } from "../store/doc";
import type { DatabaseItem, DbRef, ViewKind } from "../store/model";
import { AppCtx, loadLocal, saveLocal, useApp, useSnapshot } from "./app-state";
import { DatabaseView } from "./database/DatabaseView";
import { DbHostCtx, dropAt, nextRow, type DbDrop, type DbHost } from "./database/host";
import { currentView } from "./database/local";
import { KindPick } from "./database/menus";
import { Pop, Row } from "./database/Pop";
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
  const [menu, setMenu] = useState<{ at: DOMRect; ref: DbRef } | null>(null);
  const narrow = layout === "narrow";
  const openId = page.kind === "databases" ? page.db : undefined;

  const all = useMemo(
    () =>
      D.allDatabases(store)
        .map(({ boardId, db }) => ({ boardId, db, name: nameOf(db), board: isLoose(boardId) ? "" : snap.boards[boardId]?.title || "未命名白板" }))
        .sort((a, b) => a.name.localeCompare(b.name, "zh-Hant")),
    [store, snap],
  );
  const q = query.trim().toLowerCase();
  const rows = all.filter((x) => `${x.name} ${x.board}`.toLowerCase().includes(q));
  const current = all.find((x) => x.db.id === openId);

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

  const [kinds, setKinds] = useState<DOMRect | null>(null);
  const create = (kind: ViewKind) => {
    setKinds(null);
    const id = D.createLooseDatabase(store, kind);
    if (!id) return;
    setQuery("");
    showDatabase(id);
    setNaming(id);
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
  const add = (
    <Tip label="新增資料庫">
      <button className={`icon-btn${kinds ? " on" : ""}`} aria-label="新增資料庫" onClick={(e) => setKinds(e.currentTarget.getBoundingClientRect())}>
        <Icon name="plus" size={18} />
      </button>
    </Tip>
  );

  return (
    <div className={`dbs${narrow ? " narrow" : ""}`}>
      {!(narrow && current) && (
        <div className="dbs-list">
          <div className="dbs-head">
            資料庫
            {!store.readOnly && add}
          </div>
          <label className="dbs-search">
            <Icon name="search" size={16} />
            <input placeholder="搜尋" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQuery("")} />
          </label>
          <ul className="dbs-rows">
            {rows.map(({ db, boardId, name, board }) => (
              <li key={db.id} className={`dbs-row${db.id === openId ? " on" : ""}${menu?.ref.dbId === db.id ? " menu" : ""}`} onClick={() => showDatabase(db.id)}>
                <Icon name="database" size={16} />
                <span className="dbs-text">
                  <span>{name}</span>
                  {board && <small>{board}</small>}
                </span>
                {!(store.readOnly && isLoose(boardId)) && (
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
            ))}
            {all.length > 0 && !rows.length && <li className="dbs-none">沒有符合的資料庫</li>}
            {narrow && !all.length && <li className="dbs-none">沒有資料庫</li>}
          </ul>
        </div>
      )}
      {current ? (
        <AppCtx.Provider value={{ ...app, boardId: current.boardId }}>
          <DatabasePane
            key={current.db.id}
            db={current.db}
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
              {!store.readOnly && (
                <Tip label="新增資料庫">
                  <button className="btn primary icon-only" aria-label="新增資料庫" onClick={(e) => setKinds(e.currentTarget.getBoundingClientRect())}>
                    <Icon name="plus" />
                  </button>
                </Tip>
              )}
            </div>
          </div>
        )
      )}
      {kinds && (
        <Pop at={kinds} onClose={() => setKinds(null)}>
          <KindPick onPick={create} />
        </Pop>
      )}
      {menu && (
        <Pop at={menu.at} onClose={() => setMenu(null)}>
          {!store.readOnly && (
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
          {!store.readOnly && (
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

type Drag = { ids: string[]; x: number; y: number; drop: DbDrop | null };

/** 右邊：一個資料庫。選取和拖曳在這裡處理，和畫布上一樣 */
function DatabasePane({ db, naming, setNaming, onRemove }: { db: DatabaseItem; naming: boolean; setNaming(v: boolean): void; onRemove(): void }) {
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
      if (moved) setDrag({ ids, x: p.clientX, y: p.clientY, drop: dropFor(p) });
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", stop);
      cancel.current = null;
      setDrag(null);
    };
    const onUp = (p: PointerEvent) => {
      stop();
      if (!moved) {
        if (!extend) (click ?? (() => setSelection(new Set([id]))))();
        return;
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
      else if ((e.key === "Delete" || e.key === "Backspace") && !store.readOnly) removeRows(picked);
      else if (mod && e.key === "Enter" && picked.length === 1) app.setOpenCard(cardIdOf(picked[0]));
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
