// 行事曆頁（spec「行事曆」，設計圖 75–75f）：好幾個資料庫的卡片放在同一個行事曆；日、週、月三種檢視。
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as C from "../store/calendar";
import type { Cal, CalEvent } from "../store/calendar";
import { addDays, addMonths, dayOf, diffDays, monthDays, monthTitle, rowsOf, splitDate, sundayOf, weekdayOf } from "../store/database";
import { isLoose } from "../store/doc";
import { useApp, useSnapshot } from "./app-state";
import { setCal, useCalState, type CalMode } from "./calendarSettings";
import { Pop, Row, Sep, move, useReorder, type At } from "./database/Pop";
import { Icon } from "./Icon";
import { Tip } from "./Menu";
import "./calendar.css";

/** 一小時的高度 */
const PH = 48;
const SNAP = 15;
/** 全天列與月檢視一天最多幾列 */
const MAX_ROWS = 3;
const BAR_H = 22;

const today = () => dayOf(Date.now());
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
const snapMin = (m: number, free: boolean) => (free ? Math.round(m) : Math.round(m / SNAP) * SNAP);
const md = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

/** 游標下的位置：時間格的某天某分、全天列或月檢視的某天 */
type Hit = { zone: "time"; day: string; min: number } | { zone: "allday" | "month"; day: string };

function hitAt(x: number, y: number, free: boolean): Hit | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-zone]");
  if (!el) return null;
  const day = el.dataset.day!;
  const zone = el.dataset.zone as Hit["zone"];
  if (zone !== "time") return { zone, day };
  const r = el.getBoundingClientRect();
  return { zone, day, min: Math.max(0, Math.min(C.DAY_MIN - SNAP, snapMin(((y - r.top) / PH) * 60, free))) };
}

interface Drag {
  mode: "move" | "top" | "bottom";
  lead: CalEvent;
  evs: CalEvent[];
  x: number;
  y: number;
  /** 按下的那一點離開始有幾分鐘（時間格）；按下的是哪一天（長條） */
  grabMin: number;
  grabDay: string;
  moved: boolean;
  hit: Hit | null;
  free: boolean;
}

/** 正在新增、還沒取名的那一件 */
type Draft = { day: string; a?: number; b?: number; anchor?: number };

/** 拖曳中的新值；不能動的是 null */
function previewOf(ev: CalEvent, d: Drag, month: boolean): string | null {
  const h = d.hit;
  if (!h || ev.fixed) return null;
  const lead = d.lead;
  const leadTimed = C.isTimed(lead) && !C.inAllDay(lead) && !month;
  if (d.mode !== "move") {
    // 拉上下緣只改時間，留在按下去的那一天
    if (h.zone !== "time" || ev !== lead) return null;
    return d.mode === "bottom" ? C.resizeEnd(ev, d.grabDay, h.min) : C.resizeStart(ev, d.grabDay, h.min);
  }
  const first = (e: CalEvent) => C.daysOf(e).first;
  if (leadTimed && h.zone === "time") {
    const start = C.absMin(C.atMin(h.day, Math.max(-C.DAY_MIN, h.min - d.grabMin)), lead.start.slice(0, 10)) - C.minOf(lead.start);
    const delta = snapMin(start, d.free);
    if (C.isTimed(ev) && !C.inAllDay(ev)) return C.moveTimed(ev, ev.start.slice(0, 10), C.minOf(ev.start) + delta);
    return C.moveAllDay(ev, addDays(first(ev), Math.round(delta / C.DAY_MIN)));
  }
  // 以天為單位：按下的那一天換到游標下的那一天
  const by = diffDays(leadTimed ? first(lead) : d.grabDay, h.day);
  if (h.zone === "time") {
    if (ev === lead) return C.toTimed(h.day, Math.max(0, h.min));
    return C.moveAllDay(ev, addDays(first(ev), by));
  }
  if (month) return shiftKeep(ev, by);
  // 拖到全天列：拿掉時間
  return C.toAllDay(ev, addDays(first(ev), by));
}

/** 月檢視：換天，時間不變 */
function shiftKeep(ev: CalEvent, by: number): string {
  if (!C.isTimed(ev)) return C.moveAllDay(ev, addDays(ev.start.slice(0, 10), by));
  return C.moveTimed(ev, addDays(ev.start.slice(0, 10), by), C.minOf(ev.start));
}

const withValue = (ev: CalEvent, value: string): CalEvent => ({ ...ev, value, ...splitDate(value)!, end: splitDate(value)!.end });

function timeText(ev: Pick<CalEvent, "start" | "end">) {
  if (!C.isTimed(ev)) return "整天";
  const { a, b } = C.timedRange(ev);
  return ev.end ? `${C.hm(a)} – ${C.hm(b % C.DAY_MIN)}` : C.hm(a);
}

export function CalendarPage() {
  const app = useApp();
  const { store, setOpenCard, openCard, openFocus, showDatabase, layout, focusCard, focusDoc } = app;
  const snap = useSnapshot(store);
  const st = useCalState();
  const ro = store.readOnly;
  const narrow = layout === "narrow";
  const [sideOpen, setSideOpen] = useState(false);
  const cals = useCalendars();
  const [adding, setAdding] = useState<At | null>(null);
  /** 打開「加入行事曆」選單；左欄收著時先打開 */
  const openAdd = () => {
    setSideOpen(true);
    requestAnimationFrame(() => setAdding(document.querySelector(".cal-list-head .icon-btn")?.getBoundingClientRect() ?? { x: innerWidth / 2 - 160, y: 120 }));
  };
  const shown = useMemo(() => cals.filter((c) => c.on), [cals]);
  const events = useMemo(() => shown.flatMap((c) => C.eventsOf(snap, c)), [snap, shown]);
  const mode: CalMode = st.mode;
  const at = st.at ?? today();
  const now = today();
  const month = mode === "month";
  const days = useMemo(
    () => (mode === "day" ? [at] : mode === "week" ? (narrow ? [0, 1, 2].map((i) => addDays(at, i)) : [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(sundayOf(at), i))) : monthDays(at)),
    [mode, at, narrow],
  );
  const [sel, setSel] = useState<string[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [menu, setMenu] = useState<{ at: DOMRect | { x: number; y: number }; ev: CalEvent } | null>(null);
  const [more, setMore] = useState<{ at: DOMRect; day: string } | null>(null);
  const [tick, setTick] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);

  const go = (day: string, m: CalMode = mode) => setCal({ at: day, mode: m });
  const step = (dir: number) => go(mode === "day" ? addDays(at, dir) : mode === "week" ? addDays(at, dir * (narrow ? 3 : 7)) : addMonths(at, dir));
  const title = mode === "day" ? `${Number(at.slice(5, 7))} 月 ${Number(at.slice(8, 10))} 日 星期${weekdayOf(at)}` : monthTitle(month ? at : days[0]);

  // 選取的那一件被刪掉或看不到了：拿掉
  const keys = useMemo(() => new Set(events.map((e) => e.key)), [events]);
  useEffect(() => setSel((s) => (s.every((k) => keys.has(k)) ? s : s.filter((k) => keys.has(k)))), [keys]);
  // 卡片面板關掉了：取消選取
  useEffect(() => {
    if (!openCard) setSel([]);
  }, [openCard]);

  const select = (ev: CalEvent, add: boolean) => {
    setSel((s) => (add ? (s.includes(ev.key) ? s.filter((k) => k !== ev.key) : [...s, ev.key]) : [ev.key]));
    if (!add) setOpenCard(ev.cardId);
  };

  // ---------- 拖曳 ----------
  const begin = (e: React.PointerEvent, ev: CalEvent, mode: Drag["mode"]) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault(); // 拖的時候不要選到文字
    const add = e.shiftKey;
    const picked = add || sel.includes(ev.key) ? sel : [ev.key];
    select(ev, add);
    if (ro || ev.fixed || add) return;
    const h = hitAt(e.clientX, e.clientY, false);
    const evs = events.filter((x) => (picked.includes(x.key) || x.key === ev.key) && !x.fixed);
    const grabMin = h?.zone === "time" ? h.min - C.absMin(ev.start, h.day) : 0;
    setDrag({ mode, lead: ev, evs: mode === "move" ? evs : [ev], x: e.clientX, y: e.clientY, grabMin, grabDay: h?.day ?? ev.start.slice(0, 10), moved: false, hit: h, free: false });
  };

  useEffect(() => {
    if (!drag) return;
    let edge: { dir: number; t: number } | null = null;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const moved = d.moved || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3;
      const hit = hitAt(e.clientX, e.clientY, e.metaKey || e.ctrlKey) ?? d.hit;
      setDrag({ ...d, moved, hit, free: e.metaKey || e.ctrlKey });
      setPointer({ x: e.clientX, y: e.clientY });
      // 拖到左右邊緣停一下就換一段
      const main = document.querySelector(".cal-body")?.getBoundingClientRect();
      const dir = main && moved && d.mode === "move" ? (e.clientX < main.left + 24 ? -1 : e.clientX > main.right - 24 ? 1 : 0) : 0;
      if (!dir) edge = null;
      else if (!edge || edge.dir !== dir) edge = { dir, t: Date.now() };
      else if (Date.now() - edge.t > 700) {
        edge = { dir, t: Date.now() };
        stepRef.current(dir);
      }
    };
    const onUp = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d?.moved) return;
      const changes = d.evs.map((ev) => [ev, previewOf(ev, d, monthRef.current)] as const).filter((x): x is readonly [CalEvent, string] => !!x[1] && x[1] !== x[0].value);
      if (!changes.length) return;
      store.undo.stopCapturing();
      store.transact(() => changes.forEach(([ev, v]) => C.setEventValue(store, ev, v)));
      store.undo.stopCapturing();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrag(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey);
    };
  }, [!!drag]); // eslint-disable-line react-hooks/exhaustive-deps
  const [pointer, setPointer] = useState({ x: 0, y: 0 });
  const stepRef = useRef(step);
  stepRef.current = step;
  const monthRef = useRef(month);
  monthRef.current = month;

  // 拖曳中：被拖的換成新的位置，原本的位置畫虛線
  const moving = drag?.moved ? new Map(drag.evs.map((ev) => [ev.key, previewOf(ev, drag, month)] as const).filter((x): x is readonly [string, string] => !!x[1])) : null;
  const display = moving ? events.map((ev) => (moving.has(ev.key) ? { ...withValue(ev, moving.get(ev.key)!), dragging: true } : ev)) : events;
  const ghosts = moving ? events.filter((ev) => moving.has(ev.key) && moving.get(ev.key) !== ev.value) : [];
  const leadPreview = drag && moving?.get(drag.lead.key);

  // ---------- 新增 ----------
  const defaultCal = (): Cal | null => cals.find((c) => c.on && !C.fixedProp(c.prop)) ?? null;
  /** 沒有可以放的行事曆：提示先加入（清單是空的）或先勾選 */
  const noCal = () => {
    if (defaultCal()) return false;
    if (!cals.length) app.toast("先加入行事曆", { label: "加入", run: openAdd });
    else app.toast("先勾選一個可以新增的行事曆");
    return true;
  };
  const createDrag = (e: React.PointerEvent, day: string) => {
    if (e.button !== 0 || ro || drag) return;
    if (noCal()) return;
    const h = hitAt(e.clientX, e.clientY, e.metaKey || e.ctrlKey);
    if (h?.zone !== "time") return;
    e.preventDefault(); // 不讓按下去的焦點變化把名稱輸入框搶走
    setSel([]);
    setDraft({ day, a: h.min, b: h.min + C.DEFAULT_LEN, anchor: h.min });
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      moved = moved || Math.hypot(ev.clientX - sx, ev.clientY - sy) > 3;
      if (!moved) return;
      const hit = hitAt(sx, ev.clientY, ev.metaKey || ev.ctrlKey);
      if (hit?.zone !== "time") return;
      const m = hit.min;
      setDraft((d) => d && { ...d, a: Math.min(d.anchor!, m), b: Math.max(d.anchor! + SNAP, m) });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const createAllDay = (day: string) => {
    if (ro || drag || noCal()) return;
    setSel([]);
    setDraft({ day });
  };
  const commit = (name: string) => {
    const d = draft;
    setDraft(null);
    if (!d || !name.trim()) return;
    const cal = defaultCal();
    if (!cal) return;
    const value = d.a === undefined ? d.day : `${C.atMin(d.day, d.a)}/${C.atMin(d.day, d.b!)}`;
    const cardId = C.createEvent(store, cal, name, value);
    setSel([`${cal.id}:${cardId}`]);
    setOpenCard(cardId);
  };

  // ---------- 鍵盤 ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || typing(e.target) || focusCard || focusDoc || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector(".db-pop, .dialog-backdrop")) return;
      const k = e.key.toLowerCase();
      if (k === "t") go(today());
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
      else if (k === "d" || k === "w" || k === "m") go(at, k === "d" ? "day" : k === "w" ? "week" : "month");
      else if ((e.key === "Delete" || e.key === "Backspace") && sel.length && !ro) {
        C.removeEvents(store, events.filter((x) => sel.includes(x.key)));
        setSel([]);
        setOpenCard(null);
      } else if (e.key === "Escape" && sel.length) {
        setSel([]);
        setOpenCard(null);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ---------- 畫面 ----------
  const evProps = (ev: CalEvent & { dragging?: boolean }, extra = "") => ({
    className: `cal-ev c-${ev.cal.color}${sel.includes(ev.key) ? " sel" : ""}${ev.fixed ? " fixed" : ""}${ev.dragging ? " dragging" : ""}${extra}`,
    "data-key": ev.key,
    title: `${ev.name}\n${ev.cal.name}`,
    onPointerDown: (e: React.PointerEvent) => begin(e, events.find((x) => x.key === ev.key) ?? ev, "move"),
    onDoubleClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      openFocus(ev.cardId);
    },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      select(ev, false);
      setMenu({ at: { x: e.clientX, y: e.clientY }, ev });
    },
  });

  return (
    <div className={`cal-page${narrow ? " narrow" : ""}`}>
      {(!narrow || sideOpen) && (
        <aside className={`cal-side${narrow ? " over" : ""}`}>
          <MiniMonth at={at} days={month ? [] : days} onPick={(d) => (go(d), setSideOpen(false))} />
          <CalList cals={cals} ro={ro} onOpenDb={(id) => showDatabase(id)} onAdd={(r) => setAdding(r)} />
        </aside>
      )}
      <section className="cal-main">
        <header className="cal-bar">
          {narrow && (
            <button className="icon-btn" aria-label="行事曆清單" onClick={() => setSideOpen(!sideOpen)}>
              <Icon name="calendar" size={16} />
            </button>
          )}
          <h1>{title}</h1>
          <Tip label="上一段" shortcut="←">
            <button className="icon-btn" onClick={() => step(-1)}>
              <Icon name="chevL" size={16} />
            </button>
          </Tip>
          <Tip label="下一段" shortcut="→">
            <button className="icon-btn" onClick={() => step(1)}>
              <Icon name="chevR" size={16} />
            </button>
          </Tip>
          <Tip label="今天" shortcut="T">
            <button className="cal-today" onClick={() => go(today())}>
              今天
            </button>
          </Tip>
          <span className="grow" />
          <div className="cal-seg" role="tablist">
            {(["day", "week", "month"] as CalMode[]).map((m) => (
              <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "on" : ""} onClick={() => go(at, m)}>
                {{ day: "日", week: "週", month: "月" }[m]}
              </button>
            ))}
          </div>
        </header>
        {month ? (
          <MonthGrid
            at={at}
            days={days}
            events={display}
            ghosts={ghosts}
            now={now}
            draft={draft}
            evProps={evProps}
            onDay={(d) => go(d, "day")}
            onCreate={createAllDay}
            onCommit={commit}
            onMore={(at, day) => setMore({ at, day })}
          />
        ) : (
          <TimeGrid
            days={days}
            events={display}
            ghosts={ghosts}
            now={now}
            tick={tick}
            draft={draft}
            ro={ro}
            mode={mode}
            evProps={evProps}
            onBegin={begin}
            onCreateDrag={createDrag}
            onCreateAllDay={createAllDay}
            onCommit={commit}
            onMore={(at, day) => setMore({ at, day })}
          />
        )}
      </section>
      {drag?.moved && leadPreview && (
        <div className="cal-tip" style={{ left: pointer.x + 14, top: pointer.y + 14 }}>
          {(() => {
            const p = splitDate(leadPreview)!;
            return month || !C.isTimed(p) ? (C.isTimed(p) ? `${md(p.start)} ${timeText(p)}` : `${md(p.start)}${p.end ? ` – ${md(p.end)}` : ""} 整天`) : `${md(p.start)} ${timeText(p)}`;
          })()}
        </div>
      )}
      {adding && <AddCalendar at={adding} onClose={() => setAdding(null)} />}
      {menu && (
        <Pop at={menu.at} onClose={() => setMenu(null)}>
          <Row icon="card" label="打開" onClick={() => (setMenu(null), setOpenCard(menu.ev.cardId))} />
          <Row icon="expand" label="全螢幕編輯" onClick={() => (setMenu(null), openFocus(menu.ev.cardId))} />
          <Row icon="database" label="在資料庫頁打開" onClick={() => (setMenu(null), showDatabase(menu.ev.cal.db.id))} />
          {!ro && (
            <>
              <Sep />
              <Row
                icon="trash"
                danger
                label={`從「${menu.ev.cal.name}」移除`}
                onClick={() => {
                  setMenu(null);
                  C.removeEvents(store, events.filter((x) => (sel.includes(menu.ev.key) ? sel.includes(x.key) : x.key === menu.ev.key)));
                  setSel([]);
                  setOpenCard(null);
                }}
              />
            </>
          )}
        </Pop>
      )}
      {more && (
        <Pop at={more.at} onClose={() => setMore(null)} className="cal-more-pop">
          <div className="cal-more-head">
            {md(more.day)} 星期{weekdayOf(more.day)}
          </div>
          {events
            .filter((ev) => {
              const { first, last } = C.daysOf(ev);
              return first <= more.day && more.day <= last;
            })
            .sort((a, b) => a.start.localeCompare(b.start))
            .map((ev) => (
              <button key={ev.key} className={`cal-more-row c-${ev.cal.color}`} onClick={() => (setMore(null), select(ev, false))}>
                <i />
                {C.isTimed(ev) && <span className="cal-time">{C.hm(C.minOf(ev.start))}</span>}
                <span className="cal-name">{ev.name}</span>
              </button>
            ))}
        </Pop>
      )}
    </div>
  );
}

// ---------- 週與日 ----------

type EvProps = (ev: CalEvent & { dragging?: boolean }, extra?: string) => Record<string, unknown>;

function TimeGrid(p: {
  days: string[];
  events: (CalEvent & { dragging?: boolean })[];
  ghosts: CalEvent[];
  now: string;
  tick: number;
  draft: Draft | null;
  ro: boolean;
  mode: CalMode;
  evProps: EvProps;
  onBegin(e: React.PointerEvent, ev: CalEvent, mode: Drag["mode"]): void;
  onCreateDrag(e: React.PointerEvent, day: string): void;
  onCreateAllDay(day: string): void;
  onCommit(name: string): void;
  onMore(at: DOMRect, day: string): void;
}) {
  const { days, events } = p;
  const n = days.length;
  const scroll = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  // 打開時捲到早上 8 點；今天在畫面上就捲到目前時間的前一小時
  const showsToday = days.includes(p.now);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const d = new Date();
    const h = showsToday ? Math.max(0, d.getHours() - 1) : 8;
    el.scrollTop = h * PH;
  }, [p.mode, showsToday]); // eslint-disable-line react-hooks/exhaustive-deps

  const bars = C.layoutBars(events, days);
  const rows = bars.reduce((m, b) => Math.max(m, b.row + 1), 0);
  const limit = expanded ? rows : rows > MAX_ROWS ? MAX_ROWS - 1 : MAX_ROWS;
  const hidden = days.map((_, i) => bars.filter((b) => b.row >= limit && b.c0 <= i && i <= b.c1).length);
  const shownRows = Math.min(rows, limit) + (hidden.some(Boolean) ? 1 : 0);
  const pieces = C.layoutTimed(events, days);
  const ghostPieces = C.layoutTimed(p.ghosts.filter((g) => C.isTimed(g) && !C.inAllDay(g)), days);
  const ghostBars = C.layoutBars(p.ghosts, days);
  const nowMin = (() => {
    const d = new Date(p.tick);
    return d.getHours() * 60 + d.getMinutes();
  })();
  const cols = { gridTemplateColumns: `repeat(${n}, 1fr)` };

  const piece = (pc: C.Piece, ghost = false) => {
    const ev = pc.ev;
    const h = ((pc.bottom - pc.top) / 60) * PH;
    const short = h < 34;
    const startsHere = pc.top === C.timedRange(ev).a - diffDays(ev.start.slice(0, 10), days[pc.day]) * C.DAY_MIN;
    const style = { top: (pc.top / 60) * PH + 1, height: Math.max(h - 2, 14), left: `calc(${(pc.col / pc.cols) * 100}% + 2px)`, width: `calc(${100 / pc.cols}% - 4px)` };
    if (ghost) return <div key={`g${ev.key}${pc.day}`} className={`cal-ev c-${ev.cal.color} ghost`} style={style} />;
    const props = p.evProps(ev, short ? " short" : "");
    return (
      <div key={`${ev.key}${pc.day}`} {...props} style={style}>
        <span className="cal-name">{ev.name}</span>
        {startsHere && <span className="cal-time">{ev.end ? timeText(ev) : C.hm(pc.top)}</span>}
        {!p.ro && !ev.fixed && (
          <>
            {startsHere && <i className="cal-handle top" onPointerDown={(e) => p.onBegin(e, ev, "top")} />}
            <i className="cal-handle bottom" onPointerDown={(e) => p.onBegin(e, ev, "bottom")} />
          </>
        )}
      </div>
    );
  };
  const bar = (b: C.Bar, ghost = false) => {
    const style = { left: `calc(${(b.c0 / n) * 100}% + 2px)`, width: `calc(${((b.c1 - b.c0 + 1) / n) * 100}% - 4px)`, top: b.row * (BAR_H + 2) + 4 };
    const cls = `${b.cutL ? " cut-l" : ""}${b.cutR ? " cut-r" : ""}`;
    if (ghost) return <div key={`g${b.ev.key}`} className={`cal-ev bar c-${b.ev.cal.color} ghost${cls}`} style={style} />;
    return (
      <div key={b.ev.key} {...p.evProps(b.ev, ` bar${cls}`)} style={style}>
        {C.isTimed(b.ev) && <span className="cal-time">{C.hm(C.minOf(b.ev.start))}</span>}
        <span className="cal-name">{b.ev.name}</span>
      </div>
    );
  };

  return (
    <div className="cal-body">
      <div className="cal-head" style={cols}>
        {days.map((d) => (
          <div key={d} className={`cal-dh${d === p.now ? " today" : ""}`}>
            <span className="cal-wd">{weekdayOf(d)}</span>
            <span className="cal-dn">{Number(d.slice(8, 10))}</span>
          </div>
        ))}
      </div>
      <div className="cal-allday">
        <span className="cal-gutter-label">全天</span>
        <div className="cal-allday-cols" style={{ ...cols, minHeight: Math.max(1, shownRows) * (BAR_H + 2) + 8 }}>
          {days.map((d, i) => (
            <div key={d} className="cal-allday-cell" data-zone="allday" data-day={d} onClick={(e) => e.target === e.currentTarget && p.onCreateAllDay(d)}>
              {hidden[i] > 0 && (
                <button className="cal-more" style={{ top: limit * (BAR_H + 2) + 4 }} onClick={(e) => p.onMore(e.currentTarget.getBoundingClientRect(), d)}>
                  還有 {hidden[i]} 件
                </button>
              )}
              {p.draft && p.draft.a === undefined && p.draft.day === d && (
                <DraftInput className="cal-ev bar draft" style={{ top: Math.min(rows, limit) * (BAR_H + 2) + 4, left: 2, right: 2 }} onCommit={p.onCommit} />
              )}
            </div>
          ))}
          {ghostBars.map((b) => bar(b, true))}
          {bars.filter((b) => b.row < limit).map((b) => bar(b))}
        </div>
        {rows > MAX_ROWS && (
          <button className="cal-expand" onClick={() => setExpanded(!expanded)}>
            {expanded ? "收合" : "展開"}
          </button>
        )}
      </div>
      <div className="cal-scroll" ref={scroll}>
        <div className="cal-grid">
          <div className="cal-hours">
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} style={{ top: h * PH }}>
                {h ? `${h}:00` : ""}
              </span>
            ))}
          </div>
          <div className="cal-cols" style={cols}>
            {days.map((d, i) => (
              <div key={d} className="cal-col" data-zone="time" data-day={d} onPointerDown={(e) => e.target === e.currentTarget && p.onCreateDrag(e, d)}>
                {ghostPieces.filter((x) => x.day === i).map((x) => piece(x, true))}
                {pieces.filter((x) => x.day === i).map((x) => piece(x))}
                {p.draft && p.draft.a !== undefined && p.draft.day === d && (
                  <DraftInput
                    className={`cal-ev draft${p.draft.b! - p.draft.a < 45 ? " short" : ""}`}
                    style={{ top: (p.draft.a / 60) * PH + 1, height: ((p.draft.b! - p.draft.a) / 60) * PH - 2, left: 2, right: 2 }}
                    time={`${C.hm(p.draft.a)} – ${C.hm(p.draft.b!)}`}
                    onCommit={p.onCommit}
                  />
                )}
                {d === p.now && (
                  <div className="cal-now" style={{ top: (nowMin / 60) * PH }}>
                    <i />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 新增時的名稱：Enter 或點別處就建立；空著就不新增 */
function DraftInput({ className, style, time, onCommit }: { className: string; style: React.CSSProperties; time?: string; onCommit(name: string): void }) {
  const done = useRef(false);
  const finish = (v: string) => {
    if (done.current) return;
    done.current = true;
    onCommit(v);
  };
  return (
    <div className={className} style={style} onPointerDown={(e) => e.stopPropagation()}>
      <input
        autoFocus
        placeholder="名稱"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && !e.nativeEvent.isComposing) finish(e.currentTarget.value);
          else if (e.key === "Escape") finish("");
        }}
        onBlur={(e) => finish(e.currentTarget.value)}
      />
      {time && <span className="cal-time">{time}</span>}
    </div>
  );
}

// ---------- 月 ----------

function MonthGrid(p: {
  at: string;
  days: string[];
  events: (CalEvent & { dragging?: boolean })[];
  ghosts: CalEvent[];
  now: string;
  draft: Draft | null;
  evProps: EvProps;
  onDay(day: string): void;
  onCreate(day: string): void;
  onCommit(name: string): void;
  onMore(at: DOMRect, day: string): void;
}) {
  const weeks = Array.from({ length: p.days.length / 7 }, (_, i) => p.days.slice(i * 7, i * 7 + 7));
  return (
    <div className="cal-body cal-month">
      <div className="cal-mhead">
        {[..."日一二三四五六"].map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="cal-weeks" style={{ gridTemplateRows: `repeat(${weeks.length}, 1fr)` }}>
        {weeks.map((w) => {
          const bars = C.layoutBars(p.events, w, true);
          const rows = bars.reduce((m, b) => Math.max(m, b.row + 1), 0);
          const limit = rows > MAX_ROWS ? MAX_ROWS - 1 : MAX_ROWS;
          const ghosts = C.layoutBars(p.ghosts, w, true);
          return (
            <div key={w[0]} className="cal-mweek">
              {w.map((d, i) => {
                const hidden = bars.filter((b) => b.row >= limit && b.c0 <= i && i <= b.c1).length;
                return (
                  <div
                    key={d}
                    className={`cal-mday${d.slice(0, 7) !== p.at.slice(0, 7) ? " out" : ""}${d === p.now ? " today" : ""}`}
                    data-zone="month"
                    data-day={d}
                    onClick={(e) => e.target === e.currentTarget && p.onCreate(d)}
                  >
                    <button className="cal-mnum" onClick={() => p.onDay(d)}>
                      {Number(d.slice(8, 10))}
                    </button>
                    {hidden > 0 && (
                      <button className="cal-more" style={{ top: 28 + limit * (BAR_H + 2) }} onClick={(e) => p.onMore(e.currentTarget.getBoundingClientRect(), d)}>
                        還有 {hidden} 件
                      </button>
                    )}
                    {p.draft && p.draft.day === d && (
                      <DraftInput className="cal-ev bar draft" style={{ top: 28 + Math.min(rows, limit) * (BAR_H + 2), left: 2, right: 2 }} onCommit={p.onCommit} />
                    )}
                  </div>
                );
              })}
              {ghosts.map((b) => (
                <div
                  key={`g${b.ev.key}`}
                  className={`cal-ev bar c-${b.ev.cal.color} ghost`}
                  style={{ left: `calc(${(b.c0 / 7) * 100}% + 2px)`, width: `calc(${((b.c1 - b.c0 + 1) / 7) * 100}% - 4px)`, top: 28 + b.row * (BAR_H + 2) }}
                />
              ))}
              {bars
                .filter((b) => b.row < limit)
                .map((b) => {
                  const span = b.c1 > b.c0 || b.cutL || b.cutR;
                  return (
                    <div
                      key={b.ev.key}
                      {...p.evProps(b.ev, ` bar${span ? " span" : ""}${b.cutL ? " cut-l" : ""}${b.cutR ? " cut-r" : ""}`)}
                      style={{ left: `calc(${(b.c0 / 7) * 100}% + 2px)`, width: `calc(${((b.c1 - b.c0 + 1) / 7) * 100}% - 4px)`, top: 28 + b.row * (BAR_H + 2) }}
                    >
                      {C.isTimed(b.ev) && <span className="cal-time">{C.hm(C.minOf(b.ev.start))}</span>}
                      <span className="cal-name">{b.ev.name}</span>
                    </div>
                  );
                })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------- 左欄 ----------

function MiniMonth({ at, days, onPick }: { at: string; days: string[]; onPick(day: string): void }) {
  const [m, setM] = useState(at);
  useEffect(() => setM(at), [at]);
  const now = today();
  return (
    <div className="cal-mini">
      <div className="cal-mini-head">
        <span>{monthTitle(m)}</span>
        <span className="grow" />
        <button className="icon-btn" aria-label="上個月" onClick={() => setM(addMonths(m, -1))}>
          <Icon name="chevL" size={14} />
        </button>
        <button className="icon-btn" aria-label="下個月" onClick={() => setM(addMonths(m, 1))}>
          <Icon name="chevR" size={14} />
        </button>
      </div>
      <div className="cal-mini-grid">
        {[..."日一二三四五六"].map((d) => (
          <span key={d} className="wd">
            {d}
          </span>
        ))}
        {monthDays(m).map((d) => (
          <button
            key={d}
            className={`${d.slice(0, 7) !== m.slice(0, 7) ? "out" : ""}${d === now ? " today" : ""}${days.includes(d) ? " in" : ""}${days[0] === d ? " first" : ""}${days[days.length - 1] === d ? " last" : ""}`}
            onClick={() => onPick(d)}
          >
            {Number(d.slice(8, 10))}
          </button>
        ))}
      </div>
    </div>
  );
}

function CalList({ cals, ro, onOpenDb, onAdd }: { cals: Cal[]; ro: boolean; onOpenDb(id: string): void; onAdd(at: DOMRect): void }) {
  const [menu, setMenu] = useState<{ at: DOMRect; cal: Cal } | null>(null);
  const reorder = useReorder("calendar", (from, to) => setCal({ order: move(cals.map((c) => c.id), from, to) }));
  const toggle = (c: Cal) => setCal((s) => ({ off: c.on ? [...s.off, c.id] : s.off.filter((x) => x !== c.id) }));
  // 加入只改這台裝置的清單，檢視者也可以
  const add = (e: React.MouseEvent) => onAdd(e.currentTarget.getBoundingClientRect());
  return (
    <div className="cal-list">
      <div className="cal-list-head">
        <span>行事曆</span>
        <span className="grow" />
        <Tip label="加入行事曆">
          <button className="icon-btn" aria-label="加入行事曆" onClick={add}>
            <Icon name="plus" size={16} />
          </button>
        </Tip>
      </div>
      {cals.length === 0 && (
        <div className="cal-empty">
          <span>還沒有加入行事曆</span>
          <button className="cal-add" onClick={add}>
            <Icon name="plus" size={14} />
            加入行事曆
          </button>
        </div>
      )}
      {cals.map((c, i) => (
        <div key={c.id} className={`cal-item c-${c.color}${menu?.cal.id === c.id ? " open" : ""}`} {...reorder(i)}>
          <button className={`cal-check${c.on ? " on" : ""}`} role="checkbox" aria-checked={c.on} aria-label={c.name} onClick={() => toggle(c)}>
            {c.on && <Icon name="check" size={12} />}
          </button>
          <button className="cal-item-text" onClick={() => toggle(c)}>
            <span className="cal-item-name">{c.name}</span>
            <span className="cal-item-prop">
              {c.prop.name}
              {i === 0 && cals.length > 1 && !ro ? "・新增時的預設" : ""}
            </span>
          </button>
          <button className="icon-btn cal-item-more" aria-label="行事曆選項" onClick={(e) => setMenu({ at: e.currentTarget.getBoundingClientRect(), cal: c })}>
            <Icon name="more" size={16} />
          </button>
        </div>
      ))}
      {menu && (
        <Pop at={menu.at} onClose={() => setMenu(null)} className="cal-menu">
          <div className="cal-pop-label">顏色</div>
          <div className="cal-colors">
            {C.CAL_COLORS.map((k) => (
              <button key={k} className={`c-${k}${menu.cal.color === k ? " on" : ""}`} aria-label={k} onClick={() => setCal((s) => ({ color: { ...s.color, [menu.cal.id]: k } }))}>
                <i />
              </button>
            ))}
          </div>
          <Sep />
          <div className="cal-pop-label">用哪個日期</div>
          {C.dateChoices(menu.cal.db).map((pr) => (
            <Row
              key={pr.id}
              label={pr.name}
              note={C.fixedProp(pr) ? "只能看" : undefined}
              on={menu.cal.prop.id === pr.id}
              onClick={() => setCal((s) => ({ prop: { ...s.prop, [menu.cal.id]: pr.id } }))}
            />
          ))}
          <Sep />
          <Row
            icon="eye"
            label="只顯示這個"
            onClick={() => {
              setMenu(null);
              setCal({ off: cals.filter((c) => c.id !== menu.cal.id).map((c) => c.id) });
            }}
          />
          <Row
            icon="check"
            label="設成新增時的預設"
            disabled={cals[0]?.id === menu.cal.id}
            onClick={() => {
              setMenu(null);
              setCal({ order: [menu.cal.id, ...cals.map((c) => c.id).filter((x) => x !== menu.cal.id)] });
            }}
          />
          <Row icon="database" label="在資料庫頁打開" onClick={() => (setMenu(null), onOpenDb(menu.cal.id))} />
          <Sep />
          <Row
            icon="minus"
            label="從行事曆移除"
            onClick={() => {
              setMenu(null);
              setCal((s) => C.removeCalendar(s, menu.cal.id));
            }}
          />
        </Pop>
      )}
    </div>
  );
}

// ---------- 卡片面板 ----------

/** 卡片面板最上面的「行事曆」：在哪個資料庫，可以換到別的行事曆（設計圖 75c、75d） */
export function CalendarRow({ cardId }: { cardId: string }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const [pop, setPop] = useState<DOMRect | null>(null);
  const cals = useCalendars();
  const mine = cals.filter((c) => rowsOf(snap.items[c.boardId] ?? {}, c.db.id).some((r) => r.cardId === cardId));
  const cur = mine.find((c) => c.on) ?? mine[0];
  if (!cur) return null;
  const ev = C.eventsOf(snap, cur).find((e) => e.cardId === cardId);
  const can = !store.readOnly && !!ev && !ev.fixed;
  return (
    <div className="cal-row">
      <span className="cal-row-label">行事曆</span>
      <button className={`cal-row-chip c-${cur.color}`} disabled={!can} onClick={(e) => setPop(e.currentTarget.getBoundingClientRect())}>
        <i />
        {cur.name}
        {can && <Icon name="chevD" size={14} />}
      </button>
      {pop && ev && (
        <Pop at={pop} onClose={() => setPop(null)}>
          <div className="cal-pop-label">放進哪個行事曆</div>
          {cals
            .filter((c) => c.on && !C.fixedProp(c.prop))
            .map((c) => (
              <Fragment key={c.id}>
                <Row
                  label={
                    <span className={`cal-pick c-${c.color}`}>
                      <i />
                      {c.name}
                    </span>
                  }
                  on={c.id === cur.id}
                  onClick={() => {
                    setPop(null);
                    C.switchCalendar(store, ev, c);
                  }}
                />
              </Fragment>
            ))}
        </Pop>
      )}
    </div>
  );
}

/** 左側欄「行事曆」的數字：今天有幾件 */
export function useTodayCount(): number {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const cals = useCalendars();
  return useMemo(() => {
    const d = today();
    return cals
      .filter((c) => c.on)
      .flatMap((c) => C.eventsOf(snap, c))
      .filter((e) => {
        const { first, last } = C.daysOf(e);
        return first <= d && d <= last;
      }).length;
  }, [snap, cals]);
}

/**
 * 左欄清單裡的行事曆。改版前存的設定先搬成「已加入」；加入以後沒有日期屬性的拿掉（spec「由使用者加入行事曆」）
 */
export function useCalendars(): Cal[] {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const st = useCalState();
  useEffect(() => {
    if (!st.added) return setCal((s) => (s.added ? {} : C.migrateAdded(store, s)));
    const lost = C.lostDate(store, st);
    if (lost.length) setCal((s) => ({ added: (s.added ?? []).filter((id) => !lost.includes(id)) }));
  }, [store, snap, st]);
  return useMemo(() => (st.added ? C.calendarsOf(store, st) : []), [store, snap, st]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** 「加入行事曆」選單（設計圖 75g）：有日期屬性的資料庫；已加入的打勾變灰。選了不關 */
function AddCalendar({ at, onClose }: { at: At; onClose(): void }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const st = useCalState();
  const [q, setQ] = useState("");
  const list = useMemo(
    () =>
      C.addable(store).map(({ boardId, db }) => {
        const dates = db.props.filter((p) => p.type === "date");
        return {
          id: db.id,
          name: db.title || "未命名資料庫",
          where: isLoose(boardId) ? "資料庫頁" : snap.boards[boardId]?.title || "未命名白板",
          dates: dates.length > 1 ? `${dates[0].name} 等 ${dates.length} 個` : dates[0].name,
        };
      }),
    [store, snap],
  );
  const key = q.trim().toLowerCase();
  const rows = list.filter((x) => `${x.name} ${x.where}`.toLowerCase().includes(key));
  const added = st.added ?? [];
  return (
    <Pop at={at} onClose={onClose} className="cal-add-pop">
      <div className="cal-pop-label">加入行事曆</div>
      <label className="cal-add-search">
        <Icon name="search" size={14} />
        <input autoFocus placeholder="搜尋資料庫" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {!list.length ? (
        <div className="cal-add-none">
          沒有含日期屬性的資料庫
          <span>在資料庫加一個日期屬性就能放進行事曆</span>
        </div>
      ) : !rows.length ? (
        <div className="cal-add-none">沒有符合的資料庫</div>
      ) : (
        rows.map((x) => {
          const on = added.includes(x.id);
          return (
            <button key={x.id} className={`cal-add-row${on ? " on" : ""}`} disabled={on} onClick={() => setCal((s) => C.addCalendar(s, x.id))}>
              <Icon name="database" size={16} />
              <span className="cal-add-text">
                <span className="cal-add-name">{x.name}</span>
                <span className="cal-add-where">{x.where}</span>
              </span>
              <span className="cal-add-dates">{x.dates}</span>
              {on && <Icon name="check" size={16} className="cal-add-check" />}
            </button>
          );
        })
      )}
    </Pop>
  );
}
