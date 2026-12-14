// 文獻庫的匯出、複製、讀檔案和查書目資料（畫面共用）。
import { useContext } from "react";
import { exportAs, FORMAT_EXT, FORMAT_MIME, type Format } from "../../refs/formats";
import { toBibtex } from "../../refs/bibtex";
import { fetcherFor } from "../../refs/fetcher";
import { P } from "../../refs/ids";
import type { Fetcher } from "../../refs/lookup";
import type { Snapshot } from "../../store/doc";
import type { DatabaseItem } from "../../store/model";
import { REFS_BOARD, REFS_DB } from "../../refs/ids";
import { SyncCtx } from "../../sync/ctx";

/** 文獻庫這個資料庫（還沒建立是 null） */
export function refsDb(snap: Snapshot): DatabaseItem | null {
  const db = snap.items[REFS_BOARD]?.[REFS_DB];
  return db?.type === "database" ? db : null;
}

/** 匯出用的資料：書目資料、引用鍵、標籤的名字 */
export function entriesOf(snap: Snapshot, ids: string[]) {
  const tagNames = new Map((refsDb(snap)?.props.find((p) => p.id === P.tags)?.options ?? []).map((o) => [o.id, o.name]));
  return ids.flatMap((id) => {
    const c = snap.cards[id];
    if (!c?.ref) return [];
    const v = c.props?.[P.tags];
    const tags = (Array.isArray(v) ? v : []).flatMap((t) => tagNames.get(t) ?? []);
    return [{ csl: c.ref, key: c.ref["citation-key"] || id.slice(0, 8), tags }];
  });
}

/** 存成檔案（瀏覽器的下載；桌面版存到下載資料夾） */
export function download(text: string, name: string, mime: string) {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** 匯出這幾篇；name 是檔名（不含副檔名）。回傳篇數 */
export function exportRefs(snap: Snapshot, ids: string[], format: Format, name: string): number {
  const list = entriesOf(snap, ids);
  if (list.length) download(exportAs(format, list), `${name}.${FORMAT_EXT[format]}`, FORMAT_MIME[format]);
  return list.length;
}

export async function copyBibtex(snap: Snapshot, ids: string[]): Promise<number> {
  const list = entriesOf(snap, ids);
  await navigator.clipboard.writeText(list.map((x) => toBibtex(x.csl, x.key, x.tags)).join("\n\n"));
  return list.length;
}

/** 讀檔案的文字 */
export const readText = (f: File) => f.text();

/** 查書目資料時怎麼連到外面（依目前的工作區） */
export function useFetcher(): Fetcher {
  const ws = useContext(SyncCtx)?.ws ?? null;
  return fetcherFor(ws);
}

/** 剛新增的文獻：面板打開時游標放在標題 */
export const freshRef = { id: "" };
