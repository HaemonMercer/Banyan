// browse、delete，和「AI 看得到自己改過什麼」（spec「伺服器的 MCP 第三批」）。
import { boardsWithCard, childrenOf, deleteBoard, deleteCards, descendantsOf, removeItems } from "../store/actions";
import { allDatabases, deleteDatabase } from "../store/dbActions";
import { isLoose, type Store } from "../store/doc";
import { findDoc } from "../store/docs";
import { deleteMedia, mediaUses } from "../store/media";
import { childFolders, deleteFolder, folderPath } from "../store/mediaFolders";
import { deleteProject, projectList, projectOf } from "../store/projects";
import { deleteCollection } from "../store/refs";
import { rowsOf } from "../store/database";
import { deleteTemplate } from "../store/templates";
import { isRefsDb } from "../refs/ids";
import { actUndone, describe, type Batch } from "./batches";
import { dupList, templateList } from "./library";
import { Ctx, list, type Args } from "./ops";
import { hiddenNote } from "./scope";
import { boardName, cardName, dbName, docName, findDb, iso, ToolError, viewOf } from "./tools";

export const MAX_DELETE = 20;

/** 東西放在哪裡的總覽 */
export function browse(s: Store, what: string, parent?: string) {
  const v = viewOf(s);
  let hidden = 0;
  switch (what) {
    case "boards": {
      const tree = (p: string | null): object[] =>
        childrenOf(s, p).flatMap((id) => {
          if (isLoose(id)) return [];
          if (v.h.boards.has(id)) return (hidden++, []);
          const items = Object.values(v.snap.items[id] ?? {});
          const kids = tree(id);
          return [{ id, name: boardName(v, id), cards: new Set(items.flatMap((i) => (i.type === "card" ? [i.cardId] : []))).size, updatedAt: iso(v.snap.boards[id].updatedAt), ...(s.isSharedBoard(id) && { shared: true }), ...(!s.canEditBoard(id) && { viewOnly: true }), ...(kids.length && { children: kids }) }];
        });
      if (parent && (!v.snap.boards[parent] || v.h.boards.has(parent))) throw new ToolError(`找不到白板（id: ${parent}）。`);
      return { boards: tree(parent ?? null), ...(hidden && { note: hiddenNote(hidden) }) };
    }
    case "recent": {
      const out = [
        ...Object.values(v.snap.cards).filter((c) => !v.h.cards.has(c.id)).map((c) => ({ kind: c.ref ? "reference" : c.idea ? "idea" : "card", id: c.id, name: c.name || "未命名卡片", t: c.updatedAt })),
        ...Object.values(v.snap.boards).filter((b) => !v.h.boards.has(b.id)).map((b) => ({ kind: "board", id: b.id, name: boardName(v, b.id), t: b.updatedAt })),
        ...Object.values(v.snap.docs).filter((d) => !v.h.docs.has(d.id)).map((d) => ({ kind: "doc", id: d.id, name: docName(v, d.id), t: d.updatedAt })),
      ].sort((a, b) => b.t - a.t);
      return { recent: out.slice(0, 50).map(({ t, ...x }) => ({ ...x, updatedAt: iso(t) })) };
    }
    case "databases": {
      const dbs = allDatabases(s).filter(({ db }) => !v.h.dbs.has(db.id));
      return {
        projects: projectList(v.snap).map((p) => ({ id: p.id, name: p.name, ...(p.archived && { archived: true }) })),
        databases: dbs.map(({ boardId, db }) => ({
          id: db.id,
          name: dbName(db),
          rows: rowsOf(v.snap.items[boardId] ?? {}, db.id).length,
          ...(!isLoose(boardId) && v.snap.boards[boardId] && { board: { id: boardId, name: boardName(v, boardId) } }),
          ...(projectOf(v.snap, db) && { project: projectOf(v.snap, db)!.id }),
          ...(isRefsDb(boardId, db.id) && { note: "文獻庫" }),
        })),
      };
    }
    case "collections": {
      const all = v.snap.collections;
      const tree = (p: string | null): object[] =>
        Object.values(all)
          .filter((c) => (c.parentId && all[c.parentId] ? c.parentId : null) === p)
          .sort((a, b) => a.order - b.order)
          .map((c) => {
            const kids = tree(c.id);
            const n = Object.values(v.snap.cards).filter((x) => x.ref && !v.h.cards.has(x.id) && ((x.props?.["ref-coll"] as string[] | undefined) ?? []).includes(c.id)).length;
            return { id: c.id, name: c.name || "未命名收藏集", references: n, ...(kids.length && { children: kids }) };
          });
      return { collections: tree(null) };
    }
    case "media": {
      const folders = v.snap.mediaFolders;
      if (parent && !folders[parent]) throw new ToolError(`找不到資料夾（id: ${parent}）。`);
      const tree = (p: string | null): object[] =>
        childFolders(folders, p).map((f) => {
          const kids = tree(f.id);
          return { id: f.id, name: f.name, ...(kids.length && { children: kids }) };
        });
      const uses = mediaUses(s);
      const files = Object.values(v.snap.media)
        .filter((m) => (v.h.media.has(m.id) ? (hidden++, false) : parent ? m.folder === parent : true))
        .sort((a, b) => b.createdAt - a.createdAt);
      return {
        folders: tree(parent ?? null),
        files: files.slice(0, 200).map((m) => ({ id: m.id, kind: m.kind, name: m.name || "未命名", ...(m.ext && { ext: m.ext }), ...(m.url && { url: m.url }), ...(m.folder && folders[m.folder] && { folder: folderPath(folders, m.folder).map((f) => f.name).join(" › ") }), used: uses.get(m.id)?.length ?? 0 })),
        ...(files.length > 200 && { more: files.length - 200 }),
        ...(hidden && { note: hiddenNote(hidden) }),
      };
    }
    case "duplicates":
      return dupList(s);
    case "templates":
      return templateList(s);
    default:
      throw new ToolError("what 要是 boards、recent、databases、collections、duplicates、media 或 templates。");
  }
}

/** 刪除：都可以還原。先全部檢查，有一項不行就整個不做 */
export function remove(c: Ctx, a: Args) {
  const { s } = c;
  c.needDelete("刪除");
  const ids = [...new Set(list(a.ids))];
  if (!ids.length) throw new ToolError("ids 是空的：至少要一項。");
  if (ids.length > MAX_DELETE) throw new ToolError(`一次最多刪除 ${MAX_DELETE} 項，這次有 ${ids.length} 項。請先和使用者確認，再分成幾次。`);
  const v = c.v;
  const errors: string[] = [];
  const own = (id: string, name: string) => {
    const o = s.ownerName(id);
    if (o) errors.push(`「${name}」是${o}的，AI 不能刪除。`);
  };
  type Job = { id: string; kind: string; name: string; note?: string; run(): void };
  const cards: string[] = [];
  const jobs = ids.flatMap((id): Job[] => {
    const snap = v.snap;
    if (snap.cards[id] && !v.h.cards.has(id)) {
      own(id, cardName(v, id));
      cards.push(id);
      const on = boardsWithCard(s, id);
      for (const b of on) if (!s.canEditBoard(b)) errors.push(`「${cardName(v, id)}」也在只能檢視的白板「${boardName(v, b)}」上，AI 不能刪除。`);
      const seen = on.filter((b) => !v.h.boards.has(b));
      return [{ id, kind: snap.cards[id].ref ? "reference" : "card", name: cardName(v, id), ...(seen.length && { note: `原本在白板：${seen.map((b) => boardName(v, b)).join("、")}` }), run: () => {} }];
    }
    if (snap.boards[id] && !isLoose(id) && !v.h.boards.has(id)) {
      const all = [id, ...descendantsOf(s, id)];
      if (all.some((b) => v.h.boards.has(b))) errors.push(`白板「${boardName(v, id)}」裡有不給 AI 讀的子白板，AI 不能刪除。`);
      for (const b of all) own(b, boardName(v, b));
      for (const b of all) if (!s.canEditBoard(b)) errors.push(`白板「${boardName(v, b)}」只能檢視，AI 不能刪除。`);
      return [{ id, kind: "board", name: boardName(v, id), note: `卡片還在卡片庫${all.length > 1 ? `；連同 ${all.length - 1} 個子白板` : ""}`, run: () => s.boards.has(id) && deleteBoard(s, id) }];
    }
    const db = findDb(v, id);
    if (db && !v.h.dbs.has(id)) {
      if (isRefsDb(db.boardId, id)) return (errors.push("文獻庫不能刪除。"), []);
      if (!isLoose(db.boardId)) c.editable(db.boardId);
      return [{ id, kind: "database", name: dbName(db.db), note: db.db.source ? "只拿掉這個連結，來源還在" : "裡面的卡片還在卡片庫", run: () => deleteDatabase(s, { boardId: db.boardId, dbId: id }) }];
    }
    if (snap.docs[id] && !v.h.docs.has(id)) {
      own(id, docName(v, id));
      const at = findDoc(s, id);
      if (at) c.editable(at.boardId);
      return [{ id, kind: "doc", name: docName(v, id), run: () => (at ? removeItems(s, at.boardId, [at.itemId]) : s.transact(() => s.docs.delete(id))) }];
    }
    if (snap.media[id] && !v.h.media.has(id)) {
      own(id, snap.media[id].name);
      const n = mediaUses(s).get(id)?.length ?? 0;
      return [{ id, kind: "media", name: snap.media[id].name || "未命名", ...(n && { note: `有 ${n} 個地方用到，那裡會顯示已刪除` }), run: () => deleteMedia(s, [id]) }];
    }
    if (snap.collections[id]) return [{ id, kind: "collection", name: snap.collections[id].name, note: "文獻還在文獻庫", run: () => deleteCollection(s, id) }];
    if (snap.mediaFolders[id]) return [{ id, kind: "folder", name: snap.mediaFolders[id].name, note: "裡面的媒體移到上一層", run: () => deleteFolder(s, id) }];
    if (snap.projects[id]) return [{ id, kind: "project", name: snap.projects[id].name, note: "資料庫還在", run: () => deleteProject(s, id) }];
    if (snap.templates[id]) return [{ id, kind: "template", name: snap.templates[id].name, run: () => deleteTemplate(s, id) }];
    errors.push(`找不到這個項目（id: ${id}），可能已經刪除，或不給 AI 讀。`);
    return [];
  });
  if (errors.length) throw new ToolError(`這次什麼都沒有刪，因為：\n${[...new Set(errors)].map((e) => `- ${e}`).join("\n")}`);
  for (const id of cards) c.rec.touch(id);
  if (cards.length) deleteCards(s, cards);
  for (const j of jobs) j.run();
  return { deleted: jobs.map(({ run: _, ...j }) => j), note: "30 天內可以還原：用 undo，或請使用者到 Banyan 的「AI 的修改」。" };
}

/** 這個連線做過的批次（給 my_changes） */
export const batchInfo = (b: Batch) => ({
  id: b.id,
  at: iso(b.at),
  summary: describe(b),
  ...(b.undone && { undone: true }),
  items: [
    ...b.cards.slice(0, 50).map((c) => ({ key: c.id, text: `${!c.before ? "新增" : "改了"}卡片「${c.name || "未命名卡片"}」`, ...(c.undone && { undone: true }) })),
    ...(b.acts ?? []).slice(0, 100).map((a) => ({ key: a.key, text: a.gone ? `刪除${a.text}` : a.text, ...(a.note && { note: a.note }), ...(a.group.name && { where: a.group.name }), ...(actUndone(b, a) && { undone: true }) })),
  ],
});
