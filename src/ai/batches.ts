// AI 的修改（spec「伺服器的 MCP 第二批」，設計圖 98d、98f）：每一批記下改到的卡片修改前、修改後的樣子，
// 新增的選項、放進資料庫的列，可以整批或一張一張還原。伺服器存在 SQLite（ai_batches），留 30 天。
// 同一個連線（同一個 Claude）連續寫入算同一批，停 3 分鐘沒有寫入才算新的一批。
import { deleteCard, itemsOf } from "../store/actions";
import { removeOption, usageOf } from "../store/dbActions";
import type { Store } from "../store/doc";
import { captureCard, nameOf, restoreCard, stable, type CardData } from "../store/versions";
import { actsOf, actsText, type Act } from "./acts";
import { changedLater, keyOf, mergeChanges, revert, Tracker, type Change } from "./changes";

/** 停這麼久沒有動作，下一次呼叫就是新的一批 */
export const GAP = 3 * 60 * 1000;
export const KEEP = 30 * 24 * 60 * 60 * 1000;

export interface CardChange {
  id: string;
  /** 修改後的名字 */
  name: string;
  /** null：AI 新增的 */
  before: CardData | null;
  after: CardData | null;
  /** AI 填的格子：屬性 id */
  cells?: string[];
  /** 改了內文 */
  body?: true;
  /** 補了書目 */
  ref?: true;
  /** 單獨還原的時間 */
  undone?: number;
}

/** 原本就有的卡片被放進資料庫：還原時拿出來 */
export interface AddedRow {
  boardId: string;
  itemId: string;
  cardId: string;
}

/** 填格子時新增的選項：還原時沒有人用就拿掉 */
export interface AddedOption {
  boardId: string;
  dbId: string;
  prop: string;
  option: string;
}

export interface Counts {
  cards: number;
  ideas: number;
  refs: number;
  filled: number;
  cells: number;
  edits: number;
  links: number;
}

export interface Batch {
  id: string;
  /** 工作區 */
  ws: string;
  /** 哪一個連線（授權） */
  grant: string;
  /** 連線的人 */
  user: string;
  /** AI 的名字，例如「Claude」「Claude Code」 */
  client: string;
  start: number;
  at: number;
  /** 照第一次改到的順序 */
  cards: CardChange[];
  rows: AddedRow[];
  options: AddedOption[];
  counts: Counts;
  /** 填了格子的資料庫：id → 名字、填到的屬性（照順序） */
  tables: Record<string, { name: string; boardId: string; props: string[] }>;
  undone?: number;
  /** 第三批起：每一個欄位的修改（還原用這個；上面的 cards 只用來顯示卡片的內文和格子）。舊的批次沒有 */
  changes?: Change[];
  /** 一列一列的說明（設計圖 98j、98k） */
  acts?: Act[];
}

export const emptyCounts = (): Counts => ({ cards: 0, ideas: 0, refs: 0, filled: 0, cells: 0, edits: 0, links: 0 });

export function newBatch(who: { ws: string; grant: string; user: string; client: string }, now = Date.now()): Batch {
  return { id: crypto.randomUUID(), ...who, start: now, at: now, cards: [], rows: [], options: [], counts: emptyCounts(), tables: {}, changes: [], acts: [] };
}

/** 這一批還能接著用：沒有停太久，也沒有人在「AI 的修改」動過 */
export const canContinue = (b: Batch, now = Date.now()) => now - b.at < GAP && !b.undone && !!b.changes && !b.changes.some((c) => c.undone) && !b.cards.some((c) => c.undone);

/** 沒有改到任何東西（例如整個呼叫失敗） */
export const isEmptyBatch = (b: Batch) => b.changes ? !b.changes.length : !b.cards.length && !b.rows.length && !b.options.length;

/** 一句說明，例如「在「讀書清單」填了 12 格」「新增 5 張卡片、加了 8 個雙向連結」 */
export function describe(b: Batch): string {
  const c = b.counts;
  const tables = Object.values(b.tables);
  const parts = [
    c.cells && (tables.length === 1 ? `在「${tables[0].name}」填了 ${c.cells} 格` : `填了 ${c.cells} 格`),
    c.cards && `新增 ${c.cards} 張${c.ideas === c.cards ? "想法" : "卡片"}`,
    c.refs && `新增 ${c.refs} 篇文獻`,
    c.filled && `補了 ${c.filled} 篇文獻的書目`,
    c.edits && `改了 ${c.edits} 張卡片`,
    c.links && `加了 ${c.links} 個雙向連結`,
    // 新增的卡片順便放上白板，不另外說
    ...actsText((b.acts ?? []).filter((a) => !(c.cards && /^放進 \d+ 張卡片$/.test(a.text)))),
  ].filter((x): x is string => !!x);
  if (!parts.length) return "沒有修改";
  return parts.length > 2 ? `${parts.slice(0, 2).join("、")}等` : parts.join("、");
}

/** 清單上的圖示：最主要的那種修改 */
export function iconOf(b: Batch): "table" | "card" | "idea" | "ref" | "link" | "pencil" | Act["icon"] {
  const c = b.counts;
  const acts = b.acts ?? [];
  if (acts.some((a) => a.gone)) return "trash";
  if (acts.length && !b.cards.length) return acts.find((a) => a.text.startsWith("建立"))?.icon ?? (acts.some((a) => a.group.board) ? "board" : acts[0].icon);
  if (c.cells) return "table";
  if (c.refs || c.filled) return "ref";
  if (c.cards) return c.ideas === c.cards ? "idea" : "card";
  if (c.links && !c.edits) return "link";
  return "pencil";
}

// ---------- 記錄 ----------

/** 一次工具呼叫：改之前先 touch，新增之後 created，最後 finish 記下修改後的樣子 */
export class Recorder {
  private now = new Set<string>();
  private track: Tracker;
  /** 這次改到的白板物件、刪掉了什麼：畫面上的提示用 */
  items: string[] = [];
  /** 這次刪掉了什麼，例如「3 張卡片」；沒有是空的 */
  gone = "";
  changed = false;
  constructor(
    private readonly s: Store,
    readonly batch: Batch,
  ) {
    this.track = new Tracker(s);
  }

  private find(id: string) {
    return this.batch.cards.find((c) => c.id === id);
  }

  /** 要改這張卡片了：第一次改到時記下修改前的樣子 */
  touch(id: string) {
    this.now.add(id);
    const c = this.find(id);
    if (c && !c.undone) return;
    const before = captureCard(this.s, id);
    if (c) Object.assign(c, { before, undone: undefined });
    else this.batch.cards.push({ id, name: nameOf(this.s, "card", id), before, after: before });
  }

  /** AI 新增了這張卡片 */
  created(id: string) {
    this.now.add(id);
    this.batch.cards.push({ id, name: "", before: null, after: null });
  }

  mark(id: string, what: { cells?: string[]; body?: boolean; ref?: boolean }) {
    const c = this.find(id);
    if (!c) return;
    if (what.cells) c.cells = [...new Set([...(c.cells ?? []), ...what.cells])];
    if (what.body) c.body = true;
    if (what.ref) c.ref = true;
  }

  row(r: AddedRow) {
    this.batch.rows.push(r);
  }

  option(o: AddedOption) {
    this.batch.options.push(o);
  }

  table(dbId: string, name: string, boardId: string, props: string[]) {
    const t = (this.batch.tables[dbId] ??= { name, boardId, props: [] });
    t.name = name;
    t.props = [...new Set([...t.props, ...props])];
  }

  count(k: keyof Counts, n = 1) {
    this.batch.counts[k] += n;
  }

  /** 這次呼叫結束：記下修改後的樣子。回傳這次改到的卡片 */
  finish(now = Date.now()): string[] {
    for (const id of this.now) {
      const c = this.find(id);
      if (!c) continue;
      c.after = captureCard(this.s, id);
      c.name = nameOf(this.s, "card", id);
    }
    const b = this.batch;
    const more = this.track.collect();
    this.items = [...new Set(more.flatMap((c) => (c.p[0] === "boards" && c.p[2] === "items" && c.p[3] ? [c.p[3]] : [])))];
    this.changed = more.length > 0;
    const gone = actsOf(this.s, { changes: more, shown: new Set(), tables: new Set() }).filter((a) => a.gone);
    this.gone = !gone.length ? "" : gone.every((a) => a.icon === "card") ? `${gone.length} 張卡片` : gone.length === 1 ? gone[0].text : `${gone.length} 項`;
    b.changes = mergeChanges(b.changes ?? [], more);
    // AI 自己新增又刪掉的、改回原樣的，不用再列
    b.cards = b.cards.filter((c) => b.changes!.some((x) => x.p[0] === "cards" && x.p[1] === c.id));
    const shown = new Set(b.cards.filter((c) => c.after).map((c) => c.id));
    b.cards = b.cards.filter((c) => c.after);
    // 同一批新增又刪掉的不算（「新增 6 張卡片」只剩 2 張就寫 2 張）
    const made = b.cards.filter((c) => !c.before).map((c) => this.s.getSnapshot().cards[c.id]);
    const n = b.counts;
    n.refs = Math.min(n.refs, made.filter((c) => c?.ref).length);
    n.cards = Math.min(n.cards, made.filter((c) => !c?.ref).length);
    n.ideas = Math.min(n.ideas, n.cards);
    n.edits = Math.min(n.edits, b.cards.filter((c) => c.before).length);
    b.acts = actsOf(this.s, { changes: b.changes, shown, tables: new Set(Object.keys(b.tables)) });
    b.at = now;
    return [...this.now];
  }
}

// ---------- 還原 ----------

const same = (a: CardData | null, b: CardData | null) => (a && b ? stable({ ...a, props: a.props }) === stable({ ...b, props: b.props }) : a === b);

export interface Later {
  id: string;
  name: string;
  at: number;
}

/** 這一批（或其中一張）之後又被改過的卡片 */
export function laterEdits(s: Store, b: Batch, only?: string): Later[] {
  const cards = s.getSnapshot().cards;
  if (b.changes) return changedLater(s, pick(b, only)).map((p) => ({ id: p[p.length - 1], name: placeName(s, p), at: timeOf(s, p) }));
  return b.cards
    .filter((c) => !c.undone && (!only || c.id === only))
    .flatMap((c) => {
      const now = captureCard(s, c.id);
      if (!now || same(now, c.after)) return [];
      return [{ id: c.id, name: cards[c.id]?.name || c.name || "未命名卡片", at: cards[c.id]?.updatedAt ?? 0 }];
    });
}

/** only 是卡片 id 或一列說明（Act）的 key；沒給是整批 */
function pick(b: Batch, only?: string): Change[] {
  const all = b.changes ?? [];
  if (!only) return all;
  const act = b.acts?.find((a) => a.key === only);
  if (act) {
    const set = new Set(act.paths);
    return all.filter((c) => set.has(keyOf(c.p)));
  }
  // 一張卡片：它自己的欄位，和 AI 把它放進資料庫的那一列
  return all.filter((c) => (c.p[0] === "cards" && c.p[1] === only) || (c.p.length === 4 && c.b === undefined && cardIn(c.a) === only));
}
const cardIn = (v: unknown) => {
  const m = (v as { $map?: Record<string, unknown> } | undefined)?.$map;
  return m?.type === "card" && m.dbId ? m.cardId : undefined;
};

/** 這個位置是什麼（給人看的名字） */
function placeName(s: Store, p: string[]): string {
  const snap = s.getSnapshot();
  if (p[0] === "cards") return snap.cards[p[1]]?.name || "未命名卡片";
  if (p[0] !== "boards") return (s[p[0] as "docs"].get(p[1])?.get(p[0] === "docs" ? "title" : "name") as string | undefined) || "未命名";
  const board = `白板「${snap.boards[p[1]]?.title || "未命名白板"}」`;
  const it = p[3] ? snap.items[p[1]]?.[p[3]] : undefined;
  if (!it) return board;
  const name = it.type === "card" ? snap.cards[it.cardId]?.name || "未命名卡片" : it.type === "section" || it.type === "database" ? it.title || "未命名" : it.type === "text" || it.type === "node" ? it.text.split("\n")[0].slice(0, 30) || "空白" : it.type === "edge" ? "連線" : "物件";
  return snap.boards[p[1]] ? `${board}的「${name}」` : name;
}
const timeOf = (s: Store, p: string[]) => (s[p[0] as "cards"].get(p[1])?.get("updatedAt") as number | undefined) ?? Date.now();

/** 標成還原過（on）或拿掉時間是 at 的標記（按了「復原」）。伺服器記錄前端做的還原也用這個 */
export function markBatch(b: Batch, only: string | undefined, on: boolean, at: number): Batch {
  const out: Batch = { ...b, cards: b.cards.map((c) => ({ ...c })), ...(b.changes && { changes: b.changes.map((c) => ({ ...c })) }) };
  const flip = (c: { undone?: number }) => {
    if (on && !c.undone) c.undone = at;
    else if (!on && c.undone === at) delete c.undone;
  };
  pick(out, only).forEach(flip);
  if (out.changes) {
    for (const c of out.cards) {
      const mine = out.changes.filter((x) => x.p[0] === "cards" && x.p[1] === c.id);
      if (mine.every((x) => x.undone)) c.undone ??= at;
      else delete c.undone;
    }
  } else out.cards.filter((c) => !only || c.id === only).forEach(flip);
  if (on && (out.changes ? out.changes : out.cards).every((c) => c.undone)) out.undone = at;
  else if (!on) delete out.undone;
  else if (on && !only) out.undone = at;
  return out;
}

/** 這一列還原過了 */
export const actUndone = (b: Batch, a: Act) => {
  const set = new Set(a.paths);
  return (b.changes ?? []).filter((c) => set.has(keyOf(c.p))).every((c) => c.undone);
};

/** 還原整批（only 沒給）或其中一張卡片；回傳更新過的紀錄，和因為已經刪除而略過的卡片名稱 */
export function undoBatch(s: Store, b: Batch, only?: string, now = Date.now()): { batch: Batch; skipped: string[] } {
  if (b.changes) {
    const list = pick(b, only);
    const names = new Set<string>();
    for (const p of revert(s, list)) {
      // 使用者已經刪掉的：AI 改它的那些欄位略過
      const card = p[0] === "cards" ? b.cards.find((c) => c.id === p[1])?.name : undefined;
      const act = b.acts?.find((a) => a.paths.includes(keyOf(p)));
      names.add(card || act?.text || "已刪除的項目");
    }
    return { batch: markBatch(b, only, true, now), skipped: [...names] };
  }
  // 第二批的舊紀錄
  const out: Batch = { ...b, cards: b.cards.map((c) => ({ ...c })) };
  const skipped: string[] = [];
  s.transact(() => {
    for (const c of out.cards) {
      if (c.undone || (only && c.id !== only)) continue;
      if (!c.before) {
        if (s.cards.has(c.id)) deleteCard(s, c.id);
      } else if (s.cards.has(c.id)) restoreCard(s, c.id, c.before);
      // AI 改過、之後被使用者刪掉的卡片：略過，不重新建立（spec 邊界情況）
      else skipped.push(c.name || "未命名卡片");
      c.undone = now;
    }
    for (const r of out.rows) {
      if (only && r.cardId !== only) continue;
      const items = itemsOf(s, r.boardId);
      if (items?.get(r.itemId)?.get("cardId") === r.cardId) items.delete(r.itemId);
    }
  });
  // 新增的選項：格子都還原了之後（快照更新了）才看有沒有人用
  if (!only)
    s.transact(() => {
      for (const o of out.options) if (!usageOf(s, o.prop, o.option)) removeOption(s, o.boardId, o.dbId, o.prop, o.option);
    });
  if (!only || out.cards.every((c) => c.undone)) out.undone = now;
  return { batch: out, skipped };
}
