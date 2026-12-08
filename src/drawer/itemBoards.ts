import { boardStore } from "../desk/store";
import {
  addEdge,
  boardData,
  boundsOf,
  cardRect,
  findCard,
  isEmptyBoard,
  isLinkRef,
  newId,
  parseBoard,
  removeItems,
  sectionMembers,
  updateEdge,
  type Board,
  type Card,
  type CardRef,
  type Edge,
  type Section,
} from "../desk/board";
import { mapBounds, mapsData, type MindMap } from "../desk/mindmap";
import { placeJournalCards } from "../journal/dayBoards";
import type { DocStore } from "../journal/useJournals";

/**
 * Drawer 條目的白板（在 Drawer 的文獻庫連按兩下條目打開，畫面是 `ItemBoard.tsx`）。
 *
 * - 一個條目一張，存在 `drawer/boards/<條目 id>.json`（Rust `item_board_list`／`item_board_read`／`item_board_write`），
 *   只有前端時存在 localStorage（`banyan.itemBoard.<id>`）。用條目的 id 當鍵：引用鍵改了也找得到。
 *   和 Vault／Station 同步（文件種類 `itemboards`，舊的伺服器不認得，所以是 `OPT_IN_KINDS`）。
 * - 內容是白板的 JSON（和每天的白板同一種格式）＋ `filed`：已經自動放上來的東西（`日期#區段 id/卡片 id`，`placedKey`）
 *   ＋ `links`：放上來的區段、心智圖對到那天的哪一個（這裡的 id → `日期#id`）。
 * - 文獻區段：每天白板上的區段引用了這個條目（`Section.cite`），打開條目的白板時把區段裡的卡片一張一張放上來
 *   （`fileSections`：每張都是單獨的參照，不複製內容；沒有外面那個區段的框），記進 `filed`；使用者拿掉的不會再放回來。
 *   區段裡的其他組件——裡面的區段（整個在裡面）、心智圖（中心主題在裡面）——也照原本的相對位置放上來：
 *   白板沒有這兩種的參照，所以放的是一份連著那天原本那個的複本（`links`）：那天改了這裡跟著改（`fileSections`），
 *   這裡改了寫回那天（`linkedEdits`，`FiledBoardView`）；位置、大小各自的。
 *   參照的卡片看起來和原本一模一樣，只有選取時才標出是哪一天的（`Whiteboard` 的 `quietRefs`）。
 */

export const defaultItemBoardStore = (): DocStore => boardStore("item_board", "id", "banyan.itemBoard.");

/** 記住畫面位置用的名稱（和 Desk 檔案共用 `desk/store.ts` 的 camera，加前綴才不會撞名） */
export const itemBoardName = (id: string) => `item:${id}`;

/* ─── 打開條目的白板（每天白板上文獻區段的標籤；App 換成畫面） ─── */

export const ITEM_BOARD_EVENT = "banyan:open-item-board";

/** 打開引用鍵是 key 的條目的白板（App 找條目、`viewOfItemBoard` → `navigate`） */
export function openItemBoard(key: string): void {
  window.dispatchEvent(new CustomEvent(ITEM_BOARD_EVENT, { detail: key }));
}

/* ─── 文獻區段 ─── */

/** 每天白板上引用某個條目的區段 */
export interface FiledSection {
  date: string;
  section: Section;
  /** 區段裡的卡片（照原本的上下層順序） */
  cards: Card[];
  /** 兩端都在區段裡的連線 */
  edges: Edge[];
  /** 整個在區段裡的區段（不含自己） */
  sections: Section[];
  /** 中心主題在區段裡的心智圖 */
  maps: MindMap[];
}

/**
 * filed 裡舊的鍵：`日期#id`——更舊版放整個區段時是區段 id，後來一陣子是卡片 id（不知道是哪個區段放的，`fileSections` 換成 `placedKey`）
 */
export const filedKey = (date: string, id: string) => `${date}#${id}`;

/**
 * filed 裡的鍵：哪個區段放過哪張卡片（`日期#區段 id/卡片 id`）。記到區段：卡片換到另一個文獻區段（例如區段刪了、重新框一個）
 * 會再放上來；在條目的白板上拿掉的，只要還在同一個區段就不會再放。
 */
export const placedKey = (date: string, section: string, card: string) => `${date}#${section}/${card}`;

/** 某天白板上的一個區段：裡面的卡片、兩端都在裡面的連線、裡面的區段與心智圖（`sectionMembers`） */
function sectionIn(b: Board, date: string, section: Section): FiledSection {
  const members = new Set(sectionMembers(b, section.id));
  const cards = b.cards.filter((c) => members.has(c.id));
  const ids = new Set(cards.map((c) => c.id));
  return {
    date,
    section,
    cards,
    edges: b.edges.filter((e) => ids.has(e.from) && ids.has(e.to)),
    sections: b.sections.filter((s) => members.has(s.id)),
    maps: b.maps.filter((m) => members.has(m.id)),
  };
}

/** 所有每天的白板上引用 key（引用鍵，不分大小寫）的區段：舊的在前，同一天由上往下 */
export function filedSections(dayBoards: Record<string, string>, key: string): FiledSection[] {
  const k = key.trim().toLowerCase();
  if (!k) return [];
  // 沒有文獻區段的白板不用解析
  return sectionsWhere(dayBoards, '"cite"', (s) => s.cite?.toLowerCase() === k);
}

/**
 * 所有每天的白板上符合 match 的區段（文獻區段、Catalog 區段共用）：舊的在前，同一天由上往下。
 * hint 是白板 JSON 裡一定會有的字（沒有就不用解析）。
 */
export function sectionsWhere(dayBoards: Record<string, string>, hint: string, match: (s: Section) => boolean): FiledSection[] {
  const out: FiledSection[] = [];
  for (const date of Object.keys(dayBoards).sort()) {
    const json = dayBoards[date];
    if (!json || !json.includes(hint)) continue;
    const b = parseBoard(json);
    const secs = b.sections.filter(match).sort((a, c) => a.y - c.y || a.x - c.x);
    for (const s of secs) out.push(sectionIn(b, date, s));
  }
  return out;
}

/** 某天白板上的一個區段（找不到是 null） */
export function sectionOf(dayBoards: Record<string, string>, date: string, id: string): FiledSection | null {
  const json = dayBoards[date];
  if (!json) return null;
  const b = parseBoard(json);
  const section = b.sections.find((s) => s.id === id);
  return section ? sectionIn(b, date, section) : null;
}

/* ─── 存檔格式 ─── */

export interface ItemBoard {
  board: Board;
  /** 已經自動放過的卡片、區段、心智圖（`placedKey`；舊版是 `filedKey`） */
  filed: string[];
  /** 放上來的區段、心智圖：這裡的 id → 那天的 `日期#id`（`filedKey` 的格式） */
  links?: Record<string, string>;
}

export function parseItemBoard(text: string): ItemBoard {
  let raw: Record<string, unknown> = {};
  try {
    const o = JSON.parse(text || "{}");
    if (o && typeof o === "object") raw = o;
  } catch {
    /* 壞掉的檔案當成空的白板 */
  }
  const filed = Array.isArray(raw.filed) ? [...new Set(raw.filed.filter((x): x is string => typeof x === "string" && x.includes("#")))] : [];
  return { board: parseBoard(raw), filed, links: parseLinks(raw.links) };
}

function parseLinks(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, x] of Object.entries(v)) if (typeof x === "string" && x.indexOf("#") > 0) out[k] = x;
  return out;
}

/** links 存檔的樣子（空的不寫） */
export const linksData = (links: Record<string, string> | undefined) => (links && Object.keys(links).length ? { links } : {});

/** 要存的內容：白板（白板的 JSON 字串或物件）＋ filed ＋ links；什麼都沒有就是空字串（不留檔案） */
export function itemBoardContent(board: string | Board, filed: string[], links?: Record<string, string>): string {
  const b = typeof board === "string" ? parseBoard(board) : board;
  if (isEmptyBoard(b) && !filed.length) return "";
  return JSON.stringify({ ...boardData(b), filed, ...linksData(links) }, null, 2) + "\n";
}

/** `日期#id` → 日期與 id */
const splitLink = (v: string) => {
  const i = v.indexOf("#");
  return { date: v.slice(0, i), id: v.slice(i + 1) };
};

/* ─── 連著那天的區段、心智圖 ─── */

/** 區段跟著那天的欄位（位置、大小是各自的） */
const sectionLook = (s: Section) => JSON.stringify([s.title, s.color, s.look ?? null, s.cite ?? null, s.catalog ?? null]);
const withSectionLook = (s: Section, from: Section): Section => {
  const { cite: _c, catalog: _k, look: _l, ...rest } = s;
  return { ...rest, title: from.title, color: from.color, ...(from.look ? { look: from.look } : {}), ...(from.cite ? { cite: from.cite } : {}), ...(from.catalog ? { catalog: from.catalog } : {}) };
};
/** 心智圖跟著那天的內容（主題與樣式；位置是各自的） */
const mapContent = (m: MindMap) => {
  const { x: _x, y: _y, id: _id, ...rest } = mapsData([m])[0];
  return JSON.stringify(rest);
};
const withMapContent = (m: MindMap, from: MindMap): MindMap => {
  const { style: _s, ...rest } = m;
  return { ...rest, root: from.root, ...(from.style ? { style: from.style } : {}) };
};

/** 那天白板上的區段或心智圖（`linkedEdits` 寫回用） */
export interface LinkedEdit {
  date: string;
  section?: Section;
  map?: MindMap;
}

/**
 * 條目的白板從 prev 改成 next 時，連著那天的區段（名稱、顏色、外觀、引用、Catalog）與心智圖（主題、樣式）改了的：
 * 要寫回那天白板的內容（位置、大小不寫回）。
 */
export function linkedEdits(prev: Board, next: Board, links: Record<string, string> | undefined): LinkedEdit[] {
  if (!links) return [];
  const out: LinkedEdit[] = [];
  for (const s of next.sections) {
    const to = links[s.id];
    const was = to && prev.sections.find((x) => x.id === s.id);
    if (was && sectionLook(was) !== sectionLook(s)) out.push({ date: splitLink(to).date, section: { ...s, id: splitLink(to).id } });
  }
  for (const m of next.maps) {
    const to = links[m.id];
    const was = to && prev.maps.find((x) => x.id === m.id);
    if (was && mapContent(was) !== mapContent(m)) out.push({ date: splitLink(to).date, map: { ...m, id: splitLink(to).id } });
  }
  return out;
}

/** 把這裡改的寫進那天的白板（找不到那個區段、心智圖就不寫）；沒有要改的回傳原本的 */
export function applyLinkedEdits(day: Board, edits: LinkedEdit[]): Board {
  let b = day;
  for (const e of edits) {
    if (e.section) {
      const s = e.section;
      b = { ...b, sections: b.sections.map((x) => (x.id === s.id && sectionLook(x) !== sectionLook(s) ? withSectionLook(x, s) : x)) };
    }
    if (e.map) {
      const m = e.map;
      b = { ...b, maps: b.maps.map((x) => (x.id === m.id && mapContent(x) !== mapContent(m) ? withMapContent(x, m) : x)) };
    }
  }
  return b;
}

/** 卡片放到條目白板上的參照（和 `placeJournalCards` 一樣：本來就是參照的照舊，其他是 `daycard`） */
const refOf = (date: string, c: Card): CardRef => (isLinkRef(c.ref) ? c.ref : { kind: "daycard", date, card: c.id });

/**
 * 文獻區段裡的卡片一張一張放上條目的白板（每張都是單獨的參照：`daycard`，頁面、日記這類照原本的參照），
 * 記進 filed（`placedKey`：日期＋區段＋卡片）；使用者拿掉的卡片在同一個區段裡就不會再放回來，換到別的文獻區段會再放。
 * 已經在白板上的（從別的區段放過來的）只記鍵、不再放一張。
 *
 * - 一個區段第一次放：那些卡片照原本的相對位置與大小、連同它們之間的連線，排在既有內容的右邊（`placeJournalCards`）。
 * - 區段後來多了卡片：同一個區段已經有卡片在白板上，就照原本的相對位置放在它們旁邊，連到它們的連線也帶過來。
 * - 舊版（整個區段一張 `daysection` 卡片）：那天的白板讀到了，就換成裡面的卡片、放在原本的位置；
 *   舊版放過、使用者拿掉了的區段（filed 有區段的鍵、白板上沒有那張），裡面現在的卡片都算放過。
 * - 自動放上來的卡片在那天的白板上被刪了：這裡的參照（和連到它的連線）一起拿掉，也從 filed 拿掉
 *   （在那天的白板復原了就會再放上來）。使用者自己放的參照不動。
 * - 舊的 `日期#卡片 id` 鍵：換成這個區段的 `placedKey`（不在白板上的當成使用者拿掉的，不再放）。
 *
 * 沒有要改的回傳 null（不用寫檔）。dayBoards 是每天的白板（舊版的換算、判斷卡片還在不在；沒有那天的就先留著，
 * 那天整個白板沒了是空字串）。
 */
export function fileSections(ib: ItemBoard, sections: FiledSection[], dayBoards: Record<string, string> = {}): ItemBoard | null {
  let board = ib.board;
  const filed = new Set(ib.filed);
  const links = { ...(ib.links ?? {}) };
  let changed = false;
  // 舊版的 daysection 卡片換成裡面的卡片
  for (const c of ib.board.cards) {
    if (c.ref.kind !== "daysection") continue;
    const { date, section } = c.ref;
    if (dayBoards[date] === undefined) continue;
    const found = sectionOf(dayBoards, date, section);
    board = removeItems(board, [c.id]);
    filed.delete(filedKey(date, section));
    if (found?.cards.length) {
      board = placeJournalCards(board, [found], { x: c.x, y: c.y }).board;
      for (const m of found.cards) filed.add(placedKey(date, section, m.id));
    }
    changed = true;
  }
  // 那天的白板上已經刪掉的卡片：拿掉自動放上來的參照
  const parsedDays = new Map<string, Board>();
  const dayOf = (date: string) => {
    let b = parsedDays.get(date);
    if (!b) parsedDays.set(date, (b = parseBoard(dayBoards[date] || "{}")));
    return b;
  };
  const cardsOn = (date: string) => new Set(dayOf(date).cards.map((c) => c.id));
  /** 這個東西在 filed 裡的鍵（舊的 `日期#卡片 id` 與每個區段的 `placedKey`） */
  const keysOf = (date: string, card: string) => [...filed].filter((k) => k === filedKey(date, card) || (k.startsWith(`${date}#`) && k.endsWith(`/${card}`)));
  const gone = board.cards.filter(
    (c) => c.ref.kind === "daycard" && keysOf(c.ref.date, c.ref.card).length > 0 && dayBoards[c.ref.date] !== undefined && !cardsOn(c.ref.date).has(c.ref.card),
  );
  if (gone.length) {
    board = removeItems(
      board,
      gone.map((c) => c.id),
    );
    for (const c of gone) if (c.ref.kind === "daycard") for (const k of keysOf(c.ref.date, c.ref.card)) filed.delete(k);
    changed = true;
  }
  // 連著那天的區段、心智圖：那天刪掉了就拿掉，改了就跟著改（位置、大小不動）。不在這裡的（剪下了、還能復原）先留著連結
  for (const [local, to] of Object.entries(links)) {
    const { date, id: src } = splitLink(to);
    if (dayBoards[date] === undefined) continue;
    const sec = board.sections.find((s) => s.id === local);
    const map = sec ? undefined : board.maps.find((m) => m.id === local);
    if (!sec && !map) continue;
    const day = dayOf(date);
    const fromSec = sec && day.sections.find((s) => s.id === src);
    const fromMap = map && day.maps.find((m) => m.id === src);
    if (!fromSec && !fromMap) {
      board = removeItems(board, [local]);
      delete links[local];
      for (const k of keysOf(date, src)) filed.delete(k);
      changed = true;
    } else if (sec && fromSec && sectionLook(sec) !== sectionLook(fromSec)) {
      board = { ...board, sections: board.sections.map((x) => (x.id === local ? withSectionLook(x, fromSec) : x)) };
      changed = true;
    } else if (map && fromMap && mapContent(map) !== mapContent(fromMap)) {
      board = { ...board, maps: board.maps.map((x) => (x.id === local ? withMapContent(x, fromMap) : x)) };
      changed = true;
    }
  }
  /** 那天的區段、心智圖已經放在這裡的那一個 */
  const linkedOn = (date: string, id: string) => {
    const to = filedKey(date, id);
    const local = Object.keys(links).find((k) => links[k] === to);
    return local ? (board.sections.find((s) => s.id === local) ?? board.maps.find((m) => m.id === local)) : undefined;
  };
  const fresh: Group[] = [];
  for (const f of sections) {
    const subs = f.sections ?? [];
    const maps = f.maps ?? [];
    const members = [...f.cards.map((c) => c.id), ...subs.map((s) => s.id), ...maps.map((m) => m.id)];
    const legacy = filedKey(f.date, f.section.id);
    if (filed.has(legacy)) {
      // 舊版的參照還在（那天還沒讀到）：等它換過再說
      if (board.cards.some((c) => c.ref.kind === "daysection" && c.ref.date === f.date && c.ref.section === f.section.id)) continue;
      // 舊版放過、使用者拿掉了：現在的東西都算放過
      filed.delete(legacy);
      for (const m of members) filed.add(placedKey(f.date, f.section.id, m));
      changed = true;
      continue;
    }
    // 舊的 `日期#卡片 id`：換成這個區段的鍵（不在白板上的是使用者拿掉的，不再放）
    for (const m of f.cards) {
      const old = filedKey(f.date, m.id);
      if (!filed.has(old)) continue;
      filed.delete(old);
      filed.add(placedKey(f.date, f.section.id, m.id));
      changed = true;
    }
    const unseen = new Set(members.filter((m) => !filed.has(placedKey(f.date, f.section.id, m))));
    if (!unseen.size) continue;
    for (const m of unseen) filed.add(placedKey(f.date, f.section.id, m));
    changed = true;
    // 已經在白板上的（別的區段放過來的）只記鍵
    const g: Group = {
      date: f.date,
      cards: f.cards.filter((m) => unseen.has(m.id) && !findCard(board, refOf(f.date, m))),
      edges: [],
      sections: subs.filter((s) => unseen.has(s.id) && !linkedOn(f.date, s.id)),
      maps: maps.filter((m) => unseen.has(m.id) && !linkedOn(f.date, m.id)),
    };
    if (!g.cards.length && !g.sections.length && !g.maps.length) continue;
    const fresh1 = new Set(g.cards.map((m) => m.id));
    g.edges = f.edges.filter((e) => fresh1.has(e.from) && fresh1.has(e.to));
    // 同一個區段已經在白板上的東西：新的照原本的相對位置放在它旁邊
    const placed = new Set([...fresh1, ...g.sections.map((s) => s.id), ...g.maps.map((m) => m.id)]);
    let shift: { dx: number; dy: number } | null = null;
    for (const c of f.cards) {
      const on = !placed.has(c.id) && findCard(board, refOf(f.date, c));
      if (on) {
        shift = { dx: on.x - c.x, dy: on.y - c.y };
        break;
      }
    }
    for (const o of [...subs, ...maps]) {
      if (shift) break;
      const on = !placed.has(o.id) && linkedOn(f.date, o.id);
      if (on) shift = { dx: on.x - o.x, dy: on.y - o.y };
    }
    if (!shift) {
      fresh.push(g);
      continue;
    }
    board = placeGroup(board, g, shift.dx, shift.dy, links);
    // 新卡片和已經在白板上的卡片之間的連線
    for (const e of f.edges) {
      if (fresh1.has(e.from) === fresh1.has(e.to)) continue;
      const a = f.cards.find((m) => m.id === e.from);
      const z = f.cards.find((m) => m.id === e.to);
      const ca = a && findCard(board, refOf(f.date, a));
      const cz = z && findCard(board, refOf(f.date, z));
      if (!ca || !cz) continue;
      const res = addEdge(board, ca.id, cz.id);
      board = res.id && e.label ? updateEdge(res.board, res.id, { label: e.label }) : res.board;
    }
  }
  if (fresh.length) {
    // 第一次放的區段：排在既有內容的右邊、上緣對齊，好幾個由上往下（和 `placeJournalCards` 一樣）
    const have = boundsOf(allRects(board));
    const x0 = have ? have.x + have.w + 80 : 0;
    let y = have ? have.y : 0;
    for (const g of fresh) {
      const from = boundsOf(allRects(g))!;
      board = placeGroup(board, g, x0 - from.x, y - from.y, links);
      y += from.h + GROUP_GAP;
    }
  }
  return changed ? { board, filed: [...filed], links } : null;
}

/** 好幾個區段一起放時，上下的間距（和 `placeJournalCards` 一樣） */
const GROUP_GAP = 60;

/** 一個區段裡要放上來的東西 */
interface Group {
  date: string;
  cards: Card[];
  edges: Edge[];
  sections: Section[];
  maps: MindMap[];
}

const allRects = (b: { cards: Card[]; sections: Section[]; maps: MindMap[] }) => [...b.cards.map((c) => cardRect(c)), ...b.sections, ...b.maps.map(mapBounds)];

/** 一組東西照原本的相對位置移動 (dx, dy) 放上來：卡片是參照，區段、心智圖是連著那天原本那個的複本（記進 links） */
function placeGroup(board: Board, g: Group, dx: number, dy: number, links: Record<string, string>): Board {
  let b = board;
  if (g.cards.length) {
    const from = boundsOf(g.cards.map((c) => cardRect(c)))!;
    b = placeJournalCards(b, [{ date: g.date, cards: g.cards, edges: g.edges }], { x: from.x + dx, y: from.y + dy }).board;
  }
  const secs = g.sections.map((s) => {
    const id = newId();
    links[id] = filedKey(g.date, s.id);
    return { ...s, id, x: Math.round(s.x + dx), y: Math.round(s.y + dy) };
  });
  const maps = g.maps.map((m) => {
    const id = newId();
    links[id] = filedKey(g.date, m.id);
    return { ...m, id, x: Math.round(m.x + dx), y: Math.round(m.y + dy) };
  });
  // 區段放在最前面（畫在最底下），和 addSection 一樣
  return secs.length || maps.length ? { ...b, sections: [...secs, ...b.sections], maps: [...b.maps, ...maps] } : b;
}

/* ─── 在條目的白板上刪卡片：連那天白板上原本那張一起刪 ─── */

/** 那天白板上的一張卡片（或一個區段、心智圖：card 是它的 id） */
export interface DaySource {
  date: string;
  card: string;
}

/**
 * 條目的白板從 prev 改成 next 時刪掉的卡片裡，自動放上來的（filed 有它的鍵）對到的那天的原本那張（`daycard` 看 date＋card；
 * 頁面、日記這類照原本參照放的，找 filed 的鍵裡參照一樣的那張）。`drop` 是要從 filed 拿掉的鍵（那天復原了才會再放上來）。
 * 使用者自己放的參照、那天的白板還沒讀到的不算（只拿掉參照）。頁面、日記這類參照在條目的白板上只有一張，
 * 對到好幾天的原本那張時分不出是哪一天放的：都不刪（只拿掉參照、鍵留著，不會再放回來）。
 */
export function removedSources(
  prev: Board,
  next: Board,
  filed: string[],
  dayBoards: Record<string, string>,
  links: Record<string, string> = {},
): { sources: DaySource[]; drop: string[] } {
  const left = new Set(next.cards.map((c) => c.id));
  const removed = prev.cards.filter((c) => !left.has(c.id));
  // 連著那天的區段、心智圖
  const still = new Set([...next.sections.map((s) => s.id), ...next.maps.map((m) => m.id)]);
  const removedLinked = [...prev.sections, ...prev.maps].filter((o) => links[o.id] && !still.has(o.id)).map((o) => splitLink(links[o.id]));
  if (!removed.length && !removedLinked.length) return { sources: [], drop: [] };
  // filed 的鍵 → 日期、卡片 id（舊的 `日期#id` 也算，可能是卡片）
  const placed = filed.map((k) => {
    const i = k.indexOf("#");
    const rest = k.slice(i + 1);
    return { key: k, date: k.slice(0, i), card: rest.slice(rest.indexOf("/") + 1) };
  });
  const parsed = new Map<string, Board>();
  const day = (date: string) => {
    if (!parsed.has(date)) parsed.set(date, parseBoard(dayBoards[date] || "{}"));
    return parsed.get(date)!;
  };
  const sources: DaySource[] = [];
  const drop = new Set<string>();
  for (const c of removed) {
    const hits =
      c.ref.kind === "daycard"
        ? placed.filter((p) => p.date === (c.ref as { date: string }).date && p.card === (c.ref as { card: string }).card)
        : isLinkRef(c.ref)
          ? placed.filter((p) => {
              if (dayBoards[p.date] === undefined) return false;
              const src = day(p.date).cards.find((x) => x.id === p.card);
              return !!src && !!findCard({ ...next, cards: [c] }, refOf(p.date, src));
            })
          : [];
    // 同一張放在兩個區段（區段套區段）是同一張，不算好幾天
    if (c.ref.kind !== "daycard" && new Set(hits.map((h) => `${h.date}#${h.card}`)).size > 1) continue;
    for (const h of hits) {
      // 那天還沒讀到：分不出來，只拿掉參照（鍵留著，不會再放回來）
      if (dayBoards[h.date] === undefined) continue;
      drop.add(h.key);
      if (!day(h.date).cards.some((x) => x.id === h.card)) continue;
      if (!sources.some((s) => s.date === h.date && s.card === h.card)) sources.push({ date: h.date, card: h.card });
    }
  }
  for (const l of removedLinked) {
    if (dayBoards[l.date] === undefined) continue;
    for (const p of placed) if (p.date === l.date && p.card === l.id) drop.add(p.key);
    const day1 = day(l.date);
    if (!day1.sections.some((x) => x.id === l.id) && !day1.maps.some((x) => x.id === l.id)) continue;
    if (!sources.some((s) => s.date === l.date && s.card === l.id)) sources.push({ date: l.date, card: l.id });
  }
  return { sources, drop: [...drop] };
}

/** 復原：刪掉的卡片與連線（還有區段、心智圖）放回白板（已經在的不重複放；連線兩端都在才放） */
export function restoreCards(b: Board, cards: Card[], edges: Edge[], others: { sections?: Section[]; maps?: MindMap[] } = {}): Board {
  const have = new Set(b.cards.map((c) => c.id));
  const add = cards.filter((c) => !have.has(c.id));
  const secs = (others.sections ?? []).filter((s) => !b.sections.some((x) => x.id === s.id));
  const maps = (others.maps ?? []).filter((m) => !b.maps.some((x) => x.id === m.id));
  if (!add.length && !secs.length && !maps.length) return b;
  const ids = new Set([...have, ...add.map((c) => c.id)]);
  const haveEdges = new Set(b.edges.map((e) => e.id));
  return {
    ...b,
    cards: [...b.cards, ...add],
    edges: [...b.edges, ...edges.filter((e) => !haveEdges.has(e.id) && ids.has(e.from) && ids.has(e.to))],
    sections: [...secs, ...b.sections],
    maps: [...b.maps, ...maps],
  };
}
