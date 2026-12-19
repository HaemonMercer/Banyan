// 寫的工具共用的部分（spec「伺服器的 MCP 第三批起」）：一次呼叫送好幾步（ops），照順序做；
// 有一步不行就丟 ToolError，伺服器整個不合進去。前面步驟新增的東西可以取代號（ref），後面用 $代號 指它。
import { isLoose, type Store } from "../store/doc";
import { COLORS, type Color } from "../store/model";
import type { Recorder } from "./batches";
import { ToolError, viewOf, type View } from "./tools";
import { MAX } from "./write";

export type Args = Record<string, unknown>;

/** 伺服器給的：誰在用、能不能刪除、檔案怎麼讀寫 */
export interface Env {
  /** 使用者的 id（媒體、標註的作者） */
  user: string;
  /** AI 的名字，例如「Claude」 */
  client: string;
  /** 這個連線在這個工作區可以刪除 */
  canDelete: boolean;
  /** 讀檔案內容；沒有是 null */
  loadFile?(hash: string): Promise<Uint8Array | null>;
  /** 讀縮圖（WebP）；沒有是 null */
  loadThumb?(hash: string): Promise<Uint8Array | null>;
  /** 存檔案，回傳內容的 SHA-256 */
  saveFile?(data: Uint8Array, mime: string): Promise<string>;
  openPdf?: import("./pdf").OpenPdf;
  /** 抓網頁的標題、封面 */
  unfurl?(url: string): Promise<Record<string, unknown> | null>;
  fetcher?: import("../refs/lookup").Fetcher;
  /** 有人正在編輯這個檔案 */
  busy?(media: string): string | null;
}

export const str = (x: unknown) => (typeof x === "string" ? x : "");
export const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : typeof x === "string" && x.trim() && Number.isFinite(Number(x)) ? Number(x) : undefined);
export const list = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : typeof x === "string" && x ? [x] : []);
export const has = (a: Args, k: string) => a[k] !== undefined;

export const COLOR_HINT = COLORS.join(", ");
export function color(x: unknown): Color | undefined {
  if (x === undefined) return undefined;
  if (COLORS.includes(x as Color)) return x as Color;
  throw new ToolError(`沒有「${String(x)}」這個顏色。可以用：${COLOR_HINT}。`);
}
export function oneOf<T extends string>(x: unknown, all: readonly T[], what: string): T | undefined {
  if (x === undefined || x === null) return undefined;
  if (all.includes(x as T)) return x as T;
  throw new ToolError(`${what}不能是「${String(x)}」。可以用：${all.join(", ")}。`);
}

/** 一次呼叫的狀態：代號、看得到的東西 */
export class Ctx {
  refs = new Map<string, string>();
  constructor(
    readonly s: Store,
    readonly rec: Recorder,
    readonly env: Env,
  ) {}
  get v(): View {
    return viewOf(this.s);
  }
  name(a: Args, id: string): string {
    const r = str(a.ref).replace(/^\$/, "");
    if (r) this.refs.set(r, id);
    return id;
  }
  /** $代號 換成 id */
  id(x: unknown): string {
    const t = str(x).trim();
    if (!t.startsWith("$")) return t;
    const id = this.refs.get(t.slice(1));
    if (!id) throw new ToolError(`沒有「${t}」這個代號：要先在前面的步驟用 ref 取名。`);
    return id;
  }
  ids(x: unknown): string[] {
    return list(x).map((i) => this.id(i));
  }
  needDelete(what: string) {
    if (!this.env.canDelete)
      throw new ToolError(`使用者沒有允許 AI 在這個工作區刪除，所以不能${what}。需要的話，請使用者到 Banyan 的「設定 › AI」把這個工作區改成「可以修改和刪除」。`);
  }
  board(x: unknown): string {
    const id = this.id(x);
    const v = this.v;
    if (!id) throw new ToolError("要給 board（白板的 id）。");
    if (isLoose(id) || !v.snap.boards[id] || v.h.boards.has(id)) throw new ToolError(`找不到白板（id: ${id}），可能已經刪除，或不給 AI 讀。請用 browse 或 search（kind: board）找。`);
    return this.editable(id);
  }
  editable(id: string): string {
    if (!this.s.canEditBoard(id)) throw new ToolError(`白板「${this.v.snap.boards[id]?.title || "未命名白板"}」只能檢視，AI 不能修改。`);
    return id;
  }
  card(x: unknown): string {
    const id = this.id(x);
    const v = this.v;
    if (!v.snap.cards[id] || v.h.cards.has(id)) throw new ToolError(`找不到卡片（id: ${id}），可能已經刪除，或不給 AI 讀。`);
    return id;
  }
  media(x: unknown): string {
    const id = this.id(x);
    const v = this.v;
    if (!v.snap.media[id] || v.h.media.has(id)) throw new ToolError(`找不到媒體（id: ${id}），可能已經刪除，或不給 AI 讀。`);
    return id;
  }
  /** 私人的東西放上分享的白板會讓別人看到：不做（spec「技術做法」的「拆開的工作區」） */
  noLeak(board: string, root: "cards" | "media" | "docs", id: string, name: string) {
    if (!this.s.isSharedBoard(board)) return;
    const d = this.s[root].docOf(id);
    if (d && this.s.partOf(d) === "")
      throw new ToolError(`「${name}」是使用者私人的，白板「${this.v.snap.boards[board]?.title || "未命名白板"}」有分享給別人，放上去會讓別人看到，所以不做。請使用者自己放。`);
  }
}

/** 照順序做每一步；哪一步不行就說是第幾步 */
export async function runOps(a: Args, run: (op: string, o: Args) => unknown, max = MAX): Promise<unknown[]> {
  const ops = Array.isArray(a.ops) ? (a.ops as Args[]) : [];
  if (!ops.length) throw new ToolError("ops 是空的：至少要一步。");
  if (ops.length > max) throw new ToolError(`一次最多 ${max} 步，這次有 ${ops.length} 步。請分成幾次。`);
  const out: unknown[] = [];
  for (const [i, o] of ops.entries()) {
    const op = str(o?.op);
    try {
      const r = await run(op, o ?? {});
      if (r !== undefined) out.push({ op, ...(str(o.ref) && { ref: str(o.ref) }), ...(r as object) });
    } catch (e) {
      if (e instanceof ToolError) throw new ToolError(`這次什麼都沒有改，因為第 ${i + 1} 步（${op || "沒有 op"}）：${e.message}`);
      throw e;
    }
  }
  return out;
}
export const unknownOp = (op: string, all: string[]) => new ToolError(`沒有「${op}」這個 op。可以用：${all.join(", ")}。`);
