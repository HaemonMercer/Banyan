import { describe, expect, it } from "vitest";
import { idbDocStore } from "./idbDocs";
import { idbGet } from "./idb";

// 測試環境沒有 IndexedDB：走記憶體的退路，規則一樣
describe("idbDocStore", () => {
  it("keeps contents and the list together; blank removes", async () => {
    const s = idbDocStore("pages", "t1");
    await s.write("A", "hello");
    await s.write("B", "world");
    expect((await s.list()).sort()).toEqual(["A", "B"]);
    expect(await s.read("A")).toBe("hello");
    await s.write("A", "  ");
    expect(await s.list()).toEqual(["B"]);
    expect(await s.read("A")).toBe("");
    expect(await idbGet("doc|t1|pages|A")).toBeUndefined();
  });

  it("doesn't rewrite the list when only the content changes", async () => {
    const s = idbDocStore("pages", "t2");
    await s.write("A", "one");
    const list = await idbGet<string[]>("docs|t2|pages");
    await s.write("A", "two");
    expect(await idbGet<string[]>("docs|t2|pages")).toBe(list);
    expect(await s.read("A")).toBe("two");
  });

  it("renames in one step", async () => {
    const s = idbDocStore("desk", "t3");
    await s.write("old", "{}x");
    await s.rename!("old", "new");
    expect(await s.list()).toEqual(["new"]);
    expect(await s.read("new")).toBe("{}x");
    expect(await s.read("old")).toBe("");
    // 新的實例從存起來的清單讀
    expect(await idbDocStore("desk", "t3").list()).toEqual(["new"]);
  });

  it("keeps scopes apart", async () => {
    await idbDocStore("journals", "u1").write("2026-11-30", "a");
    expect(await idbDocStore("journals", "u2").list()).toEqual([]);
  });
});
