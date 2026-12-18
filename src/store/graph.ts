// 卡片庫的關係圖（spec「卡片庫：關係圖」）：卡片之間的 `@` 連結和白板連線，一次全部算出來。不另外存。
import * as Y from "yjs";
import { CARD_LINK } from "../editor/cardLink";
import type { Store } from "./doc";

/** 兩張卡片之間的關係；a、b 依 id 排序，同一對只有一筆 */
export interface GraphLink {
  a: string;
  b: string;
  /** a 的內文 `@` 了 b */
  atAB: boolean;
  /** b 的內文 `@` 了 a */
  atBA: boolean;
  /** 白板上有連線接著這兩張卡片 */
  board: boolean;
}

/** 內文裡連到的卡片 id（不重複） */
export function mentionsIn(frag: unknown, out = new Set<string>()): Set<string> {
  if (!(frag instanceof Y.XmlFragment) && !(frag instanceof Y.XmlElement)) return out;
  for (const c of frag.toArray()) {
    if (!(c instanceof Y.XmlElement)) continue;
    if (c.nodeName === CARD_LINK) {
      const id = c.getAttribute("id");
      if (id) out.add(id);
    } else mentionsIn(c, out);
  }
  return out;
}

/**
 * 只算 ids 裡的卡片之間的關係：連到自己、連到不在 ids 裡（已刪除、篩選掉）的都不算。
 * 連線的另一端不是卡片也不算。
 */
export function cardGraph(s: Store, ids: Iterable<string>): GraphLink[] {
  const keep = new Set(ids);
  const map = new Map<string, GraphLink>();
  const get = (x: string, y: string) => {
    const [a, b] = x < y ? [x, y] : [y, x];
    const key = `${a} ${b}`;
    let l = map.get(key);
    if (!l) map.set(key, (l = { a, b, atAB: false, atBA: false, board: false }));
    return l;
  };
  for (const id of keep) {
    for (const to of mentionsIn(s.cards.get(id)?.get("body"))) {
      if (to === id || !keep.has(to)) continue;
      const l = get(id, to);
      if (l.a === id) l.atAB = true;
      else l.atBA = true;
    }
  }
  const snap = s.getSnapshot();
  for (const board of Object.values(snap.boards)) {
    const items = snap.items[board.id];
    if (!items) continue;
    for (const e of Object.values(items)) {
      if (e.type !== "edge") continue;
      const x = items[e.from];
      const y = items[e.to];
      if (x?.type !== "card" || y?.type !== "card") continue;
      if (x.cardId === y.cardId || !keep.has(x.cardId) || !keep.has(y.cardId)) continue;
      get(x.cardId, y.cardId).board = true;
    }
  }
  return [...map.values()];
}
