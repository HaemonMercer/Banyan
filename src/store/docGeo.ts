// 文件在白板上的位置（spec「章節和子章節摺疊」）：哪一章收起來、子章節收起來時，每一列和每一頁畫在哪裡。
// 頁的順序（第幾章第幾頁）照原本的算，收起來的部分只是不畫；這裡把它換算成畫面上的位置。
import { PAGE_GAP, pageBox, ROW_GAP, type PageSetup, type Row } from "./paper";

/** 一章的摺疊：整章、每個子章節 */
export interface Fold {
  ch: boolean;
  subs: boolean[];
}

export interface GeoRow {
  /** 這一列的上緣；收起來的章只剩名稱，高度是 0 */
  top: number;
  folded: boolean;
  /** 畫面上有幾格（一格一頁寬）；收起來的子章節佔一格 */
  slots: number;
  /** 每一頁在第幾格；收起來的子章節，裡面的頁都在同一格 */
  slotOf: number[];
  /** 收起來的子章節：第幾個、在第幾格、有幾頁 */
  folds: { sub: number; slot: number; pages: number }[];
}

export interface Geo {
  rows: GeoRow[];
  /** 整份的寬高 */
  w: number;
  h: number;
}

/** 子章節能不能收：第一頁就是子章節的（和章名同一頁）不能 */
export const foldableSub = (row: Row, sub: number) => row.subs[sub] > 0;

export function docGeo(page: PageSetup, rows: Row[], folds: Fold[]): Geo {
  const box = pageBox(page);
  let top = 0;
  const out = rows.map((row, ch): GeoRow => {
    const f = folds[ch];
    const folded = !!f?.ch && rows.length > 1;
    const slotOf: number[] = [];
    const list: GeoRow["folds"] = [];
    let slot = 0;
    for (let p = 0; p < row.pages; ) {
      const sub = row.subs.indexOf(p);
      if (sub >= 0 && foldableSub(row, sub) && f?.subs[sub]) {
        const end = row.subs.find((n) => n > p) ?? row.pages;
        for (let q = p; q < end; q++) slotOf.push(slot);
        list.push({ sub, slot, pages: end - p });
        slot++;
        p = end;
      } else {
        slotOf.push(slot++);
        p++;
      }
    }
    const r: GeoRow = { top, folded, slots: Math.max(1, slot), slotOf, folds: list };
    top += folded ? ROW_GAP : box.h + ROW_GAP;
    return r;
  });
  const last = out[out.length - 1];
  const open = out.filter((r) => !r.folded);
  const n = Math.max(1, ...open.map((r) => r.slots));
  return {
    rows: out,
    w: n * (box.w + PAGE_GAP) - PAGE_GAP,
    h: last ? last.top + (last.folded ? 0 : box.h) : box.h,
  };
}

/** 第幾格的左邊 */
export const slotX = (page: PageSetup, slot: number) => slot * (pageBox(page).w + PAGE_GAP);

/** y（從文件上緣算）在哪一列：看離哪一列的範圍最近 */
export function rowAtY(geo: Geo, page: PageSetup, y: number): number {
  const { h } = pageBox(page);
  let best = 0;
  let dist = Infinity;
  geo.rows.forEach((r, i) => {
    const bottom = r.top + (r.folded ? 0 : h);
    const d = y < r.top ? r.top - y : y > bottom ? y - bottom : 0;
    if (d < dist) {
      dist = d;
      best = i;
    }
  });
  return best;
}

/** 這一列的第幾頁在 x（從文件左緣算）；收起來的子章節回傳它的第一頁 */
export function pageAtX(row: GeoRow, page: PageSetup, x: number): number {
  const slot = Math.max(0, Math.min(row.slots - 1, Math.floor(x / (pageBox(page).w + PAGE_GAP))));
  const p = row.slotOf.indexOf(slot);
  return p < 0 ? 0 : p;
}

/** 拖一章時放開的位置：第幾章前面（等於章數就是最後） */
export function chapterSlotAtY(geo: Geo, page: PageSetup, y: number): number {
  const { h } = pageBox(page);
  const mids = geo.rows.map((r) => r.top + (r.folded ? 0 : h) / 2);
  const i = mids.findIndex((m) => y < m);
  return i < 0 ? geo.rows.length : i;
}

/** 第 i 章前面的分隔線位置（i 等於章數就是最後一章下面） */
export function chapterLineY(geo: Geo, i: number): number {
  const r = geo.rows[i];
  if (r) return r.top - ROW_GAP / 2;
  return geo.h + ROW_GAP / 2;
}
