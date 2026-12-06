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

describe("Git 的提交筆記（gitnotes）", () => {
  it("兩台電腦改不同提交的筆記：照提交合併，路徑不一樣也對得上", async () => {
    const { EMPTY_NOTES, linkRepo, notesOf, repoNotes, syncDocs, withNotes, withSyncDoc } = await import("../git/notes");
    const A = "a".repeat(40);
    const B = "b".repeat(40);
    const id = "github.com/ada/banyan";
    const n = (title: string, text: string, updated = 1) => ({ id: "n1", title, text, updated });
    // 共同的起點：A 提交有一份筆記
    const start = linkRepo(withNotes(EMPTY_NOTES, "C:\\code\\banyan", A, [n("Why", "x")]), "C:\\code\\banyan", id);
    const base = syncDocs(start)[id];
    // Windows 上改了 A 的筆記；Mac（另一個路徑）在 B 加了一份
    const win = withNotes(start, "C:\\code\\banyan", A, [n("Why", "x and y", 2)]);
    const mac = withNotes(linkRepo(withSyncDoc(EMPTY_NOTES, id, base), "/Users/me/banyan", id), "/Users/me/banyan", B, [n("Plan", "z", 3)]);
    const merged = mergeDoc("gitnotes", base, syncDocs(mac)[id], syncDocs(win)[id]);
    const after = withSyncDoc(mac, id, merged);
    expect(notesOf(repoNotes(after, "/Users/me/banyan"), A)[0].text).toBe("x and y");
    expect(notesOf(repoNotes(after, "/Users/me/banyan"), B)[0].title).toBe("Plan");
  });

  it("第一次碰到：兩台在同步前都寫了同一個儲存庫的筆記，合在一起、誰也不蓋掉誰", async () => {
    const { syncDocs, withSyncDoc, repoNotes, notesOf, linkRepo, EMPTY_NOTES } = await import("../git/notes");
    const A = "a".repeat(40);
    const B = "b".repeat(40);
    const note = (id: string, title: string, text: string) => ({ id, title, text, updated: 1 });
    const server = JSON.stringify({ [A]: [note("n1", "From Windows", "w")] });
    const local = JSON.stringify({ [A]: [note("n1", "From Mac", "m"), note("n2", "From Windows", "w")], [B]: [note("n1", "Plan", "p")] });
    const r = applyDocChanges("gitnotes", { "github.com/o/r": local }, emptyState(), [rec("gitnotes", "github.com/o/r", server, 7)]);
    const merged = r.set.get("github.com/o/r")!;
    const f = linkRepo(withSyncDoc(EMPTY_NOTES, "github.com/o/r", merged), "/r", "github.com/o/r");
    expect(notesOf(repoNotes(f, "/r"), A).map((n) => `${n.id}:${n.title}`)).toEqual(["n1:From Windows", "n2:From Mac"]);
    expect(notesOf(repoNotes(f, "/r"), B)).toHaveLength(1);
    // 記了基準版（伺服器那份），下一輪把合好的送上去
    expect(r.state.base["gitnotes/github.com/o/r"].rev).toBe(7);
    expect(planDocPush("gitnotes", syncDocs(f), r.state)[0]).toMatchObject({ op: "upsert", prev: { text: server } });
  });

  it("推送：只送改了的那個遠端", async () => {
    const { EMPTY_NOTES, linkRepo, syncDocs, withNotes } = await import("../git/notes");
    const f = linkRepo(withNotes(EMPTY_NOTES, "/r", "a".repeat(40), [{ id: "n1", title: "T", text: "t", updated: 1 }]), "/r", "github.com/o/r");
    const docs = syncDocs(f);
    const ops = planDocPush("gitnotes", docs, { since: 0, base: {} });
    expect(ops).toEqual([{ op: "upsert", kind: "gitnotes", id: "github.com/o/r", data: { id: "github.com/o/r", text: docs["github.com/o/r"] }, prev: null }]);
    expect(planDocPush("gitnotes", docs, { since: 0, base: { "gitnotes/github.com/o/r": { rev: 3, data: { id: "github.com/o/r", text: docs["github.com/o/r"] } } } })).toEqual([]);
  });
});
