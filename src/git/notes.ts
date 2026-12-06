import { ghRepoOf } from "./github";
import { repoKey } from "./tasks";

/**
 * Banyan Git 的提交筆記：每個提交有自己的一組筆記（像 Desk 的 Dock：好幾份、有標題、可以排順序），
 * 內容是 Markdown，畫面就是 Desk 筆記用的區塊編輯器。筆記可以引用程式碼（`codeRef.ts`）。純函式。
 *
 * 和其他資料一樣存在 Banyan 資料夾（`git/notes/`，Rust `git_note_files`／`git_note_write`）：一個儲存庫一個 JSON，
 * `{ <完整 SHA>: [ { id, title, text, updated } ] }`；有遠端的檔名是遠端（`git/notes/github.com%2Fowner%2Frepo.json`），
 * 沒有遠端的在 `git/notes/local/`（檔名是本機路徑）。本機路徑連到哪個遠端是每台電腦自己的，存在 App 設定資料夾的
 * `git-notes.json`（`{ links }`，Rust `git_notes_read`／`git_notes_write`）。舊版整份筆記都在 `git-notes.json`
 * 的 `repos`，讀的時候搬到資料夾（`notesFromFiles` 的 `legacy`）。第一版每個提交只有一份 `{ text, updated }`，
 * 讀的時候變成一份叫 Note 的筆記。
 * 鍵是完整的 SHA，所以 rebase、amend 之後的新提交沒有原本的筆記（舊的留在檔案裡，提交回來又看得到）。
 *
 * 同步到 Vault／Station（文件種類 `gitnotes`）：本機路徑在每台電腦不一樣，所以有遠端的儲存庫改用遠端當鍵
 * （`links`：本機路徑 → `github.com/owner/repo`，`linkRepo`；筆記存在 `repos["remote:github.com/owner/repo"]`，
 * 同一個遠端的好幾個 clone 共用）。一個遠端是一份同步文件，內容是 `{ <SHA>: [筆記…] }`（`syncDocs`／`withSyncDoc`），
 * 伺服器與 `vaultDocs.ts` 照最上層欄位（每個提交）三方合併。沒有遠端的儲存庫只在這台電腦。
 */

export interface NoteDoc {
  /** 這個提交裡不重複（`n1`、`n2`…） */
  id: string;
  /** 空的顯示成 Untitled */
  title: string;
  /** Markdown 原文，照使用者打的存 */
  text: string;
  /** 最後修改時間（毫秒） */
  updated: number;
}

/** 某個儲存庫每個提交的筆記（鍵是小寫的完整 SHA；陣列順序＝分頁順序） */
export type RepoNotes = Record<string, NoteDoc[]>;

export interface NotesFile {
  /** 鍵是本機路徑（`repoKey`）或 `remote:<同步 id>` */
  repos: Record<string, RepoNotes>;
  /** 本機路徑（`repoKey`）→ 同步 id（遠端，`syncIdOf`） */
  links: Record<string, string>;
}

export const EMPTY_NOTES: NotesFile = { repos: {}, links: {} };
const REMOTE = "remote:";
const NO_REPO: RepoNotes = {};
const NO_NOTES: NoteDoc[] = [];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isSha = (s: string) => /^[0-9a-f]{7,64}$/i.test(s);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const time = (v: unknown) => (typeof v === "number" && v > 0 ? v : 0);
/** 只有空白的內容等於沒寫 */
export const isBlankNote = (text: string) => !text.trim();
/** 沒有標題也沒寫東西的筆記（存檔時不留） */
const isEmptyNote = (n: NoteDoc) => !n.title.trim() && isBlankNote(n.text);

/** 一個儲存庫的筆記（檔案裡的與同步文件的都用它讀） */
function parseRepoNotes(v: unknown): RepoNotes {
  const notes: RepoNotes = {};
  if (!isObj(v)) return notes;
  for (const [sha, raw] of Object.entries(v)) {
    if (!isSha(sha)) continue;
    // 第一版：一個提交一份 { text, updated }
    const list = Array.isArray(raw) ? raw : isObj(raw) && !isBlankNote(str(raw.text)) ? [{ id: "n1", title: "Note", text: raw.text, updated: raw.updated }] : [];
    const seen = new Set<string>();
    const docs: NoteDoc[] = [];
    for (const n of list) {
      if (!isObj(n)) continue;
      let id = str(n.id);
      if (!id || seen.has(id)) id = newNoteId([...seen].map((x) => ({ id: x })));
      seen.add(id);
      const doc = { id, title: str(n.title), text: str(n.text), updated: time(n.updated) };
      if (!isEmptyNote(doc)) docs.push(doc);
    }
    if (docs.length) notes[sha.toLowerCase()] = docs;
  }
  return notes;
}

/** 同步 id 的寫法：`host/owner/repo`，小寫 */
const isSyncId = (s: string) => /^[a-z0-9.-]+(:\d+)?\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(s);

export function parseNotesFile(text: string): NotesFile {
  let o: unknown;
  try {
    o = JSON.parse(text || "{}");
  } catch {
    return EMPTY_NOTES;
  }
  if (!isObj(o)) return EMPTY_NOTES;
  const repos: Record<string, RepoNotes> = {};
  for (const [k, v] of Object.entries(isObj(o.repos) ? o.repos : {})) {
    const notes = parseRepoNotes(v);
    const key = k.startsWith(REMOTE) ? k.toLowerCase() : repoKey(k);
    if (Object.keys(notes).length) repos[key] = notes;
  }
  const links: Record<string, string> = {};
  if (isObj(o.links)) for (const [k, v] of Object.entries(o.links)) if (typeof v === "string" && isSyncId(v)) links[repoKey(k)] = v;
  return { repos, links };
}

/** 只留寫了東西的筆記；SHA 照順序（同步文件的內容要固定，不然每次都像改過） */
function keptNotes(notes: RepoNotes): RepoNotes {
  const kept: RepoNotes = {};
  for (const sha of Object.keys(notes).sort()) {
    const docs = notes[sha].filter((n) => !isEmptyNote(n)).map((n) => ({ id: n.id, title: n.title, text: n.text, updated: n.updated }));
    if (docs.length) kept[sha] = docs;
  }
  return kept;
}

/* ─── 檔案：Banyan 資料夾的 `git/notes/` ＋ App 設定資料夾的 `git-notes.json` ─── */

/** 資料夾裡的筆記檔：遠端 → 內容、沒有遠端的儲存庫（本機路徑）→ 內容（和 `api.ts` 的 `NoteFiles` 一樣） */
export interface NoteFilesData {
  remote: Record<string, string>;
  local: Record<string, string>;
}

/** 筆記的鍵是哪一個檔案 */
export function fileOfKey(key: string): { key: string; local: boolean } {
  return key.startsWith(REMOTE) ? { key: key.slice(REMOTE.length), local: false } : { key, local: true };
}

/** 一個筆記檔的內容（沒有筆記是空字串＝刪掉檔案；排版過，用別的程式打開也看得懂） */
export function repoFileText(notes: RepoNotes): string {
  const kept = keptNotes(notes);
  return Object.keys(kept).length ? `${JSON.stringify(kept, null, 2)}\n` : "";
}

/** 讀檔：設定檔（`links`，舊版還有 `repos`）＋資料夾的筆記檔。`legacy` 是設定檔裡舊版的筆記的鍵（要寫成檔案） */
export function notesFromFiles(config: string, files: NoteFilesData): { file: NotesFile; legacy: string[] } {
  const old = parseNotesFile(config);
  const repos: Record<string, RepoNotes> = {};
  const add = (key: string, text: string) => {
    let notes: RepoNotes = {};
    try {
      notes = parseRepoNotes(JSON.parse(text || "{}"));
    } catch {
      return;
    }
    if (Object.keys(notes).length) repos[key] = repos[key] ? mergeRepoNotes(repos[key], notes) : notes;
  };
  for (const [id, text] of Object.entries(files.remote)) add(REMOTE + id.toLowerCase(), text);
  for (const [path, text] of Object.entries(files.local)) add(repoKey(path), text);
  const legacy = Object.keys(old.repos);
  for (const k of legacy) repos[k] = repos[k] ? mergeRepoNotes(repos[k], old.repos[k]) : old.repos[k];
  return { file: { repos, links: old.links }, legacy };
}

/** 寫檔：所有的筆記檔（`notesFromFiles` 的反過來；測試與整份搬家用） */
export function notesToFiles(f: NotesFile): NoteFilesData {
  const out: NoteFilesData = { remote: {}, local: {} };
  for (const [k, notes] of Object.entries(f.repos)) {
    const text = repoFileText(notes);
    if (!text) continue;
    const { key, local } = fileOfKey(k);
    (local ? out.local : out.remote)[key] = text;
  }
  return out;
}

/** 設定檔的內容：只有這台的 `links` */
export const formatNotesConfig = (f: NotesFile) => JSON.stringify({ links: f.links }, null, 2);

/** 前後兩份之間哪些鍵（檔案）的筆記變了 */
export function changedKeys(a: NotesFile, b: NotesFile): string[] {
  if (a.repos === b.repos) return [];
  return [...new Set([...Object.keys(a.repos), ...Object.keys(b.repos)])].filter((k) => a.repos[k] !== b.repos[k]);
}

/** 筆記存在哪個鍵：連上遠端的用 `remote:<id>`，否則是本機路徑 */
function storeKey(f: NotesFile, path: string): string {
  const id = f.links[repoKey(path)];
  return id ? REMOTE + id : repoKey(path);
}

/** 某個儲存庫的所有筆記 */
export const repoNotes = (f: NotesFile, path: string): RepoNotes => f.repos[storeKey(f, path)] ?? NO_REPO;

/** 某個提交的筆記（沒有是空陣列） */
export const notesOf = (notes: RepoNotes, sha: string): NoteDoc[] => notes[sha.toLowerCase()] ?? NO_NOTES;

/** 某個提交有沒有寫了東西的筆記（清單的圖示、分頁的點） */
export const hasNotes = (list: NoteDoc[]) => list.some((n) => !isEmptyNote(n));

/** 換掉一個提交的整組筆記；沒變回傳原本的物件 */
export function withNotes(f: NotesFile, path: string, sha: string, list: NoteDoc[]): NotesFile {
  const key = storeKey(f, path);
  const id = sha.toLowerCase();
  const notes = f.repos[key] ?? NO_REPO;
  if ((notes[id] ?? NO_NOTES) === list) return f;
  if (!list.length) {
    if (!notes[id]) return f;
    const { [id]: _gone, ...rest } = notes;
    return withRepo(f, key, rest);
  }
  return { ...f, repos: { ...f.repos, [key]: { ...notes, [id]: list } } };
}

/** 換掉一個鍵的整組筆記（空的拿掉） */
function withRepo(f: NotesFile, key: string, notes: RepoNotes): NotesFile {
  const { [key]: _old, ...others } = f.repos;
  return { ...f, repos: Object.keys(notes).length ? { ...others, [key]: notes } : others };
}

/* ─── 同步（Vault／Station 的 `gitnotes`） ─── */

/** 遠端網址 → 同步 id（`github.com/owner/repo`，小寫）；不是網路上的儲存庫是 null */
export function syncIdOf(url: string): string | null {
  const r = ghRepoOf(url);
  if (!r) return null;
  const id = `${r.host}/${r.owner}/${r.repo}`.toLowerCase();
  return isSyncId(id) ? id : null;
}

/** 儲存庫的同步 id：origin 優先，再來是第一個認得的遠端 */
export function repoSyncId(remotes: { name: string; url: string }[]): string | null {
  const order = [...remotes.filter((r) => r.name === "origin"), ...remotes.filter((r) => r.name !== "origin")];
  for (const r of order) {
    const id = syncIdOf(r.url);
    if (id) return id;
  }
  return null;
}

/** 兩組筆記合在一起（連上遠端時，本機的和同步來的）：同一個提交的筆記都留著，一模一樣的只留一份，id 撞了就換一個 */
export function mergeRepoNotes(a: RepoNotes, b: RepoNotes): RepoNotes {
  const out: RepoNotes = { ...a };
  for (const [sha, list] of Object.entries(b)) {
    let cur = out[sha] ?? [];
    for (const n of list) {
      if (cur.some((m) => m.title === n.title && m.text === n.text)) continue;
      cur = cur.some((m) => m.id === n.id) ? [...cur, { ...n, id: newNoteId(cur) }] : [...cur, n];
    }
    out[sha] = cur;
  }
  return out;
}

/** 本機的儲存庫連上同步 id：路徑底下的筆記搬到 `remote:<id>`（和已經同步來的合在一起）；沒變回傳原本的物件 */
export function linkRepo(f: NotesFile, path: string, id: string | null): NotesFile {
  const key = repoKey(path);
  if (!id || !isSyncId(id) || f.links[key] === id) return f;
  const from = storeKey(f, path);
  const to = REMOTE + id;
  const merged = mergeRepoNotes(f.repos[to] ?? NO_REPO, f.repos[from] ?? NO_REPO);
  // 換了遠端（改名、換主機）：原本的同步文件留著（別的 clone 可能還在用），只複製過來
  let next: NotesFile = { ...f, links: { ...f.links, [key]: id } };
  if (!from.startsWith(REMOTE)) next = withRepo(next, from, NO_REPO);
  return withRepo(next, to, merged);
}

/** 一個遠端的同步文件內容（沒有筆記是空字串） */
export function repoNotesText(notes: RepoNotes): string {
  const kept = keptNotes(notes);
  return Object.keys(kept).length ? JSON.stringify(kept) : "";
}

/** 所有連上遠端的儲存庫的同步文件（id → 內容） */
export function syncDocs(f: NotesFile): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, notes] of Object.entries(f.repos)) {
    if (!k.startsWith(REMOTE)) continue;
    const text = repoNotesText(notes);
    if (text) out[k.slice(REMOTE.length)] = text;
  }
  return out;
}

/** 寫回同步來的一份（空字串＝刪掉）；沒變回傳原本的物件。這台還沒打開那個儲存庫也先存著，連上時就看得到 */
export function withSyncDoc(f: NotesFile, id: string, text: string): NotesFile {
  const key = REMOTE + id.toLowerCase();
  let notes: RepoNotes = {};
  if (text.trim()) {
    try {
      notes = parseRepoNotes(JSON.parse(text));
    } catch {
      return f;
    }
  }
  if (repoNotesText(f.repos[key] ?? NO_REPO) === repoNotesText(notes)) return f;
  return withRepo(f, key, notes);
}

/* ─── 一個提交的一組筆記（陣列的純函式） ─── */

/** 沒用過的 id */
export function newNoteId(list: { id: string }[]): string {
  let max = 0;
  for (const n of list) {
    const m = /^n(\d+)$/.exec(n.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `n${max + 1}`;
}

/** 新筆記的預設標題：Note、Note 2、Note 3… */
export function nextTitle(list: NoteDoc[]): string {
  const used = new Set(list.map((n) => n.title.trim().toLowerCase()));
  if (!used.has("note")) return "Note";
  for (let i = 2; ; i++) if (!used.has(`note ${i}`)) return `Note ${i}`;
}

/** 加一份筆記（放在 after 後面，沒給是最後）；回傳新的清單與新筆記 */
export function addNote(list: NoteDoc[], now: number, opts: { title?: string; text?: string; after?: string } = {}): [NoteDoc[], NoteDoc] {
  const doc: NoteDoc = { id: newNoteId(list), title: opts.title ?? nextTitle(list), text: opts.text ?? "", updated: now };
  const at = opts.after ? list.findIndex((n) => n.id === opts.after) : -1;
  const next = at < 0 ? [...list, doc] : [...list.slice(0, at + 1), doc, ...list.slice(at + 1)];
  return [next, doc];
}

/** 改一份筆記的標題或內容；沒變回傳原本的陣列 */
export function editNote(list: NoteDoc[], id: string, patch: { title?: string; text?: string }, now: number): NoteDoc[] {
  const i = list.findIndex((n) => n.id === id);
  if (i < 0) return list;
  const n = list[i];
  const title = patch.title ?? n.title;
  const text = patch.text ?? n.text;
  if (title === n.title && text === n.text) return list;
  const next = [...list];
  next[i] = { ...n, title, text, updated: now };
  return next;
}

/** 拿掉一份筆記；回傳新的清單、拿掉的筆記與原本的位置（Undo 用 insertNote 放回去） */
export function removeNote(list: NoteDoc[], id: string): [NoteDoc[], NoteDoc | null, number] {
  const i = list.findIndex((n) => n.id === id);
  if (i < 0) return [list, null, -1];
  return [[...list.slice(0, i), ...list.slice(i + 1)], list[i], i];
}

/** 放回一份筆記（Undo）：id 被用掉了就換一個 */
export function insertNote(list: NoteDoc[], doc: NoteDoc, index: number): NoteDoc[] {
  const d = list.some((n) => n.id === doc.id) ? { ...doc, id: newNoteId(list) } : doc;
  const i = Math.max(0, Math.min(list.length, index));
  return [...list.slice(0, i), d, ...list.slice(i)];
}

/** 把一份筆記搬到 index（搬之前的位置）；沒變回傳原本的陣列 */
export function moveNote(list: NoteDoc[], id: string, index: number): NoteDoc[] {
  const from = list.findIndex((n) => n.id === id);
  if (from < 0) return list;
  const to = Math.max(0, Math.min(list.length, index));
  if (to === from || to === from + 1) return list;
  const rest = [...list.slice(0, from), ...list.slice(from + 1)];
  const at = to > from ? to - 1 : to;
  return [...rest.slice(0, at), list[from], ...rest.slice(at)];
}

/** 在筆記最後接一段 Markdown（前面空一行） */
export function appendMarkdown(text: string, md: string): string {
  const base = text.replace(/\s+$/, "");
  return `${base ? `${base}\n\n` : ""}${md.replace(/\s+$/, "")}\n`;
}

/** 搜尋用：所有筆記的標題與內容 */
export const notesText = (list: NoteDoc[]) => list.map((n) => `${n.title}\n${n.text}`).join("\n");

/** 標題（空的是 Untitled） */
export const noteTitle = (n: NoteDoc) => n.title.trim() || "Untitled";

/** 清單上的提示：第一行有字的，拿掉 Markdown 的前綴（標題、清單、引言、任務） */
export function noteSummary(text: string, max = 80): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  const s = line
    .trim()
    .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]\]\s+|\{[ x<o-]\}\s+)?|\d+[.)]\s+)/, "")
    .trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** 清單圖示的提示：每份筆記一行「標題 — 第一行」 */
export function notesHint(list: NoteDoc[]): string {
  return list
    .filter((n) => !isEmptyNote(n))
    .map((n) => {
      const s = noteSummary(n.text, 60);
      return s ? `${noteTitle(n)} — ${s}` : noteTitle(n);
    })
    .join("\n");
}
