import { describe, expect, it } from "vitest";
import { applyDocChanges, mediaRefs, mergeDoc, mergeLines, planDocPush, sentTexts } from "./vaultDocs";
import { emptyState, type ServerRecord, type SyncState } from "./vaultSync";

const rec = (kind: ServerRecord["kind"] | string, id: string, text: string, rev = 1, deleted = false): ServerRecord =>
  ({ kind, id, rev, deleted, data: { id, text } }) as ServerRecord;

const based = (entries: [string, string, number?][]): SyncState => ({
  since: 0,
  base: Object.fromEntries(entries.map(([key, text, rev]) => [key, { rev: rev ?? 1, data: { id: key.split("/").slice(1).join("/"), text } }])),
});

describe("mergeLines", () => {
  it("takes each side's edits to different lines", () => {
    const base = "# Day\n- a\n- b\n- c";
    expect(mergeLines(base, "# Day\n- A\n- b\n- c", "# Day\n- a\n- b\n- C")).toBe("# Day\n- A\n- b\n- C");
    expect(mergeLines(base, "# Day\n- a\n- b\n- c\n- d", "# Day\n- a\n- b\n- c")).toBe("# Day\n- a\n- b\n- c\n- d");
    expect(mergeLines(base, "# Day\n- b\n- c", "# Day\n- a\n- b\n- c\n- e")).toBe("# Day\n- b\n- c\n- e");
  });

  it("keeps both versions of a line edited on both sides", () => {
    expect(mergeLines("x\nshared\ny", "x\nmine\ny", "x\ntheirs\ny")).toBe("x\nmine\ntheirs\ny");
    // 兩邊改成一樣的不重複
    expect(mergeLines("x\nold\ny", "x\nnew\ny", "x\nnew\ny")).toBe("x\nnew\ny");
  });

  it("first contact (empty base) keeps both texts", () => {
    expect(mergeLines("", "mine", "theirs")).toBe("mine\ntheirs");
  });
});

describe("mergeDoc", () => {
  it("merges JSON documents by field", () => {
    const base = JSON.stringify({ board: { cards: [] }, docs: [], tasks: null });
    const local = JSON.stringify({ board: { cards: [1] }, docs: [], tasks: null });
    const server = JSON.stringify({ board: { cards: [] }, docs: ["d"], tasks: null });
    expect(JSON.parse(mergeDoc("desk", base, local, server))).toEqual({ board: { cards: [1] }, docs: ["d"], tasks: null });
    // Markdown 種類照行合併
    expect(mergeDoc("pages", "a\nb", "A\nb", "a\nB")).toBe("A\nB");
  });
});

describe("planDocPush", () => {
  it("sends new, changed and emptied documents", () => {
    const state = based([
      ["journals/2026-11-29", "old"],
      ["journals/2026-11-28", "gone", 4],
      ["pages/Other", "x"],
    ]);
    const ops = planDocPush("journals", { "2026-11-30": "# new", "2026-11-29": "changed", "2026-11-28": "  ", "2026-11-27": "" }, state);
    expect(ops).toEqual([
      { op: "upsert", kind: "journals", id: "2026-11-30", data: { id: "2026-11-30", text: "# new" }, prev: null },
      { op: "upsert", kind: "journals", id: "2026-11-29", data: { id: "2026-11-29", text: "changed" }, prev: { id: "2026-11-29", text: "old" } },
      { op: "delete", kind: "journals", id: "2026-11-28", base: 4 },
    ]);
    expect(planDocPush("journals", { "2026-11-29": "old" }, based([["journals/2026-11-29", "old"]]))).toEqual([]);
  });
});

describe("applyDocChanges", () => {
  it("takes server text when unchanged here, merges when both changed", () => {
    const state = based([
      ["pages/A", "a\nb"],
      ["pages/B", "same"],
    ]);
    const docs = { A: "A\nb", B: "same" };
    const r = applyDocChanges("pages", docs, state, [rec("pages", "A", "a\nB", 2), rec("pages", "B", "updated", 2), rec("journals", "x", "ignored")]);
    expect([...r.set]).toEqual([
      ["A", "A\nB"],
      ["B", "updated"],
    ]);
    expect(r.state.base["pages/A"]).toEqual({ rev: 2, data: { id: "A", text: "a\nB" } });
    expect(r.state.base["journals/x"]).toBeUndefined();
  });

  it("adds new documents and removes deleted ones unless edited here", () => {
    const state = based([
      ["journals/d1", "x"],
      ["journals/d2", "y"],
    ]);
    const r = applyDocChanges("journals", { d1: "x", d2: "y edited" }, state, [rec("journals", "d0", "new"), rec("journals", "d1", "", 3, true), rec("journals", "d2", "", 3, true)]);
    expect([...r.set]).toEqual([
      ["d0", "new"],
      ["d1", ""],
    ]);
    expect(r.state.base["journals/d2"]).toBeUndefined();
    // 改過的那份下一輪重新建立
    expect(planDocPush("journals", { d0: "new", d2: "y edited" }, r.state)).toMatchObject([{ op: "upsert", id: "d2", prev: null }]);
  });

  it("first contact with different content keeps local and leaves no base, so the server records a conflict", () => {
    const r = applyDocChanges("desk", { Plan: '{"a":1}' }, emptyState(), [rec("desk", "Plan", '{"a":2}', 5)]);
    expect(r.set.size).toBe(0);
    expect(r.state.base["desk/Plan"]).toBeUndefined();
    expect(planDocPush("desk", { Plan: '{"a":1}' }, r.state)).toMatchObject([{ op: "upsert", id: "Plan", prev: null }]);
  });

  it("keeps an edit made while the push was in flight", () => {
    const ops = planDocPush("pages", { A: "one" }, emptyState());
    const r = applyDocChanges("pages", { A: "one\ntwo" }, emptyState(), [rec("pages", "A", "one", 7)], sentTexts(ops));
    expect(r.set.size).toBe(0);
    expect(r.state.base["pages/A"].rev).toBe(7);
    expect(planDocPush("pages", { A: "one\ntwo" }, r.state)).toMatchObject([{ op: "upsert", prev: { text: "one" } }]);
  });
});

it("finds media references in Markdown and JSON", () => {
  const refs = mediaRefs(["![x](media/abc123.png) and media/v.mp4.", '{"src":"media/c02b.pdf","x":"https://a.com/b"}']);
  expect([...refs].sort()).toEqual(["abc123.png", "c02b.pdf", "v.mp4"]);
});
