// 資料庫的計算列與資訊列（spec「計算列與資訊列（Footer）」，設計圖 107–107d）。
import { useMemo, useState } from "react";
import * as D from "../../store/dbActions";
import { CALC_GENERAL, calcLabel, calcOf, calcOut, calcsOf, CALC_NAMES, dayOf, homeOf, PCT_CALCS, propOf, type Lane } from "../../store/database";
import type { CalcKind, CalcOpt, Card, CardItem, DatabaseItem, DbView, PropDef } from "../../store/model";
import { effType } from "../../store/compute";
import { useApp, useSnapshot } from "../app-state";
import { Icon } from "../Icon";
import { Tip } from "../Menu";
import { orderedProps } from "./menus";
import { Row, Sep, useReorder } from "./Pop";
import { Tag, TYPE_ICONS } from "./props";
import { own, type BodyProps } from "./shared";

const typeOf = (p: PropDef | undefined) => (p ? effType(p) : "name");

/** 這一段要算的卡片：選了 2 張以上時，有選到的段只算選取的 */
export function laneCards(p: BodyProps, l: Lane): { cards: Card[]; picked: boolean } {
  const full = p.all.find((x) => x.key === l.key) ?? l;
  let rows = full.rows;
  const picked = !!p.picked && rows.some((r) => p.picked!.has(r.id));
  if (picked) rows = rows.filter((r) => p.picked!.has(r.id));
  return { cards: rows.map((r) => p.cards[r.cardId]).filter(Boolean), picked };
}

/** 照設定的順序列出這個檢視可以用的計算 */
export function viewCalcs(db: DatabaseItem, view: DbView) {
  return Object.keys(view.calcs).flatMap((id) => {
    const prop = id === "name" ? undefined : propOf(db, id);
    if (id !== "name" && !prop) return [];
    const c = calcOf(view, id, prop, typeOf(prop));
    return c ? [{ id, prop, ...c }] : [];
  });
}

/** 計算的值：比例可以畫成進度條 */
function Value({ kind, prop, cards, opt, picked }: { kind: CalcKind; prop: PropDef | undefined; cards: Card[]; opt: CalcOpt; picked: boolean }) {
  const out = calcOut(kind, prop, cards, opt);
  const cls = `db-calc-v${picked ? " picked" : ""}`;
  if (opt.bar && out.pct !== undefined)
    return (
      <span className={`${cls} db-calc-bar`}>
        <i>
          <i style={{ width: `${Math.min(100, out.pct * 100)}%` }} />
        </i>
        {out.text}
      </span>
    );
  return <b className={cls}>{out.text}</b>;
}

// ---------- 計算選單 ----------

/** 一個屬性的計算選單：上面是每種都有的，下面是這種類型才有的；某個選項的張數、比例再選選項 */
export function CalcMenu({ boardId, dbId, viewId, id, none, onDone }: { boardId: string; dbId: string; viewId: string; id: string; none: string; onDone(): void }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const db = snap.items[boardId]?.[dbId] as DatabaseItem | undefined;
  const view = db?.views.find((v) => v.id === viewId);
  const prop = db && id !== "name" ? propOf(db, id) : undefined;
  const [page, setPage] = useState<"main" | "optCount" | "optPct">(() => {
    const k = view?.calcs[id];
    return k === "optCount" || k === "optPct" ? k : "main";
  });
  if (!db || !view || (id !== "name" && !prop)) return null;
  const kinds = calcsOf(typeOf(prop));
  const cur = calcOf(view, id, prop, typeOf(prop));
  const opt = view.calcOpts?.[id] ?? {};
  const save = (kind: CalcKind | null, o?: CalcOpt) => {
    const calcs = { ...view.calcs };
    const calcOpts = { ...view.calcOpts };
    if (kind) calcs[id] = kind;
    else delete calcs[id];
    if (o && kind) calcOpts[id] = o;
    else if (!kind) delete calcOpts[id];
    D.updateView(store, boardId, dbId, viewId, { calcs, calcOpts });
  };
  const pick = (k: CalcKind) => {
    if (k === "optCount" || k === "optPct") return setPage(k);
    save(k, PCT_CALCS.has(k) ? { bar: opt.bar } : undefined);
    onDone();
  };
  const bar = (on: boolean) => save(cur!.kind, { ...opt, bar: on });

  if (page !== "main" && prop) {
    const chosen = cur && cur.kind === page ? (cur.opt.opts ?? []) : [];
    const toggle = (o: string) => {
      const next = chosen.includes(o) ? chosen.filter((x) => x !== o) : [...chosen, o];
      if (next.length) save(page, { ...opt, opts: next });
      else save(null);
    };
    return (
      <div className="db-calc-menu">
        <button className="db-row" onClick={() => setPage("main")}>
          <Icon name="chevL" size={16} />
          <span className="db-row-label">{CALC_NAMES[page]}</span>
        </button>
        <Sep />
        {prop.options.map((o) => (
          <Row key={o.id} label={<Tag option={o} />} on={chosen.includes(o.id)} onClick={() => toggle(o.id)} />
        ))}
        {page === "optPct" && cur?.kind === "optPct" && <BarSwitch on={!!opt.bar} onPick={bar} />}
      </div>
    );
  }
  const general = kinds.filter((k) => CALC_GENERAL.includes(k));
  const special = kinds.filter((k) => !CALC_GENERAL.includes(k));
  const row = (k: CalcKind) => (
    <Row key={k} label={CALC_NAMES[k]} note={k === "optCount" || k === "optPct" ? "›" : undefined} on={cur?.kind === k} onClick={() => pick(k)} />
  );
  return (
    <div className="db-calc-menu">
      {(cur || none === "不計算") && (
        <>
          <Row label={none} on={!cur} onClick={() => (save(null), onDone())} />
          <Sep />
        </>
      )}
      {general.map(row)}
      {general.length > 0 && special.length > 0 && <Sep />}
      {special.map(row)}
      {cur && PCT_CALCS.has(cur.kind) && <BarSwitch on={!!opt.bar} onPick={bar} />}
    </div>
  );
}

function BarSwitch({ on, onPick }: { on: boolean; onPick(on: boolean): void }) {
  return (
    <>
      <Sep />
      <div className="db-calc-show">
        <span>顯示成</span>
        <span className="db-scale">
          <button className={on ? "" : "on"} onClick={() => onPick(false)}>
            數字
          </button>
          <button className={on ? "on" : ""} onClick={() => onPick(true)}>
            進度條
          </button>
        </span>
      </div>
    </>
  );
}

/** 「＋ 計算」：先選屬性，再選計算 */
function AddCalc({ p, onDone }: { p: BodyProps; onDone(): void }) {
  const [id, setId] = useState<string | null>(null);
  if (id) return <CalcMenu boardId={p.boardId} dbId={p.db.id} viewId={p.view.id} id={id} none="拿掉" onDone={onDone} />;
  const used = new Set(viewCalcs(p.db, p.view).map((c) => c.id));
  return (
    <>
      {!used.has("name") && <Row icon={TYPE_ICONS.name} label="名稱" onClick={() => setId("name")} />}
      {orderedProps(p.db, p.view)
        .filter((x) => !used.has(x.id))
        .map((x) => (
          <Row key={x.id} icon={TYPE_ICONS[x.type]} label={x.name || "未命名"} onClick={() => setId(x.id)} />
        ))}
    </>
  );
}

// ---------- 表格的一格 ----------

export function CalcCell({ p, id, prop, lane }: { p: BodyProps; id: string; prop: PropDef | undefined; lane: Lane }) {
  const { store } = useApp();
  const c = calcOf(p.view, id, prop, typeOf(prop));
  const { cards, picked } = laneCards(p, lane);
  if (!c && store.readOnly) return null;
  return (
    <button
      className={`db-calc${c ? "" : " none"}`}
      aria-label="計算"
      title={c ? calcLabel(c.kind, prop, c.opt) : undefined}
      {...own}
      onClick={(e) => p.open(`calc${id}`, e.currentTarget, (done) => <CalcMenu boardId={p.boardId} dbId={p.db.id} viewId={p.view.id} id={id} none="不計算" onDone={done} />)}
    >
      {c ? (
        <>
          <span className="db-calc-k">{calcLabel(c.kind, prop, c.opt)}</span>
          <Value kind={c.kind} prop={prop} cards={cards} opt={c.opt} picked={picked} />
        </>
      ) : (
        <>
          計算 <Icon name="chevD" size={12} />
        </>
      )}
    </button>
  );
}

// ---------- 看板、清單、圖庫、時間軸的計算列 ----------

const MAX = { col: 4, row: 6 };

export function CalcStrip({ p, lane, dir }: { p: BodyProps; lane: Lane; dir: "col" | "row" }) {
  const { store } = useApp();
  const list = viewCalcs(p.db, p.view);
  const drag = useReorder(`calc-${dir}`, (from, to) => {
    const ids = list.map((c) => c.id);
    const [x] = ids.splice(from, 1);
    ids.splice(to, 0, x);
    const rest = Object.keys(p.view.calcs).filter((k) => !ids.includes(k));
    p.update({ calcs: Object.fromEntries([...ids, ...rest].map((k) => [k, p.view.calcs[k]])) });
  });
  if (p.view.noCalcs || (store.readOnly && !list.length)) return null;
  const { cards, picked } = laneCards(p, lane);
  return (
    <div className={`db-strip ${dir}`} {...own}>
      {list.map((c, i) => (
        <button
          key={c.id}
          className="db-strip-item"
          title={`${c.id === "name" ? "名稱" : c.prop?.name || "未命名"} ${calcLabel(c.kind, c.prop, c.opt)}`}
          {...(store.readOnly ? {} : drag(i))}
          onClick={(e) => p.open(`calc${c.id}`, e.currentTarget, (done) => <CalcMenu boardId={p.boardId} dbId={p.db.id} viewId={p.view.id} id={c.id} none="拿掉" onDone={done} />)}
        >
          <span className="db-calc-k">
            {c.id === "name" ? "名稱" : c.prop?.name || "未命名"} {calcLabel(c.kind, c.prop, c.opt)}
          </span>
          <Value kind={c.kind} prop={c.prop} cards={cards} opt={c.opt} picked={picked} />
        </button>
      ))}
      {!store.readOnly && list.length < MAX[dir] && (
        <button className="db-strip-add" onClick={(e) => p.open("addCalc", e.currentTarget, (done) => <AddCalc p={p} onDone={done} />)}>
          <Icon name="plus" size={12} />
          計算
        </button>
      )}
    </div>
  );
}

// ---------- 資訊列 ----------

const pad = (n: number) => String(n).padStart(2, "0");

/** 最後修改：今天只寫時間，今年不寫年份 */
export function whenText(t: number, now = Date.now()): string {
  const d = new Date(t);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const day = dayOf(t);
  if (day === dayOf(now)) return `今天 ${time}`;
  if (day === dayOf(now - 86400000)) return `昨天 ${time}`;
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  return `${d.getFullYear() === new Date(now).getFullYear() ? md : `${d.getFullYear()}/${md}`} ${time}`;
}

export function InfoBar({ db, view, boardId, rows, shown, filtered, picked, onPop }: { db: DatabaseItem; view: DbView; boardId: string; rows: CardItem[]; shown: number; filtered: boolean; picked: number; onPop(at: Element, links: { boardId: string; dbId: string }[]): void }) {
  const app = useApp();
  const snap = useSnapshot(app.store);
  const home = homeOf(boardId, db);
  const links = useMemo(() => (db.source ? [] : D.linksTo(app.store, db.id)), [snap, db.id, db.source]); // eslint-disable-line react-hooks/exhaustive-deps
  if (view.noInfo) return null;
  const last = rows.reduce((t, r) => Math.max(t, snap.cards[r.cardId]?.updatedAt ?? 0), 0);
  const src = db.source ? (snap.items[home.boardId]?.[home.dbId] as DatabaseItem | undefined) : undefined;
  return (
    <div className="db-info" {...own}>
      <span className="db-info-count">
        {filtered ? `顯示 ${shown}／共 ${rows.length} 張` : `${rows.length} 張`}
        {picked > 0 && `・選取 ${picked} 張`}
        {picked > 1 && "・計算只算選取的"}
      </span>
      {db.source && (
        <button className="db-info-src" onClick={() => app.openBoard(home.boardId, { focusItem: home.dbId })}>
          連結自 <b>{snap.boards[home.boardId]?.title || "未命名白板"} › {src?.title || "未命名資料庫"}</b>
          <Icon name="jump" size={12} />
        </button>
      )}
      {links.length > 0 && (
        <button className="db-info-src" onClick={(e) => onPop(e.currentTarget, links)}>
          <b>{links.length} 處連結</b>
          <Icon name="chevD" size={12} />
        </button>
      )}
      <span className="grow" />
      {last > 0 && (
        <Tip label={new Date(last).toLocaleString("zh-TW")}>
          <span className="db-info-time">最後修改 {whenText(last)}</span>
        </Tip>
      )}
    </div>
  );
}
