import { beforeEach, expect, test, vi } from "vitest";

const data = new Map<string, string>();
const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
const dropped: string[] = [];
vi.stubGlobal("window", globalThis);
vi.stubGlobal("localStorage", storage);
vi.stubGlobal("indexedDB", {
  deleteDatabase: (db: string) => {
    dropped.push(db);
    const r = {} as { onsuccess?: () => void };
    queueMicrotask(() => r.onsuccess?.());
    return r;
  },
});
const s = await import("./server");

beforeEach(() => {
  data.clear();
  dropped.length = 0;
  vi.useRealTimers();
});

test("刪除本機工作區後可以復原", () => {
  const a = s.addLocal("讀書筆記");
  s.deleteLocal(a);
  expect(s.locals()).toEqual([s.DEFAULT_LOCAL]);
  expect(s.deletedLocals().map((w) => w.name)).toEqual(["讀書筆記"]);
  expect(s.undeleteLocal(s.deletedLocals()[0])).toEqual(a);
  expect(s.locals()).toEqual([s.DEFAULT_LOCAL, a]);
  expect(s.deletedLocals()).toEqual([]);
});

test("預設的本機工作區也能刪；刪掉最後一個會建立空白的", () => {
  const to = s.nextWs(s.DEFAULT_LOCAL);
  s.deleteLocal(s.DEFAULT_LOCAL);
  expect(to.name).toBe("本機工作區");
  expect(to.db).not.toBe(s.DEFAULT_LOCAL.db);
  expect(s.locals()).toEqual([to]);
  expect(s.currentWs()).toEqual(to);
  s.undeleteLocal(s.deletedLocals()[0]);
  expect(s.locals()).toEqual([s.DEFAULT_LOCAL, to]);
});

test("刪掉伺服器的工作區，先切到同一個伺服器的", () => {
  const w = (id: string, server: string) => ({ kind: "remote" as const, db: id, id, name: id, role: "owner" as const, schema: 1, server });
  const [a, b, c] = [w("a", "https://x"), w("b", "https://y"), w("c", "https://x")];
  data.set("banyan.workspaces", JSON.stringify([a, b, c]));
  expect(s.nextWs(a)).toEqual(c);
  expect(s.nextWs(b)).toEqual(a);
});

test("過了 30 天永久刪除，沒過的留著", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: 0 });
  s.deleteLocal(s.DEFAULT_LOCAL);
  vi.setSystemTime(29 * 86400_000);
  const b = s.addLocal("新的");
  s.deleteLocal(b);
  await s.purgeLocals();
  expect(dropped).toEqual([]);
  vi.setSystemTime(31 * 86400_000);
  await s.purgeLocals();
  // 圖片檔另外存在 <db>:media、本地歷史在 <db>:history、拆開的工作區在 <db>:parts，一起刪
  expect(dropped).toEqual([s.DEFAULT_LOCAL.db, `${s.DEFAULT_LOCAL.db}:media`, `${s.DEFAULT_LOCAL.db}:history`, `${s.DEFAULT_LOCAL.db}:parts`]);
  expect(s.deletedLocals().map((w) => w.db)).toEqual([b.db]);
  expect(s.locals()).toEqual([]);
});

test("歸檔本機工作區：不會自動打開它；刪除再復原仍是歸檔的；取消後恢復", () => {
  const a = s.addLocal("讀書筆記");
  expect(s.archiveLocal(s.DEFAULT_LOCAL, true).archived).toBeGreaterThan(0);
  expect(s.anyLocal()).toEqual(a);
  expect(s.otherWs(a)).toBeUndefined();
  s.deleteLocal(s.locals()[0]);
  s.undeleteLocal(s.deletedLocals()[0]);
  expect(s.locals()[0].archived).toBeGreaterThan(0);
  s.archiveLocal(s.locals()[0], false);
  expect(s.locals()).toEqual([s.DEFAULT_LOCAL, a]);

  s.archiveLocal(a, true);
  s.deleteLocal(s.locals()[1]);
  expect(s.undeleteLocal(s.deletedLocals()[0]).archived).toBeGreaterThan(0);
  expect(s.otherWs(s.DEFAULT_LOCAL)).toBeUndefined();
});
