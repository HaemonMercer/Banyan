// 搜尋是靠文獻的其他名字對上時，名字下面的灰字「又名 …」（spec「文獻的多個名字」，設計圖 76o）。
import { akaHit } from "../refs/csl";
import type { Card } from "../store/model";

export function Aka({ card, query }: { card: Card; query: string }) {
  const hit = query ? akaHit(card.ref, query) : undefined;
  return hit ? <small className="aka">又名 {hit}</small> : null;
}
