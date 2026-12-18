// 白板上沒在編輯時：同步的表格比資料庫舊嗎（Design/office-spec.md「同步的表格」，設計圖 103c）
import type { Store } from "../store/doc";
import { syncedFrames } from "./slides/syncTable";
import type { Slide } from "./slides/file";
import type { Node as PMNode } from "@tiptap/pm/model";
import { gridOf, resolveSync, sigOf, type SyncSrc } from "./syncTable";
import { syncedIn } from "./word/syncTable";

const old = (store: Store, src: SyncSrc) => {
  const st = resolveSync(store, src);
  return st.kind === "ok" && sigOf(gridOf(st.table)) !== src.sig;
};
/** 現在的內容（Word 的 doc，或簡報的投影片） */
export function staleSync(store: Store, now: PMNode | Slide[]): boolean {
  if (!Array.isArray(now)) return syncedIn(store, now).some((s) => old(store, s.src));
  return now.some((s) => syncedFrames(store, s.root).some((f) => old(store, f.src)));
}
