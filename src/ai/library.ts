// 文獻、媒體、標註、模板（spec「伺服器的 MCP 第五批」）：edit_references、edit_media、view_image、annotate、use_template。
import * as Y from "yjs";
import { cleanTitles, FIELD_NAMES, filledFields, isDateKey, isNameKey, parseDate, parseNames, REF_TYPES, TITLE_KINDS, type AltTitle, type Csl, type CslKey, type RefName, type RefType, type TitleKind } from "../refs/csl";
import { normalizeUrl, PROVIDER_NAME, videoOf } from "../media/links";
import { sha256 } from "../media/sha256";
import { addAnnotation, ANNO_COLORS, annoPlace, annotationsOf, annoRights, canEditAnno, deleteAnnotation, setAnnoIdea, updateAnnotation, type AnnoColor, type PdfRect } from "../store/annotations";
import type { Store } from "../store/doc";
import { addMedia, officeKind, renameMedia } from "../store/media";
import { childFolders, createFolder, moveFolder, moveMedia, nameTaken, renameFolder } from "../store/mediaFolders";
import type { Media } from "../store/model";
import { addAttachments, addToCollection, createCollection, duplicates, mergeRefs, moveCollection, notDuplicate, removeAttachment, removeFromCollection, renameCollection, setRefField, setRefTitles, setRefType, withDescendants } from "../store/refs";
import { applyBoard, applyCard, applyDoc, builtins, isBuiltin, readTemplate, renameTemplate, sameName, saveTemplate, templateOf } from "../store/templates";
import { writeBody } from "../store/versions";
import { freeSpot } from "./board";
import { markdownJSON } from "./write";
import { Ctx, has, list, num, oneOf, runOps, str, unknownOp, type Args } from "./ops";
import { cardName, docName, ToolError, viewOf } from "./tools";

// ---------- edit_references ----------

const REF_OPS = ["set_fields", "create_collection", "update_collection", "add_to_collection", "remove_from_collection", "attach", "detach", "merge", "not_duplicate"];
const FIELDS = (Object.keys(FIELD_NAMES) as CslKey[]).filter((k) => k !== "titles" && k !== "citation-key") as string[];

function names(x: unknown, where: string): RefName[] {
  if (typeof x === "string") return parseNames(x);
  if (!Array.isArray(x)) throw new ToolError(`${where} 要是名字的陣列，例如 [{ "family": "Ostrom", "given": "Elinor" }] 或 ["王小明"]。`);
  return x.flatMap((n): RefName[] => {
    if (typeof n === "string") return parseNames(n);
    const o = (n ?? {}) as Args;
    const r: RefName = { ...(str(o.family) && { family: str(o.family) }), ...(str(o.given) && { given: str(o.given) }), ...(str(o.literal) && { literal: str(o.literal) }) };
    if (!Object.keys(r).length) throw new ToolError(`${where} 裡有空的名字。`);
    return [r];
  });
}

export async function editReferences(c: Ctx, a: Args) {
  const { s } = c;
  const ref = (x: unknown) => {
    const id = c.card(x);
    if (!c.v.snap.cards[id].ref) throw new ToolError(`「${cardName(c.v, id)}」不是文獻。`);
    return id;
  };
  const refs = (x: unknown) => {
    const ids = list(x).map(ref);
    if (!ids.length) throw new ToolError("references 是空的：要給文獻的 id。");
    ids.forEach((id) => c.rec.touch(id));
    return ids;
  };
  const coll = (x: unknown) => {
    const id = c.id(x);
    const all = c.v.snap.collections;
    const hit = all[id] ?? Object.values(all).find((q) => q.name === id);
    if (!hit) throw new ToolError(`找不到收藏集「${id}」。用 browse（collections）看有哪些。`);
    return hit.id;
  };
  const results = await runOps(a, (op, o) => {
    switch (op) {
      case "set_fields": {
        const id = ref(o.reference);
        c.rec.touch(id);
        const t = o.type !== undefined ? oneOf<RefType>(o.type, REF_TYPES, "type ") : undefined;
        if (t) setRefType(s, id, t);
        const fields = (o.fields ?? {}) as Record<string, unknown>;
        for (const [k, x] of Object.entries(fields)) {
          if (!FIELDS.includes(k)) throw new ToolError(`沒有「${k}」這個書目欄位。可以用：${FIELDS.join(", ")}。`);
          const key = k as Exclude<CslKey, "titles">;
          if (x === null || x === "") setRefField(s, id, key, undefined);
          else if (isNameKey(key)) setRefField(s, id, key, names(x, k));
          else if (isDateKey(key)) {
            const d = parseDate(String(x));
            if (!d) throw new ToolError(`看不懂 ${k} 的日期「${String(x)}」，請寫成 2024、2024-05 或 2024-05-01。`);
            setRefField(s, id, key, d);
          } else setRefField(s, id, key, String(x) as never);
        }
        if (o.other_titles !== undefined) {
          if (!Array.isArray(o.other_titles)) throw new ToolError("other_titles 要是陣列。");
          const t2 = (o.other_titles as unknown[]).map((q): AltTitle => {
            const w = (typeof q === "string" ? { text: q } : (q ?? {})) as Args;
            const kind = oneOf<TitleKind>(w.kind, Object.keys(TITLE_KINDS) as TitleKind[], "kind ");
            return { text: str(w.text), ...(kind && { kind }), ...(str(w.note) && { note: str(w.note) }) };
          });
          setRefTitles(s, id, cleanTitles(t2, c.v.snap.cards[id].ref!.title));
        }
        if (!t && !Object.keys(fields).length && o.other_titles === undefined) throw new ToolError("要給 type、fields 或 other_titles。");
        return;
      }
      case "create_collection": {
        const name = str(o.name).trim();
        if (!name) throw new ToolError("收藏集要有 name。");
        const id = c.name(o, createCollection(s, name, o.parent ? coll(o.parent) : null));
        if (o.references !== undefined) addToCollection(s, refs(o.references), id);
        return { collection: id };
      }
      case "update_collection": {
        const id = coll(o.collection);
        if (has(o, "name")) {
          if (!str(o.name).trim()) throw new ToolError("name 是空的。");
          renameCollection(s, id, str(o.name).trim());
        }
        if (has(o, "parent")) {
          const p = o.parent ? coll(o.parent) : null;
          if (p && withDescendants(c.v.snap, id).includes(p)) throw new ToolError("不能把收藏集放進它自己的下層。");
          moveCollection(s, id, p, 1e6);
        }
        return;
      }
      case "add_to_collection":
        return { added: addToCollection(s, refs(o.references), coll(o.collection)) };
      case "remove_from_collection":
        return void removeFromCollection(s, refs(o.references), coll(o.collection));
      case "attach": {
        const id = ref(o.reference);
        c.rec.touch(id);
        const ms = list(o.media).map((m) => c.media(m));
        if (!ms.length) throw new ToolError("media 是空的：要給媒體的 id。");
        return { attached: addAttachments(s, id, ms) };
      }
      case "detach": {
        const id = ref(o.reference);
        c.rec.touch(id);
        for (const m of list(o.media)) removeAttachment(s, id, c.id(m));
        return { note: "檔案還在媒體庫" };
      }
      case "merge": {
        c.needDelete("合併文獻（其中一篇會刪除）");
        const keep = ref(o.keep);
        const drop = ref(o.drop);
        if (keep === drop) throw new ToolError("keep 和 drop 是同一篇。");
        const owner = s.ownerName(drop);
        if (owner) throw new ToolError(`「${cardName(c.v, drop)}」是${owner}的，AI 不能合併。`);
        c.rec.touch(keep);
        c.rec.touch(drop);
        const [k, d] = [c.v.snap.cards[keep].ref!, c.v.snap.cards[drop].ref!];
        // 留下的那篇沒填的，從另一篇拿
        const picks = (Object.keys(d) as (keyof Csl)[]).filter((x) => x !== "type" && x !== "citation-key" && k[x] === undefined) as CslKey[];
        const name = cardName(c.v, drop);
        mergeRefs(s, keep, drop, picks);
        return { kept: keep, removed: name, filled: picks };
      }
      case "not_duplicate": {
        const [x, y] = refs(o.references);
        if (!y) throw new ToolError("not_duplicate 要給兩篇文獻。");
        return void notDuplicate(s, x, y);
      }
      default:
        throw unknownOp(op, REF_OPS);
    }
  });
  return { done: (a.ops as unknown[]).length, results };
}

/** 可能重複的文獻（browse 的 duplicates） */
export function dupList(s: Store) {
  const v = viewOf(s);
  const pairs = duplicates(v.snap).filter((p) => !v.h.cards.has(p.a) && !v.h.cards.has(p.b));
  const one = (id: string) => ({ id, title: cardName(v, id), filledFields: filledFields(v.snap.cards[id].ref!), attachments: v.snap.cards[id].attach?.length ?? 0 });
  return { duplicates: pairs.slice(0, 100).map((p) => ({ a: one(p.a), b: one(p.b), reason: p.reason })), ...(pairs.length > 100 && { more: pairs.length - 100 }) };
}

// ---------- edit_media ----------

const MEDIA_OPS = ["add_url", "rename", "create_folder", "update_folder", "move"];
const text256 = (t: string) => sha256(new Blob([t]));

export async function editMedia(c: Ctx, a: Args) {
  const { s } = c;
  const folder = (x: unknown): string | null => {
    if (x === null || x === "") return null;
    const id = c.id(x);
    const all = c.v.snap.mediaFolders;
    if (!all[id]) throw new ToolError(`找不到資料夾（id: ${id}）。用 browse（media）看有哪些資料夾。`);
    return id;
  };
  const results = await runOps(a, async (op, o) => {
    switch (op) {
      case "add_url": {
        let url: string;
        try {
          if (!/^https?:\/\//i.test(str(o.url).trim())) throw 0;
          url = normalizeUrl(str(o.url).trim());
        } catch {
          throw new ToolError(`「${str(o.url)}」不是網址。要是 http 或 https 開頭。`);
        }
        const f = o.folder !== undefined ? folder(o.folder) : null;
        const v = videoOf(url);
        const id = await text256(url);
        if (s.getSnapshot().media[id]) {
          c.media(id);
          return { media: c.name(o, id), alreadyInLibrary: true };
        }
        const host = new URL(url).hostname.replace(/^www\./, "");
        const u = await c.env.unfurl?.(url).catch(() => null);
        const t = (k: string) => str(u?.[k]);
        const m: Media = {
          id,
          kind: v ? "embed" : "web",
          name: str(o.name).trim() || t("title") || host,
          mime: "",
          size: 0,
          w: 0,
          h: 0,
          createdAt: Date.now(),
          createdBy: c.env.user,
          url,
          site: t("site") || (v ? PROVIDER_NAME[v.provider] : host),
          ...(t("desc") && { desc: t("desc") }),
          ...(t("icon") && t("icon").length < 60_000 && { icon: t("icon") }),
          ...(typeof u?.frameable === "boolean" && { frame: u.frameable }),
          // 封面由使用者打開時的 Banyan 抓
          fetchedAt: 0,
          ...(f && { folder: f }),
        };
        addMedia(s, m);
        return { media: c.name(o, id), name: m.name, kind: m.kind };
      }
      case "rename":
        if (!str(o.name).trim()) throw new ToolError("name 是空的。");
        return void renameMedia(s, c.media(o.media), str(o.name));
      case "create_folder": {
        const p = o.parent !== undefined ? folder(o.parent) : null;
        const name = str(o.name).trim();
        if (!name) throw new ToolError("資料夾要有 name。");
        const same = childFolders(c.v.snap.mediaFolders, p).find((x) => x.name === name);
        if (same) return { folder: c.name(o, same.id), alreadyExists: true };
        return { folder: c.name(o, createFolder(s, p, name)) };
      }
      case "update_folder": {
        const id = folder(o.folder);
        if (!id) throw new ToolError("要給 folder。");
        if (has(o, "name")) {
          const n = str(o.name).trim();
          if (!n) throw new ToolError("name 是空的。");
          if (nameTaken(c.v.snap.mediaFolders, c.v.snap.mediaFolders[id].parentId ?? null, n, id)) throw new ToolError(`同一層已經有「${n}」這個資料夾了。`);
          renameFolder(s, id, n);
        }
        if (has(o, "parent")) {
          const r = moveFolder(s, id, folder(o.parent));
          if (r === "inside") throw new ToolError("不能把資料夾放進它自己裡面。");
          if (r === "taken") throw new ToolError("那一層已經有同名的資料夾了。");
        }
        return;
      }
      case "move": {
        const ids = list(o.media).map((m) => c.media(m));
        if (!ids.length) throw new ToolError("media 是空的。");
        return { moved: moveMedia(s, ids, folder(o.folder ?? null)) };
      }
      default:
        throw unknownOp(op, MEDIA_OPS);
    }
  });
  return { done: (a.ops as unknown[]).length, results };
}

// ---------- view_image ----------

const VIEWABLE = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** 太大的圖片給縮圖（AI 工具單張多半限制在 5 MB，base64 會再大三分之一） */
const MAX_IMAGE = 3.5 * 1024 * 1024;

const mimeOf = (d: Uint8Array): string => (d[0] === 0x89 ? "image/png" : d[0] === 0xff ? "image/jpeg" : d[0] === 0x47 ? "image/gif" : "image/webp");

export async function viewImage(s: Store, id: string, load: (h: string) => Promise<Uint8Array | null>, thumb: (h: string) => Promise<Uint8Array | null>): Promise<{ text: string; data: Uint8Array; mime: string }> {
  const v = viewOf(s);
  const m = v.snap.media[id];
  if (!m || v.h.media.has(id)) throw new ToolError(`找不到媒體（id: ${id}），可能已經刪除，或不給 AI 讀。`);
  const info = `id: ${id}\nname: ${m.name}\nkind: ${m.kind}${m.w ? `\nsize: ${m.w}×${m.h}` : ""}`;
  if (m.kind === "image" && VIEWABLE.includes(m.mime)) {
    const d = await load(id);
    if (d && d.length <= MAX_IMAGE) return { text: info, data: d, mime: m.mime };
  }
  const t = await thumb(id);
  if (t) return { text: `${info}\n（這是${m.kind === "image" ? "縮小過的圖" : "封面"}）`, data: t, mime: mimeOf(t) };
  if (m.kind === "image") throw new ToolError(`「${m.name}」的檔案還沒傳到伺服器（可能還在上傳），或太大又沒有縮圖。`);
  throw new ToolError(`「${m.name}」不是圖片，也沒有封面。${m.kind === "pdf" ? "內文用 read_pdf 讀。" : officeKind(m) ? "內文用 read_office 讀。" : ""}`);
}

// ---------- annotate ----------

const squash = (t: string) => t.normalize("NFKC").replace(/\s+/g, "");

/** 在一頁裡找這段文字，回傳蓋住它的方塊；不管空白和換行。prefix 用來分辨同一頁重複出現的 */
export function locateQuote(items: { str: string; x: number; y: number; w: number; h: number }[], page: number, quote: string): { rects: PdfRect[]; count: number; prefix: string; suffix: string } | null {
  // 每個字元記得自己在哪一段的第幾個
  const chars: { i: number; at: number; n: number }[] = [];
  let all = "";
  items.forEach((it, i) => {
    const cs = [...it.str];
    cs.forEach((ch, at) => {
      for (const k of squash(ch)) {
        all += k;
        for (let u = 0; u < k.length; u++) chars.push({ i, at, n: cs.length });
      }
    });
  });
  const q = squash(quote);
  if (!q) return null;
  const at = all.indexOf(q);
  if (at < 0) return null;
  let count = 0;
  for (let p = at; p >= 0; p = all.indexOf(q, p + 1)) count++;
  const hit = new Map<number, [number, number]>();
  for (const c of chars.slice(at, at + q.length)) {
    const r = hit.get(c.i);
    hit.set(c.i, r ? [Math.min(r[0], c.at), Math.max(r[1], c.at)] : [c.at, c.at]);
  }
  const raw = [...hit].map(([i, [a, b]]) => {
    const it = items[i];
    const w = it.w / Math.max(1, [...it.str].length);
    return { p: page, x: it.x + w * a, y: it.y, w: w * (b - a + 1), h: it.h };
  });
  // 同一行相接的合成一塊
  const rects: PdfRect[] = [];
  for (const r of raw) {
    const l = rects[rects.length - 1];
    if (l && Math.abs(l.y - r.y) < Math.min(l.h, r.h) * 0.5 && r.x <= l.x + l.w + r.h && r.x >= l.x - 4) {
      const right = Math.max(l.x + l.w, r.x + r.w);
      const bottom = Math.max(l.y + l.h, r.y + r.h);
      l.y = Math.min(l.y, r.y);
      l.w = right - l.x;
      l.h = bottom - l.y;
    } else rects.push({ ...r });
  }
  return { rects, count, prefix: all.slice(Math.max(0, at - 32), at), suffix: all.slice(at + q.length, at + q.length + 32) };
}

const ANNO_OPS = ["add", "update", "remove"];

/** 讀這份 PDF 的標註 */
export function annotations(s: Store, id: string) {
  const v = viewOf(s);
  const m = v.snap.media[id];
  if (!m || v.h.media.has(id)) throw new ToolError(`找不到媒體（id: ${id}），可能已經刪除，或不給 AI 讀。`);
  return {
    media: id,
    name: m.name,
    annotations: annotationsOf(s, id)
      .filter((a) => !v.h.cards.has(a.id))
      .map((a) => ({ id: a.id, page: a.anchor.page, place: annoPlace(a), kind: a.kind, color: a.color, ...(a.quote && { quote: a.quote }), ...(a.note && { note: a.note }), ...(a.idea && { idea: true }), ...(a.private && { private: true }) })),
  };
}

export async function annotate(c: Ctx, a: Args) {
  const { s, env } = c;
  const id = c.media(a.media);
  const m = c.v.snap.media[id];
  if (m.kind !== "pdf") throw new ToolError(`「${m.name}」不是 PDF，目前只能在 PDF 上標註。`);
  let doc: import("./pdf").PdfDoc | null = null;
  const open = async () => {
    if (doc) return doc;
    const d = await env.loadFile?.(id);
    if (!d || !env.openPdf) throw new ToolError(`「${m.name}」的檔案還沒傳到伺服器，等一下再試。`);
    try {
      return (doc = await env.openPdf(d));
    } catch {
      throw new ToolError(`「${m.name}」打不開：可能有密碼，或檔案壞了。`);
    }
  };
  const anno = (x: unknown) => {
    const aid = c.id(x);
    const hit = annotationsOf(s, id).find((q) => q.id === aid);
    if (!hit || c.v.h.cards.has(aid)) throw new ToolError(`這份 PDF 沒有這則標註（id: ${aid}）。`);
    if (!canEditAnno(s, hit, env.user)) throw new ToolError("這則標註是別人加的，不能改。");
    return hit;
  };
  try {
    const results = await runOps(a, async (op, o) => {
      switch (op) {
        case "add": {
          const r = annoRights(s, id);
          if (!r.public && !r.private) throw new ToolError("這份 PDF 只能檢視，不能加標註。");
          const quote = str(o.quote).trim();
          if (!quote) throw new ToolError("要給 quote：PDF 裡要標起來的原文，照 read_pdf 讀到的寫。");
          const kind = oneOf(o.kind, ["highlight", "underline"] as const, "kind ") ?? "highlight";
          const color = oneOf<AnnoColor>(o.color, ANNO_COLORS, "color ") ?? "yellow";
          const d = await open();
          if (!d.pageItems) throw new ToolError("伺服器沒辦法讀出文字的位置。");
          const page = num(o.page);
          if (page !== undefined && (page < 1 || page > d.numPages || !Number.isInteger(page))) throw new ToolError(`這份 PDF 只有 ${d.numPages} 頁。`);
          let hit: ReturnType<typeof locateQuote> = null;
          let at = 0;
          for (let p = page ?? 1; p <= (page ?? d.numPages) && !hit; p++) hit = locateQuote(await d.pageItems(p), (at = p), quote);
          if (!hit) throw new ToolError(`${page ? `第 ${page} 頁` : "這份 PDF"}找不到「${quote.slice(0, 60)}」。quote 要和原文一樣，而且不能跨頁。`);
          if (hit.count > 1 && !o.first_match) throw new ToolError(`第 ${at} 頁有 ${hit.count} 個「${quote.slice(0, 60)}」，請把 quote 寫長一點。`);
          const nid = addAnnotation(s, id, { kind, color, anchor: { page: at, rects: hit.rects, text: { exact: quote, prefix: hit.prefix, suffix: hit.suffix } }, quote: quote.replace(/\s+/g, " "), author: env.user, note: str(o.note) }, o.private === true);
          if (!nid) throw new ToolError("這份 PDF 不能加標註。");
          if (o.idea) setAnnoIdea(s, nid, true);
          return { annotation: c.name(o, nid), page: at };
        }
        case "update": {
          const hit = anno(o.annotation);
          const kind = oneOf(o.kind, ["highlight", "underline"] as const, "kind ");
          if (kind && hit.kind !== "highlight" && hit.kind !== "underline") throw new ToolError("附註和區域不能換成螢光或底線。");
          updateAnnotation(s, id, hit.id, { kind, color: oneOf<AnnoColor>(o.color, ANNO_COLORS, "color ") });
          if (has(o, "idea")) setAnnoIdea(s, hit.id, !!o.idea);
          if (has(o, "note")) {
            if (hit.note) throw new ToolError("這則已經有附註了，要改內容請用 edit_card（標註就是卡片，id 一樣），才不會蓋掉使用者寫的。");
            s.transact(() => writeBody(s.cards.get(hit.id)!.get("body") as Y.XmlFragment, markdownJSON(c.v, str(o.note))));
          }
          return;
        }
        case "remove": {
          c.needDelete("刪除標註");
          return void deleteAnnotation(s, id, anno(o.annotation).id);
        }
        default:
          throw unknownOp(op, ANNO_OPS);
      }
    });
    return { media: id, done: (a.ops as unknown[]).length, results };
  } finally {
    (doc as import("./pdf").PdfDoc | null)?.close();
  }
}

// ---------- use_template ----------

export function templateList(s: Store) {
  const v = viewOf(s);
  const KIND = { card: "card", doc: "doc", board: "board" } as const;
  return {
    templates: [
      ...Object.values(v.snap.templates).map((t) => ({ id: t.id, name: t.name, kind: KIND[t.kind] })),
      ...builtins().map((t) => ({ id: t.id, name: t.name, kind: KIND[t.kind], builtin: true })),
    ],
  };
}

export function useTemplate(c: Ctx, a: Args) {
  const { s } = c;
  const action = oneOf(a.action, ["apply", "save", "rename"] as const, "action ");
  if (action === "apply") {
    const t = readTemplate(s, c.id(a.template));
    if (!t) throw new ToolError(`找不到模板（id: ${str(a.template)}）。用 browse（templates）看有哪些。`);
    if (t.kind === "board") {
      const parent = a.board ? c.board(a.board) : null;
      const id = applyBoard(s, { ...t, name: str(a.name).trim() || t.name }, { parent, ...(parent && { at: freeSpot(c, parent) }) });
      return { board: id };
    }
    const b = a.board ? c.board(a.board) : "";
    if (t.kind === "doc") {
      if (!b) throw new ToolError("文件要放在白板上：請給 board。");
      const item = applyDoc(s, t, b, { ...freeSpot(c, b), w: 320, h: null });
      const it = s.getSnapshot().items[b][item];
      const doc = it.type === "doc" ? it.docId : "";
      if (str(a.name).trim()) s.transact(() => s.docs.get(doc)?.set("title", str(a.name).trim()));
      return { doc, board: b };
    }
    const id = applyCard(s, t);
    c.rec.created(id);
    return { card: id, hint: "要放上白板請用 edit_board 的 add_cards。" };
  }
  if (action === "save") {
    const from = c.id(a.from);
    const v = c.v;
    const kind = v.snap.cards[from] && !v.h.cards.has(from) ? "card" : v.snap.docs[from] && !v.h.docs.has(from) ? "doc" : v.snap.boards[from] && !v.h.boards.has(from) ? "board" : null;
    if (!kind) throw new ToolError(`找不到要存成模板的卡片、文件或白板（id: ${from}）。`);
    const name = str(a.name).trim() || (kind === "card" ? cardName(v, from) : kind === "doc" ? docName(v, from) : v.snap.boards[from].title);
    if (sameName(s, kind, name)) throw new ToolError(`已經有同名的模板「${name}」，請換一個名字。`);
    const t = templateOf(s, kind, from);
    if (!t) throw new ToolError("裡面沒有內容，不能存成模板。");
    return { template: saveTemplate(s, t, name), name };
  }
  if (action === "rename") {
    const id = str(a.template);
    if (isBuiltin(id)) throw new ToolError("內建的模板不能改名。");
    if (!c.v.snap.templates[id]) throw new ToolError(`找不到模板（id: ${id}）。`);
    if (!str(a.name).trim()) throw new ToolError("name 是空的。");
    renameTemplate(s, id, str(a.name));
    return { template: id };
  }
  throw new ToolError("action 要是 apply、save 或 rename。");
}
