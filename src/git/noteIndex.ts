import { searchWords } from "../util/basics";
import { codeHref, normRef, parseCodeHref, type CodeRef } from "./codeRef";
import { noteSummary, type NoteDoc, type RepoNotes } from "./notes";

/**
 * Git 的 Notes 頁（一個儲存庫所有提交的筆記）：攤平、搜尋、依提交或依引用的檔案分組。純函式。
 * 依檔案分組看的是筆記裡的程式碼引用（`codeRef.ts` 的 `code:` 連結），不是提交改了哪些檔案。
 */

/** 一份筆記和它所在的提交 */
export interface NoteEntry {
  /** 小寫的完整 SHA */
  sha: string;
  note: NoteDoc;
}

/** 所有寫了東西的筆記（沒標題也沒內容的不算） */
export function allNotes(notes: RepoNotes): NoteEntry[] {
  const out: NoteEntry[] = [];
  for (const [sha, list] of Object.entries(notes)) for (const note of list) if (note.title.trim() || note.text.trim()) out.push({ sha, note });
  return out;
}

/** Markdown 連結的網址：`](code:…)`、`](<code:…>)`，後面可以有標題 */
const LINK = /\]\(\s*<?(code:[^\s)>]+)>?/gi;

/** 筆記裡的程式碼引用，照出現的順序、不重複 */
export function noteCodeRefs(text: string): CodeRef[] {
  const seen = new Set<string>();
  const out: CodeRef[] = [];
  for (const m of text.matchAll(LINK)) {
    const ref = parseCodeHref(m[1]);
    if (!ref) continue;
    const k = codeHref(ref);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(normRef(ref));
  }
  return out;
}

/** 搜尋：每個字都要出現在標題、內容或 extra（提交的標題、作者、SHA）裡 */
export function matchNote(e: NoteEntry, q: string, extra = ""): boolean {
  const words = searchWords(q);
  if (!words.length) return true;
  const hay = `${e.note.title}\n${e.note.text}\n${e.sha}\n${extra}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** 最後修改的在前 */
const byUpdated = (a: NoteEntry, b: NoteEntry) => b.note.updated - a.note.updated;

export interface CommitGroup {
  sha: string;
  /** 照分頁的順序 */
  notes: NoteDoc[];
}

/**
 * 依提交分組：新的提交在前（timeOf 給提交時間，秒）；不知道時間的（還沒讀到、rebase 掉了）排在最後，
 * 依筆記最後修改的時間。組裡照原本分頁的順序（entries 的順序）。
 */
export function groupByCommit(entries: NoteEntry[], timeOf: (sha: string) => number | undefined): CommitGroup[] {
  const map = new Map<string, NoteDoc[]>();
  for (const e of entries) {
    const list = map.get(e.sha);
    if (list) list.push(e.note);
    else map.set(e.sha, [e.note]);
  }
  const latest = (notes: NoteDoc[]) => Math.max(...notes.map((n) => n.updated));
  return [...map.entries()]
    .map(([sha, notes]) => ({ sha, notes }))
    .sort((a, b) => {
      const ta = timeOf(a.sha);
      const tb = timeOf(b.sha);
      if (ta !== undefined && tb !== undefined) return tb - ta || a.sha.localeCompare(b.sha);
      if (ta !== undefined) return -1;
      if (tb !== undefined) return 1;
      return latest(b.notes) - latest(a.notes) || a.sha.localeCompare(b.sha);
    });
}

/** 一份筆記引用了某個檔案的哪些地方 */
export interface FileHit {
  entry: NoteEntry;
  /** 這個檔案的引用（照出現的順序；沒有行號＝整個檔案） */
  refs: CodeRef[];
}

export interface FileGroup {
  path: string;
  hits: FileHit[];
}

/** 依引用的檔案分組：一份筆記引用了好幾個檔案就出現在每一組；沒有引用的另外列。檔案照路徑排，組裡最近修改的在前 */
export function groupByFile(entries: NoteEntry[]): { files: FileGroup[]; unlinked: NoteEntry[] } {
  const map = new Map<string, FileHit[]>();
  const unlinked: NoteEntry[] = [];
  for (const entry of [...entries].sort(byUpdated)) {
    const refs = noteCodeRefs(entry.note.text);
    if (!refs.length) {
      unlinked.push(entry);
      continue;
    }
    const byPath = new Map<string, CodeRef[]>();
    for (const r of refs) byPath.set(r.path, [...(byPath.get(r.path) ?? []), r]);
    for (const [path, rs] of byPath) {
      const hits = map.get(path);
      if (hits) hits.push({ entry, refs: rs });
      else map.set(path, [{ entry, refs: rs }]);
    }
  }
  const files = [...map.entries()].map(([path, hits]) => ({ path, hits })).sort((a, b) => a.path.localeCompare(b.path));
  return { files, unlinked };
}

/** 行號範圍的文字：`11-15`、`7`；整個檔案是 null */
export const rangeText = (r: CodeRef): string | null => (r.start ? `${r.start}${r.end ? `-${r.end}` : ""}` : null);

/** 清單上的第一行（拿掉引用連結的 Markdown，只留標籤） */
export function entrySummary(text: string, max = 90): string {
  const plain = text.replace(/\[`+\s?([^`]*?)\s?`+\]\(\s*<?code:[^)]*\)/g, "$1");
  return noteSummary(plain, max);
}

/** 時間軸上的一個提交和它的筆記（沒有筆記是空陣列） */
export interface AxisCommit {
  sha: string;
  notes: NoteDoc[];
}

/**
 * Notes 頁的提交時間軸：history（歷史裡的提交，照 git log 的順序）每個一列，帶上它寫了東西的筆記（照分頁的順序）；
 * onlyNotes 只留有筆記的。有筆記卻不在 history 裡的（還沒讀到的舊提交、rebase 掉的）放在 rest，照 `groupByCommit` 排。
 */
export function commitAxis(
  history: string[],
  entries: NoteEntry[],
  onlyNotes: boolean,
  timeOf: (sha: string) => number | undefined,
): { rows: AxisCommit[]; rest: AxisCommit[] } {
  const groups = groupByCommit(entries, timeOf);
  const notesBy = new Map(groups.map((g) => [g.sha, g.notes]));
  const seen = new Set<string>();
  const rows: AxisCommit[] = [];
  for (const raw of history) {
    const sha = raw.toLowerCase();
    if (seen.has(sha)) continue;
    seen.add(sha);
    const notes = notesBy.get(sha) ?? [];
    if (onlyNotes && !notes.length) continue;
    rows.push({ sha, notes });
  }
  const rest = groups.filter((g) => !seen.has(g.sha)).map((g) => ({ sha: g.sha, notes: g.notes }));
  return { rows, rest };
}
