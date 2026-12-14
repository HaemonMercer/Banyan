// 白板上的資料庫（spec「資料庫（看板與表格）」，設計圖 35–36b）：名稱、檢視分頁、條件標籤，下面是看板或表格。
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as D from "../../store/dbActions";
import { isLoose } from "../../store/doc";
import { arrange, calc, CALC_NAMES, calcsOf, dayOf, filterActive, groupProp, homeOf, monthTitle, NONE, readOnlyProp, rowsOf, valueOf, visibleProps, type Lane } from "../../store/database";
import type { Calc, CalcKind, Card, CardItem, DatabaseItem, DbView, PropDef, Rect } from "../../store/model";
import { computedCards, effType, isComputed } from "../../store/compute";
import { describeCalc } from "./linked";
import { useApp, useSnapshot } from "../app-state";
import { Icon } from "../Icon";
import { Tip } from "../Menu";
import { useHost } from "./host";
import { currentView, pickView, setFolded, useLocal } from "./local";
import { CardMenu, DbMenu, KindRows, TabMenu, VIEW_ICONS, FilterMenu, filterText, orderedProps, SortMenu, sortText } from "./menus";
import { move, Pop, Row, Sep, useReorder, type At } from "./Pop";
import { AddProp, ColorGrid, confirmRemoveOption, LineInput, PropMenu, Tag, TYPE_ICONS, ValueEditor, ValueView, type Dir } from "./props";
import { ChartView } from "./ChartView";
import { AddButton, MoreRows, own, PAGE, rowClass, type BodyProps, type Edit } from "./shared";
import { CalendarView, GalleryView, ListView, TimelineView } from "./views";

const NAME_W = 240;
const COL_W = 140;
const MIN_COL = 70;

export function DatabaseView({ item: db, lod, editing, onEdit }: { item: DatabaseItem; lod: boolean; editing: boolean; onEdit(v: boolean): void }) {
  const app = useApp();
  const { store, boardId } = app;
  const snap = useSnapshot(store);
  const host = useHost();
  const local = useLocal(db.id);
  const view = currentView(db.id, db.views);
  const [query, setQuery] = useState<string | null>(null);
  const [pop, setPop] = useState<{ at: At; right?: boolean; body: (done: () => void) => ReactNode; kind: string } | null>(null);
  const [edit, setEditRaw] = useState<Edit | null>(null);
  const [frozen, setFrozen] = useState<Record<string, string[]> | null>(null);
  const [more, setMore] = useState<Record<string, number>>({});
  const [renaming, setRenaming] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const home = homeOf(boardId, db);
  const items = snap.items[home.boardId];
  const scope = host.scope;
  const rows = useMemo(() => {
    const all = rowsOf(items ?? {}, home.dbId);
    return scope ? all.filter((r) => scope(snap.cards[r.cardId])) : all;
  }, [items, home.dbId, scope, snap.cards]);
  // 彙總、公式算好的卡片（spec「彙總屬性」「公式屬性」）
  const cards = useMemo(() => computedCards(snap, home), [snap, home.boardId, home.dbId]); // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = useMemo(() => arrange(db, view, rows, cards, query ?? ""), [db, view, rows, cards, query]);
  // 計算不受搜尋影響
  const all = useMemo(() => (query ? arrange(db, view, rows, cards) : fresh), [fresh, query, db, view, rows, cards]);

  // 改完值之後先留在原地，點別的地方才換位置（spec「檢視、篩選、排序、搜尋」）
  const lanes = useMemo(() => {
    if (!frozen) return fresh;
    const byId = new Map(rows.map((r) => [r.id, r]));
    const kept = new Set(Object.values(frozen).flat());
    const keys = new Set(fresh.map((l) => l.key));
    const out = fresh.map((l) => ({
      ...l,
      rows: [...(frozen[l.key] ?? []).flatMap((id) => byId.get(id) ?? []), ...l.rows.filter((r) => !kept.has(r.id))],
    }));
    // 整段都被改走了：那一段也先留著
    const g = groupProp(db, view);
    for (const key of Object.keys(frozen))
      if (!keys.has(key) && frozen[key].length)
        out.unshift({ key, label: key === NONE ? `沒有${g?.name ?? ""}` : (g?.options.find((o) => o.id === key)?.name ?? ""), option: g?.options.find((o) => o.id === key), rows: frozen[key].flatMap((id) => byId.get(id) ?? []) });
    return out;
  }, [fresh, frozen, rows, db, view]);
  const frozenAt = useRef(0);
  const freeze = () => {
    frozenAt.current = performance.now();
    if (!frozen) setFrozen(Object.fromEntries(fresh.map((l) => [l.key, l.rows.map((r) => r.id)])));
  };
  const setEdit = (e: Edit | null) => {
    if (e && store.readOnly) return;
    if (e) freeze();
    setEditRaw(e);
  };
  useEffect(() => {
    if (!frozen || edit) return;
    // 剛改完值的那一下不算
    const thaw = (e: Event) => performance.now() - frozenAt.current > 150 && !(e.target as Element | null)?.closest?.(".db-pop") && setFrozen(null);
    window.addEventListener("click", thaw);
    return () => window.removeEventListener("click", thaw);
  }, [frozen, edit]);
  // 換檢視：搜尋清掉
  useEffect(() => {
    setQuery(null);
    setFrozen(null);
    setEditRaw(null);
  }, [view.id, view.kind]);
  // 換分組、排序、篩選：馬上照新的排
  const arranged = JSON.stringify([view.group, view.sorts, view.filters]);
  useEffect(() => setFrozen(null), [arranged]);

  // 有連線接著的卡片，回報它在哪裡
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const base = el.getBoundingClientRect();
    const z = base.width / (el.offsetWidth || 1) || 1;
    const out: Record<string, Rect> = {};
    if (host.ends.size)
      el.querySelectorAll<HTMLElement>("[data-item]").forEach((r) => {
        const id = r.dataset.item!;
        if (!host.ends.has(id)) return;
        const b = r.getBoundingClientRect();
        out[id] = { x: Math.round((b.left - base.left) / z), y: Math.round((b.top - base.top) / z), w: Math.round(b.width / z), h: Math.round(b.height / z) };
      });
    host.report(db.id, out);
  });

  const closed = useRef({ kind: "", at: 0 });
  const open = (kind: string, at: Element | { x: number; y: number }, body: (done: () => void) => ReactNode, right?: boolean) => {
    if (store.readOnly) return;
    // 開著的時候再按一次同一個按鈕：按下時已經關了，不要又打開
    if (at instanceof Element && closed.current.kind === kind && performance.now() - closed.current.at < 300) return;
    setPop({ kind, at: at instanceof Element ? at.getBoundingClientRect() : at, body, right });
  };
  const close = () => {
    closed.current = { kind: pop?.kind ?? "", at: performance.now() };
    setPop(null);
  };
  const ctx = { boardId, db, view, onDone: close };
  const update = (patch: Partial<Omit<DbView, "id" | "order">>) => D.updateView(store, boardId, db.id, view.id, patch);
  const name = db.title || "未命名資料庫";
  const g = groupProp(db, view);
  const chart = view.kind === "chart";

  const tabs = useReorder("view", (from, to) => D.moveView(store, boardId, db.id, from, to));

  if (db.lost)
    return (
      <div ref={root} className="db db-lost" data-view={view.id}>
        <div className="db-head">
          <span className="db-title">{name}</span>
          <span className="grow" />
          <button className="icon-btn db-more" aria-label="資料庫選項" {...own} onClick={(e) => open("db", e.currentTarget, (done) => <DbMenu {...ctx} onDone={done} />, true)}>
            <Icon name="more" size={16} />
          </button>
        </div>
        {pop && (
          <Pop at={pop.at} alignRight onClose={close}>
            <DbMenu {...ctx} />
          </Pop>
        )}
      </div>
    );

  if (lod)
    return (
      <div ref={root} className="db lod" data-db={db.id} data-view={view.id} data-kind={view.kind} data-sorted="1">
        <div className="db-lod-title">{name}</div>
        {view.kind === "chart" ? (
          <ChartView db={db} view={view} cards={fresh.flatMap((l) => l.rows).map((x) => cards[x.cardId])} />
        ) : view.kind !== "board" ? (
          <div className="db-lod-count">{fresh.reduce((n, l) => n + l.rows.length, 0)} 張卡片{view.kind === "calendar" && `・${monthTitle(local.at?.[view.id] ?? dayOf(Date.now()))}`}</div>
        ) : (
          <div className="db-lod-lanes">
            {fresh.map((l) => (
              <div key={l.key} data-lane={l.key} className={`c-${l.option?.color ?? "gray"}${host.drop?.dbId === db.id && host.drop.lane === l.key ? " drop" : ""}`}>
                <b>{l.label}</b>
                {l.rows.length}
              </div>
            ))}
          </div>
        )}
      </div>
    );

  /** 在這一段新增卡片，直接打名字 */
  const add = (lane: Lane, day?: string) => {
    if (store.readOnly) return;
    if (host.addRow) return host.addRow();
    store.undo.stopCapturing();
    const last = lane.rows[lane.rows.length - 1];
    const r = D.addCardInDb(store, boardId, { dbId: db.id, viewId: view.id, lane: lane.key, day, after: last?.cardId });
    setMore((m) => ({ ...m, [lane.key]: (m[lane.key] ?? PAGE[view.kind]) + 1 }));
    if (r.hidden) app.toast("1 張被篩選隱藏", { label: "清除篩選", run: () => update({ filters: [] }) });
    else if (!query) setEdit({ item: r.id, col: "name" });
    host.select([]);
  };

  const cardMenu = (e: React.MouseEvent, row: CardItem) => {
    if ((e.target as HTMLElement).tagName === "INPUT") return e.stopPropagation();
    e.preventDefault();
    e.stopPropagation();
    const ids = host.selection.has(row.id) ? [...host.selection] : [row.id];
    host.select(ids);
    const picked = lanes.flatMap((l) => l.rows).filter((r) => ids.includes(r.id));
    open("card", { x: e.clientX, y: e.clientY }, (done) => <CardMenu {...ctx} onDone={done} rows={picked} />);
  };

  const commitName = (row: CardItem, text: string | null) => text !== null && D.renameCard(store, row.cardId, text);

  const body = { db, view, lanes, all, cards, edit, setEdit, freeze, open, add, cardMenu, commitName, more, setMore, update, boardId, group: g };

  return (
    <div
      ref={root}
      className={`db db-${view.kind}`}
      data-db={db.id}
      data-view={view.id}
      data-kind={view.kind}
      data-sorted={view.sorts.length ? "1" : undefined}
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).tagName === "INPUT") return e.stopPropagation();
        if (host.selection.size > 1 && host.selection.has(db.id)) return; // 選了好幾個物件：用畫布的選單
        e.preventDefault();
        e.stopPropagation();
        host.select([db.id]);
        open("db", { x: e.clientX, y: e.clientY }, (done) => <DbMenu {...ctx} onDone={done} />);
      }}
    >
      <div className="db-head">
        {host.title !== undefined ? (
          <span className="db-title">{host.title}</span>
        ) : editing ? (
          <LineInput
            className="db-title-input"
            value={db.title}
            placeholder="未命名資料庫"
            onDone={(v) => {
              if (v !== null && v.trim() !== db.title) D.renameDatabase(store, boardId, db.id, v.trim());
              onEdit(false);
            }}
          />
        ) : (
          <span
            className={`db-title${db.title ? "" : " empty"}`}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (!store.readOnly) onEdit(true);
            }}
          >
            {name}
          </span>
        )}
        {host.tag && !editing && <span className="db-head-tag">{host.tag}</span>}
        {host.page && !isLoose(boardId) && !editing && (
          <Tip label="在白板上打開">
            <button className="db-mini" aria-label="在白板上打開" {...own} onClick={() => app.openDatabase({ boardId, dbId: db.id })}>
              <Icon name="jump" size={16} />
            </button>
          </Tip>
        )}
        {db.source && !editing && (
          <button className="db-mini" aria-label="跳到來源" {...own} onClick={() => app.openBoard(home.boardId, { focusItem: home.dbId })}>
            <Icon name="jump" size={16} />
          </button>
        )}
        <span className="grow" />
        <button className="icon-btn db-more" aria-label="資料庫選項" {...own} onClick={(e) => open("db", e.currentTarget, (done) => <DbMenu {...ctx} onDone={done} />, true)}>
          <Icon name="more" size={16} />
        </button>
      </div>

      <div className="db-tabs">
        {db.views.map((v, i) => {
          const on = v.id === view.id;
          const menu = (at: Element | { x: number; y: number }) =>
            open(`tab${v.id}`, at, (done) => (
              <TabMenu
                kind={v.kind}
                last={db.views.length === 1}
                onRename={() => (done(), setRenaming(v.id))}
                onKind={(k) => (done(), k !== v.kind && D.setViewKind(store, boardId, db.id, v.id, k))}
                onCopy={() => (done(), pickView(db.id, D.duplicateView(store, boardId, db.id, v.id)))}
                onRemove={() => (done(), D.removeView(store, boardId, db.id, v.id))}
              />
            ));
          if (renaming === v.id)
            return (
              <LineInput
                key={v.id}
                className="db-tab-input"
                value={v.name}
                onDone={(t) => {
                  if (t?.trim() && t.trim() !== v.name) D.updateView(store, boardId, db.id, v.id, { name: t.trim() });
                  setRenaming(null);
                }}
              />
            );
          return (
            <button
              key={v.id}
              className={`db-tab${on ? " on" : ""}`}
              {...own}
              {...tabs(i)}
              onClick={(e) => (on ? menu(e.currentTarget) : pickView(db.id, v.id))}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                menu({ x: e.clientX, y: e.clientY });
              }}
            >
              <Icon name={VIEW_ICONS[v.kind]} size={16} />
              <span>{v.name}</span>
            </button>
          );
        })}
        <Tip label="新增檢視">
          <button
            className="icon-btn"
            aria-label="新增檢視"
            {...own}
            onClick={(e) =>
              open("addView", e.currentTarget, (done) => <KindRows onPick={(k) => (done(), pickView(db.id, D.addView(store, boardId, db.id, k)))} />)
            }
          >
            <Icon name="plus" size={16} />
          </button>
        </Tip>
        <span className="grow" />
        {query !== null && !chart && (
          <span className="db-search" {...own}>
            <input
              autoFocus
              value={query}
              placeholder="搜尋"
              onChange={(e) => setQuery(e.target.value)}
              onBlur={() => !query && setQuery(null)}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                e.stopPropagation();
                setQuery(null);
              }}
            />
          </span>
        )}
        <Tip label="篩選">
          <button
            className={`icon-btn${view.filters.some(filterActive) ? " on" : ""}`}
            aria-label="篩選"
            {...own}
            onClick={(e) => open("filter", e.currentTarget, () => null, true)}
          >
            <Icon name="filter" size={16} />
          </button>
        </Tip>
        {!chart && (
          <>
        <Tip label="排序">
          <button className={`icon-btn${view.sorts.length ? " on" : ""}`} aria-label="排序" {...own} onClick={(e) => open("sort", e.currentTarget, () => null, true)}>
            <Icon name="sort" size={16} />
          </button>
        </Tip>
        <Tip label="搜尋">
          <button className={`icon-btn${query ? " on" : ""}`} aria-label="搜尋" {...own} onClick={() => setQuery(query === null ? "" : null)}>
            <Icon name="search" size={16} />
          </button>
        </Tip>
          </>
        )}
        {host.tools}
      </div>

      {(view.filters.length > 0 || (view.sorts.length > 0 && !chart)) && (
        <div className="db-conds">
          {view.filters.map((f) => (
            <Cond key={f.id} icon="filter" text={filterText(db, f, cards)} active={filterActive(f)} onOpen={(el) => open("filter", el, () => null)} onRemove={() => update({ filters: view.filters.filter((x) => x.id !== f.id) })} />
          ))}
          {(chart ? [] : view.sorts).map((s) => (
            <Cond key={s.prop} icon="sort" text={sortText(db, s)} active onOpen={(el) => open("sort", el, () => null)} onRemove={() => update({ sorts: view.sorts.filter((x) => x.prop !== s.prop) })} />
          ))}
        </div>
      )}

      {view.kind === "board" ? (
        <Board {...body} />
      ) : view.kind === "table" ? (
        <Table {...body} folded={local.folded?.[view.id] ?? []} />
      ) : view.kind === "list" ? (
        <ListView p={body} />
      ) : view.kind === "gallery" ? (
        <GalleryView p={body} />
      ) : view.kind === "calendar" ? (
        <CalendarView p={body} />
      ) : view.kind === "timeline" ? (
        <TimelineView p={body} />
      ) : (
        <ChartView
          db={db}
          view={view}
          cards={all.flatMap((l) => l.rows).map((x) => cards[x.cardId])}
          onPick={(at, seg) =>
            open(`seg${seg.key}`, at, (done) => (
              <div className="db-pick-list">
                {seg.cards.map((c) => (
                  <Row key={c.id} icon="card" label={c.name || "未命名卡片"} onClick={() => (done(), app.setOpenCard(c.id))} />
                ))}
              </div>
            ))
          }
        />
      )}

      {pop && (
        <Pop at={pop.at} alignRight={pop.right} onClose={close}>
          {pop.kind === "filter" ? <FilterMenu {...ctx} /> : pop.kind === "sort" ? <SortMenu {...ctx} /> : pop.kind === "db" ? <DbMenu {...ctx} /> : pop.body(close)}
        </Pop>
      )}
    </div>
  );
}

function Cond(p: { icon: "filter" | "sort"; text: string; active: boolean; onOpen(el: Element): void; onRemove(): void }) {
  return (
    <span className={`db-cond${p.active ? " on" : ""}`} {...own}>
      <button onClick={(e) => p.onOpen(e.currentTarget)}>
        <Icon name={p.icon} size={14} />
        {p.text}
      </button>
      <button aria-label="拿掉" onClick={p.onRemove}>
        <Icon name="x" size={14} />
      </button>
    </span>
  );
}

// ---------- 看板 ----------

function Board(p: BodyProps) {
  const { db, view, lanes, boardId, group } = p;
  const app = useApp();
  const { store } = app;
  const host = useHost();
  const [renaming, setRenaming] = useState<string | null>(null);
  const options = group?.options ?? [];
  const setOptions = (list: typeof options) => group && D.updateProp(store, boardId, db.id, group.id, { options: list });
  const drag = useReorder("lane", (from, to) => setOptions(move(options, from, to)));
  const props = visibleProps(db, view);
  const editable = group?.type === "select";

  return (
    <div className="db-lanes">
      {lanes.map((l) => {
        const o = l.option;
        const here = host.drop?.dbId === db.id && host.drop.lane === l.key;
        return (
          <div key={l.key} className={`db-lane${here ? " drop" : ""}`} data-lane={l.key}>
            <div className="db-lane-head" {...(o && renaming !== o.id ? { ...own, ...drag(options.indexOf(o)) } : {})}>
              {o && renaming === o.id ? (
                <LineInput
                  value={o.name}
                  onDone={(v) => {
                    if (v?.trim() && v.trim() !== o.name) setOptions(options.map((x) => (x.id === o.id ? { ...x, name: v.trim() } : x)));
                    setRenaming(null);
                  }}
                />
              ) : (
                <>
                  {o ? <Tag option={o} /> : <span className="db-lane-name">{l.label}</span>}
                  <span className="db-count">{l.rows.length}</span>
                  <span className="grow" />
                  {o && group && (
                    <button
                      className="icon-btn db-lane-more"
                      aria-label="欄的選項"
                      {...own}
                      onClick={(e) => p.open(`lane${o.id}`, e.currentTarget, (done) => <LaneMenu onRename={() => (done(), setRenaming(o.id))} color={o.color} onColor={(color) => (done(), setOptions(options.map((x) => (x.id === o.id ? { ...x, color } : x))))} onRemove={() => (done(), void confirmRemoveOption(app, boardId, db, group, o))} />, true)}
                    >
                      <Icon name="more" size={16} />
                    </button>
                  )}
                </>
              )}
            </div>
            <div className="db-cards" data-list="">
              {l.rows.slice(0, p.more[l.key] ?? PAGE.board).map((r) => (
                <BoardCard key={r.id} p={p} row={r} props={props} />
              ))}
            </div>
            <MoreRows p={p} lane={l} />
            <AddButton onClick={() => p.add(l)} />
          </div>
        );
      })}
      {editable && group && (
        <Tip label="新增一欄">
          <button className="icon-btn" aria-label="新增一欄" {...own} onClick={() => setRenaming(D.addOption(store, boardId, db.id, group.id, "新的一欄"))}>
            <Icon name="plus" size={16} />
          </button>
        </Tip>
      )}
    </div>
  );
}

function LaneMenu(p: { color: PropDef["options"][number]["color"]; onRename(): void; onColor(c: PropDef["options"][number]["color"]): void; onRemove(): void }) {
  const [colors, setColors] = useState(false);
  if (colors) return <ColorGrid value={p.color} onPick={p.onColor} />;
  return (
    <>
      <Row icon="pencil" label="改名" onClick={p.onRename} />
      <Row icon="single" label="顏色" onClick={() => setColors(true)} />
      <Sep />
      <Row icon="trash" label="刪除" danger onClick={p.onRemove} />
    </>
  );
}

function BoardCard({ p, row, props }: { p: BodyProps; row: CardItem; props: PropDef[] }) {
  const { setOpenCard } = useApp();
  const host = useHost();
  const card = p.cards[row.cardId];
  const editing = p.edit?.item === row.id;
  const shown = props.filter((x) => x.id !== p.group?.id && (x.type === "check" ? valueOf(card, x) : valueOf(card, x) !== undefined));
  return (
    <div
      className={rowClass("db-card", host, row.id)}
      data-item={row.id}
      data-card={row.cardId}
      onPointerDown={(e) => !editing && host.innerDown(e, p.db.id, row.id)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!editing) setOpenCard(row.cardId);
      }}
      onContextMenu={(e) => p.cardMenu(e, row)}
    >
      {editing ? (
        <LineInput
          value={card.name}
          placeholder="未命名卡片"
          onDone={(v) => {
            p.commitName(row, v);
            p.setEdit(null);
          }}
        />
      ) : (
        <div className={`db-card-name${card.name ? "" : " empty"}`}>{card.name || "未命名卡片"}</div>
      )}
      {shown.length > 0 && (
        <div className="db-card-props">
          {shown.map((x) => (
            <Tip key={x.id} label={x.name}>
              {x.type === "check" ? (
                <span className="db-card-check">
                  <ValueView p={x} card={card} />
                  {x.name}
                </span>
              ) : (
                <ValueView p={x} card={card} max={3} />
              )}
            </Tip>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- 表格 ----------

function Table(p: BodyProps & { folded: string[] }) {
  const { db, view, lanes, boardId, group } = p;
  const host = useHost();
  const { store } = useApp();
  const props = visibleProps(db, view);
  const [sizing, setSizing] = useState<{ col: string; w: number; start: number; base: number; z: number } | null>(null);
  const width = (id: string) => (sizing?.col === id ? sizing.w : (view.widths[id] ?? (id === "name" ? NAME_W : COL_W)));
  const cols = ["name", ...props.map((x) => x.id)];
  const template = `${cols.map((c) => `${width(c)}px`).join(" ")} 40px`;
  const full = orderedProps(db, view);
  const drag = useReorder("col", (from, to) => {
    const a = full.findIndex((x) => x.id === props[from].id);
    const b = full.findIndex((x) => x.id === props[to].id);
    p.update({ cols: move(full, a, b).map((x) => x.id) });
  });
  const isFolded = (l: Lane) => !!group && p.folded.includes(l.key);

  // Enter 往下、Tab 往右
  const go = (from: Edit, dir: Dir) => {
    const rows = lanes.filter((l) => !isFolded(l)).flatMap((l) => l.rows.slice(0, p.more[l.key] ?? PAGE.table));
    const i = rows.findIndex((r) => r.id === from.item);
    if (dir === "down") p.setEdit(rows[i + 1] ? { item: rows[i + 1].id, col: from.col } : null);
    else if (dir === "right") {
      const can = ["name", ...props.filter((x) => !readOnlyProp(x)).map((x) => x.id)];
      const next = can[can.indexOf(from.col) + 1];
      p.setEdit(next ? { item: from.item, col: next } : rows[i + 1] ? { item: rows[i + 1].id, col: "name" } : null);
    } else p.setEdit(null);
  };

  const resize = (id: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const head = e.currentTarget.parentElement!;
      setSizing({ col: id, w: width(id), start: e.clientX, base: width(id), z: head.getBoundingClientRect().width / head.offsetWidth || 1 });
    },
    onPointerMove: (e: React.PointerEvent) => sizing && (e.stopPropagation(), setSizing({ ...sizing, w: Math.max(MIN_COL, Math.round(sizing.base + (e.clientX - sizing.start) / sizing.z)) })),
    onPointerUp: () => {
      if (sizing && sizing.w !== sizing.base) p.update({ widths: { ...view.widths, [sizing.col]: sizing.w } });
      setSizing(null);
    },
    onPointerCancel: () => setSizing(null),
    onDragStart: (e: React.DragEvent) => (e.preventDefault(), e.stopPropagation()),
    draggable: false,
  });

  const sort = (prop: string) => (dir: "asc" | "desc") => p.update({ sorts: [{ prop, dir }] });

  return (
    <div className="db-table" style={{ "--cols": template } as React.CSSProperties}>
      <div className="db-tr db-thead">
        <div className="db-th">
          <button
            {...own}
            onClick={(e) =>
              p.open("colname", e.currentTarget, (done) => (
                <>
                  <Row icon="sort" label="由小到大" onClick={() => (sort("name")("asc"), done())} />
                  <Row icon="sort" label="由大到小" onClick={() => (sort("name")("desc"), done())} />
                </>
              ))
            }
          >
            <Icon name={TYPE_ICONS.name} size={14} />
            <span>{host.nameLabel ?? "名稱"}</span>
          </button>
          <i className="db-resize" {...resize("name")} />
        </div>
        {props.map((x, i) => (
          <div key={x.id} className="db-th" {...own} {...drag(i)} draggable={!sizing}>
            <button title={isComputed(x) ? describeCalc(db, x, store.getSnapshot()) : undefined} onClick={(e) => p.open(`col${x.id}`, e.currentTarget, (done) => <PropMenu boardId={boardId} db={db} prop={x} onSort={sort(x.id)} onDone={done} />)}>
              <Icon name={TYPE_ICONS[x.type]} size={14} />
              <span>{x.name}</span>
            </button>
            <i className="db-resize" {...resize(x.id)} />
          </div>
        ))}
        <div className="db-th">
          <Tip label="新增屬性">
            <button className="icon-btn" aria-label="新增屬性" {...own} onClick={(e) => p.open("addProp", e.currentTarget, (done) => <AddProp boardId={boardId} db={db} onDone={done} />, true)}>
              <Icon name="plus" size={16} />
            </button>
          </Tip>
        </div>
      </div>
      {lanes.map((l) => {
        const here = host.drop?.dbId === db.id && host.drop.lane === l.key && !host.drop.line;
        const full = p.all.find((x) => x.key === l.key) ?? l;
        const cards = full.rows.map((r) => p.cards[r.cardId]).filter(Boolean);
        return (
          <div key={l.key} className={`db-seg${here ? " drop" : ""}`} data-lane={l.key}>
            {group && (
              <div className="db-seg-head">
                <button className="db-mini" aria-label={isFolded(l) ? "展開" : "收合"} {...own} onClick={() => setFolded(db.id, view.id, l.key, !isFolded(l))}>
                  <Icon name={isFolded(l) ? "chevR" : "chevD"} size={16} />
                </button>
                {l.option ? <Tag option={l.option} /> : <span className="db-lane-name">{l.label}</span>}
                <span className="db-count">{l.rows.length}</span>
              </div>
            )}
            {!isFolded(l) && (
              <>
                <div data-list="">
                  {l.rows.slice(0, p.more[l.key] ?? PAGE.table).map((r) => (
                    <TableRow key={r.id} p={p} row={r} props={props} go={go} />
                  ))}
                </div>
                <MoreRows p={p} lane={l} />
                <div className="db-tr db-foot">
                  <div className="db-td">
                    <AddButton onClick={() => p.add(l)} />
                    <span className="grow" />
                    <Calc p={p} id="name" prop={undefined} cards={cards} />
                  </div>
                  {props.map((x) => (
                    <div key={x.id} className="db-td">
                      <Calc p={p} id={x.id} prop={x} cards={cards} />
                    </div>
                  ))}
                  <div className="db-td" />
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Calc({ p, id, prop, cards }: { p: BodyProps; id: string; prop: PropDef | undefined; cards: Card[] }) {
  const kinds = calcsOf(prop ? effType(prop) : "name");
  const on = p.view.calcs[id];
  const kind = on && kinds.includes(on) ? on : null;
  const set = (k: CalcKind | null) => {
    const { [id]: _, ...rest } = p.view.calcs;
    p.update({ calcs: k ? { ...rest, [id]: k } : rest });
  };
  return (
    <button
      className={`db-calc${kind ? "" : " none"}`}
      aria-label="計算"
      {...own}
      onClick={(e) =>
        p.open(`calc${id}`, e.currentTarget, (done) => (
          <>
            <Row label="不計算" on={!kind} onClick={() => (set(null), done())} />
            {kinds.map((k) => (
              <Row key={k} label={CALC_NAMES[k]} on={k === kind} onClick={() => (set(k), done())} />
            ))}
          </>
        ))
      }
    >
      {kind ? (
        <>
          {CALC_NAMES[kind]} <b>{calc(kind, prop, cards)}</b>
        </>
      ) : (
        <Icon name="chevD" size={14} />
      )}
    </button>
  );
}

/** 算出來的數字靠右（比例的進度條不算） */
const numCell = (c: Calc | undefined) => c?.t === "num" && !c.pct;

function TableRow({ p, row, props, go }: { p: BodyProps; row: CardItem; props: PropDef[]; go(from: Edit, dir: Dir): void }) {
  const { store, setOpenCard } = useApp();
  const host = useHost();
  const card = p.cards[row.cardId];
  const editing = p.edit?.item === row.id ? p.edit.col : null;
  const set = (x: PropDef) => (v: Parameters<typeof D.setValue>[3]) => D.setValue(store, [row.cardId], x.id, v);
  const down = (col: string, x?: PropDef) => (e: React.PointerEvent) => {
    if (editing === col) return e.stopPropagation();
    host.innerDown(e, p.db.id, row.id, () => {
      host.select([]);
      if (host.openRow && (!x || readOnlyProp(x))) return host.openRow(row.cardId);
      if (x && readOnlyProp(x)) return;
      if (x?.type !== "check") return p.setEdit({ item: row.id, col });
      p.freeze();
      set(x)(!valueOf(card, x));
    });
  };
  return (
    <div
      className={rowClass("db-tr db-row-item", host, row.id)}
      data-item={row.id}
      data-card={row.cardId}
      onContextMenu={(e) => p.cardMenu(e, row)}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <span className="db-handle" onPointerDown={(e) => host.innerDown(e, p.db.id, row.id)}>
        <Icon name="grip" size={14} />
      </span>
      <div className="db-td db-name" onPointerDown={down("name")}>
        {editing === "name" ? (
          <LineInput
            value={card.name}
            placeholder="未命名卡片"
            onDone={(v, dir) => {
              p.commitName(row, v);
              go({ item: row.id, col: "name" }, dir);
            }}
          />
        ) : (
          <>
            <span className={`db-text${card.name ? "" : " empty"}`}>{card.name || "未命名卡片"}</span>
            <Tip label="打開" shortcut="⌘↵">
              <button className="db-mini db-open" aria-label="打開" {...own} onClick={() => setOpenCard(row.cardId)}>
                <Icon name="expand" size={14} />
              </button>
            </Tip>
          </>
        )}
      </div>
      {props.map((x) => (
        <div key={x.id} className={`db-td${x.type === "rollup" ? " ro" : ""}${numCell(card.calc?.[x.id]) ? " num" : ""}`} title={x.type === "rollup" ? describeCalc(p.db, x, store.getSnapshot()) : undefined} onPointerDown={down(x.id, x)}>
          {editing === x.id ? (
            <ValueEditor boardId={p.boardId} db={p.db} prop={x} card={card} onSet={set(x)} onDone={(dir) => go({ item: row.id, col: x.id }, dir)} />
          ) : (
            <ValueView p={x} card={card} />
          )}
        </div>
      ))}
      <div className="db-td" onPointerDown={(e) => host.innerDown(e, p.db.id, row.id)} />
    </div>
  );
}
