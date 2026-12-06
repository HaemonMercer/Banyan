import { useEffect, useState } from "react";
import { onDataChanged } from "../shell/dataWatch";
import { gitApi } from "./api";
import type { Remote } from "./model";
import {
  changedKeys,
  fileOfKey,
  formatNotesConfig,
  linkRepo,
  notesFromFiles,
  notesOf,
  parseNotesFile,
  repoFileText,
  repoNotes,
  repoSyncId,
  syncDocs,
  withNotes,
  withSyncDoc,
  type NoteDoc,
  type NotesFile,
  type RepoNotes,
} from "./notes";

/**
 * 所有儲存庫的提交筆記在記憶體裡只有一份：第一次用到時讀，改了以後稍等一下寫回（和 `useTasks.ts` 一樣）。
 * History 的清單（筆記圖示、搜尋）、Note 分頁與 Notes 頁都經過這裡，所以畫面一致。
 *
 * 存檔和其他資料一樣在 Banyan 資料夾：一個儲存庫一個檔案（`git/notes/`，`notes.ts` 的 `repoFileText`），
 * 只寫改了的那幾個（和上次寫出去的 `saved` 比）；本機路徑連到哪個遠端寫在 App 設定資料夾的 `git-notes.json`。
 * 舊版整份筆記都在 `git-notes.json`：讀的時候搬到資料夾，檔案都寫好了才把設定檔改成只有 `links`。
 * 資料夾被別的程式改了（同步資料夾、Station 的家目錄）：沒有還沒寫出去的修改就重新讀那一份。
 *
 * Vault／Station 的同步也經過這裡（`notesSyncSource`，App 登入時動態載入）：這台改了通知 `onNotesEdited`，
 * 同步來的用 `set` 寫回。
 */

let file: NotesFile | null = null;
/** 上次寫到（或從）資料夾與設定檔的樣子：和 file 比就知道要寫哪些檔案 */
let saved: NotesFile | null = null;
/** 設定檔裡還有舊版的筆記：搬到資料夾後要把設定檔改成只有 links */
let configDirty = false;
let loading: Promise<NotesFile> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let writing: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();
/** 這台改了筆記（不含同步寫回的）：App 拿來叫 Vault 同步 */
const edited = new Set<() => void>();

function changed(local: boolean) {
  save();
  for (const l of listeners) l();
  if (local) for (const l of edited) l();
}

function load(): Promise<NotesFile> {
  loading ??= Promise.all([gitApi.notesRead().catch(() => ""), gitApi.noteFiles().catch(() => ({ remote: {}, local: {} }))]).then(([config, files]) => {
    const { file: f, legacy } = notesFromFiles(config, files);
    // 資料夾裡現在的樣子（不含設定檔裡舊版的筆記）：舊版的會被當成改了而寫出去
    saved = notesFromFiles(formatNotesConfig(parseNotesFile(config)), files).file;
    file = f;
    if (legacy.length) {
      configDirty = true;
      save();
    }
    watchFolder();
    return f;
  });
  return loading;
}

/** 把和 saved 不一樣的檔案寫出去（一次一輪，不同時寫） */
async function writeOut() {
  if (!file || !saved) return;
  const target = file;
  let next = saved;
  let ok = true;
  for (const k of changedKeys(saved, target)) {
    const text = repoFileText(target.repos[k] ?? {});
    const done = () => {
      const { [k]: _old, ...rest } = next.repos;
      next = { ...next, repos: target.repos[k] ? { ...rest, [k]: target.repos[k] } : rest };
    };
    if (text === repoFileText(saved.repos[k] ?? {})) {
      done();
      continue;
    }
    const { key, local } = fileOfKey(k);
    try {
      await gitApi.noteFileWrite(key, local, text);
      done();
    } catch (e) {
      ok = false;
      console.error(`Couldn't save Git notes (${key})`, e);
    }
  }
  // 筆記檔都寫好了才改設定檔（舊版的筆記才不會兩邊都沒有）
  if (ok && (configDirty || target.links !== saved.links)) {
    try {
      await gitApi.notesWrite(formatNotesConfig(target));
      next = { ...next, links: target.links };
      configDirty = false;
    } catch (e) {
      console.error("Couldn't save Git notes settings", e);
    }
  }
  saved = next;
}

function flush(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  writing = writing.then(writeOut);
  return writing;
}

function save() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flush(), 400);
}

// 關掉視窗前把還沒寫的筆記寫出去
if (typeof window !== "undefined") window.addEventListener("pagehide", () => timer && void flush());

/** 資料夾裡的筆記檔被別的程式改了：這一份沒有還沒寫出去的修改就讀進來（自己寫的內容一樣，略過） */
let watching = false;
function watchFolder() {
  if (watching) return;
  watching = true;
  onDataChanged((docs) => {
    const ids = docs.filter((d) => d.kind === "gitnotes").map((d) => d.key);
    if (!ids.length) return;
    void gitApi.noteFiles().then((files) => {
      if (!file || !saved) return;
      let next = file;
      for (const id of ids) {
        const k = `remote:${id.toLowerCase()}`;
        // 這台還有沒寫出去的修改：留著這台的（寫出去時蓋過去）
        if (repoFileText(file.repos[k] ?? {}) !== repoFileText(saved.repos[k] ?? {})) continue;
        next = withSyncDoc(next, id, files.remote[id] ?? "");
        saved = withSyncDoc(saved, id, files.remote[id] ?? "");
      }
      if (next === file) return;
      file = next;
      for (const l of listeners) l();
      for (const l of edited) l();
    });
  });
}

/** 改一個提交的一組筆記（`notes.ts` 的 addNote／editNote…）；回傳改之前的（Undo 用）。
 * 還沒讀好不能寫：整份寫回會蓋掉檔案裡別的筆記 */
export function changeNotes(path: string, sha: string, fn: (list: NoteDoc[]) => NoteDoc[]): NoteDoc[] | null {
  if (!file) return null;
  const before = notesOf(repoNotes(file, path), sha);
  const next = withNotes(file, path, sha, fn(before));
  if (next === file) return before;
  file = next;
  changed(true);
  return before;
}

/** 儲存庫連上它的遠端（同步用的鍵，`notes.ts` 的 `linkRepo`）：Git 打開儲存庫、讀到遠端時呼叫 */
export function linkNotesRepo(path: string, remotes: Remote[]) {
  const id = repoSyncId(remotes);
  if (!id) return;
  if (!file) return void load().then(() => linkNotesRepo(path, remotes));
  const next = linkRepo(file, path, id);
  if (next === file) return;
  file = next;
  changed(true);
}

/** 讀好筆記檔（Vault 同步開始前要等它：還沒讀好的種類那一輪會被略過，拉到的變更就漏掉了） */
export async function notesReady(): Promise<void> {
  await load();
}

/** 這台改了筆記時通知（回傳取消的函式） */
export function onNotesEdited(fn: () => void): () => void {
  edited.add(fn);
  return () => void edited.delete(fn);
}

/**
 * Vault 同步的文件來源（`drawer/vault.ts` 的 `DocSource`，種類 `gitnotes`）：id 是遠端（`github.com/owner/repo`），
 * 內容是那個遠端所有提交的筆記。還沒讀好是 null（這一輪略過）。
 */
export function notesSyncSource(): { get: () => Record<string, string> | null; set: (id: string, text: string) => void } {
  void load();
  return {
    get: () => (file ? syncDocs(file) : null),
    set: (id, text) => {
      if (!file) return;
      const next = withSyncDoc(file, id, text);
      if (next === file) return;
      file = next;
      changed(false);
    },
  };
}

/** 某個儲存庫的筆記（還沒讀好是 null） */
export function useRepoNotes(path: string): RepoNotes | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    if (!file) void load().then(l);
    return () => void listeners.delete(l);
  }, []);
  return file ? repoNotes(file, path) : null;
}
