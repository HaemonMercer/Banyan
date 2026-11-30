import { plainLines } from "../journal/dayBoards";
import { collectDocLinks } from "../desk/docLinks";

/**
 * 全 App 的搜尋（Alt＋F，參考 Notion 的 Search）：名稱與內容。
 *
 * - 名稱：頁面、日記（日期與顯示的標題）、Desk 檔案、Dock 文件。
 * - 內容：讀得到的文字（本機模式是全部；登入 Vault 時是讀進來的文件與索引的摘要）。
 *   登入 Vault 時另外問 Vault 的全文搜尋（`drawer/vault.ts` 的 `searchVault`），合在一起（`mergeHits`）。
 *
 * 純函式；畫面在 `SearchDialog.tsx`。
 */

export type SearchTarget =
  | { kind: "page"; name: string }
  | { kind: "day"; date: string }
  | { kind: "dayboard"; date: string }
  | { kind: "file"; name: string }
  | { kind: "doc"; file: string; doc: string };

export interface SearchHit {
  /** 去掉重複用的鍵 */
  key: string;
  target: SearchTarget;
  title: string;
  /** 內容裡找到的那一段（名稱相符的是空的） */
  snippet: string;
  /** 名稱相符比內容相符排前面 */
  byName: boolean;
}

export interface SearchSources {
  journals: Record<string, string>;
  pages: Record<string, string>;
  /** Desk 檔案（JSON） */
  files: Record<string, string>;
  /** 有內容的頁面、日記、Desk 檔案名稱（還沒讀進來的也在這裡） */
  pageNames: Iterable<string>;
  dayNames: Iterable<string>;
  fileNames: Iterable<string>;
  dayTitle: (date: string) => string;
}

export const hitKey = (t: SearchTarget): string =>
  t.kind === "doc" ? `doc:${t.file}/${t.doc}` : t.kind === "page" ? `page:${t.name.toLowerCase()}` : t.kind === "file" ? `file:${t.name}` : `${t.kind}:${t.date}`;

const SNIPPET = 90;

/** 內容裡第一個出現的地方，前後留一點字（純文字） */
export function snippetOf(text: string, q: string): string | null {
  const flat = plainLines(text).join(" ");
  const i = flat.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return null;
  const start = Math.max(0, i - 30);
  const out = flat.slice(start, start + SNIPPET);
  return (start > 0 ? "…" : "") + out + (start + SNIPPET < flat.length ? "…" : "");
}

/** 在這台讀得到的東西裡找 */
export function localSearch(query: string, src: SearchSources, limit = 50): SearchHit[] {
  const q = query.trim();
  if (!q) return [];
  const lq = q.toLowerCase();
  const out: SearchHit[] = [];
  const seen = new Set<string>();
  const add = (h: Omit<SearchHit, "key">) => {
    const key = hitKey(h.target);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ ...h, key });
  };
  // 名稱
  for (const n of src.pageNames) if (n.toLowerCase().includes(lq)) add({ target: { kind: "page", name: n }, title: n, snippet: "", byName: true });
  for (const d of src.dayNames) {
    const t = src.dayTitle(d);
    if (d.includes(lq) || t.toLowerCase().includes(lq)) add({ target: { kind: "day", date: d }, title: t, snippet: "", byName: true });
  }
  for (const f of src.fileNames) if (f.toLowerCase().includes(lq)) add({ target: { kind: "file", name: f }, title: f, snippet: "", byName: true });
  const docs = collectDocLinks(Object.keys(src.files), src.files);
  for (const l of docs) if (l.title.toLowerCase().includes(lq)) add({ target: { kind: "doc", file: l.file, doc: l.id }, title: `${l.file} / ${l.title}`, snippet: "", byName: true });
  // 內容
  for (const [k, c] of Object.entries(src.pages)) {
    const s = c && snippetOf(c, q);
    if (s) add({ target: { kind: "page", name: k }, title: k, snippet: s, byName: false });
  }
  for (const [d, c] of Object.entries(src.journals).sort(([a], [b]) => b.localeCompare(a))) {
    const s = c && snippetOf(c, q);
    if (s) add({ target: { kind: "day", date: d }, title: src.dayTitle(d), snippet: s, byName: false });
  }
  for (const l of docs) {
    if (l.kind !== "note" && l.kind !== "word" && l.kind !== "slides") continue;
    const content = docContent(src.files[l.file], l.id);
    const s = content && snippetOf(content, q);
    if (s) add({ target: { kind: "doc", file: l.file, doc: l.id }, title: `${l.file} / ${l.title}`, snippet: s, byName: false });
  }
  return sortHits(out).slice(0, limit);
}

function docContent(json: string | undefined, id: string): string {
  try {
    const docs = (JSON.parse(json || "{}") as { docs?: { id?: unknown; content?: unknown }[] }).docs ?? [];
    const d = docs.find((x) => x.id === id);
    return typeof d?.content === "string" ? d.content : "";
  } catch {
    return "";
  }
}

const sortHits = (hits: SearchHit[]) => [...hits].sort((a, b) => Number(b.byName) - Number(a.byName));

/** Vault 全文搜尋的一筆 → 搜尋結果（Drawer 的紀錄不算，Drawer 有自己的搜尋） */
export function vaultHit(h: { kind: string; id: string; snippet: string }, dayTitle: (d: string) => string): SearchHit | null {
  const snippet = h.snippet.replace(/\s+/g, " ").trim();
  let target: SearchTarget;
  let title: string;
  if (h.kind === "journals") [target, title] = [{ kind: "day", date: h.id }, dayTitle(h.id)];
  else if (h.kind === "pages") [target, title] = [{ kind: "page", name: h.id }, h.id];
  else if (h.kind === "dayboards") [target, title] = [{ kind: "dayboard", date: h.id }, `${dayTitle(h.id)} whiteboard`];
  else if (h.kind === "desk") [target, title] = [{ kind: "file", name: h.id }, h.id];
  else return null;
  return { key: hitKey(target), target, title, snippet, byName: false };
}

/** 這台找到的在前（名稱相符的最前面），Vault 另外找到的接在後面；同一份只留一次 */
export function mergeHits(local: SearchHit[], remote: SearchHit[]): SearchHit[] {
  const seen = new Set(local.map((h) => h.key));
  return [...local, ...remote.filter((h) => !seen.has(h.key) && seen.add(h.key))];
}
