// 模板（spec「模板」）：templates 是 Y.Map<模板 id, Y.Map{ kind, name, createdAt, updatedAt, body?, page?, data? }>。
// 卡片、文件的內容在 body（Yjs，可以直接用編輯器改）；白板的在 data（JSON，見 BoardTemplate）。
import type { JSONContent } from "@tiptap/core";
import * as Y from "yjs";
import { flatten, toChapters } from "../editor/chapters";
import { docSchema, fragmentFromJSON, fragmentToJSON, mediaIds } from "../editor/markdown";
import { addItem, addMindNode, createBoard, createBoardIn, createCard, itemsOf, touchBoard, uid, updateItem } from "./actions";
import { PROP_KEY, Store } from "./doc";
import type { Color, PropDef, PropValue, Template } from "./model";
import { toPage, type PageSetup } from "./paper";
import { captureBoard, captureCard, captureDoc, decodeItem, isEmpty, type DocData, type ItemData, type Kind } from "./versions";

/** 白板模板的內容；裡面的 id 套用時全部換新的 */
export interface BoardTemplate {
  /** 原本的白板 id：同一個白板裡的連結資料庫會用到 */
  self: string;
  items: Record<string, ItemData>;
  /** 文獻不在這裡：放的是同一篇 */
  cards: Record<string, { body: JSONContent; idea?: true; props: Record<string, PropValue> }>;
  docs: Record<string, DocData>;
}

/** 拿來套用的內容：自己的或內建的 */
export interface TemplateData {
  kind: Kind;
  name: string;
  body?: JSONContent;
  page?: PageSetup;
  data?: BoardTemplate;
}

// ---------- 日期 ----------

export const today = (d = new Date()) => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
const withDate = <T,>(v: T): T => JSON.parse(JSON.stringify(v).replace(/\{\{日期\}\}/g, today())) as T;

// ---------- 存 ----------

type Props = { $map: Record<string, Omit<PropDef, "id">> };
const propsOf = (it: ItemData) => (it.type === "database" && !it.source ? Object.keys((it.props as Props | undefined)?.$map ?? {}) : []);

function boardTemplate(s: Store, id: string): BoardTemplate | null {
  const b = captureBoard(s, id);
  if (!b) return null;
  const out: BoardTemplate = { self: id, items: {}, cards: {}, docs: {} };
  for (const [k, it] of Object.entries(b.items)) {
    const src = it.source as { boardId: string; dbId: string } | undefined;
    if (it.type === "board" || (src && (src.boardId !== id || !(src.dbId in b.items)))) continue;
    if (it.type === "edge" && ![it.from, it.to].every((e) => b.items[e as string] && b.items[e as string].type !== "board")) continue;
    out.items[k] = it;
  }
  for (const [k, it] of Object.entries(out.items)) if (it.type === "edge" && !(out.items[it.from as string] && out.items[it.to as string])) delete out.items[k];
  // 只帶這個白板上的資料庫的值
  const props = new Set(Object.values(out.items).flatMap(propsOf));
  for (const it of Object.values(out.items)) {
    if (it.type === "card" && !out.cards[it.cardId as string]) {
      const c = captureCard(s, it.cardId as string);
      if (c && !c.ref) out.cards[it.cardId as string] = { body: c.body, ...(c.idea && { idea: true as const }), props: Object.fromEntries(Object.entries(c.props).filter(([p]) => props.has(p))) };
    } else if (it.type === "doc") {
      const d = captureDoc(s, it.docId as string);
      if (d) out.docs[it.docId as string] = d;
    }
  }
  // 雙向關係的另一邊在別的白板：變成單向的
  for (const it of Object.values(out.items))
    if (it.type === "database" && !it.source) for (const p of Object.values((it.props as Props).$map)) if (p.twin && !props.has(p.twin)) delete p.twin;
  return out;
}

/** 這個東西存成模板的內容；沒有東西可以存是 null */
export function templateOf(s: Store, kind: Kind, id: string): TemplateData | null {
  if (kind === "board") {
    const data = boardTemplate(s, id);
    return data && Object.keys(data.items).length ? { kind, name: "", data } : null;
  }
  const d = kind === "card" ? captureCard(s, id) : captureDoc(s, id);
  // 文獻只存筆記；文件只有名稱不算有內容
  if (!d || isEmpty(kind, { ...d, ref: undefined, title: "" } as typeof d)) return null;
  return { kind, name: "", body: d.body, ...(kind === "doc" && { page: (d as DocData).page }) };
}

/** 白板上有子白板或連到別處的資料庫：不會存進去 */
export function leftOut(s: Store, boardId: string): { boards: boolean; links: boolean } {
  let boards = false;
  let links = false;
  itemsOf(s, boardId)?.forEach((m) => {
    if (m.get("type") === "board") boards = true;
    const src = m.get("source") as { boardId: string } | undefined;
    if (m.get("type") === "database" && src && src.boardId !== boardId) links = true;
  });
  return { boards, links };
}

/** 存成模板；replace 是要取代的那一個。回傳模板的 id */
export function saveTemplate(s: Store, t: TemplateData, name: string, replace?: string): string {
  const id = replace ?? uid();
  s.transact(() => {
    let m = s.templates.get(id);
    if (!m) {
      m = new Y.Map<unknown>();
      m.set("createdAt", Date.now());
      s.templates.set(id, m);
    }
    m.set("kind", t.kind);
    m.set("name", name.trim());
    m.set("updatedAt", Date.now());
    if (t.body) m.set("body", fragmentFromJSON(t.body, t.kind === "doc" ? docSchema : undefined));
    if (t.page) m.set("page", t.page);
    if (t.data) m.set("data", JSON.stringify(t.data));
  });
  return id;
}

export function renameTemplate(s: Store, id: string, name: string) {
  const n = name.trim();
  if (n) s.transact(() => s.templates.get(id)?.set("name", n));
}

export function deleteTemplate(s: Store, id: string) {
  s.transact(() => s.templates.delete(id));
}

export function templateBody(s: Store, id: string): Y.XmlFragment | undefined {
  const b = s.templates.get(id)?.get("body");
  return b instanceof Y.XmlFragment ? b : undefined;
}

/** 同種類、同名的模板 */
export const sameName = (s: Store, kind: Kind, name: string): Template | undefined =>
  Object.values(s.getSnapshot().templates).find((t) => t.kind === kind && t.name === name.trim());

/** 模板的內容：內建的或自己的 */
export function readTemplate(s: Store, id: string): TemplateData | null {
  const own = BUILTIN_IDS.has(id) ? builtins().find((b) => b.id === id) : null;
  if (own) return own;
  const m = s.templates.get(id);
  if (!m) return null;
  const body = templateBody(s, id);
  const data = m.get("data");
  return {
    kind: m.get("kind") as Kind,
    name: (m.get("name") as string) ?? "",
    ...(body && { body: fragmentToJSON(body) }),
    ...(m.has("page") && { page: toPage(m.get("page")) }),
    ...(typeof data === "string" && { data: JSON.parse(data) as BoardTemplate }),
  };
}

/** 模板裡用到的媒體 */
export function templateMedia(m: Y.Map<unknown>): string[] {
  const body = m.get("body");
  if (body instanceof Y.XmlFragment) return mediaIds(body);
  const data = m.get("data");
  if (typeof data !== "string") return [];
  // 白板上的圖片和內文的圖片，欄位都叫 media
  return [...new Set([...data.matchAll(/"media":"([^"]+)"/g)].map((x) => x[1]))];
}

// ---------- 套用 ----------

/** 卡片、文件的內容，日期換好 */
export const filled = (t: TemplateData): JSONContent[] => withDate(t.body?.content ?? []);

/** 拿掉章節：插進卡片或文件中間用 */
export const plain = (content: JSONContent[]) => flatten(content);

export function applyCard(s: Store, t: TemplateData, opts: { idea?: boolean } = {}): string {
  const id = uid();
  s.transact(() => putCard(s, id, { type: "doc", content: filled(t) }, opts.idea));
  return id;
}

function putCard(s: Store, id: string, body: JSONContent, idea?: boolean, props: Record<string, PropValue> = {}) {
  const m = new Y.Map<unknown>();
  m.set("body", fragmentFromJSON(body));
  m.set("createdAt", Date.now());
  m.set("updatedAt", Date.now());
  if (idea) m.set("idea", true);
  for (const [p, v] of Object.entries(props)) m.set(PROP_KEY + p, v);
  s.cards.set(id, m);
}

export function applyDoc(s: Store, t: TemplateData, boardId: string, box: { x: number; y: number; w: number; h: number | null }): string {
  let item = "";
  s.transact(() => {
    const docId = uid();
    putDoc(s, docId, { title: "", body: { type: "doc", content: toChapters(filled(t)) }, page: toPage(t.page), createdAt: 0 });
    item = addItem(s, boardId, { type: "doc", docId, ...box }).id;
  });
  return item;
}

function putDoc(s: Store, id: string, d: DocData) {
  const m = new Y.Map<unknown>();
  m.set("body", fragmentFromJSON(d.body, docSchema));
  if (d.title) m.set("title", d.title);
  m.set("page", d.page);
  m.set("createdAt", Date.now());
  m.set("updatedAt", Date.now());
  s.docs.set(id, m);
}

const mapKeys = (v: unknown) => Object.keys((v as { $map?: object } | undefined)?.$map ?? {});

/** 裡面的 id 全部換成新的；外面的（連到別張卡片、媒體）不動 */
function renewed(t: BoardTemplate): BoardTemplate {
  const ids = new Map<string, string>();
  const add = (list: string[]) => list.forEach((k) => ids.set(k, uid()));
  add([t.self, ...Object.keys(t.items), ...Object.keys(t.cards), ...Object.keys(t.docs)]);
  for (const it of Object.values(t.items)) {
    if (it.type === "database") add([...propsOf(it), ...mapKeys(it.views)]);
    if (it.type === "table") add([...mapKeys(it.cols), ...mapKeys(it.rows)]);
  }
  return JSON.parse(JSON.stringify(t).replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (k) => ids.get(k) ?? k)) as BoardTemplate;
}

/** 套用白板模板：新的白板，名稱是模板的名稱。回傳白板的 id */
export function applyBoard(s: Store, t: TemplateData, opts: { parent?: string | null; at?: { x: number; y: number } } = {}): string {
  let id = "";
  const d = renewed(withDate(t.data!));
  s.transact(() => {
    id = createBoardIn(s, t.name, opts).id;
    for (const [cid, c] of Object.entries(d.cards)) putCard(s, cid, c.body, c.idea, c.props);
    for (const [did, doc] of Object.entries(d.docs)) putDoc(s, did, doc);
    const items = itemsOf(s, id)!;
    const ok = (it: ItemData) => (it.type === "card" ? s.cards.has(it.cardId as string) : it.type !== "doc" || s.docs.has(it.docId as string));
    const edges = Object.entries(d.items).filter(([, it]) => it.type === "edge");
    for (const [k, it] of Object.entries(d.items)) {
      if (it.type === "edge" || !ok(it)) continue;
      const src = it.source as { boardId: string; dbId: string } | undefined;
      // 同一個白板裡的連結：換成新的白板
      items.set(k, decodeItem(src ? { ...it, source: { ...src, boardId: id } } : it));
    }
    // 關係連到同一個白板裡的資料庫
    items.forEach((m) => {
      const props = m.get("type") === "database" && !m.get("source") ? (m.get("props") as Y.Map<PropDef>) : null;
      props?.forEach((p, pid) => p.target?.boardId === d.self && props.set(pid, { ...p, target: { ...p.target, boardId: id } }));
      if (m.get("mindParent") && !items.has(m.get("mindParent") as string)) m.delete("mindParent");
    });
    for (const [k, e] of edges) if (items.has(e.from as string) && items.has(e.to as string)) items.set(k, decodeItem(e));
    touchBoard(s, id);
  });
  return id;
}

// ---------- 內建 ----------

export interface Builtin extends TemplateData {
  id: string;
}
const BUILTIN_IDS = new Set(["meeting", "reading", "daily", "thesis", "report", "brainstorm", "project", "compare"].map((x) => `builtin:${x}`));
export const isBuiltin = (id: string) => BUILTIN_IDS.has(id);

const line = (text: string): JSONContent => ({ type: "paragraph", ...(text && { content: [{ type: "text", text }] }) });
const h = (level: number, text: string): JSONContent => ({ type: "heading", attrs: { level }, content: [{ type: "text", text }] });
const bullet = (): JSONContent => ({ type: "bulletList", content: [{ type: "listItem", content: [line("")] }] });
const todo = (): JSONContent => ({ type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [line("")] }] });
const quote = (): JSONContent => ({ type: "blockquote", content: [line("")] });
const card = (id: string, name: string, content: JSONContent[]): Builtin => ({ id: `builtin:${id}`, kind: "card", name, body: { type: "doc", content } });
const chapters = (id: string, name: string, titles: string[]): Builtin => ({
  id: `builtin:${id}`,
  kind: "doc",
  name,
  page: toPage(undefined),
  body: { type: "doc", content: toChapters(titles.flatMap((t) => [h(1, t), line("")])) },
});

/** 白板的用一般的動作畫在暫時的資料上，再存成模板 */
function board(id: string, name: string, draw: (s: Store, b: string) => void): Builtin {
  const s = new Store();
  const b = createBoard(s, name);
  draw(s, b);
  return { id: `builtin:${id}`, kind: "board", name, data: boardTemplate(s, b)! };
}
const section = (s: Store, b: string, title: string, color: Color, x: number, w: number, hh: number) => addItem(s, b, { type: "section", title, color, x, y: 0, w, h: hh });

let made: Builtin[] | null = null;
export function builtins(): Builtin[] {
  return (made ??= [
    card("meeting", "會議紀錄", [h(1, "會議紀錄"), line("{{日期}}"), h(2, "出席"), line(""), h(2, "討論"), bullet(), h(2, "待辦"), todo()]),
    card("reading", "讀書筆記", [h(1, "讀書筆記"), h(2, "重點"), bullet(), h(2, "引文"), quote(), h(2, "想法"), line("")]),
    card("daily", "每日筆記", [h(1, "{{日期}}"), h(2, "今天"), todo(), h(2, "記下來的事"), line("")]),
    chapters("thesis", "論文", ["摘要", "第一章 緒論", "第二章 文獻回顧", "第三章 研究方法", "第四章 結果", "第五章 討論", "第六章 結論"]),
    chapters("report", "報告", ["摘要", "背景", "內容", "結論"]),
    board("brainstorm", "腦力激盪", (s, b) => {
      const root = addItem(s, b, { type: "node", text: "主題", x: 0, y: 0, w: 120, h: null, mindLayout: "both" }).id;
      for (let i = 0; i < 6; i++) updateItem(s, b, addMindNode(s, b, { parent: root, side: i % 2 ? "left" : "right" }), { text: `想法 ${i + 1}` });
    }),
    board("project", "專案", (s, b) => {
      const at = (["目標", "待辦", "進行中", "完成"] as const).map((t, i) => {
        section(s, b, t, (["purple", "gray", "blue", "green"] as const)[i], i * 360, 340, 560);
        return i * 360 + 16;
      });
      const put = (x: number, y: number, md: string) => addItem(s, b, { type: "card", cardId: createCard(s, md), x, y, w: 308, h: null });
      put(at[0], 50, "# 這個專案要完成什麼\n\n一句話說清楚，什麼時候算完成。");
      put(at[1], 50, "# 第一件事\n\n誰做、什麼時候要。");
      put(at[1], 210, "# 第二件事");
      put(at[2], 50, "# 正在做的事\n\n卡住的地方寫在這裡。");
    }),
    board("compare", "比較", (s, b) => {
      section(s, b, "方案一", "blue", 0, 420, 480);
      section(s, b, "方案二", "orange", 460, 420, 480);
      for (const x of [20, 480]) {
        addItem(s, b, { type: "text", text: "**優點**", x, y: 60, w: 380, h: null });
        addItem(s, b, { type: "text", text: "**缺點**", x, y: 260, w: 380, h: null });
      }
    }),
  ]);
}

/** 縮圖用的物件：套用在暫時的資料上；文獻這種外面的卡片畫成空白的框 */
export function boardShape(t: TemplateData) {
  const s = new Store();
  for (const it of Object.values(t.data!.items)) if (it.type === "card" && !(it.cardId as string in t.data!.cards)) s.cards.set(it.cardId as string, cardShell());
  const id = applyBoard(s, t);
  const items = s.getSnapshot().items[id];
  s.doc.destroy();
  return items;
}
const cardShell = () => {
  const m = new Y.Map<unknown>();
  m.set("body", new Y.XmlFragment());
  return m;
};
