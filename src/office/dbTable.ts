// 資料庫放進 Word、PowerPoint（Design/office-spec.md「資料庫放進 Word 和 PowerPoint」）：
// 從資料庫和正在顯示的檢視算出一個「表格」，Word 和 PowerPoint 各自寫成檔案的表格。也放進系統剪貼簿。
import type { JSONContent } from "@tiptap/core";
import { computedCards } from "../store/compute";
import { arrange, calc, calcLabel, calcOf, dateProp, dayValue, endProp, formatDay, homeOf, propOf, rowsOf, textOf, valueOf, visibleProps } from "../store/database";
import type { Snapshot } from "../store/doc";
import type { Calc, Card, DatabaseItem, DbView, PropDef } from "../store/model";
import { effType } from "../store/compute";
import { formatNum } from "../ui/database/linked";

export interface DbCell {
  text: string;
  /** 網址：連結 */
  href?: string;
}
export type DbRow = { kind: "group"; text: string } | { kind: "row"; cells: DbCell[] } | { kind: "total"; cells: DbCell[] };
export interface DbTable {
  /** 資料庫的名稱 */
  title: string;
  head: string[];
  /** 數字靠右 */
  right: boolean[];
  /** 每一欄大約要多寬（字數，中文算 1、英數算 0.55） */
  widths: number[];
  rows: DbRow[];
}
/** 放進去的東西：表格，或圖表檢視的圖片 */
/** 放進 Office 的資料庫；src 是來源（同步的表格記住它，見 syncTable.ts） */
export type DbThing = { kind: "table"; table: DbTable; src?: DbSrc } | { kind: "image"; title: string; blob: Promise<Blob | null> };
export interface DbSrc {
  board: string;
  db: string;
  view: string;
  viewName: string;
}

/** 一段字大約多寬 */
export const textWidth = (s: string) => [...s].reduce((n, c) => n + (c.charCodeAt(0) < 0x2e80 ? 0.55 : 1), 0);

const CHECK = (v: boolean) => (v ? "☑" : "☐");

function calcText(p: PropDef, c: Calc | undefined): string {
  if (!c) return "";
  switch (c.t) {
    case "empty":
      return "";
    case "err":
      return c.v;
    case "bool":
      return CHECK(c.v);
    case "date":
      return formatDay(c.v, p);
    case "range":
      return c.a === c.b ? formatDay(c.a, p) : `${formatDay(c.a, p)} – ${formatDay(c.b, p)}`;
    case "text":
      return c.v;
    case "num":
      return c.pct ? `${Math.round(c.v * 100)}%` : formatNum(c.v, p.numFormat);
    case "list": {
      const tp = c.prop;
      return c.values
        .map((v) => (!tp || tp.type === "relation" ? "" : tp.type === "select" || tp.type === "multi" ? (tp.options.find((o) => o.id === v)?.name ?? "") : tp.type === "date" || tp.type === "created" || tp.type === "updated" ? formatDay(String(v), tp) : String(v)))
        .filter(Boolean)
        .join("、");
    }
  }
}

/** 一格的字：和白板上看到的一樣，只是單選、多選只有字 */
export function cellOf(snap: Snapshot, p: PropDef, card: Card | undefined): DbCell {
  if (p.type === "rollup" || p.type === "formula") {
    const c = card?.calc?.[p.id];
    // 列出關係的名稱：用卡片名稱
    if (c?.t === "list" && (!c.prop || c.prop.type === "relation")) return { text: c.values.map((id) => snap.cards[String(id)]?.name || "未命名卡片").join("、") };
    return { text: calcText(p, c) };
  }
  if (p.ref === "attach") {
    const v = valueOf(card, p);
    return { text: v === "pdf" ? "PDF" : v ? "有" : "" };
  }
  const v = valueOf(card, p);
  if (p.type === "check") return { text: CHECK(v === true) };
  if (v === undefined) return { text: "" };
  if (p.type === "relation") return { text: (v as string[]).map((id) => snap.cards[id]?.name || "未命名卡片").join("、") };
  if (p.type === "date" || p.type === "created" || p.type === "updated") return { text: formatDay(String(v), p) };
  if (p.type === "url") return { text: String(v), ...(/^(https?|mailto):/i.test(String(v)) && { href: String(v) }) };
  if (p.type === "number" && typeof v === "number") return { text: p.numFormat ? formatNum(v, p.numFormat) : String(v) };
  return { text: textOf(v, p) };
}

const isNumeric = (p: PropDef) => p.type === "number" || ((p.type === "rollup" || p.type === "formula") && effType(p) === "number");

/** 這個檢視放進檔案的欄：名稱、日期（日曆和時間軸）、顯示的屬性 */
function columnsOf(db: DatabaseItem, view: DbView): PropDef[] {
  const shown = visibleProps(db, view);
  if (view.kind !== "calendar" && view.kind !== "timeline") return shown;
  const dates = [dateProp(db, view), view.kind === "timeline" ? endProp(db, view) : undefined].filter((p): p is PropDef => !!p);
  return [...dates, ...shown.filter((p) => !dates.includes(p))];
}

/** 資料庫照這個檢視變成表格：欄、篩選、排序、分組、計算（搜尋不算） */
export function dbTable(snap: Snapshot, boardId: string, db: DatabaseItem, view: DbView): DbTable {
  const home = homeOf(boardId, db);
  const cards = computedCards(snap, home);
  const rows = rowsOf(snap.items[home.boardId] ?? {}, home.dbId);
  let lanes = arrange(db, view, rows, cards);
  // 日曆、時間軸：照日期排
  const dp = view.kind === "calendar" || view.kind === "timeline" ? dateProp(db, view) : undefined;
  if (dp) lanes = lanes.map((l) => ({ ...l, rows: [...l.rows].sort((a, b) => (dayValue(cards[a.cardId], dp) ?? "￿").localeCompare(dayValue(cards[b.cardId], dp) ?? "￿")) }));
  const cols = columnsOf(db, view);
  const head = ["名稱", ...cols.map((p) => p.name || "未命名")];
  const out: DbRow[] = [];
  const grouped = lanes.length > 1 || !!lanes[0]?.key;
  for (const l of lanes) {
    if (!l.rows.length) continue;
    if (grouped) out.push({ kind: "group", text: `${l.label || "未命名"}（${l.rows.length}）` });
    for (const r of l.rows) {
      const c = cards[r.cardId];
      out.push({ kind: "row", cells: [{ text: c?.name || "未命名卡片" }, ...cols.map((p) => cellOf(snap, p, c))] });
    }
  }
  // 底下的計算：最後一列，第一格寫計算的名稱；每種檢視都帶，分組時只有總計（spec「計算列與資訊列」）
  {
    const list = lanes.flatMap((l) => l.rows).map((r) => cards[r.cardId]).filter((c): c is Card => !!c);
    const at = (id: string, p: PropDef | undefined) => calcOf(view, id, p, p ? effType(p) : "name");
    const kinds = [at("name", undefined), ...cols.map((p) => at(p.id, propOf(db, p.id)))];
    const label = (i: number) => {
      const k = kinds[i]!;
      return calcLabel(k.kind, i ? propOf(db, cols[i - 1].id) : undefined, k.opt);
    };
    if (kinds.some(Boolean)) {
      const first = kinds[0] ? `${label(0)} ${calc(kinds[0].kind, undefined, list)}` : label(kinds.findIndex(Boolean));
      out.push({ kind: "total", cells: [{ text: first }, ...cols.map((p, i) => ({ text: kinds[i + 1] ? calc(kinds[i + 1]!.kind, propOf(db, p.id), list, kinds[i + 1]!.opt) : "" }))] });
    }
  }
  const widths = head.map((h, i) => Math.min(30, Math.max(textWidth(h), ...out.map((r) => (r.kind === "group" ? 0 : textWidth(r.cells[i]?.text ?? ""))), i === 0 ? 4 : 2)));
  return { title: db.title || "未命名資料庫", head, right: [false, ...cols.map(isNumeric)], widths, rows: out };
}

// ---------- 系統剪貼簿 ----------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const tsvCell = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** 用 Tab 分隔的文字：貼到 Numbers、Excel 也是表格 */
export function tsvOf(t: DbTable): string {
  const line = (cells: string[]) => cells.map(tsvCell).join("\t");
  return [line(t.head), ...t.rows.map((r) => line(r.kind === "group" ? [r.text] : r.cells.map((c) => c.text)))].join("\n");
}
/** HTML 表格 */
export function htmlOf(t: DbTable): string {
  const n = t.head.length;
  const td = (c: DbCell, i: number, tag = "td") => `<${tag}${t.right[i] ? ' style="text-align:right"' : ""}>${c.href ? `<a href="${esc(c.href)}">${esc(c.text)}</a>` : esc(c.text)}</${tag}>`;
  const rows = t.rows.map((r) => (r.kind === "group" ? `<tr><td colspan="${n}"><b>${esc(r.text)}</b></td></tr>` : `<tr>${r.cells.map((c, i) => (r.kind === "total" ? td({ text: c.text }, i).replace(/>(.*)<\/td>$/, "><b>$1</b></td>") : td(c, i))).join("")}</tr>`));
  return `<table><thead><tr>${t.head.map((h, i) => td({ text: h }, i, "th")).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

// ---------- 複製的資料庫：複製當下的樣子 ----------

/** 一起複製的東西，照白板上的順序：資料庫是表格（或圖表的圖片），卡片是內文 */
export type ClipPart = { kind: "db"; thing: DbThing } | { kind: "card"; name: string; blocks(level: number): JSONContent[] };

interface DbClip {
  mark: string;
  parts: ClipPart[];
}
let clip: DbClip | null = null;

const partHtml = (x: ClipPart) => (x.kind === "card" ? `<p>${esc(x.name)}</p>` : x.thing.kind === "table" ? htmlOf(x.thing.table) : `<p>${esc(x.thing.title)}</p>`);
const partText = (x: ClipPart) => (x.kind === "card" ? x.name : x.thing.kind === "table" ? tsvOf(x.thing.table) : x.thing.title);

/** 複製有資料庫的選取：記下複製當下的樣子，系統剪貼簿放 HTML 表格和 Tab 分隔的文字 */
export function copyDb(parts: ClipPart[]) {
  const mark = `banyan:db:${crypto.randomUUID()}`;
  clip = { mark, parts };
  const html = `<div data-banyan-db="${esc(mark)}">${parts.map(partHtml).join("")}</div>`;
  const text = parts.map(partText).join("\n\n");
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write)
    void navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]).catch(() => navigator.clipboard?.writeText(text).catch(() => {}));
  else void navigator.clipboard?.writeText(text).catch(() => {});
  return mark;
}
/** 複製了別的東西：資料庫不再是剪貼簿裡的 */
export const dropDbClip = () => void (clip = null);
/** 系統剪貼簿裡是不是剛複製的資料庫 */
export function dbClipIn(data: DataTransfer | null): ClipPart[] | null {
  const html = data?.getData("text/html") ?? "";
  return clip && html.includes(clip.mark) ? clip.parts : null;
}
/** 沒有系統剪貼簿可以看的時候（PowerPoint 沒在打字時按 ⌘V） */
export const dbClipNow = (): ClipPart[] | null => clip?.parts ?? null;
/** 這個記號是不是資料庫 */
export const isDbMark = (data: DataTransfer | null) => !!clip && (data?.getData("text/html") ?? "").includes(clip.mark);
