// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useDocs, type DocStore, type Docs } from "./useJournals";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** 記憶體裡的「磁碟」，別的 App 直接改 disk */
function memStore(disk: Record<string, string>): DocStore {
  return {
    list: async () => Object.keys(disk).filter((k) => disk[k].trim()),
    read: async (k) => disk[k] ?? "",
    write: async (k, c) => {
      disk[k] = c;
    },
  };
}

let root: Root;
let docs: Docs;
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

function Host(p: { store: DocStore; merge?: (b: string, l: string, d: string) => string }) {
  docs = useDocs(p.store, undefined, p.merge ? { merge: p.merge } : undefined);
  return null;
}

beforeEach(() => {
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

describe("Docs.refresh（別的 App 改了檔案）", () => {
  it("沒改過的換成磁碟上新的；新出現的加進清單", async () => {
    const disk: Record<string, string> = { a: "one" };
    await act(async () => root.render(<Host store={memStore(disk)} />));
    await tick();
    expect(docs.contents.a).toBe("one");
    disk.a = "two";
    disk.b = "new";
    act(() => docs.refresh("a"));
    act(() => docs.refresh("b"));
    await tick();
    expect(docs.contents.a).toBe("two");
    expect(docs.contents.b).toBe("new");
    expect(docs.dates?.has("b")).toBe(true);
  });

  it("被刪掉（空白）的從清單拿掉", async () => {
    const disk: Record<string, string> = { a: "one" };
    await act(async () => root.render(<Host store={memStore(disk)} />));
    await tick();
    disk.a = "";
    act(() => docs.refresh("a"));
    await tick();
    expect(docs.dates?.has("a")).toBe(false);
  });

  it("自己剛寫的不算外部修改", async () => {
    const disk: Record<string, string> = { a: "one" };
    let reads = 0;
    const store = memStore(disk);
    const read = store.read;
    store.read = (k) => (reads++, read(k));
    await act(async () => root.render(<Host store={store} />));
    await tick();
    act(() => docs.update("a", "mine"));
    await act(() => new Promise((r) => setTimeout(r, 500)));
    expect(disk.a).toBe("mine");
    act(() => docs.refresh("a"));
    await tick();
    expect(docs.contents.a).toBe("mine");
    expect(reads).toBeGreaterThan(1);
  });

  it("這裡還沒存的修改和磁碟上的合併，合併結果之後寫回去", async () => {
    const disk: Record<string, string> = { a: "base" };
    const merge = (b: string, l: string, d: string) => `${b}|${l}|${d}`;
    await act(async () => root.render(<Host store={memStore(disk)} merge={merge} />));
    await tick();
    act(() => docs.update("a", "local"));
    disk.a = "theirs";
    act(() => docs.refresh("a"));
    await tick();
    expect(docs.contents.a).toBe("base|local|theirs");
    await act(() => new Promise((r) => setTimeout(r, 500)));
    expect(disk.a).toBe("base|local|theirs");
  });
});
