// 作品的程式碼：找出參數、改參數的值、加上「跑太久就中斷」的檢查（spec「互動畫布」）。不執行程式，只看文字。
import { parse, type Node } from "acorn";

export type Param = { name: string; label: string; at: [number, number] } & (
  | { kind: "num"; value: number; min: number; max: number; step: number }
  | { kind: "color"; value: string }
  | { kind: "bool"; value: boolean }
  | { kind: "text"; value: string }
  | { kind: "pick"; value: string; options: string[] }
);
export type ParamValue = number | string | boolean;

type Any = Node & Record<string, unknown>;
const OPTS = { ecmaVersion: "latest", sourceType: "script", allowAwaitOutsideFunction: false, locations: true } as const;

const kids = (n: Any): Any[] => Object.entries(n).flatMap(([k, v]) => (k === "loc" ? [] : (Array.isArray(v) ? v : [v]).filter((x): x is Any => !!x && typeof (x as Any).type === "string")));
const walk = (n: Any, f: (n: Any) => void) => {
  f(n);
  kids(n).forEach((k) => walk(k, f));
};

/** 語法錯誤；line 從 1 開始 */
export class CodeError extends Error {
  constructor(message: string, public line: number) {
    super(message);
  }
}
const read = (code: string): Any => {
  try {
    return parse(code, OPTS) as unknown as Any;
  } catch (e) {
    const x = e as Error & { loc?: { line: number } };
    throw new CodeError(x.message.replace(/ \(\d+:\d+\)$/, ""), x.loc?.line ?? 0);
  }
};

const RANGE = /^\s*(-?\d*\.?\d+)\s*[~～]\s*(-?\d*\.?\d+)(?:\s*[,，]\s*(\d*\.?\d+))?\s*$/;
const HEX = /^#([\da-f]{3}|[\da-f]{6})$/i;

/** 最上面的 let／var，後面的註解寫範圍；看不懂的程式沒有參數 */
export function paramsOf(code: string): Param[] {
  let ast: Any;
  try {
    ast = read(code);
  } catch {
    return [];
  }
  const out: Param[] = [];
  for (const s of ast.body as Any[]) {
    if (s.type !== "VariableDeclaration" || s.kind === "const") continue;
    const list = s.declarations as Any[];
    if (list.length !== 1) continue;
    const id = list[0].id as Any;
    const init = list[0].init as Any | null;
    if (id.type !== "Identifier" || !init) continue;
    const line = code.slice(s.end).split("\n", 1)[0];
    const note = /^\s*;?\s*\/\/(.*)$/.exec(line)?.[1].trim() ?? "";
    const neg = init.type === "UnaryExpression" && init.operator === "-";
    const v = neg ? (init.argument as Any).value : init.type === "Literal" ? init.value : undefined;
    const base = { name: id.name as string, label: id.name as string, at: [init.start, init.end] as [number, number] };
    if (typeof v === "number") {
      const r = RANGE.exec(note);
      if (!r) continue;
      const [a, b] = [Number(r[1]), Number(r[2])];
      if (!(a < b)) continue;
      // 兩邊都是整數就一次跳 1，範圍很小時切細一點
      const step = Number(r[3]) || (b - a > 5 && [a, b, v].every(Number.isInteger) ? 1 : b - a >= 2 ? 0.1 : 0.01);
      out.push({ ...base, kind: "num", value: Math.min(b, Math.max(a, neg ? -v : v)), min: a, max: b, step });
    } else if (neg) continue;
    else if (typeof v === "boolean") out.push({ ...base, kind: "bool", value: v });
    else if (typeof v === "string" && HEX.test(v)) out.push({ ...base, kind: "color", value: v });
    else if (typeof v === "string" && note === "文字") out.push({ ...base, kind: "text", value: v });
    else if (typeof v === "string" && /[,，、]/.test(note)) {
      const options = note.split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
      if (options.includes(v)) out.push({ ...base, kind: "pick", value: v, options });
    }
  }
  return out;
}

/** 值寫成程式 */
export const literal = (v: ParamValue) => (typeof v === "number" ? String(Number(v.toFixed(4))) : JSON.stringify(v));

/** 改掉一個參數的值；回傳要換掉的範圍和新的字，找不到就是 null */
export function editParam(code: string, name: string, v: ParamValue): { from: number; to: number; text: string } | null {
  const p = paramsOf(code).find((x) => x.name === name);
  return p ? { from: p.at[0], to: p.at[1], text: literal(v) } : null;
}

/** 兩份程式只差在參數的值時，差了哪些；別的地方不一樣就是 null */
export function paramDiff(a: string, b: string): Param[] | null {
  if (a === b) return [];
  const [pa, pb] = [paramsOf(a), paramsOf(b)];
  const rest = (code: string, ps: Param[]) => {
    let out = "";
    let at = 0;
    for (const p of ps) {
      out += code.slice(at, p.at[0]) + "\0";
      at = p.at[1];
    }
    return out + code.slice(at);
  };
  if (!pa.length || rest(a, pa) !== rest(b, pb)) return null;
  return pb.filter((p, i) => p.value !== pa[i].value);
}

/** 這個參數在 setup 或最外層用過（直接，或經過它們呼叫的函式）：改了要重新開始才看得出來 */
export function usedOnce(code: string, name: string): boolean {
  const ast = read(code);
  const fns = new Map<string, Any>();
  for (const s of ast.body as Any[]) if (s.type === "FunctionDeclaration") fns.set((s.id as Any).name as string, s);
  const seen = new Set<string>();
  const uses = (n: Any): boolean => {
    let hit = false;
    const go = (k: Any) => {
      if (hit) return;
      if (k.type === "Identifier") {
        const id = k.name as string;
        if (id === name) hit = true;
        else if (fns.has(id) && !seen.has(id)) {
          seen.add(id);
          hit = uses(fns.get(id)!.body as Any);
        }
        return;
      }
      for (const c of kids(k)) if (!((k.type === "MemberExpression" && c === k.property && !k.computed) || (k.type === "Property" && c === k.key && !k.computed && !k.shorthand))) go(c);
    };
    go(n);
    return hit;
  };
  const top = (ast.body as Any[]).filter((s) => s.type !== "FunctionDeclaration");
  if (fns.has("setup")) top.push(fns.get("setup")!.body as Any);
  return top.some((s) => {
    // 宣告自己的那一行不算
    if (s.type === "VariableDeclaration") return (s.declarations as Any[]).some((d) => d.init && !/Function/.test((d.init as Any).type) && uses(d.init as Any));
    return uses(s);
  });
}

/** 每個迴圈、函式的開頭加上檢查。不換行，錯誤的行號才對得上 */
export function guard(code: string): string {
  const ast = read(code);
  const T = "__banyanTick()";
  const add: [at: number, text: string, order: number][] = [];
  walk(ast, (n) => {
    const body = n.body as Any;
    if (/^(For|ForIn|ForOf|While|DoWhile)Statement$/.test(n.type)) {
      add.push([body.start, `{${T};`, n.start], [body.end, "}", -n.start]);
    } else if (/Function/.test(n.type) && body) {
      if (body.type === "BlockStatement") add.push([body.start + 1, `${T};`, n.start]);
      else add.push([body.start, `(${T},`, n.start], [body.end, ")", -n.start]);
    }
  });
  // 同一個位置：外面的先開、後關；先關再開
  add.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
  let out = "";
  let at = 0;
  for (const [i, t] of add) {
    out += code.slice(at, i) + t;
    at = i;
  }
  return out + code.slice(at);
}

/** 錯誤的白話說明 */
export function explain(e: { name: string; message: string }): string {
  if (e.name === "Load") return "程式庫載入失敗，請重新開始";
  const m = e.message;
  const miss = /^(?:ReferenceError: )?(?:Can't find variable: (\S+)|(\S+) is not defined)/.exec(m);
  if (miss) return `找不到「${miss[1] ?? miss[2]}」這個變數`;
  const fn = /^(?:TypeError: )?(\S+) is not a function/.exec(m);
  if (fn) return `「${fn[1]}」不是函式`;
  if (/null|undefined/.test(m) && /(reading|evaluating|properties)/.test(m)) return `用到了還沒有的東西（${m}）`;
  if (/^(Unexpected|Unterminated|Invalid|Missing)/i.test(m) || e.name === "SyntaxError") return `寫法有錯（${m}）`;
  return m || "不知道的錯誤";
}
