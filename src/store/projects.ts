// 資料庫的專案（spec「資料庫的專案」）：只用來把資料庫分組，一個資料庫最多屬於一個專案。
import { itemsOf, toYMap, uid } from "./actions";
import type { Snapshot, Store } from "./doc";
import type { DatabaseItem, DbRef, Project } from "./model";

/** 專案，照順序 */
export const projectList = (snap: Snapshot): Project[] =>
  Object.values(snap.projects).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));

/** 資料庫屬於哪個專案；專案被刪掉了就當成沒有 */
export const projectOf = (snap: Snapshot, db: DatabaseItem): Project | null => (db.project && snap.projects[db.project]) || null;

export function createProject(s: Store, name = ""): string {
  const id = uid();
  const order = Math.max(0, ...projectList(s.getSnapshot()).map((p) => p.order + 1));
  s.undo.stopCapturing();
  s.transact(() => s.projects.set(id, toYMap({ name, order, archived: false, createdAt: Date.now() })));
  s.undo.stopCapturing();
  return id;
}

export function renameProject(s: Store, id: string, name: string) {
  s.transact(() => s.projects.get(id)?.set("name", name));
}

export function archiveProject(s: Store, id: string, archived: boolean) {
  s.undo.stopCapturing();
  s.transact(() => s.projects.get(id)?.set("archived", archived));
  s.undo.stopCapturing();
}

/** 刪除專案：裡面的資料庫回到「沒有專案」 */
export function deleteProject(s: Store, id: string) {
  s.undo.stopCapturing();
  s.transact(() => {
    s.boards.forEach((_, b) => itemsOf(s, b)?.forEach((m) => m.get("project") === id && m.delete("project")));
    s.projects.delete(id);
  });
  s.undo.stopCapturing();
}

/** 把專案移到 to 的位置（照目前的順序） */
export function moveProject(s: Store, id: string, to: number) {
  const list = projectList(s.getSnapshot()).filter((p) => p.id !== id);
  list.splice(Math.max(0, Math.min(to, list.length)), 0, { id } as Project);
  s.transact(() => list.forEach((p, i) => s.projects.get(p.id)?.get("order") !== i && s.projects.get(p.id)?.set("order", i)));
}

/** 把資料庫移到專案；null 是沒有專案。連結的話改來源 */
export function setDbProject(s: Store, ref: DbRef, project: string | null) {
  const m = itemsOf(s, ref.boardId)?.get(ref.dbId);
  const src = m?.get("source") as DbRef | undefined;
  const target = src ? itemsOf(s, src.boardId)?.get(src.dbId) : m;
  if (!target) return;
  s.undo.stopCapturing();
  s.transact(() => (project ? target.set("project", project) : target.delete("project")));
  s.undo.stopCapturing();
}


export interface DbGroup<T> {
  /** null 是「沒有專案」 */
  project: Project | null;
  items: T[];
}

/** 把資料庫照專案分段：專案照順序，「沒有專案」在最後（沒有就不出現）；歸檔的另外放 */
export function groupByProject<T extends { db: DatabaseItem }>(snap: Snapshot, list: T[], keepEmpty = true): { live: DbGroup<T>[]; archived: DbGroup<T>[] } {
  const by = new Map<string, T[]>();
  for (const x of list) {
    const p = projectOf(snap, x.db)?.id ?? "";
    by.set(p, [...(by.get(p) ?? []), x]);
  }
  const groups = projectList(snap).map((project) => ({ project, items: by.get(project.id) ?? [] }));
  const keep = (g: DbGroup<T>) => keepEmpty || g.items.length > 0;
  const none = by.get("") ?? [];
  return {
    live: [...groups.filter((g) => !g.project.archived && keep(g)), ...(none.length ? [{ project: null, items: none }] : [])],
    archived: groups.filter((g) => g.project.archived && keep(g)),
  };
}
