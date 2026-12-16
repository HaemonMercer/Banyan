import { describe, expect, it } from "vitest";
import { editParam, explain, guard, literal, paramDiff, paramsOf, usedOnce } from "./code";
import { MAX_KEEP, MAX_RUN, plan } from "./run";
import { SKETCHES } from "./templates";

const CODE = `let 數量 = 200     // 10~1000
let 速度 = -1.5    // -5~5
let 細 = 0.5;      // 0～1
let 顏色 = "#448361"
let 連線 = true
let 樣式 = "圓"     // 圓, 方, 線
let 字 = "嗨"       // 文字
const 固定 = 3     // 1~5
let 別的 = 3
let 名字 = "小明"
function setup() { 準備() }
function 準備() { const a = { 速度: 1 }; return a.速度 + 數量 }
function draw() { 速度++ }`;

describe("參數", () => {
  it("從最上面的變數和註解讀出來", () => {
    expect(paramsOf(CODE).map((p) => [p.name, p.kind, p.value])).toEqual([["數量", "num", 200], ["速度", "num", -1.5], ["細", "num", 0.5], ["顏色", "color", "#448361"], ["連線", "bool", true], ["樣式", "pick", "圓"], ["字", "text", "嗨"]]);
    expect(paramsOf("let a = (")).toEqual([]);
  });
  it("改值只動那一個字面值；超出範圍的收回來", () => {
    const e = editParam(CODE, "速度", 2.25)!;
    const next = CODE.slice(0, e.from) + e.text + CODE.slice(e.to);
    expect(next).toContain("let 速度 = 2.25    // -5~5");
    expect(paramDiff(CODE, next)!.map((p) => p.name)).toEqual(["速度"]);
    expect(paramDiff(CODE, next + "\n1")).toBeNull();
    expect(paramsOf("let a = 200350 // 10~1000")[0].value).toBe(1000);
    expect(literal(0.1 + 0.2)).toBe("0.3");
    expect(literal('"; alert(1) //')).toBe('"\\"; alert(1) //"');
  });
  it("setup 用到的才要重新開始，經過別的函式也算，屬性的名字不算", () => {
    expect([usedOnce(CODE, "數量"), usedOnce(CODE, "速度"), usedOnce(CODE, "顏色")]).toEqual([true, false, false]);
  });
});

describe("停不下來的程式", () => {
  const run = (code: string) => {
    let n = 0;
    const tick = () => {
      if (++n > 500) throw new Error("stop");
    };
    return new Function("__banyanTick", guard(code))(tick) as unknown;
  };
  it("每一種迴圈和遞迴都停得下來", () => {
    for (const c of ["while(true);", "for(;;){}", "do ; while(true)", "const f=()=>f();f()", "const f=n=>({a:f(n)});f()", "function f(){f()} f()", "a: for(;;) for(;;) continue a", "if(1) while(1) if(1) 1; else 2"]) expect(() => run(c), c).toThrow("stop");
  });
  it("不改變結果，也不改變行數", () => {
    const c = "let s=0\nfor (let i=0;i<3;i++) for (const x of [1,2]) s+=x\nconst g = x =>\n  ({ v: x*2 })\nclass A { m(){ return 1 } get k(){ return 2 } }\nout = [s, g(2).v, new A().m(), new A().k, [1,2].map(x=>x+1)]";
    const wrapped = `let out;\n${c}\n;`;
    expect(new Function("__banyanTick", `${guard(wrapped)} return out`)(() => {})).toEqual([9, 4, 1, 2, [2, 3]]);
    expect(guard(c).split("\n").length).toBe(c.split("\n").length);
  });
  it("語法錯誤說得出第幾行", () => {
    try {
      guard("let a = 1\nlet b = = 2");
      expect(1).toBe(2);
    } catch (e) {
      expect((e as { line: number }).line).toBe(2);
      expect(explain(e as Error)).toMatch(/寫法有錯/);
    }
    expect(explain({ name: "ReferenceError", message: "數量 is not defined" })).toBe("找不到「數量」這個變數");
    expect(explain({ name: "ReferenceError", message: "Can't find variable: 數量" })).toBe("找不到「數量」這個變數");
  });
});

describe("範本", () => {
  it("每一個都讀得到參數，而且改了都不用重新開始", () => {
    for (const t of SKETCHES) {
      expect(() => guard(t.code)).not.toThrow();
      const ps = paramsOf(t.code);
      expect(ps.length, t.name).toBeGreaterThan(3);
      expect(ps.filter((p) => usedOnce(t.code, p.name)), t.name).toEqual([]);
    }
  });
});

describe("哪些可以動", () => {
  it("最多 4 塊，剛碰過的優先；停著的最多留 8 塊", () => {
    const list = Array.from({ length: 12 }, (_, i) => ({ id: `${i}`, want: i !== 1, mode: "run" as const }));
    const p = plan(list);
    const of = (m: string) => Object.keys(p).filter((k) => p[k] === m);
    expect(of("run")).toEqual(["0", "2", "3", "4"]);
    expect(of("run")).toHaveLength(MAX_RUN);
    expect(of("run").length + of("hold").length).toBe(MAX_KEEP);
    const blank = list.map((o) => ({ ...o, blank: o.id === "6" || o.id === "7" }));
    expect(Object.entries(plan(blank)).filter(([, m]) => m === "run").map(([k]) => k)).toEqual(["0", "2", "3", "4", "6"]);
    // 從來沒跑過的不會變成停著，只顯示圖
    expect(plan([{ id: "a", want: false, mode: "off" }])).toEqual({ a: "off" });
  });
});
