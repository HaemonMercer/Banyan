// 「不給 AI 讀」（spec「AI 管理資料（MCP）」）：白板設了之後，上面的東西 AI 一律看不到，
// 就算卡片、媒體也在別的白板上；底下的子白板也一樣。
import type { Snapshot } from "../store/doc";
import type { Board } from "../store/model";

/** 白板本身或上層哪一個不給 AI 讀；都沒有是 null */
export function aiHiddenBy(boards: Record<string, Board>, id: string): string | null {
  const seen = new Set<string>();
  for (let b: Board | undefined = boards[id]; b && !seen.has(b.id); b = b.parentId ? boards[b.parentId] : undefined) {
    if (b.aiHidden) return b.id;
    seen.add(b.id);
  }
  return null;
}

export interface Hidden {
  boards: Set<string>;
  cards: Set<string>;
  docs: Set<string>;
  /** 資料庫物件的 id（連結到不給讀的資料庫也算） */
  dbs: Set<string>;
  media: Set<string>;
  /** 有沒有任何東西不給讀 */
  any: boolean;
}

export function hiddenOf(snap: Snapshot): Hidden {
  const h: Hidden = { boards: new Set(), cards: new Set(), docs: new Set(), dbs: new Set(), media: new Set(), any: false };
  for (const id of Object.keys(snap.boards)) if (aiHiddenBy(snap.boards, id)) h.boards.add(id);
  for (const b of h.boards)
    for (const it of Object.values(snap.items[b] ?? {})) {
      if (it.type === "card") h.cards.add(it.cardId);
      else if (it.type === "doc") h.docs.add(it.docId);
      else if (it.type === "database") h.dbs.add(it.id);
      else if (it.type === "image") h.media.add(it.media);
    }
  // 連結到不給讀的資料庫，也不給讀
  for (const items of Object.values(snap.items))
    for (const it of Object.values(items)) if (it.type === "database" && it.source && h.dbs.has(it.source.dbId)) h.dbs.add(it.id);
  // 不給讀的文獻，附件也不給
  for (const id of h.cards) for (const m of snap.cards[id]?.attach ?? []) h.media.add(m);
  h.any = h.boards.size > 0;
  return h;
}

/** 數一數有幾個；給 AI 看的說明 */
export const hiddenNote = (n: number) => (n ? `（另有 ${n} 個不給 AI 讀的項目，沒有列出）` : "");
