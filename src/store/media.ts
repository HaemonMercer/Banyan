// 媒體庫的資料（spec「媒體庫（Drawer）與貼上圖片」「媒體庫：影片、嵌入影片、PDF、網頁與其他檔案」）：加入、改名、永久刪除、用在哪裡、放上白板的大小。
// 檔案本身不在這裡（media/files.ts、media/hub.ts）；這裡只動 Yjs 裡的資料，可以復原。
import * as Y from "yjs";
import { mediaIds } from "../editor/markdown";
import type { Store } from "./doc";
import type { Media } from "./model";

/** 加進媒體庫；已經有同一份（內容相同）就不動。回傳原本就有 */
export function addMedia(s: Store, m: Media): boolean {
  if (s.media.has(m.id)) return true;
  s.transact(() => {
    const y = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(m)) if (k !== "id") y.set(k, v);
    s.media.set(m.id, y);
  });
  return false;
}

export function renameMedia(s: Store, id: string, name: string) {
  const m = s.media.get(id);
  const n = name.trim();
  if (!m || !n || m.get("name") === n) return;
  s.transact(() => m.set("name", n));
}

/** 永久刪除：用到的地方顯示「圖片已刪除」。可以復原（檔案留著，伺服器 31 天後才清） */
export function deleteMedia(s: Store, ids: string[]) {
  s.transact(() => ids.forEach((id) => s.media.delete(id)));
}

/** 用到媒體的地方 */
export type MediaUse =
  | { kind: "board"; boardId: string; itemId: string }
  | { kind: "card"; cardId: string }
  | { kind: "doc"; docId: string }
  /** 白板上的文字物件 */
  | { kind: "text"; boardId: string; itemId: string }
  /** 文獻的附件 */
  | { kind: "ref"; cardId: string };

/** 每份媒體用在哪裡；同一個地方用兩次只算一次 */
export function mediaUses(s: Store): Map<string, MediaUse[]> {
  const out = new Map<string, MediaUse[]>();
  const seen = new Set<string>();
  const add = (id: string, use: MediaUse, key: string) => {
    if (!id || seen.has(`${id}|${key}`)) return;
    seen.add(`${id}|${key}`);
    const list = out.get(id);
    if (list) list.push(use);
    else out.set(id, [use]);
  };
  s.boards.forEach((b, boardId) => {
    (b.get("items") as Y.Map<Y.Map<unknown>> | undefined)?.forEach((m, itemId) => {
      const type = m.get("type");
      if (type === "image") add(m.get("media") as string, { kind: "board", boardId, itemId }, `b:${boardId}`);
      else if (type === "text") {
        const doc = m.get("doc");
        if (doc instanceof Y.XmlFragment) mediaIds(doc).forEach((id) => add(id, { kind: "text", boardId, itemId }, `b:${boardId}`));
      }
    });
  });
  s.cards.forEach((c, cardId) => {
    const body = c.get("body");
    if (body instanceof Y.XmlFragment) mediaIds(body).forEach((id) => add(id, { kind: "card", cardId }, `c:${cardId}`));
    const at = c.get("attach");
    if (at instanceof Y.Array && c.get("ref") instanceof Y.Map) (at.toArray() as string[]).forEach((id) => add(id, { kind: "ref", cardId }, `r:${cardId}`));
  });
  s.docs.forEach((d, docId) => {
    const body = d.get("body");
    if (body instanceof Y.XmlFragment) mediaIds(body).forEach((id) => add(id, { kind: "doc", docId }, `d:${docId}`));
  });
  return out;
}

/** 圖片放上白板時的大小：原本的像素大小，但最長邊最多 480 */
export function imageSize(m: { w: number; h: number }, max = 480): { w: number; h: number } {
  const s = Math.min(1, max / Math.max(m.w, m.h, 1));
  return { w: Math.max(24, Math.round(m.w * s)), h: Math.max(24, Math.round(m.h * s)) };
}

/** 嵌入影片的標題列、PDF 的名字列高度 */
export const EMBED_FOOT = 48;
export const PDF_FOOT = 52;

/**
 * 放上白板時的大小（設計圖 81）。h 是 null 的高度跟著內容（網頁書籤、音訊、附件，只能調寬度）。
 * 影片 400 寬照比例；嵌入影片 360 寬 16:9 加標題列；PDF 200 寬照第一頁比例加名字列；網頁書籤 320；音訊、附件 280。
 */
export function boardSize(m: Pick<Media, "kind" | "w" | "h">): { w: number; h: number | null } {
  switch (m.kind ?? "image") {
    case "video": {
      const r = m.w && m.h ? m.h / m.w : 9 / 16;
      return r > 1 ? { w: Math.round(320 / r), h: 320 } : { w: 400, h: Math.round(400 * r) };
    }
    case "embed":
      return { w: 360, h: Math.round((360 * 9) / 16) + EMBED_FOOT };
    case "pdf":
      return { w: 200, h: Math.round(200 * (m.w && m.h ? m.h / m.w : 1.414)) + PDF_FOOT };
    case "web":
      return { w: 320, h: null };
    case "audio":
    case "file":
      return { w: 280, h: null };
    default:
      return imageSize(m);
  }
}

/** 白板上固定比例調整大小的（按住 ⇧ 才可以變形）；網頁書籤、音訊、附件只能調寬度 */
export const keepsRatio = (kind: Media["kind"] | undefined) => !kind || kind === "image" || kind === "video" || kind === "embed" || kind === "pdf";
export const widthOnly = (kind: Media["kind"] | undefined) => kind === "web" || kind === "audio" || kind === "file";
