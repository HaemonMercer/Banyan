// 資料庫和畫布之間的溝通：選取、拖曳都由畫布處理，資料庫只負責畫。
import { createContext, useContext } from "react";
import type { DropAt } from "../../store/dbActions";
import { addDays } from "../../store/database";
import type { Card, Rect } from "../../store/model";
import type { ReactNode } from "react";

export interface DbDrop extends DropAt {
  /** 藍線畫在視窗的哪裡；排序中沒有 */
  line?: Rect;
}

export interface DbHost {
  selection: ReadonlySet<string>;
  /** 正在拖的裡面的卡片 */
  dragging: ReadonlySet<string>;
  drop: DbDrop | null;
  flash: string | null;
  /** 有連線接著的物件，要回報位置 */
  ends: ReadonlySet<string>;
  /** 在裡面的卡片上按下；click 是沒有拖動就放開時要做的事（沒給就是選取） */
  innerDown(e: React.PointerEvent, dbId: string, itemId: string, click?: () => void): void;
  /** 在資料庫頁上，不是在白板上 */
  page?: boolean;
  /** 資料庫頁：名稱旁邊的灰色標籤（例如「已歸檔」） */
  tag?: string;
  /** 裡面的卡片相對於資料庫左上角的位置 */
  report(dbId: string, rects: Record<string, Rect>): void;
  select(ids: string[]): void;
  takeOut(dbId: string, ids: string[]): void;
  removeCards(ids: string[]): void;
  /** 永久刪除卡片（不只從白板移除）；只有白板上有 */
  deleteCards?(ids: string[]): void;
  removeDb(dbId: string, withCards: boolean): void;
  /** 只列這些卡片（文獻庫頁的收藏集、未分類） */
  scope?: (card: Card) => boolean;
  /** 表格第一欄叫什麼；沒有是「名稱」（文獻庫是「標題」） */
  nameLabel?: string;
  /** 名稱換成這個，不能就地改名（文獻庫頁顯示收藏集的名稱） */
  title?: string;
  /** 工具列最右邊多的按鈕（文獻庫的「新增文獻」） */
  tools?: ReactNode;
  /** 按「＋」新增一列時改做這件事 */
  addRow?(): void;
  /** 點名稱或不能改的欄：打開，不進入編輯（文獻庫的文獻面板） */
  openRow?(cardId: string): void;
  /** 右鍵選單多的項目；ids 是選到的卡片 id */
  menuRows?(cardIds: string[], done: () => void): ReactNode;
  /** 不能刪除、不能移到專案（內建的文獻庫） */
  builtin?: boolean;
}

export const DbHostCtx = createContext<DbHost | null>(null);
export const useHost = () => useContext(DbHostCtx)!;

/** 方向鍵要選到哪一張；root 是資料庫的外框，id 是現在選的 */
export function nextRow(root: HTMLElement, id: string, key: string): string | undefined {
  const idsIn = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>("[data-item]")].map((r) => r.dataset.item!);
  const lanes = [...root.querySelectorAll<HTMLElement>("[data-lane]")].map(idsIn);
  if (!lanes.length) lanes.push(idsIn(root)); // 日曆沒有分段
  const { kind } = root.dataset;
  const board = kind === "board";
  const c = lanes.findIndex((l) => l.includes(id));
  if (c < 0) return;
  const step = key === "ArrowDown" || key === "ArrowRight" ? 1 : -1;
  const vertical = key === "ArrowUp" || key === "ArrowDown";
  if (vertical || kind === "gallery" || kind === "calendar") {
    const list = board ? lanes[c] : lanes.flat();
    const tiles = vertical && kind === "gallery" ? root.querySelector(".db-tiles") : null;
    return list[list.indexOf(id) + step * (tiles ? getComputedStyle(tiles).gridTemplateColumns.split(" ").length : 1)];
  }
  if (!board) return;
  let k = c + step;
  while (lanes[k] && !lanes[k].length) k += step;
  return lanes[k]?.[Math.min(lanes[c].indexOf(id), lanes[k].length - 1)];
}

/** 放開的話會放在資料庫的哪裡。el 是資料庫的外框，skip 是正在拖的卡片 */
export function dropAt(el: HTMLElement, x: number, y: number, skip: ReadonlySet<string>): DbDrop {
  const { db, view, kind, sorted } = el.dataset as Record<string, string>;
  const out: DbDrop = { dbId: db, viewId: view };
  if (kind === "calendar") {
    // 最近的那一天（或「沒有日期」）
    const far = (r: DOMRect) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    const days = [...el.querySelectorAll<HTMLElement>("[data-day]")];
    if (days.length) out.day = days.reduce((a, b) => (far(b.getBoundingClientRect()) < far(a.getBoundingClientRect()) ? b : a)).dataset.day;
    return out;
  }
  const lanes = [...el.querySelectorAll<HTMLElement>("[data-lane]")];
  if (!lanes.length) return out;
  const board = kind === "board";
  const gap = (r: DOMRect) => (board ? Math.max(r.left - x, 0, x - r.right) : Math.max(r.top - y, 0, y - r.bottom));
  const header = !board && y < lanes[0].getBoundingClientRect().top;
  const lane = header ? lanes[lanes.length - 1] : lanes.reduce((a, b) => (gap(b.getBoundingClientRect()) < gap(a.getBoundingClientRect()) ? b : a));
  out.lane = lane.dataset.lane;
  // 時間軸的格子上：填那一天，不排順序
  const track = el.querySelector<HTMLElement>("[data-start]");
  if (track) {
    const t = track.getBoundingClientRect();
    const days = Number(track.dataset.days);
    if (x >= t.left && x < t.right) {
      const i = Math.floor(((x - t.left) / t.width) * days);
      const l = lane.getBoundingClientRect();
      out.day = addDays(track.dataset.start!, i);
      out.line = { x: t.left + ((i + 0.5) / days) * t.width - 1.5, y: l.top, w: 3, h: l.height };
      return out;
    }
  }
  if (sorted) return out;
  const rows = [...lane.querySelectorAll<HTMLElement>("[data-item]")].filter((r) => !skip.has(r.dataset.item!));
  const tiles = kind === "gallery";
  const next = header ? undefined : rows.find((r) => {
    const b = r.getBoundingClientRect();
    return tiles ? y < b.top || (y < b.bottom && x < b.left + b.width / 2) : b.top + b.height / 2 > y;
  });
  const last = rows[rows.length - 1];
  const box = (lane.querySelector("[data-list]") ?? lane).getBoundingClientRect();
  const pad = board ? 4 : 0;
  let top = box.top;
  if (next) {
    out.before = next.dataset.card;
    top = next.getBoundingClientRect().top - pad;
  } else if (last) {
    out.after = last.dataset.card;
    top = last.getBoundingClientRect().bottom + pad;
  }
  const edge = (next ?? last)?.getBoundingClientRect();
  if (tiles && edge) out.line = { x: next ? edge.left - 6 : edge.right + 3, y: edge.top, w: 3, h: edge.height };
  else out.line = { x: box.left, y: top - 1.5, w: box.width, h: 3 };
  return out;
}
