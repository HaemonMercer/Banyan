// 做成簡報的第一步：白板上選的東西裡有哪些卡片、區塊（Design/office-spec.md 第 7 節「A. 把卡片做成簡報」）。
// 右鍵選單每次都會用到，所以和畫投影片的程式分開。
import { readingOrder } from "../../store/docs";
import type { BoxItem, Item, Media, Rect, SectionItem } from "../../store/model";

export type Part = { kind: "card"; cardId: string } | { kind: "section"; title: string; parts: Part[] };
export interface Picked {
  parts: Part[];
  /** 略過的物件是什麼，一個一項 */
  skipped: string[];
}
const NAMES: Partial<Record<Item["type"], string>> = { text: "文字", node: "心智圖節點", table: "表格", board: "白板", doc: "文件", database: "資料庫", edge: "連線" };

/** inside：在這個區塊裡的全部物件，包括裡面的區塊裡的 */
export function collect(items: Record<string, Item>, ids: string[], opts: { rectOf(id: string): Rect; inside(id: string): string[]; media: Record<string, Media> }): Picked {
  const skipped: string[] = [];
  const cards = new Set<string>();
  const gone = new Set<string>();
  const size = (id: string) => opts.rectOf(id).w * opts.rectOf(id).h;
  const walk = (list: string[]): Part[] => {
    const want = new Set(list.filter((id) => items[id] && !gone.has(id)));
    const boxes = [...want].filter((id) => items[id].type !== "edge");
    // 大的先：裡面的東西跟著它
    const sections = boxes.filter((id) => items[id].type === "section").sort((a, b) => size(b) - size(a));
    for (const id of sections) if (want.has(id)) for (const k of opts.inside(id)) if (k !== id) want.delete(k);
    for (const id of want) gone.add(id);
    skipped.push(...[...want].filter((id) => items[id].type === "edge").map(() => NAMES.edge!));
    return readingOrder(boxes.filter((id) => want.has(id)), opts.rectOf).flatMap((id): Part[] => {
      const it = items[id] as BoxItem;
      if (it.type === "section") return [{ kind: "section", title: (it as SectionItem).title.trim(), parts: walk(opts.inside(id)) }];
      if (it.type !== "card") {
        skipped.push(it.type === "image" ? ((opts.media[it.media]?.kind ?? "image") === "image" ? "圖片" : "檔案") : (NAMES[it.type] ?? "其他"));
        return [];
      }
      if (cards.has(it.cardId)) return [];
      cards.add(it.cardId);
      return [{ kind: "card", cardId: it.cardId }];
    });
  };
  return { parts: walk(ids), skipped };
}
export const hasCards = (parts: Part[]): boolean => parts.some((p) => p.kind === "card" || hasCards(p.parts));
