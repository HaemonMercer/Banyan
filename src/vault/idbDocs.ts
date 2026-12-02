import type { DocStore } from "../journal/useJournals";
import { idbGet, idbWrite } from "./idb";

/**
 * 網頁版的文件快取（Notion 模式）：打開過的日記、頁面、白板、Desk 檔案存在瀏覽器的 IndexedDB，
 * 不再寫到伺服器上的工作資料夾。和桌面版的資料夾一樣是 `vaultDocStore` 底下的「本機」。
 * `scope` 是伺服器＋帳號（共用空間的網址不同），不同帳號、空間的快取分開。空白＝刪掉。
 * 內容和清單在同一個交易裡寫（不會有清單裡有、內容卻沒寫進去的）；清單沒變就不重寫。
 * 寫不進去（瀏覽器的空間不夠）會 reject，`useDocs` 會留著修改、記錄錯誤。
 */
export function idbDocStore(kind: string, scope: string): DocStore {
  const prefix = `doc|${scope}|${kind}|`;
  const listKey = `docs|${scope}|${kind}`;
  let keys: Promise<Set<string>> | null = null;
  const loadKeys = () => (keys ??= idbGet<string[]>(listKey).then((k) => new Set(Array.isArray(k) ? k : [])));
  const read = async (key: string) => (await idbGet<string>(prefix + key)) ?? "";
  const write = async (key: string, content: string) => {
    const ks = await loadKeys();
    const keep = !!content.trim();
    const changed = keep !== ks.has(key);
    const next = new Set(ks);
    if (keep) next.add(key);
    else next.delete(key);
    await idbWrite([[prefix + key, keep ? content : undefined], ...(changed ? [[listKey, [...next]] as [string, unknown]] : [])]);
    // 寫成功才改記憶體裡的清單
    if (keep) ks.add(key);
    else ks.delete(key);
  };
  return {
    list: async () => [...(await loadKeys())],
    read,
    write,
    async rename(from, to) {
      const content = await read(from);
      const ks = await loadKeys();
      const next = new Set(ks);
      next.delete(from);
      if (content.trim()) next.add(to);
      // 搬到新名稱和刪掉舊的在同一個交易：不會只做一半
      await idbWrite([
        [prefix + to, content.trim() ? content : undefined],
        [prefix + from, undefined],
        [listKey, [...next]],
      ]);
      ks.delete(from);
      if (content.trim()) ks.add(to);
    },
  };
}
