import { describe, expect, it } from "vitest";
import { emptyHistory, remember, undoStep } from "./undo";

describe("undo history", () => {
  it("undoes, redoes and clears redo on a new change", () => {
    const h = emptyHistory<string>();
    remember(h, "a");
    remember(h, "b");
    expect(undoStep(h, "c")).toBe("b");
    expect(undoStep(h, "b")).toBe("a");
    expect(undoStep(h, "a")).toBeUndefined();
    expect(undoStep(h, "a", true)).toBe("b");
    remember(h, "b");
    expect(h.future).toEqual([]);
    expect(undoStep(h, "x", true)).toBeUndefined();
  });

  it("keeps at most limit steps", () => {
    const h = emptyHistory<number>();
    for (let i = 0; i < 5; i++) remember(h, i, 3);
    expect(h.past).toEqual([2, 3, 4]);
  });
});
