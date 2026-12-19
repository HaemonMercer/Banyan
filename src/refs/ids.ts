// 內建的文獻庫用固定的 id（spec「文獻庫與想法」的「資料」）：兩台裝置同時建立時合併成同一份，不會變成兩份。

/** 文獻庫放在這個藏起來的白板裡（和不屬於白板的資料庫一樣） */
export const REFS_BOARD = "loose:refs";
/** 文獻庫這個資料庫物件 */
export const REFS_DB = "refs";

/** 內建屬性 */
export const P = {
  type: "ref-type",
  author: "ref-author",
  year: "ref-year",
  source: "ref-source",
  ident: "ref-ident",
  tags: "ref-tags",
  coll: "ref-coll",
  added: "ref-added",
  attach: "ref-attach",
  names: "ref-names",
} as const;

export const isRefsDb = (boardId: string, dbId: string) => boardId === REFS_BOARD && dbId === REFS_DB;
