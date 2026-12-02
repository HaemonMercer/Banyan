import { describe, expect, it } from "vitest";
import { cleanupDue, cleanupText, parseCleanupPrefs } from "./cleanup";
import { purgeTrash, setFilesTrashed, type FileEntry } from "../drawer/files";
import { emptyLibrary, parseLibrary, serializeLibrary, setTrashed, type Item, type Library } from "../drawer/model";
import { staleCopies } from "../vault/lazySync";
import type { SyncState } from "../drawer/vaultSync";

const DAY = 86_400_000;
const NOW = 100 * DAY;

const item = (id: string, extra: Partial<Item> = {}) => ({ ...(parseLibrary(JSON.stringify({ items: [{ id, title: id }] })).items[0]), ...extra }) as Item;
const file = (id: string, extra: Partial<FileEntry> = {}): FileEntry => ({ id, name: `${id}.pdf`, src: `media/${id}.pdf`, folders: [], tags: [], size: 0, added: 0, modified: 0, ...extra });

describe("Drawer 垃圾桶定期清理", () => {
  it("丟進垃圾桶時記時間，拿出來就拿掉；存檔讀檔留著", () => {
    let lib: Library = { ...emptyLibrary(), items: [item("a")], files: [file("f")] };
    lib = setFilesTrashed(setTrashed(lib, ["a"], true, 5), ["f"], true, 6);
    expect(lib.items[0].trashedAt).toBe(5);
    expect(lib.files[0].trashedAt).toBe(6);
    const back = parseLibrary(serializeLibrary(lib));
    expect(back.items[0].trashedAt).toBe(5);
    expect(back.files[0].trashedAt).toBe(6);
    expect(setTrashed(lib, ["a"], false, 7).items[0].trashedAt).toBeUndefined();
  });

  it("放超過天數的永久刪除，連同連到檔案的附件；其他的留著", () => {
    const lib: Library = {
      ...emptyLibrary(),
      items: [
        item("old", { trashed: true, trashedAt: NOW - 31 * DAY }),
        item("new", { trashed: true, trashedAt: NOW - 2 * DAY }),
        item("kept", { attachments: [{ id: "x", name: "f.pdf", src: "media/f.pdf", file: "f" }] as Item["attachments"] }),
      ],
      files: [file("f", { trashed: true, trashedAt: NOW - 40 * DAY }), file("g")],
    };
    const r = purgeTrash(lib, 30, NOW);
    expect(r.items).toBe(1);
    expect(r.files).toBe(1);
    expect(r.lib.items.map((i) => i.id)).toEqual(["new", "kept"]);
    expect(r.lib.items[1].attachments).toEqual([]);
    expect(r.lib.files.map((f) => f.id)).toEqual(["g"]);
  });

  it("舊資料沒記時間：從現在開始算，不會一次清掉；沒有要改的回傳同一個", () => {
    const lib: Library = { ...emptyLibrary(), items: [item("a", { trashed: true })] };
    const r = purgeTrash(lib, 30, NOW);
    expect(r.items).toBe(0);
    expect(r.lib.items[0].trashedAt).toBe(NOW);
    expect(purgeTrash(r.lib, 30, NOW).lib).toBe(r.lib);
  });
});

describe("下載副本定期清理", () => {
  const state: SyncState = {
    since: 1,
    base: {
      "pages/Old": { rev: 1, data: { id: "Old", text: "old" } },
      "pages/Open": { rev: 1, data: { id: "Open", text: "open" } },
      "pages/Fresh": { rev: 1, data: { id: "Fresh", text: "fresh" } },
      "pages/Never": { rev: 1, data: { id: "Never", text: "never" } },
    },
  };
  const opened = { "pages/Old": NOW - 40 * DAY, "pages/Open": NOW - 40 * DAY, "pages/Fresh": NOW - DAY };

  it("很久沒打開、沒開著、Vault 上有的才清；沒記過時間的從現在算；還沒送上去的不清", () => {
    const r = staleCopies("pages", ["Old", "Open", "Fresh", "Never", "Local only"], { Open: "open" }, opened, state, NOW - 30 * DAY);
    expect(r.stale).toEqual(["Old"]);
    expect(r.unknown).toEqual(["Never"]);
  });
});

describe("清理設定", () => {
  it("預設 30 天；不合法的值用預設", () => {
    expect(parseCleanupPrefs(null)).toEqual({ trashDays: 30, copyDays: 30 });
    expect(parseCleanupPrefs('{"trashDays":0,"copyDays":-3}')).toEqual({ trashDays: 0, copyDays: 30 });
    expect(parseCleanupPrefs("not json")).toEqual({ trashDays: 30, copyDays: 30 });
  });

  it("一天最多一次", () => {
    expect(cleanupDue(null, NOW)).toBe(true);
    expect(cleanupDue({ at: NOW - DAY / 2, items: 0, files: 0, copies: 0 }, NOW)).toBe(false);
    expect(cleanupDue({ at: NOW - DAY, items: 0, files: 0, copies: 0 }, NOW)).toBe(true);
  });

  it("結果的文字", () => {
    expect(cleanupText({ at: 0, items: 0, files: 0, copies: 0 })).toBe("Nothing to clean up");
    expect(cleanupText({ at: 0, items: 2, files: 1, copies: 3 })).toBe("2 items and 1 file removed from the Drawer trash, 3 downloaded copies removed");
  });
});
