// 日期選單（spec「選日期的方式」，設計圖 65、65c、65e）：輸入框、快速選、月曆（可以跳到年、月）、清除。
import { useEffect, useRef, useState } from "react";
import { addDays, addMonths, dayOf, formatDay, formatTime, inputDay, joinDate, monthDays, parseDay, parseTime, splitDate, sundayOf, timeOf } from "../../store/database";
import type { PropDef } from "../../store/model";
import { Icon } from "../Icon";
import { Pop } from "./Pop";
import type { Dir } from "./props";
import "./dateTime.css";

type Fmt = Pick<PropDef, "dateFormat" | "weekday" | "hour12"> | undefined;
type Layer = "day" | "month" | "year";

const MONTHS = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
const WEEK = "日一二三四五六";
const first = (day: string) => `${day.slice(0, 7)}-01`;
const withYear = (day: string, y: number) => `${String(y).padStart(4, "0")}${day.slice(4)}`;

/** 下一個整點，加 n 小時（最晚 23 點） */
const nextHour = (n = 0) => `${String(Math.min(23, new Date().getHours() + 1 + n)).padStart(2, "0")}:00`;
const plusHour = (t: string) => `${String(Math.min(23, Number(t.slice(0, 2)) + 1)).padStart(2, "0")}:${t.slice(3)}`;

export function DatePicker(p: {
  value: string | undefined;
  fmt: Fmt;
  /** 有「結束日期」開關 */
  end?: boolean;
  /** 有「包含時間」開關 */
  time?: boolean;
  /** 時間軸的開始與結束：中間連成淡藍色 */
  range?: [string | undefined, string | undefined];
  /** 填上並關掉；undefined 是清除 */
  onPick(v: string | undefined, dir: Dir): void;
  /** Esc：不改，關掉 */
  onCancel(): void;
  /** 打的字看得懂時的值（點外面時用） */
  onDraft?(v: string | null): void;
}) {
  const today = dayOf(Date.now());
  const init = splitDate(p.value);
  const h12 = p.fmt?.hour12;
  const [hasEnd, setHasEnd] = useState(!!init?.end);
  const [hasTime, setHasTime] = useState(!!(init && timeOf(init.start)));
  /** 開始、結束的日期與時間的字 */
  const [texts, setTexts] = useState<[string, string]>([init ? inputDay(init.start.slice(0, 10), p.fmt) : "", init?.end ? inputDay(init.end.slice(0, 10), p.fmt) : ""]);
  const [times, setTimes] = useState<[string, string]>(() => {
    const t = (x?: string) => (x && timeOf(x) ? formatTime(timeOf(x)!, h12) : "");
    return [t(init?.start), t(init?.end)];
  });
  /** 正在填哪一列（開始、結束） */
  const [row, setRow] = useState<0 | 1>(0);
  const dayAt = (i: number) => (texts[i].trim() ? parseDay(texts[i], p.fmt, today) : null);
  const timeAt = (i: number) => (hasTime ? parseTime(times[i]) : null);
  const text = texts[row];
  const setText = (v: string, i: number = row) => setTexts((x) => (i === 0 ? [v, x[1]] : [x[0], v]));
  const setTime = (v: string, i: number) => setTimes((x) => (i === 0 ? [v, x[1]] : [x[0], v]));
  const parsed = dayAt(row);
  const bad = !!text.trim() && !parsed;
  /** 兩個開關都關著：和原本一樣，點一天就填上並關掉 */
  const simple = !hasEnd && !hasTime;
  /** 現在填的值：undefined 是空的，null 是有看不懂的 */
  const value: string | null | undefined = (() => {
    if (!texts[0].trim()) return undefined;
    const d0 = dayAt(0);
    if (!d0) return null;
    if (hasTime && !timeAt(0)) return null;
    const start = hasTime ? `${d0}T${timeAt(0)}` : d0;
    if (!hasEnd || !texts[1].trim()) return start;
    const d1 = dayAt(1);
    if (!d1 || (hasTime && !timeAt(1))) return null;
    return joinDate(start, hasTime ? `${d1}T${timeAt(1)}` : d1);
  })();
  const [month, setMonth] = useState(first(init?.start ?? today));
  const [layer, setLayer] = useState<Layer>("day");
  const [yearStart, setYearStart] = useState(Number(month.slice(0, 4)) - 7);
  /** 鍵盤移動中的那一格：日子那一層是日期，月份那一層是月（1–12），年那一層是年 */
  const [cursor, setCursor] = useState<string | number | null>(null);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const focus = (i: number) => inputs.current[i]?.focus();

  // 點外面時要填上的值
  useEffect(() => {
    p.onDraft?.(value ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  // 打字時月曆跟著跳到那一天
  useEffect(() => {
    if (parsed) setMonth(first(parsed));
  }, [parsed]);

  // Esc：年、月那一層回上一層；日子那一層關掉。要比外面的 Pop 先收到
  const state = useRef({ layer, cancel: p.onCancel });
  state.current = { layer, cancel: p.onCancel };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const l = state.current.layer;
      if (l === "day") state.current.cancel();
      else {
        setLayer(l === "year" ? "month" : "day");
        setCursor(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const pick = (v: string | undefined, dir: Dir = null) => p.onPick(v, dir);
  /** 選了一天：開關都關著就填上並關掉；不然填進正在填的那一列，填完開始換到結束 */
  const choose = (d: string) => {
    if (simple) return pick(d);
    setText(inputDay(d, p.fmt));
    setCursor(null);
    if (row === 0 && hasEnd) {
      setRow(1);
      if (!texts[1].trim() || (dayAt(1) ?? "") < d) setText(inputDay(d, p.fmt), 1);
      focus(1);
    } else focus(row);
  };
  const toggleEnd = () => {
    if (hasEnd) {
      setHasEnd(false);
      setText("", 1);
      setTime("", 1);
      setRow(0);
      return focus(0);
    }
    setHasEnd(true);
    setText(texts[1] || texts[0] || inputDay(today, p.fmt), 1);
    if (hasTime) setTime(times[1] || formatTime(plusHour(timeAt(0) ?? nextHour()), h12), 1);
    if (!texts[0].trim()) setText(inputDay(today, p.fmt), 0);
    setRow(1);
    setTimeout(() => focus(1));
  };
  const toggleTime = () => {
    if (hasTime) {
      setHasTime(false);
      setTimes(["", ""]);
      return focus(row);
    }
    setHasTime(true);
    const t0 = parseTime(times[0]) ?? nextHour();
    setTimes([formatTime(t0, h12), hasEnd ? formatTime(parseTime(times[1]) ?? plusHour(t0), h12) : ""]);
    if (!texts[0].trim()) setText(inputDay(today, p.fmt), 0);
  };
  /** Enter：填上並關掉 */
  const done = (dir: Dir) => {
    if (value === null) return;
    if (value === undefined) return pick(undefined, dir);
    pick(value, dir);
  };
  const showDay = (day: string) => setMonth(first(day));
  const toLayer = (l: Layer) => {
    setLayer(l);
    setCursor(null);
    if (l === "year") setYearStart(Number(month.slice(0, 4)) - 7);
    focus(row);
  };
  const step = (n: number) => {
    if (layer === "day") setMonth(addMonths(month, n));
    else if (layer === "month") setMonth(withYear(month, Number(month.slice(0, 4)) + n));
    else setYearStart(yearStart + 12 * n);
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const k = e.key;
    const arrows: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: layer === "day" ? -7 : -3, ArrowDown: layer === "day" ? 7 : 3 };
    if (k === "Tab" && !simple) return;
    if (k === "Enter" || k === "Tab") {
      e.preventDefault();
      const dir: Dir = k === "Enter" ? "down" : "right";
      if (cursor !== null && layer === "day") return simple ? pick(cursor as string, dir) : choose(cursor as string);
      if (cursor !== null && layer === "month") return (setMonth(`${month.slice(0, 5)}${String(cursor).padStart(2, "0")}-01`), toLayer("day"));
      if (cursor !== null && layer === "year") return (setMonth(withYear(month, cursor as number)), toLayer("month"));
      if (simple) {
        if (!text.trim()) return pick(undefined, dir);
        if (parsed) pick(parsed, dir);
        return;
      }
      return done(dir);
    }
    if (k in arrows) {
      e.preventDefault();
      if (cursor === null) {
        if (k !== "ArrowDown" && k !== "ArrowUp") return;
        if (layer === "day") {
          const start = parsed ?? today;
          setCursor(start.slice(0, 7) === month.slice(0, 7) ? start : month);
        } else setCursor(layer === "month" ? Number(month.slice(5, 7)) : Number(month.slice(0, 4)));
        return;
      }
      if (layer === "day") {
        const next = addDays(cursor as string, arrows[k]);
        setCursor(next);
        showDay(next);
      } else if (layer === "month") setCursor(Math.min(12, Math.max(1, (cursor as number) + arrows[k])));
      else {
        const y = (cursor as number) + arrows[k];
        setCursor(y);
        if (y < yearStart) setYearStart(yearStart - 12);
        if (y >= yearStart + 12) setYearStart(yearStart + 12);
      }
      return;
    }
    if (cursor !== null && layer === "day" && (k === "PageUp" || k === "PageDown" || k === "Home" || k === "End")) {
      e.preventDefault();
      const c = cursor as string;
      const next = k === "PageUp" ? addMonths(c, -1).slice(0, 8) + c.slice(8) : k === "PageDown" ? addMonths(c, 1).slice(0, 8) + c.slice(8) : k === "Home" ? sundayOf(c) : addDays(sundayOf(c), 6);
      const fixed = addDays(next, 0) === next ? next : addDays(addMonths(next, 1), -1);
      setCursor(fixed);
      showDay(fixed);
    }
  };

  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const quick: [string, string][] = [
    ["今天", today],
    ["明天", addDays(today, 1)],
    ["下週一", addDays(sundayOf(today), 8)],
  ];
  const ends = [dayAt(0), hasEnd ? dayAt(1) : null].filter((x): x is string => !!x).sort();
  const [r0, r1] = ends.length === 2 ? ends : (p.range ?? []);
  const onDay = (d: string) => (simple ? d === init?.start.slice(0, 10) : ends.includes(d));
  const timeBad = (i: number) => hasTime && !parseTime(times[i]);
  const dateInput = (i: 0 | 1) => (
    <input
      ref={(el) => {
        inputs.current[i] = el;
      }}
      className={`db-field dp-input${texts[i].trim() && !dayAt(i) ? " bad" : ""}${cursor !== null && i === row ? " away" : ""}${!simple && i === row ? " active" : ""}`}
      autoFocus={i === row}
      value={texts[i]}
      placeholder={i === 0 ? "輸入日期，例如 12/25、明天" : "結束"}
      onFocus={(e) => (setRow(i), e.currentTarget.select())}
      onChange={(e) => (setText(e.target.value, i), setCursor(null))}
      onKeyDown={onKey}
    />
  );
  const timeInput = (i: 0 | 1) => (
    <input
      className={`db-field dp-time${times[i].trim() && timeBad(i) ? " bad" : ""}`}
      value={times[i]}
      placeholder="14:00"
      onFocus={(e) => (setRow(i), e.currentTarget.select())}
      onChange={(e) => setTime(e.target.value, i)}
      onBlur={() => {
        const t = parseTime(times[i]);
        if (t) setTime(formatTime(t, h12), i);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.key !== "Enter") return;
        e.preventDefault();
        done("down");
      }}
    />
  );
  const inRange = (d: string) => !!(r0 && r1 && r0 < r1 && d >= r0 && d <= r1);

  return (
    <div className="dp" onPointerDown={(e) => !(e.target instanceof HTMLInputElement) && e.preventDefault()}>
      {[0, ...(hasEnd ? [1] : [])].map((i) => (
        <div key={i} className="dp-line">
          {hasEnd && <span className="dp-label">{i === 0 ? "開始" : "結束"}</span>}
          {dateInput(i as 0 | 1)}
          {hasTime && timeInput(i as 0 | 1)}
        </div>
      ))}
      {bad ? <div className="dp-bad">看不懂這個日期</div> : (timeBad(0) && times[0].trim()) || (hasEnd && timeBad(1) && times[1].trim()) ? <div className="dp-bad">看不懂這個時間</div> : null}
      <div className="dp-quick">
        {quick.map(([label, v]) => (
          <button key={label} onClick={() => choose(v)}>
            {label}
          </button>
        ))}
      </div>
      <div className="dp-head">
        {layer === "year" ? (
          <span className="dp-title">
            {yearStart} – {yearStart + 11}
          </span>
        ) : (
          <>
            <button className="dp-title" onClick={() => toLayer("year")}>
              {y} 年
            </button>
            {layer === "day" && (
              <button className="dp-title" onClick={() => toLayer("month")}>
                {m} 月
              </button>
            )}
          </>
        )}
        <span className="grow" />
        <button className="dp-today" onClick={() => (setMonth(first(today)), toLayer("day"))}>
          今天
        </button>
        <button className="db-mini" aria-label="上一頁" onClick={() => step(-1)}>
          <Icon name="chevL" size={16} />
        </button>
        <button className="db-mini" aria-label="下一頁" onClick={() => step(1)}>
          <Icon name="chevR" size={16} />
        </button>
      </div>
      {layer === "day" && (
        <div className="dp-days">
          {[...WEEK].map((w) => (
            <span key={w} className="dp-week">
              {w}
            </span>
          ))}
          {monthDays(month).map((d) => {
            const cls = [
              "dp-day",
              d.slice(0, 7) !== month.slice(0, 7) && "out",
              d === today && "today",
              onDay(d) && "on",
              parsed && d === parsed && !onDay(d) && "mark",
              d === cursor && "cursor",
              inRange(d) && "range",
              inRange(d) && d === r0 && "start",
              inRange(d) && d === r1 && "end",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <button key={d} className={cls} onClick={() => choose(d)}>
                <span>{Number(d.slice(8))}</span>
              </button>
            );
          })}
        </div>
      )}
      {layer === "month" && (
        <div className="dp-grid">
          {MONTHS.map((name, i) => (
            <button
              key={name}
              className={`dp-cell${i + 1 === m ? " on" : ""}${y === Number(today.slice(0, 4)) && i + 1 === Number(today.slice(5, 7)) ? " today" : ""}${cursor === i + 1 ? " cursor" : ""}`}
              onClick={() => (setMonth(`${String(y).padStart(4, "0")}-${String(i + 1).padStart(2, "0")}-01`), toLayer("day"))}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {layer === "year" && (
        <div className="dp-grid">
          {Array.from({ length: 12 }, (_, i) => yearStart + i).map((yr) => (
            <button
              key={yr}
              className={`dp-cell${yr === y ? " on" : ""}${yr === Number(today.slice(0, 4)) ? " today" : ""}${cursor === yr ? " cursor" : ""}`}
              disabled={yr < 1 || yr > 9999}
              onClick={() => (setMonth(withYear(month, yr)), toLayer("month"))}
            >
              {yr}
            </button>
          ))}
        </div>
      )}
      {(p.end || p.time) && (
        <>
          <div className="menu-sep" />
          {p.end && (
            <button className="db-row dp-toggle" onClick={toggleEnd}>
              <span className="db-row-label">結束日期</span>
              <span className={`db-switch${hasEnd ? " on" : ""}`} />
            </button>
          )}
          {p.time && (
            <button className="db-row dp-toggle" onClick={toggleTime}>
              <span className="db-row-label">包含時間</span>
              <span className={`db-switch${hasTime ? " on" : ""}`} />
            </button>
          )}
        </>
      )}
      <div className="menu-sep" />
      <button className="db-row" disabled={!p.value} onClick={() => pick(undefined)}>
        <span className="db-row-label">清除</span>
      </button>
    </div>
  );
}

/** 篩選條件用的日期：按鈕顯示日期，點了打開日期選單 */
export function DateField({ value, fmt, onSet, className, time }: { value: string | undefined; fmt?: Fmt; onSet(v: string | undefined): void; className?: string; time?: boolean }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const draft = useRef<string | null>(null);
  const close = () => {
    if (draft.current && draft.current !== value) onSet(draft.current);
    setAt(null);
  };
  return (
    <>
      <button className={`${className ?? "db-select"} dp-field${value ? "" : " empty"}`} onClick={(e) => setAt(e.currentTarget.getBoundingClientRect())}>
        <Icon name="calendar" size={14} />
        {value ? formatDay(value, fmt) : "選日期"}
      </button>
      {at && (
        <Pop at={at} onClose={close} className="dp-pop">
          <DatePicker
            value={value}
            fmt={fmt}
            time={time}
            onDraft={(v) => (draft.current = v)}
            onCancel={() => setAt(null)}
            onPick={(v) => {
              onSet(v);
              setAt(null);
            }}
          />
        </Pop>
      )}
    </>
  );
}
