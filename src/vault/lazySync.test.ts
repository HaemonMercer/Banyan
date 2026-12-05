import { describe, expect, it } from "vitest";
import { applyIndexPage, digestsOf, emptyIndex, missingMeta, planLazyPush, planUploadAll, remoteDeleted, staleLoaded } from "./lazySync";
import { META_VERSION } from "./docMeta";
import type { SyncState } from "../drawer/vaultSync";

const state: SyncState = {
  since: 10,
  base: {
    "journals/2026-11-29": { rev: 5, data: { id: "2026-11-29", text: "old day" } },
    "journals/2026-11-28": { rev: 4, data: { id: "2026-11-28", text: "another day" } },
    "pages/Ideas": { rev: 6, data: { id: "Ideas", text: "ideas" } },
  },
};

describe("用到才下載的同步", () => {
  it("沒讀進來的文件什麼都不送：快取不見、換到空資料夾都不會刪 Vault 上的", () => {
    expect(planLazyPush("journals", {}, state)).toEqual([]);
    // 只讀進來一份、沒改：也不送
    expect(planLazyPush("journals", { "2026-11-29": "old day" }, state)).toEqual([]);
  });

  it("讀進來、被改成空白的才是刪除（使用者在這台刪的）；讀進來就是空白的不算", () => {
    expect(planLazyPush("journals", { "2026-11-29": "" }, state, (id) => id === "2026-11-29")).toEqual([
      { op: "delete", kind: "journals", id: "2026-11-29", base: 5 },
    ]);
    // 啟動時索引還沒好、快取被清掉……讀到空白：不刪
    expect(planLazyPush("journals", { "2026-11-29": "" }, state)).toEqual([]);
  });

  it("改了的送 upsert，帶著基準版與索引", () => {
    const [op] = planLazyPush("journals", { "2026-11-29": "new day [[Ideas]]" }, state);
    expect(op).toMatchObject({ op: "upsert", kind: "journals", id: "2026-11-29", prev: { id: "2026-11-29", text: "old day" } });
    expect(op.op === "upsert" && op.meta).toEqual({ v: META_VERSION, d: "new day [[Ideas]]" });
    const [fresh] = planLazyPush("pages", { New: "hello" }, state);
    expect(fresh).toMatchObject({ op: "upsert", prev: null });
  });

  it("索引：拉到的變更併進來，只記用到才下載的種類；摘要給畫面用", () => {
    let ix = applyIndexPage(
      emptyIndex(),
      [
        { kind: "journals", id: "2026-11-29", rev: 7, deleted: false, meta: { v: META_VERSION, d: "- { } call" } },
        { kind: "pages", id: "Old", rev: 8, deleted: false, meta: null },
        { kind: "items", id: "i1", rev: 9, deleted: false, meta: null },
      ],
      9,
    );
    expect(ix.since).toBe(9);
    expect(Object.keys(ix.entries).sort()).toEqual(["journals/2026-11-29", "pages/Old"]);
    expect(digestsOf(ix, "journals")).toEqual({ "2026-11-29": "- { } call" });
    // 沒有索引的先是空字串，等補
    expect(digestsOf(ix, "pages")).toEqual({ Old: "" });
    expect(missingMeta("pages", ix)).toEqual(["Old"]);
    ix = applyIndexPage(ix, [{ kind: "pages", id: "Old", rev: 10, deleted: true, meta: null }], 10);
    expect(digestsOf(ix, "pages")).toEqual({});
  });

  it("讀進來的文件 Vault 上比較新才下載；Vault 上刪掉而沒讀進來的清掉快取", () => {
    const ix = applyIndexPage(
      emptyIndex(),
      [
        { kind: "journals", id: "2026-11-29", rev: 7, deleted: false, meta: null },
        { kind: "journals", id: "2026-11-28", rev: 9, deleted: true, meta: null },
        { kind: "journals", id: "2026-11-27", rev: 3, deleted: false, meta: null },
      ],
      9,
    );
    expect(staleLoaded("journals", { "2026-11-29": "old day", "2026-11-27": "x" }, ix, state)).toEqual(["2026-11-29", "2026-11-27"]);
    expect(remoteDeleted("journals", { "2026-11-29": "old day" }, ix, state)).toEqual(["2026-11-28"]);
    // 讀進來的由合併處理，不在這裡
    expect(remoteDeleted("journals", { "2026-11-28": "another day" }, ix, state)).toEqual([]);
  });
});

describe("planUploadAll", () => {
  const ix = applyIndexPage(
    emptyIndex(),
    [
      { kind: "journals", id: "2026-11-29", rev: 5, deleted: false, meta: null },
      { kind: "journals", id: "2026-11-28", rev: 9, deleted: false, meta: null },
      { kind: "journals", id: "2026-11-01", rev: 3, deleted: true, meta: null },
    ],
    20,
  );

  it("sends what the Vault lacks even if the sync state remembers it (a new server at the same address)", () => {
    const fresh = applyIndexPage(emptyIndex(), [], 0);
    const r = planUploadAll("journals", { "2026-11-29": "old day", "2026-11-27": "new" }, fresh, state);
    expect(r.ops.map((o) => (o.op === "upsert" ? [o.id, o.prev] : null))).toEqual([
      ["2026-11-29", null],
      ["2026-11-27", null],
    ]);
  });

  it("sends local edits on top of the Vault's version, leaves the rest for a merge, never revives deletions", () => {
    const r = planUploadAll(
      "journals",
      { "2026-11-29": "edited day", "2026-11-28": "differs", "2026-11-01": "gone there", "2026-11-02": "  " },
      ix,
      state,
    );
    expect(r.ops).toHaveLength(1);
    expect(r.ops[0]).toMatchObject({ op: "upsert", id: "2026-11-29", prev: { text: "old day" } });
    // 基準版 rev 4、Vault 上 9：要先合併
    expect(r.onVault).toBe(1);
    expect(r.deleted).toBe(1);
    expect(r.ops.some((o) => o.op === "delete")).toBe(false);
  });
});
