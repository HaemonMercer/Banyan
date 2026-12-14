import { describe, expect, it } from "vitest";
import { Store } from "./doc";
import * as A from "./actions";
import type { Arrow } from "./model";

const box = { x: 0, y: 0, w: 200, h: null };
const edge = (from: string, to: string, arrow: Arrow = "end", label = "") =>
  ({ type: "edge", from, to, label, arrow, style: "straight", color: "default" }) as const;

function setup() {
  const s = new Store();
  const b1 = A.createBoard(s, "A");
  const b2 = A.createBoard(s, "B");
  const me = A.createNamedCard(s, "我");
  const other = A.createNamedCard(s, "對方");
  return { s, b1, b2, me, other };
}

describe("白板連線（卡片面板）", () => {
  it("兩個方向都算，看箭頭決定方向", () => {
    const { s, b1, me, other } = setup();
    const third = A.createNamedCard(s, "第三");
    const fourth = A.createNamedCard(s, "第四");
    const m = A.addItem(s, b1, { type: "card", cardId: me, ...box }).id;
    const o = A.addItem(s, b1, { type: "card", cardId: other, ...box }).id;
    const t = A.addItem(s, b1, { type: "card", cardId: third, ...box }).id;
    const f = A.addItem(s, b1, { type: "card", cardId: fourth, ...box }).id;
    A.addItem(s, b1, edge(m, o, "end", "影響"));
    A.addItem(s, b1, edge(t, m, "end"));
    A.addItem(s, b1, edge(f, m, "start"));
    const got = Object.fromEntries(A.edgeLinksOf(s, me).map((l) => [l.id, l]));
    expect(got[other]).toMatchObject({ kind: "card", dir: "out", label: "影響", boards: [b1], itemBoard: null });
    expect(got[third].dir).toBe("in");
    expect(got[fourth].dir).toBe("out");
    // 對方也看得到這條線
    expect(A.edgeLinksOf(s, other)).toMatchObject([{ id: me, dir: "in", label: "影響" }]);
  });

  it("同一對在不同白板上合併成一個；方向不同就是 none", () => {
    const { s, b1, b2, me, other } = setup();
    for (const [b, arrow] of [[b1, "end"], [b2, "start"]] as const) {
      const m = A.addItem(s, b, { type: "card", cardId: me, ...box }).id;
      const o = A.addItem(s, b, { type: "card", cardId: other, ...box }).id;
      A.addItem(s, b, edge(m, o, arrow));
    }
    const links = A.edgeLinksOf(s, me);
    expect(links).toHaveLength(1);
    expect(links[0].boards.sort()).toEqual([b1, b2].sort());
    expect(links[0].dir).toBe("none");
  });

  it("對方不是卡片也列，記下所在的白板；沒連線的不列", () => {
    const { s, b1, me, other } = setup();
    const m = A.addItem(s, b1, { type: "card", cardId: me, ...box }).id;
    const t = A.addItem(s, b1, { type: "text", text: "一段字", ...box }).id;
    const sec = A.addItem(s, b1, { type: "section", title: "區塊", ...box, h: 100 }).id;
    const o = A.addItem(s, b1, { type: "card", cardId: other, ...box }).id;
    A.addItem(s, b1, edge(m, t, "none"));
    A.addItem(s, b1, edge(sec, m, "both"));
    A.addItem(s, b1, edge(o, t));
    const links = A.edgeLinksOf(s, me);
    expect(links.map((l) => l.kind).sort()).toEqual(["section", "text"]);
    expect(links.find((l) => l.kind === "text")).toMatchObject({ id: t, itemBoard: b1, dir: "none" });
  });

  it("連線或對方刪掉就消失；刪除白板後不算", () => {
    const { s, b1, b2, me, other } = setup();
    const m = A.addItem(s, b1, { type: "card", cardId: me, ...box }).id;
    const o = A.addItem(s, b1, { type: "card", cardId: other, ...box }).id;
    A.addItem(s, b1, edge(m, o));
    const m2 = A.addItem(s, b2, { type: "card", cardId: me, ...box }).id;
    const o2 = A.addItem(s, b2, { type: "card", cardId: other, ...box }).id;
    A.addItem(s, b2, edge(m2, o2));
    A.removeItems(s, b1, [o]);
    expect(A.edgeLinksOf(s, me)[0].boards).toEqual([b2]);
    A.deleteBoard(s, b2);
    expect(A.edgeLinksOf(s, me)).toEqual([]);
  });
});
