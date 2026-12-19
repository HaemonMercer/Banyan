// AI 改資料的工具（spec「伺服器的 MCP 第二批」）：create_cards、edit_card、set_values、add_references。
// 先檢查全部，有任何一項不行就整個不做；做的時候透過 Recorder 記下修改前後，之後可以還原。
// 伺服器在工作區的一份複本上執行，改完把差異合回真正的文件（server/src/mcp.ts）。
// 不給 AI 讀的白板上的東西一樣改不到（看不到就當作不存在）。
import type { JSONContent } from "@tiptap/core";
import * as Y from "yjs";
import { CARD_LINK } from "../editor/cardLink";
import { fragmentToJSON, markdownToJSON } from "../editor/markdown";
import { cleanDoi, cleanTitles, type Csl } from "../refs/csl";
import { isRefsDb } from "../refs/ids";
import { detectIdent, IDENT_NAMES, lookup, NotFound, type Fetcher } from "../refs/lookup";
import { addCards, cardBody, createCard, setIdea } from "../store/actions";
import { parseDateText, readOnlyProp } from "../store/database";
import { addOption, putInDb, setValues } from "../store/dbActions";
import { isLoose, type Store } from "../store/doc";
import type { DatabaseItem, DbRef, PropDef, PropValue } from "../store/model";
import { addRefs } from "../store/refs";
import { writeBody } from "../store/versions";
import type { Recorder } from "./batches";
import { cardName, dbName, jsonMarkdown, notFound, sourceDb, ToolError, viewOf, type View } from "./tools";

/** 一次呼叫最多改這麼多項 */
export const MAX = 100;
/** 一次最多查這麼多篇文獻（要連到外面） */
export const MAX_REFS = 20;

const str = (x: unknown) => (typeof x === "string" ? x : "");
const visibleCard = (v: View, id: string) => !!v.snap.cards[id] && !v.h.cards.has(id);

function tooMany(n: number, max = MAX) {
  if (n > max) throw new ToolError(`一次最多 ${max} 項，這次有 ${n} 項。請分成幾次。`);
}

/** 好幾個問題一起回報，AI 才能一次改好 */
function fail(errors: string[]) {
  if (errors.length) throw new ToolError(`這次什麼都沒有改，因為：\n${errors.map((e) => `- ${e}`).join("\n")}`);
}

// ---------- Markdown 與卡片連結 ----------

const [P0, P1] = ["\uE003", "\uE004"];

const TABLE_LINE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/;
const cellsOf = (line: string) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((x) => x.trim().replace(/\\\|/g, "|"));

/** 把 Markdown 的表格分出來（程式碼區塊裡的不算）：編輯器的語法沒有表格，直接解析會整個不見 */
export function splitTables(md: string): (string | string[][])[] {
  const out: (string | string[][])[] = [];
  let text: string[] = [];
  let fence = false;
  const lines = md.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/^\s{0,3}(```|~~~)/.test(lines[i])) fence = !fence;
    if (fence || !lines[i].includes("|") || !TABLE_LINE.test(lines[i + 1] ?? "")) {
      text.push(lines[i]);
      continue;
    }
    const rows = [cellsOf(lines[i])];
    for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(cellsOf(lines[i]));
    i--;
    if (text.join("").trim()) out.push(text.join("\n"));
    text = [];
    out.push(rows.map((r) => rows[0].map((_, k) => r[k] ?? "")));
  }
  if (text.join("").trim()) out.push(text.join("\n"));
  return out;
}

/** AI 寫的 Markdown：[@名稱](card:id) 變成卡片連結。回傳內容和連到的卡片 */
export function cardContent(v: View, md: string, errors: string[]): { json: JSONContent; links: string[] } {
  const links: string[] = [];
  if (splitTables(md).some((x) => typeof x !== "string")) errors.push("卡片、文件和投影片的內容不能放 Markdown 表格。改用清單；或用 edit_database 做成資料庫、edit_board 的 add_table 放白板表格；Word 檔（edit_word）可以放表格。");
  const text = md.replace(/\[@([^\]\n]*)\]\(card:([^)\s]+)\)/g, (all, _name: string, id: string) => {
    if (!visibleCard(v, id)) {
      errors.push(`連結的卡片找不到（id: ${id}），可能已經刪除，或不給 AI 讀。`);
      return all;
    }
    links.push(id);
    return `${P0}${id}${P1}`;
  });
  const split = (n: JSONContent, code: boolean): JSONContent[] => {
    if (n.type === "text" && n.text?.includes(P0)) {
      if (code) return [{ ...n, text: n.text.replace(/\uE003([^\uE004]*)\uE004/g, (_, id: string) => `@${cardName(v, id)}`) }];
      return n.text.split(/(\uE003[^\uE004]*\uE004)/).flatMap((part): JSONContent[] => {
        if (!part) return [];
        const m = /^\uE003([^\uE004]*)\uE004$/.exec(part);
        return [m ? { type: CARD_LINK, attrs: { id: m[1] } } : { ...n, text: part }];
      });
    }
    return [n.content ? { ...n, content: n.content.flatMap((c) => split(c, code || n.type === "codeBlock")) } : n];
  };
  return { json: split(markdownToJSON(text), false)[0], links };
}

/** AI 寫的 Markdown → 內容；連結的卡片找不到就丟錯誤 */
export function markdownJSON(v: View, md: string): JSONContent {
  const errors: string[] = [];
  const { json } = cardContent(v, md, errors);
  if (errors.length) throw new ToolError(errors.join("\n"));
  return json;
}

/** 內容裡連到的卡片 */
function linksIn(n: JSONContent, out = new Set<string>()): Set<string> {
  if (n.type === CARD_LINK && n.attrs?.id) out.add(String(n.attrs.id));
  n.content?.forEach((c) => linksIn(c, out));
  return out;
}

// ---------- 資料庫的格子 ----------

function columnOf(db: DatabaseItem, key: string): PropDef | undefined {
  const k = key.trim();
  return db.props.find((p) => p.id === k) ?? db.props.find((p) => p.name === k) ?? db.props.find((p) => p.name.toLowerCase() === k.toLowerCase());
}

interface Cell {
  prop: PropDef;
  value: PropValue | undefined;
  /** 要新增的選項名稱 */
  add: string[];
  /** 關係連到的卡片 */
  rel: string[];
}

const YES = /^(是|有|對|true|yes|y|1|✓|✔|v|x|已完成|完成)$/i;
const NO = /^(否|沒有|無|false|no|n|0)$/i;

/** 文字變成這一格的值；看不懂就記一個錯誤 */
function parseCell(v: View, db: DatabaseItem, key: string, raw: unknown, errors: string[], where: string): Cell | null {
  const prop = columnOf(db, key);
  if (!prop) {
    errors.push(`${where}：「${dbName(db)}」沒有「${key}」這一欄。可以填的欄：${db.props.filter((p) => !readOnlyProp(p)).map((p) => p.name).join("、")}`);
    return null;
  }
  if (readOnlyProp(prop)) {
    errors.push(`${where}：「${prop.name}」是自動算出來的${prop.ref ? "（書目資料，用 add_references 補）" : ""}，不能填。`);
    return null;
  }
  const text = (typeof raw === "number" || typeof raw === "boolean" ? String(raw) : str(raw)).trim();
  const out: Cell = { prop, value: undefined, add: [], rel: [] };
  if (!text) return out;
  const bad = (hint: string) => (errors.push(`${where}：「${prop.name}」${hint}`), null);
  switch (prop.type) {
    case "number": {
      const n = Number(text.replace(/,/g, ""));
      if (!Number.isFinite(n)) return bad(`要填數字，「${text}」不是數字。`);
      out.value = n;
      return out;
    }
    case "check":
      if (YES.test(text)) out.value = true;
      else if (!NO.test(text)) return bad(`是勾選，請填「是」或「否」。`);
      return out;
    case "date": {
      const d = parseDateText(text, prop);
      if (!d) return bad(`看不懂日期「${text}」，請寫成 2026-12-17、2026-12-17 14:30 或 2026-12-17 → 2026-12-20。`);
      out.value = d;
      return out;
    }
    case "select":
    case "multi": {
      const names = prop.type === "select" ? [text] : text.split(/\s*[、,，;；]\s*/).filter(Boolean);
      const ids = names.map((name) => {
        const o = prop.options.find((x) => x.name === name) ?? prop.options.find((x) => x.name.toLowerCase() === name.toLowerCase());
        if (o) return o.id;
        out.add.push(name);
        return `\uE005${name}`;
      });
      out.value = prop.type === "select" ? ids[0] : [...new Set(ids)];
      return out;
    }
    case "relation": {
      const ids = text.split(/\s*[、,，;；\s]\s*/).filter(Boolean);
      const missing = ids.filter((id) => !visibleCard(v, id));
      if (missing.length) return bad(`是關係，要填卡片的 id（用逗號隔開）；找不到：${missing.join("、")}。`);
      out.value = [...new Set(ids)];
      out.rel = out.value as string[];
      return out;
    }
    default:
      out.value = text;
      return out;
  }
}

/** 寫進資料庫：新增的選項先加好，再把名稱換成選項 id */
function writeCells(s: Store, rec: Recorder, ref: DbRef, db: DatabaseItem, cardId: string, cells: Cell[], made: Map<string, string>) {
  const values: Record<string, PropValue | undefined> = {};
  for (const c of cells) {
    for (const name of c.add) {
      const key = `${c.prop.id}\n${name}`;
      if (made.has(key)) continue;
      const id = addOption(s, ref.boardId, ref.dbId, c.prop.id, name);
      made.set(key, id);
      rec.option({ boardId: ref.boardId, dbId: ref.dbId, prop: c.prop.id, option: id });
    }
    const fix = (x: PropValue) => (typeof x === "string" && x.startsWith("\uE005") ? made.get(`${c.prop.id}\n${x.slice(1)}`)! : x);
    values[c.prop.id] = c.value === undefined ? undefined : Array.isArray(c.value) && c.prop.type === "multi" ? c.value.map((x) => fix(x) as string) : fix(c.value);
    // 雙向的關係會改到對面的卡片
    if (c.prop.twin) {
      const before = (s.getSnapshot().cards[cardId]?.props?.[c.prop.id] as string[] | undefined) ?? [];
      for (const other of new Set([...before, ...c.rel])) if (other !== cardId) rec.touch(other);
    }
  }
  setValues(s, cardId, values);
  rec.mark(cardId, { cells: cells.map((c) => c.prop.id) });
  rec.table(db.id, dbName(db), ref.boardId, cells.map((c) => c.prop.id));
  rec.count("cells", cells.length);
}

/** 放進資料庫（還不在裡面才放） */
function putIn(s: Store, ref: DbRef, db: DatabaseItem, cardId: string): string | null {
  const view = db.views[0];
  if (!view) return null;
  const already = Object.values(s.getSnapshot().items[ref.boardId] ?? {}).some((it) => it.type === "card" && it.cardId === cardId && it.dbId === ref.dbId);
  if (already) return null;
  return putInDb(s, ref.boardId, [cardId], { dbId: ref.dbId, viewId: view.id }).ids[0] ?? null;
}

function databaseOf(v: View, id: string, errors: string[], where: string): { ref: DbRef; db: DatabaseItem } | null {
  const src = sourceDb(v, id);
  if (!src) errors.push(`${where}：找不到資料庫（id: ${id}），可能已經刪除，或不給 AI 讀。請用 search（kind: database）重新找。`);
  return src;
}

// ---------- create_cards ----------

export interface NewCardArg {
  markdown?: string;
  idea?: boolean;
  board?: string;
  database?: string;
  values?: Record<string, unknown>;
}

export function createCards(s: Store, rec: Recorder, args: { cards?: NewCardArg[] }) {
  const v = viewOf(s);
  const list = Array.isArray(args.cards) ? args.cards : [];
  if (!list.length) throw new ToolError("cards 是空的：至少要一張卡片。");
  tooMany(list.length);
  const errors: string[] = [];
  const plan = list.map((a, i) => {
    const where = `第 ${i + 1} 張`;
    const md = str(a.markdown);
    if (!md.trim()) errors.push(`${where}：markdown 是空的。`);
    const content = cardContent(v, md, errors);
    const board = a.board ? str(a.board) : null;
    if (board && (isLoose(board) || !v.snap.boards[board] || v.h.boards.has(board)))
      errors.push(`${where}：找不到白板（id: ${board}），可能已經刪除，或不給 AI 讀。請用 search（kind: board）重新找。`);
    const at = a.database ? databaseOf(v, str(a.database), errors, where) : null;
    if (at && isRefsDb(at.ref.boardId, at.ref.dbId)) errors.push(`${where}：文獻庫只能放文獻，要新增文獻請用 add_references。`);
    if (a.values && !at) errors.push(`${where}：有 values 就要給 database。`);
    const cells = at && a.values ? Object.entries(a.values).flatMap(([k, x]) => parseCell(v, at.db, k, x, errors, where) ?? []) : [];
    return { a, content, board, at, cells };
  });
  fail(errors);

  const made = new Map<string, string>();
  const out: { id: string; name: string }[] = [];
  const boards = new Map<string, string[]>();
  for (const p of plan) {
    // 新的片段還沒放進文件時複製不到內容，所以先建空的卡片再寫進去
    const id = createCard(s, undefined, { idea: !!p.a.idea });
    s.transact(() => writeBody(cardBody(s, id)!, p.content.json));
    rec.created(id);
    rec.count("cards");
    if (p.a.idea) rec.count("ideas");
    if (p.content.links.length) rec.count("links", new Set(p.content.links).size);
    if (p.board) boards.set(p.board, [...(boards.get(p.board) ?? []), id]);
    if (p.at) {
      putIn(s, p.at.ref, p.at.db, id);
      if (p.cells.length) writeCells(s, rec, p.at.ref, p.at.db, id, p.cells, made);
    }
    out.push({ id, name: "" });
  }
  boards.forEach((ids, board) => addCards(s, board, ids));
  const names = s.getSnapshot().cards;
  return { created: out.map((c) => ({ id: c.id, name: names[c.id]?.name || "未命名卡片" })) };
}

// ---------- edit_card ----------

export interface EditArgs {
  id?: string;
  replace?: { old?: string; new?: string }[];
  append?: string;
  idea?: boolean;
}

/** 把內容（一塊一塊的）裡的文字換掉；what 是「卡片」「文件」，寫在錯誤裡 */
export function replaceIn(v: View, content: JSONContent[], replace: { old?: string; new?: string }[], errors: string[], what: string): JSONContent[] {
  let blocks = [...content];
  replace.forEach((r, i) => {
    const old = str(r.old);
    const where = replace.length > 1 ? `第 ${i + 1} 個 replace` : "replace";
    if (!old.trim()) return void errors.push(`${where}：old 是空的。`);
    const md = blocks.map((b) => jsonMarkdown(v, { type: "doc", content: [b] }));
    const full = md.join("\n\n");
    const at = full.indexOf(old);
    if (at < 0) return void errors.push(`${where}：${what}裡找不到「${old.length > 40 ? `${old.slice(0, 40)}…` : old}」。${what}可能在你讀過之後被改過；請重新 read，照讀到的 Markdown 原樣複製要換的文字。`);
    if (full.indexOf(old, at + 1) >= 0) return void errors.push(`${where}：「${old.slice(0, 40)}」出現不只一次，請多帶一點前後文，讓它只出現一次。`);
    // 找出碰到的區塊
    let pos = 0;
    let first = -1;
    let last = -1;
    md.forEach((m, k) => {
      const end = pos + m.length;
      if (first < 0 && at < end + 2) first = k;
      if (at + old.length > pos) last = k;
      pos = end + 2;
    });
    const start = md.slice(0, first).reduce((n, m) => n + m.length + 2, 0);
    const part = md.slice(first, last + 1).join("\n\n");
    const next = part.slice(0, at - start) + str(r.new) + part.slice(at - start + old.length);
    const made = cardContent(v, next, errors).json.content ?? [];
    blocks = [...blocks.slice(0, first), ...(next.trim() ? made : []), ...blocks.slice(last + 1)];
  });
  return blocks;
}

/** 把一段文字換成另一段：只重新產生碰到的區塊，其他區塊（和裡面的格式、連結）不動 */
export function editCard(s: Store, rec: Recorder, args: EditArgs) {
  const v = viewOf(s);
  const id = str(args.id);
  const frag = cardBody(s, id);
  if (!visibleCard(v, id) || !frag) throw notFound(id);
  const replace = Array.isArray(args.replace) ? args.replace : [];
  const append = str(args.append);
  const idea = typeof args.idea === "boolean" ? args.idea : undefined;
  if (!replace.length && !append.trim() && idea === undefined) throw new ToolError("要給 replace（把哪段換成哪段）、append（接在最後面的內容）或 idea（標成想法或拿掉）。");
  if (idea && v.snap.cards[id].ref) throw new ToolError("文獻不能標成想法。");
  tooMany(replace.length);
  const errors: string[] = [];
  const before = fragmentToJSON(frag);
  const blocks = replaceIn(v, before.content ?? [], replace, errors, "卡片");
  if (append.trim()) blocks.push(...(cardContent(v, append, errors).json.content ?? []));
  fail(errors);
  const json: JSONContent = { ...before, content: blocks.length ? blocks : [{ type: "paragraph" }] };
  const had = linksIn(before);
  const added = [...linksIn(json)].filter((x) => !had.has(x)).length;
  rec.touch(id);
  if (idea !== undefined) setIdea(s, [id], idea);
  if (!replace.length && !append.trim()) {
    rec.count("edits");
    return { id, name: cardName(v, id), idea };
  }
  s.transact(() => {
    writeBody(frag, json);
    s.cards.get(id)!.set("updatedAt", Date.now());
  });
  if (!rec.batch.cards.find((c) => c.id === id)?.body) rec.count("edits");
  rec.mark(id, { body: true });
  if (added) rec.count("links", added);
  return { id, name: viewOf(s).snap.cards[id]?.name || "未命名卡片", ...(added ? { linksAdded: added } : {}) };
}

// ---------- set_values ----------

export interface SetArgs {
  database?: string;
  rows?: { id?: string; values?: Record<string, unknown> }[];
}

export function setCells(s: Store, rec: Recorder, args: SetArgs) {
  const v = viewOf(s);
  const errors: string[] = [];
  const at = databaseOf(v, str(args.database), errors, "database");
  fail(errors);
  const { ref, db } = at!;
  const rows = Array.isArray(args.rows) ? args.rows : [];
  if (!rows.length) throw new ToolError("rows 是空的：至少要一列。");
  tooMany(rows.length);
  const refs = isRefsDb(ref.boardId, ref.dbId);
  const plan = rows.map((r, i) => {
    const id = str(r.id);
    const where = `第 ${i + 1} 列（id: ${id}）`;
    if (!visibleCard(v, id)) errors.push(`${where}：找不到這張卡片，可能已經刪除，或不給 AI 讀。`);
    else if (refs && !v.snap.cards[id].ref) errors.push(`${where}：不是文獻，不能放進文獻庫；要新增文獻請用 add_references。`);
    const entries = Object.entries(r.values ?? {});
    if (!entries.length) errors.push(`${where}：values 是空的。`);
    return { id, cells: entries.flatMap(([k, x]) => parseCell(v, db, k, x, errors, where) ?? []) };
  });
  fail(errors);

  const made = new Map<string, string>();
  let added = 0;
  for (const p of plan) {
    rec.touch(p.id);
    const item = putIn(s, ref, db, p.id);
    if (item) {
      added++;
      rec.row({ boardId: ref.boardId, itemId: item, cardId: p.id });
    }
    writeCells(s, rec, ref, db, p.id, p.cells, made);
  }
  return { database: dbName(db), cells: plan.reduce((n, p) => n + p.cells.length, 0), ...(added ? { rowsAdded: added } : {}), ...(made.size ? { optionsAdded: [...made.keys()].map((k) => k.split("\n")[1]) } : {}) };
}

// ---------- add_references ----------

export interface RefArgs {
  items?: { identifier?: string; id?: string }[];
}

const idKey = (c: Csl): string[] => {
  const out: string[] = [];
  if (c.DOI) out.push(`doi:${cleanDoi(c.DOI).toLowerCase()}`);
  const isbn = (c.ISBN ?? "").replace(/[^0-9Xx]/g, "").toUpperCase();
  if (isbn) out.push(`isbn:${isbn}`);
  const ax = /arXiv:(\S+)/i.exec(String(c.number ?? ""));
  if (ax) out.push(`arxiv:${ax[1].replace(/v\d+$/, "").toLowerCase()}`);
  return out;
};

const blank = (x: unknown) => x === undefined || x === null || x === "" || (Array.isArray(x) && !x.length);

export async function addReferences(s: Store, rec: () => Recorder, args: RefArgs, fetcher: Fetcher) {
  const v = viewOf(s);
  const items = Array.isArray(args.items) ? args.items : [];
  if (!items.length) throw new ToolError("items 是空的：至少要一個識別碼。");
  tooMany(items.length, MAX_REFS);
  const errors: string[] = [];
  const plan = items.map((it, i) => {
    const where = `第 ${i + 1} 項`;
    const ident = detectIdent(str(it.identifier));
    if (!ident || ident.kind === "url") errors.push(`${where}：「${str(it.identifier)}」不是 DOI、ISBN 或 arXiv 編號。Banyan 只收這三種，不收 AI 自己寫的書目。`);
    const id = it.id ? str(it.id) : null;
    if (id && (!visibleCard(v, id) || !v.snap.cards[id].ref)) errors.push(`${where}：找不到這篇文獻（id: ${id}），可能已經刪除、不是文獻，或不給 AI 讀。`);
    return { ident, id };
  });
  fail(errors);
  // 已經有的文獻：用識別碼對
  const have = new Map<string, string>();
  for (const c of Object.values(v.snap.cards)) if (c.ref && !v.h.cards.has(c.id)) for (const k of idKey(c.ref)) have.set(k, c.id);
  const found = await Promise.all(
    plan.map(async (p, i) => {
      try {
        return await lookup(p.ident!, fetcher);
      } catch (e) {
        errors.push(`第 ${i + 1} 項（${IDENT_NAMES[p.ident!.kind]} ${p.ident!.id}）：${e instanceof NotFound ? "查不到" : `查詢失敗（${e instanceof Error ? e.message : String(e)}）`}`);
        return null;
      }
    }),
  );
  fail(errors);

  // 查詢要時間：查完再看一次，這段時間文獻可能被刪掉了
  const now = viewOf(s);
  const r = rec();
  const added: { id: string; title: string }[] = [];
  const existing: { id: string; title: string }[] = [];
  const filled: { id: string; title: string; fields: string[] }[] = [];
  const fresh: Csl[] = [];
  plan.forEach((p, i) => {
    const csl = found[i]!;
    if (p.id) {
      if (!visibleCard(now, p.id)) throw notFound(p.id);
      const m = s.cards.get(p.id)!.get("ref") as Y.Map<unknown>;
      const fields = Object.entries(csl).filter(([k, x]) => k !== "citation-key" && !blank(x) && blank(m.get(k))).map(([k]) => k);
      if (!fields.length) return void filled.push({ id: p.id, title: cardName(now, p.id), fields });
      r.touch(p.id);
      s.transact(() => {
        for (const k of fields) m.set(k, k === "titles" ? cleanTitles(csl.titles!, (m.get("title") as string | undefined) ?? csl.title) : csl[k as keyof Csl]);
        s.cards.get(p.id!)!.set("updatedAt", Date.now());
      });
      r.mark(p.id, { ref: true });
      r.count("filled");
      filled.push({ id: p.id, title: cardName(viewOf(s), p.id), fields });
      return;
    }
    const dup = idKey(csl).map((k) => have.get(k)).find(Boolean);
    if (dup) return void existing.push({ id: dup, title: cardName(now, dup) });
    for (const k of idKey(csl)) have.set(k, "pending");
    fresh.push(csl);
  });
  if (fresh.length) {
    const ids = addRefs(s, fresh.map((csl) => ({ csl })));
    ids.forEach((id, i) => {
      r.created(id);
      r.count("refs");
      added.push({ id, title: fresh[i].title || "未命名文獻" });
    });
  }
  return {
    ...(added.length ? { added } : {}),
    ...(filled.length ? { filled: filled.map((f) => ({ ...f, note: f.fields.length ? `補了 ${f.fields.join("、")}` : "沒有空的欄位可以補" })) } : {}),
    ...(existing.length ? { alreadyInLibrary: existing } : {}),
  };
}

