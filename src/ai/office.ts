// 文件、Word、PowerPoint（spec「伺服器的 MCP 第六批」）：edit_document、read_office、edit_word、edit_slides。
// 使用者要求才寫。Word 預設用追蹤修訂，修訂者是 AI 的名字；Word 和 PowerPoint 每次修改存成檔案的一個新版本。
import type { JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { toChapters } from "../editor/chapters";
import { docSchema, fragmentToJSON, jsonToMarkdown } from "../editor/markdown";
import { changesOf, setTracking, track } from "../office/word/changes";
import { addNote, notesOf } from "../office/word/comments";
import { nested, pictureParagraph, toWord, type CardEnv } from "../office/word/cards";
import { pageAt } from "../office/word/cols";
import { bodyW } from "../office/word/schema";
import { freshPr } from "../office/word/tableStyle";
import { blankWord, plain, WordFile } from "../office/word/file";
import { plugins } from "../office/word/editor";
import { leafText } from "../office/word/schema";
import { addPictureTo, isBody, layOut, linesOf, slideText } from "../office/slides/cards";
import { blankSlides, editShape, fillText, placeholder, shapesOf, SlideFile, titleOf, type Slide } from "../office/slides/file";
import { build, MAX_SLIDES, plan, type MakeEnv } from "../office/slides/make";
import type { Part } from "../office/slides/parts";
import { THEMES } from "../office/slides/theme";
import type { Picture } from "../office/use";
import { attr, child, el, els, textOf, withKids, type El } from "../office/xml";
import { addItem, cardBody, type NewItem } from "../store/actions";
import type { Store } from "../store/doc";
import { createDoc, docBody, insertCards, moveChapter, renameChapter, renameDoc } from "../store/docs";
import { addMedia, blobCites, boardSize, contentOf, officeKind, setContent } from "../store/media";
import type { Media } from "../store/model";
import { writeBody } from "../store/versions";
import { freeSpot } from "./board";
import { Ctx, list, num, oneOf, runOps, str, unknownOp, type Args, type Env } from "./ops";
import { cardName, docName, paged, ToolError, viewOf, type View } from "./tools";
import { markdownJSON, replaceIn, splitTables } from "./write";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

// ---------- edit_document ----------

const DOC_OPS = ["create", "rename", "replace", "append", "add_chapter", "move_chapter", "rename_chapter", "remove_chapter", "insert_cards"];

export async function editDocument(c: Ctx, a: Args) {
  const { s } = c;
  let cur = a.document !== undefined ? c.id(a.document) : "";
  const doc = (o: Args): string => {
    const id = o.document !== undefined ? c.id(o.document) : cur;
    const v = c.v;
    if (!id || !v.snap.docs[id] || v.h.docs.has(id)) throw new ToolError(`找不到文件（id: ${id || "沒有給"}），可能已經刪除，或不給 AI 讀。`);
    const at = Object.keys(v.snap.items).find((b) => Object.values(v.snap.items[b]).some((i) => i.type === "doc" && i.docId === id));
    if (at) c.editable(at);
    return id;
  };
  const json = (id: string) => fragmentToJSON(docBody(s, id)!);
  const chapters = (id: string) => toChapters(json(id).content ?? []);
  const save = (id: string, content: JSONContent[]) =>
    s.transact(() => {
      writeBody(docBody(s, id)!, { type: "doc", content: toChapters(content) }, docSchema);
      s.docs.get(id)!.set("updatedAt", Date.now());
    });
  const chapterName = (n: JSONContent) => {
    const h = n.content?.[0];
    return h?.type === "heading" ? jsonToMarkdown({ type: "doc", content: [{ type: "paragraph", content: h.content }] }).trim() : "";
  };
  /** 第幾章：1 開始的數字，或章名 */
  const chapter = (id: string, x: unknown): number => {
    const all = chapters(id);
    const n = num(x);
    const at = n !== undefined ? n - 1 : all.findIndex((q) => chapterName(q) === str(x).trim());
    if (at < 0 || at >= all.length || !Number.isInteger(at)) throw new ToolError(`沒有「${String(x)}」這一章。有的章：${all.map((q, i) => `${i + 1}. ${chapterName(q) || "（沒有章名）"}`).join("、")}`);
    return at;
  };
  const md = (x: unknown) => (markdownJSON(c.v, str(x)).content ?? []) as JSONContent[];
  const results = await runOps(a, (op, o) => {
    switch (op) {
      case "create": {
        const b = c.board(o.board);
        const item = createDoc(s, b, { ...freeSpot(c, b), w: 320, h: null }, str(o.content).trim() ? md(o.content) : undefined);
        const it = s.getSnapshot().items[b][item];
        cur = c.name(o, it.type === "doc" ? it.docId : "");
        if (str(o.title).trim()) renameDoc(s, cur, str(o.title));
        return { document: cur, item };
      }
      case "rename":
        if (!str(o.title).trim()) throw new ToolError("要給 title。");
        return void renameDoc(s, doc(o), str(o.title));
      case "replace": {
        const id = doc(o);
        if (!str(o.old).trim()) throw new ToolError("old 是空的。");
        const all = chapters(id);
        // 只動碰到的那一章：先找在哪一章，跨章時整份一起換
        const v = c.v;
        const errors: string[] = [];
        for (const [i, ch] of all.entries()) {
          const own: string[] = [];
          const next = replaceIn(v, ch.content ?? [], [{ old: str(o.old), new: str(o.new) }], own, "文件");
          if (own.length) continue;
          if (all.some((q, k) => k !== i && !tryReplace(v, q, str(o.old)))) throw new ToolError(`「${str(o.old).slice(0, 40)}」出現不只一次，請多帶一點前後文，讓它只出現一次。`);
          save(id, all.flatMap((q, k) => (k === i ? next : (q.content ?? []))));
          return;
        }
        const next = replaceIn(v, all.flatMap((q) => q.content ?? []), [{ old: str(o.old), new: str(o.new) }], errors, "文件");
        if (errors.length) throw new ToolError(errors.join("\n"));
        save(id, next);
        return;
      }
      case "append": {
        const id = doc(o);
        const add = md(o.content);
        if (!str(o.content).trim()) throw new ToolError("content 是空的。");
        const all = chapters(id);
        const at = o.chapter !== undefined ? chapter(id, o.chapter) : all.length - 1;
        // 還是一張白紙：直接換掉空的標題
        const blank = all.length === 1 && !jsonToMarkdown({ type: "doc", content: all[0].content }).replace(/#/g, "").trim();
        save(id, blank ? add : all.flatMap((q, i) => [...(q.content ?? []), ...(i === at ? add : [])]));
        return;
      }
      case "add_chapter": {
        const id = doc(o);
        if (!str(o.title).trim()) throw new ToolError("章要有 title。");
        const all = chapters(id);
        const at = Math.max(0, Math.min(all.length, num(o.position) !== undefined ? num(o.position)! - 1 : all.length));
        const fresh: JSONContent = { type: "chapter", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: str(o.title).trim() }] }, ...(str(o.content).trim() ? md(o.content) : [])] };
        const next = [...all.slice(0, at), fresh, ...all.slice(at)];
        // 插在最前面時，原本沒有章名的第一章會併進來：補一個空的章名
        if (at === 0 && all[0]?.content?.[0]?.type !== "heading") next[1] = { ...all[0], content: [{ type: "heading", attrs: { level: 1 } }, ...(all[0].content ?? [])] };
        save(id, next);
        return { chapter: at + 1 };
      }
      case "move_chapter": {
        const id = doc(o);
        const from = chapter(id, o.chapter);
        const n = chapters(id).length;
        const to = Math.max(0, Math.min(n - 1, (num(o.position) ?? 1) - 1));
        moveChapter(s, id, from, to > from ? to + 1 : to);
        return;
      }
      case "rename_chapter":
        return void renameChapter(s, doc(o), chapter(doc(o), o.chapter), -1, str(o.title));
      case "remove_chapter": {
        c.needDelete("刪除整章");
        const id = doc(o);
        const at = chapter(id, o.chapter);
        save(id, chapters(id).flatMap((q, i) => (i === at ? [] : (q.content ?? []))));
        return;
      }
      case "insert_cards": {
        const id = doc(o);
        const ids = list(o.cards).map((x) => c.card(x));
        if (!ids.length) throw new ToolError("cards 是空的。");
        const all = chapters(id);
        const at = o.chapter !== undefined ? chapter(id, o.chapter) : all.length - 1;
        insertCards(s, id, at, 1e6, ids);
        return { inserted: ids.length };
      }
      default:
        throw unknownOp(op, DOC_OPS);
    }
  });
  return { ...(cur && c.v.snap.docs[cur] && { document: cur, name: docName(c.v, cur), chapters: chapters(cur).map((q, i) => `${i + 1}. ${chapterName(q) || "（沒有章名）"}`) }), done: (a.ops as unknown[]).length, results };
}

/** 這一章沒有這段字（true）還是有（false） */
function tryReplace(v: View, ch: JSONContent, old: string): boolean {
  const e: string[] = [];
  replaceIn(v, ch.content ?? [], [{ old, new: old }], e, "文件");
  return e.length > 0 && !e[0].includes("不只一次");
}

// ---------- 打開與存檔 ----------

type Loader = Pick<Env, "loadFile">;

async function load(s: Store, env: Loader, id: string, want?: "word" | "slides"): Promise<{ data: ArrayBuffer; kind: "word" | "slides"; name: string }> {
  const v = viewOf(s);
  const m = v.snap.media[id];
  if (!m || v.h.media.has(id)) throw new ToolError(`找不到媒體（id: ${id || "沒有給"}），可能已經刪除，或不給 AI 讀。`);
  const kind = officeKind(m);
  if (!kind || (want && kind !== want)) throw new ToolError(`「${m.name}」不是 ${want === "word" ? "Word（.docx）" : want === "slides" ? "PowerPoint（.pptx）" : "Word 或 PowerPoint"}。`);
  const d = await env.loadFile?.(contentOf(s, id));
  if (!d) throw new ToolError(`「${m.name}」的檔案還沒傳到伺服器（可能還在上傳），等一下再試。`);
  return { data: d.slice().buffer as ArrayBuffer, kind, name: m.name };
}
const openFile = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch {
    throw new ToolError(`「${name}」打不開：可能有密碼，或檔案壞了。`);
  }
};

const IMAGES = ["image/png", "image/jpeg", "image/gif"];
async function pictureOf(c: Ctx, id: string): Promise<Picture | null> {
  const m = c.v.snap.media[id];
  if (!m || c.v.h.media.has(id) || m.kind !== "image" || !IMAGES.includes(m.mime)) return null;
  const d = await c.env.loadFile?.(id);
  return d ? { blob: new Blob([d.slice()], { type: m.mime }), w: m.w || 400, h: m.h || 300 } : null;
}
const envOf = (c: Ctx): CardEnv => ({ picture: (id) => pictureOf(c, id), cardName: (id) => cardName(c.v, id), mediaName: (id) => c.v.snap.media[id]?.name ?? "" });
async function need(c: Ctx, x: unknown): Promise<Picture> {
  const id = c.media(x);
  const p = await pictureOf(c, id);
  if (!p) throw new ToolError(`「${c.v.snap.media[id].name}」放不進去：要是 PNG、JPEG 或 GIF，而且檔案已經傳到伺服器。`);
  return p;
}

/** 存成新的內容；新檔案就加進媒體庫 */
async function store(c: Ctx, id: string | null, blob: Blob, o: { kind: "word" | "slides"; name: string; board?: string }): Promise<{ media: string; item?: string }> {
  if (!c.env.saveFile) throw new ToolError("這個伺服器不能存檔案。");
  const mime = o.kind === "word" ? DOCX : PPTX;
  const hash = await c.env.saveFile(new Uint8Array(await blob.arrayBuffer()), mime);
  if (id) {
    const now = c.v.snap.media[id];
    if (!now) throw new ToolError("這個檔案剛被刪掉了。");
    setContent(c.s, id, hash, blob.size, `ai:${c.env.client}`, undefined, blobCites.get(blob));
    return { media: id };
  }
  const m: Media = { id: hash, kind: "file", name: o.name, mime, size: blob.size, w: 0, h: 0, createdAt: Date.now(), createdBy: c.env.user, ext: o.kind === "word" ? "docx" : "pptx" };
  addMedia(c.s, m);
  if (!o.board) return { media: hash };
  const b = o.board;
  return { media: hash, item: addItem(c.s, b, { type: "image", media: hash, ...freeSpot(c, b), ...boardSize(m) } as NewItem).id };
}

function free(c: Ctx, id: string) {
  const who = c.env.busy?.(id);
  if (who) throw new ToolError(`${who}正在編輯「${c.v.snap.media[id]?.name}」，先不改。請稍後再試。`);
}

/** 新檔案要放的白板：先檢查，存檔之前就知道不行 */
const target = (c: Ctx, o: Args): string | undefined => {
  if (o.board === undefined || o.board === null) return undefined;
  const b = c.board(o.board);
  if (c.s.isSharedBoard(b)) throw new ToolError("這個白板有分享給別人；新檔案是使用者私人的，請使用者自己放上去。");
  return b;
};

// ---------- read_office ----------

const wordBlocks = (doc: PMNode): PMNode[] => {
  const out: PMNode[] = [];
  const walk = (n: PMNode) => n.forEach((k) => (k.type.name === "section" || k.type.name === "frame" ? walk(k) : out.push(k)));
  walk(doc);
  return out;
};

function wordText(f: WordFile): string {
  return jsonToMarkdown({ type: "doc", content: nested(f, wordBlocks(f.doc)) }).trim();
}

export async function readOffice(s: Store, args: { id: string; offset?: number }, env: Loader): Promise<string> {
  const { data, kind, name } = await load(s, env, args.id);
  const head = [`id: ${args.id}`, `kind: ${kind === "word" ? "word" : "powerpoint"}`, `name: ${name}`];
  if (kind === "word") {
    const f = await openFile(name, () => WordFile.open(data));
    try {
      const notes = notesOf(f.doc);
      const changes = changesOf(f.doc, f.look.styles);
      const more = [
        ...(notes.length ? ["", "## 註解", ...notes.map((n) => `- ${n.by}：${n.text}`)] : []),
        ...(changes.length ? ["", "## 還沒接受或拒絕的修訂", ...changes.slice(0, 100).map((x) => `- ${x.by}：${x.note || `${x.was ? `刪除「${x.was.slice(0, 80)}」` : ""}${x.now ? `新增「${x.now.slice(0, 80)}」` : ""}`}`)] : []),
      ];
      return paged([...head, `words: ${plain(f.doc).replace(/\s/g, "").length}`, `trackChanges: ${f.doc.attrs.track ? "on" : "off"}`, ...(f.locked ? ["locked: 這份檔案設成唯讀"] : [])], wordText(f) + (more.length ? `\n${more.join("\n")}` : ""), args.offset, "（這份文件沒有內容）");
    } finally {
      f.close();
    }
  }
  const f = await openFile(name, () => SlideFile.open(data));
  try {
    const body = f.deck.slides.map((x, i) => slideMarkdown(x, i)).join("\n\n");
    return paged([...head, `slides: ${f.deck.slides.length}`], body, args.offset, "（這份簡報沒有投影片）");
  } finally {
    f.pkg.close();
  }
}

const paraText = (p: El): string => els(p).map((r) => (r.name === "a:br" ? "\n" : r.name === "a:r" || r.name === "a:fld" ? textOf(child(r, "a:t") ?? "") : "")).join("");
const parasOf = (e: El): El[] => els(child(e, "p:txBody"), "a:p");

/** 一張投影片：每個有字的框寫 id，edit_slides 用它指定 */
function slideMarkdown(x: Slide, i: number): string {
  const out = [`## ${i + 1}. ${titleOf(x) || "（沒有標題）"}${attr(x.root, "show") === "0" ? "（隱藏）" : ""}`];
  for (const { id, e } of shapesOf(x.root)) {
    const type = attr(placeholder(e), "type") ?? "";
    if (/title/i.test(type)) continue;
    const ps = parasOf(e);
    const text = ps.map((p) => ({ lvl: Number(attr(child(p, "a:pPr"), "lvl") ?? 0), t: paraText(p) })).filter((p) => p.t.trim());
    if (text.length) out.push(`[shape: ${id}]`, ...text.map((p) => `${"  ".repeat(p.lvl)}- ${p.t}`));
    else if (e.name === "p:pic") out.push(`[shape: ${id}] （圖片）`);
    else if (e.name === "p:graphicFrame") out.push(`[shape: ${id}] （表格或圖表）`, ...els(child(child(child(e, "a:graphic"), "a:graphicData"), "a:tbl"), "a:tr").map((r) => `| ${els(r, "a:tc").map((tc) => els(child(tc, "a:txBody"), "a:p").map(paraText).join(" ")).join(" | ")} |`));
  }
  if (x.notes?.trim()) out.push("講稿：", ...x.notes.split("\n").map((l) => `> ${l}`));
  return out.join("\n");
}

// ---------- edit_word ----------

const WORD_OPS = ["replace", "insert", "remove", "comment", "add_image"];

/** 找一段字：只在同一段裡找，不含修訂裡已經刪掉的字 */
function findIn(doc: PMNode, text: string): { from: number; to: number; para: { pos: number; node: PMNode } } {
  const hits: ReturnType<typeof findIn>[] = [];
  doc.descendants((n, pos) => {
    if (n.type.name !== "paragraph") return true;
    let flat = "";
    const at: { pos: number; size: number; atom: boolean }[] = [];
    n.descendants((k, p) => {
      if (!k.isInline || k.marks.some((m) => m.type.name === "del")) return false;
      const t = k.isText ? k.text! : leafText(k);
      for (let i = 0; i < t.length; i++) at.push(k.isText ? { pos: pos + 1 + p + i, size: 1, atom: false } : { pos: pos + 1 + p, size: k.nodeSize, atom: true });
      flat += t;
      return false;
    });
    for (let i = flat.indexOf(text); i >= 0; i = flat.indexOf(text, i + 1)) {
      const z = at[i + text.length - 1];
      hits.push({ from: at[i].pos, to: z.pos + z.size, para: { pos, node: n } });
    }
    return false;
  });
  const short = text.length > 40 ? `${text.slice(0, 40)}…` : text;
  if (!hits.length) throw new ToolError(`檔案裡找不到「${short}」。要和內文一樣（不含 Markdown 的 **、#、- 這些符號），而且在同一段裡。請先 read_office。`);
  if (hits.length > 1) throw new ToolError(`「${short}」出現 ${hits.length} 次，請多帶一點前後文，讓它只出現一次。`);
  return hits[0];
}

export async function editWord(c: Ctx, a: Args) {
  const { s, env } = c;
  const env2 = envOf(c);
  const fresh = a.file === undefined || a.file === null;
  const id = fresh ? null : c.media(a.file);
  const board = fresh ? target(c, a) : undefined;
  if (fresh && !str(a.name).trim()) throw new ToolError("要給 file（修改現有的 Word），或 name（建立新的）。");
  if (id) free(c, id);
  const src = id ? await load(s, env, id, "word") : null;
  const name = src?.name ?? str(a.name).trim().replace(/\.docx$/i, "");
  const f = await openFile(name, async () => WordFile.open(src ? src.data : await blankWord()));
  try {
    if (f.locked) throw new ToolError(`「${name}」設成唯讀（限制編輯），不能修改。`);
    const tracked = fresh ? false : f.forced || a.track_changes !== false;
    let state = EditorState.create({ doc: f.doc, plugins: plugins(f, () => {}) });
    const was = !!f.doc.attrs.track;
    if (was !== tracked) state = state.apply(setTracking(state, tracked));
    const go = (tr: Transaction) => void (state = state.apply(track(state, tr, env.client)));
    /** Markdown → Word 的段落和表格 */
    const blocks = async (x: unknown): Promise<PMNode[]> => {
      if (!str(x).trim()) throw new ToolError("content 是空的。");
      const { paragraph, table, table_row, table_cell } = f.schema.nodes;
      const page = pageAt(state.doc, 0);
      const out: PMNode[] = [];
      for (const part of splitTables(str(x))) {
        if (typeof part === "string") {
          out.push(...(await toWord(f, markdownJSON(c.v, part).content ?? [], page, env2)));
          continue;
        }
        const w = Math.floor(bodyW(page) / part[0].length);
        const rows: PMNode[] = [];
        for (const r of part) {
          const cells: PMNode[] = [];
          for (const t of r) cells.push(table_cell.create({ colwidth: [w] }, t ? await toWord(f, markdownJSON(c.v, t).content ?? [], page, env2) : paragraph.create()));
          rows.push(table_row.create(null, cells));
        }
        // 兩個表格之間、檔案最後都要有一段，不然 Word 會把表格黏在一起
        out.push(table.create({ pr: freshPr(f, state.doc) }, rows), paragraph.create());
      }
      return out;
    };
    /** 放在某一段後面（在表格裡的話，放在表格後面）；沒有指定就放最後 */
    const put = (nodes: PMNode[], after?: unknown) => {
      const doc = state.doc;
      if (after !== undefined) {
        const { para } = findIn(doc, str(after));
        const $p = doc.resolve(para.pos);
        for (let d = 1; d <= $p.depth; d++) if ($p.node(d).type.name === "table") return go(state.tr.insert($p.after(d), nodes));
        return go(state.tr.insert(para.pos + para.node.nodeSize, nodes));
      }
      const sec = doc.lastChild!;
      const inSec = sec.type.name === "section";
      const last = inSec ? sec.lastChild : sec;
      const end = doc.content.size - (inSec ? 1 : 0);
      // 空白的檔案：換掉那個空的段落
      if (last?.type.name === "paragraph" && !last.content.size && plain(doc) === "") return go(state.tr.replaceWith(end - last.nodeSize, end, nodes));
      go(state.tr.insert(end, nodes));
    };
    const page = () => pageAt(state.doc, 0);
    if (fresh && str(a.content).trim()) put(await blocks(a.content));
    const results =
      Array.isArray(a.ops) && a.ops.length
        ? await runOps(a, async (op, o) => {
            switch (op) {
              case "replace": {
                const hit = findIn(state.doc, str(o.old));
                const next = str(o.new);
                if (/\n/.test(next)) throw new ToolError("new 只能是一段裡的文字；要新增段落請用 insert。");
                if (!str(o.old)) throw new ToolError("old 是空的。");
                // 新的字照原本開頭的格式
                const marks = state.doc.resolve(hit.from + 1).marks().filter((m) => m.type.name !== "ins" && m.type.name !== "del");
                return void go(next ? state.tr.replaceWith(hit.from, hit.to, f.schema.text(next, marks)) : state.tr.delete(hit.from, hit.to));
              }
              case "insert":
                return void put(await blocks(o.content), o.after);
              case "remove": {
                const { para } = findIn(state.doc, str(o.paragraph));
                // 儲存格、整份文件至少留一段
                const $p = state.doc.resolve(para.pos);
                if ($p.parent.childCount === 1) return void go(state.tr.delete(para.pos + 1, para.pos + para.node.nodeSize - 1));
                return void go(state.tr.delete(para.pos, para.pos + para.node.nodeSize));
              }
              case "comment": {
                if (!str(o.text).trim()) throw new ToolError("註解要有 text。");
                const hit = findIn(state.doc, str(o.quote));
                return void (state = state.apply(addNote(state, [{ from: hit.from, to: hit.to }] as Parameters<typeof addNote>[1], env.client, str(o.text))));
              }
              case "add_image": {
                const p = await need(c, o.media);
                return void put([await pictureParagraph(f, p, page())], o.after);
              }
              default:
                throw unknownOp(op, WORD_OPS);
            }
          })
        : [];
    if (!fresh && !results.length && !(Array.isArray(a.ops) && a.ops.length)) throw new ToolError("ops 是空的：至少要一步。");
    if (!!state.doc.attrs.track !== was) state = state.apply(setTracking(state, was));
    state.doc.check();
    const blob = await f.save(state.doc);
    if (id) free(c, id);
    const r = await store(c, id, blob, { kind: "word", name, board });
    return { ...r, name, ...(fresh ? {} : { trackedChanges: tracked, note: tracked ? `修改是追蹤修訂，修訂者是「${env.client}」，請使用者在 Word 或 Banyan 裡接受或拒絕。` : "直接改了，原本的版本在檔案的「歷史」裡。" }) };
  } finally {
    f.close();
  }
}

// ---------- edit_slides ----------

const SLIDE_OPS = ["add_slide", "add_cards", "set_text", "replace", "set_notes", "move_slide", "remove_slide", "duplicate_slide", "add_image", "set_theme"];

export async function editSlides(c: Ctx, a: Args) {
  const { s, env } = c;
  const base = envOf(c);
  const make: MakeEnv = {
    ...base,
    isPicture: (id) => c.v.snap.media[id]?.kind === "image",
    card: (id) => ({ name: cardName(c.v, id), blocks: (cardBody(s, id) && fragmentToJSON(cardBody(s, id)!).content) || [] }),
  };
  const fresh = a.file === undefined || a.file === null;
  const id = fresh ? null : c.media(a.file);
  const board = fresh ? target(c, a) : undefined;
  if (fresh && !str(a.name).trim()) throw new ToolError("要給 file（修改現有的 PowerPoint），或 name（建立新的）。");
  if (id) free(c, id);
  const src = id ? await load(s, env, id, "slides") : null;
  const name = src?.name ?? str(a.name).trim().replace(/\.pptx$/i, "");
  const f = await openFile(name, async () => SlideFile.open(src ? src.data : await blankSlides()));
  try {
    let deck = f.deck;
    let slides = fresh ? [] : [...deck.slides];
    const at = (x: unknown): number => {
      const n = num(x);
      if (n === undefined || !Number.isInteger(n) || n < 1 || n > slides.length) throw new ToolError(`沒有第 ${String(x)} 張投影片，現在有 ${slides.length} 張。`);
      return n - 1;
    };
    const lines = (x: unknown) => {
      const images: string[] = [];
      const out = linesOf(markdownJSON(c.v, str(x)).content ?? [], base, images);
      return { out, images };
    };
    const insert = (o: Args, more: Slide[]) => {
      if (slides.length + more.length > MAX_SLIDES) throw new ToolError(`一份簡報最多 ${MAX_SLIDES} 張。`);
      const p = num(o.position);
      slides.splice(p === undefined ? slides.length : Math.max(0, Math.min(slides.length, p - 1)), 0, ...more);
    };
    /** 一張投影片裡的框：title、body，或 read_office 寫的編號 */
    const shape = (x: Slide, w: unknown) => {
      const all = shapesOf(x.root);
      const k = w === undefined ? "body" : String(w);
      const hit = k === "title" ? all.find(({ e }) => /title/i.test(attr(placeholder(e), "type") ?? "")) : k === "body" ? (all.find(({ e }) => isBody(e)) ?? all.find(({ e }) => /subTitle/.test(attr(placeholder(e), "type") ?? ""))) : all.find((q) => q.id === k);
      if (!hit || (hit.e.name !== "p:sp")) throw new ToolError(`這張投影片沒有「${k}」這個文字框。用 read_office 看每個框的編號。`);
      return hit;
    };
    const ops = Array.isArray(a.ops) ? a.ops : [];
    if (!ops.length) throw new ToolError("ops 是空的：至少要一步。");
    const results = await runOps(a, async (op, o) => {
      switch (op) {
        case "add_slide": {
          const { out, images } = lines(o.content);
          const ids = [...images, ...list(o.images)];
          const pics = await Promise.all(ids.map((m) => need(c, m)));
          let x = await layOut(f, slides[slides.length - 1], str(o.title), out, pics, o.layout === "cover");
          // 封面的副標題
          if (o.layout === "cover" && out.length) {
            const sub = shapesOf(x.root).find(({ e }) => /subTitle/.test(attr(placeholder(e), "type") ?? ""));
            if (sub) x = { ...x, root: editShape(x.root, sub.id, (e) => fillText(e, out.map((l) => el("a:p", {}, l.runs)))) };
          }
          insert(o, [str(o.notes) ? { ...x, notes: str(o.notes) } : x]);
          return;
        }
        case "add_cards": {
          const ids = list(o.cards).map((q) => c.card(q));
          if (!ids.length) throw new ToolError("cards 是空的。");
          const cards = ids.map((cardId): Part => ({ kind: "card", cardId }));
          const drafts = plan(str(o.section) ? [{ kind: "section", title: str(o.section), parts: cards }] : cards, o.one_slide ? "section" : "card", make);
          const made: Slide[] = [];
          for (const d of drafts) made.push((await build(f, d, make)).slide);
          insert(o, made);
          return { slidesAdded: made.length };
        }
        case "set_text": {
          const i = at(o.slide);
          const hit = shape(slides[i], o.shape);
          const { out } = lines(o.content);
          const old = parasOf(hit.e);
          // 沿用原本第一段的格式
          const rpr = els(old[0], "a:r")[0] && child(els(old[0], "a:r")[0], "a:rPr");
          const runs = (r: El[]) => (rpr ? r.map((q) => withKids(q, [{ ...rpr, attrs: { ...rpr.attrs, ...child(q, "a:rPr")?.attrs } } as El, child(q, "a:t")!].map(plainEl))) : r);
          const ps = out.map((l) => el("a:p", {}, [...(l.lvl ? [el("a:pPr", { lvl: l.lvl })] : []), ...runs(l.runs)]));
          slides[i] = { ...slides[i], root: editShape(slides[i].root, hit.id, (e) => fillText(e, ps)) };
          return;
        }
        case "replace": {
          const old = str(o.old);
          if (!old) throw new ToolError("old 是空的。");
          const where = o.slide !== undefined ? [at(o.slide)] : slides.map((_, i) => i);
          let n = 0;
          for (const i of where)
            for (const { id: sid, e } of shapesOf(slides[i].root)) {
              if (!parasOf(e).some((p) => paraText(p).includes(old))) continue;
              const ps = parasOf(e).map((p) => {
                const r = swap(p, old, str(o.new));
                n += r.n;
                return r.p;
              });
              slides[i] = { ...slides[i], root: editShape(slides[i].root, sid, (q) => fillText(q, ps)) };
            }
          if (!n) throw new ToolError(`找不到「${old.slice(0, 40)}」。要和投影片上的字一樣，而且在同一段裡。`);
          return { replaced: n };
        }
        case "set_notes": {
          const i = at(o.slide);
          slides[i] = { ...slides[i], notes: str(o.notes) };
          return;
        }
        case "move_slide": {
          const i = at(o.slide);
          const [x] = slides.splice(i, 1);
          slides.splice(Math.max(0, Math.min(slides.length, (num(o.position) ?? 1) - 1)), 0, x);
          return;
        }
        case "remove_slide": {
          const i = at(o.slide);
          if (slides.length === 1) throw new ToolError("最後一張投影片不能拿掉。");
          const t = titleOf(slides[i]);
          slides.splice(i, 1);
          return { removed: t || `第 ${i + 1} 張` };
        }
        case "duplicate_slide": {
          const i = at(o.slide);
          slides.splice(i + 1, 0, f.copy(slides[i]));
          return;
        }
        case "add_image": {
          const i = at(o.slide);
          const p = await need(c, o.media);
          const box = { x: num(o.x) ?? f.w * 0.55, y: num(o.y) ?? f.h * 0.28, w: num(o.w) ?? f.w * 0.38, h: num(o.h) ?? f.h * 0.62 };
          slides[i] = await addPictureTo(f, slides[i], p, box);
          return;
        }
        case "set_theme": {
          const t = oneOf(o.theme, THEMES.map((k) => k.id), "theme ");
          if (!t) throw new ToolError(`要給 theme：${THEMES.map((k) => k.id).join(", ")}。`);
          deck = { ...deck, look: { id: t } };
          return;
        }
        default:
          throw unknownOp(op, SLIDE_OPS);
      }
    });
    if (!slides.length) throw new ToolError("簡報裡沒有投影片：至少加一張。");
    const blob = await f.save({ ...deck, slides });
    if (id) free(c, id);
    const r = await store(c, id, blob, { kind: "slides", name, board });
    return { ...r, name, slides: slides.map((x, i) => `${i + 1}. ${titleOf(x) || slideText(x).flat()[0] || "（沒有標題）"}`), results, ...(fresh ? {} : { note: "存成新的版本，原本的在檔案的「歷史」裡。" }) };
  } finally {
    f.pkg.close();
  }
}

/** 節點改過就不能用原檔的文字（raw） */
const plainEl = (e: El): El => ({ name: e.name, attrs: e.attrs, kids: e.kids });

/** 一段裡換字：新的字放在碰到的第一個 run，格式不變 */
function swap(p: El, old: string, next: string): { p: El; n: number } {
  const runs = els(p).filter((r) => r.name === "a:r");
  const texts = runs.map((r) => textOf(child(r, "a:t") ?? ""));
  let n = 0;
  for (let from = 0; ; ) {
    const full = texts.join("");
    const at = full.indexOf(old, from);
    if (at < 0) break;
    n++;
    let pos = 0;
    let first = true;
    for (let i = 0; i < texts.length; i++) {
      const t = texts[i];
      const a = Math.max(0, at - pos);
      const z = Math.min(t.length, at + old.length - pos);
      pos += t.length;
      if (a >= z) continue;
      texts[i] = t.slice(0, a) + (first ? next : "") + t.slice(z);
      first = false;
    }
    from = at + next.length;
  }
  if (!n) return { p, n };
  let i = 0;
  return { n, p: withKids(p, p.kids.map((k) => (typeof k !== "string" && k.name === "a:r" ? withKids(k, k.kids.map((q) => (typeof q !== "string" && q.name === "a:t" ? withKids(q, [texts[i++]]) : q))) : k))) };
}


