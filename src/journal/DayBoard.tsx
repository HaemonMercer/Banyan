import { useCallback, useEffect } from "react";
import { Whiteboard, type DeskTarget } from "../desk/Whiteboard";
import type { CardRef } from "../desk/board";
import type { CatalogHost } from "./catalogs";
import { dayBoardContent, dayBoardName } from "./dayBoards";
import type { Docs } from "./useJournals";

/**
 * 日記的每一天有兩個分頁（頂端列的 `DaySwitch`，Alt＋D 換）：Journal（原本的日記）、Whiteboard（那天的白板，`DayBoardView`）。
 * 所有日子白板上的卡片集中在側邊欄的 Card Library（`CardLibrary.tsx`）。
 */
export { DaySwitch, nextDayTab, type DayTab } from "../shell/viewTabs";

/** 那一天的白板：就是 Desk 的白板，沒有 Dock 與 Tasks（不能 Send to Dock） */
export function DayBoardView(props: {
  date: string;
  boards: Docs;
  pages: Docs;
  journals: Docs;
  pageNames: string[];
  now: string;
  focus?: string;
  /** 選取的卡片放到 Desk 檔案的白板 */
  desk?: DeskTarget;
  /** Catalog 區段（`journal/catalogs.ts`） */
  catalogs?: CatalogHost;
  onOpen: (ref: CardRef) => void;
  onDeleteRef?: (ref: CardRef) => boolean | Promise<boolean>;
}) {
  const { date, boards } = props;
  const { update } = boards;
  const json = boards.dates === null ? undefined : boards.dates.has(date) ? boards.contents[date] : (boards.contents[date] ?? "");
  const onWrite = useCallback((j: string) => update(date, dayBoardContent(j)), [update, date]);
  // 有白板的日子要先讀進來
  const { load } = boards;
  const has = !!boards.dates?.has(date);
  useEffect(() => {
    if (has) load(date);
  }, [has, date, load]);
  if (json === undefined) return <div className="journal-loading">Loading…</div>;
  return (
    <Whiteboard
      key={date}
      name={dayBoardName(date)}
      json={json}
      onWrite={onWrite}
      pages={props.pages}
      journals={props.journals}
      pageNames={props.pageNames}
      now={props.now}
      onOpen={props.onOpen}
      onDeleteRef={props.onDeleteRef}
      dayBoards={boards}
      focus={props.focus}
      desk={props.desk}
      catalogs={props.catalogs}
    />
  );
}
