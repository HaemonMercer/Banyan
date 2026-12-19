// 資料庫的清單、圖庫、日曆、時間軸（spec「更多檢視」，設計圖 37–37c）。
import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import * as D from "../../store/dbActions";
import { addDays, addMonths, dateProp, dateValue, dayOf, dayValue, diffDays, endProp, formatTime, isAuto, monthDays, monthTitle, propOf, sameEnd, shiftDate, splitDate, sundayOf, timeOf, valueOf, visibleProps, withDays, type Lane } from "../../store/database";
import type { CardItem, DbView, PropDef } from "../../store/model";
import { useApp } from "../app-state";
import { Aka } from "../Aka";
import { Icon } from "../Icon";
import { useHost } from "./host";
import { setAnchor, setFolded, useLocal } from "./local";
import { Row } from "./Pop";
import { LineInput, Tag, ValueView } from "./props";
import { AddButton, MoreRows, own, PAGE, rowClass, type BodyProps } from "./shared";
import { CalcStrip } from "./Footer";

const today = () => dayOf(Date.now());

/** 名字；剛新增時是輸入框 */
function Name({ p, row, className }: { p: BodyProps; row: CardItem; className: string }) {
  const card = p.cards[row.cardId];
  if (p.edit?.item === row.id)
    return (
      <LineInput
        className={className}
        value={card.name}
        placeholder="未命名卡片"
        onDone={(v) => {
          p.commitName(row, v);
          p.setEdit(null);
        }}
      />
    );
  return (
    <span className={`${className} db-text${card.name ? "" : " empty"}`}>
      {card.name || "未命名卡片"}
      <Aka card={card} query={p.query} />
    </span>
  );
}

/** 一張卡片：點選取、拖曳、雙擊打開、右鍵選單 */
function useCard(p: BodyProps) {
  const host = useHost();
  const { setOpenCard } = useApp();
  return (row: CardItem, base: string) => ({
    className: rowClass(base, host, row.id),
    "data-item": row.id,
    "data-card": row.cardId,
    onPointerDown: (e: React.PointerEvent) => p.edit?.item !== row.id && host.innerDown(e, p.db.id, row.id),
    onDoubleClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      if (p.edit?.item !== row.id) setOpenCard(row.cardId);
    },
    onContextMenu: (e: React.MouseEvent) => p.cardMenu(e, row),
  });
}

const shownProps = (p: BodyProps, props: PropDef[], row: CardItem) => {
  const card = p.cards[row.cardId];
  return props.filter((x) => x.id !== p.group?.id && (x.type === "check" || valueOf(card, x) !== undefined));
};

/** 每一段；沒有分組就只有一段、沒有標題 */
function Segments({ p, className, children }: { p: BodyProps; className: string; children(lane: Lane): ReactNode }) {
  const host = useHost();
  const folded = useLocal(p.db.id).folded?.[p.view.id] ?? [];
  return (
    <div className={className}>
      {p.lanes.map((l) => {
        const here = host.drop?.dbId === p.db.id && host.drop.lane === l.key && !host.drop.line;
        const shut = !!p.group && folded.includes(l.key);
        return (
          <div key={l.key} className={`db-seg${here ? " drop" : ""}`} data-lane={l.key}>
            {p.group && (
              <div className="db-seg-head">
                <button className="db-mini" aria-label={shut ? "展開" : "收合"} {...own} onClick={() => setFolded(p.db.id, p.view.id, l.key, !shut)}>
                  <Icon name={shut ? "chevR" : "chevD"} size={16} />
                </button>
                {l.option ? <Tag option={l.option} /> : <span className="db-lane-name">{l.label}</span>}
                <span className="db-count">{l.rows.length}</span>
              </div>
            )}
            {!shut && children(l)}
          </div>
        );
      })}
    </div>
  );
}

const page = (p: BodyProps, l: Lane) => l.rows.slice(0, p.more[l.key] ?? PAGE[p.view.kind]);

// ---------- 清單 ----------

export function ListView({ p }: { p: BodyProps }) {
  const item = useCard(p);
  const props = visibleProps(p.db, p.view);
  return (
    <Segments p={p} className="db-listv">
      {(l) => (
        <>
          <div data-list="">
            {page(p, l).map((r) => (
              <div key={r.id} {...item(r, "db-list-row")}>
                <Icon name="card" size={16} />
                <Name p={p} row={r} className="db-list-name" />
                {shownProps(p, props, r).map((x) => (
                  <ValueView key={x.id} p={x} card={p.cards[r.cardId]} max={3} />
                ))}
              </div>
            ))}
          </div>
          <MoreRows p={p} lane={l} />
          <AddButton onClick={() => p.add(l)} />
          <CalcStrip p={p} lane={l} dir="row" />
        </>
      )}
    </Segments>
  );
}

// ---------- 圖庫 ----------

export function GalleryView({ p }: { p: BodyProps }) {
  const item = useCard(p);
  const props = visibleProps(p.db, p.view);
  return (
    <Segments p={p} className="db-galleryv">
      {(l) => (
        <>
          <div className="db-tiles" data-list="">
            {page(p, l).map((r) => {
              const shown = shownProps(p, props, r);
              return (
                <div key={r.id} {...item(r, "db-card db-tile")}>
                  <div className="db-tile-body">{p.cards[r.cardId].rest}</div>
                  <Name p={p} row={r} className="db-tile-name" />
                  {shown.length > 0 && (
                    <div className="db-card-props">
                      {shown.map((x) => (
                        <ValueView key={x.id} p={x} card={p.cards[r.cardId]} max={3} />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            <button className="db-tile-add" aria-label="新增卡片" {...own} onClick={() => p.add(l)}>
              <Icon name="plus" size={16} />
            </button>
          </div>
          <MoreRows p={p} lane={l} />
          <CalcStrip p={p} lane={l} dir="row" />
        </>
      )}
    </Segments>
  );
}

// ---------- 日曆 ----------

function DateNav({ title, p, step, children }: { title: string; p: BodyProps; step(dir: 1 | -1): string; children?: ReactNode }) {
  const go = (day: string | null) => setAnchor(p.db.id, p.view.id, day);
  return (
    <div className="db-nav">
      <b>{title}</b>
      <span className="grow" />
      {children}
      <button className="db-today" {...own} onClick={() => go(null)}>
        今天
      </button>
      <button className="icon-btn" aria-label="往前" {...own} onClick={() => go(step(-1))}>
        <Icon name="chevL" size={16} />
      </button>
      <button className="icon-btn" aria-label="往後" {...own} onClick={() => go(step(1))}>
        <Icon name="chevR" size={16} />
      </button>
    </div>
  );
}

/** 一天放幾張 */
const PER_DAY = 3;

export function CalendarView({ p }: { p: BodyProps }) {
  const { setOpenCard } = useApp();
  const host = useHost();
  const item = useCard(p);
  const at = useLocal(p.db.id).at?.[p.view.id] ?? today();
  const prop = dateProp(p.db, p.view);
  const fixed = !prop || isAuto(prop.type);
  const color = propOf(p.db, p.view.colorBy ?? null);
  const lane = p.lanes[0];
  // 每一天有哪些卡片；跨好幾天的每一天都放，畫成長條。長條先，其他照開始（同一天照時間）排
  const byDay = new Map<string, CardItem[]>();
  const info = new Map<string, { start: string; first: string; last: string; time?: string }>();
  for (const r of lane?.rows ?? []) {
    const parts = splitDate(dateValue(p.cards[r.cardId], prop));
    if (!parts) {
      byDay.set("", [...(byDay.get("") ?? []), r]);
      continue;
    }
    const first = parts.start.slice(0, 10);
    const last = parts.end && parts.end.slice(0, 10) > first ? parts.end.slice(0, 10) : first;
    info.set(r.id, { start: parts.start, first, last, time: timeOf(parts.start) });
    const n = Math.min(diffDays(first, last), 62);
    for (let i = 0; i <= n; i++) {
      const d = addDays(first, i);
      byDay.set(d, [...(byDay.get(d) ?? []), r]);
    }
  }
  const spans = (r: CardItem) => info.get(r.id)!.first !== info.get(r.id)!.last;
  for (const [d, list] of byDay)
    if (d) list.sort((a, b) => Number(spans(b)) - Number(spans(a)) || info.get(a.id)!.start.localeCompare(info.get(b.id)!.start) || a.id.localeCompare(b.id));
  const drop = host.drop?.dbId === p.db.id ? host.drop.day : undefined;
  const chip = (r: CardItem, day = "") => {
    const o = color?.type === "select" ? color.options.find((x) => x.id === valueOf(p.cards[r.cardId], color)) : undefined;
    const f = info.get(r.id);
    const span = !!day && !!f && f.first !== f.last;
    // 長條：每週第一格和開始那天寫名字，其他格只畫底色
    const cls = span ? ` span${day === f.first ? " head" : day === f.last ? " tail" : " mid"}${day !== f.first && day !== sundayOf(day) ? " hide" : ""}` : "";
    const a = item(r, `db-card db-chip${cls}`);
    return (
      <div key={r.id} {...a}>
        {o && <i className={`c-${o.color}`} />}
        {f?.time && (!span || day === f.first) && <span className="db-chip-time">{formatTime(f.time, prop?.hour12)}</span>}
        <Name p={p} row={r} className="db-chip-name" />
      </div>
    );
  };
  const addOn = (day: string) => p.add({ ...(lane ?? { key: "", label: "" }), rows: byDay.get(day) ?? [] }, day);
  const none = { key: "", label: "", rows: byDay.get("") ?? [] };
  const now = today();
  return (
    <div className="db-cal">
      <DateNav title={monthTitle(at)} p={p} step={(dir) => addMonths(at, dir)} />
      <div className="db-week">
        {[..."日一二三四五六"].map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="db-month">
        {monthDays(at).map((day) => {
          const all = byDay.get(day) ?? [];
          const list = all.slice(0, PER_DAY);
          const edited = all.find((r) => r.id === p.edit?.item);
          if (edited && !list.includes(edited)) list[PER_DAY - 1] = edited;
          const left = all.length - list.length;
          return (
            <div
              key={day}
              data-day={fixed ? undefined : day}
              className={`db-day${day.slice(0, 7) !== at.slice(0, 7) ? " out" : ""}${day === now ? " now" : ""}${drop === day ? " drop" : ""}`}
            >
              <div className="db-day-head">
                {!fixed && (
                  <button className="db-mini" aria-label="新增卡片" {...own} onClick={() => addOn(day)}>
                    <Icon name="plus" size={16} />
                  </button>
                )}
                <span className="grow" />
                <span className="db-day-num">{Number(day.slice(8))}</span>
              </div>
              {list.map((r) => chip(r, day))}
              {left > 0 && (
                <button
                  className="db-day-more"
                  {...own}
                  onClick={(e) =>
                    p.open(`day${day}`, e.currentTarget, (done) => (
                      <>
                        {all.map((r) => (
                          <Row key={r.id} icon="card" label={p.cards[r.cardId]?.name || "未命名卡片"} onClick={() => (done(), setOpenCard(r.cardId))} />
                        ))}
                      </>
                    ))
                  }
                >
                  還有 {left} 張
                </button>
              )}
            </div>
          );
        })}
      </div>
      {none.rows.length > 0 && (
        <div className={`db-undated${drop === "" ? " drop" : ""}`} data-day={fixed ? undefined : ""}>
          <div className="db-undated-head">
            沒有日期 <span className="db-count">{none.rows.length}</span>
          </div>
          <div className="db-undated-list">
            {none.rows.slice(0, p.more[""] ?? PAGE.calendar).map((r) => chip(r))}
            {!fixed && <AddButton onClick={() => addOn("")} />}
          </div>
          <MoreRows p={p} lane={none} />
        </div>
      )}
    </div>
  );
}

// ---------- 時間軸 ----------

type Scale = NonNullable<DbView["scale"]>;
/** 看幾天、標幾天一格、按一次移幾天 */
const SCALES: Record<Scale, { name: string; days: number; mark: number; step: number }> = {
  week: { name: "週", days: 14, mark: 1, step: 7 },
  month: { name: "月", days: 35, mark: 7, step: 28 },
  quarter: { name: "季", days: 91, mark: 7, step: 91 },
};

export function TimelineView({ p }: { p: BodyProps }) {
  const item = useCard(p);
  const at = useLocal(p.db.id).at?.[p.view.id] ?? today();
  const scale = p.view.scale ?? "month";
  const { days, mark, step } = SCALES[scale];
  const from = sundayOf(at);
  const now = diffDays(from, today());
  const marks = Array.from({ length: days / mark }, (_, i) => addDays(from, i * mark));
  const label = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  return (
    <div className="db-time" style={{ "--marks": days / mark } as CSSProperties}>
      <DateNav title={monthTitle(at)} p={p} step={(dir) => addDays(at, dir * step)}>
        <span className="db-scale">
          {(Object.keys(SCALES) as Scale[]).map((k) => (
            <button key={k} className={k === scale ? "on" : ""} {...own} onClick={() => k !== scale && p.update({ scale: k })}>
              {SCALES[k].name}
            </button>
          ))}
        </span>
      </DateNav>
      <div className="db-time-body">
        <div className="db-time-row db-time-head">
          <div />
          <div className="db-track" data-start={from} data-days={days}>
            {marks.map((d) => (
              <span key={d}>{label(d)}</span>
            ))}
          </div>
        </div>
        <Segments p={p} className="">
          {(l) => (
            <>
              <div data-list="">
                {page(p, l).map((r) => (
                  <div key={r.id} {...item(r, "db-time-row db-row-item")}>
                    <div className="db-time-name">
                      <Name p={p} row={r} className="db-list-name" />
                    </div>
                    <Track p={p} row={r} from={from} days={days} color={l.option?.color ?? "blue"} />
                  </div>
                ))}
              </div>
              <MoreRows p={p} lane={l} />
              <AddButton onClick={() => p.add(l)} />
              <CalcStrip p={p} lane={l} dir="row" />
            </>
          )}
        </Segments>
        {now >= 0 && now < days && (
          <div className="db-now">
            <i style={{ left: `${((now + 0.5) / days) * 100}%` }} />
          </div>
        )}
      </div>
    </div>
  );
}

type Grab = "move" | "left" | "right";

function Track({ p, row, from, days, color }: { p: BodyProps; row: CardItem; from: string; days: number; color: string }) {
  const { store } = useApp();
  const host = useHost();
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ grab: Grab; x: number; by: number } | null>(null);
  const card = p.cards[row.cardId];
  const sp = dateProp(p.db, p.view);
  const same = sameEnd(p.db, p.view);
  const ep = same ? undefined : endProp(p.db, p.view);
  const full = dateValue(card, sp);
  const start = dayValue(card, sp);
  // 結束：同一個屬性的結束，或另一個日期屬性的開始
  const endFull = same ? undefined : dateValue(card, ep);
  const endVal = same ? splitDate(full)?.end?.slice(0, 10) : dayValue(card, ep);
  const dayW = () => (ref.current?.getBoundingClientRect().width ?? days) / days;

  if (!start)
    return (
      <div
        ref={ref}
        className="db-track db-track-empty"
        {...own}
        onClick={(e) => {
          if (!sp) return;
          p.freeze();
          D.setValue(store, [row.cardId], sp.id, addDays(from, Math.max(0, Math.min(days - 1, Math.floor((e.clientX - ref.current!.getBoundingClientRect().left) / dayW())))));
        }}
      />
    );

  const end = endVal && endVal >= start ? endVal : start;
  /** 拖過以後的頭尾 */
  const moved = (d: typeof drag): [string, string] => {
    if (!d) return [start, end];
    if (d.grab === "right") return [start, [start, addDays(end, d.by)].sort()[1]];
    if (d.grab === "left" && endVal && endVal >= start) return [[end, addDays(start, d.by)].sort()[0], end];
    return [addDays(start, d.by), addDays(end, d.by)];
  };
  const [a, b] = moved(drag);
  const i = diffDays(from, a);
  const j = diffDays(from, b) + 1;
  const seen = j > 0 && i < days;
  const x0 = Math.max(0, i);
  const x1 = Math.min(days, j);

  const finish = () => {
    const d = drag;
    setDrag(null);
    if (!d || !sp) return;
    if (!d.by) return host.select([row.id]);
    const [s, e] = moved(d);
    p.freeze();
    // 時間不變，只換天
    if (same) return D.setValues(store, row.cardId, { [sp.id]: d.grab === "move" ? shiftDate(full!, d.by) : withDays(full, s, e) });
    if (d.grab === "right") D.setEnd(store, p.boardId, p.db.id, p.view.id, row.cardId, e);
    else
      D.setValues(store, row.cardId, {
        [sp.id]: d.grab === "move" ? shiftDate(full!, d.by) : withDays(full, s, splitDate(full)?.end?.slice(0, 10)),
        ...(d.grab === "move" && ep && endFull ? { [ep.id]: shiftDate(endFull, d.by) } : {}),
      });
  };

  return (
    <div ref={ref} className="db-track">
      {seen && (
        <div
          className={`db-bar c-${color}${i < 0 ? " cut-l" : ""}${j > days ? " cut-r" : ""}${drag ? " on" : ""}`}
          style={{ left: `${(x0 / days) * 100}%`, width: `${((x1 - x0) / days) * 100}%` }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag({ grab: ((e.target as HTMLElement).dataset.grab as Grab) ?? "move", x: e.clientX, by: 0 });
          }}
          onPointerMove={(e) => {
            if (!drag) return;
            e.stopPropagation();
            const by = Math.round((e.clientX - drag.x) / dayW());
            if (by !== drag.by) setDrag({ ...drag, by });
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            finish();
          }}
          onPointerCancel={() => setDrag(null)}
        >
          <span>{card.name || "未命名卡片"}</span>
          {i >= 0 && <i data-grab="left" />}
          {j <= days && <i data-grab="right" />}
        </div>
      )}
    </div>
  );
}
