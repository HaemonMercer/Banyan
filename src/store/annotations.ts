// 標註（spec「標註（Annotation）」）：在 PDF（之後還有影片、電子書、Word、PowerPoint）上畫重點、寫附註、框一塊區域。
// 不改檔案，標註另外存。每一則標註就是一張卡片（spec「標註就是卡片」）：
//   卡片的 anno（Y.Map{ media, kind, color, anchor, quote, shot?, author }）是標註在檔案上的位置與樣子，卡片的內文就是附註，
//   卡片 id 就是標註 id。所以刪除、從垃圾桶復原、⌘Z、放上白板都照卡片的規則，兩邊不會對不起來。
//   公開的：卡片跟著媒體存在同一份文件（看得到檔案的人就看得到附註）。
//   只有我：卡片在自己的個人空間（""），只有本人連得到。
// 第 1 批先做的舊資料（媒體的 annos、個人空間的 annotations 根）打開檔案時搬成卡片（migrateAnnotations）。
import * as Y from "yjs";
import { fragmentFromJSON, fragmentFromMarkdown } from "../editor/markdown";
import { LOCAL, type Store } from "./doc";
import { deleteCard, uid } from "./actions";
import type { Card, CardAnno } from "./model";

export type AnnoKind = CardAnno["kind"];
export const ANNO_COLORS = ["yellow", "green", "blue", "pink", "purple"] as const;
export type AnnoColor = (typeof ANNO_COLORS)[number];
export const COLOR_NAME: Record<AnnoColor, string> = { yellow: "黃", green: "綠", blue: "藍", pink: "粉", purple: "紫" };

/** PDF 頁面上的一塊（頁面座標，縮放 1 倍時的大小）；p 是第幾頁 */
export type PdfRect = CardAnno["anchor"]["rects"][number];
/** 原文加上前後文，換了渲染方式也找得回來（W3C Web Annotation 的 TextQuoteSelector） */
export type TextQuote = NonNullable<CardAnno["anchor"]["text"]>;
/** PDF：第幾頁開始、框到的幾塊；單獨的附註只有一個點（w、h 是 0） */
export type PdfAnchor = CardAnno["anchor"];

/** 畫面用的一則標註：卡片的標註資料加上卡片的內文（附註） */
export interface Annotation {
  /** 也是卡片 id */
  id: string;
  media: string;
  kind: AnnoKind;
  color: AnnoColor;
  anchor: PdfAnchor;
  /** 框到的字；區域、單獨的附註是空字串 */
  quote: string;
  /** 附註：卡片內文的純文字 */
  note: string;
  /** 卡片的名字 */
  name: string;
  /** 區域的截圖（媒體 id） */
  shot?: string;
  /** 卡片有想法標籤 */
  idea: boolean;
  /** 伺服器的使用者 id；本機工作區是空字串 */
  author: string;
  created: number;
  updated: number;
  /** 只有自己看得到 */
  private: boolean;
}

export type AnnoFields = Pick<CardAnno, "kind" | "color" | "anchor" | "quote"> &
  Partial<Pick<CardAnno, "shot" | "author">> & {
    /** 一開始的附註（Markdown） */
    note?: string;
  };

const ANNO_KEYS = ["media", "kind", "color", "anchor", "quote", "shot", "author"] as const;

/** 媒體在哪一份文件；不在這個工作區是 null */
const mediaPart = (s: Store, media: string) => {
  const d = s.media.docOf(media);
  return d ? s.partOf(d) : null;
};

/** 卡片在哪一份文件 */
const cardPart = (s: Store, id: string) => {
  const d = s.cards.docOf(id);
  return d ? s.partOf(d) : null;
};

const partDoc = (s: Store, key: string): Y.Doc | undefined => s.part(key) ?? (key === "" ? s.doc : undefined);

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

type AnnoCard = Card & { anno: CardAnno };
const isAnnoCard = (c: Card | undefined): c is AnnoCard => !!c?.anno;

function toAnnotation(s: Store, c: AnnoCard): Annotation {
  const a = c.anno;
  // 卡片快照的 body 是「原文＋內文」（搜尋用），拿掉原文就是附註
  const note = (a.quote && c.body.startsWith(`${a.quote}\n`) ? c.body.slice(a.quote.length + 1) : c.body).trim();
  return {
    id: c.id,
    media: a.media,
    kind: a.kind,
    color: a.color,
    anchor: a.anchor,
    quote: a.quote,
    note,
    name: c.name,
    ...(a.shot ? { shot: a.shot } : {}),
    idea: !!c.idea,
    author: a.author,
    created: c.createdAt,
    updated: c.updatedAt,
    private: privacyOf(s, a.media) && cardPart(s, c.id) === "",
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
  for (const c of Object.values(s.getSnapshot().cards)) if (isAnnoCard(c) && c.anno.media === media) out.push(toAnnotation(s, c));
  return out.sort(annoOrder);
}

export function annoCount(s: Store, media: string): number {
  let n = 0;
  for (const c of Object.values(s.getSnapshot().cards)) if (c.anno?.media === media) n++;
  return n;
}

export function getAnnotation(s: Store, media: string, id: string): Annotation | null {
  const c = s.getSnapshot().cards[id];
  return isAnnoCard(c) && c.anno.media === media ? toAnnotation(s, c) : null;
}

/** 寫入：不走 transact，因為只能檢視的白板上打開的檔案還是可以加「只有我」的標註 */
function write(s: Store, fn: () => void) {
  s.run(fn, LOCAL);
}

const now = () => Date.now();
const EMPTY = { type: "doc", content: [{ type: "paragraph" }] };

function annoMap(media: string, f: Omit<AnnoFields, "note">): Y.Map<unknown> {
  // 還沒放進文件的 Y.Map 用 has() 看不到剛設的值，所以先整理好再一次設
  const y = new Y.Map<unknown>();
  const all: Record<string, unknown> = { ...f, media, quote: f.quote ?? "", author: f.author ?? "" };
  for (const k of ANNO_KEYS) if (all[k] !== undefined && (all[k] !== "" || k === "quote" || k === "author")) y.set(k, all[k]);
  return y;
}

/** 新增一則（同時新增它的卡片）；priv 沒辦法時改成公開，公開不能加時改成只有我。不能加回傳 null */
export function addAnnotation(s: Store, media: string, f: AnnoFields, priv = false): string | null {
  const r = annoRights(s, media);
  const asPrivate = (priv && r.private) || (!r.public && r.private);
  if (!asPrivate && !r.public) return null;
  const doc = asPrivate ? partDoc(s, "") : s.media.docOf(media);
  if (!doc) return null;
  const id = uid();
  const { note, ...rest } = f;
  write(s, () => {
    const m = new Y.Map<unknown>();
    m.set("body", note?.trim() ? fragmentFromMarkdown(note) : fragmentFromJSON(EMPTY));
    m.set("createdAt", now());
    m.set("updatedAt", now());
    m.set("anno", annoMap(media, rest));
    doc.getMap("cards").set(id, m);
  });
  return id;
}

/** 這一則能不能改：自己的公開標註要能改那份文件；別人的公開標註不能改（spec「公開與只有我」） */
export function canEditAnno(s: Store, a: Annotation, me: string): boolean {
  if (a.private) return s.canEditPart("");
  const part = cardPart(s, a.id);
  return part !== null && s.canEditPart(part) && (a.author === me || !a.author || !me);
}

type Patch = Partial<Pick<Annotation, "kind" | "color">>;

/** 改顏色、螢光與底線互換：改的是卡片的標註資料 */
export function updateAnnotation(s: Store, media: string, id: string, patch: Patch) {
  const y = s.cards.get(id)?.get("anno");
  if (!(y instanceof Y.Map) || y.get("media") !== media) return;
  write(s, () => {
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) y.set(k, v);
  });
}

/** 標成想法或拿掉想法標籤（工具列的「✦ 想法」） */
export function setAnnoIdea(s: Store, id: string, on: boolean) {
  const m = s.cards.get(id);
  if (!m) return;
  write(s, () => {
    if (on) m.set("idea", true);
    else m.delete("idea");
  });
}

/** 刪除標註＝刪除它的卡片（進垃圾桶，從白板上拿掉） */
export function deleteAnnotation(s: Store, media: string, id: string) {
  if (!getAnnotation(s, media, id)) return;
  if (!s.readOnly) return deleteCard(s, id);
  // 只能檢視的白板上打開的檔案：只會是自己「只有我」的
  write(s, () => {
    s.history?.noteDelete("card", id);
    s.cards.delete(id);
  });
}

/** 公開與「只有我」之間搬移：卡片整張搬到另一份文件，id 不變，連結、白板上的卡片都不會斷 */
export function setAnnotationPrivate(s: Store, media: string, id: string, priv: boolean) {
  const a = getAnnotation(s, media, id);
  if (!a || a.private === priv) return;
  const r = annoRights(s, media);
  if (priv ? !r.private : !r.public) return;
  const from = s.cards.mapOf(id);
  const to = priv ? partDoc(s, "") : s.media.docOf(media);
  const m = s.cards.get(id);
  if (!from || !to || !m) return;
  write(s, () => {
    const copy = m.clone();
    from.delete(id);
    to.getMap("cards").set(id, copy);
  });
}

// ---------- 第 1 批的舊資料 ----------

/**
 * 第 1 批（2026-12-18 改成卡片之前）的標註存在媒體的 annos 與個人空間的 annotations 根。打開檔案時搬成卡片：
 * 已經記成想法的，那張想法卡片就當成它的卡片；其他的新增一張卡片，附註當內文。回傳搬了幾則。
 */
export function migrateAnnotations(s: Store, media: string): number {
  const old: { y: Y.Map<unknown>; id: string; priv: boolean; drop(): void }[] = [];
  const pub = s.media.get(media)?.get("annos");
  if (pub instanceof Y.Map) pub.forEach((y, id) => y instanceof Y.Map && old.push({ y, id, priv: false, drop: () => pub.delete(id) }));
  s.annotations.forEach((y, id) => y instanceof Y.Map && y.get("media") === media && old.push({ y, id, priv: true, drop: () => s.annotations.delete(id) }));
  if (!old.length) return 0;
  const pubDoc = s.media.docOf(media);
  const own = partDoc(s, "");
  write(s, () => {
    for (const o of old) {
      const f = {
        kind: (o.y.get("kind") as AnnoKind) ?? "highlight",
        color: (o.y.get("color") as AnnoColor) ?? "yellow",
        anchor: (o.y.get("anchor") as PdfAnchor) ?? { page: 1, rects: [] },
        quote: (o.y.get("quote") as string) ?? "",
        shot: o.y.get("shot") as string | undefined,
        author: (o.y.get("author") as string) ?? "",
      };
      const idea = o.y.get("idea") as string | undefined;
      const card = idea ? s.cards.get(idea) : undefined;
      if (card && !card.has("anno")) card.set("anno", annoMap(media, f));
      else {
        const doc = o.priv ? own : pubDoc;
        if (!doc) continue;
        const m = new Y.Map<unknown>();
        const note = (o.y.get("note") as string) ?? "";
        m.set("body", note.trim() ? fragmentFromMarkdown(note) : fragmentFromJSON(EMPTY));
        m.set("createdAt", (o.y.get("created") as number) ?? now());
        m.set("updatedAt", (o.y.get("updated") as number) ?? now());
        m.set("anno", annoMap(media, f));
        doc.getMap("cards").set(o.id, m);
      }
      o.drop();
    }
    if (pub instanceof Y.Map && pub.size === 0) s.media.get(media)?.delete("annos");
  });
  return old.length;
}

// ---------- 位置、標註連結 ----------

/** 位置的文字：「第 12 頁」 */
export const annoPlace = (a: { anchor: Pick<PdfAnchor, "page"> }) => `第 ${a.anchor.page} 頁`;

export const ANNO_URL = "banyan:anno/";
/** 標註連結的網址：banyan:anno/<媒體>/<標註> */
export const annoHref = (media: string, id: string) => `${ANNO_URL}${media}/${id}`;
export function parseAnnoHref(href: string | null | undefined): { media: string; id: string } | null {
  const m = href?.match(/^banyan:anno\/([^/\s]+)\/([^/\s]+)$/);
  return m ? { media: m[1], id: m[2] } : null;
}

/** 這份媒體是哪幾篇文獻的附件（標註卡片的來源列後面接 @ 文獻） */
export function refsWith(s: Store, media: string): string[] {
  return Object.values(s.getSnapshot().cards)
    .filter((c) => c.ref && c.attach?.includes(media))
    .map((c) => c.id);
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
