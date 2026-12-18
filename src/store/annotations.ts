// 標註（spec「標註（Annotation）」）：在 PDF（之後還有影片、電子書、Word、PowerPoint）上畫重點、寫附註、框一塊區域。
// 不改檔案，標註另外存：
//   公開的：媒體的 annos（Y.Map<標註 id, Y.Map>），跟著媒體在哪一份文件；媒體放上分享的白板、搬去 s/<id> 時一起搬。
//   只有我：個人空間的 annotations（Y.Map<標註 id, Y.Map{ media, … }>），只有本人連得到。
// 一則標註的欄位：kind、color、anchor（純 JSON，依檔案種類不同）、quote、note、shot?、idea?、author、created、updated。
import * as Y from "yjs";
import type { JSONContent } from "@tiptap/core";
import { CARD_LINK } from "../editor/cardLink";
import { IMAGE } from "../editor/image";
import { fragmentFromJSON } from "../editor/markdown";
import { LOCAL, type Store } from "./doc";
import { uid } from "./actions";

export type AnnoKind = "highlight" | "underline" | "note" | "area";
export const ANNO_COLORS = ["yellow", "green", "blue", "pink", "purple"] as const;
export type AnnoColor = (typeof ANNO_COLORS)[number];
export const COLOR_NAME: Record<AnnoColor, string> = { yellow: "黃", green: "綠", blue: "藍", pink: "粉", purple: "紫" };

/** PDF 頁面上的一塊（頁面座標，縮放 1 倍時的大小）；p 是第幾頁 */
export interface PdfRect {
  p: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 原文加上前後文，換了渲染方式也找得回來（W3C Web Annotation 的 TextQuoteSelector） */
export interface TextQuote {
  exact: string;
  prefix: string;
  suffix: string;
}

/** PDF：第幾頁開始、框到的幾塊；單獨的附註只有一個點（w、h 是 0） */
export interface PdfAnchor {
  page: number;
  rects: PdfRect[];
  text?: TextQuote;
}

export interface Annotation {
  id: string;
  media: string;
  kind: AnnoKind;
  color: AnnoColor;
  anchor: PdfAnchor;
  /** 框到的字；區域、單獨的附註是空字串 */
  quote: string;
  /** 附註（Markdown） */
  note: string;
  /** 區域的截圖（媒體 id） */
  shot?: string;
  /** 記成的想法卡片 */
  idea?: string;
  /** 伺服器的使用者 id；本機工作區是空字串 */
  author: string;
  created: number;
  updated: number;
  /** 只有自己看得到 */
  private: boolean;
}

export type AnnoFields = Pick<Annotation, "kind" | "color" | "anchor" | "quote" | "note"> & Partial<Pick<Annotation, "shot" | "author">>;

const FIELDS = ["kind", "color", "anchor", "quote", "note", "shot", "idea", "author", "created", "updated"] as const;

function publicMap(s: Store, media: string, create = false): Y.Map<Y.Map<unknown>> | undefined {
  const m = s.media.get(media);
  if (!m) return undefined;
  const a = m.get("annos");
  if (a instanceof Y.Map) return a as Y.Map<Y.Map<unknown>>;
  if (!create) return undefined;
  const n = new Y.Map<Y.Map<unknown>>();
  m.set("annos", n);
  return n;
}

function read(y: Y.Map<unknown>, id: string, media: string, priv: boolean): Annotation {
  return {
    id,
    media,
    kind: (y.get("kind") as AnnoKind) ?? "highlight",
    color: (y.get("color") as AnnoColor) ?? "yellow",
    anchor: (y.get("anchor") as PdfAnchor) ?? { page: 1, rects: [] },
    quote: (y.get("quote") as string) ?? "",
    note: (y.get("note") as string) ?? "",
    ...(y.get("shot") ? { shot: y.get("shot") as string } : {}),
    ...(y.get("idea") ? { idea: y.get("idea") as string } : {}),
    author: (y.get("author") as string) ?? "",
    created: (y.get("created") as number) ?? 0,
    updated: (y.get("updated") as number) ?? 0,
    private: priv,
  };
}

/** 在檔案裡的順序：頁、上到下、左到右 */
export function annoOrder(a: Annotation, b: Annotation): number {
  const ra = a.anchor.rects[0];
  const rb = b.anchor.rects[0];
  return a.anchor.page - b.anchor.page || (ra?.y ?? 0) - (rb?.y ?? 0) || (ra?.x ?? 0) - (rb?.x ?? 0) || a.created - b.created;
}

/** 這份媒體看得到的標註（公開的，加上自己「只有我」的），照在檔案裡的順序 */
export function annotationsOf(s: Store, media: string): Annotation[] {
  const out: Annotation[] = [];
  publicMap(s, media)?.forEach((y, id) => y instanceof Y.Map && out.push(read(y, id, media, false)));
  s.annotations.forEach((y, id) => {
    if (y instanceof Y.Map && y.get("media") === media) out.push(read(y, id, media, true));
  });
  return out.sort(annoOrder);
}

export function annoCount(s: Store, media: string): number {
  let n = publicMap(s, media)?.size ?? 0;
  s.annotations.forEach((y) => y instanceof Y.Map && y.get("media") === media && n++);
  return n;
}

/** 媒體在哪一份文件；不在這個工作區是 null */
const mediaPart = (s: Store, media: string) => {
  const d = s.media.docOf(media);
  return d ? s.partOf(d) : null;
};

/**
 * 能不能分公開與「只有我」：拆開的工作區裡，媒體不在自己的個人空間才有意義。
 * 本機工作區、個人媒體庫的檔案本來就只有自己看得到；還沒拆開的工作區所有人共用一份，沒有地方放「只有我」。
 */
export function privacyOf(s: Store, media: string): boolean {
  return s.route !== null && mediaPart(s, media) !== "";
}

/** 能不能加公開的標註、能不能加「只有我」的 */
export function annoRights(s: Store, media: string): { public: boolean; private: boolean } {
  const part = mediaPart(s, media);
  return { public: part !== null && s.canEditPart(part), private: privacyOf(s, media) && s.canEditPart("") };
}

/** 寫入：不走 transact，因為只能檢視的白板上打開的檔案還是可以加「只有我」的標註 */
function write(s: Store, fn: () => void) {
  s.run(fn, LOCAL);
}

const now = () => Date.now();

/** 新增一則；priv 沒辦法時改成公開，公開不能加時改成只有我。不能加回傳 null */
export function addAnnotation(s: Store, media: string, f: AnnoFields, priv = false): string | null {
  const r = annoRights(s, media);
  const asPrivate = (priv && r.private) || (!r.public && r.private);
  if (!asPrivate && !r.public) return null;
  const id = uid();
  write(s, () => {
    const y = new Y.Map<unknown>();
    const t = now();
    const all: Record<string, unknown> = { ...f, author: f.author ?? "", created: t, updated: t };
    for (const k of FIELDS) if (all[k] !== undefined) y.set(k, all[k]);
    if (asPrivate) {
      y.set("media", media);
      s.annotations.set(id, y);
    } else publicMap(s, media, true)!.set(id, y);
  });
  return id;
}

function find(s: Store, media: string, id: string): { y: Y.Map<unknown>; priv: boolean } | null {
  const pub = publicMap(s, media)?.get(id);
  if (pub instanceof Y.Map) return { y: pub, priv: false };
  const own = s.annotations.get(id);
  if (own instanceof Y.Map && own.get("media") === media) return { y: own, priv: true };
  return null;
}

export function getAnnotation(s: Store, media: string, id: string): Annotation | null {
  const f = find(s, media, id);
  return f ? read(f.y, id, media, f.priv) : null;
}

/** 這一則能不能改：自己的公開標註要能改那份文件；別人的公開標註不能改（spec「公開與只有我」） */
export function canEditAnno(s: Store, a: Annotation, me: string): boolean {
  if (a.private) return s.canEditPart("");
  const part = mediaPart(s, a.media);
  return part !== null && s.canEditPart(part) && (a.author === me || !a.author || !me);
}

type Patch = Partial<Pick<Annotation, "kind" | "color" | "note" | "idea">>;

export function updateAnnotation(s: Store, media: string, id: string, patch: Patch) {
  const f = find(s, media, id);
  if (!f) return;
  write(s, () => {
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === "") f.y.delete(k);
      else f.y.set(k, v);
    }
    // 只是記上想法卡片，不算修改
    if (Object.keys(patch).some((k) => k !== "idea")) f.y.set("updated", now());
  });
}

export function deleteAnnotation(s: Store, media: string, id: string) {
  const f = find(s, media, id);
  if (!f) return;
  write(s, () => {
    if (f.priv) s.annotations.delete(id);
    else publicMap(s, media)?.delete(id);
  });
}

/** 公開與「只有我」之間搬移（id 不變） */
export function setAnnotationPrivate(s: Store, media: string, id: string, priv: boolean) {
  const f = find(s, media, id);
  if (!f || f.priv === priv) return;
  const r = annoRights(s, media);
  if (priv ? !r.private : !r.public) return;
  write(s, () => {
    const y = new Y.Map<unknown>();
    for (const k of FIELDS) if (f.y.get(k) !== undefined) y.set(k, f.y.get(k));
    if (priv) {
      y.set("media", media);
      publicMap(s, media)?.delete(id);
      s.annotations.set(id, y);
    } else {
      s.annotations.delete(id);
      publicMap(s, media, true)!.set(id, y);
    }
  });
}

/** 刪除這份媒體的所有標註（永久刪除媒體時；公開的跟著媒體一起不見，這裡清自己的「只有我」） */
export function dropPrivateAnnotations(s: Store, media: string) {
  const ids: string[] = [];
  s.annotations.forEach((y, id) => y instanceof Y.Map && y.get("media") === media && ids.push(id));
  if (ids.length) write(s, () => ids.forEach((id) => s.annotations.delete(id)));
}

// ---------- 位置、標註連結 ----------

/** 位置的文字：「第 12 頁」 */
export const annoPlace = (a: Pick<Annotation, "anchor">) => `第 ${a.anchor.page} 頁`;

export const ANNO_URL = "banyan:anno/";
/** 標註連結的網址：banyan:anno/<媒體>/<標註> */
export const annoHref = (media: string, id: string) => `${ANNO_URL}${media}/${id}`;
export function parseAnnoHref(href: string | null | undefined): { media: string; id: string } | null {
  const m = href?.match(/^banyan:anno\/([^/\s]+)\/([^/\s]+)$/);
  return m ? { media: m[1], id: m[2] } : null;
}

/** 這份媒體是哪幾篇文獻的附件 */
function refsWith(s: Store, media: string): string[] {
  const out: string[] = [];
  s.cards.forEach((m, id) => {
    const a = m.get("attach");
    if (m.get("ref") instanceof Y.Map && a instanceof Y.Array && a.toArray().includes(media)) out.push(id);
  });
  return out;
}

/**
 * 記成想法（spec「記成想法」）：在卡片庫新增一張想法卡片，內容是原文（引用）、附註、標註連結；
 * 檔案是文獻的附件時再加一個連到文獻的 @ 連結。回傳卡片 id；已經記過就回傳原本那張。
 * record：記在標註上（別人的標註不能改，就不記）
 */
export function annotationToIdea(s: Store, media: string, id: string, fileName: string, record = true): string | null {
  const a = getAnnotation(s, media, id);
  if (!a) return null;
  if (a.idea && s.cards.has(a.idea)) return a.idea;
  const content: JSONContent[] = [];
  if (a.kind === "area" && a.shot) content.push({ type: IMAGE, attrs: { media: a.shot } });
  else if (a.quote) content.push({ type: "blockquote", content: a.quote.split(/\n{2,}/).map((t) => ({ type: "paragraph", content: [{ type: "text", text: t.replace(/\s*\n\s*/g, " ") }] })) });
  for (const t of a.note.split(/\n{2,}/).filter((x) => x.trim())) content.push({ type: "paragraph", content: [{ type: "text", text: t }] });
  const link: JSONContent[] = [{ type: "text", text: `📄 ${fileName}・${annoPlace(a)}`, marks: [{ type: "link", attrs: { href: annoHref(media, id) } }] }];
  for (const ref of refsWith(s, media)) link.push({ type: "text", text: " " }, { type: CARD_LINK, attrs: { id: ref } });
  content.push({ type: "paragraph", content: link });
  const card = uid();
  write(s, () => {
    const m = new Y.Map<unknown>();
    m.set("body", fragmentFromJSON({ type: "doc", content }));
    m.set("createdAt", now());
    m.set("updatedAt", now());
    m.set("idea", true);
    s.cards.set(card, m);
  });
  if (!s.cards.has(card)) return null;
  if (record) updateAnnotation(s, media, id, { idea: card });
  return card;
}

// ---------- 匯出 ----------

/** 匯出 Markdown：檔名、依頁分組，每一則是 > 原文、附註 */
export function annotationsMarkdown(fileName: string, list: Annotation[]): string {
  const out = [`# ${fileName} 的標註`, ""];
  let group = "";
  for (const a of list) {
    const g = annoPlace(a);
    if (g !== group) {
      out.push(`## ${g}`, "");
      group = g;
    }
    if (a.kind === "area") out.push(a.shot ? `![區域](banyan:media/${a.shot})` : "（區域）", "");
    else if (a.quote) out.push(...a.quote.split("\n").map((l) => `> ${l}`), "");
    if (a.note) out.push(a.note, "");
  }
  return out.join("\n").trimEnd() + "\n";
}
