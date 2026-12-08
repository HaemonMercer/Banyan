import { describe, expect, it } from "vitest";
import { foldKeys, foldsAround, hiddenStarts, migrateFolds } from "./fold";
import { parseDoc } from "./markdown";

const SRC = "1. one\n   1. a\n   2. b\n\n   inside\n\n2. two\n\nafter\n";

describe("收合清單項目", () => {
  it("只有有子項目或段落的項目可以收合", () => {
    const keys = foldKeys(parseDoc(SRC));
    expect([...keys.values()]).toEqual(["one#0"]);
  });

  it("收合著的項目裡面的區塊藏起來，項目本身與後面的不藏", () => {
    const doc = parseDoc(SRC);
    const keys = foldKeys(doc);
    const hidden = hiddenStarts(doc, keys, new Set(["one#0"]));
    const text = doc.blocks.filter((b) => hidden.has(b.start)).map((b) => doc.lines[b.start].trim());
    expect(text).toEqual(["1. a", "2. b", "inside"]);
  });

  it("找出包著某個區塊的收合項目", () => {
    const doc = parseDoc(SRC);
    const keys = foldKeys(doc);
    const inside = doc.blocks.find((b) => doc.lines[b.start].trim() === "inside")!;
    expect(foldsAround(doc, keys, new Set(["one#0"]), inside.start)).toEqual(["one#0"]);
    const after = doc.blocks.find((b) => doc.lines[b.start] === "after")!;
    expect(foldsAround(doc, keys, new Set(["one#0"]), after.start)).toEqual([]);
  });

  it("改了收合著的項目的文字：收合跟著換鍵", () => {
    const before = foldKeys(parseDoc(SRC));
    const after = foldKeys(parseDoc(SRC.replace("1. one", "1. ONE")));
    expect([...migrateFolds(before, after, new Set(["one#0"]))]).toEqual(["ONE#0"]);
    const same = new Set(["one#0"]);
    expect(migrateFolds(before, before, same)).toBe(same);
  });

  it("同樣文字的項目用第幾個分開", () => {
    const keys = foldKeys(parseDoc("- x\n  - a\n- x\n  - b\n"));
    expect([...keys.values()]).toEqual(["x#0", "x#1"]);
  });
});
