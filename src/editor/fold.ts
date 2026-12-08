/**
 * 收合清單項目的子項目（使用者：「希望父物件和子物件是一個整體」，選了「Collapse children」）：
 * 有子項目（或項目裡的段落）的項目左邊有三角形，點了把它裡面的東西藏起來，再點打開。
 *
 * 只是畫面的狀態，不寫進 Markdown（原始碼照舊）。記在 localStorage，一份文件一組；
 * 項目用「第一行的文字＋同樣文字的第幾個」認，所以上面的行增減、搬動項目都還認得到；
 * 改了收合著的項目自己的文字由 Editor 換成新的鍵（`migrateFolds`）。
 */
import type { ParsedDoc, Unit } from "./markdown";

const KEY = "banyan.folds";
/** 最多記幾份文件（最舊的先丟） */
const MAX_DOCS = 300;

/** 項目第一行的文字（拿掉縮排、清單標記、任務標記），當收合的鍵 */
function itemText(line: string): string {
  return line
    .replace(/^\s*(?:[-+*]|\d{1,9}[.)])[ \t]*/, "")
    .replace(/^(?:\[[ xX]\]|\{[ x<\-o]\})[ \t]*/, "")
    .trim();
}

/** 有子項目（或項目裡的段落）的項目 → 收合的鍵 */
export function foldKeys(doc: ParsedDoc): Map<number, string> {
  const out = new Map<number, string>();
  const seen = new Map<string, number>();
  for (const u of doc.blocks) {
    if (u.kind !== "item" || !u.list) continue;
    const text = itemText(doc.lines[u.start] ?? "");
    const n = seen.get(text) ?? 0;
    seen.set(text, n + 1);
    if (u.list.group > u.end) out.set(u.start, `${text}#${n}`);
  }
  return out;
}

/** 收合著的項目：它（第一行）之後到子項目結束都藏起來 */
export function hiddenStarts(doc: ParsedDoc, keys: Map<number, string>, folded: ReadonlySet<string>): Set<number> {
  const out = new Set<number>();
  for (const u of doc.blocks) {
    const k = keys.get(u.start);
    if (!k || !folded.has(k) || !u.list) continue;
    for (const b of doc.blocks) if (b.start >= u.end && b.start < u.list.group) out.add(b.start);
  }
  return out;
}

/** 包著 start 的收合項目（要打開它們，start 才看得到） */
export function foldsAround(doc: ParsedDoc, keys: Map<number, string>, folded: ReadonlySet<string>, start: number): string[] {
  return doc.blocks
    .filter((u: Unit) => u.list && u.start < start && u.list.group > start && folded.has(keys.get(u.start) ?? ""))
    .map((u) => keys.get(u.start)!);
}

/**
 * 文件改了之後：同一行的項目換了鍵（改了它自己的文字）、舊的鍵又不在了，就把收合跟過去。
 * 沒變就回傳同一個 Set。
 */
export function migrateFolds(before: Map<number, string>, after: Map<number, string>, folded: ReadonlySet<string>): ReadonlySet<string> {
  if (!folded.size) return folded;
  const now = new Set(after.values());
  let out: Set<string> | null = null;
  for (const [start, k] of before) {
    if (!folded.has(k) || now.has(k)) continue;
    const next = after.get(start);
    out ??= new Set(folded);
    out.delete(k);
    if (next) out.add(next);
  }
  return out ?? folded;
}

type Store = Record<string, string[]>;

function readStore(): Store {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Store) : {};
  } catch {
    return {};
  }
}

/** 這份文件收合著的項目 */
export function loadFolds(doc: string | null): Set<string> {
  if (!doc) return new Set();
  const v = readStore()[doc];
  return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
}

/** 記住（空的就拿掉這份文件） */
export function saveFolds(doc: string | null, folded: ReadonlySet<string>): void {
  if (!doc) return;
  const store = readStore();
  delete store[doc];
  if (folded.size) store[doc] = [...folded];
  const names = Object.keys(store);
  for (const n of names.slice(0, Math.max(0, names.length - MAX_DOCS))) delete store[n];
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // 存不下就只在這次有效
  }
}
