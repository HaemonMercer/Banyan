import { describe, expect, it } from "vitest";
import * as A from "./actions";
import { Store } from "./doc";
import type { Item } from "./model";

describe("把卡片拖到別的白板", () => {
  const setup = () => {
    const s = new Store();
    const from = A.createBoard(s, "來源");
    const to = A.createBoard(s, "目標");
    const cards = ["一", "二", "三"].map((t) => A.createCard(s, `# ${t}`));
    const put = (b: string, i: number, x: number, y: number) => A.addItem(s, b, { type: "card", cardId: cards[i], x, y, w: 280, h: null }).id;
    const list = (b: string) => Object.values(s.getSnapshot().items[b] ?? {}) as Item[];
    s.undo.stopCapturing();
    return { s, from, to, cards, put, list };
  };

  it("移動：保持相對位置、放在目標內容右邊，帶走兩端都在的連線，一次復原", () => {
    const { s, from, to, put, list } = setup();
    const a = put(from, 0, 100, 100);
    const b = put(from, 1, 500, 200);
    const c = put(from, 2, 100, 600);
    A.addItem(s, from, { type: "edge", from: a, to: b, label: "因為", arrow: "end", style: "curve", color: "default" });
    A.addItem(s, from, { type: "edge", from: a, to: c, label: "", arrow: "end", style: "curve", color: "default" });
    const other = A.createCard(s, "# 原有");
    A.addItem(s, to, { type: "card", cardId: other, x: 0, y: 50, w: 300, h: null });
    s.undo.stopCapturing();

    const r = A.sendCards(s, from, to, [a, b], true);
    expect(r).toMatchObject({ existed: 0, total: 2 });
    const dst = list(to);
    const na = dst.find((i) => i.id === r.added[0]) as Item & { x: number; y: number };
    const nb = dst.find((i) => i.id === r.added[1]) as Item & { x: number; y: number };
    expect([na.x, na.y]).toEqual([380, 50]);
    expect([nb.x - na.x, nb.y - na.y]).toEqual([400, 100]);
    const edges = dst.filter((i) => i.type === "edge");
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ from: na.id, to: nb.id, label: "因為" });
    // 來源只剩第三張，連到它的線也拿掉
    expect(list(from).map((i) => i.id)).toEqual([c]);

    s.undo.undo();
    expect(list(from)).toHaveLength(5);
    expect(list(to)).toHaveLength(1);
  });

  it("複製：來源不變；已經在目標上的不再加", () => {
    const { s, from, to, put, list } = setup();
    const a = put(from, 0, 0, 0);
    const b = put(from, 1, 300, 0);
    put(to, 1, 0, 0);
    s.undo.stopCapturing();
    const r = A.sendCards(s, from, to, [a, b], false);
    expect(r).toMatchObject({ existed: 1, total: 2 });
    expect(r.added).toHaveLength(1);
    expect(list(from)).toHaveLength(2);
    expect(list(to)).toHaveLength(2);
  });

  it("移動時已經在目標上的也從來源拿掉；連線改接到目標原有的那張", () => {
    const { s, from, to, put, list } = setup();
    const a = put(from, 0, 0, 0);
    const b = put(from, 1, 300, 0);
    A.addItem(s, from, { type: "edge", from: a, to: b, label: "", arrow: "end", style: "curve", color: "default" });
    const t = put(to, 1, 0, 0);
    s.undo.stopCapturing();
    const r = A.sendCards(s, from, to, [a, b], true);
    expect(list(from)).toHaveLength(0);
    const edge = list(to).find((i) => i.type === "edge");
    expect(edge).toMatchObject({ from: r.added[0], to: t });
  });

  it("不是卡片的、同一個白板：不動", () => {
    const { s, from, put, list } = setup();
    const a = put(from, 0, 0, 0);
    const text = A.addItem(s, from, { type: "text", text: "字", x: 0, y: 0, w: 100, h: null }).id;
    expect(A.sendCards(s, from, from, [a], true).total).toBe(0);
    const to2 = A.createBoard(s, "別的");
    const r = A.sendCards(s, from, to2, [text], true);
    expect(r.total).toBe(0);
    expect(list(from)).toHaveLength(2);
  });
});
