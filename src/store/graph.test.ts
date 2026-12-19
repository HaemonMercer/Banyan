// 卡片庫關係圖的資料：`@` 連結與白板連線
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import * as A from "./actions";
import { Store } from "./doc";
import { attachGraph, cardGraph } from "./graph";
import { COOL, placeNodes, radiusOf, SETTLED, step } from "../ui/graphLayout";

/** 在卡片內文最前面插一個連到 to 的 @ */
function mention(s: Store, from: string, to: string) {
  s.transact(() => {
    const link = new Y.XmlElement("cardLink");
    link.setAttribute("id", to);
    const p = new Y.XmlElement("paragraph");
    p.insert(0, [link]);
    (s.cards.get(from)!.get("body") as Y.XmlFragment).insert(0, [p]);
  });
}

const edge = (s: Store, b: string, from: string, to: string) =>
  A.addItem(s, b, { type: "edge", from, to, label: "", arrow: "end", style: "straight", color: "default" });
const place = (s: Store, b: string, cardId: string) => A.addItem(s, b, { type: "card", cardId, x: 0, y: 0, w: 200, h: null }).id;

describe("關係圖的資料", () => {
  it("@ 連結：記得方向，互相連只有一筆", () => {
    const s = new Store();
    const [a, b, c] = ["# 甲", "# 乙", "# 丙"].map((t) => A.createCard(s, t));
    mention(s, a, b);
    mention(s, b, a);
    mention(s, c, a);
    const g = cardGraph(s, [a, b, c]);
    expect(g).toHaveLength(2);
    const ab = g.find((l) => [l.a, l.b].sort().join() === [a, b].sort().join())!;
    expect(ab.atAB && ab.atBA).toBe(true);
    const ca = g.find((l) => l.a === c || l.b === c)!;
    expect(ca.a === c ? ca.atAB : ca.atBA).toBe(true);
    expect(ca.a === c ? ca.atBA : ca.atAB).toBe(false);
    expect(ca.board).toBe(false);
  });

  it("白板連線：兩端是卡片才算；自己連自己、篩選掉的不算", () => {
    const s = new Store();
    const bd = A.createBoard(s, "板");
    const [a, b, c] = ["# 甲", "# 乙", "# 丙"].map((t) => A.createCard(s, t));
    const ia = place(s, bd, a);
    const ia2 = place(s, bd, a);
    const ib = place(s, bd, b);
    const ic = place(s, bd, c);
    const t = A.addItem(s, bd, { type: "text", text: "字", x: 0, y: 0, w: 100, h: null }).id;
    edge(s, bd, ia, ib);
    edge(s, bd, ia, ia2);
    edge(s, bd, ia, t);
    edge(s, bd, ic, ib);
    mention(s, a, a);
    const g = cardGraph(s, [a, b]);
    expect(g).toEqual([{ ...(a < b ? { a, b } : { a: b, b: a }), atAB: false, atBA: false, board: true }]);
  });

  it("連到已刪除的卡片不算", () => {
    const s = new Store();
    const [a, b] = ["# 甲", "# 乙"].map((t) => A.createCard(s, t));
    mention(s, a, b);
    A.deleteCard(s, b);
    expect(cardGraph(s, Object.keys(s.getSnapshot().cards))).toEqual([]);
  });
});

describe("文獻的附件", () => {
  it("文獻接到它的附件；共用的檔案只有一個；刪掉的檔案、不是文獻的卡片不算；標註接到看得到的附件", () => {
    const has = (m: string) => m !== "gone";
    const g = attachGraph(
      [
        { id: "r1", ref: {}, attach: ["pdf", "img", "gone"] },
        { id: "r2", ref: {}, attach: ["pdf"] },
        { id: "c", attach: ["x"] },
        { id: "a1", anno: { media: "pdf" } },
        { id: "a2", anno: { media: "other" } },
      ],
      has,
    );
    expect(g.media.sort()).toEqual(["img", "pdf"]);
    expect(g.links).toEqual([
      { card: "r1", media: "pdf" },
      { card: "r1", media: "img" },
      { card: "r2", media: "pdf" },
      { card: "a1", media: "pdf" },
    ]);
  });
});

describe("關係圖的排列", () => {
  it("點的大小跟著連結數，有上限", () => {
    expect(radiusOf(0)).toBeLessThan(radiusOf(3));
    expect(radiusOf(1000)).toBe(16);
  });

  it("排好後相連的點比沒相連的近，而且會停下來", () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    const edges = [
      { a: "a", b: "b" },
      { a: "b", b: "c" },
      { a: "d", b: "e" },
    ];
    const deg = new Map<string, number>([["a", 1], ["b", 2], ["c", 1], ["d", 1], ["e", 1]]);
    const nodes = placeNodes(ids, edges, deg, new Map());
    let alpha = 1;
    let n = 0;
    while (alpha > SETTLED) {
      step(nodes, edges, alpha);
      alpha *= COOL;
      n++;
    }
    expect(n).toBeLessThan(400);
    const p = Object.fromEntries(nodes.map((x) => [x.id, x]));
    const d = (x: string, y: string) => Math.hypot(p[x].x - p[y].x, p[x].y - p[y].y);
    for (const x of nodes) expect(Number.isFinite(x.x) && Number.isFinite(x.y)).toBe(true);
    expect(d("a", "b")).toBeLessThan(d("a", "e"));
    expect(d("d", "e")).toBeLessThan(d("d", "a"));
  });

  it("新的點放在相連的點旁邊，舊的點位置不變", () => {
    const prev = new Map([["a", { x: 500, y: 500 }]]);
    const nodes = placeNodes(["a", "b"], [{ a: "a", b: "b" }], new Map([["a", 1], ["b", 1]]), prev);
    const a = nodes.find((x) => x.id === "a")!;
    const b = nodes.find((x) => x.id === "b")!;
    expect([a.x, a.y]).toEqual([500, 500]);
    expect(Math.hypot(b.x - 500, b.y - 500)).toBeLessThan(50);
  });

  it("2000 張卡片：一步不到 20ms，排完沒有 NaN", () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `c${i}`);
    const edges = Array.from({ length: 1500 }, (_, i) => ({ a: `c${i}`, b: `c${(i * 7 + 3) % 2000}` }));
    const deg = new Map<string, number>();
    for (const e of edges) for (const id of [e.a, e.b]) deg.set(id, (deg.get(id) ?? 0) + 1);
    const nodes = placeNodes(ids, edges, deg, new Map());
    const t = performance.now();
    for (let i = 0; i < 20; i++) step(nodes, edges, 1);
    expect((performance.now() - t) / 20).toBeLessThan(20);
    expect(nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
  });
});
