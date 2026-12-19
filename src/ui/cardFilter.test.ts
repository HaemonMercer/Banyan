import { describe, expect, it } from "vitest";
import type { Card } from "../store/model";
import { applyCards, filterLabel, newFilter, type Filter } from "./cardFilter";

const day = 86400000;
const now = new Date(2026, 11, 10, 15, 0).getTime();
const card = (id: string, name: string, rest: string, updatedAgo: number, createdAgo = 100): Card => ({
  id,
  name,
  rest,
  body: `${name}\n${rest}`,
  updatedAt: now - updatedAgo * day,
  createdAt: now - createdAgo * day,
});
const cards = [card("a", "研究問題", "敘事與拖延", 0), card("b", "文獻 A", "追蹤研究", 3), card("c", "投稿期限", "初稿 3 月", 40)];
const where: Record<string, string[]> = { a: ["B1", "B2"], b: ["B1"], c: [] };
const run = (filters: Filter[], query = "") =>
  applyCards(cards, (id) => where[id], { query, filters, sort: { field: "updatedAt", dir: "desc" }, now }).map((c) => c.id);

describe("卡片庫篩選", () => {
  it("所在白板：包含任一、不在任何白板上", () => {
    expect(run([{ id: "1", field: "board", mode: "any", boards: ["B2"] }])).toEqual(["a"]);
    expect(run([{ id: "1", field: "board", mode: "none", boards: [] }])).toEqual(["c"]);
  });

  it("沒填完整的條件不算數", () => {
    expect(run([newFilter("board", "1"), newFilter("title", "2")])).toEqual(["a", "b", "c"]);
  });

  it("日期與文字條件，多個條件全部要符合", () => {
    expect(run([{ id: "1", field: "updatedAt", op: "7d", date: "" }])).toEqual(["a", "b"]);
    expect(run([{ id: "1", field: "updatedAt", op: "today", date: "" }])).toEqual(["a"]);
    expect(
      run([
        { id: "1", field: "updatedAt", op: "30d", date: "" },
        { id: "2", field: "body", op: "notContains", text: "拖延" },
      ]),
    ).toEqual(["b"]);
  });

  it("搜尋標題與內文，排序", () => {
    expect(run([], "初稿")).toEqual(["c"]);
    const byTitle = applyCards(cards, (id) => where[id], { query: "", filters: [], sort: { field: "updatedAt", dir: "asc" }, now });
    expect(byTitle.map((c) => c.id)).toEqual(["c", "b", "a"]);
  });

  it("膠囊文字", () => {
    const name = (id: string) => ({ B1: "第二章 文獻回顧", B2: "論文寫作" })[id] ?? "";
    expect(filterLabel({ id: "1", field: "board", mode: "any", boards: ["B1"] }, name)).toBe("所在白板：第二章 文獻回顧");
    expect(filterLabel({ id: "1", field: "board", mode: "any", boards: ["B1", "B2"] }, name)).toBe("所在白板：第二章 文獻回顧 等 2 個");
    expect(filterLabel({ id: "1", field: "updatedAt", op: "7d", date: "" }, name)).toBe("最後修改：過去 7 天");
  });

  it("種類與只看想法", () => {
    const list = [{ ...cards[0], idea: true as const }, cards[1], cards[2]];
    const go = (filters: Filter[], onlyIdeas = false) =>
      applyCards(list, (id) => where[id], { query: "", filters, sort: { field: "updatedAt", dir: "desc" }, now, onlyIdeas }).map((c) => c.id);
    expect(go([], true)).toEqual(["a"]);
    expect(go([{ id: "1", field: "kind", is: "idea" }])).toEqual(["a"]);
    expect(go([{ id: "1", field: "kind", is: "card" }])).toEqual(["b", "c"]);
    expect(filterLabel({ id: "1", field: "kind", is: "idea" }, () => "")).toBe("種類：想法");
  });

  it("種類「附件」：只留有附件的文獻（關係圖頁）", () => {
    const list = [
      { ...cards[0], ref: { type: "book" } as never, attach: ["m1"] },
      { ...cards[1], ref: { type: "book" } as never },
      { ...cards[2], attach: ["m2"] },
    ];
    const got = applyCards(list, (id) => where[id], { query: "", filters: [{ id: "1", field: "kind", is: "attach" }], sort: { field: "updatedAt", dir: "desc" }, now });
    expect(got.map((c) => c.id)).toEqual(["a"]);
    expect(filterLabel({ id: "1", field: "kind", is: "attach" }, () => "")).toBe("種類：附件");
  });
});
