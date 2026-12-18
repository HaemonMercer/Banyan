// 下載、用系統的程式打開、存成另一份之前：先照資料庫更新同步的表格（Design/office-spec.md「同步的表格」）。
// 這個分頁正在編輯的檔案交給編輯器（它會更新再存）；其他的在背景打開、更新、存成新的內容。
import { mediaHub } from "../media/hub";
import { officeKind } from "../store/media";
import type { Store } from "../store/doc";
import { boxOf, editShape, SlideFile } from "./slides/file";
import { rebuildFrame, frameGrid, syncedFrames } from "./slides/syncTable";
import { gridOf, resolveSync, sigOf } from "./syncTable";
import { savingOf } from "./use";
import { pageAt } from "./word/cols";
import { WordFile } from "./word/file";
import { nodeGrid, rebuild, syncedIn } from "./word/syncTable";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";

/** 正在編輯的檔案（媒體 id）：更新並存好 */
export const liveSync = new Map<string, () => Promise<void>>();

/** 要不要更新：資料庫的字和表格記下的不一樣；在別的軟體改過字的不動（打開編輯時才問） */
const due = (want: string, src: string, now: string) => want !== src && now === src;

/** Word：更新過的 doc；沒有要更新的是 null */
export async function refreshWord(store: Store, f: WordFile, doc: PMNode): Promise<PMNode | null> {
  const jobs: { pos: number; size: number; node: PMNode }[] = [];
  for (const s of syncedIn(store, doc)) {
    const st = resolveSync(store, s.src);
    if (st.kind !== "ok" || !due(sigOf(gridOf(st.table)), s.src.sig, sigOf(nodeGrid(s.node)))) continue;
    const node = await rebuild(f, doc, s.node, st.table, { ws: s.src.ws || store.workspace, board: s.src.board, db: s.src.db, view: s.src.view }, st.view.name, pageAt(doc, s.pos));
    jobs.push({ pos: s.pos, size: s.node.nodeSize, node });
  }
  if (!jobs.length) return null;
  let out = doc;
  for (const j of jobs.reverse()) out = out.replace(j.pos, j.pos + j.size, new Slice(Fragment.from(j.node), 0, 0));
  return out;
}

/** PowerPoint：更新過的投影片；沒有要更新的是 null */
export function refreshSlides(store: Store, f: SlideFile): SlideFile["deck"]["slides"] | null {
  let changed = false;
  const slides = f.deck.slides.map((sl) => {
    let root = sl.root;
    for (const fr of syncedFrames(store, sl.root)) {
      const st = resolveSync(store, fr.src);
      if (st.kind !== "ok" || !due(sigOf(gridOf(st.table)), fr.src.sig, sigOf(frameGrid(fr.e)))) continue;
      const box = boxOf(fr.e, f.layoutOf(sl));
      const next = rebuildFrame(fr.e, fr.id, box, st.table, { ws: fr.src.ws || store.workspace, board: fr.src.board, db: fr.src.db, view: fr.src.view, pt: fr.src.pt }, st.view.name);
      root = editShape(root, fr.id, () => next);
      changed = true;
    }
    return root === sl.root ? sl : { ...sl, root };
  });
  return changed ? slides : null;
}

/** 下載之前：更新同步的表格。只能看的人不動 */
export async function refreshSynced(store: Store, id: string): Promise<void> {
  if (store.readOnly) return;
  const live = liveSync.get(id);
  if (live) return live();
  const hub = mediaHub();
  const m = store.getSnapshot().media[id];
  const kind = m && officeKind(m);
  if (!hub || !kind) return;
  await savingOf(id);
  const blob = await hub.blobOf(id).catch(() => null);
  if (!blob) return;
  try {
    if (kind === "word") {
      const f = await WordFile.open(blob);
      try {
        const doc = await refreshWord(store, f, f.doc);
        if (doc) await hub.saveContent(id, await f.save(doc));
      } finally {
        f.close();
      }
    } else {
      const f = await SlideFile.open(blob);
      try {
        const slides = refreshSlides(store, f);
        if (slides) await hub.saveContent(id, await f.save({ ...f.deck, slides }));
      } finally {
        f.close();
      }
    }
  } catch (e) {
    // 更新不了就照原本的下載
    console.error(e);
  }
}
