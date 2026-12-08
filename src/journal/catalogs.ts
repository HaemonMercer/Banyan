import { call, hasBackend } from "../shell/backend";
import { localDeskStore } from "../desk/store";
import { boardData, newId, parseBoard, serializeBoard, type Board, type Section } from "../desk/board";
import { parseItemBoard, sectionsWhere, type FiledSection, type ItemBoard } from "../drawer/itemBoards";
import type { DocStore } from "./useJournals";

/**
 * Catalog（日記白板的 Catalog 區段歸到的分類，像文獻區段，只是歸到自己取名的 Catalog、不是 Drawer 的條目）。
 *
 * - 每天白板上的區段可以歸到一個 Catalog（`Section.catalog`＝Catalog 的 id）：Insert ▾ → Catalog section，或區段右鍵 File under a catalog…。
 * - 一個 Catalog 一張白板，存在 `journals/catalogs/<id>.json`（Rust `catalog_board_list`／`read`／`write`），
 *   只有前端時存在 localStorage（`banyan.catalogBoard.<id>`）。內容是 `{ name, …白板, filed }`：和 Drawer 條目的白板同一種格式
 *   （`drawer/itemBoards.ts`）多了名稱，所以自動放卡片、刪卡片的規則（`fileSections`、`removedSources`）直接共用。
 *   用 id 當鍵：改名只改 name，不用改寫每天的白板。和 Vault／Station 同步（文件種類 `catalogboards`，`OPT_IN_KINDS`）。
 * - Card Library 的 Catalogs 頁列出所有 Catalog（`CatalogsPage.tsx`），點了打開它的白板（App 的畫面 `{ kind: "cards", catalog }`）。
 */

export interface Catalog {
  id: string;
  name: string;
}

/** 日記的白板能用 Catalog 區段（`Whiteboard` 的 `catalogs`；App 給）：所有 Catalog、新增一個（回傳 id） */
export interface CatalogHost {
  list: Catalog[];
  /** 清單讀好了（還沒讀好時找不到的 Catalog 不算刪掉） */
  ready: boolean;
  create: (name: string) => string;
}

export function defaultCatalogBoardStore(): DocStore {
  return hasBackend()
    ? {
        list: () => call<string[]>("catalog_board_list"),
        read: (id) => call<string>("catalog_board_read", { id }),
        write: (id, content) => call<void>("catalog_board_write", { id, content }),
      }
    : localDeskStore(window.localStorage, "banyan.catalogBoard.");
}

/** 記住畫面位置用的名稱（和 Desk 檔案共用 `desk/store.ts` 的 camera，加前綴才不會撞名） */
export const catalogBoardName = (id: string) => `catalog:${id}`;

export const UNTITLED_CATALOG = "Untitled catalog";

/** 名稱整理：去掉頭尾空白、連續空白變一個、最多 80 字 */
export const cleanCatalogName = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 80);

/* ─── 打開 Catalog 的白板（區段上框的標籤；App 換成畫面） ─── */

export const CATALOG_EVENT = "banyan:open-catalog";

export function openCatalog(id: string): void {
  window.dispatchEvent(new CustomEvent(CATALOG_EVENT, { detail: id }));
}

/* ─── 存檔格式 ─── */

export interface CatalogBoard extends ItemBoard {
  name: string;
}

export function parseCatalog(text: string): CatalogBoard {
  let name = "";
  try {
    const o = JSON.parse(text || "{}");
    if (o && typeof o === "object" && typeof o.name === "string") name = cleanCatalogName(o.name);
  } catch {
    /* 壞掉的檔案當成空的 */
  }
  return { ...parseItemBoard(text), name: name || UNTITLED_CATALOG };
}

/** 要存的內容：名稱＋白板＋filed。Catalog 是使用者建的，白板空了也留著（刪掉 Catalog 才寫空字串） */
export function catalogContent(board: string | Board, filed: string[], name: string): string {
  const b = typeof board === "string" ? parseBoard(board) : board;
  return JSON.stringify({ name: cleanCatalogName(name) || UNTITLED_CATALOG, ...boardData(b), filed }, null, 2) + "\n";
}

/** 新的 Catalog 的內容（空白板） */
export const newCatalogContent = (name: string) => catalogContent(parseBoard("{}"), [], name);

/** 新的 id（不和既有的重複） */
export function newCatalogId(taken: Iterable<string>): string {
  const have = new Set(taken);
  let id = `c${newId()}`;
  while (have.has(id)) id = `c${newId()}`;
  return id;
}

/** 所有 Catalog（照名稱排，不分大小寫） */
export function listCatalogs(contents: Record<string, string>): Catalog[] {
  return Object.entries(contents)
    .filter(([, t]) => !!t && t.trim() !== "")
    .map(([id, t]) => ({ id, name: parseCatalog(t).name }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id));
}

/** 同名（不分大小寫）的 Catalog */
export const catalogNamed = (list: Catalog[], name: string): Catalog | undefined => {
  const k = cleanCatalogName(name).toLowerCase();
  return k ? list.find((c) => c.name.toLowerCase() === k) : undefined;
};

/** 搜尋 Catalog（名稱含有每個字，不分大小寫）；沒有字就是全部 */
export function matchCatalogs(list: Catalog[], query: string): Catalog[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((c) => words.every((w) => c.name.toLowerCase().includes(w)));
}

/* ─── 每天白板上的 Catalog 區段 ─── */

/** 所有每天的白板上歸到這個 Catalog 的區段：舊的在前，同一天由上往下 */
export function catalogSections(dayBoards: Record<string, string>, id: string): FiledSection[] {
  if (!id) return [];
  return sectionsWhere(dayBoards, id, (s) => s.catalog === id);
}

/** 每個 Catalog 在每天的白板上：幾個區段、幾張卡片、最近一天（Catalogs 頁用；一次掃過所有白板） */
export interface CatalogUse {
  sections: number;
  cards: number;
  last: string | null;
}

export function catalogUsage(dayBoards: Record<string, string>, ids: string[]): Map<string, CatalogUse> {
  const out = new Map<string, CatalogUse>(ids.map((id) => [id, { sections: 0, cards: 0, last: null }]));
  if (!ids.length) return out;
  const want = new Set(ids);
  for (const f of sectionsWhere(dayBoards, '"catalog"', (s) => !!s.catalog && want.has(s.catalog))) {
    const u = out.get(f.section.catalog!)!;
    u.sections++;
    u.cards += f.cards.length;
    if (!u.last || f.date > u.last) u.last = f.date;
  }
  return out;
}

/** 某天的白板上歸到這個 Catalog 的區段 id（刪掉 Catalog 時拿掉、復原時放回） */
export function catalogSectionIds(json: string, id: string): string[] {
  if (!json || !json.includes(id)) return [];
  return parseBoard(json)
    .sections.filter((s) => s.catalog === id)
    .map((s) => s.id);
}

/** 把白板上這些區段歸到 catalog（undefined＝不再歸到任何 Catalog）；沒有要改的回傳原本的 JSON */
export function setSectionsCatalog(json: string, sections: string[], catalog: string | undefined): string {
  if (!sections.length) return json;
  const set = new Set(sections);
  const b = parseBoard(json || "{}");
  let changed = false;
  const next: Section[] = b.sections.map((s) => {
    if (!set.has(s.id) || s.catalog === catalog) return s;
    changed = true;
    if (catalog) return { ...s, catalog };
    const { catalog: _, ...rest } = s;
    return rest;
  });
  return changed ? serializeBoard({ ...b, sections: next }) : json;
}

/** 改名（白板與 filed 不動） */
export function renameCatalogText(text: string, name: string): string {
  const c = parseCatalog(text);
  return catalogContent(c.board, c.filed, name);
}
