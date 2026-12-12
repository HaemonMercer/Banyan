// 關係、彙總、公式的顯示與設定（spec「關係屬性」「彙總屬性」「公式屬性」，設計圖 67、68c、69、71）。
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as A from "../../store/actions";
import * as D from "../../store/dbActions";
import { dbAt, listText, previewFormula, ROLLUP_NAMES, rollupFns } from "../../store/compute";
import { formatDay, rowsOf } from "../../store/database";
import { isLoose, type Snapshot } from "../../store/doc";
import { decodeFormula, encodeFormula, FN_CATEGORIES, FN_HELP, general, parse, SyntaxErr } from "../../store/formula";
import type { Calc, Card, DatabaseItem, DbRef, NumFormat, PropDef, RollupDef } from "../../store/model";
import { groupByProject, projectOf } from "../../store/projects";
import { useApp, useSnapshot } from "../app-state";
import { Icon } from "../Icon";
import { Row, Sep } from "./Pop";
import { Tag, TYPE_ICONS } from "./props";

const dbName = (db: DatabaseItem | null) => (db ? db.title || "未命名資料庫" : "");
const sameRef = (a: DbRef | undefined, b: DbRef | undefined) => !!a && !!b && a.boardId === b.boardId && a.dbId === b.dbId;

// ---------- 關係：顯示 ----------

/** 格子裡的卡片標籤（設計圖 67b）；點了打開那張卡片。卡片不在對面的資料庫了就變淡 */
export function RelationTags({ p, ids, max }: { p: PropDef; ids: string[]; max?: number }) {
  const { store, setOpenCard } = useApp();
  const snap = store.getSnapshot();
  const target = dbAt(snap, p.target);
  if (!target) return <span className="db-muted">資料庫已刪除</span>;
  const rows = new Set(rowsOf(snap.items[p.target!.boardId] ?? {}, p.target!.dbId).map((r) => r.cardId));
  const list = ids.filter((id) => snap.cards[id]);
  const shown = max ? list.slice(0, max) : list;
  return (
    <span className="db-rels">
      {shown.map((id) => {
        const away = !rows.has(id);
        return (
          <button
            key={id}
            className={`db-rel${away ? " away" : ""}`}
            title={away ? `已不在「${dbName(target)}」` : undefined}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setOpenCard(id);
            }}
          >
            <Icon name="card" size={12} />
            <span>{snap.cards[id].name || "未命名卡片"}</span>
          </button>
        );
      })}
      {max && list.length > max && <span className="db-rel-more">+{list.length - max}</span>}
    </span>
  );
}

// ---------- 彙總、公式：顯示 ----------

/** 數字照顯示格式 */
export function formatNum(v: number, f: NumFormat | undefined, fallbackDecimals?: number): string {
  const x = f?.percent ? v * 100 : v;
  const d = f?.decimals ?? fallbackDecimals;
  let s: string;
  if (d === undefined && !f?.thousands) s = general(x);
  else {
    const min = d ?? 0;
    const max = d ?? 10;
    s = x.toLocaleString("en-US", { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: !!f?.thousands });
  }
  return `${f?.currency ?? ""}${s}${f?.percent ? "%" : ""}`;
}

/** 怎麼算的（滑過格子、欄名時顯示） */
export function describeCalc(db: DatabaseItem, p: PropDef, snap: Snapshot): string {
  if (p.type === "formula") return decodeFormula(p.formula ?? "", db.props) || "還沒寫公式";
  const r = p.rollup;
  const rel = r && db.props.find((x) => x.id === r.rel);
  if (!r || !rel) return "彙總：設定已失效";
  const target = dbAt(snap, rel.target);
  const tp = r.prop === "name" ? "名稱" : target?.props.find((x) => x.id === r.prop)?.name;
  if (!tp) return "彙總：設定已失效";
  const opts = (r.options ?? []).map((id) => target?.props.find((x) => x.id === r.prop)?.options.find((o) => o.id === id)?.name).filter(Boolean);
  const fn = r.fn === "optPct" || r.fn === "optCount" ? `「${opts.join("」「") || "？"}」${r.fn === "optPct" ? "的比例" : "有幾張"}` : ROLLUP_NAMES[r.fn];
  return `彙總：${rel.name} → ${tp} → ${fn}`;
}

/** 彙總、公式算出來的值（設計圖 69b、71b） */
export function CalcView({ p, card }: { p: PropDef; card: Card | undefined }) {
  const c = card?.calc?.[p.id];
  if (!c) return null;
  return <CalcBody p={p} c={c} />;
}

function CalcBody({ p, c }: { p: PropDef; c: Calc }) {
  const { store } = useApp();
  switch (c.t) {
    case "empty":
      return null;
    case "err":
      return (
        <span className="db-err" title={c.msg}>
          {c.v}
        </span>
      );
    case "bool":
      return <span className={`db-check locked${c.v ? " on" : ""}`}>{c.v ? <Icon name="check" size={12} /> : null}</span>;
    case "date":
      return <span className="db-date">{formatDay(c.v, p)}</span>;
    case "range":
      return <span className="db-date">{c.a === c.b ? formatDay(c.a, p) : `${formatDay(c.a, p)}～${formatDay(c.b, p)}`}</span>;
    case "text":
      return <span className="db-text">{c.v}</span>;
    case "num": {
      if (c.pct) {
        const pctText = `${Math.round(c.v * 100)}%`;
        if (p.rollup?.show === "num") return <span className="db-num">{pctText}</span>;
        return (
          <span className="db-bar">
            <span className="db-bar-track">
              <span className={`db-bar-fill${c.v >= 1 ? " full" : ""}`} style={{ width: `${Math.min(100, c.v * 100)}%` }} />
            </span>
            <span className="db-bar-text">{pctText}</span>
          </span>
        );
      }
      return <span className="db-num">{formatNum(c.v, p.numFormat)}</span>;
    }
    case "list": {
      const tp = c.prop;
      if (!tp || tp.type === "relation") return <RelationTags p={{ ...p, target: tp?.target ?? undefined, type: "relation" }} ids={c.values.map(String)} />;
      if (tp.type === "select" || tp.type === "multi")
        return (
          <span className="db-tags">
            {c.values.map((id, i) => {
              const o = tp.options.find((x) => x.id === id);
              return o && <Tag key={i} option={o} />;
            })}
          </span>
        );
      const snap = store.getSnapshot();
      return <span className="db-text">{c.values.map((v) => (tp.type === "date" || tp.type === "created" || tp.type === "updated" ? formatDay(String(v), tp) : listText(snap, tp, v))).join(", ")}</span>;
    }
  }
}

// ---------- 關係：選資料庫（先選專案，設計圖 68c） ----------

/** 選一個資料庫：先列專案，點進去才列出裡面的資料庫；打字時不分專案 */
export function DbChooser({ self, title, onPick, onBack }: { self: DbRef; title: string; onPick(ref: DbRef): void; onBack?(): void }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const [q, setQ] = useState("");
  const [inside, setInside] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const all = D.allDatabases(store).map(({ boardId, db }) => ({ boardId, db, ref: { boardId, dbId: db.id }, name: dbName(db), board: isLoose(boardId) ? "不在白板上" : snap.boards[boardId]?.title || "未命名白板" }));
  const sorted = all.sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
  const groups = groupByProject(snap, sorted, false);
  const live = groups.live;
  const text = q.trim().toLowerCase();
  const flat = live.filter((g) => g.project).length <= 1 && !groups.archived.length;
  type Item = { key: string; icon: "database" | "folder"; label: string; sub?: string; note?: string; go(): void; arrow?: boolean };
  let items: Item[];
  const dbItem = (x: (typeof all)[number], sub?: string): Item => ({ key: x.db.id, icon: "database", label: sameRef(x.ref, self) ? `${x.name}（這個資料庫）` : x.name, sub: sub ?? x.board, go: () => onPick(x.ref) });
  if (text)
    items = sorted
      .filter((x) => `${x.name} ${x.board}`.toLowerCase().includes(text))
      .map((x) => {
        const p = projectOf(snap, x.db);
        return dbItem(x, p ? `${p.name || "未命名專案"}${p.archived ? "（已歸檔）" : ""}・${x.board}` : x.board);
      });
  else if (inside !== null) items = (live.find((g) => (g.project?.id ?? "") === inside)?.items ?? []).map((x) => dbItem(x));
  else if (flat) items = sorted.filter((x) => !projectOf(snap, x.db)?.archived).map((x) => dbItem(x));
  else {
    const me = all.find((x) => sameRef(x.ref, self));
    items = [
      ...(me ? [{ ...dbItem(me), label: "這個資料庫", sub: me.name }] : []),
      ...live.map((g) => ({ key: g.project?.id ?? "none", icon: "folder" as const, label: g.project ? g.project.name || "未命名專案" : "沒有專案", note: String(g.items.length), arrow: true, go: () => (setInside(g.project?.id ?? ""), setAt(0)) })),
    ];
  }
  const head = inside !== null && !text ? (live.find((g) => (g.project?.id ?? "") === inside)?.project?.name ?? "沒有專案") || "未命名專案" : title;
  const back = inside !== null && !text ? () => (setInside(null), setAt(0)) : onBack;
  return (
    <div className="rel-choose">
      {back ? <Row icon="chevL" label={head} onClick={back} /> : <div className="db-pick-head">{head}</div>}
      <label className="db-pick-search">
        <Icon name="search" size={16} />
        <input
          autoFocus
          value={q}
          placeholder="搜尋資料庫"
          onChange={(e) => (setQ(e.target.value), setAt(0))}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "ArrowDown") setAt(Math.min(at + 1, items.length - 1));
            else if (e.key === "ArrowUp") setAt(Math.max(at - 1, 0));
            else if (e.key === "Enter") items[at]?.go();
            else if (e.key === "Backspace" && !q && inside !== null) setInside(null);
            else return;
            e.preventDefault();
          }}
        />
      </label>
      <div className="db-pick-list">
        {items.map((x, i) => (
          <button key={x.key} className={`rel-item${i === at ? " active" : ""}`} onClick={x.go} onMouseEnter={() => setAt(i)}>
            <span className="rel-item-icon">
              <Icon name={x.icon} size={16} />
            </span>
            <span className="rel-item-text">
              <span>{x.label}</span>
              {x.sub && <small>{x.sub}</small>}
            </span>
            {x.note && <span className="db-row-note">{x.note}</span>}
            {x.arrow && <Icon name="chevR" size={14} className="rel-item-arrow" />}
          </button>
        ))}
        {!items.length && <div className="dbs-none">{text ? "沒有符合的資料庫" : "沒有資料庫"}</div>}
      </div>
    </div>
  );
}

/** 新增關係屬性（設計圖 67）：選資料庫，再決定要不要雙向 */
export function RelationSetup({ boardId, db, name, onDone, onBack }: { boardId: string; db: DatabaseItem; name: string; onDone(id?: string): void; onBack(): void }) {
  const { store } = useApp();
  const self = { boardId: db.source?.boardId ?? boardId, dbId: db.source?.dbId ?? db.id };
  const [target, setTarget] = useState<DbRef | null>(null);
  const [two, setTwo] = useState(true);
  if (!target) return <DbChooser self={self} title="關係：連到哪個資料庫" onPick={setTarget} onBack={onBack} />;
  const tdb = D.getDb(store, target.boardId, target.dbId);
  const same = sameRef(target, self);
  const create = () => onDone(D.addRelation(store, boardId, db.id, name.trim() || (same ? "關係" : dbName(tdb)), target, two && !same));
  return (
    <div className="rel-setup">
      <Row icon="chevL" label="關係" onClick={() => setTarget(null)} />
      <div className="rel-target">
        <span className="rel-item-icon">
          <Icon name="database" size={16} />
        </span>
        <span className="rel-item-text">
          <span>{same ? "這個資料庫" : dbName(tdb)}</span>
          <small>{same ? "例如「上層任務」" : "這一欄可以選它的卡片"}</small>
        </span>
      </div>
      {!same && (
        <button className="fmt-row" onClick={() => setTwo(!two)}>
          <span className="db-row-label">在「{dbName(tdb)}」也顯示</span>
          <span className={`db-switch${two ? " on" : ""}`} />
        </button>
      )}
      {!same && <div className="rel-hint">{two ? `「${dbName(tdb)}」會多一欄「${dbName(db)}」，兩邊一起更新。` : "只有這邊看得到。"}</div>}
      <div className="rel-actions">
        <button className="btn primary small" autoFocus onClick={create}>
          建立
        </button>
      </div>
    </div>
  );
}

// ---------- 關係：編輯一格（設計圖 67c） ----------

export function RelationEditor({ p, value, onSet, onDone }: { p: PropDef; value: string[]; onSet(v: string[] | undefined): void; onDone(dir: "down" | "right" | null): void }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const target = dbAt(snap, p.target);
  if (!target || !p.target) return <div className="dbs-none">資料庫已刪除</div>;
  const ref = p.target;
  const rows = rowsOf(snap.items[ref.boardId] ?? {}, ref.dbId).filter((r) => snap.cards[r.cardId]);
  const text = q.trim();
  const list = rows.filter((r) => (snap.cards[r.cardId].name || "未命名卡片").toLowerCase().includes(text.toLowerCase()));
  const exact = rows.some((r) => snap.cards[r.cardId].name === text);
  const toggle = (id: string) => {
    const next = value.includes(id) ? value.filter((x) => x !== id) : [...value, id];
    onSet(next.length ? next : undefined);
  };
  const create = () => {
    store.undo.stopCapturing();
    const cardId = A.createCard(store, `# ${text}`);
    D.putInDb(store, ref.boardId, [cardId], { dbId: ref.dbId, viewId: target.views[0]?.id ?? "" });
    onSet([...value, cardId]);
    setQ("");
  };
  const total = list.length + (text && !exact ? 1 : 0);
  return (
    <div className="rel-edit">
      {value.length > 0 && (
        <div className="rel-picked">
          {value.map((id) => (
            <span key={id} className="db-rel">
              <Icon name="card" size={12} />
              <span>{snap.cards[id]?.name || "未命名卡片"}</span>
              <button className="rel-x" aria-label="拿掉" onClick={() => toggle(id)}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        className="db-field"
        autoFocus
        value={q}
        placeholder={`搜尋「${dbName(target)}」的卡片`}
        onChange={(e) => (setQ(e.target.value), setAt(0))}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "ArrowDown") setAt(Math.min(at + 1, total - 1));
          else if (e.key === "ArrowUp") setAt(Math.max(at - 1, 0));
          else if (e.key === "Enter") {
            if (at < list.length) toggle(list[at].cardId);
            else if (text && !exact) create();
            else onDone("down");
          } else if (e.key === "Tab") onDone("right");
          else return;
          e.preventDefault();
        }}
      />
      <div className="db-list">
        {list.map((r, i) => (
          <button key={r.id} className={`db-row${i === at ? " active" : ""}`} onMouseEnter={() => setAt(i)} onClick={() => toggle(r.cardId)}>
            <Icon name="card" size={16} />
            <span className="db-row-label">{snap.cards[r.cardId].name || "未命名卡片"}</span>
            {value.includes(r.cardId) && <Icon name="check" size={16} className="db-row-on" />}
          </button>
        ))}
        {text && !exact && <Row icon="plus" label={`在「${dbName(target)}」新增「${text}」`} active={at === list.length} onClick={create} />}
        {!rows.length && !text && <div className="dbs-none">「{dbName(target)}」還沒有卡片</div>}
      </div>
    </div>
  );
}

// ---------- 彙總：設定（設計圖 69） ----------

export function RollupSetup({ boardId, db, prop, name, onDone, onBack }: { boardId: string; db: DatabaseItem; prop?: PropDef; name?: string; onDone(): void; onBack(): void }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const [def, setDef] = useState<Partial<RollupDef>>(prop?.rollup ?? {});
  const [open, setOpen] = useState<"rel" | "prop" | "fn" | null>(prop ? null : "rel");
  const [adding, setAdding] = useState(false);
  const rels = db.props.filter((x) => x.type === "relation");
  const rel = rels.find((x) => x.id === def.rel);
  const target = dbAt(snap, rel?.target);
  const tprop = def.prop === "name" ? null : target?.props.find((x) => x.id === def.prop);
  const ttype = def.prop === "name" ? "name" : tprop?.type;
  const fns = ttype ? rollupFns(ttype === "rollup" || ttype === "formula" ? "number" : ttype) : [];
  const fn = def.fn && fns.includes(def.fn) ? def.fn : undefined;
  const needOpts = fn === "optPct" || fn === "optCount";
  const pct = fn === "optPct" || fn === "checkedPct";
  const ready = !!rel && (def.prop === "name" || !!tprop) && !!fn && (!needOpts || (def.options ?? []).length > 0);
  if (adding) return <RelationSetup boardId={boardId} db={db} name="" onBack={() => setAdding(false)} onDone={(id) => (setAdding(false), id && setDef({ rel: id }), setOpen("prop"))} />;
  const save = () => {
    if (!ready) return;
    const r: RollupDef = { rel: def.rel!, prop: def.prop!, fn: fn!, ...(needOpts ? { options: def.options } : {}), ...(pct && def.show ? { show: def.show } : {}) };
    if (prop) D.updateProp(store, boardId, db.id, prop.id, { rollup: r });
    else D.addProp(store, boardId, db.id, name?.trim() || "彙總", "rollup", { rollup: r });
    onDone();
  };
  const field = (key: "rel" | "prop" | "fn", label: string, value: string | undefined, placeholder: string, disabled: boolean) => (
    <div className="ru-field">
      <div className="ru-label">{label}</div>
      <button className={`ru-select${open === key ? " open" : ""}${value ? "" : " empty"}`} disabled={disabled} onClick={() => setOpen(open === key ? null : key)}>
        <span>{value ?? placeholder}</span>
        <Icon name="chevD" size={14} />
      </button>
    </div>
  );
  const optProp = tprop && (tprop.type === "select" || tprop.type === "multi") ? tprop : null;
  return (
    <div className="ru-setup">
      <Row icon="chevL" label={prop ? `彙總設定：${prop.name}` : "彙總"} onClick={onBack} />
      {rels.length ? (
        field("rel", "關係", rel ? `${rel.name} → ${dbName(dbAt(snap, rel.target)) || "已刪除"}` : undefined, "選一個關係屬性", false)
      ) : (
        <div className="ru-field">
          <div className="ru-label">關係</div>
          <div className="ru-none">
            先新增一個關係屬性
            <button className="btn small" onClick={() => setAdding(true)}>
              新增關係
            </button>
          </div>
        </div>
      )}
      {open === "rel" && rels.length > 0 && (
        <div className="ru-opts">
          {rels.map((x) => (
            <Row key={x.id} icon="relation" label={`${x.name} → ${dbName(dbAt(snap, x.target)) || "已刪除"}`} on={x.id === def.rel} onClick={() => (setDef({ rel: x.id }), setOpen("prop"))} />
          ))}
          <Row icon="plus" label="新增關係" onClick={() => setAdding(true)} />
        </div>
      )}
      {field("prop", "屬性", def.prop === "name" ? "名稱" : tprop ? `${tprop.name}（${TYPE_LABEL[tprop.type] ?? ""}）` : undefined, "選對面的屬性", !target)}
      {open === "prop" && target && (
        <div className="ru-opts">
          <Row icon={TYPE_ICONS.name} label="名稱" on={def.prop === "name"} onClick={() => (setDef({ rel: def.rel, prop: "name" }), setOpen("fn"))} />
          {target.props
            .filter((x) => !(x.type === "rollup" && x.rollup?.rel && target.props.find((y) => y.id === x.rollup!.rel)?.target?.dbId === (db.source?.dbId ?? db.id)))
            .map((x) => (
              <Row key={x.id} icon={TYPE_ICONS[x.type]} label={x.name} on={x.id === def.prop} onClick={() => (setDef({ rel: def.rel, prop: x.id }), setOpen("fn"))} />
            ))}
        </div>
      )}
      {field("fn", "計算", fn ? ROLLUP_NAMES[fn] : undefined, "選計算方式", !ttype)}
      {open === "fn" && ttype && (
        <div className="ru-opts">
          {fns.map((f, i) => (
            <Fragment key={f}>
              {i > 0 && fns[i - 1] === "unique" && <Sep />}
              <Row label={ROLLUP_NAMES[f]} on={f === fn} onClick={() => (setDef({ ...def, fn: f }), setOpen(null))} />
            </Fragment>
          ))}
        </div>
      )}
      {needOpts && optProp && (
        <div className="ru-field">
          <div className="ru-label">哪些選項</div>
          <div className="ru-chips">
            {optProp.options.map((o) => {
              const on = (def.options ?? []).includes(o.id);
              return (
                <button key={o.id} className={`ru-chip${on ? " on" : ""}`} onClick={() => setDef({ ...def, options: on ? (def.options ?? []).filter((x) => x !== o.id) : [...(def.options ?? []), o.id] })}>
                  {on && <Icon name="check" size={14} />}
                  <Tag option={o} />
                </button>
              );
            })}
          </div>
        </div>
      )}
      {pct && (
        <div className="ru-field ru-inline">
          <div className="ru-label">顯示</div>
          <div className="seg-toggle">
            <button className={def.show !== "num" ? "on" : ""} onClick={() => setDef({ ...def, show: "bar" })}>
              進度條
            </button>
            <button className={def.show === "num" ? "on" : ""} onClick={() => setDef({ ...def, show: "num" })}>
              數字
            </button>
          </div>
        </div>
      )}
      <div className="rel-actions">
        <button className="btn primary small" disabled={!ready} onClick={save}>
          {prop ? "完成" : "建立"}
        </button>
      </div>
    </div>
  );
}

const TYPE_LABEL: Partial<Record<PropDef["type"], string>> = { text: "文字", number: "數字", select: "單選", multi: "多選", date: "日期", check: "核取方塊", url: "網址", created: "建立時間", updated: "最後修改", relation: "關係", rollup: "彙總", formula: "公式" };

/** 數字的顯示格式（公式、彙總） */
export function NumFormatPage({ p, onSet, onBack }: { p: PropDef; onSet(f: NumFormat): void; onBack(): void }) {
  const f = p.numFormat ?? {};
  const set = (patch: Partial<NumFormat>) => onSet({ ...f, ...patch });
  return (
    <div className="fmt-menu">
      <Row icon="chevL" label="顯示格式" onClick={onBack} />
      <div className="fmt-preview">
        <small>預覽</small>
        <b>{formatNum(12345.678, f)}</b>
      </div>
      <button className="fmt-row" onClick={() => set({ thousands: !f.thousands })}>
        <span className="db-row-label">千分位</span>
        <span className={`db-switch${f.thousands ? " on" : ""}`} />
      </button>
      <button className="fmt-row" onClick={() => set({ percent: !f.percent })}>
        <span className="db-row-label">百分比</span>
        <span className={`db-switch${f.percent ? " on" : ""}`} />
      </button>
      <div className="fmt-row">
        <span className="db-row-label">貨幣</span>
        <div className="seg-toggle">
          {(["", "NT$", "$"] as const).map((c) => (
            <button key={c} className={(f.currency ?? "") === c ? "on" : ""} onClick={() => set({ currency: c })}>
              {c || "無"}
            </button>
          ))}
        </div>
      </div>
      <div className="fmt-row">
        <span className="db-row-label">小數位數</span>
        <div className="seg-toggle">
          {([undefined, 0, 1, 2] as const).map((d) => (
            <button key={String(d)} className={f.decimals === d ? "on" : ""} onClick={() => set({ decimals: d })}>
              {d === undefined ? "自動" : d}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------- 公式編輯器（設計圖 71） ----------

const FN_NAMES = Object.keys(FN_HELP);

/** 游標所在的函數和第幾個參數 */
function callAt(text: string, pos: number): { name: string; arg: number } | null {
  const stack: { name: string; arg: number }[] = [];
  let str = false;
  let ref = false;
  for (let i = 0; i < pos; i++) {
    const c = text[i];
    if (str) {
      if (c === '"' || c === "＂" || c === "”") str = false;
      continue;
    }
    if (ref) {
      if (c === "]" || c === "］") ref = false;
      continue;
    }
    if (c === '"' || c === "＂" || c === "“") str = true;
    else if (c === "[" || c === "［") ref = true;
    else if (c === "(" || c === "（") {
      const m = /([A-Za-z_][A-Za-z0-9_.]*)\s*$/.exec(text.slice(0, i));
      stack.push({ name: m ? m[1].toUpperCase() : "", arg: 0 });
    } else if (c === ")" || c === "）") stack.pop();
    else if ((c === "," || c === "，") && stack.length) stack[stack.length - 1].arg++;
  }
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i].name) return stack[i];
  return null;
}

/** 正在打的字：在 [ 裡面就是屬性，不然是字母開頭的一串 */
function wordAt(text: string, pos: number): { kind: "prop" | "word"; from: number; text: string } | null {
  const before = text.slice(0, pos);
  const open = Math.max(before.lastIndexOf("["), before.lastIndexOf("［"));
  const close = Math.max(before.lastIndexOf("]"), before.lastIndexOf("］"));
  const quotes = (before.match(/["＂“”]/g) ?? []).length;
  if (quotes % 2) return null;
  if (open > close) return { kind: "prop", from: open, text: before.slice(open + 1) };
  const m = /[A-Za-z一-鿿_][A-Za-z0-9一-鿿_.]*$/.exec(before);
  return m ? { kind: "word", from: pos - m[0].length, text: m[0] } : null;
}

type Suggest = { kind: "prop" | "fn"; name: string; note: string; insert: string; caret: number };

/** 上色：屬性、函數、文字、數字 */
function highlight(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /("[^"]*"?|“[^”]*”?|＂[^＂]*＂?)|([[［][^\]］]*[\]］]?)|([A-Za-z_][A-Za-z0-9_.]*)(?=\s*[(（])|(\d+\.?\d*%?)/g;
  let last = 0;
  for (let m; (m = re.exec(text)); ) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const cls = m[1] ? "fx-str" : m[2] ? "fx-ref" : m[3] ? (FN_HELP[m[3].toUpperCase()] ? "fx-fn" : "fx-bad") : "fx-num";
    out.push(
      <span key={m.index} className={cls}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  out.push(text.slice(last) + "\n");
  return out;
}

export function FormulaEditor({ boardId, db, prop, name, onDone }: { boardId: string; db: DatabaseItem; prop?: PropDef; name?: string; onDone(): void }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const home = { boardId: db.source?.boardId ?? boardId, dbId: db.source?.dbId ?? db.id };
  const others = db.props.filter((x) => x.id !== prop?.id);
  const [text, setText] = useState(() => (prop?.formula ? decodeFormula(prop.formula, db.props) : "="));
  const [caret, setCaret] = useState(text.length);
  const [pick, setPick] = useState(0);
  const [closed, setClosed] = useState(false);
  const [sample, setSample] = useState(0);
  const [helpQ, setHelpQ] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  /** 帶入之後游標要放的位置（畫完再放，免得被改值蓋掉） */
  const pending = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (pending.current === null) return;
    area.current?.focus();
    area.current?.setSelectionRange(pending.current, pending.current);
    pending.current = null;
  });
  const draftId = useMemo(() => prop?.id ?? `draft-${Math.random()}`, [prop?.id]);
  useLayoutEffect(() => {
    const el = area.current;
    if (el && document.activeElement !== el) {
      el.focus();
      el.setSelectionRange(text.length, text.length);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 語法
  let syntax: SyntaxErr | null = null;
  try {
    if (text.trim() && text.trim() !== "=") parse(text);
  } catch (e) {
    if (e instanceof SyntaxErr) syntax = e;
    else throw e;
  }
  const stored = encodeFormula(text, others);
  /** 還在最後面打字（例如括號還沒關）：先不標紅 */
  const typing = !!syntax && caret >= text.trimEnd().length && syntax.end >= text.trimEnd().length;

  // 自動完成
  const w = wordAt(text, caret);
  const suggestions: Suggest[] = useMemo(() => {
    if (!w || closed) return [];
    const q = w.text.trim().toLowerCase();
    const propsList: Suggest[] = [{ id: "name", name: "名稱", type: "name" as const }, ...others.map((x) => ({ id: x.id, name: x.name, type: x.type }))]
      .filter((x) => x.name.toLowerCase().includes(q))
      .map((x) => ({ kind: "prop" as const, name: x.name, note: x.type === "name" ? "卡片名稱" : (TYPE_LABEL[x.type] ?? ""), insert: `[${x.name}]`, caret: x.name.length + 2 }));
    if (w.kind === "prop") return propsList.slice(0, 8);
    if (!q) return [];
    const fns: Suggest[] = FN_NAMES.filter((n) => n.toLowerCase().startsWith(q)).map((n) => ({ kind: "fn", name: n, note: FN_HELP[n].desc, insert: `${n}()`, caret: n.length + 1 }));
    return [...fns, ...propsList].slice(0, 8);
  }, [w?.text, w?.kind, closed, others]); // eslint-disable-line react-hooks/exhaustive-deps
  const apply = (s: Suggest) => {
    if (!w) return;
    const end = w.kind === "prop" && /^[^\]］]*[\]］]/.test(text.slice(caret)) ? caret + /^[^\]］]*[\]］]/.exec(text.slice(caret))![0].length : caret;
    const next = text.slice(0, w.from) + s.insert + text.slice(end);
    const pos = w.from + s.caret;
    setText(next);
    setCaret(pos);
    setPick(0);
    pending.current = pos;
  };

  // 參數提示、說明
  const call = callAt(text, caret);
  const help = call && FN_HELP[call.name] ? { name: call.name, ...FN_HELP[call.name] } : null;
  const sig = help ? help.sig.slice(help.sig.indexOf("(") + 1, help.sig.lastIndexOf(")")).split(/,\s*/) : [];

  // 預覽
  const rows = rowsOf(snap.items[home.boardId] ?? {}, home.dbId).filter((r) => snap.cards[r.cardId]);
  const row = rows[Math.min(sample, rows.length - 1)];
  const preview = row ? previewFormula(snap, home, draftId, stored, row.cardId) : null;
  const previewProp: PropDef = { ...(prop ?? { id: draftId, name: "", type: "formula", options: [], order: 0 }) };

  const save = () => {
    if (syntax) return;
    const f = text.trim() === "=" ? "" : stored;
    if (prop) D.updateProp(store, boardId, db.id, prop.id, { formula: f });
    else D.addProp(store, boardId, db.id, name?.trim() || "公式", "formula", { formula: f });
    onDone();
  };
  useEffect(() => setPick(0), [suggestions.length]);

  const helpList = FN_NAMES.filter((n) => (!cat || FN_HELP[n].cat === cat) && (!helpQ || n.toLowerCase().includes(helpQ.toLowerCase()) || FN_HELP[n].desc.includes(helpQ)));
  const insertFn = (n: string) => {
    const el = area.current;
    const at = el ? el.selectionStart : text.length;
    const next = `${text.slice(0, at)}${n}()${text.slice(at)}`;
    setText(next);
    const pos = at + n.length + 1;
    setCaret(pos);
    pending.current = pos;
  };

  return (
    <div className="fx">
      <div className="fx-head">
        <Icon name="formula" size={16} />
        <b>{prop?.name ?? (name?.trim() || "公式")}</b>
        <span className="grow" />
        <span className="fx-keys">Esc 取消・⌘↵ 完成</span>
        <button className="btn primary small" disabled={!!syntax} onClick={save}>
          完成
        </button>
      </div>
      <div className="fx-main">
        <div className="fx-left">
          <div className={`fx-input${syntax && !typing ? " bad" : ""}`}>
            <pre className="fx-hl" aria-hidden>
              {highlight(text)}
            </pre>
            {syntax && !typing && (
              <pre className="fx-hl fx-errline" aria-hidden>
                {text.slice(0, syntax.at)}
                <span className="fx-wave">{text.slice(syntax.at, Math.max(syntax.end, syntax.at + 1)) || " "}</span>
              </pre>
            )}
            <textarea
              ref={area}
              spellCheck={false}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setCaret(e.target.selectionStart);
                setClosed(false);
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  return save();
                }
                if (suggestions.length) {
                  if (e.key === "ArrowDown") setPick((pick + 1) % suggestions.length);
                  else if (e.key === "ArrowUp") setPick((pick - 1 + suggestions.length) % suggestions.length);
                  else if (e.key === "Tab" || e.key === "Enter") apply(suggestions[pick]);
                  else if (e.key === "Escape") {
                    e.stopPropagation();
                    e.nativeEvent.stopImmediatePropagation();
                    setClosed(true);
                  } else return;
                  e.preventDefault();
                }
              }}
            />
            {suggestions.length > 0 && (
              <div className="fx-suggest">
                {suggestions.map((s, i) => (
                  <button
                    key={s.kind + s.name}
                    className={i === pick ? "on" : ""}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      apply(s);
                    }}
                  >
                    <span className={s.kind === "fn" ? "fx-fn" : "fx-ref"}>{s.kind === "fn" ? "ƒ" : "[ ]"}</span>
                    <b>{s.name}</b>
                    <small>{s.note}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
          {help ? (
            <div className="fx-sig">
              {help.name}(
              {sig.map((a, i) => (
                <Fragment key={i}>
                  {i > 0 && ", "}
                  {i === Math.min(call!.arg, sig.length - 1) ? <b>{a}</b> : a}
                </Fragment>
              ))}
              )
            </div>
          ) : (
            <div className="fx-sig muted">打 [ 選屬性，打字母找函數。寫法和 Excel 一樣。</div>
          )}
          {syntax && !typing && <div className="fx-error">{syntax.message}</div>}
          <div className="fx-preview">
            <div className="fx-preview-head">
              <span>預覽</span>
              {row ? (
                <>
                  <span className="muted">
                    第 {Math.min(sample, rows.length - 1) + 1} 張：{snap.cards[row.cardId].name || "未命名卡片"}
                  </span>
                  {rows.length > 1 && (
                    <button className="db-mini" aria-label="下一張" onClick={() => setSample((sample + 1) % rows.length)}>
                      <Icon name="chevR" size={14} />
                    </button>
                  )}
                </>
              ) : (
                <span className="muted">這個資料庫還沒有卡片</span>
              )}
            </div>
            {preview && !(syntax && typing) && (
              <div className="fx-result">
                {preview.t === "err" ? (
                  <>
                    <span className="db-err">{preview.v}</span>
                    <small>{preview.msg}</small>
                  </>
                ) : preview.t === "empty" ? (
                  <span className="muted">（空白）</span>
                ) : (
                  <CalcBody p={previewProp} c={preview} />
                )}
                <span className="grow" />
                <small className="muted">{preview.t === "num" ? "結果：數字" : preview.t === "date" ? "結果：日期" : preview.t === "bool" ? "結果：TRUE／FALSE" : preview.t === "text" ? "結果：文字" : ""}</small>
              </div>
            )}
          </div>
        </div>
        <div className="fx-help">
          {help ? (
            <>
              <div className="fx-help-name">{help.name}</div>
              <p>{help.desc}</p>
              <small>寫法</small>
              <code>{help.sig}</code>
              {help.ex && (
                <>
                  <small>例子</small>
                  <code>{help.ex}</code>
                  {help.out && <div className="muted">→ {help.out}</div>}
                </>
              )}
            </>
          ) : (
            <>
              <input className="db-field" value={helpQ} placeholder="搜尋函數" onChange={(e) => setHelpQ(e.target.value)} />
              <div className="fx-cats">
                <button className={!cat ? "on" : ""} onClick={() => setCat(null)}>
                  全部
                </button>
                {FN_CATEGORIES.map((c) => (
                  <button key={c} className={cat === c ? "on" : ""} onClick={() => setCat(cat === c ? null : c)}>
                    {c}
                  </button>
                ))}
              </div>
              <div className="fx-fnlist">
                {helpList.map((n) => (
                  <button key={n} title={FN_HELP[n].desc} onClick={() => insertFn(n)}>
                    <b>{n}</b>
                    <small>{FN_HELP[n].desc}</small>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

