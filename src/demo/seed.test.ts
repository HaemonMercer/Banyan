import { describe, expect, it } from "vitest";
import { Store } from "../store/doc";
import { refIds } from "../store/refs";
import { seedStore, START } from "./seed";

describe("試用版的示範內容", () => {
  it("白板、卡片、資料庫、文獻都放好了，而且不能復原掉", () => {
    const s = new Store();
    const start = seedStore(s);
    const snap = s.getSnapshot();
    const titles = Object.values(snap.boards).map((b) => b.title);
    expect(snap.boards[start].title).toBe(START);
    expect(titles).toEqual(expect.arrayContaining([START, "認識白板", "專案規劃"]));
    const items = Object.values(snap.items[start]);
    expect(items.some((i) => i.type === "doc")).toBe(true);
    expect(items.some((i) => i.type === "database" && i.title === "閱讀清單")).toBe(true);
    expect(items.filter((i) => i.type === "edge")).toHaveLength(3);
    expect(Object.values(snap.cards).filter((c) => c.idea)).toHaveLength(3);
    expect(refIds(snap)).toHaveLength(4);
    expect(s.undo.canUndo()).toBe(false);
  });
});
