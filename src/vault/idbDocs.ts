import type { DocStore } from "../journal/useJournals";
import { idbDelete, idbGet, idbSet } from "./idb";

/**
 * 網頁版的文件快取（Notion 模式）：打開過的日記、頁面、白板、Desk 檔案存在瀏覽器的 IndexedDB，
 * 不再寫到伺服器上的工作資料夾。和桌面版的資料夾一樣是 `vaultDocStore` 底下的「本機」。
 * `scope` 是伺服器＋帳號（共用空間的網址不同），不同帳號、空間的快取分開。空白＝刪掉。
 */
export function idbDocStore(kind: string, scope: string): DocStore {
  const prefix = `doc|${scope}|${kind}|`;
  const listKey = `docs|${scope}|${kind}`;
  let keys: Promise<Set<string>> | null = null;
  const loadKeys = () => (keys ??= idbGet<string[]>(listKey).then((k) => new Set(Array.isArray(k) ? k : [])));
  const read = async (key: string) => (await idbGet<string>(prefix + key)) ?? "";
  const write = async (key: string, content: string) => {
    const ks = await loadKeys();
    if (!content.trim()) {
      ks.delete(key);
      await idbDelete(prefix + key);
    } else {
      ks.add(key);
      await idbSet(prefix + key, content);
    }
    await idbSet(listKey, [...ks]);
  };
  return {
    list: async () => [...(await loadKeys())],
    read,
    write,
    async rename(from, to) {
      await write(to, await read(from));
      await write(from, "");
    },
  };
}
