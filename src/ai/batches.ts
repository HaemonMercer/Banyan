// AI 的修改（spec「伺服器的 MCP 第二批」，設計圖 98d、98f）：每一批記下改到的卡片修改前、修改後的樣子，
// 新增的選項、放進資料庫的列，可以整批或一張一張還原。伺服器存在 SQLite（ai_batches），留 30 天。
// 同一個連線（同一個 Claude）連續寫入算同一批，停 3 分鐘沒有寫入才算新的一批。
import { deleteCard, itemsOf } from "../store/actions";
import { removeOption, usageOf } from "../store/dbActions";
import type { Store } from "../store/doc";
import { captureCard, nameOf, restoreCard, stable, type CardData } from "../store/versions";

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
}

export const emptyCounts = (): Counts => ({ cards: 0, ideas: 0, refs: 0, filled: 0, cells: 0, edits: 0, links: 0 });

export function newBatch(who: { ws: string; grant: string; user: string; client: string }, now = Date.now()): Batch {
  return { id: crypto.randomUUID(), ...who, start: now, at: now, cards: [], rows: [], options: [], counts: emptyCounts(), tables: {} };
}

/** 這一批還能接著用：沒有停太久，也沒有人在「AI 的修改」動過 */
export const canContinue = (b: Batch, now = Date.now()) => now - b.at < GAP && !b.undone && !b.cards.some((c) => c.undone);

/** 沒有改到任何東西（例如整個呼叫失敗） */
export const isEmptyBatch = (b: Batch) => !b.cards.length && !b.rows.length && !b.options.length;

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
  ].filter((x): x is string => !!x);
  if (!parts.length) return "沒有修改";
  return parts.length > 2 ? `${parts.slice(0, 2).join("、")}等` : parts.join("、");
}

/** 清單上的圖示：最主要的那種修改 */
export function iconOf(b: Batch): "table" | "card" | "idea" | "ref" | "link" | "pencil" {
  const c = b.counts;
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
  constructor(
    private readonly s: Store,
    readonly batch: Batch,
  ) {}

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
    this.batch.at = now;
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
  return b.cards
    .filter((c) => !c.undone && (!only || c.id === only))
    .flatMap((c) => {
      const now = captureCard(s, c.id);
      if (!now || same(now, c.after)) return [];
      return [{ id: c.id, name: cards[c.id]?.name || c.name || "未命名卡片", at: cards[c.id]?.updatedAt ?? 0 }];
    });
}

/** 還原整批（only 沒給）或其中一張卡片；回傳更新過的紀錄，和因為已經刪除而略過的卡片名稱 */
export function undoBatch(s: Store, b: Batch, only?: string, now = Date.now()): { batch: Batch; skipped: string[] } {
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
