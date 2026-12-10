import { describe, expect, it } from "vitest";
import * as A from "./actions";
import { Store } from "./doc";
import { buildMind, kidsOf, layoutMind, mindTarget, mindTree } from "./mind";
import type { BoxItem, Item } from "./model";

const size = () => ({ w: 100, h: 30 });

function setup() {
  const s = new Store();
  const b = A.createBoard(s, "A");
  const root = A.addItem(s, b, { type: "node", text: "根", x: 0, y: 0, w: 100, h: null }).id;
  const items = () => s.getSnapshot().items[b];
  const layout = () => layoutMind(items(), buildMind(items()), size);
  const add = (parent: string, more = {}) => A.addMindNode(s, b, { parent, ...more });
  return { s, b, root, items, layout, add, kids: (id: string) => kidsOf(buildMind(items()), id) };
}

describe("心智圖", () => {
  it("下層排在右邊、上下置中、不重疊；多的往外撐開", () => {
    const { root, add, layout } = setup();
    const a = add(root);
    const b = add(root);
    const a1 = add(a);
    const a2 = add(a);
    const L = layout();
    const y = (id: string) => L.get(id)!.rect.y;
    expect(L.get(a)!.rect.x).toBe(156);
    expect(L.get(a1)!.rect.x).toBe(312);
    expect(y(a2) - y(a1)).toBe(46);
    expect(y(a)).toBe((y(a1) + y(a2)) / 2);
    expect(y(b)).toBeGreaterThanOrEqual(y(a2) + 30 + 16);
    expect(y(root)).toBe(0);
  });

  it("插到同層的前面、後面", () => {
    const { root, add, kids } = setup();
    const a = add(root);
    const b = add(root, { ref: a, where: "before" });
    const c = add(root, { ref: b, where: "after" });
    expect(kids(root)).toEqual([b, c, a]);
  });

  it("第一層自動配不同顏色，下層跟著上層", () => {
    const { root, add, layout } = setup();
    const a = add(root);
    const b = add(root);
    const b1 = add(b);
    const L = layout();
    expect([L.get(a)!.stroke, L.get(b)!.stroke, L.get(b1)!.stroke]).toEqual(["#337ea9", "#448361", "#448361"]);
  });

  it("換配色：每個分支各用一色，自己設過的清掉，一次復原；調換順序不換色", () => {
    const { s, b, root, add, layout } = setup();
    const [x, y] = [add(root), add(root)];
    A.updateItem(s, b, x, { color: "red" });
    expect(layout().get(x)!.color).toBe("red");
    expect(layout().get(x)!.stroke).toBeUndefined();
    s.undo.stopCapturing();
    A.setMindPalette(s, b, root, "cool");
    const strokes = () => [x, y].map((i) => layout().get(i)!.stroke);
    expect(strokes()).toEqual(["#2f6f9f", "#3a8f8f"]);
    s.undo.undo();
    expect(strokes()).toEqual([undefined, "#448361"]);
    s.undo.redo();
    A.attachMind(s, b, x, { parent: root, ref: y, where: "after" });
    expect(strokes()).toEqual(["#2f6f9f", "#3a8f8f"]);
    const z = add(root, { ref: y, where: "before" });
    expect(layout().get(z)!.stroke).toBe("#5a6fb5");
  });

  it("左右兩邊：後半排到左邊，新的加到少的那邊", () => {
    const { s, b, root, add, layout } = setup();
    const ids = [add(root), add(root), add(root)];
    A.setMindLayout(s, b, root, "both");
    expect(ids.map((i) => layout().get(i)!.side)).toEqual(["right", "right", "left"]);
    const more = add(root);
    expect(layout().get(more)!.side).toBe("left");
  });

  it("收合：下層不排列；加下層時自動展開", () => {
    const { s, b, root, add, layout } = setup();
    const a = add(root);
    const a1 = add(a);
    A.updateItem(s, b, a, { mindCollapsed: true });
    expect(layout().has(a1)).toBe(false);
    add(a);
    expect(layout().has(a1)).toBe(true);
  });

  it("移除節點連同下層，可以復原", () => {
    const { s, b, root, add, items } = setup();
    const a = add(root);
    add(a);
    s.undo.stopCapturing();
    A.removeItems(s, b, [a]);
    expect(Object.keys(items())).toEqual([root]);
    s.undo.undo();
    expect(Object.keys(items())).toHaveLength(3);
  });

  it("刪除卡片時，它的下層接到上一層", () => {
    const { s, b, root, add, items, kids } = setup();
    const card = A.createCard(s, "x");
    const ci = A.addItem(s, b, { type: "card", cardId: card, x: 0, y: 0, w: 200, h: null }).id;
    A.attachMind(s, b, ci, { parent: root });
    const k = add(ci);
    A.deleteCard(s, card);
    expect(items()[ci]).toBeUndefined();
    expect(kids(root)).toEqual([k]);
  });

  it("轉成卡片：留在原位，下層不變", () => {
    const { s, b, root, add, items } = setup();
    const a = add(root);
    const a1 = add(a);
    A.updateItem(s, b, a, { text: "想法" });
    A.nodeToCard(s, b, a);
    const it = items()[a];
    expect(it).toMatchObject({ type: "card", mindParent: root });
    expect(it.type === "card" && s.getSnapshot().cards[it.cardId].name).toBe("想法");
    expect(mindTree(buildMind(items()), a)).toEqual([a, a1]);
  });

  it("不能接到自己的下層；同時搬移接成一圈時會斷開", () => {
    const { s, b, root, add, items, layout } = setup();
    const a = add(root);
    const a1 = add(a);
    A.attachMind(s, b, a, { parent: a1 });
    expect((items()[a] as BoxItem).mindParent).toBe(root);
    A.updateItem(s, b, a, { mindParent: a1 });
    expect(layout().size).toBe(3);
  });

  it("貼上：整棵樹接好，是新的心智圖", () => {
    const { s, b, root, add, items } = setup();
    const a = add(root);
    const a1 = add(a);
    const clip: Item[] = [items()[a], items()[a1]];
    const made = A.paste(s, b, { sourceBoard: b, items: clip }, 10, 10);
    expect((items()[made[0]] as BoxItem).mindParent ?? null).toBe(null);
    expect((items()[made[1]] as BoxItem).mindParent).toBe(made[0]);
  });

  it("拖放的位置：中間是下層，邊緣是同層之間", () => {
    const { root, add, items, layout } = setup();
    const a = add(root);
    const m = buildMind(items());
    const r = layout().get(a)!.rect;
    expect(mindTarget(m, layout(), { x: r.x + 5, y: r.y + 15 })).toEqual({ parent: a });
    expect(mindTarget(m, layout(), { x: r.x + 5, y: r.y - 5 })).toMatchObject({ parent: root, ref: a, where: "before" });
    expect(mindTarget(m, layout(), { x: r.x + 5, y: r.y + 200 })).toBe(null);
    expect(mindTarget(m, layout(), { x: r.x + 5, y: r.y + 15 }, [a])).toBe(null);
  });
});
