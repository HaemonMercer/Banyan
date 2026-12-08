import { useCallback, useMemo } from "react";
import type { Board } from "../desk/board";
import { FiledBoardView, type FiledBoardProps } from "../drawer/ItemBoard";
import { catalogBoardName, catalogContent, catalogSections, parseCatalog } from "./catalogs";

/**
 * Catalog 的白板（Card Library 的 Catalogs 頁點了 Catalog，App 的畫面 `{ kind: "cards", catalog }`）：和 Drawer 條目的白板一樣
 * （`FiledBoardView`）——每天白板上歸到這個 Catalog 的區段，裡面的卡片打開時一張一張自動放上來（參照、不複製），
 * 在這裡明確刪掉的卡片，那天白板上原本那張一起刪（給 Undo）。
 */
export function CatalogBoardView(props: FiledBoardProps & { id: string }) {
  const { id, boards, dayBoards } = props;
  // 清單讀好了、這個 Catalog 不在（刪掉了）
  const missing = boards.dates !== null && !boards.dates.has(id) && !boards.contents[id];
  const view = dayBoards.view;
  const sections = useMemo(() => (!missing && dayBoards.ready ? catalogSections(view, id) : null), [missing, dayBoards.ready, view, id]);
  const content = useCallback(
    (b: string | Board, filed: string[], prev: string, links?: Record<string, string>) => catalogContent(b, filed, parseCatalog(prev).name, links),
    [],
  );
  if (missing) return <div className="journal-loading">This catalog was deleted.</div>;
  return <FiledBoardView {...props} name={catalogBoardName(id)} sections={sections} content={content} />;
}
