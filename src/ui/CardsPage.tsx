// 卡片庫頁（設計圖 11、11b、11c、11d）與白板右欄的卡片庫（設計圖 27、27b）共用：Notion 式的檢視工具列、清單／圖示兩種檢視、篩選、排序、搜尋。
import { useMemo, useState, type DragEvent } from "react";
import { RichView } from "../editor/RichEditor";
import * as A from "../store/actions";
import type { Card, Color } from "../store/model";
import { formatTime, loadLocal, saveLocal, useApp, useSnapshot } from "./app-state";
import { CARD_DRAG } from "./Canvas";
import { confirmDeleteCard } from "./CardPanel";
import {
  applyCards,
  DATE_OPS,
  FIELD_NAMES,
  filterLabel,
  isActive,
  newFilter,
  SORT_NAMES,
  TEXT_OPS,
  type DateFilter,
  type DateOp,
  type Filter,
  type FilterField,
  type Sort,
  type TextOp,
} from "./cardFilter";
import { Icon } from "./Icon";
import { MoreMenu, Popover, Tip } from "./Menu";

/** 檢視、篩選、排序：卡片庫頁和白板右欄各自記住 */
const VIEW = "banyan.cardsView";
const COLUMN_VIEW = "banyan.libraryView";

interface ViewState {
  view: "list" | "grid";
  sort: Sort;
  filters: Filter[];
}

const DEFAULT_VIEW: ViewState = { view: "list", sort: { field: "updatedAt", dir: "desc" }, filters: [] };

export function CardsPage() {
  const [query, setQuery] = useState("");
  return <CardLibrary query={query} setQuery={setQuery} />;
}

interface LibraryProps {
  query: string;
  setQuery(q: string): void;
  /** 放在白板右欄：一欄寬，卡片可以拖進畫布 */
  column?: boolean;
}

export function CardLibrary({ query, setQuery, column }: LibraryProps) {
  const app = useApp();
  const { store, boardId, openCard, setOpenCard } = app;
  const snap = useSnapshot(store);
  const [vs, setVs] = useState<ViewState>(() => ({
    ...DEFAULT_VIEW,
    ...(column && { view: "grid" }),
    ...loadLocal<Partial<ViewState>>(column ? COLUMN_VIEW : VIEW, {}),
  }));
  const [searchOpen, setSearchOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const update = (patch: Partial<ViewState>) => {
    const next = { ...vs, ...patch };
    setVs(next);
    saveLocal(column ? COLUMN_VIEW : VIEW, next);
  };
  const setFilter = (f: Filter) => update({ filters: vs.filters.map((x) => (x.id === f.id ? f : x)) });
  const addFilter = (field: FilterField) => {
    const f = newFilter(field, crypto.randomUUID());
    update({ filters: [...vs.filters, f] });
    setEditing(f.id);
  };
  const removeFilter = (id: string) => update({ filters: vs.filters.filter((x) => x.id !== id) });

  /** 每張卡片在哪些白板、用的顏色（第一個白板上的顏色） */
  const usage = useMemo(() => {
    const m: Record<string, { boards: string[]; color: Color }> = {};
    for (const [bid, items] of Object.entries(snap.items)) {
      for (const it of Object.values(items)) {
        if (it.type !== "card") continue;
        const u = (m[it.cardId] ??= { boards: [], color: "default" });
        if (!u.boards.includes(bid)) u.boards.push(bid);
        if (u.color === "default") u.color = it.color;
      }
    }
    return m;
  }, [snap.items]);

  const boardsOf = (id: string) => usage[id]?.boards ?? [];
  const boardName = (id: string) => snap.boards[id]?.title || "未命名白板";
  const list = useMemo(
    () => applyCards(Object.values(snap.cards), (id) => usage[id]?.boards ?? [], { query, filters: vs.filters, sort: vs.sort }),
    [snap.cards, usage, query, vs.filters, vs.sort],
  );
  const filtering = vs.filters.some(isActive);
  const narrow = !!openCard && !column;
  const searching = searchOpen || !!query;
  const here = (id: string) =>
    column && boardsOf(id).includes(boardId) ? (
      <span className="here" title="在這個白板上" aria-label="在這個白板上">
        <Icon name="board" size={14} />
      </span>
    ) : null;
  const drag = column
    ? (id: string) => ({
        draggable: true,
        onDragStart: (e: DragEvent) => {
          e.dataTransfer.setData(CARD_DRAG, id);
          e.dataTransfer.effectAllowed = "copy";
        },
      })
    : () => ({});

  const newCard = () => {
    store.undo.stopCapturing();
    setOpenCard(A.createCard(store));
  };
  const menuFor = (c: Card) => (
    <MoreMenu
      className="row-more"
      title="卡片選項"
      items={[
        {
          label: "永久刪除卡片",
          danger: true,
          onSelect: async () => {
            if ((await confirmDeleteCard(app, c.id)) && openCard === c.id) setOpenCard(null);
          },
        },
      ]}
    />
  );
  const sortBy = (field: Sort["field"]) =>
    update({ sort: { field, dir: vs.sort.field === field && vs.sort.dir === "desc" ? "asc" : "desc" } });
  const arrow = (field: Sort["field"]) => (vs.sort.field === field ? (vs.sort.dir === "desc" ? " ↓" : " ↑") : "");

  const searchBox = (
    <label className="view-search">
      <Icon name="search" size={16} />
      <input
        autoFocus={searchOpen}
        placeholder="搜尋"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onBlur={() => !query && setSearchOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setQuery("");
            setSearchOpen(false);
          }
        }}
      />
      {column && query && (
        <button
          className="icon-btn"
          aria-label="清除搜尋"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            setQuery("");
            setSearchOpen(false);
          }}
        >
          <Icon name="x" size={14} />
        </button>
      )}
    </label>
  );

  const bar =
    column && searching ? (
        <div className="view-bar">{searchBox}</div>
    ) : (
        <div className="view-bar">
          {(["list", "grid"] as const).map((v) => (
            <Tip key={v} label={v === "list" ? "清單" : "方格"}>
              <button className={`view-tab icon-only${vs.view === v ? " on" : ""}`} onClick={() => update({ view: v })}>
                <Icon name={v} size={16} />
              </button>
            </Tip>
          ))}
          <span className="grow" />
          <Popover
            align="right"
            button={(_, toggle) => (
              <Tip label="篩選">
                <button className={`icon-btn${filtering ? " on" : ""}`} onClick={toggle}>
                  <Icon name="filter" size={16} />
                </button>
              </Tip>
            )}
          >
            {(close) => (
              <div className="menu-list">
                <div className="menu-label">篩選欄位</div>
                {(Object.keys(FIELD_NAMES) as FilterField[]).map((f) => (
                  <button
                    key={f}
                    onClick={() => {
                      close();
                      addFilter(f);
                    }}
                  >
                    {FIELD_NAMES[f]}
                  </button>
                ))}
              </div>
            )}
          </Popover>
          <Popover
            align="right"
            button={(_, toggle) => (
              <Tip label="排序">
                <button className="icon-btn" onClick={toggle}>
                  <Icon name="sort" size={16} />
                </button>
              </Tip>
            )}
          >
            {() => (
              <div className="menu-list">
                <div className="menu-label">排序依據</div>
                {(Object.keys(SORT_NAMES) as Sort["field"][]).map((f) => (
                  <button key={f} className={vs.sort.field === f ? "checked" : ""} onClick={() => update({ sort: { ...vs.sort, field: f } })}>
                    {SORT_NAMES[f]}
                    {vs.sort.field === f && <Icon name="check" size={16} />}
                  </button>
                ))}
                <div className="menu-sep" />
                {(["desc", "asc"] as const).map((d) => (
                  <button key={d} className={vs.sort.dir === d ? "checked" : ""} onClick={() => update({ sort: { ...vs.sort, dir: d } })}>
                    {d === "desc" ? "新到舊／Z→A" : "舊到新／A→Z"}
                    {vs.sort.dir === d && <Icon name="check" size={16} />}
                  </button>
                ))}
              </div>
            )}
          </Popover>
          {searching ? (
            searchBox
          ) : (
            <Tip label="搜尋">
              <button className="icon-btn" onClick={() => setSearchOpen(true)}>
                <Icon name="search" />
              </button>
            </Tip>
          )}
          <Tip label="新卡片">
            <button className="btn primary small icon-only" onClick={newCard}>
              <Icon name="plus" />
            </button>
          </Tip>
        </div>
    );

  const pills = vs.filters.length > 0 && (
          <div className="pills">
            {vs.filters.map((f) => (
              <Popover
                key={f.id}
                open={editing === f.id}
                onOpenChange={(v) => setEditing(v ? f.id : null)}
                button={(_, toggle) => (
                  <button className={`pill${isActive(f) ? " active" : ""}`} onClick={toggle}>
                    {f.field === "board" && <Icon name="board" size={15} />}
                    <span>{filterLabel(f, boardName)}</span>
                    <Icon name="chevD" size={14} />
                  </button>
                )}
              >
                {(close) => (
                  <FilterEditor
                    filter={f}
                    onChange={setFilter}
                    onRemove={() => {
                      close();
                      removeFilter(f.id);
                    }}
                  />
                )}
              </Popover>
            ))}
            <Popover
              button={(_, toggle) => (
                <Tip label="新增篩選">
                  <button className="pill-add icon-only" onClick={toggle}>
                    <Icon name="plus" size={14} />
                  </button>
                </Tip>
              )}
            >
              {(close) => (
                <div className="menu-list">
                  {(Object.keys(FIELD_NAMES) as FilterField[]).map((fl) => (
                    <button
                      key={fl}
                      onClick={() => {
                        close();
                        addFilter(fl);
                      }}
                    >
                      {FIELD_NAMES[fl]}
                    </button>
                  ))}
                </div>
              )}
            </Popover>
          </div>
  );

  const content =
        Object.keys(snap.cards).length === 0 ? (
          <div className="page-empty">
            <div>還沒有卡片</div>
            <Tip label="新卡片">
              <button className="btn primary icon-only" onClick={newCard}>
                <Icon name="plus" />
              </button>
            </Tip>
          </div>
        ) : list.length === 0 ? (
          <div className="page-empty">
            <div>{filtering ? "沒有符合篩選條件的卡片" : "沒有符合的卡片"}</div>
            {filtering && (
              <button className="btn" onClick={() => update({ filters: [] })}>
                清除篩選
              </button>
            )}
          </div>
        ) : vs.view === "list" ? (
          <div className="ctable">
            <div className="ctable-head">
              <button className="col-title" onClick={() => sortBy("title")}>
                名字{arrow("title")}
              </button>
              {!narrow && !column && <span className="col-body">內容</span>}
              {column ? <span /> : <span className="col-boards">所在白板</span>}
              <button className="col-time" onClick={() => sortBy("updatedAt")}>
                最後修改{arrow("updatedAt")}
              </button>
            </div>
            {list.map((c) => {
              const u = usage[c.id];
              return (
                <div key={c.id} className={`ctable-row${openCard === c.id ? " on" : ""}`} {...drag(c.id)} onClick={() => setOpenCard(c.id)}>
                  <span className="col-title">
                    {u && u.color !== "default" && <span className={`bar c-${u.color}`} />}
                    <span className={c.name ? "" : "empty"}>{c.name || "未命名卡片"}</span>
                  </span>
                  {!narrow && !column && <span className="col-body">{c.rest.split("\n")[0]}</span>}
                  {column ? (
                    <span>{here(c.id)}</span>
                  ) : (
                    <span className="col-boards">
                      <BoardChips ids={boardsOf(c.id)} max={narrow ? 1 : 2} cardId={c.id} />
                    </span>
                  )}
                  <span className="col-time">{formatTime(c.updatedAt)}</span>
                  {menuFor(c)}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="cgrid">
            {list.map((c) => {
              const u = usage[c.id];
              const bs = boardsOf(c.id);
              const body = A.cardBody(store, c.id);
              return (
                <div
                  key={c.id}
                  className={`cgrid-card c-${u?.color ?? "default"}${openCard === c.id ? " on" : ""}`}
                  {...drag(c.id)}
                  onClick={() => setOpenCard(c.id)}
                >
                  {/* 和白板卡片一樣顯示整份內容，標題照級別放大 */}
                  {c.name && body ? (
                    <div className="cgrid-body">
                      <RichView fragment={body} className="card-body" />
                    </div>
                  ) : (
                    <div className="cgrid-title empty">未命名卡片</div>
                  )}
                  <div className="cgrid-meta">
                    {here(c.id)}
                    {bs.length ? `${boardName(bs[0])}${bs.length > 1 ? ` +${bs.length - 1}` : ""}` : "不在白板上"}・{formatTime(c.updatedAt)}
                  </div>
                  {menuFor(c)}
                </div>
              );
            })}
          </div>
        );

  if (column)
    return (
      <div className="lib-view">
        {bar}
        {pills}
        <div className="lib-scroll">{content}</div>
      </div>
    );
  return (
    <div className={`page${narrow ? " narrow" : ""}`}>
      <div className="page-inner">
        <div className="page-head">
          <h1 className="page-title">卡片庫</h1>
        </div>
        {bar}
        {pills}
        {content}
      </div>
    </div>
  );
}

function BoardChips({ ids, max, cardId }: { ids: string[]; max: number; cardId: string }) {
  const { store, openBoard } = useApp();
  const snap = useSnapshot(store);
  if (!ids.length) return <span className="muted">不在白板上</span>;
  return (
    <>
      {ids.slice(0, max).map((id) => (
        <button
          key={id}
          className="chip"
          title="打開白板並移到這張卡片"
          onClick={(e) => {
            e.stopPropagation();
            openBoard(id, { focusCard: cardId });
          }}
        >
          <Icon name="board" size={15} />
          {snap.boards[id]?.title || "未命名白板"}
        </button>
      ))}
      {ids.length > max && <span className="chip-more">+{ids.length - max}</span>}
    </>
  );
}

/** 膠囊打開的選單：依欄位修改條件，最下面是「刪除篩選」 */
function FilterEditor({ filter: f, onChange, onRemove }: { filter: Filter; onChange(f: Filter): void; onRemove(): void }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const [q, setQ] = useState("");

  let body: React.ReactNode = null;
  let op: React.ReactNode = null;
  if (f.field === "board") {
    const boards = Object.values(snap.boards)
      .filter((b) => (b.title || "未命名白板").toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const toggle = (id: string) =>
      onChange({ ...f, mode: "any", boards: f.boards.includes(id) ? f.boards.filter((x) => x !== id) : [...f.boards, id] });
    op = <span className="fe-op">包含任一</span>;
    body = (
      <>
        <label className="fe-search">
          <Icon name="search" size={16} />
          <input autoFocus placeholder="搜尋" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="fe-list">
          {boards.map((b) => (
            <label key={b.id} className="fe-check">
              <input type="checkbox" checked={f.mode === "any" && f.boards.includes(b.id)} onChange={() => toggle(b.id)} />
              <Icon name="board" size={16} />
              <span>{b.title || "未命名白板"}</span>
            </label>
          ))}
        </div>
        <div className="menu-sep" />
        <label className="fe-check">
          <input
            type="checkbox"
            checked={f.mode === "none"}
            onChange={() => onChange({ ...f, mode: f.mode === "none" ? "any" : "none", boards: [] })}
          />
          <span>不在任何白板上</span>
        </label>
      </>
    );
  } else if (f.field === "title" || f.field === "body") {
    op = (
      <select className="fe-select" value={f.op} onChange={(e) => onChange({ ...f, op: e.target.value as TextOp })}>
        {(Object.keys(TEXT_OPS) as TextOp[]).map((o) => (
          <option key={o} value={o}>
            {TEXT_OPS[o]}
          </option>
        ))}
      </select>
    );
    body = (
      <label className="fe-search">
        <input autoFocus placeholder="輸入文字" value={f.text} onChange={(e) => onChange({ ...f, text: e.target.value })} />
      </label>
    );
  } else {
    const df = f as DateFilter;
    body = (
      <div className="fe-list">
        {(Object.keys(DATE_OPS) as DateOp[]).map((o) => (
          <label key={o} className="fe-check">
            <input type="radio" name={`d-${df.id}`} checked={df.op === o} onChange={() => onChange({ ...df, op: o })} />
            <span>{DATE_OPS[o]}</span>
          </label>
        ))}
        {(df.op === "after" || df.op === "before") && (
          <input className="fe-date" type="date" value={df.date} onChange={(e) => onChange({ ...df, date: e.target.value })} />
        )}
      </div>
    );
  }

  return (
    <div className="filter-editor">
      <div className="fe-head">
        <span className="fe-field">{FIELD_NAMES[f.field]}</span>
        {op}
      </div>
      {body}
      <div className="menu-sep" />
      <button className="fe-remove" onClick={onRemove}>
        <Icon name="trash" size={16} />
        刪除篩選
      </button>
    </div>
  );
}
