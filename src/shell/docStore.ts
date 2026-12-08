import type { DocStore } from "../journal/useJournals";
import { call, hasBackend } from "./backend";

/**
 * `useDocs` 的儲存（`DocStore`）的兩種做法，各種文件（日記、頁面、Desk 檔案、各種白板）共用：
 * Banyan 資料夾（資料指令）與 localStorage（只有前端的預覽、測試）。新的文件種類用 `docStore`，不要再各寫一份。
 */

export interface StoreOptions {
  /** 這樣的內容算空的（不留檔案）；預設是只有空白 */
  blank?: (content: string) => boolean;
  /** 可以改名（Rust 端有 `<cmd>_rename`；localStorage 是搬鍵） */
  rename?: boolean;
}

const onlySpace = (c: string) => !c.trim();

/** 存在 localStorage：鍵是 prefix＋名稱，空的就刪掉 */
export function localDocStore(storage: Storage, prefix: string, opts: StoreOptions = {}): DocStore {
  const blank = opts.blank ?? onlySpace;
  const store: DocStore = {
    async list() {
      const names: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k?.startsWith(prefix)) names.push(k.slice(prefix.length));
      }
      return names.sort();
    },
    async read(name) {
      return storage.getItem(prefix + name) ?? "";
    },
    async write(name, content) {
      if (blank(content)) storage.removeItem(prefix + name);
      else storage.setItem(prefix + name, content);
    },
  };
  if (opts.rename)
    store.rename = async (from, to) => {
      const v = storage.getItem(prefix + from);
      if (from === to) return;
      if (storage.getItem(prefix + to) !== null) throw new Error(`A file named ${to} already exists`);
      if (v !== null) storage.setItem(prefix + to, v);
      storage.removeItem(prefix + from);
    };
  return store;
}

/** 存在 Banyan 資料夾：資料指令 `<cmd>_list`／`<cmd>_read`／`<cmd>_write`，鍵的參數名稱是 `arg`（空字串＝刪掉檔案） */
export function commandDocStore(cmd: string, arg: string, opts: StoreOptions = {}): DocStore {
  const { blank } = opts;
  const store: DocStore = {
    list: () => call<string[]>(`${cmd}_list`),
    read: (key) => call<string>(`${cmd}_read`, { [arg]: key }),
    write: (key, content) => call<void>(`${cmd}_write`, { [arg]: key, content: blank?.(content) ? "" : content }),
  };
  if (opts.rename) store.rename = (from, to) => call<void>(`${cmd}_rename`, { from, to });
  return store;
}

/** 有後端用資料夾，否則 localStorage */
export const docStore = (cmd: string, arg: string, prefix: string, opts?: StoreOptions): DocStore =>
  hasBackend() ? commandDocStore(cmd, arg, opts) : localDocStore(window.localStorage, prefix, opts);
