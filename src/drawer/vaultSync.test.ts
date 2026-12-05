import { describe, expect, it } from "vitest";
import { parseLibrary, type Library } from "./model";
import { applyServer, emptyState, merge3, planPush, pushedChanges, same, type Rec, type ServerRecord, type SyncState } from "./vaultSync";

const lib = (raw: Rec): Library => parseLibrary(JSON.stringify(raw));
const item = (id: string, extra: Rec = {}): Rec => ({ id, type: "book", title: "T", key: id, tags: [], ...extra });
const srv = (kind: ServerRecord["kind"], data: Rec, rev = 1, deleted = false): ServerRecord => ({ kind, id: String(data.id), rev, deleted, data });

/** 從伺服器拿到一批（第一次同步）之後的狀態 */
function pulled(records: ServerRecord[], local: Library = lib({})): { lib: Library; state: SyncState } {
  return applyServer(local, emptyState(), records);
}

describe("vault sync", () => {
  it("an item keeps its collection when the collection comes later in the same pull (vault.ts applies all pages together)", () => {
    const r = pulled([srv("items", item("i1", { collections: ["c1"] }), 2), srv("collections", { id: "c1", name: "C", parent: null }, 3)]);
    expect(r.lib.items[0].collections).toEqual(["c1"]);
    expect(planPush(r.lib, r.state)).toEqual([]);
  });

  it("adds server records and then has nothing to push (unknown fields stay on the server)", () => {
    const file = { id: "F1", name: "a.pdf", src: "media/ab.pdf", folders: [], tags: [], size: 3, added: 1, modified: 1, ocis: { id: "old" }, future: 42 };
    const r = pulled([srv("items", item("i1", { serverOnly: true })), srv("files", file)]);
    expect(r.lib.items.map((i) => i.id)).toEqual(["i1"]);
    expect("future" in r.lib.files[0] || "ocis" in r.lib.files[0]).toBe(false);
    expect(planPush(r.lib, r.state)).toEqual([]);
  });

  it("pushes only the changed field; untouched fields keep the server's own value", () => {
    const att = { id: "a1", name: "x.pdf", src: "media/ab.pdf", kind: "file", added: 1, oldLink: { id: "zzz" } };
    const r = pulled([srv("items", item("i1", { serverOnly: true, attachments: [att] }), 3)]);
    const edited = { ...r.lib, items: r.lib.items.map((i) => ({ ...i, title: "New" })) };
    const ops = planPush(edited, r.state);
    expect(ops).toHaveLength(1);
    const op = ops[0];
    if (op.op !== "upsert") throw new Error("upsert expected");
    expect(op.data.title).toBe("New");
    expect(op.prev?.title).toBe("T");
    // 沒改的欄位照伺服器原樣送回（Banyan 不認得的、清單裡面的都在），伺服器比對時不會以為它們改了
    expect(op.data.serverOnly).toBe(true);
    expect(op.data.attachments).toEqual([att]);
    expect(same(op.data.attachments, op.prev?.attachments)).toBe(true);
  });

  it("an edited list goes up as Banyan has it, compared with the server's original", () => {
    const att = { id: "a1", name: "x.pdf", src: "media/ab.pdf", kind: "file", added: 1, oldLink: { id: "zzz" } };
    const r = pulled([srv("items", item("i1", { attachments: [att] }), 3)]);
    const edited = { ...r.lib, items: r.lib.items.map((i) => ({ ...i, attachments: i.attachments.map((a) => ({ ...a, name: "renamed.pdf" })) })) };
    const op = planPush(edited, r.state)[0];
    if (op.op !== "upsert") throw new Error("upsert expected");
    expect((op.data.attachments as Rec[])[0].name).toBe("renamed.pdf");
    expect(op.prev?.attachments).toEqual([att]);
  });

  it("merges a server change into a locally edited record", () => {
    const r = pulled([srv("items", item("i1"), 1)]);
    const edited = { ...r.lib, items: r.lib.items.map((i) => ({ ...i, title: "Mine" })) };
    const next = applyServer(edited, r.state, [srv("items", item("i1", { tags: ["china"] }), 2)]);
    expect(next.lib.items[0].title).toBe("Mine");
    expect(next.lib.items[0].tags).toEqual(["china"]);
    expect(next.state.base["items/i1"].rev).toBe(2);
    // 只剩本機改的標題要推
    const ops = planPush(next.lib, next.state);
    expect(ops).toHaveLength(1);
    expect(ops[0].op === "upsert" && ops[0].prev?.tags).toEqual(["china"]);
  });

  it("removes server deletions unless edited here", () => {
    const r = pulled([srv("items", item("i1")), srv("items", item("i2"))]);
    const edited = { ...r.lib, items: r.lib.items.map((i) => (i.id === "i2" ? { ...i, title: "Kept" } : i)) };
    const next = applyServer(edited, r.state, [srv("items", item("i1"), 2, true), srv("items", item("i2"), 2, true)]);
    expect(next.lib.items.map((i) => i.id)).toEqual(["i2"]);
    // 改過的那筆會被重新建立
    expect(planPush(next.lib, next.state)).toMatchObject([{ op: "upsert", id: "i2", prev: null }]);
  });

  it("pushes local deletions and keeps them deleted when the server changes them", () => {
    const r = pulled([srv("items", item("i1"), 4)]);
    const gone = { ...r.lib, items: [] };
    expect(planPush(gone, r.state)).toEqual([{ op: "delete", kind: "items", id: "i1", base: 4 }]);
    const next = applyServer(gone, r.state, [srv("items", item("i1", { title: "Edited elsewhere" }), 5)]);
    expect(next.lib.items).toEqual([]);
    expect(planPush(next.lib, next.state)).toEqual([{ op: "delete", kind: "items", id: "i1", base: 5 }]);
  });

  it("first sync on a device that already has the library: the Vault's version wins, records only here are pushed", () => {
    const local = lib({ items: [item("i1", { title: "Old local title" }), item("i9")] });
    const r = applyServer(local, emptyState(), [srv("items", item("i1", { tags: ["x"] }), 1)]);
    const i1 = r.lib.items.find((i) => i.id === "i1");
    expect([i1?.title, i1?.tags]).toEqual(["T", ["x"]]);
    expect(planPush(r.lib, r.state)).toMatchObject([{ op: "upsert", id: "i9", prev: null }]);
  });

  it("keeps an edit made while a new record was being pushed", () => {
    const sentRec = { ...lib({ items: [item("n1")] }).items[0] } as unknown as Rec;
    const editedMeanwhile = lib({ items: [{ ...sentRec, title: "Typed during upload" }] });
    const r = applyServer(editedMeanwhile, emptyState(), [srv("items", { ...sentRec, serverAdded: 1 }, 5)], new Map([["items/n1", sentRec]]));
    expect(r.lib.items[0].title).toBe("Typed during upload");
    expect(planPush(r.lib, r.state)).toMatchObject([{ op: "upsert", id: "n1" }]);
  });

  it("keeps collections the items point to when both arrive together", () => {
    const r = pulled([srv("items", item("i1", { collections: ["c1"] })), srv("collections", { id: "c1", name: "China", parent: null })]);
    expect(r.lib.items[0].collections).toEqual(["c1"]);
    expect(planPush(r.lib, r.state)).toEqual([]);
  });

  it("merge3 and helpers", () => {
    expect(merge3({ a: 1, b: 1 }, { a: 2, b: 1 }, { a: 1, b: 3, c: 4 })).toEqual({ a: 2, b: 3, c: 4 });
    expect(merge3(undefined, { a: 1 }, undefined)).toEqual({ a: 1 });
    expect(same({ a: 1, b: [1, { y: 1, x: 2 }] }, { b: [1, { x: 2, y: 1 }], a: 1 })).toBe(true);
    expect(
      pushedChanges([
        { kind: "items", id: "a", status: "applied", record: { rev: 3, deleted: false, data: { id: "a" } } },
        { kind: "items", id: "b", status: "missing" },
        { kind: "items", id: "c", status: "invalid" },
      ]),
    ).toEqual([
      { kind: "items", id: "a", rev: 3, deleted: false, data: { id: "a" } },
      { kind: "items", id: "b", rev: 0, deleted: true, data: {} },
    ]);
  });
});
