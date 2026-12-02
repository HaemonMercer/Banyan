/**
 * 進行中的大檔案傳輸（存進 media/、上傳到 Vault、從 Vault 下載）：畫面右下角的進度（`ui/Transfers.tsx`）。
 * 小檔案一下就好，不記；超過 `SHOW_FROM` 才出現。
 */

export type TransferKind = "save" | "upload" | "download";

export interface Transfer {
  id: number;
  kind: TransferKind;
  name: string;
  done: number;
  total: number;
}

/** 多大的檔案才顯示進度 */
export const SHOW_FROM = 16 * 1024 * 1024;

let list: Transfer[] = [];
const listeners = new Set<() => void>();
let seq = 0;

const emit = () => listeners.forEach((l) => l());

export const subscribeTransfers = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const transfers = () => list;

/** 開始一個傳輸；回傳更新進度與結束的函式（小檔案不記，函式什麼都不做） */
export function trackTransfer(kind: TransferKind, name: string, total: number): { progress(done: number): void; end(): void } {
  if (total < SHOW_FROM) return { progress: () => {}, end: () => {} };
  const id = ++seq;
  list = [...list, { id, kind, name, done: 0, total }];
  emit();
  let last = 0;
  return {
    progress(done) {
      // 每 1% 才通知一次，畫面不用一直重畫
      if (done - last < total / 100 && done < total) return;
      last = done;
      list = list.map((t) => (t.id === id ? { ...t, done } : t));
      emit();
    },
    end() {
      list = list.filter((t) => t.id !== id);
      emit();
    },
  };
}
