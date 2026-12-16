import { expect, test } from "vitest";
import { findSections, sectionRows, sectionUnder, type SectionBox } from "./sectionList";

const box = (id: string, x: number, y: number, w: number, h: number, title = id): SectionBox => ({ id, title, color: "default", rect: { x, y, w, h } });
const show = (list: SectionBox[]) => sectionRows(list).map((r) => "-".repeat(r.depth) + r.id);

test("由上到下，同一排由左到右（高低差一點也算同一排）", () => {
  expect(show([box("c", 600, 0, 200, 400), box("d", 0, 500, 200, 200), box("a", 0, 10, 200, 400), box("b", 300, 20, 200, 300)])).toEqual(["a", "b", "c", "d"]);
});

test("裡層排在外層下面並縮一層，外層取最小的那個", () => {
  const list = [box("in", 120, 120, 50, 50), box("after", 0, 900, 100, 100), box("out", 0, 0, 800, 800), box("mid", 100, 100, 300, 300)];
  expect(show(list)).toEqual(["out", "-mid", "--in", "after"]);
  expect(sectionRows(list)[2].parent?.id).toBe("mid");
});

test("只重疊一部分不算在裡面；一模一樣的兩個都列出來", () => {
  expect(show([box("a", 0, 0, 200, 200), box("b", 100, 0, 200, 200)])).toEqual(["a", "b"]);
  expect(show([box("a", 0, 0, 200, 200), box("b", 0, 0, 200, 200)])).toEqual(["a", "-b"]);
});

test("搜尋不分大小寫，沒有標題的不會被找到", () => {
  const rows = sectionRows([box("a", 0, 0, 10, 10, "Method"), box("b", 20, 0, 10, 10, "")]);
  expect(findSections(rows, " meth ").map((r) => r.id)).toEqual(["a"]);
  expect(findSections(rows, " ").length).toBe(2);
  expect(findSections(rows, "未命名")).toEqual([]);
});

test("目前所在的區塊是疊在一起時最小的那個", () => {
  const list = [box("out", 0, 0, 800, 800), box("in", 100, 100, 300, 300)];
  expect(sectionUnder(list, { x: 200, y: 200 })).toBe("in");
  expect(sectionUnder(list, { x: 700, y: 700 })).toBe("out");
  expect(sectionUnder(list, { x: 900, y: 0 })).toBeNull();
});
