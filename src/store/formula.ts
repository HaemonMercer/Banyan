// 公式屬性（spec「公式屬性」）：寫法、運算順序、錯誤值、函數都照 Excel。
// 存的時候屬性引用寫成 [#屬性 id]（改名不會壞）；編輯時顯示 [屬性名稱]。日期跟 Excel 一樣是序號（1899/12/30 是 0）。

export type ErrCode = "#VALUE!" | "#DIV/0!" | "#NAME?" | "#REF!" | "#NUM!" | "#N/A";
export interface FDate {
  d: number;
}
export interface FErr {
  e: ErrCode;
  msg?: string;
}
/** 公式裡的值：null 是空白，陣列是多選、關係這類一串值 */
export type FV = number | string | boolean | FDate | null | FErr | FV[];

export const isErr = (v: unknown): v is FErr => typeof v === "object" && v !== null && "e" in v;
export const isDate = (v: unknown): v is FDate => typeof v === "object" && v !== null && "d" in v;

class Fail extends Error {
  constructor(readonly err: FErr) {
    super(err.e);
  }
}
const fail = (e: ErrCode, msg?: string): never => {
  throw new Fail({ e, msg });
};

// ---------- 日期序號 ----------

const DAY = 86400000;
const EPOCH = Date.UTC(1899, 11, 30);
export const serialOf = (day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - EPOCH) / DAY);
export const dayOfSerial = (n: number) => new Date(EPOCH + Math.floor(n) * DAY).toISOString().slice(0, 10);
const ymd = (n: number) => {
  const d = new Date(EPOCH + Math.floor(n) * DAY);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: d.getUTCDay() };
};
const serialYmd = (y: number, m: number, d: number) => Math.round((Date.UTC(y, m - 1, d) - EPOCH) / DAY);

// ---------- 讀字 ----------

type Tok =
  | { t: "num"; v: number; at: number }
  | { t: "str"; v: string; at: number }
  | { t: "ref"; v: string; at: number; end: number }
  | { t: "id"; v: string; at: number }
  | { t: "op"; v: string; at: number };

export class SyntaxErr extends Error {
  constructor(
    msg: string,
    readonly at: number,
    readonly end = at + 1,
  ) {
    super(msg);
  }
}

/** 全形的括號、逗號、引號換成半形（中文輸入法打的也看得懂），長度不變 */
export const normalize = (s: string) =>
  s.replace(/[（）［］，＂“”＝＋－＊／＾＆＜＞％]/g, (c) => ({ "（": "(", "）": ")", "［": "[", "］": "]", "，": ",", "＂": '"', "“": '"', "”": '"', "＝": "=", "＋": "+", "－": "-", "＊": "*", "／": "/", "＾": "^", "＆": "&", "＜": "<", "＞": ">", "％": "%" })[c]!);

export function tokenize(src: string): Tok[] {
  const s = normalize(src);
  const out: Tok[] = [];
  let i = 0;
  if (s.trimStart().startsWith("=")) i = s.indexOf("=") + 1;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const at = i;
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i));
      if (!m) throw new SyntaxErr("看不懂的數字", at);
      out.push({ t: "num", v: Number(m[0]), at });
      i += m[0].length;
    } else if (c === '"') {
      let v = "";
      i++;
      for (;;) {
        if (i >= s.length) throw new SyntaxErr("文字少了結尾的「\"」", at, s.length);
        if (s[i] === '"') {
          if (s[i + 1] === '"') {
            v += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        v += s[i++];
      }
      out.push({ t: "str", v, at });
    } else if (c === "[") {
      const j = s.indexOf("]", i);
      if (j < 0) throw new SyntaxErr("屬性少了結尾的「]」", at, s.length);
      out.push({ t: "ref", v: s.slice(i + 1, j).trim(), at, end: j + 1 });
      i = j + 1;
    } else if (/[\p{L}_]/u.test(c)) {
      const m = /^[\p{L}_][\p{L}\p{N}_.]*/u.exec(s.slice(i))!;
      out.push({ t: "id", v: m[0], at });
      i += m[0].length;
    } else {
      const two = s.slice(i, i + 2);
      const op = ["<>", "<=", ">="].includes(two) ? two : c;
      if (!"+-*/^&=<>(),%".includes(op[0])) throw new SyntaxErr(`看不懂的符號「${c}」`, at);
      out.push({ t: "op", v: op, at });
      i += op.length;
    }
  }
  return out;
}

// ---------- 語法樹 ----------

export type Node =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "ref"; v: string; at: number; end: number }
  | { k: "call"; name: string; args: Node[]; at: number }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "neg"; a: Node }
  | { k: "pct"; a: Node };

/** 照 Excel 的運算順序：比較 < & < 加減 < 乘除 < ^ < 負號 < % */
export function parse(src: string): Node {
  const toks = tokenize(src);
  let i = 0;
  const peek = () => toks[i];
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;
  const end = () => (toks.length ? (toks[toks.length - 1].t === "ref" ? (toks[toks.length - 1] as { end: number }).end : toks[toks.length - 1].at + 1) : 0);
  const binary = (ops: string[], next: () => Node) => () => {
    let a = next();
    while (peek()?.t === "op" && ops.includes(String(peek()!.v))) {
      const op = toks[i++].v as string;
      a = { k: "bin", op, a, b: next() };
    }
    return a;
  };
  const primary = (): Node => {
    const t = toks[i++];
    if (!t) throw new SyntaxErr("公式還沒寫完", end());
    if (t.t === "num") return { k: "num", v: t.v };
    if (t.t === "str") return { k: "str", v: t.v };
    if (t.t === "ref") return { k: "ref", v: t.v, at: t.at, end: t.end };
    if (t.t === "id") {
      if (isOp("(")) {
        i++;
        const args: Node[] = [];
        if (!isOp(")")) {
          for (;;) {
            args.push(isOp(",") || isOp(")") ? { k: "str", v: "" } : compare());
            if (isOp(",")) {
              i++;
              continue;
            }
            break;
          }
        }
        if (!isOp(")")) throw new SyntaxErr("少了一個「)」", peek()?.at ?? end());
        i++;
        return { k: "call", name: t.v.toUpperCase(), args, at: t.at };
      }
      const up = t.v.toUpperCase();
      if (up === "TRUE" || up === "FALSE") return { k: "call", name: up, args: [], at: t.at };
      throw new SyntaxErr(`「${t.v}」要用 [ ] 包起來才是屬性，或後面加 ( ) 才是函數`, t.at, t.at + t.v.length);
    }
    if (t.v === "(") {
      const n = compare();
      if (!isOp(")")) throw new SyntaxErr("少了一個「)」", peek()?.at ?? end());
      i++;
      return n;
    }
    if (t.v === "-" || t.v === "+") {
      const a = postfix();
      return t.v === "-" ? { k: "neg", a } : a;
    }
    throw new SyntaxErr(`這裡不能放「${t.v}」`, t.at);
  };
  const postfix = (): Node => {
    let a = primary();
    while (isOp("%")) {
      i++;
      a = { k: "pct", a };
    }
    return a;
  };
  const power = binary(["^"], postfix);
  const mul = binary(["*", "/"], power);
  const add = binary(["+", "-"], mul);
  const cat = binary(["&"], add);
  const compare = binary(["=", "<>", "<", ">", "<=", ">="], cat);
  if (!toks.length) throw new SyntaxErr("公式是空的", 0);
  const n = compare();
  if (i < toks.length) {
    const t = toks[i];
    throw new SyntaxErr(t.t === "op" && t.v === ")" ? "多了一個「)」" : `這裡不能放「${t.t === "str" ? `"${t.v}"` : t.v}」，是不是少了逗號或運算子？`, t.at);
  }
  return n;
}

/** 公式裡用到的屬性 id（存的寫法 [#id]） */
export function refsOf(stored: string): string[] {
  return [...stored.matchAll(/\[#([^\]]+)\]/g)].map((m) => m[1]);
}

/** [屬性名稱] → [#id]；找不到的名稱原樣留著（算的時候是 #NAME?） */
export function encodeFormula(text: string, props: { id: string; name: string }[]): string {
  return text.replace(/[[［]([^\]］]*)[\]］]/g, (all, name: string) => {
    const n = name.trim();
    if (n.startsWith("#")) return all;
    const p = props.find((x) => x.name === n) ?? (n === "名稱" ? { id: "name" } : undefined);
    return p ? `[#${p.id}]` : `[${n}]`;
  });
}

/** [#id] → [屬性名稱]；屬性被刪掉的寫成 [#REF!] */
export function decodeFormula(stored: string, props: { id: string; name: string }[]): string {
  return stored.replace(/\[#([^\]]+)\]/g, (_, id: string) => {
    if (id === "name") return props.some((p) => p.name === "名稱") ? "[#name]" : "[名稱]";
    const p = props.find((x) => x.id === id);
    return p ? `[${p.name}]` : "[#REF!]";
  });
}

// ---------- 轉型 ----------

const NUMERIC = /^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*%?\s*$/i;

export function toNum(v: FV): number {
  if (isErr(v)) throw new Fail(v);
  if (v === null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (isDate(v)) return v.d;
  if (Array.isArray(v)) return v.length === 1 ? toNum(v[0]) : fail("#VALUE!", "一串值不能直接當數字，用 SUM、COUNTA 這類函數");
  const t = v.replace(/,/g, "");
  if (NUMERIC.test(t)) return t.trim().endsWith("%") ? Number(t.trim().slice(0, -1)) / 100 : Number(t);
  const d = /^\s*(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s*$/.exec(v);
  if (d) return serialYmd(+d[1], +d[2], +d[3]);
  return fail("#VALUE!", `「${v}」不是數字`);
}

/** 一般格式的數字：最多 10 位有效數字 */
export const general = (n: number) => {
  if (!Number.isFinite(n)) return "#NUM!";
  const r = Number(n.toPrecision(10));
  return String(Object.is(r, -0) ? 0 : r);
};

export function toStr(v: FV): string {
  if (isErr(v)) throw new Fail(v);
  if (v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return general(v);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (isDate(v)) return dayOfSerial(v.d).replace(/-/g, "/");
  return v.map((x) => (isErr(x) ? x.e : toStr(x))).join(", ");
}

export function toBool(v: FV): boolean {
  if (isErr(v)) throw new Fail(v);
  if (v === null) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const u = v.trim().toUpperCase();
    if (u === "TRUE") return true;
    if (u === "FALSE") return false;
    return fail("#VALUE!", `「${v}」不是 TRUE 或 FALSE`);
  }
  if (Array.isArray(v)) return v.length > 0 && v.some((x) => toBool(x));
  return toNum(v) !== 0;
}

const flat = (vs: FV[]): FV[] => vs.flatMap((v) => (Array.isArray(v) ? flat(v) : [v]));

// ---------- 算 ----------

export interface Env {
  /** 屬性的值；id 是 "name" 時是卡片名稱 */
  get(id: string): FV;
  /** 今天（YYYY-MM-DD）和現在的時間（0～1） */
  today: string;
  time?: number;
}

type Thunk = () => FV;
interface Fn {
  min: number;
  max?: number;
  lazy?: boolean;
  run(args: Thunk[], env: Env): FV;
}

const cmpRank = (v: FV) => (typeof v === "boolean" ? 2 : typeof v === "string" ? 1 : 0);
function compareValues(a: FV, b: FV): number {
  if (isErr(a)) throw new Fail(a);
  if (isErr(b)) throw new Fail(b);
  if (Array.isArray(a)) a = a.length ? a[0] : null;
  if (Array.isArray(b)) b = b.length ? b[0] : null;
  // 空白和對方同一種：數字當 0、文字當 ""、布林當 FALSE
  if (a === null) a = typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
  if (b === null) b = typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
  if (isDate(a)) a = a.d;
  if (isDate(b)) b = b.d;
  const ra = cmpRank(a);
  const rb = cmpRank(b);
  if (ra !== rb) return ra - rb;
  if (typeof a === "string") return a.toLowerCase().localeCompare((b as string).toLowerCase(), "zh-Hant");
  return Number(a) - Number(b);
}

const nums = (args: Thunk[], strict = false): number[] =>
  flat(args.map((a) => a())).flatMap((v) => {
    if (isErr(v)) throw new Fail(v);
    if (typeof v === "number") return [v];
    if (isDate(v)) return [v.d];
    if (strict && (typeof v === "boolean" || (typeof v === "string" && v !== ""))) return [toNum(v)];
    return [];
  });

const roundTo = (n: number, digits: number, mode: "half" | "up" | "down") => {
  const f = 10 ** digits;
  const x = Math.abs(n) * f;
  const fixed = Number(x.toPrecision(15));
  const r = mode === "half" ? Math.floor(fixed + 0.5) : mode === "up" ? Math.ceil(fixed) : Math.floor(fixed);
  return (Math.sign(n) * r) / f;
};

const dateArg = (v: FV) => toNum(v);
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y: number, m: number) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
const addMonths = (serial: number, n: number) => {
  const { y, m, d } = ymd(serial);
  const t = y * 12 + (m - 1) + n;
  const ny = Math.floor(t / 12);
  const nm = (t % 12) + 1;
  return serialYmd(ny, nm, Math.min(d, daysIn(ny, nm)));
};
const workday = (n: number) => {
  const w = ymd(n).w;
  return w !== 0 && w !== 6;
};

const WEEK_CN = "日一二三四五六";
const WEEK_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** TEXT 的格式碼：日期（yyyy、m、d、ddd、aaa…）和數字（0、0.00、#,##0、0%） */
export function textFormat(v: FV, fmt: string): string {
  const f = fmt;
  if (/[ymdhsa]/i.test(f.replace(/"[^"]*"/g, "")) && !/^[#0,.%]+$/.test(f)) {
    const n = toNum(v);
    const { y, m, d, w } = ymd(n);
    const frac = n - Math.floor(n);
    const hh = Math.floor(frac * 24 + 1e-9);
    const mi = Math.floor((frac * 1440 + 1e-9) % 60);
    const ss = Math.floor((frac * 86400 + 1e-6) % 60);
    const p2 = (x: number) => String(x).padStart(2, "0");
    let out = "";
    let prevHour = false;
    for (let i = 0; i < f.length; ) {
      if (f[i] === '"') {
        const j = f.indexOf('"', i + 1);
        out += f.slice(i + 1, j < 0 ? f.length : j);
        i = j < 0 ? f.length : j + 1;
        continue;
      }
      const m2 = /^(yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|aaaa|aaa|hh|h|ss|s)/i.exec(f.slice(i));
      if (!m2) {
        out += f[i++];
        continue;
      }
      const tok = m2[0].toLowerCase();
      i += tok.length;
      switch (tok) {
        case "yyyy":
          out += String(y);
          break;
        case "yy":
          out += p2(y % 100);
          break;
        case "mmmm":
          out += MONTH_EN[m - 1];
          break;
        case "mmm":
          out += MONTH_EN[m - 1].slice(0, 3);
          break;
        case "mm":
          out += prevHour ? p2(mi) : p2(m);
          break;
        case "m":
          out += prevHour ? String(mi) : String(m);
          break;
        case "dddd":
          out += WEEK_EN[w];
          break;
        case "ddd":
          out += WEEK_EN[w].slice(0, 3);
          break;
        case "dd":
          out += p2(d);
          break;
        case "d":
          out += String(d);
          break;
        case "aaaa":
          out += `星期${WEEK_CN[w]}`;
          break;
        case "aaa":
          out += WEEK_CN[w];
          break;
        case "hh":
          out += p2(hh);
          break;
        case "h":
          out += String(hh);
          break;
        case "ss":
          out += p2(ss);
          break;
        case "s":
          out += String(ss);
          break;
      }
      prevHour = tok === "h" || tok === "hh";
    }
    return out;
  }
  return numberFormat(toNum(v), f);
}

/** 數字的格式碼：0、0.00、#,##0、0%、前後的文字 */
export function numberFormat(n: number, f: string): string {
  const m = /^([^#0]*)([#0,]*)(\.([0#]+))?(%?)(.*)$/.exec(f);
  if (!m || !m[2]) return general(n) + f;
  const [, pre, int, , dec = "", pct, post] = m;
  const x = pct ? n * 100 : n;
  const decimals = dec.replace(/#/g, "").length;
  const maxDec = dec.length;
  let s = roundTo(Math.abs(x), maxDec, "half").toFixed(maxDec);
  if (maxDec > decimals) s = s.replace(new RegExp(`0{1,${maxDec - decimals}}$`), "").replace(/\.$/, "");
  let [ip, dp] = s.split(".");
  const minInt = (int.replace(/[#,]/g, "").length || 0);
  if (minInt === 0 && ip === "0") ip = "";
  ip = ip.padStart(minInt, "0");
  if (int.includes(",")) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${x < 0 && Number(s) !== 0 ? "-" : ""}${pre}${ip}${dp ? `.${dp}` : ""}${pct}${post}`;
}

const text = (a: Thunk) => toStr(a());
const num = (a: Thunk) => toNum(a());
const int = (a: Thunk) => Math.trunc(toNum(a()));
const opt = (a: Thunk | undefined, d: number) => (a ? toNum(a()) : d);
const date = (n: number): FDate => {
  if (!Number.isFinite(n) || n < 0 || n > 2958465) fail("#NUM!", "日期超出範圍");
  return { d: n };
};

export const FUNCTIONS: Record<string, Fn> = {
  // 邏輯
  IF: { min: 1, max: 3, lazy: true, run: ([c, a, b]) => (toBool(c()) ? (a ? a() : true) : b ? b() : false) },
  IFS: {
    min: 2,
    lazy: true,
    run: (args) => {
      for (let i = 0; i + 1 < args.length; i += 2) if (toBool(args[i]())) return args[i + 1]();
      return fail("#N/A", "沒有一個條件成立");
    },
  },
  AND: { min: 1, run: (args) => flat(args.map((a) => a())).every((v) => v === null || toBool(v)) },
  OR: { min: 1, run: (args) => flat(args.map((a) => a())).some((v) => v !== null && toBool(v)) },
  NOT: { min: 1, max: 1, run: ([a]) => !toBool(a()) },
  XOR: { min: 1, run: (args) => flat(args.map((a) => a())).filter((v) => v !== null && toBool(v)).length % 2 === 1 },
  IFERROR: {
    min: 2,
    max: 2,
    lazy: true,
    run: ([a, b]) => {
      try {
        const v = a();
        return isErr(v) ? b() : v;
      } catch (e) {
        if (e instanceof Fail) return b();
        throw e;
      }
    },
  },
  IFNA: {
    min: 2,
    max: 2,
    lazy: true,
    run: ([a, b]) => {
      try {
        const v = a();
        return isErr(v) && v.e === "#N/A" ? b() : v;
      } catch (e) {
        if (e instanceof Fail && e.err.e === "#N/A") return b();
        throw e;
      }
    },
  },
  SWITCH: {
    min: 3,
    lazy: true,
    run: ([x, ...rest]) => {
      const v = x();
      for (let i = 0; i + 1 < rest.length; i += 2) if (compareValues(v, rest[i]()) === 0) return rest[i + 1]();
      return rest.length % 2 ? rest[rest.length - 1]() : fail("#N/A", "沒有符合的值");
    },
  },
  TRUE: { min: 0, max: 0, run: () => true },
  FALSE: { min: 0, max: 0, run: () => false },
  NA: { min: 0, max: 0, run: () => fail("#N/A") },
  // 數學
  SUM: { min: 1, run: (args) => nums(args).reduce((a, b) => a + b, 0) },
  AVERAGE: {
    min: 1,
    run: (args) => {
      const ns = nums(args);
      return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : fail("#DIV/0!", "沒有數字可以平均");
    },
  },
  MIN: { min: 1, run: (args) => (nums(args).length ? Math.min(...nums(args)) : 0) },
  MAX: { min: 1, run: (args) => (nums(args).length ? Math.max(...nums(args)) : 0) },
  COUNT: { min: 1, run: (args) => nums(args).length },
  COUNTA: { min: 1, run: (args) => flat(args.map((a) => a())).filter((v) => v !== null && v !== "").length },
  ROUND: { min: 1, max: 2, run: ([a, b]) => roundTo(num(a), b ? int(b) : 0, "half") },
  ROUNDUP: { min: 1, max: 2, run: ([a, b]) => roundTo(num(a), b ? int(b) : 0, "up") },
  ROUNDDOWN: { min: 1, max: 2, run: ([a, b]) => roundTo(num(a), b ? int(b) : 0, "down") },
  INT: { min: 1, max: 1, run: ([a]) => Math.floor(num(a)) },
  ABS: { min: 1, max: 1, run: ([a]) => Math.abs(num(a)) },
  MOD: {
    min: 2,
    max: 2,
    run: ([a, b]) => {
      const n = num(a);
      const d = num(b);
      if (d === 0) fail("#DIV/0!", "除以 0");
      return n - d * Math.floor(n / d);
    },
  },
  POWER: { min: 2, max: 2, run: ([a, b]) => pow(num(a), num(b)) },
  SQRT: { min: 1, max: 1, run: ([a]) => (num(a) < 0 ? fail("#NUM!", "負數不能開根號") : Math.sqrt(num(a))) },
  CEILING: {
    min: 1,
    max: 2,
    run: ([a, b]) => {
      const n = num(a);
      const s = opt(b, 1);
      if (s === 0) return 0;
      if (n > 0 && s < 0) fail("#NUM!", "數字和基數的正負號要一樣");
      return Math.ceil(Number((n / s).toPrecision(15))) * s;
    },
  },
  FLOOR: {
    min: 1,
    max: 2,
    run: ([a, b]) => {
      const n = num(a);
      const s = opt(b, 1);
      if (s === 0) return fail("#DIV/0!", "基數不能是 0");
      if (n > 0 && s < 0) fail("#NUM!", "數字和基數的正負號要一樣");
      return Math.floor(Number((n / s).toPrecision(15))) * s;
    },
  },
  SIGN: { min: 1, max: 1, run: ([a]) => Math.sign(num(a)) },
  PRODUCT: { min: 1, run: (args) => nums(args).reduce((a, b) => a * b, 1) },
  MEDIAN: {
    min: 1,
    run: (args) => {
      const ns = nums(args).sort((a, b) => a - b);
      if (!ns.length) return fail("#NUM!", "沒有數字");
      const h = ns.length / 2;
      return ns.length % 2 ? ns[Math.floor(h)] : (ns[h - 1] + ns[h]) / 2;
    },
  },
  // 文字
  CONCAT: { min: 1, run: (args) => flat(args.map((a) => a())).map(toStr).join("") },
  CONCATENATE: { min: 1, run: (args) => args.map(text).join("") },
  TEXTJOIN: {
    min: 3,
    run: ([d, skip, ...rest]) => {
      const sep = text(d);
      const ignore = toBool(skip());
      return flat(rest.map((a) => a()))
        .map(toStr)
        .filter((s) => !ignore || s !== "")
        .join(sep);
    },
  },
  LEFT: { min: 1, max: 2, run: ([a, n]) => [...text(a)].slice(0, nonNeg(opt(n, 1))).join("") },
  RIGHT: {
    min: 1,
    max: 2,
    run: ([a, n]) => {
      const cs = [...text(a)];
      const k = nonNeg(opt(n, 1));
      return k ? cs.slice(-k).join("") : "";
    },
  },
  MID: {
    min: 3,
    max: 3,
    run: ([a, s, n]) => {
      const st = Math.trunc(num(s));
      if (st < 1) fail("#VALUE!", "開始的位置要從 1 起算");
      return [...text(a)].slice(st - 1, st - 1 + nonNeg(num(n))).join("");
    },
  },
  LEN: { min: 1, max: 1, run: ([a]) => [...text(a)].length },
  FIND: { min: 2, max: 3, run: ([f, w, s]) => find(text(f), text(w), opt(s, 1), false) },
  SEARCH: { min: 2, max: 3, run: ([f, w, s]) => find(text(f), text(w), opt(s, 1), true) },
  SUBSTITUTE: {
    min: 3,
    max: 4,
    run: ([a, o, n, k]) => {
      const t = text(a);
      const old = text(o);
      const nw = text(n);
      if (!old) return t;
      if (!k) return t.split(old).join(nw);
      const which = Math.trunc(num(k));
      if (which < 1) fail("#VALUE!", "第幾個要從 1 起算");
      let at = -1;
      for (let i = 0; i < which; i++) {
        at = t.indexOf(old, at + 1);
        if (at < 0) return t;
      }
      return t.slice(0, at) + nw + t.slice(at + old.length);
    },
  },
  REPLACE: {
    min: 4,
    max: 4,
    run: ([a, s, n, nw]) => {
      const cs = [...text(a)];
      const st = Math.trunc(num(s));
      if (st < 1) fail("#VALUE!", "開始的位置要從 1 起算");
      cs.splice(st - 1, nonNeg(num(n)), text(nw));
      return cs.join("");
    },
  },
  UPPER: { min: 1, max: 1, run: ([a]) => text(a).toUpperCase() },
  LOWER: { min: 1, max: 1, run: ([a]) => text(a).toLowerCase() },
  PROPER: { min: 1, max: 1, run: ([a]) => text(a).toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, p: string, c: string) => p + c.toUpperCase()) },
  TRIM: { min: 1, max: 1, run: ([a]) => text(a).trim().replace(/ {2,}/g, " ") },
  REPT: { min: 2, max: 2, run: ([a, n]) => text(a).repeat(nonNeg(num(n))) },
  TEXT: { min: 2, max: 2, run: ([a, f]) => textFormat(a(), text(f)) },
  VALUE: { min: 1, max: 1, run: ([a]) => toNum(text(a) as FV) },
  EXACT: { min: 2, max: 2, run: ([a, b]) => text(a) === text(b) },
  // 日期
  TODAY: { min: 0, max: 0, run: (_, env) => date(serialOf(env.today)) },
  NOW: { min: 0, max: 0, run: (_, env) => date(serialOf(env.today) + (env.time ?? 0)) },
  DATE: { min: 3, max: 3, run: ([y, m, d]) => date(serialYmd(int(y) < 1900 ? int(y) + 1900 : int(y), int(m), int(d))) },
  YEAR: { min: 1, max: 1, run: ([a]) => ymd(dateArg(a())).y },
  MONTH: { min: 1, max: 1, run: ([a]) => ymd(dateArg(a())).m },
  DAY: { min: 1, max: 1, run: ([a]) => ymd(dateArg(a())).d },
  WEEKDAY: {
    min: 1,
    max: 2,
    run: ([a, t]) => {
      const w = ymd(dateArg(a())).w;
      const type = opt(t, 1);
      if (type === 1) return w + 1;
      if (type === 2) return ((w + 6) % 7) + 1;
      if (type === 3) return (w + 6) % 7;
      return fail("#NUM!", "類型只能是 1、2、3");
    },
  },
  WEEKNUM: {
    min: 1,
    max: 2,
    run: ([a, t]) => {
      const n = Math.floor(dateArg(a()));
      const { y } = ymd(n);
      const jan1 = serialYmd(y, 1, 1);
      const start = opt(t, 1) === 2 ? 1 : 0;
      const offset = (ymd(jan1).w - start + 7) % 7;
      return Math.floor((n - jan1 + offset) / 7) + 1;
    },
  },
  EDATE: { min: 2, max: 2, run: ([a, m]) => date(addMonths(dateArg(a()), int(m))) },
  EOMONTH: {
    min: 2,
    max: 2,
    run: ([a, m]) => {
      const s = addMonths(dateArg(a()), int(m));
      const { y, m: mm } = ymd(s);
      return date(serialYmd(y, mm, daysIn(y, mm)));
    },
  },
  DATEDIF: {
    min: 3,
    max: 3,
    run: ([a, b, u]) => {
      const s = Math.floor(dateArg(a()));
      const e = Math.floor(dateArg(b()));
      if (s > e) fail("#NUM!", "開始日期不能晚於結束日期");
      const A = ymd(s);
      const B = ymd(e);
      let months = (B.y - A.y) * 12 + (B.m - A.m);
      if (B.d < A.d) months--;
      switch (text(u).toUpperCase()) {
        case "Y":
          return Math.floor(months / 12);
        case "M":
          return months;
        case "D":
          return e - s;
        case "YM":
          return months % 12;
        case "MD": {
          if (B.d >= A.d) return B.d - A.d;
          const py = B.m === 1 ? B.y - 1 : B.y;
          const pm = B.m === 1 ? 12 : B.m - 1;
          return e - serialYmd(py, pm, Math.min(A.d, daysIn(py, pm)));
        }
        case "YD": {
          let start = serialYmd(B.y, A.m, A.d);
          if (start > e) start = serialYmd(B.y - 1, A.m, A.d);
          return e - start;
        }
      }
      return fail("#NUM!", "單位只能是 Y、M、D、YM、MD、YD");
    },
  },
  DAYS: { min: 2, max: 2, run: ([e, s]) => Math.floor(dateArg(e())) - Math.floor(dateArg(s())) },
  NETWORKDAYS: {
    min: 2,
    max: 2,
    run: ([a, b]) => {
      let s = Math.floor(dateArg(a()));
      let e = Math.floor(dateArg(b()));
      const sign = s > e ? -1 : 1;
      if (s > e) [s, e] = [e, s];
      if (e - s > 36600) fail("#NUM!", "日期差太多");
      let n = 0;
      for (let d = s; d <= e; d++) if (workday(d)) n++;
      return sign * n;
    },
  },
  WORKDAY: {
    min: 2,
    max: 2,
    run: ([a, b]) => {
      let d = Math.floor(dateArg(a()));
      let n = int(b);
      if (Math.abs(n) > 26000) fail("#NUM!", "天數太多");
      const step = n < 0 ? -1 : 1;
      while (n !== 0) {
        d += step;
        if (workday(d)) n -= step;
      }
      return date(d);
    },
  },
  // 資訊
  ISBLANK: { min: 1, max: 1, run: ([a]) => safe(a, (v) => v === null || (Array.isArray(v) && !v.length)) },
  ISNUMBER: { min: 1, max: 1, run: ([a]) => safe(a, (v) => typeof v === "number" || isDate(v)) },
  ISTEXT: { min: 1, max: 1, run: ([a]) => safe(a, (v) => typeof v === "string") },
  ISERROR: { min: 1, max: 1, run: ([a]) => safe(a, (v) => isErr(v)) },
  ISLOGICAL: { min: 1, max: 1, run: ([a]) => safe(a, (v) => typeof v === "boolean") },
};
FUNCTIONS.ISERROR.lazy = true;
FUNCTIONS.ISBLANK.lazy = FUNCTIONS.ISNUMBER.lazy = FUNCTIONS.ISTEXT.lazy = FUNCTIONS.ISLOGICAL.lazy = true;

function safe(a: Thunk, f: (v: FV) => boolean): boolean {
  try {
    return f(a());
  } catch (e) {
    if (e instanceof Fail) return f(e.err);
    throw e;
  }
}
function nonNeg(n: number) {
  if (n < 0) fail("#VALUE!", "個數不能是負的");
  return Math.trunc(n);
}
function pow(a: number, b: number) {
  if (a === 0 && b <= 0) fail(b === 0 ? "#NUM!" : "#DIV/0!", "0 的這個次方沒有定義");
  const r = a ** b;
  return Number.isFinite(r) ? r : fail("#NUM!", "結果太大或沒有定義");
}
function find(needle: string, hay: string, start: number, ci: boolean) {
  const s = Math.trunc(start);
  if (s < 1 || s > hay.length + 1) fail("#VALUE!", "開始的位置超出範圍");
  const at = ci ? hay.toLowerCase().indexOf(needle.toLowerCase(), s - 1) : hay.indexOf(needle, s - 1);
  return at < 0 ? fail("#VALUE!", `找不到「${needle}」`) : at + 1;
}

function arith(op: string, a: FV, b: FV): FV {
  if (op === "&") return toStr(a) + toStr(b);
  if (["=", "<>", "<", ">", "<=", ">="].includes(op)) {
    const c = compareValues(a, b);
    return op === "=" ? c === 0 : op === "<>" ? c !== 0 : op === "<" ? c < 0 : op === ">" ? c > 0 : op === "<=" ? c <= 0 : c >= 0;
  }
  const x = toNum(a);
  const y = toNum(b);
  switch (op) {
    case "+":
      return isDate(a) !== isDate(b) ? date(x + y) : x + y;
    case "-":
      return isDate(a) && !isDate(b) ? date(x - y) : x - y;
    case "*":
      return x * y;
    case "/":
      return y === 0 ? fail("#DIV/0!", "除以 0") : x / y;
    case "^":
      return pow(x, y);
  }
  return fail("#VALUE!");
}

function evalNode(n: Node, env: Env): FV {
  switch (n.k) {
    case "num":
      return n.v;
    case "str":
      return n.v;
    case "ref": {
      if (n.v === "#REF!") return fail("#REF!", "用到的屬性被刪掉了");
      if (!n.v.startsWith("#")) return fail("#NAME?", `沒有叫「${n.v}」的屬性`);
      const v = env.get(n.v.slice(1));
      if (isErr(v)) throw new Fail(v);
      return v;
    }
    case "neg":
      return -toNum(evalNode(n.a, env));
    case "pct":
      return toNum(evalNode(n.a, env)) / 100;
    case "bin":
      return arith(n.op, evalNode(n.a, env), evalNode(n.b, env));
    case "call": {
      const f = FUNCTIONS[n.name];
      if (!f) return fail("#NAME?", `Banyan 還沒有 ${n.name} 這個函數${["VLOOKUP", "XLOOKUP", "HLOOKUP", "INDEX", "MATCH", "LOOKUP"].includes(n.name) ? "；可以用關係和彙總" : ""}`);
      if (n.args.length < f.min || (f.max !== undefined && n.args.length > f.max))
        return fail("#VALUE!", `${n.name} 要 ${f.min === (f.max ?? Infinity) ? f.min : f.max === undefined ? `至少 ${f.min}` : `${f.min}～${f.max}`} 個參數`);
      const thunks: Thunk[] = n.args.map((a) => () => evalNode(a, env));
      if (!f.lazy)
        thunks.forEach((t, i) => {
          const v = t();
          if (isErr(v)) throw new Fail(v);
          thunks[i] = () => v;
        });
      return f.run(thunks, env);
    }
  }
}

/** 算一個公式（存的寫法）；語法錯誤、算的錯誤都回傳錯誤值 */
export function evaluate(stored: string, env: Env): FV {
  let tree: Node;
  try {
    tree = parse(stored);
  } catch (e) {
    if (e instanceof SyntaxErr) return { e: "#VALUE!", msg: `語法錯誤：${e.message}` };
    throw e;
  }
  return run(tree, env);
}

export function run(tree: Node, env: Env): FV {
  try {
    const v = evalNode(tree, env);
    if (typeof v === "number" && !Number.isFinite(v)) return { e: "#NUM!", msg: "結果太大或沒有定義" };
    return v;
  } catch (e) {
    if (e instanceof Fail) return e.err;
    if (e instanceof RangeError) return { e: "#NUM!", msg: "算不出來" };
    throw e;
  }
}

// ---------- 說明（公式編輯器右邊） ----------

export type FnCategory = "邏輯" | "數學" | "文字" | "日期" | "資訊";
export const FN_HELP: Record<string, { cat: FnCategory; sig: string; desc: string; ex?: string; out?: string }> = {
  IF: { cat: "邏輯", sig: "IF(條件, 是的話, 不是的話)", desc: "條件成立時傳回第一個值，不成立傳回第二個。", ex: 'IF([數量]>10,"多","少")', out: '"多"' },
  IFS: { cat: "邏輯", sig: "IFS(條件1, 值1, 條件2, 值2, …)", desc: "傳回第一個成立的條件後面的值；都不成立是 #N/A。", ex: 'IFS([分數]>=90,"A",[分數]>=60,"B",TRUE,"C")' },
  AND: { cat: "邏輯", sig: "AND(條件1, 條件2, …)", desc: "全部都成立才是 TRUE。", ex: "AND([完成],[數量]>0)" },
  OR: { cat: "邏輯", sig: "OR(條件1, 條件2, …)", desc: "有一個成立就是 TRUE。" },
  NOT: { cat: "邏輯", sig: "NOT(條件)", desc: "TRUE 變 FALSE、FALSE 變 TRUE。" },
  XOR: { cat: "邏輯", sig: "XOR(條件1, 條件2, …)", desc: "成立的個數是奇數時是 TRUE。" },
  IFERROR: { cat: "邏輯", sig: "IFERROR(值, 錯誤時)", desc: "值是錯誤時改用第二個。", ex: "IFERROR([金額]/[數量],0)" },
  IFNA: { cat: "邏輯", sig: "IFNA(值, #N/A 時)", desc: "值是 #N/A 時改用第二個。" },
  SWITCH: { cat: "邏輯", sig: "SWITCH(值, 比對1, 結果1, …, [都不符合時])", desc: "找出和值一樣的那一個，傳回它的結果。", ex: 'SWITCH([狀態],"完成","✓","進行中","…","")' },
  TRUE: { cat: "邏輯", sig: "TRUE()", desc: "邏輯值 TRUE。" },
  FALSE: { cat: "邏輯", sig: "FALSE()", desc: "邏輯值 FALSE。" },
  SUM: { cat: "數學", sig: "SUM(數字1, 數字2, …)", desc: "加總。", ex: "SUM([數量],[贈品])" },
  AVERAGE: { cat: "數學", sig: "AVERAGE(數字1, 數字2, …)", desc: "平均。" },
  MIN: { cat: "數學", sig: "MIN(數字1, 數字2, …)", desc: "最小的數字。" },
  MAX: { cat: "數學", sig: "MAX(數字1, 數字2, …)", desc: "最大的數字。" },
  COUNT: { cat: "數學", sig: "COUNT(值1, 值2, …)", desc: "有幾個是數字。" },
  COUNTA: { cat: "數學", sig: "COUNTA(值1, 值2, …)", desc: "有幾個不是空白；多選、關係會算裡面有幾個。", ex: "COUNTA([相關筆記])" },
  ROUND: { cat: "數學", sig: "ROUND(數字, 位數)", desc: "四捨五入到第幾位小數。", ex: "ROUND(3.146,2)", out: "3.15" },
  ROUNDUP: { cat: "數學", sig: "ROUNDUP(數字, 位數)", desc: "無條件進位。" },
  ROUNDDOWN: { cat: "數學", sig: "ROUNDDOWN(數字, 位數)", desc: "無條件捨去。" },
  INT: { cat: "數學", sig: "INT(數字)", desc: "往下取整數。" },
  ABS: { cat: "數學", sig: "ABS(數字)", desc: "絕對值。" },
  MOD: { cat: "數學", sig: "MOD(數字, 除數)", desc: "相除的餘數（正負號跟除數一樣）。" },
  POWER: { cat: "數學", sig: "POWER(數字, 次方)", desc: "幾次方，和 ^ 一樣。" },
  SQRT: { cat: "數學", sig: "SQRT(數字)", desc: "平方根。" },
  CEILING: { cat: "數學", sig: "CEILING(數字, 基數)", desc: "往上進位到基數的倍數。", ex: "CEILING(23,5)", out: "25" },
  FLOOR: { cat: "數學", sig: "FLOOR(數字, 基數)", desc: "往下捨去到基數的倍數。" },
  SIGN: { cat: "數學", sig: "SIGN(數字)", desc: "正數 1、負數 -1、0 是 0。" },
  PRODUCT: { cat: "數學", sig: "PRODUCT(數字1, 數字2, …)", desc: "相乘。" },
  MEDIAN: { cat: "數學", sig: "MEDIAN(數字1, 數字2, …)", desc: "中位數。" },
  CONCAT: { cat: "文字", sig: "CONCAT(文字1, 文字2, …)", desc: "把文字接起來，和 & 一樣。" },
  CONCATENATE: { cat: "文字", sig: "CONCATENATE(文字1, 文字2, …)", desc: "把文字接起來（舊的寫法）。" },
  TEXTJOIN: { cat: "文字", sig: "TEXTJOIN(分隔, 略過空白, 文字1, …)", desc: "用分隔符號把文字接起來。", ex: 'TEXTJOIN("、",TRUE,[標籤])' },
  LEFT: { cat: "文字", sig: "LEFT(文字, 個數)", desc: "從左邊取幾個字。" },
  RIGHT: { cat: "文字", sig: "RIGHT(文字, 個數)", desc: "從右邊取幾個字。" },
  MID: { cat: "文字", sig: "MID(文字, 開始, 個數)", desc: "從第幾個字開始取幾個字。" },
  LEN: { cat: "文字", sig: "LEN(文字)", desc: "有幾個字。" },
  FIND: { cat: "文字", sig: "FIND(找什麼, 文字, [開始])", desc: "在第幾個字找到（分大小寫）；找不到是 #VALUE!。" },
  SEARCH: { cat: "文字", sig: "SEARCH(找什麼, 文字, [開始])", desc: "在第幾個字找到（不分大小寫）。" },
  SUBSTITUTE: { cat: "文字", sig: "SUBSTITUTE(文字, 舊的, 新的, [第幾個])", desc: "把文字裡的舊字換成新字。" },
  REPLACE: { cat: "文字", sig: "REPLACE(文字, 開始, 個數, 新的)", desc: "把某個位置的幾個字換掉。" },
  UPPER: { cat: "文字", sig: "UPPER(文字)", desc: "英文變大寫。" },
  LOWER: { cat: "文字", sig: "LOWER(文字)", desc: "英文變小寫。" },
  PROPER: { cat: "文字", sig: "PROPER(文字)", desc: "每個英文字的第一個字母大寫。" },
  TRIM: { cat: "文字", sig: "TRIM(文字)", desc: "去掉前後的空白，中間連續的空白只留一個。" },
  REPT: { cat: "文字", sig: "REPT(文字, 次數)", desc: "把文字重複幾次。", ex: 'REPT("★",[評分])' },
  TEXT: { cat: "文字", sig: "TEXT(值, 格式)", desc: "照格式變成文字；日期用 yyyy、mm、dd、aaa（星期），數字用 0.00、#,##0、0%。", ex: 'TEXT([日期],"m月d日")', out: '"12月25日"' },
  VALUE: { cat: "文字", sig: "VALUE(文字)", desc: "把文字變成數字。" },
  EXACT: { cat: "文字", sig: "EXACT(文字1, 文字2)", desc: "兩段文字完全一樣（分大小寫）。" },
  TODAY: { cat: "日期", sig: "TODAY()", desc: "今天的日期。", ex: "[截止日]-TODAY()", out: "還剩幾天" },
  NOW: { cat: "日期", sig: "NOW()", desc: "現在的日期和時間。" },
  DATE: { cat: "日期", sig: "DATE(年, 月, 日)", desc: "用年、月、日組成日期；超過的月、日會往後算。", ex: "DATE(2026,12,25)" },
  YEAR: { cat: "日期", sig: "YEAR(日期)", desc: "日期的年。" },
  MONTH: { cat: "日期", sig: "MONTH(日期)", desc: "日期的月。" },
  DAY: { cat: "日期", sig: "DAY(日期)", desc: "日期的日。" },
  WEEKDAY: { cat: "日期", sig: "WEEKDAY(日期, [類型])", desc: "星期幾：類型 1 是星期日＝1（預設），2 是星期一＝1，3 是星期一＝0。" },
  WEEKNUM: { cat: "日期", sig: "WEEKNUM(日期, [類型])", desc: "一年裡的第幾週；類型 1 從星期日開始，2 從星期一。" },
  EDATE: { cat: "日期", sig: "EDATE(日期, 月數)", desc: "幾個月之後（或之前）的同一天。" },
  EOMONTH: { cat: "日期", sig: "EOMONTH(日期, 月數)", desc: "幾個月之後那個月的最後一天。" },
  DATEDIF: { cat: "日期", sig: "DATEDIF(開始, 結束, 單位)", desc: '兩個日期差幾年（"Y"）、幾個月（"M"）、幾天（"D"）。', ex: 'DATEDIF([生日],TODAY(),"Y")', out: "幾歲" },
  DAYS: { cat: "日期", sig: "DAYS(結束, 開始)", desc: "兩個日期差幾天。" },
  NETWORKDAYS: { cat: "日期", sig: "NETWORKDAYS(開始, 結束)", desc: "兩個日期之間有幾個工作天（星期一到五，含頭尾）。" },
  WORKDAY: { cat: "日期", sig: "WORKDAY(開始, 天數)", desc: "幾個工作天之後的日期。" },
  ISBLANK: { cat: "資訊", sig: "ISBLANK(值)", desc: "是不是空白。" },
  ISNUMBER: { cat: "資訊", sig: "ISNUMBER(值)", desc: "是不是數字。" },
  ISTEXT: { cat: "資訊", sig: "ISTEXT(值)", desc: "是不是文字。" },
  ISERROR: { cat: "資訊", sig: "ISERROR(值)", desc: "是不是錯誤值。" },
  ISLOGICAL: { cat: "資訊", sig: "ISLOGICAL(值)", desc: "是不是 TRUE 或 FALSE。" },
};
export const FN_CATEGORIES: FnCategory[] = ["邏輯", "數學", "文字", "日期", "資訊"];
