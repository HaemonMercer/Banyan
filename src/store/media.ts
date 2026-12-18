// 媒體庫的資料（spec「媒體庫（Drawer）與貼上圖片」「媒體庫：影片、嵌入影片、PDF、網頁與其他檔案」）：加入、改名、永久刪除、用在哪裡、放上白板的大小。
// 檔案本身不在這裡（media/files.ts、media/hub.ts）；這裡只動 Yjs 裡的資料，可以復原。
import * as Y from "yjs";
import { mediaIds } from "../editor/markdown";
import { UNTRACKED, type Snapshot, type Store } from "./doc";
import type { Media, MediaRev } from "./model";
import { templateMedia } from "./templates";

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

// ---------- Word、PowerPoint（Design/office-spec.md「媒體多的欄位」） ----------

/** 是 Word 還是 PowerPoint；照副檔名，所以原本就在媒體庫的附件不用改資料 */
export const officeKind = (m: Pick<Media, "kind" | "ext"> | undefined): "word" | "slides" | null => (m?.kind !== "file" ? null : m.ext === "docx" ? "word" : m.ext === "pptx" ? "slides" : null);

/** 除了原檔，保留最近幾個版本 */
const KEEP_REVS = 20;
/** 同一個人這麼久以內的修改算同一個版本 */
const SAME_REV = 10 * 60_000;

/** 目前用的內容；沒改過就是原檔 */
export const contentOf = (s: Store, id: string): string => (s.media.get(id)?.get("content") as string | undefined) ?? id;

/** 版本，新的在前；不含原檔 */
export function mediaRevs(s: Store, id: string): MediaRev[] {
  const revs = s.media.get(id)?.get("revs");
  if (!(revs instanceof Y.Map)) return [];
  return [...(revs as Y.Map<Omit<MediaRev, "id">>).entries()].map(([k, r]) => ({ ...r, id: k })).sort((a, b) => b.at - a.at);
}

/** 存檔時一起算好的：Word 檔引用了哪些文獻、各幾處 */
export const blobCites = new WeakMap<Blob, Record<string, number>>();
const sameCites = (a: Record<string, number> = {}, b: Record<string, number> = {}) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, n]) => b[k] === n);
/** 打開檔案後補上（還原、從別處加進來的檔案沒有記）。不進復原紀錄 */
export function setCites(s: Store, id: string, cites: Record<string, number>) {
  const m = s.media.get(id);
  if (!m || s.readOnly || sameCites(m.get("cites") as Record<string, number> | undefined, cites)) return;
  s.run(() => writeCites(m, cites), UNTRACKED);
}
const writeCites = (m: Y.Map<unknown>, cites: Record<string, number>) => (Object.keys(cites).length ? m.set("cites", cites) : m.delete("cites"));

export interface CitedIn {
  media: Media;
  /** 幾處 */
  n: number;
}
/** 引用這幾篇文獻的 Word 檔；合併過的文獻連原本那幾篇一起算 */
export function citedIn(snap: Snapshot, cardIds: string[]): CitedIn[] {
  const ids = new Set(cardIds.flatMap((id) => [id, ...(snap.cards[id]?.merged ?? [])]));
  return Object.values(snap.media)
    .map((media) => ({ media, n: officeKind(media) === "word" ? Object.entries(media.cites ?? {}).reduce((a, [id, n]) => a + (ids.has(id) ? n : 0), 0) : 0 }))
    .filter((x) => x.n)
    .sort((a, b) => b.n - a.n || a.media.name.localeCompare(b.media.name, "zh-Hant"));
}

/** 換成新的內容（編輯完存檔、還原），記一個版本 */
export function setContent(s: Store, id: string, content: string, size: number, by: string, now = Date.now(), cites?: Record<string, number>) {
  const m = s.media.get(id);
  const base = contentOf(s, id);
  if (!m || base === content) return;
  s.transact(() => {
    let revs = m.get("revs") as Y.Map<Omit<MediaRev, "id">> | undefined;
    if (!(revs instanceof Y.Map)) m.set("revs", (revs = new Y.Map()));
    const list = mediaRevs(s, id);
    const last = list[0];
    // 接著上一個版本改、隔沒多久：取代它，清單才不會一長串
    const merge = last && last.by === by && last.content === base && now - last.at < SAME_REV;
    if (merge) revs.delete(last.id);
    revs.set(crypto.randomUUID(), { content, base: merge ? last.base : base, size, at: now, by });
    for (const old of list.slice(merge ? KEEP_REVS : KEEP_REVS - 1)) revs.delete(old.id);
    m.set("content", content);
    m.set("size", size);
    if (cites && !sameCites(m.get("cites") as Record<string, number> | undefined, cites)) writeCites(m, cites);
  });
}

/** 用到的所有檔案：媒體庫每份的原檔、Office 檔目前的內容與版本、「我的主題」的版面 */
export function contentIds(s: Store): Set<string> {
  const out = new Set<string>();
  s.media.forEach((m, id) => {
    out.add(id);
    const c = m.get("content");
    if (typeof c === "string") out.add(c);
    const revs = m.get("revs");
    if (revs instanceof Y.Map) revs.forEach((r) => out.add((r as MediaRev).content));
  });
  s.slideThemes.forEach((t) => {
    const c = t.get("sheet");
    if (typeof c === "string") out.add(c);
  });
  return out;
}

/** 永久刪除：用到的地方顯示「圖片已刪除」。可以復原（檔案留著，伺服器 31 天後才清） */
export function deleteMedia(s: Store, ids: string[]) {
  const gone = new Set(ids);
  // 標註就是卡片：這些媒體的標註卡片一起刪（進垃圾桶，spec「標註就是卡片」）
  const annos = Object.values(s.getSnapshot().cards)
    .filter((c) => c.anno && gone.has(c.anno.media))
    .map((c) => c.id);
  s.transact(() => {
    ids.forEach((id) => s.media.delete(id));
    annos.forEach((id) => {
      s.history?.noteDelete("card", id);
      s.cards.delete(id);
    });
  });
}

/** 用到媒體的地方 */
export type MediaUse =
  | { kind: "board"; boardId: string; itemId: string }
  | { kind: "card"; cardId: string }
  | { kind: "doc"; docId: string }
  /** 白板上的文字物件 */
  | { kind: "text"; boardId: string; itemId: string }
  /** 文獻的附件 */
  | { kind: "ref"; cardId: string }
  /** 自己的模板 */
  | { kind: "template"; templateId: string };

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
  s.templates.forEach((t, templateId) => templateMedia(t).forEach((id) => add(id, { kind: "template", templateId }, `t:${templateId}`)));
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
export function boardSize(m: Pick<Media, "kind" | "w" | "h" | "ext">): { w: number; h: number | null } {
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
      // Word 的寬度由紙張決定；PowerPoint 預設一列兩張
      if (officeKind(m)) return { w: officeKind(m) === "word" ? 794 : 2 * 360 + 24 + 2 * 20, h: null };
      return { w: 280, h: null };
    default:
      return imageSize(m);
  }
}

/** 白板上固定比例調整大小的（按住 ⇧ 才可以變形）；網頁書籤、音訊、附件只能調寬度 */
export const keepsRatio = (kind: Media["kind"] | undefined) => !kind || kind === "image" || kind === "video" || kind === "embed" || kind === "pdf";
export const widthOnly = (kind: Media["kind"] | undefined) => kind === "web" || kind === "audio" || kind === "file";
