import { describe, expect, it } from "vitest";
import { decodeFormula, encodeFormula, evaluate, numberFormat, parse, serialOf, SyntaxErr, textFormat, type Env, type FV } from "./formula";

const env = (vals: Record<string, FV> = {}): Env => ({ today: "2026-12-12", get: (id) => (id in vals ? vals[id] : null) });
const ev = (f: string, vals: Record<string, FV> = {}) => evaluate(f, env(vals));

describe("公式", () => {
  it("運算順序和 Excel 一樣", () => {
    expect(ev("=1+2*3")).toBe(7);
    expect(ev("=-2^2")).toBe(4);
    expect(ev("=2^3^2")).toBe(64);
    expect(ev("=50%*4")).toBe(2);
    expect(ev('="a"&1+1')).toBe("a2");
    expect(ev("=1+1=2")).toBe(true);
    expect(ev("=(1+2)*3")).toBe(9);
  });
  it("錯誤值", () => {
    expect(ev("=1/0")).toMatchObject({ e: "#DIV/0!" });
    expect(ev('="a"*2')).toMatchObject({ e: "#VALUE!" });
    expect(ev("=FOO(1)")).toMatchObject({ e: "#NAME?" });
    expect(ev("=XLOOKUP(1)")).toMatchObject({ e: "#NAME?" });
    expect(ev("=SQRT(-1)")).toMatchObject({ e: "#NUM!" });
    expect(ev("=IFERROR(1/0,\"x\")")).toBe("x");
    expect(ev("=[沒有]")).toMatchObject({ e: "#NAME?" });
    expect(ev("=[#REF!]")).toMatchObject({ e: "#REF!" });
  });
  it("語法錯誤標出位置", () => {
    expect(() => parse("=ROUND([#a]/[#b],2")).toThrow(SyntaxErr);
    try {
      parse("=1+(2");
    } catch (e) {
      expect((e as SyntaxErr).message).toBe("少了一個「)」");
    }
    expect(() => parse("=1 2")).toThrow(/少了逗號/);
  });
  it("全形符號也看得懂", () => {
    expect(ev("＝IF（1＞0，＂是＂，＂否＂）")).toBe("是");
  });
  it("屬性與空白", () => {
    expect(ev("=[#q]*[#p]", { q: 2, p: 35000 })).toBe(70000);
    expect(ev("=[#q]*[#p]", { p: 3 })).toBe(0);
    expect(ev("=ISBLANK([#q])")).toBe(true);
    expect(ev('=[#t]&""', { t: "x" })).toBe("x");
    expect(ev("=COUNTA([#m])", { m: ["a", "b"] })).toBe(2);
    expect(ev("=SUM([#m])", { m: [1, 2, 3] })).toBe(6);
    expect(ev('=TEXTJOIN("、",TRUE,[#m])', { m: ["a", "", "b"] })).toBe("a、b");
  });
  it("數學", () => {
    expect(ev("=ROUND(2.5,0)")).toBe(3);
    expect(ev("=ROUND(-2.5,0)")).toBe(-3);
    expect(ev("=ROUND(1.005,2)")).toBe(1.01);
    expect(ev("=ROUNDUP(3.141,2)")).toBe(3.15);
    expect(ev("=ROUNDDOWN(-3.149,2)")).toBe(-3.14);
    expect(ev("=MOD(-3,2)")).toBe(1);
    expect(ev("=CEILING(23,5)")).toBe(25);
    expect(ev("=FLOOR(23,5)")).toBe(20);
    expect(ev("=MEDIAN(1,3,2,4)")).toBe(2.5);
    expect(ev("=INT(-1.5)")).toBe(-2);
  });
  it("文字", () => {
    expect(ev('=LEFT("Banyan",3)')).toBe("Ban");
    expect(ev('=MID("資料庫公式",3,2)')).toBe("庫公");
    expect(ev('=FIND("y","Banyan")')).toBe(4);
    expect(ev('=SEARCH("Y","Banyan")')).toBe(4);
    expect(ev('=FIND("Y","Banyan")')).toMatchObject({ e: "#VALUE!" });
    expect(ev('=SUBSTITUTE("a-b-c","-","+",2)')).toBe("a-b+c");
    expect(ev('=PROPER("hello world")')).toBe("Hello World");
    expect(ev('=TRIM("  a   b ")')).toBe("a b");
    expect(ev('=VALUE("1,234.5")')).toBe(1234.5);
    expect(ev('=EXACT("a","A")')).toBe(false);
    expect(ev('="a"="A"')).toBe(true);
  });
  it("日期", () => {
    const d = { d: serialOf("2026-12-25") };
    expect(ev("=[#d]-TODAY()", { d })).toBe(13);
    expect(ev("=[#d]+7", { d })).toEqual({ d: serialOf("2027-01-01") });
    expect(ev("=YEAR([#d])&\"/\"&MONTH([#d])", { d })).toBe("2026/12");
    expect(ev("=WEEKDAY([#d])", { d })).toBe(6); // 星期五
    expect(ev("=WEEKDAY([#d],2)", { d })).toBe(5);
    expect(ev("=EOMONTH(DATE(2024,1,15),1)")).toEqual({ d: serialOf("2024-02-29") });
    expect(ev("=EDATE(DATE(2026,1,31),1)")).toEqual({ d: serialOf("2026-02-28") });
    expect(ev('=DATEDIF(DATE(2000,5,20),DATE(2026,5,19),"Y")')).toBe(25);
    expect(ev('=DATEDIF(DATE(2026,1,31),DATE(2026,3,1),"MD")')).toBe(1);
    expect(ev("=NETWORKDAYS(DATE(2026,12,7),DATE(2026,12,13))")).toBe(5);
    expect(ev("=WORKDAY(DATE(2026,12,11),1)")).toEqual({ d: serialOf("2026-12-14") });
    expect(ev("=DATE(2026,13,1)")).toEqual({ d: serialOf("2027-01-01") });
    expect(ev("=WEEKNUM(DATE(2026,1,4))")).toBe(2);
  });
  it("TEXT 的格式", () => {
    const d = { d: serialOf("2026-12-05") };
    expect(textFormat(d, "yyyy/mm/dd")).toBe("2026/12/05");
    expect(textFormat(d, "m月d日（aaa）")).toBe("12月5日（六）");
    expect(numberFormat(1234.5, "#,##0.00")).toBe("1,234.50");
    expect(numberFormat(0.256, "0%")).toBe("26%");
    expect(numberFormat(3, "0.0")).toBe("3.0");
    expect(ev('=TEXT(0.5,"0.0%")')).toBe("50.0%");
  });
  it("邏輯", () => {
    expect(ev('=IFS(FALSE,1,TRUE,2)')).toBe(2);
    expect(ev('=SWITCH("b","a",1,"b",2,0)')).toBe(2);
    expect(ev('=SWITCH("c","a",1,"b",2)')).toMatchObject({ e: "#N/A" });
    expect(ev("=AND(TRUE,1>0)")).toBe(true);
    expect(ev("=XOR(TRUE,TRUE)")).toBe(false);
    expect(ev("=IF(1>2,\"x\")")).toBe(false);
    expect(ev("=IF(TRUE,1,1/0)")).toBe(1);
  });
  it("屬性名稱和 id 互換", () => {
    const props = [
      { id: "a1", name: "數量" },
      { id: "b2", name: "單價" },
    ];
    const s = encodeFormula("=[數量]*[單價]+[名稱]&[不存在]", props);
    expect(s).toBe("=[#a1]*[#b2]+[#name]&[不存在]");
    expect(decodeFormula(s, props)).toBe("=[數量]*[單價]+[名稱]&[不存在]");
    expect(decodeFormula("=[#zz]", props)).toBe("=[#REF!]");
    expect(decodeFormula(s, [{ id: "a1", name: "件數" }, props[1]])).toBe("=[件數]*[單價]+[名稱]&[不存在]");
  });
});
