// 日期選單（spec「選日期的方式」，設計圖 65、65c、65e）：輸入框、快速選、月曆（可以跳到年、月）、清除。
import { useEffect, useRef, useState } from "react";
import { addDays, addMonths, dayOf, formatDay, inputDay, monthDays, parseDay, sundayOf } from "../../store/database";
import type { PropDef } from "../../store/model";
import { Icon } from "../Icon";
import { Pop } from "./Pop";
import type { Dir } from "./props";

type Fmt = Pick<PropDef, "dateFormat" | "weekday"> | undefined;
type Layer = "day" | "month" | "year";

const MONTHS = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
const WEEK = "日一二三四五六";
const first = (day: string) => `${day.slice(0, 7)}-01`;
const withYear = (day: string, y: number) => `${String(y).padStart(4, "0")}${day.slice(4)}`;

export function DatePicker(p: {
  value: string | undefined;
  fmt: Fmt;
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
  const [text, setText] = useState(p.value ? inputDay(p.value, p.fmt) : "");
  const parsed = text.trim() ? parseDay(text, p.fmt, today) : null;
  const bad = !!text.trim() && !parsed;
  const [month, setMonth] = useState(first(p.value ?? today));
  const [layer, setLayer] = useState<Layer>("day");
  const [yearStart, setYearStart] = useState(Number(month.slice(0, 4)) - 7);
  /** 鍵盤移動中的那一格：日子那一層是日期，月份那一層是月（1–12），年那一層是年 */
  const [cursor, setCursor] = useState<string | number | null>(null);
  const input = useRef<HTMLInputElement>(null);

  // 打字時月曆跟著跳到那一天
  useEffect(() => {
    p.onDraft?.(text.trim() ? parsed : null);
    if (parsed) setMonth(first(parsed));
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  const showDay = (day: string) => setMonth(first(day));
  const toLayer = (l: Layer) => {
    setLayer(l);
    setCursor(null);
    if (l === "year") setYearStart(Number(month.slice(0, 4)) - 7);
    input.current?.focus();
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
    if (k === "Enter" || k === "Tab") {
      e.preventDefault();
      const dir: Dir = k === "Enter" ? "down" : "right";
      if (cursor !== null && layer === "day") return pick(cursor as string, dir);
      if (cursor !== null && layer === "month") return (setMonth(`${month.slice(0, 5)}${String(cursor).padStart(2, "0")}-01`), toLayer("day"));
      if (cursor !== null && layer === "year") return (setMonth(withYear(month, cursor as number)), toLayer("month"));
      if (!text.trim()) return pick(undefined, dir);
      if (parsed) pick(parsed, dir);
      return;
    }
    if (k in arrows) {
      e.preventDefault();
      if (cursor === null) {
        if (k !== "ArrowDown" && k !== "ArrowUp") return;
        if (layer === "day") {
          const start = parsed ?? p.value ?? today;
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
  const [r0, r1] = p.range ?? [];
  const inRange = (d: string) => !!(r0 && r1 && r0 < r1 && d >= r0 && d <= r1);

  return (
    <div className="dp" onPointerDown={(e) => e.target !== input.current && e.preventDefault()}>
      <input
        ref={input}
        className={`db-field dp-input${bad ? " bad" : ""}${cursor !== null ? " away" : ""}`}
        autoFocus
        value={text}
        placeholder="輸入日期，例如 12/25、明天"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => (setText(e.target.value), setCursor(null))}
        onKeyDown={onKey}
      />
      {bad && <div className="dp-bad">看不懂這個日期</div>}
      <div className="dp-quick">
        {quick.map(([label, v]) => (
          <button key={label} onClick={() => pick(v)}>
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
              d === p.value && "on",
              parsed && d === parsed && d !== p.value && "mark",
              d === cursor && "cursor",
              inRange(d) && "range",
              inRange(d) && d === r0 && "start",
              inRange(d) && d === r1 && "end",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <button key={d} className={cls} onClick={() => pick(d)}>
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
      <div className="menu-sep" />
      <button className="db-row" disabled={!p.value} onClick={() => pick(undefined)}>
        <span className="db-row-label">清除</span>
      </button>
    </div>
  );
}

/** 篩選條件用的日期：按鈕顯示日期，點了打開日期選單 */
export function DateField({ value, fmt, onSet, className }: { value: string | undefined; fmt?: Fmt; onSet(v: string | undefined): void; className?: string }) {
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
