import { monthName, monthShort, weekday } from "../journal/journal";
import {
  dateOfSerial,
  EMPTY,
  err,
  evalNode,
  generalNumber,
  parseFormula,
  parseNumber,
  str,
  bool,
  num,
  type ErrCode,
  type Ref,
  type Value,
} from "./formula";
import {
  DUR_UNITS,
  key,
  resolveTable,
  type Align,
  type DateStyle,
  type DurStyle,
  type DurUnit,
  type FracStyle,
  type NegStyle,
  type Sheet,
  type Style,
  type Table,
  type TimeStyle,
  type Workbook,
} from "./model";

/**
 * 算格子的值（公式、輸入的文字）與顯示的文字。一個 Calc 對應一本活頁簿的一個版本：
 * 值第一次讀到才算，算過的記住；公式互相參照的迴圈變成 #CIRC!。
 */

/** 不是公式的輸入 → 值（依格式：文字格式一律是文字、勾選格式是布林） */
export function literal(v: string, s?: Style): Value {
  if (!v) return EMPTY;
  if (s?.fmt === "text") return str(v);
  if (v.startsWith("'")) return str(v.slice(1));
  const u = v.trim().toUpperCase();
  if (u === "TRUE" || u === "FALSE") return bool(u === "TRUE");
  // 分數格式：「3/4」「1 1/2」是分數（不是日期）；時間長度格式：「1:30」「1h 30m」「90m」
  if (s?.fmt === "fraction") {
    const f = parseFraction(v);
    if (f !== null) return num(f);
  }
  if (s?.fmt === "duration") {
    const d = parseDuration(v, s.dmin);
    if (d !== null) return num(d);
  }
  const p = parseNumber(v);
  if (p) return num(p.n, p.hint);
  return str(v);
}

export const isFormula = (v: string | undefined) => !!v && v.length > 1 && v.startsWith("=");

export class Calc {
  private memo = new Map<string, Value>();
  private busy = new Set<string>();
  readonly now: Date;

  constructor(
    readonly wb: Workbook,
    now: Date = new Date(),
  ) {
    this.now = now;
  }

  private where(tid: string): { sheet: Sheet; table: Table } | null {
    for (const sheet of this.wb.sheets) {
      const table = sheet.tables.find((t) => t.id === tid);
      if (table) return { sheet, table };
    }
    return null;
  }

  /** 表格 tid 第 r 列第 c 欄（從 0 開始）的值 */
  value(tid: string, r: number, c: number): Value {
    const k = `${tid}!${r},${c}`;
    const hit = this.memo.get(k);
    if (hit) return hit;
    const at = this.where(tid);
    if (!at || r >= at.table.rows || c >= at.table.cols) return err("#REF!");
    const cell = at.table.cells[key(r, c)];
    if (!cell?.v) return EMPTY;
    if (!isFormula(cell.v)) {
      const v = literal(cell.v, cell.s);
      this.memo.set(k, v);
      return v;
    }
    if (this.busy.has(k)) return err("#CIRC!");
    this.busy.add(k);
    let v: Value;
    const node = parseFormula(cell.v.slice(1));
    if ("error" in node) v = err("#ERROR!", node.error);
    else {
      const { sheet, table } = at;
      v = evalNode(node, {
        now: this.now,
        cell: (ref) => this.refValue(sheet, table, ref),
        range: (a, b) => this.rangeValue(sheet, table, a, b),
      });
      // 參照一個空格子：顯示 0（像 Excel）
      if (v.t === "empty") v = num(0);
      if (v.t === "s" && cell.s?.fmt === "checkbox") v = literal(v.s);
    }
    this.busy.delete(k);
    this.memo.set(k, v);
    return v;
  }

  private refValue(sheet: Sheet, table: Table, ref: Ref): Value {
    const t = resolveTable(this.wb, sheet, table, ref);
    if (!t) return err("#REF!", `No table named “${ref.table}”`);
    if (ref.row === null) return err("#VALUE!");
    return this.value(t.table.id, ref.row, ref.col);
  }

  private rangeValue(sheet: Sheet, table: Table, a: Ref, b: Ref): Value[][] | ErrCode {
    const t = resolveTable(this.wb, sheet, table, a)?.table;
    if (!t) return "#REF!";
    const c0 = Math.min(a.col, b.col);
    const c1 = Math.min(Math.max(a.col, b.col), t.cols - 1);
    let r0: number, r1: number;
    if (a.row === null || b.row === null) {
      // 整欄：只算內文列
      r0 = t.hr;
      r1 = t.rows - t.fr - 1;
    } else {
      r0 = Math.min(a.row, b.row);
      r1 = Math.min(Math.max(a.row, b.row), t.rows - 1);
    }
    if (c0 >= t.cols || r0 >= t.rows) return "#REF!";
    const out: Value[][] = [];
    for (let r = r0; r <= r1; r++) {
      const row: Value[] = [];
      for (let c = c0; c <= c1; c++) row.push(this.value(t.id, r, c));
      out.push(row);
    }
    return out;
  }
}

/* ─── 顯示 ─── */

export interface Shown {
  /** 下拉選單（格式 popup） */
  popup?: boolean;
  text: string;
  align: Align;
  /** 勾選格式：是否打勾；星等：幾顆 */
  check?: boolean;
  stars?: number;
  error?: string;
  negative?: boolean;
  /** 負數用紅色（`Style.neg`） */
  red?: boolean;
  /** 星等最多幾顆 */
  starMax?: number;
  /** 滑桿：位置（0–1） */
  slider?: number;
  /** 步進器：畫 − ＋ */
  stepper?: boolean;
}

function grouped(n: number, dec: number | undefined, sep: boolean): string {
  const s = dec === undefined ? generalNumber(n) : n.toFixed(dec);
  if (!sep || /e/i.test(s)) return s;
  const [int, frac] = s.replace("-", "").split(".");
  const g = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (n < 0 ? "-" : "") + g + (frac !== undefined ? "." + frac : "");
}

/** 負數照 `neg` 寫：body 是絕對值的文字 */
function signed(n: number, body: string, neg: NegStyle): { text: string; red: boolean } {
  if (!(n < 0)) return { text: body, red: false };
  const paren = neg === "paren" || neg === "redparen";
  return { text: paren ? `(${body})` : `-${body}`, red: neg === "red" || neg === "redparen" };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** 日期（序號）照 `df`、`tf` 寫成文字；沒有設定是「Dec 8, 2026」，有時間才寫 24 小時制的時間 */
export function dateText(n: number, df: DateStyle = "medium", tf?: TimeStyle): string {
  const d = dateOfSerial(n);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const date =
    df === "iso"
      ? `${y}-${pad2(m)}-${pad2(day)}`
      : df === "us"
        ? `${m}/${day}/${y}`
        : df === "eu"
          ? `${day}/${m}/${y}`
          : df === "short"
            ? `${monthShort(m)} ${day}`
            : df === "long"
              ? `${weekday(`${y}-${pad2(m)}-${pad2(day)}`)}, ${monthName(m)} ${day}, ${y}`
              : df === "time"
                ? ""
                : `${monthShort(m)} ${day}, ${y}`;
  const mins = Math.round((n - Math.floor(n)) * 1440);
  const showTime = df === "time" || tf === "24" || tf === "12" || (!tf && mins > 0);
  if (!showTime || (tf === "none" && df !== "time")) return date;
  const h = Math.floor(mins / 60) % 24;
  const time = tf === "12" ? `${h % 12 || 12}:${pad2(mins % 60)} ${h < 12 ? "AM" : "PM"}` : `${h}:${pad2(mins % 60)}`;
  return date ? `${date} ${time}` : time;
}

/* ─── 分數、數系、科學記號、時間長度 ─── */

/** 分數：「1 1/2」「3/4」；`1d`～`3d` 找分母最多幾位數裡最接近的（約分過），固定分母的不約分（像 Excel 的 ?/4） */
export function fractionText(n: number, style: FracStyle = "1d"): string {
  const a = Math.abs(n);
  let whole = Math.floor(a);
  const f = a - whole;
  let top = 0;
  let den = 1;
  if (style.endsWith("d")) {
    const maxDen = 10 ** Number(style[0]) - 1;
    let best = Infinity;
    for (let d = 1; d <= maxDen; d++) {
      const t = Math.round(f * d);
      const e = Math.abs(f - t / d);
      if (e < best - 1e-12) {
        best = e;
        top = t;
        den = d;
        if (e < 1e-12) break;
      }
    }
  } else {
    den = Number(style);
    top = Math.round(f * den);
  }
  if (top === den) {
    whole++;
    top = 0;
  }
  const body = top === 0 ? String(whole) : whole ? `${whole} ${top}/${den}` : `${top}/${den}`;
  return (n < 0 && (whole || top) ? "-" : "") + body;
}

/** 分數的輸入：「3/4」「-1 1/2」 */
export function parseFraction(text: string): number | null {
  const m = /^\s*(-)?\s*(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)\s*$/.exec(text);
  if (!m || Number(m[4]) === 0) return null;
  const v = Number(m[2] ?? 0) + Number(m[3]) / Number(m[4]);
  return m[1] ? -v : v;
}

/** 數系：整數部分換成 base 進位（大寫），前面補 0 到 places 位 */
export function baseText(n: number, base: number, places = 0): string {
  const i = Math.round(Math.abs(n));
  return (n < 0 && i ? "-" : "") + i.toString(base).toUpperCase().padStart(places, "0");
}

/** 科學記號：1.23E+03（指數至少兩位，像 Excel） */
export function sciText(n: number, dec = 2): string {
  const [m, e] = n.toExponential(Math.max(0, Math.min(20, dec))).split("e");
  const x = Number(e);
  return `${m}E${x < 0 ? "-" : "+"}${String(Math.abs(x)).padStart(2, "0")}`;
}

/** 每個單位幾秒 */
const UNIT_SEC: Record<DurUnit, number> = { w: 604800, d: 86400, h: 3600, m: 60, s: 1 };
const UNIT_NAME: Record<DurUnit, [string, string]> = { w: ["week", "weeks"], d: ["day", "days"], h: ["hour", "hours"], m: ["minute", "minutes"], s: ["second", "seconds"] };

/**
 * 時間長度（值是天數，和日期一樣）：clock「1:30:00」、short「1h 30m」、long「1 hour 30 minutes」。
 * 單位是 `dmax`～`dmin`（第一個單位不設上限，最後一個四捨五入）；都沒設是自動：只寫不是 0 的單位
 * （clock 自動是 h:mm，有秒才 h:mm:ss）。
 */
export function durationText(n: number, style: DurStyle = "short", dmax?: DurUnit, dmin?: DurUnit): string {
  const secs = Math.abs(n) * 86400;
  const idx = (u: DurUnit) => DUR_UNITS.indexOf(u);
  let units: DurUnit[];
  const auto = !dmax && !dmin;
  if (!auto) {
    const i0 = idx(dmax ?? "w");
    const i1 = idx(dmin ?? "s");
    units = DUR_UNITS.slice(Math.min(i0, i1), Math.max(i0, i1) + 1);
  } else if (style === "clock") units = Math.round(secs) % 60 ? ["h", "m", "s"] : ["h", "m"];
  else units = [...DUR_UNITS];
  const last = units[units.length - 1];
  let rest = Math.round(secs / UNIT_SEC[last]) * UNIT_SEC[last];
  let parts = units.map((u) => {
    const q = Math.floor(rest / UNIT_SEC[u] + 1e-9);
    rest -= q * UNIT_SEC[u];
    return [u, q] as const;
  });
  const nonzero = parts.some(([, q]) => q);
  let text: string;
  if (style === "clock") {
    // 週、天寫在前面（「2d 3:04」），時分秒用冒號
    const big = parts.filter(([u]) => u === "w" || u === "d");
    const small = parts.filter(([u]) => u !== "w" && u !== "d");
    const clock = small.map(([, q], i) => (i ? String(q).padStart(2, "0") : String(q))).join(":");
    text = [...big.filter(([, q]) => q || !auto).map(([u, q]) => `${q}${u}`), clock].filter(Boolean).join(" ");
  } else {
    if (auto) parts = parts.filter(([, q]) => q);
    if (!parts.length) parts = [[last, 0]];
    text = parts.map(([u, q]) => (style === "long" ? `${q} ${UNIT_NAME[u][q === 1 ? 0 : 1]}` : `${q}${u}`)).join(" ");
  }
  return (n < 0 && nonzero ? "-" : "") + text;
}

const UNIT_WORDS: [RegExp, DurUnit][] = [
  [/^(w|wk|wks|weeks?)$/i, "w"],
  [/^(d|days?)$/i, "d"],
  [/^(h|hr|hrs|hours?)$/i, "h"],
  [/^(m|min|mins|minutes?)$/i, "m"],
  [/^(s|sec|secs|seconds?)$/i, "s"],
];

/** 時間長度的輸入 → 天數：「1:30」（時:分）、「1:30:15」、「1h 30m」「2 days 4 hours」；只有數字＝最小的單位（沒設是小時） */
export function parseDuration(text: string, dmin?: DurUnit): number | null {
  let t = text.trim();
  let sign = 1;
  if (t.startsWith("-")) {
    sign = -1;
    t = t.slice(1).trim();
  }
  if (!t) return null;
  const clock = /^(\d+(?:\.\d+)?):(\d{1,2})(?::(\d{1,2}(?:\.\d+)?))?$/.exec(t);
  if (clock) return (sign * (Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3] ?? 0))) / 86400;
  if (/^\d+(\.\d+)?$/.test(t)) return (sign * Number(t) * UNIT_SEC[dmin ?? "h"]) / 86400;
  const re = /(\d+(?:\.\d+)?)\s*([a-z]+)\s*,?\s*/giy;
  let secs = 0;
  let at = 0;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const unit = UNIT_WORDS.find(([w]) => w.test(m![2]))?.[1];
    if (!unit) return null;
    secs += Number(m[1]) * UNIT_SEC[unit];
    at = re.lastIndex;
  }
  return at === t.length && at > 0 ? (sign * secs) / 86400 : null;
}

/** 值照格子的格式寫成文字 */
export function show(v: Value, s?: Style): Shown {
  const fmt = s?.fmt ?? "auto";
  const align = (a: Align) => s?.align ?? a;
  if (v.t === "e") return { text: v.e, align: align("center"), error: v.msg ?? v.e };
  if (fmt === "checkbox") {
    const on = v.t === "b" ? v.b : v.t === "n" ? v.n !== 0 : v.t === "s" ? v.s.trim().toUpperCase() === "TRUE" : false;
    return { text: on ? "TRUE" : "FALSE", align: align("center"), check: on };
  }
  if (fmt === "stars") {
    const max = s?.max ?? 5;
    const n = v.t === "n" ? Math.max(0, Math.min(max, Math.round(v.n))) : 0;
    return { text: String(n), align: align("left"), stars: n, starMax: max };
  }
  // 滑桿、步進器：數字照 Number 的小數位數與千分位，另外給控制項的位置（空的格子也畫控制項）
  if (fmt === "slider" || fmt === "stepper") {
    if (v.t === "s" || v.t === "b") return show(v, { ...s, fmt: "auto" });
    const lo = s?.lo ?? 0;
    const hi = s?.hi ?? 100;
    const n = v.t === "n" ? v.n : null;
    const text = n === null ? "" : signed(n, grouped(Math.abs(n), s?.dec, !!s?.sep), s?.neg ?? "minus").text;
    const pos = n === null || hi <= lo ? 0 : Math.max(0, Math.min(1, (n - lo) / (hi - lo)));
    return fmt === "slider" ? { text, align: align("right"), slider: pos } : { text, align: align("right"), stepper: true };
  }
  // 下拉選單：顯示照 Automatic，多一個 ▾
  if (fmt === "popup") return { ...show(v, { ...s, fmt: "auto" }), popup: true };
  if (v.t === "empty") return { text: "", align: align("left") };
  if (v.t === "b") return { text: v.b ? "TRUE" : "FALSE", align: align("center") };
  if (v.t === "s") return { text: v.s, align: align("left") };
  const n = v.n;
  const kind = fmt === "auto" ? (v.hint === "date" ? "date" : v.hint === "pct" ? "percent" : v.hint === "cur" ? "currency" : "number") : fmt;
  // 負數的寫法：沒有設定時貨幣（明確選了 Currency）是紅色，其他是減號
  const neg: NegStyle = s?.neg ?? (fmt === "currency" ? "red" : "minus");
  let out: { text: string; red: boolean };
  switch (kind) {
    case "date":
      out = { text: dateText(n, s?.df, s?.tf), red: false };
      break;
    case "percent":
      out = signed(n, grouped(Math.abs(n) * 100, s?.dec ?? (fmt === "auto" ? undefined : 0), !!s?.sep) + "%", neg);
      break;
    case "currency":
      out = signed(n, (s?.cur ?? "$") + grouped(Math.abs(n), s?.dec ?? 2, s?.sep ?? true), neg);
      break;
    case "text":
      out = { text: generalNumber(n), red: false };
      break;
    case "fraction":
      out = { text: fractionText(n, s?.frac), red: false };
      break;
    case "base":
      out = { text: baseText(n, s?.base ?? 2, s?.places ?? 0), red: false };
      break;
    case "scientific":
      out = { text: sciText(n, s?.dec ?? 2), red: false };
      break;
    case "duration":
      out = { text: durationText(n, s?.dur, s?.dmax, s?.dmin), red: false };
      break;
    default:
      out = signed(n, grouped(Math.abs(n), s?.dec, !!s?.sep), neg);
  }
  return { text: out.text, align: align(kind === "text" ? "left" : "right"), negative: n < 0, red: out.red || undefined };
}

/** 排序、圖表用：數字或文字 */
export function sortKey(v: Value): number | string | null {
  if (v.t === "n") return v.n;
  if (v.t === "b") return v.b ? 1 : 0;
  if (v.t === "s") return v.s;
  return null;
}

/** 數字（圖表、狀態列的加總）；不是數字回傳 null */
export const numberOf = (v: Value): number | null => (v.t === "n" ? v.n : v.t === "b" ? Number(v.b) : null);
