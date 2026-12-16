// 哪些互動畫布可以動（spec「效能」）：只有看得到的、最多 4 塊；超過的先停最久沒碰的。
// 停著的先留在原地，記憶體裡最多留 8 塊，再多就關掉、只顯示最後一格的圖。

/** run 在動；hold 停著、畫面還在；off 關掉，只有圖 */
export type Mode = "run" | "hold" | "off";
export const MAX_RUN = 4;
export const MAX_KEEP = 8;

interface One {
  id: string;
  want: boolean;
  /** 還沒有最後一格的圖 */
  blank: boolean;
  at: number;
  mode: Mode;
  set(m: Mode): void;
}

/** 依序決定每一塊的狀態；list 是照「最近碰過」排好的。沒輪到又還沒有圖的，一次一塊先跑出第一格 */
export function plan(list: { id: string; want: boolean; blank?: boolean; mode: Mode }[]): Record<string, Mode> {
  const out: Record<string, Mode> = {};
  const go = list.filter((o) => o.want).slice(0, MAX_RUN);
  const first = list.find((o) => o.want && o.blank && !go.includes(o));
  if (first) go.push(first);
  go.forEach((o) => (out[o.id] = "run"));
  let keep = MAX_KEEP - go.length;
  for (const o of list) if (!out[o.id]) out[o.id] = o.mode !== "off" && keep-- > 0 ? "hold" : "off";
  return out;
}

const all = new Map<string, One>();
let clock = 0;
let due = false;

function settle() {
  if (due) return;
  due = true;
  queueMicrotask(() => {
    due = false;
    const list = [...all.values()].sort((a, b) => b.at - a.at);
    const next = plan(list.map((o) => ({ ...o, want: o.want && !document.hidden })));
    for (const o of list) if (next[o.id] !== o.mode) o.set((o.mode = next[o.id]));
  });
}
if (typeof document !== "undefined") document.addEventListener("visibilitychange", settle);

/** key 每個畫面各一個：同一塊可能同時在兩個地方 */
export function join(key: string, set: (m: Mode) => void) {
  all.set(key, { id: key, want: false, blank: false, at: ++clock, mode: "off", set });
  return {
    want(v: boolean) {
      const o = all.get(key);
      if (!o || o.want === v) return;
      o.want = v;
      settle();
    },
    blank(v: boolean) {
      const o = all.get(key);
      if (!o || o.blank === v) return;
      o.blank = v;
      settle();
    },
    touch() {
      const o = all.get(key);
      if (o) o.at = ++clock;
      settle();
    },
    leave() {
      all.delete(key);
      settle();
    },
  };
}

// ---------- 上次害 Banyan 關掉的，下次先不播放 ----------
const KEY = "banyan.sketch.boot";
const booting = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
};
const suspects = new Set(booting());
const forget = () => localStorage.removeItem(KEY);
export const crashed = (id: string) => suspects.has(id);
export function boot(id: string, on: boolean) {
  const list = booting().filter((x) => x !== id);
  if (on) list.push(id);
  else suspects.delete(id);
  localStorage.setItem(KEY, JSON.stringify(list));
}
if (typeof window !== "undefined") {
  forget();
  window.addEventListener("pagehide", forget);
}

// ---------- 最後一格的圖：只存在這台裝置 ----------
const mem = new Map<string, string>();
const MOST = 300;
let db: Promise<IDBDatabase> | null = null;
const open = () =>
  (db ??= new Promise((ok, no) => {
    const r = indexedDB.open("banyan-sketch", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("posters", { keyPath: "id" }).createIndex("at", "at");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));

export async function loadPoster(id: string): Promise<string> {
  if (mem.has(id)) return mem.get(id)!;
  try {
    const store = (await open()).transaction("posters").objectStore("posters");
    const url = await new Promise<string>((ok) => {
      const r = store.get(id);
      r.onsuccess = () => ok((r.result as { url: string } | undefined)?.url ?? "");
      r.onerror = () => ok("");
    });
    if (!mem.has(id)) mem.set(id, url);
    return mem.get(id)!;
  } catch {
    return "";
  }
}
export const posterOf = (id: string) => mem.get(id) ?? "";
export async function savePoster(id: string, url: string) {
  mem.set(id, url);
  try {
    const store = (await open()).transaction("posters", "readwrite").objectStore("posters");
    store.put({ id, url, at: Date.now() });
    const n = store.count();
    n.onsuccess = () => {
      let extra = n.result - MOST;
      if (extra <= 0) return;
      const c = store.index("at").openCursor();
      c.onsuccess = () => {
        if (!c.result || extra-- <= 0) return;
        c.result.delete();
        c.result.continue();
      };
    };
  } catch {
    /* 存不了就算了，下次重新畫 */
  }
}

// ---------- 從選單、Floating Bar 找到正在跑的那一塊 ----------
export interface Handle {
  restart(): void;
  /** 拉滑桿途中：先換畫面，放開才存 */
  live(name: string, code: string): void;
  /** 現在這一格 */
  shot(): Promise<string>;
}
const handles = new Map<string, Handle>();
export const setHandle = (id: string, h: Handle | null) => void (h ? handles.set(id, h) : handles.delete(id));
export const sketchHandle = (id: string) => handles.get(id);
