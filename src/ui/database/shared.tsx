// 資料庫各種檢視共用的東西。
import type { ReactNode } from "react";
import type { Lane } from "../../store/database";
import type { Card, CardItem, DatabaseItem, DbView, PropDef, ViewKind } from "../../store/model";
import { Icon } from "../Icon";
import type { useHost } from "./host";

export const PAGE: Record<ViewKind, number> = { board: 50, table: 100, list: 100, gallery: 48, calendar: 30, timeline: 100, chart: 0 };

/** 正在編輯的格子：哪張卡片的哪一欄（name 或屬性 id） */
export interface Edit {
  item: string;
  col: string;
}

/** 這裡面按下的東西自己處理，不要讓畫布開始拖整個資料庫 */
export const own = {
  onPointerDown: (e: React.PointerEvent) => e.button === 0 && e.stopPropagation(),
  onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
};

export interface BodyProps {
  db: DatabaseItem;
  view: DbView;
  boardId: string;
  group: PropDef | undefined;
  lanes: Lane[];
  all: Lane[];
  cards: Record<string, Card>;
  edit: Edit | null;
  setEdit(e: Edit | null): void;
  freeze(): void;
  open(kind: string, at: Element | { x: number; y: number }, body: (done: () => void) => ReactNode, right?: boolean): void;
  /** 在這一段（日曆是這一天）新增一張 */
  add(lane: Lane, day?: string): void;
  cardMenu(e: React.MouseEvent, row: CardItem): void;
  commitName(row: CardItem, text: string | null): void;
  more: Record<string, number>;
  setMore(f: (m: Record<string, number>) => Record<string, number>): void;
  update(patch: Partial<Omit<DbView, "id" | "order">>): void;
  /** 選了 2 張以上：選取的卡片項目 id；計算只算這些 */
  picked: ReadonlySet<string> | null;
  /** 正在搜尋的字：靠文獻的其他名字對上時寫「又名 …」 */
  query: string;
}

export function MoreRows({ p, lane }: { p: BodyProps; lane: Lane }) {
  const page = PAGE[p.view.kind];
  const left = lane.rows.length - (p.more[lane.key] ?? page);
  if (left <= 0) return null;
  return (
    <button className="db-show-more" {...own} onClick={() => p.setMore((m) => ({ ...m, [lane.key]: (m[lane.key] ?? page) + page }))}>
      再顯示 {Math.min(left, page)} 張
    </button>
  );
}

export const AddButton = ({ onClick }: { onClick(): void }) => (
  <button className="icon-btn db-add" aria-label="新增卡片" {...own} onClick={onClick}>
    <Icon name="plus" size={16} />
  </button>
);

export const rowClass = (base: string, host: ReturnType<typeof useHost>, id: string) =>
  [base, host.selection.has(id) && "selected", host.dragging.has(id) && "ghost", host.flash === id && "flash"].filter(Boolean).join(" ");

