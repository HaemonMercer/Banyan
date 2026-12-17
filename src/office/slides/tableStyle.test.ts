import { describe, expect, it } from "vitest";
import { attr, child, els, path, writeXml, type El } from "../xml";
import { blankSlides, SlideFile } from "./file";
import { table } from "./insert";
import { restyle, styleNow } from "./paint";
import { colorOf, ctxOf, type Ctx } from "./style";
import { tableOf } from "./table";
import { addLinesTo, dropLinesFrom, markOf, rowSpot } from "./tableStyle";
import type { TableChange } from "../tables";

const open = async () => {
  const f = await SlideFile.open(await blankSlides());
  return ctxOf(f.layoutOf(f.deck.slides[0])!.master, { colors: {}, fonts: { major: { latin: "", ea: "" }, minor: { latin: "", ea: "" } } });
};
const B = { x: 0, y: 0, w: 300, h: 200 };
const cells = (e: El) => els(tableOf(e), "a:tr").map((r) => els(r, "a:tc"));
const fill = (tc: El) => attr(els(child(child(tc, "a:tcPr"), "a:solidFill"))[0], "val");
const ln = (tc: El, k: string) => child(path(tc, "a:tcPr", k), "a:solidFill") && Number(attr(path(tc, "a:tcPr", k), "w")) / 12700;
const bold = (tc: El) => attr(path(tc, "a:txBody", "a:p", "a:endParaRPr"), "b");
const xml = (e: El) => writeXml({ head: "", root: e });

describe("PowerPoint 的表格樣式", () => {
  it("新的表格是彩色標題；換成三線表只剩三條線，⌘Z 之外也能換回來", async () => {
    const c = await open();
    const t = table(B, 3, 4)(5);
    const go = (e: El, ch: TableChange, line: Parameters<typeof restyle>[3] = null) => restyle(e, { table: ch }, c, line);
    expect(styleNow([t], c).table).toMatchObject({ style: "color", color: "accent1", own: false, flags: { head: true, col: false, foot: false, band: false } });
    expect([fill(cells(t)[0][0]), fill(cells(t)[1][0]), bold(cells(t)[0][0]), bold(cells(t)[1][0])]).toEqual(["accent1", undefined, "1", undefined]);
    const three = cells(go(t, { style: "three" }));
    expect([ln(three[0][0], "a:lnT"), ln(three[0][0], "a:lnB"), ln(three[1][0], "a:lnT"), ln(three[1][0], "a:lnB"), ln(three[3][0], "a:lnB"), ln(three[1][0], "a:lnL")]).toEqual([1.5, 0.75, 0.75, undefined, 1.5, undefined]);
    expect(xml(go(go(t, { style: "three" }), { style: "color" }))).toBe(xml(t));
  });

  it("自己改過的底色、框線換樣式還在；清除後回到樣式", async () => {
    const c = await open();
    const go = (e: El, ch: TableChange, line: Parameters<typeof restyle>[3] = null) => restyle(e, { table: ch }, c, line);
    const t = table(B, 3, 4)(5);
    const own = go(t, { fill: "#fff2cc" }, { t: 2, b: 3, l: 0, r: 3 });
    expect(styleNow([own], c).table!.own).toBe(true);
    const next = cells(go(own, { style: "band" }));
    expect([fill(next[0][0]), fill(next[1][0]), fill(next[2][0]), fill(next[3][0])]).toEqual(["tx1", "bg1", "FFF2CC", "bg1"]);
    expect(xml(go(own, { clear: true }))).toBe(xml(t));
    const bare = go(t, { line: null });
    expect(styleNow([bare], c).table).toMatchObject({ own: true, grid: { out: false, h: false } });
    expect(xml(go(bare, { line: "style" }))).toBe(xml(t));
  });

  it("格線的按鈕只改那一種線", async () => {
    const c = await open();
    const go = (e: El, ch: TableChange, line: Parameters<typeof restyle>[3] = null) => restyle(e, { table: ch }, c, line);
    const t = go(table(B, 3, 4)(5), { flags: { foot: true, col: true } });
    const off = go(t, { grid: { kind: "v", on: false } });
    expect(styleNow([off], c).table!.grid).toEqual({ out: true, h: true, v: false, headV: true, colH: true, footV: true });
    expect(styleNow([go(off, { grid: { kind: "v", on: true } })], c).table!.grid.v).toBe(true);
    // 選了一列：外框是那一列的四邊
    const row = go(t, { grid: { kind: "out", on: false } }, { t: 2, b: 3, l: 0, r: 3 });
    expect([ln(cells(row)[1][0], "a:lnB"), ln(cells(row)[2][0], "a:lnT"), ln(cells(row)[2][2], "a:lnR"), ln(cells(row)[1][0], "a:lnT")]).toEqual([undefined, undefined, undefined, 0.75]);
  });

  it("加減列照位置重新套；合計列還是最後一列", async () => {
    const c = await open();
    const go = (e: El, ch: TableChange) => restyle(e, { table: ch }, c);
    const t = go(table(B, 2, 4)(5), { flags: { foot: true, band: true } });
    expect(rowSpot(t, "row", 4)).toBe(3);
    const more = addLinesTo(t, "row", 3);
    expect(cells(more).map((r) => bold(r[0]))).toEqual(["1", undefined, undefined, undefined, "1"]);
    expect(cells(more).map((r) => !!fill(r[0]))).toEqual([true, true, false, true, true]);
    expect(xml(dropLinesFrom(more, "row", 3, 4)!)).toBe(xml(t));
    // 刪掉標題列：下一列變成標題列
    expect(fill(cells(dropLinesFrom(t, "row", 0, 1)!)[0][0])).toBe("accent1");
  });

  it("檔案原有的表格：沒選樣式前不動，選了就全部重來", async () => {
    const c = await open();
    const t = table(B, 2, 2)(5);
    const drop = (e: El): El => ({ ...e, kids: e.kids.filter((k) => typeof k === "string" || k.name !== "a:extLst").map((k) => (typeof k === "string" ? k : drop(k))) });
    const old = restyle(drop(t), { fill: "#ff0000" }, c);
    expect(markOf(old)).toBeNull();
    expect(styleNow([old], c).table).toMatchObject({ style: null, own: false, can: { head: true } });
    const next = cells(restyle(old, { table: { style: "rows" } }, c));
    expect([fill(next[0][0]), fill(next[1][0])]).toEqual([undefined, undefined]);
  });

  it("灰底在淺色、深色主題都和底色差一點，而且不透明", async () => {
    const c = await open();
    const t = restyle(table(B, 2, 3)(5), { table: { style: "grid" } }, c);
    const bg = (map: Ctx["map"]) => colorOf(child(child(cells(t)[0][0], "a:tcPr"), "a:solidFill"), { ...c, theme: { ...c.theme, colors: { ...c.theme.colors, dk1: "202020", lt1: "FFFFFF" } }, map });
    expect(bg({ bg1: "lt1", tx1: "dk1" })).toBe("rgba(209,209,209,1)");
    expect(bg({ bg1: "dk1", tx1: "lt1" })).toBe("rgba(66,66,66,1)");
  });

  it("字級：每一格各自加減", async () => {
    const c = await open();
    const t = table(B, 2, 2)(5);
    expect(styleNow([t], c).table!.size).toBe(18);
    expect(styleNow([restyle(t, { table: { size: 1 } }, c)], c).table!.size).toBe(19);
  });
});
