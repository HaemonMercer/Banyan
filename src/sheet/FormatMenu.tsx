import type { BarMenu } from "../desk/TableStyleBar";
import { Field, Section, Seg, SegBtn } from "../desk/DocChrome";
import { NumField } from "../ui/NumField";
import { durationText, fractionText, show } from "./calc";
import { generalNumber, type Value } from "./formula";
import {
  DATE_STYLES,
  DUR_STYLES,
  FRAC_STYLES,
  NEG_STYLES,
  STARS_MAX,
  TIME_STYLES,
  type DateStyle,
  type DurStyle,
  type DurUnit,
  type FracStyle,
  type Fmt,
  type NegStyle,
  type Style,
  type TimeStyle,
} from "./model";

/**
 * 資料格式（像 Numbers 的 Data Format）：格式按鈕是一層的清單，這個格式的設定直接排在它後面的樣式列上
 * （小數位數「.0」「.00」、千分位、負數的寫法、貨幣符號、日期與時間的寫法、星等顆數、Pop-Up 的選項）——
 * 能放在樣式列上的不放進多層選單（使用者 2026-12-08）。樣式列太窄時這些設定最後才藏起來（`bar-opt3`），
 * 改在 Cell 面板的 `FormatOptions`（`bar-dup3`）。改的東西一律交給 `onStyle`（`styleSelection`，不改標題、表尾）。
 */

/** 格式清單，照 Numbers 分組（null＝分隔線）：自動｜數字類｜文字｜日期與時間長度｜控制項 */
export const FORMAT_GROUPS: ({ fmt: Fmt; label: string } | null)[] = [
  { fmt: "auto", label: "Automatic" },
  null,
  { fmt: "number", label: "Number" },
  { fmt: "currency", label: "Currency" },
  { fmt: "percent", label: "Percentage" },
  { fmt: "fraction", label: "Fraction" },
  { fmt: "base", label: "Numeral System" },
  { fmt: "scientific", label: "Scientific" },
  null,
  { fmt: "text", label: "Text" },
  null,
  { fmt: "date", label: "Date & Time" },
  { fmt: "duration", label: "Duration" },
  null,
  { fmt: "checkbox", label: "Checkbox" },
  { fmt: "stars", label: "Star Rating" },
  { fmt: "slider", label: "Slider" },
  { fmt: "stepper", label: "Stepper" },
  { fmt: "popup", label: "Pop-Up Menu" },
];
export const FORMATS = FORMAT_GROUPS.filter((f) => f !== null);
/** 樣式列上資料格式按鈕的字（目前的格式） */
export const FMT_SHORT: Record<Fmt, string> = {
  auto: "Auto",
  number: "Number",
  currency: "Currency",
  percent: "Percent",
  fraction: "Fraction",
  base: "Base",
  scientific: "Sci",
  text: "Text",
  date: "Date",
  duration: "Duration",
  checkbox: "Checkbox",
  stars: "Stars",
  slider: "Slider",
  stepper: "Stepper",
  popup: "Pop-Up",
};
export const CURRENCIES = ["$", "NT$", "€", "£", "¥", "HK$"];

const NEG_LABEL: Record<NegStyle, string> = { minus: "Minus", red: "Red", paren: "Parens", redparen: "Red parens" };
const DATE_LABEL: Record<DateStyle, string> = { medium: "Medium", short: "Short", long: "Long", iso: "ISO", us: "Month first", eu: "Day first", time: "Time only" };
const TIME_LABEL: Record<TimeStyle | "auto", string> = { auto: "Auto", none: "None", "24": "24-hour", "12": "12-hour" };
const TIME_HINT: Record<TimeStyle | "auto", string> = { auto: "If it has one", none: "Date only", "24": "13:30", "12": "1:30 PM" };
const FRAC_LABEL: Record<FracStyle, string> = {
  "1d": "Up to 1 digit",
  "2d": "Up to 2 digits",
  "3d": "Up to 3 digits",
  "2": "Halves",
  "4": "Quarters",
  "8": "Eighths",
  "16": "Sixteenths",
  "10": "Tenths",
  "100": "Hundredths",
};
/** 樣式列按鈕上的字 */
const FRAC_SHORT: Record<FracStyle, string> = { "1d": "1 digit", "2d": "2 digits", "3d": "3 digits", "2": "Halves", "4": "Quarters", "8": "Eighths", "16": "16ths", "10": "Tenths", "100": "100ths" };
/** 數系：常用的幾進位放清單，其他的在 Cell 面板打 */
const BASES = [2, 8, 10, 16, 32, 36];
const BASE_LABEL: Record<number, string> = { 2: "Binary", 8: "Octal", 10: "Decimal", 16: "Hexadecimal", 32: "Base 32", 36: "Base 36" };
const PLACES = [0, 4, 8, 16, 32];
const DUR_LABEL: Record<DurStyle, string> = { clock: "Clock", short: "Short", long: "Long" };
/** 時間長度的單位範圍（`dmax`～`dmin`；Auto＝只寫不是 0 的） */
const DUR_RANGES: { label: string; dmax?: DurUnit; dmin?: DurUnit }[] = [
  { label: "Auto" },
  { label: "Weeks – Days", dmax: "w", dmin: "d" },
  { label: "Days – Minutes", dmax: "d", dmin: "m" },
  { label: "Hours – Minutes", dmax: "h", dmin: "m" },
  { label: "Hours – Seconds", dmax: "h", dmin: "s" },
  { label: "Minutes – Seconds", dmax: "m", dmin: "s" },
  { label: "Hours", dmax: "h", dmin: "h" },
  { label: "Minutes", dmax: "m", dmin: "m" },
];
const durRangeOf = (s: Style) => DUR_RANGES.find((r) => r.dmax === s.dmax && r.dmin === s.dmin);

/** 範例值：格子沒有數字時用（日期是 2026-12-08 下午 1:30） */
const SAMPLE: Partial<Record<Fmt, number>> = {
  number: 1234.5678,
  currency: 1234.5,
  percent: 0.1234,
  fraction: 1.3125,
  base: 255,
  scientific: 1234.5678,
  date: 46364.5625,
  duration: 1.5 / 24 + 15 / 86400,
  stars: 3,
  slider: 50,
  stepper: 5,
};
const num = (n: number): Value => ({ t: "n", n });
const isNumeric = (fmt: Fmt) => fmt === "number" || fmt === "currency" || fmt === "percent";
/** 滑桿、步進器：小數位數＋範圍 */
const isControl = (fmt: Fmt) => fmt === "slider" || fmt === "stepper";

/** 現在顯示幾位小數（沒有設定時：貨幣 2、百分比 0、科學記號 2、數字看值本身） */
function shownDecimals(fmt: Fmt, s: Style, n: number) {
  if (s.dec !== undefined) return s.dec;
  if (fmt === "currency" || fmt === "scientific") return 2;
  if (fmt === "percent") return 0;
  return (generalNumber(n).split(".")[1] ?? "").replace(/e.*$/i, "").length;
}

interface FormatProps {
  fmt: Fmt;
  /** 第一個會被套用的格子的樣式（選整欄時不是標題） */
  style: Style;
  /** 那一格的值（範例用；不是數字就用 `SAMPLE`） */
  sample: Value | null;
  onStyle: (patch: Partial<Record<keyof Style, unknown>>) => void;
}

/** 設定共用的算法 */
function formatState(p: FormatProps) {
  const { fmt, style: s } = p;
  const n = p.sample?.t === "n" ? p.sample.n : (SAMPLE[fmt] ?? 1234.5678);
  const negDefault: NegStyle = fmt === "currency" ? "red" : "minus";
  return {
    n,
    neg: s.neg ?? negDefault,
    negDefault,
    dec: shownDecimals(fmt, s, n),
    sep: s.sep ?? fmt === "currency",
    /** 千分位：跟預設一樣的不寫（貨幣預設有） */
    sepPatch: (on: boolean) => ({ sep: on === (fmt === "currency") ? undefined : on }),
    negText: (k: NegStyle) => show(num(-Math.abs(n) || -1234.5), { ...s, fmt, neg: k }).text,
    df: (s.df ?? "medium") as DateStyle,
    tf: (s.tf ?? "auto") as TimeStyle | "auto",
  };
}

/**
 * 樣式列上的資料格式：格式清單＋這個格式的設定（每個都是按鈕或一層的清單）。
 * `keep` 包住按了之後要做的事（讓格子上的隱藏輸入框拿回焦點）。
 */
export function formatBarMenus(p: FormatProps & { keep: (fn: () => void) => () => void }): BarMenu[] {
  const { fmt, style: s, onStyle, keep } = p;
  const st = formatState(p);
  const text = (t: string) => <span className="mmb-text">{t}</span>;
  const out: BarMenu[] = [
    {
      id: "fmt",
      icon: text(FMT_SHORT[fmt]),
      title: `Data format: ${FORMATS.find((f) => f.fmt === fmt)?.label ?? fmt}`,
      wide: true,
      items: FORMAT_GROUPS.map((f) => f && { label: f.label, on: fmt === f.fmt, onClick: keep(() => fmt !== f.fmt && onStyle({ fmt: f.fmt, dec: undefined })) }),
    },
  ];
  const opt = "bar-opt3";
  if (fmt === "currency")
    out.push({
      id: "cur",
      icon: text(s.cur ?? "$"),
      title: "Currency symbol",
      wide: true,
      className: opt,
      items: CURRENCIES.map((c) => ({ label: c, on: (s.cur ?? "$") === c, onClick: keep(() => onStyle({ cur: c === "$" ? undefined : c })) })),
    });
  if (isNumeric(fmt) || fmt === "scientific" || isControl(fmt))
    out.push(
      {
        id: "dec-",
        icon: text(".0"),
        title: `Fewer decimal places (now ${st.dec})`,
        wide: true,
        className: opt,
        disabled: st.dec <= 0,
        items: [],
        onClick: keep(() => onStyle({ dec: Math.max(0, st.dec - 1) })),
      },
      {
        id: "dec+",
        icon: text(".00"),
        title: `More decimal places (now ${st.dec})`,
        wide: true,
        className: opt,
        disabled: st.dec >= 10,
        items: [],
        onClick: keep(() => onStyle({ dec: Math.min(10, st.dec + 1) })),
      },
    );
  if (isNumeric(fmt))
    out.push(
      {
        id: "sep",
        icon: text("1,000"),
        title: st.sep ? "Thousands separator: on" : "Thousands separator: off",
        wide: true,
        className: `${opt}${st.sep ? " on" : ""}`,
        items: [],
        onClick: keep(() => onStyle(st.sepPatch(!st.sep))),
      },
      {
        id: "neg",
        icon: <span className={`mmb-text${st.neg === "red" || st.neg === "redparen" ? " sv-neg-red" : ""}`}>{st.neg === "paren" || st.neg === "redparen" ? "(1)" : "−1"}</span>,
        title: `Negative numbers: ${NEG_LABEL[st.neg]}`,
        wide: true,
        className: opt,
        items: NEG_STYLES.map((k) => ({ label: st.negText(k), hint: NEG_LABEL[k], on: st.neg === k, onClick: keep(() => onStyle({ neg: k === st.negDefault ? undefined : k })) })),
      },
    );
  if (fmt === "date")
    out.push(
      {
        id: "df",
        icon: text(DATE_LABEL[st.df]),
        title: `Date: ${show(num(st.n), { fmt: "date", df: st.df, tf: "none" }).text || DATE_LABEL[st.df]}`,
        wide: true,
        className: opt,
        items: DATE_STYLES.map((k) => ({
          label: DATE_LABEL[k],
          hint: show(num(st.n), { fmt: "date", df: k, tf: k === "time" ? s.tf : "none" }).text,
          on: st.df === k,
          onClick: keep(() => onStyle({ df: k === "medium" ? undefined : k, ...(k === "time" && s.tf === "none" ? { tf: undefined } : {}) })),
        })),
      },
      {
        id: "tf",
        icon: text(st.tf === "auto" ? "Time" : st.tf === "none" ? "No time" : TIME_HINT[st.tf]),
        title: `Time: ${TIME_LABEL[st.tf]}`,
        wide: true,
        className: opt,
        items: (["auto", ...TIME_STYLES] as const)
          .filter((k) => !(st.df === "time" && k === "none"))
          .map((k) => ({ label: TIME_LABEL[k], hint: TIME_HINT[k], on: st.tf === k, onClick: keep(() => onStyle({ tf: k === "auto" ? undefined : k })) })),
      },
    );
  if (fmt === "fraction") {
    const fs = s.frac ?? "1d";
    out.push({
      id: "frac",
      icon: text(FRAC_SHORT[fs]),
      title: `Accuracy: ${FRAC_LABEL[fs]}`,
      wide: true,
      className: opt,
      items: FRAC_STYLES.map((k) => ({ label: FRAC_LABEL[k], hint: fractionText(st.n, k), on: fs === k, onClick: keep(() => onStyle({ frac: k === "1d" ? undefined : k })) })),
    });
  }
  if (fmt === "base") {
    const b = s.base ?? 2;
    const pl = s.places ?? 0;
    out.push(
      {
        id: "base",
        icon: text(`Base ${b}`),
        title: `Numeral system: base ${b}`,
        wide: true,
        className: opt,
        items: (BASES.includes(b) ? BASES : [...BASES, b].sort((x, y) => x - y)).map((k) => ({
          label: BASE_LABEL[k] ?? `Base ${k}`,
          hint: show(num(st.n), { fmt: "base", base: k }).text,
          on: b === k,
          onClick: keep(() => onStyle({ base: k === 2 ? undefined : k })),
        })),
      },
      {
        id: "places",
        icon: text(pl ? `${pl} digits` : "Digits"),
        title: pl ? `At least ${pl} digits` : "Digits: as many as needed",
        wide: true,
        className: opt,
        items: (PLACES.includes(pl) ? PLACES : [...PLACES, pl].sort((x, y) => x - y)).map((k) => ({
          label: k ? `${k} digits` : "As needed",
          hint: show(num(st.n), { fmt: "base", base: b, places: k }).text,
          on: pl === k,
          onClick: keep(() => onStyle({ places: k || undefined })),
        })),
      },
    );
  }
  if (fmt === "duration") {
    const ds = s.dur ?? "short";
    const range = durRangeOf(s);
    out.push(
      {
        id: "dur",
        icon: text(DUR_LABEL[ds]),
        title: `Duration style: ${DUR_LABEL[ds]}`,
        wide: true,
        className: opt,
        items: DUR_STYLES.map((k) => ({ label: DUR_LABEL[k], hint: durationText(st.n, k, s.dmax, s.dmin), on: ds === k, onClick: keep(() => onStyle({ dur: k === "short" ? undefined : k })) })),
      },
      {
        id: "units",
        icon: text(range?.label ?? "Units"),
        title: `Units: ${range?.label ?? "Custom"}`,
        wide: true,
        className: opt,
        items: DUR_RANGES.map((r) => ({ label: r.label, hint: durationText(st.n, ds, r.dmax, r.dmin), on: r === range, onClick: keep(() => onStyle({ dmax: r.dmax, dmin: r.dmin })) })),
      },
    );
  }
  if (isControl(fmt))
    out.push({
      id: "range",
      icon: text(`${s.lo ?? 0}–${s.hi ?? 100}`),
      title: `Range ${s.lo ?? 0} to ${s.hi ?? 100}, step ${s.step ?? 1}`,
      wide: true,
      className: opt,
      items: [],
      body: <RangeFields style={s} onStyle={onStyle} />,
    });
  if (fmt === "stars")
    out.push({
      id: "max",
      icon: text(`${s.max ?? 5} ★`),
      title: "How many stars a cell can have",
      wide: true,
      className: opt,
      items: Array.from({ length: STARS_MAX }, (_x, i) => i + 1).map((m) => ({ label: `${m} ${m === 1 ? "star" : "stars"}`, on: (s.max ?? 5) === m, onClick: keep(() => onStyle({ max: m === 5 ? undefined : m })) })),
    });
  if (fmt === "popup")
    out.push({
      id: "opts",
      icon: text(s.opts?.length ? `${s.opts.length} choices` : "Choices"),
      title: "Pop-up menu choices",
      wide: true,
      className: opt,
      items: [],
      body: <ChoicesEditor style={s} onStyle={onStyle} />,
    });
  return out;
}

/** 滑桿、步進器的最小、最大、間距（跟預設 0、100、1 一樣的不寫） */
function RangeFields(props: { style: Style; onStyle: FormatProps["onStyle"] }) {
  const s = props.style;
  return (
    <div className="sv-fmt-range">
      <NumField label="Minimum" title="Smallest value" value={s.lo ?? 0} digits={4} onSet={(v) => v !== undefined && props.onStyle({ lo: v === 0 ? undefined : v })} />
      <NumField label="Maximum" title="Largest value" value={s.hi ?? 100} digits={4} onSet={(v) => v !== undefined && props.onStyle({ hi: v === 100 ? undefined : v })} />
      <NumField label="Increment" title="How much one step changes the value" value={s.step ?? 1} min={0} digits={4} onSet={(v) => v !== undefined && v > 0 && props.onStyle({ step: v === 1 ? undefined : v })} />
    </div>
  );
}

/** Pop-Up Menu 的選項：一行一個，離開時存 */
function ChoicesEditor(props: { style: Style; onStyle: FormatProps["onStyle"] }) {
  const opts = props.style.opts ?? [];
  return (
    <div className="sv-fmt-choices">
      <p className="dc-note">One per line. Click ▾ in the cell (or press Alt+↓) to pick one.</p>
      <textarea
        className="dc-input dc-area"
        rows={5}
        key={opts.join("|")}
        defaultValue={opts.join("\n")}
        placeholder={"Yes\nNo\nMaybe"}
        onKeyDown={(e) => e.stopPropagation()}
        onBlur={(e) => {
          const next = e.target.value
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean);
          props.onStyle({ opts: next.length ? next : undefined });
        }}
      />
    </div>
  );
}

/**
 * 同樣的設定排成面板的一段（Cell 面板；樣式列太窄、`formatBarMenus` 的設定藏起來時才出現，`className` 給 `bar-dup3`）。
 * 這裡多了小數位數的數值欄（清空＝自動）。
 */
export function FormatOptions(p: FormatProps & { className?: string }) {
  const { fmt, style: s, onStyle } = p;
  const st = formatState(p);
  const title = `${FORMATS.find((f) => f.fmt === fmt)?.label ?? ""} Options`;
  if (isNumeric(fmt))
    return (
      <Section title={title} className={p.className}>
        {fmt === "currency" && (
          <Field label="Symbol">
            <Seg label="Currency symbol">
              {CURRENCIES.map((c) => (
                <SegBtn key={c} title={c} on={(s.cur ?? "$") === c} onClick={() => onStyle({ cur: c === "$" ? undefined : c })}>
                  {c}
                </SegBtn>
              ))}
            </Seg>
          </Field>
        )}
        <NumField label="Decimals" title="Decimal places (empty is automatic)" value={s.dec} placeholder={String(st.dec)} base={st.dec} min={0} max={10} digits={0} empty onSet={(d) => onStyle({ dec: d })} />
        <label className="dc-check">
          <input type="checkbox" checked={st.sep} onChange={(e) => onStyle(st.sepPatch(e.target.checked))} /> Thousands separator
        </label>
        <Field label="Negative">
          <Seg label="Negative numbers">
            {NEG_STYLES.map((k) => (
              <SegBtn key={k} title={NEG_LABEL[k]} on={st.neg === k} onClick={() => onStyle({ neg: k === st.negDefault ? undefined : k })}>
                <span className={k === "red" || k === "redparen" ? "sv-neg-red" : undefined}>{k === "paren" || k === "redparen" ? "(1)" : "−1"}</span>
              </SegBtn>
            ))}
          </Seg>
        </Field>
      </Section>
    );
  if (fmt === "date")
    return (
      <Section title={title} className={p.className}>
        <div className="sv-fmt-rows" role="radiogroup" aria-label="Date style">
          {DATE_STYLES.map((k) => (
            <button key={k} role="radio" aria-checked={st.df === k} className={st.df === k ? "on" : undefined} onClick={() => onStyle({ df: k === "medium" ? undefined : k })}>
              <span className="mmb-check">{st.df === k ? "✓" : ""}</span>
              <span className="label">{DATE_LABEL[k]}</span>
              <span className="hint">{show(num(st.n), { fmt: "date", df: k, tf: k === "time" ? s.tf : "none" }).text}</span>
            </button>
          ))}
        </div>
        <Field label="Time">
          <Seg label="Time style">
            {(["auto", ...TIME_STYLES] as const)
              .filter((k) => !(st.df === "time" && k === "none"))
              .map((k) => (
                <SegBtn key={k} title={`${TIME_LABEL[k]} · ${TIME_HINT[k]}`} on={st.tf === k} onClick={() => onStyle({ tf: k === "auto" ? undefined : k })}>
                  {k === "24" ? "24h" : k === "12" ? "12h" : TIME_LABEL[k]}
                </SegBtn>
              ))}
          </Seg>
        </Field>
      </Section>
    );
  const decimals = <NumField label="Decimals" title="Decimal places (empty is automatic)" value={s.dec} placeholder={String(st.dec)} base={st.dec} min={0} max={10} digits={0} empty onSet={(d) => onStyle({ dec: d })} />;
  const rows = <K extends string>(label: string, keys: readonly K[], on: K | undefined, name: (k: K) => string, hint: (k: K) => string, pick: (k: K) => void) => (
    <div className="sv-fmt-rows" role="radiogroup" aria-label={label}>
      {keys.map((k) => (
        <button key={k} role="radio" aria-checked={on === k} className={on === k ? "on" : undefined} onClick={() => pick(k)}>
          <span className="mmb-check">{on === k ? "✓" : ""}</span>
          <span className="label">{name(k)}</span>
          <span className="hint">{hint(k)}</span>
        </button>
      ))}
    </div>
  );
  if (fmt === "scientific")
    return (
      <Section title={title} className={p.className}>
        {decimals}
      </Section>
    );
  if (isControl(fmt))
    return (
      <Section title={title} className={p.className}>
        <RangeFields style={s} onStyle={onStyle} />
        {decimals}
      </Section>
    );
  if (fmt === "fraction")
    return (
      <Section title={title} className={p.className}>
        {rows("Accuracy", FRAC_STYLES, s.frac ?? "1d", (k) => FRAC_LABEL[k], (k) => fractionText(st.n, k), (k) => onStyle({ frac: k === "1d" ? undefined : k }))}
      </Section>
    );
  if (fmt === "base")
    return (
      <Section title={title} className={p.className}>
        <NumField label="Base" title="Numeral system (2–36)" value={s.base ?? 2} min={2} max={36} digits={0} onSet={(v) => v !== undefined && onStyle({ base: v === 2 ? undefined : v })} />
        <NumField label="Digits" title="At least this many digits (0 is as many as needed)" value={s.places ?? 0} min={0} max={32} digits={0} onSet={(v) => onStyle({ places: v || undefined })} />
      </Section>
    );
  if (fmt === "duration") {
    const range = durRangeOf(s);
    const names = DUR_RANGES.map((r) => r.label);
    return (
      <Section title={title} className={p.className}>
        <Field label="Style">
          <Seg label="Duration style">
            {DUR_STYLES.map((k) => (
              <SegBtn key={k} title={durationText(st.n, k, s.dmax, s.dmin)} on={(s.dur ?? "short") === k} onClick={() => onStyle({ dur: k === "short" ? undefined : k })}>
                {DUR_LABEL[k]}
              </SegBtn>
            ))}
          </Seg>
        </Field>
        {rows(
          "Units",
          names,
          range?.label,
          (k) => k,
          (k) => {
            const r = DUR_RANGES.find((x) => x.label === k)!;
            return durationText(st.n, s.dur, r.dmax, r.dmin);
          },
          (k) => {
            const r = DUR_RANGES.find((x) => x.label === k)!;
            onStyle({ dmax: r.dmax, dmin: r.dmin });
          },
        )}
      </Section>
    );
  }
  if (fmt === "stars")
    return (
      <Section title={title} className={p.className}>
        <NumField label="Stars" title="How many stars a cell can have" value={s.max ?? 5} min={1} max={STARS_MAX} digits={0} onSet={(m) => m !== undefined && onStyle({ max: m === 5 ? undefined : m })} />
      </Section>
    );
  if (fmt === "popup")
    return (
      <Section title={title} className={p.className}>
        <ChoicesEditor style={s} onStyle={onStyle} />
      </Section>
    );
  return null;
}
