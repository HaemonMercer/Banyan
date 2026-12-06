import { describe, expect, it } from "vitest";
import { blankItem, type Item } from "./model";
import { buildGraph, filterGraph, graphBounds, itemNode, layoutGraph, neighbors, searchGraph, type GraphInput } from "./graph";

function item(id: string, key: string, title: string, extra: Partial<Item> = {}): Item {
  return { ...blankItem("article", 0), id, key, title, ...extra };
}

const smith = item("a", "smith2020", "Deep Roots", { creators: [{ family: "Smith", given: "Ann", role: "author" }], date: "2020" });
const lee = item("b", "lee2019", "Banyan Trees");
const gone = item("c", "old", "Trashed", { trashed: true });

const card = (id: string, ref: object, extra: object = {}) => ({ id, ref, x: 0, y: 0, w: 200, h: null, color: null, text: "", ...extra });

function input(p: Partial<GraphInput> = {}): GraphInput {
  return { items: [smith, lee, gone], journals: {}, pages: {}, files: {}, dayBoards: {}, dayTitle: (d) => `Day ${d}`, ...p };
}

const ids = (g: { nodes: { id: string }[] }) => g.nodes.map((n) => n.id).sort();

describe("buildGraph", () => {
  it("只畫引用了文獻的文件與被引用的文獻", () => {
    const g = buildGraph(input({ pages: { Notes: "See [[@smith2020]]", Other: "nothing" }, journals: { "2026-11-27": "- read [[@SMITH2020#r1]] and [[@lee2019]]" } }));
    expect(ids(g)).toEqual(["d:2026-11-27", itemNode("a"), itemNode("b"), "p:notes"].sort());
    expect(g.edges.filter((e) => e.kind === "cite")).toHaveLength(3);
    expect(g.nodes.find((n) => n.id === itemNode("a"))?.detail).toBe("Smith · 2020");
  });

  it("垃圾桶裡的、不認得的引用鍵不算", () => {
    const g = buildGraph(input({ pages: { P: "[[@old]] [[@nobody]]" } }));
    expect(g.nodes).toEqual([]);
  });

  it("allItems 時沒有被引用的文獻也畫", () => {
    expect(ids(buildGraph(input({ allItems: true })))).toEqual([itemNode("a"), itemNode("b")]);
  });

  it("條目的筆記頁 @引用鍵 就是條目本身：筆記裡的引用連到別的文獻", () => {
    const g = buildGraph(input({ pages: { "@smith2020": "Builds on [[@lee2019]]" } }));
    expect(ids(g)).toEqual([itemNode("a"), itemNode("b")]);
    expect(g.edges).toEqual([{ from: itemNode("a"), to: itemNode("b"), kind: "cite" }]);
  });

  it("文件之間的連結只畫在圖上的節點之間", () => {
    const g = buildGraph(input({ pages: { A: "[[@smith2020]] see [[B]] and [[C]]", B: "[[@lee2019]]", C: "no cites" } }));
    expect(ids(g)).toEqual([itemNode("a"), itemNode("b"), "p:a", "p:b"].sort());
    expect(g.edges.filter((e) => e.kind === "link")).toEqual([{ from: "p:a", to: "p:b", kind: "link" }]);
  });

  it("文獻區段裡的卡片算引用那個條目", () => {
    const day = JSON.stringify({
      cards: [card("in", { kind: "note" }, { text: "inside", x: 50, y: 50, h: 100 }), card("out", { kind: "note" }, { text: "outside", x: 900, y: 50, h: 100 })],
      sections: [{ id: "s", title: "Deep Roots", x: 0, y: 0, w: 400, h: 300, cite: "smith2020" }],
    });
    const g = buildGraph(input({ dayBoards: { "2026-12-01": day } }));
    expect(ids(g)).toEqual(["c:d:2026-12-01/in", itemNode("a")].sort());
    expect(g.edges).toEqual([{ from: "c:d:2026-12-01/in", to: itemNode("a"), kind: "cite" }]);
  });

  it("Dock 的 Markdown 文件、Desk 白板與每天白板的卡片", () => {
    const file = JSON.stringify({
      board: { cards: [card("k1", { kind: "note" }, { text: "idea", cites: ["lee2019"] }), card("k2", { kind: "page", name: "A" }, { cites: ["smith2020#r1"] })] },
      docs: [
        { id: "w", title: "Essay", kind: "word", content: "As [[@smith2020]] says" },
        { id: "s", title: "Data", kind: "sheet", sheet: {} },
      ],
    });
    const day = JSON.stringify({ cards: [card("n1", { kind: "note" }, { text: "quote [[@lee2019]]" }), card("n2", { kind: "daycard", date: "2026-11-01", card: "x" }, { cites: ["lee2019"] })] });
    const g = buildGraph(input({ files: { Thesis: file }, dayBoards: { "2026-11-20": day }, pages: { A: "[[Thesis/Essay]]" } }));
    expect(ids(g)).toEqual([itemNode("a"), itemNode("b"), "c:d:2026-11-20/n1", "c:f:Thesis/k1", "c:f:Thesis/k2", "o:Thesis/w"].sort());
    const k2 = g.nodes.find((n) => n.id === "c:f:Thesis/k2")!;
    expect(k2.target).toEqual({ kind: "card", board: { kind: "file", name: "Thesis" }, card: "k2" });
    expect(k2.detail).toBe("Thesis · Whiteboard");
    expect(g.nodes.find((n) => n.id === "c:d:2026-11-20/n1")?.label).toBe("quote @lee2019");
  });

  it("邊不重複、不分方向", () => {
    const g = buildGraph(input({ pages: { A: "[[@smith2020]] [[@smith2020#r2]] [[B]]", B: "[[@smith2020]] [[A]]" } }));
    expect(g.edges).toHaveLength(3);
  });
});

describe("關聯圖的篩選與搜尋", () => {
  const g = buildGraph(input({ pages: { Notes: "[[@smith2020]]" }, journals: { "2026-11-27": "[[@lee2019]]" } }));

  it("拿掉某種節點時邊也跟著拿掉", () => {
    const f = filterGraph(g, new Set(["item", "page"]));
    expect(ids(f)).toEqual([itemNode("a"), itemNode("b"), "p:notes"].sort());
    expect(f.edges).toHaveLength(1);
  });

  it("搜尋名稱與第二行，每個詞都要有", () => {
    expect([...searchGraph(g, "smith deep")]).toEqual([itemNode("a")]);
    expect(searchGraph(g, "  ").size).toBe(0);
  });

  it("neighbors 列出兩邊相連的節點", () => {
    expect([...neighbors(g).get(itemNode("a"))!]).toEqual(["p:notes"]);
  });
});

describe("layoutGraph", () => {
  const g = buildGraph(input({ pages: { A: "[[@smith2020]] [[@lee2019]]", B: "[[@smith2020]]", C: "[[@lee2019]]" } }));

  it("同樣的圖每次排出一樣的位置", () => {
    expect([...layoutGraph(g)]).toEqual([...layoutGraph(g)]);
  });

  it("相連的比不相連的近", () => {
    const pos = layoutGraph(g);
    const d = (a: string, b: string) => Math.hypot(pos.get(a)!.x - pos.get(b)!.x, pos.get(a)!.y - pos.get(b)!.y);
    expect(d("p:b", itemNode("a"))).toBeLessThan(d("p:b", "p:c"));
    for (const p of pos.values()) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  });

  it("graphBounds：空的是 0", () => {
    expect(graphBounds([])).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(graphBounds([{ x: 1, y: 2 }, { x: 4, y: -1 }])).toEqual({ x: 1, y: -1, w: 3, h: 3 });
  });
});
