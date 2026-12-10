import { describe, expect, it } from "vitest";
import * as A from "./actions";
import { Store } from "./doc";
import type { BoxItem } from "./model";

describe("卡片庫群選", () => {
  const setup = () => {
    const s = new Store();
    const b = A.createBoard(s, "A");
    const ids = ["一", "二", "三", "四"].map((t) => A.createCard(s, `# ${t}`));
    return { s, b, ids, items: () => Object.values(s.getSnapshot().items[b]) as BoxItem[] };
  };

  it("一列三張排好，已經在白板上的不再加，一次復原", () => {
    const { s, b, ids, items } = setup();
    A.addItem(s, b, { type: "card", cardId: ids[1], x: 0, y: 0, w: 280, h: null });
    s.undo.stopCapturing();
    const extra = A.createCard(s, "# 五");
    s.undo.stopCapturing();
    const r = A.addCards(s, b, [...ids, extra], { x: 100, y: 200 });
    expect(r.existed).toBe(1);
    const at = r.added.map((id) => items().find((i) => i.id === id)!);
    expect(at.map((i) => i.x)).toEqual([100, 404, 708, 100]);
    expect(at[0].y).toBe(200);
    expect(at[3].y).toBeGreaterThan(260);
    s.undo.undo();
    expect(items()).toHaveLength(1);
  });

  it("沒給位置時放在原有內容的右邊", () => {
    const { s, b, ids, items } = setup();
    A.addItem(s, b, { type: "card", cardId: ids[0], x: 50, y: 30, w: 280, h: null });
    const r = A.addCards(s, b, [ids[1]]);
    expect(items().find((i) => i.id === r.added[0])).toMatchObject({ x: 410, y: 30 });
  });

  it("一次刪除好幾張，白板上的也不見，一次復原", () => {
    const { s, b, ids, items } = setup();
    A.addCards(s, b, ids);
    s.undo.stopCapturing();
    A.deleteCards(s, ids.slice(0, 3));
    expect(s.cards.size).toBe(1);
    expect(items()).toHaveLength(1);
    s.undo.undo();
    expect(s.cards.size).toBe(4);
    expect(items()).toHaveLength(4);
  });
});
