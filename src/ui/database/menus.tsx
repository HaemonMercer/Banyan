// 資料庫的選單：⋯、檢視分頁、篩選、排序、裡面的卡片。
import { Fragment, useEffect, useState } from "react";
import * as A from "../../store/actions";
import * as D from "../../store/dbActions";
import { canChart, canGroup, chartBy, chartMeasure, dateProp, endProp, SAME_END, sameEnd, filterActive, groupProp, isDate, formatDay, nameHas, OP_NAMES, opsOf, propOf, readOnlyProp, rowsOf, valueOf, visibleProps } from "../../store/database";
import type { CardItem, DatabaseItem, DbFilter, DbRef, DbSort, DbView, FilterOp, PropDef, PropValue, ViewKind } from "../../store/model";
import { isLoose } from "../../store/doc";
import { groupByProject, projectList, projectOf, setDbProject } from "../../store/projects";
import { effType } from "../../store/compute";
import { uid } from "../../store/actions";
import { useApp, useSnapshot } from "../app-state";
import { Icon, type IconName } from "../Icon";
import { useHost } from "./host";
import { move, Row, Sep, useReorder } from "./Pop";
import { Tag, TYPE_ICONS, ValueEditor } from "./props";
import { DateField } from "./DatePicker";

interface Ctx {
  boardId: string;
  db: DatabaseItem;
  view: DbView;
  onDone(): void;
}

const useView = ({ boardId, db, view }: Pick<Ctx, "boardId" | "db" | "view">) => {
  const { store } = useApp();
  return (patch: Partial<Omit<DbView, "id" | "order">>) => D.updateView(store, boardId, db.id, view.id, patch);
};

export const VIEW_ICONS: Record<ViewKind, IconName> = { board: "kanban", table: "table", list: "list", gallery: "grid", calendar: "calendar", timeline: "timeline", chart: "chart" };
const CHART_NAMES = { bar: "長條", donut: "圓環", line: "折線" };
const AGG_NAMES = { sum: "加總", avg: "平均" };

/** 選檢視的類型 */
export const KindRows = ({ on, onPick }: { on?: ViewKind; onPick(k: ViewKind): void }) => (
  <>
    {(Object.keys(VIEW_ICONS) as ViewKind[]).map((k) => (
      <Row key={k} icon={VIEW_ICONS[k]} label={D.VIEW_NAMES[k]} on={on === k} onClick={() => onPick(k)} />
    ))}
  </>
);

/** 檢視分頁的選單 */
export function TabMenu(p: { kind: ViewKind; last: boolean; onRename(): void; onKind(k: ViewKind): void; onCopy(): void; onRemove(): void }) {
  const [kinds, setKinds] = useState(false);
  if (kinds) return <KindRows on={p.kind} onPick={p.onKind} />;
  return (
    <>
      <Row icon="pencil" label="改名" onClick={p.onRename} />
      <Row icon={VIEW_ICONS[p.kind]} label="換類型" note={D.VIEW_NAMES[p.kind]} onClick={() => setKinds(true)} />
      <Row icon="copy" label="再製" onClick={p.onCopy} />
      {!p.last && (
        <>
          <Sep />
          <Row icon="trash" label="刪除" danger onClick={p.onRemove} />
        </>
      )}
    </>
  );
}

export function DbMenu(p: Ctx) {
  const { db, view } = p;
  const host = useHost();
  const update = useView(p);
  const app = useApp();
  const [page, setPage] = useState<"main" | "group" | "shown" | "links" | "date" | "end" | "color" | "chart" | "by" | "measure" | "project">("main");
  const snap = useSnapshot(app.store);
  const g = groupProp(db, view);
  if (db.lost) return <Row icon="out" label="移除連結" onClick={() => (p.onDone(), host.removeDb(db.id, false))} />;
  const links = db.source ? [] : D.linksTo(app.store, db.id);
  if (page === "links")
    return (
      <>
        {links.map((l) => (
          <Row key={l.dbId} icon="board" label={app.store.getSnapshot().boards[l.boardId]?.title || "未命名白板"} onClick={() => (p.onDone(), app.openBoard(l.boardId, { focusItem: l.dbId }))} />
        ))}
      </>
    );
  if (page === "group")
    return (
      <>
        {view.kind !== "board" && <Row label="不分組" on={!g} onClick={() => (update({ group: null }), p.onDone())} />}
        {db.props.filter(canGroup).map((x) => (
          <Row key={x.id} icon={TYPE_ICONS[x.type]} label={x.name} on={g?.id === x.id} onClick={() => (update({ group: x.id }), p.onDone())} />
        ))}
      </>
    );
  if (page === "shown") return <ShownProps {...p} />;
  const cur = projectOf(snap, db)?.id ?? null;
  if (page === "project") {
    const ref = { boardId: p.boardId, dbId: db.id };
    const set = (id: string | null) => (setDbProject(app.store, ref, id), p.onDone());
    const list = projectList(snap);
    return (
      <>
        {list.filter((x) => !x.archived).map((x) => (
          <Row key={x.id} icon="folder" label={x.name || "未命名專案"} on={cur === x.id} onClick={() => set(x.id)} />
        ))}
        <Row label="沒有專案" on={cur === null} onClick={() => set(null)} />
        {list.some((x) => x.archived) && <Sep />}
        {list.filter((x) => x.archived).map((x) => (
          <Row key={x.id} icon="archive" label={<span className="muted">{x.name || "未命名專案"}</span>} on={cur === x.id} onClick={() => set(x.id)} />
        ))}
      </>
    );
  }
  const pick = (patch: Parameters<typeof update>[0]) => (update(patch), p.onDone());
  const choose = (list: PropDef[], on: string | undefined, key: "date" | "end" | "colorBy" | "by", none?: string) => (
    <>
      {none && <Row label={none} on={!on} onClick={() => pick({ [key]: null })} />}
      {list.map((x) => (
        <Row key={x.id} icon={TYPE_ICONS[x.type]} label={x.name} on={on === x.id} onClick={() => pick({ [key]: x.id })} />
      ))}
    </>
  );
  const { kind } = view;
  const date = dateProp(db, view);
  const end = endProp(db, view);
  const same = sameEnd(db, view);
  const color = db.props.find((x) => x.id === view.colorBy && x.type === "select");
  const by = chartBy(db, view);
  const measure = chartMeasure(db, view);
  const style = view.chart ?? "bar";
  if (page === "date") return choose(db.props.filter((x) => (kind === "calendar" ? isDate(x) : x.type === "date")), date?.id, "date");
  if (page === "end")
    return (
      <>
        <Row label="沒有" on={!end && !same} onClick={() => pick({ end: null })} />
        {date?.type === "date" && <Row label="同一個屬性的結束" on={same} onClick={() => pick({ end: SAME_END })} />}
        {db.props
          .filter((x) => x.type === "date" && x.id !== date?.id)
          .map((x) => (
            <Row key={x.id} icon={TYPE_ICONS[x.type]} label={x.name} on={end?.id === x.id} onClick={() => pick({ end: x.id })} />
          ))}
      </>
    );
  if (page === "color") return choose(db.props.filter((x) => x.type === "select"), color?.id, "colorBy", "不上色");
  if (page === "by") return choose(db.props.filter(canChart), by?.id, "by");
  if (page === "chart")
    return (
      <>
        {(["bar", "donut", "line"] as const).map((k) => (
          <Row key={k} label={CHART_NAMES[k]} on={style === k} onClick={() => pick({ chart: k })} />
        ))}
      </>
    );
  if (page === "measure")
    return (
      <>
        <Row label="張數" on={!measure} onClick={() => pick({ measure: null })} />
        {db.props
          .filter((x) => x.type === "number")
          .flatMap((x) =>
            (style === "donut" ? (["sum"] as const) : (["sum", "avg"] as const)).map((agg) => (
              <Row key={x.id + agg} label={`${x.name}的${AGG_NAMES[agg]}`} on={measure?.prop.id === x.id && measure.agg === agg} onClick={() => pick({ measure: x.id, agg })} />
            )),
          )}
      </>
    );
  return (
    <>
      {kind === "calendar" && (
        <>
          <Row icon="calendar" label="用哪個日期" note={date?.name} onClick={() => setPage("date")} />
          <Row icon="single" label="顏色" note={color?.name} onClick={() => setPage("color")} />
        </>
      )}
      {kind === "timeline" && (
        <>
          <Row icon="calendar" label="開始" note={date?.name} onClick={() => setPage("date")} />
          <Row icon="calendar" label="結束" note={same ? "同一個屬性" : end?.name} onClick={() => setPage("end")} />
        </>
      )}
      {kind === "chart" ? (
        <>
          <Row icon="chart" label="種類" note={CHART_NAMES[style]} onClick={() => setPage("chart")} />
          <Row icon="single" label="照什麼分" note={by?.name} onClick={() => setPage("by")} />
          <Row icon="hash" label="算什麼" note={measure ? `${measure.prop.name}的${AGG_NAMES[measure.agg]}` : "張數"} onClick={() => setPage("measure")} />
        </>
      ) : (
        kind !== "calendar" && <Row icon="kanban" label="分組依據" note={g?.name} onClick={() => setPage("group")} />
      )}
      {["board", "table", "list", "gallery"].includes(kind) && <Row icon="list" label="顯示的屬性" note={`${visibleProps(db, view).length} 個`} onClick={() => setPage("shown")} />}
      {["board", "list", "gallery", "timeline"].includes(kind) && <Row icon="sigma" label="顯示計算列" on={!view.noCalcs} onClick={() => pick({ noCalcs: !view.noCalcs })} />}
      <Row icon="info" label="顯示資訊列" on={!view.noInfo} onClick={() => pick({ noInfo: !view.noInfo })} />
      {links.length > 0 && <Row icon="link" label="連結" note={String(links.length)} onClick={() => setPage("links")} />}
      {!db.source && !app.store.readOnly && !host.builtin && <Row icon="folder" label="移到專案" note={cur ? snap.projects[cur]?.name || "未命名專案" : undefined} onClick={() => setPage("project")} />}
      {host.builtin ? null : host.page ? (
        <>
          <Sep />
          <Row icon="trash" label="刪除資料庫" danger onClick={() => (p.onDone(), host.removeDb(db.id, true))} />
        </>
      ) : (
        <>
      <Sep />
        <>
      <Row icon="out" label={db.source ? "移除連結" : "移除資料庫"} onClick={() => (p.onDone(), host.removeDb(db.id, false))} />
      {!db.source && <Row icon="trash" label="移除資料庫與卡片" danger onClick={() => (p.onDone(), host.removeDb(db.id, true))} />}
        </>
        </>
      )}
    </>
  );
}

/** 檢視裡屬性的順序，包含沒顯示的 */
export const orderedProps = (db: DatabaseItem, view: DbView) => visibleProps({ ...db }, { ...view, kind: "table", hidden: [] });

function ShownProps(p: Ctx) {
  const { db, view } = p;
  const update = useView(p);
  const list = orderedProps(db, view);
  const drag = useReorder("prop", (from, to) => update({ cols: move(list, from, to).map((x) => x.id) }));
  const isOn = (x: PropDef) => (view.kind === "table" ? !view.hidden.includes(x.id) : view.shown.includes(x.id));
  const toggle = (x: PropDef) => {
    const key = view.kind === "table" ? "hidden" : "shown";
    const cur = view[key];
    update({ [key]: cur.includes(x.id) ? cur.filter((k) => k !== x.id) : [...cur, x.id] });
  };
  return (
    <>
      {list.map((x, i) => (
        <div key={x.id} className="db-opt" {...drag(i)}>
          <Icon name="grip" size={14} className="db-grip" />
          <button className="db-opt-pick" role="switch" aria-checked={isOn(x)} onClick={() => toggle(x)}>
            <Icon name={TYPE_ICONS[x.type]} size={16} />
            <span className="db-row-label">{x.name}</span>
            <span className={`db-switch${isOn(x) ? " on" : ""}`} />
          </button>
        </div>
      ))}
    </>
  );
}

const fieldName = (db: DatabaseItem, id: string) => (id === "name" ? "名稱" : (propOf(db, id)?.name ?? ""));
const typeOf = (db: DatabaseItem, id: string) => {
  const p = propOf(db, id);
  return id === "name" || !p ? ("name" as const) : effType(p);
};

/** 條件標籤的文字 */
export function filterText(db: DatabaseItem, f: DbFilter, cardNames: Record<string, { name: string }> = {}): string {
  const name = fieldName(db, f.prop);
  if (!filterActive(f)) return name;
  if (f.op === "any") {
    const p = propOf(db, f.prop);
    const label = (v: string) => (p?.type === "relation" ? (cardNames[v]?.name || "未命名卡片") : (p?.options.find((o) => o.id === v)?.name ?? ""));
    return `${name}：${(f.value as string[]).map(label).join("、")}`;
  }
  const v = f.value as string;
  if (f.op === "after" || f.op === "before") return `${name}：${formatDay(v, propOf(db, f.prop))} ${f.op === "after" ? "之後" : "之前"}`;
  return `${name}：${OP_NAMES[f.op]}${["contains", "notContains", "eq", "gt", "lt"].includes(f.op) ? ` ${v}` : ""}`;
}

export const sortText = (db: DatabaseItem, s: DbSort) => `${fieldName(db, s.prop)}：${s.dir === "asc" ? "由小到大" : "由大到小"}`;

const newFilter = (db: DatabaseItem): DbFilter => {
  const prop = db.props[0]?.id ?? "name";
  return { id: uid(), prop, op: opsOf(typeOf(db, prop))[0] };
};

function FieldSelect({ db, value, onPick, skip = [] }: { db: DatabaseItem; value: string; onPick(v: string): void; skip?: string[] }) {
  const opts = [{ id: "name", name: "名稱" }, ...db.props].filter((x) => x.id === value || !skip.includes(x.id));
  return (
    <select className="db-select" value={value} onChange={(e) => onPick(e.target.value)}>
      {opts.map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}
        </option>
      ))}
    </select>
  );
}

const Remove = ({ onClick }: { onClick(): void }) => (
  <button className="db-mini" aria-label="拿掉" onClick={onClick}>
    <Icon name="x" size={16} />
  </button>
);

export function FilterMenu(p: Ctx) {
  const { db, view } = p;
  const update = useView(p);
  const set = (id: string, patch: Partial<DbFilter>) => update({ filters: view.filters.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
  return (
    <div className="db-filters">
      {view.filters.map((f) => {
        const type = typeOf(db, f.prop);
        const prop = propOf(db, f.prop);
        const picked = Array.isArray(f.value) ? f.value : [];
        return (
          <div key={f.id} className="db-filter">
            <FieldSelect db={db} value={f.prop} onPick={(v) => set(f.id, { prop: v, op: opsOf(typeOf(db, v))[0], value: undefined })} />
            <select className="db-select" value={f.op} onChange={(e) => set(f.id, { op: e.target.value as FilterOp, value: f.value && opKind(e.target.value as FilterOp) === opKind(f.op) ? f.value : undefined })}>
              {opsOf(type).map((o) => (
                <option key={o} value={o}>
                  {OP_NAMES[o]}
                </option>
              ))}
            </select>
            {opKind(f.op) === "text" && <FilterInput key={f.prop + f.op} number={type === "number"} value={(f.value as string) ?? ""} onSet={(value) => set(f.id, { value })} />}
            {opKind(f.op) === "date" && <DateField value={(f.value as string) || undefined} fmt={prop} time onSet={(value) => set(f.id, { value })} />}
            <span className="grow" />
            <Remove onClick={() => update({ filters: view.filters.filter((x) => x.id !== f.id) })} />
            {f.op === "any" && prop?.type === "relation" && <RelationFilter prop={prop} picked={picked} onSet={(value) => set(f.id, { value })} />}
            {f.op === "any" && prop && prop.type !== "relation" && (
              <div className="db-filter-opts">
                {prop.options.map((o) => (
                  <button key={o.id} className={picked.includes(o.id) ? "on" : ""} onClick={() => set(f.id, { value: picked.includes(o.id) ? picked.filter((x) => x !== o.id) : [...picked, o.id] })}>
                    <Tag option={o} />
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <Row icon="plus" label="新增條件" onClick={() => update({ filters: [...view.filters, newFilter(db)] })} />
    </div>
  );
}

/** 關係的「包含任一」：選對面資料庫的卡片 */
function RelationFilter({ prop, picked, onSet }: { prop: PropDef; picked: string[]; onSet(v: string[]): void }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const [q, setQ] = useState("");
  const rows = prop.target ? rowsOf(snap.items[prop.target.boardId] ?? {}, prop.target.dbId).filter((r) => snap.cards[r.cardId]) : [];
  const list = rows.filter((r) => (snap.cards[r.cardId].name || "未命名卡片").toLowerCase().includes(q.trim().toLowerCase()) || nameHas(snap.cards[r.cardId], q.trim().toLowerCase())).slice(0, 30);
  return (
    <div className="db-filter-opts rel-filter">
      <input className="db-field" value={q} placeholder="搜尋卡片" onChange={(e) => setQ(e.target.value)} />
      {list.map((r) => {
        const on = picked.includes(r.cardId);
        return (
          <button key={r.id} className={on ? "on" : ""} onClick={() => onSet(on ? picked.filter((x) => x !== r.cardId) : [...picked, r.cardId])}>
            <span className="db-rel">
              <Icon name="card" size={12} />
              <span>{snap.cards[r.cardId].name || "未命名卡片"}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

const opKind = (op: FilterOp) => (op === "any" ? "options" : op === "after" || op === "before" ? "date" : ["contains", "notContains", "eq", "gt", "lt"].includes(op) ? "text" : "none");

/** 打字的條件：停一下才存，免得每個字都算一次復原 */
function FilterInput({ value, number, onSet }: { value: string; number: boolean; onSet(v: string): void }) {
  const [text, setText] = useState(value);
  const save = () => text !== value && onSet(number && text.trim() && !Number.isFinite(Number(text)) ? "" : text);
  return (
    <input
      className="db-select"
      autoFocus
      inputMode={number ? "decimal" : undefined}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229 && save()}
    />
  );
}

export function SortMenu(p: Ctx) {
  const { db, view } = p;
  const update = useView(p);
  const used = view.sorts.map((s) => s.prop);
  const free = ["name", ...db.props.filter((x) => x.type !== "multi").map((x) => x.id)].filter((x) => !used.includes(x));
  const multi = db.props.filter((x) => x.type === "multi").map((x) => x.id);
  const drag = useReorder("sort", (from, to) => update({ sorts: move(view.sorts, from, to) }));
  const set = (i: number, patch: Partial<DbSort>) => update({ sorts: view.sorts.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  return (
    <div className="db-filters">
      {view.sorts.map((s, i) => (
        <div key={s.prop} className="db-filter" {...drag(i)}>
          <Icon name="grip" size={14} className="db-grip" />
          <FieldSelect db={db} value={s.prop} skip={[...used, ...multi]} onPick={(prop) => set(i, { prop })} />
          <select className="db-select" value={s.dir} onChange={(e) => set(i, { dir: e.target.value as DbSort["dir"] })}>
            <option value="asc">由小到大</option>
            <option value="desc">由大到小</option>
          </select>
          <span className="grow" />
          <Remove onClick={() => update({ sorts: view.sorts.filter((_, k) => k !== i) })} />
        </div>
      ))}
      {free.length > 0 && <Row icon="plus" label="新增排序" onClick={() => update({ sorts: [...view.sorts, { prop: free[0], dir: "asc" }] })} />}
    </div>
  );
}

const KIND_NOTES: Record<ViewKind, string> = {
  board: "照狀態分成幾欄",
  table: "一列一張，每欄一個屬性",
  list: "只有名稱和幾個屬性",
  gallery: "卡片排成格子，看得到內容",
  calendar: "照日期排在月曆上",
  timeline: "有開始和結束的長條",
  chart: "依狀態畫長條圖",
};
const KINDS = Object.keys(VIEW_ICONS) as ViewKind[];

/** 新的資料庫要用哪一種檢視（設計圖 64、64c） */
function NewKinds({ at, onPick }: { at: number; onPick(k: ViewKind): void }) {
  return (
    <>
      <div className="db-pick-head">新的資料庫</div>
      {KINDS.map((k, i) => (
        <button key={k} className={`db-kind${at === i ? " active" : ""}`} onClick={() => onPick(k)}>
          <span className="db-kind-icon">
            <Icon name={VIEW_ICONS[k]} size={16} />
          </span>
          <span className="db-kind-text">
            <b>{D.VIEW_NAMES[k]}</b>
            <small>{KIND_NOTES[k]}</small>
          </span>
        </button>
      ))}
    </>
  );
}

/** 資料庫頁的 ＋：只有七種 */
export function KindPick({ onPick }: { onPick(k: ViewKind): void }) {
  const [at, setAt] = useState(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") onPick(KINDS[at]);
      else if (e.key === "ArrowDown") setAt(Math.min(at + 1, KINDS.length - 1));
      else if (e.key === "ArrowUp") setAt(Math.max(at - 1, 0));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [at, onPick]);
  return (
    <div className="db-pick">
      <NewKinds at={at} onPick={onPick} />
    </div>
  );
}

/** 放資料庫：新的（選一種檢視），或連結現有的 */
export function DbPick({ onNew, onLink }: { onNew(k: ViewKind): void; onLink(ref: DbRef): void }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const q = query.trim().toLowerCase();
  // 照專案分段（spec「資料庫的專案」）；歸檔的只在搜尋時出現
  const found = D.allDatabases(store)
    .map(({ boardId, db }) => ({ db, ref: { boardId, dbId: db.id }, name: db.title || "未命名資料庫", board: isLoose(boardId) ? "" : snap.boards[boardId]?.title || "未命名白板" }))
    .filter((x) => `${x.name} ${x.board}`.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
  const grouped = groupByProject(snap, found, false);
  const sections = q ? [...grouped.live, ...grouped.archived] : grouped.live;
  const heads = Object.keys(snap.projects).length > 0 && !q;
  const list = sections.flatMap((g) =>
    g.items.map((x) => ({ ...x, head: heads && g.items[0] === x ? g.project?.name || (g.project ? "未命名專案" : "沒有專案") : null, note: q && g.project ? `${g.project.name || "未命名專案"}${g.project.archived ? "（已歸檔）" : ""}${x.board ? `・${x.board}` : ""}` : x.board })),
  );
  const all = D.allDatabases(store).length > 0;
  const picks = [...(q ? [] : KINDS.map((k) => () => onNew(k))), ...list.map((x) => () => onLink(x.ref))];
  const base = q ? 0 : KINDS.length;
  return (
    <div
      className="db-pick"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") picks[at]?.();
        else if (e.key === "ArrowDown") setAt(Math.min(at + 1, picks.length - 1));
        else if (e.key === "ArrowUp") setAt(Math.max(at - 1, 0));
        else return;
        e.preventDefault();
      }}
    >
      {!q && <NewKinds at={at} onPick={onNew} />}
      {all && (
        <>
          {!q && <Sep />}
          <div className="db-pick-head">連結現有的</div>
          <label className="db-pick-search">
            <Icon name="search" size={16} />
            <input
              autoFocus
              value={query}
              placeholder="搜尋"
              onChange={(e) => {
                setQuery(e.target.value);
                setAt(0);
              }}
            />
          </label>
          <div className="db-pick-list">
            {list.map((x, i) => (
              <Fragment key={x.ref.dbId}>
                {x.head && <div className="db-pick-sec">{x.head}</div>}
                <Row icon="database" label={x.name} note={x.note} active={at === i + base} onClick={() => onLink(x.ref)} />
              </Fragment>
            ))}
          </div>
        </>
      )}
      {/* 沒有搜尋框時，鍵盤要有地方可以收 */}
      {!all && <input className="db-pick-keys" autoFocus readOnly aria-label="選擇類型" />}
    </div>
  );
}

/** 裡面的卡片的右鍵選單 */
export function CardMenu(p: Ctx & { rows: CardItem[] }) {
  const { boardId, db, rows } = p;
  const { store, setOpenCard } = useApp();
  const snap = useSnapshot(store);
  const host = useHost();
  const [page, setPage] = useState<"main" | "props" | string>("main");
  const ids = rows.map((r) => r.id);
  /** 卡片不在這個白板上 */
  const apart = db.source || isLoose(boardId);
  const cards = rows.map((r) => r.cardId);
  /** 畫布上都還有一張：移出資料庫也不會從白板消失 */
  const kept = cards.every((c) => A.findOnCanvas(store, boardId, c));
  const set = (prop: string, v: PropValue | undefined) => D.setValue(store, cards, prop, v);
  const prop = propOf(db, page);
  if (prop) {
    if (prop.type === "check")
      return (
        <>
          <Row label="是" onClick={() => (set(prop.id, true), p.onDone())} />
          <Row label="否" onClick={() => (set(prop.id, false), p.onDone())} />
        </>
      );
    if (prop.type === "select" || prop.type === "multi") {
      const has = (o: string) =>
        cards.every((c) => {
          const v = valueOf(snap.cards[c], prop);
          return Array.isArray(v) ? v.includes(o) : v === o;
        });
      return (
        <>
          {prop.options.map((o) => (
            <Row
              key={o.id}
              label={<Tag option={o} />}
              on={has(o.id)}
              onClick={() => {
                const on = has(o.id);
                if (prop.type === "select") {
                  set(prop.id, on ? undefined : o.id);
                  return p.onDone();
                }
                D.setEach(store, cards, prop.id, (v) => {
                  const list = (Array.isArray(v) ? v : []).filter((x) => x !== o.id);
                  return on ? list : [...list, o.id];
                });
              }}
            />
          ))}
        </>
      );
    }
    return (
      <div className="db-menu-value">
        <ValueEditor boardId={boardId} db={db} prop={prop} card={rows.length === 1 ? snap.cards[cards[0]] : undefined} onSet={(v) => set(prop.id, v)} onDone={() => p.onDone()} />
      </div>
    );
  }
  if (page === "props")
    return (
      <>
        {db.props
          .filter((x) => !readOnlyProp(x))
          .map((x) => (
            <Row key={x.id} icon={TYPE_ICONS[x.type]} label={x.name} onClick={() => setPage(x.id)} />
          ))}
      </>
    );
  return (
    <>
      {rows.length === 1 && <Row icon="expand" label="打開" note="⌘↵" onClick={() => (p.onDone(), setOpenCard(cards[0]))} />}
      {db.props.some((x) => !readOnlyProp(x)) && <Row icon="pencil" label="改屬性" onClick={() => setPage("props")} />}
      {host.menuRows?.(cards, p.onDone)}
      <Row icon="out" label="移出資料庫" note={kept || apart ? "⌫" : undefined} onClick={() => (p.onDone(), host.takeOut(db.id, ids))} />
      {!kept && !apart && (
        <>
          <Sep />
          <Row icon="trash" label="從白板移除" note="⌫" danger onClick={() => (p.onDone(), host.removeCards(ids))} />
        </>
      )}
      {host.deleteCards && !store.readOnly && (
        <>
          {(kept || apart) && <Sep />}
          <Row icon="trash" label={rows.length === 1 ? "永久刪除卡片" : `永久刪除 ${rows.length} 張卡片`} note="⌘⌫" danger onClick={() => (p.onDone(), host.deleteCards!(ids))} />
        </>
      )}
    </>
  );
}
