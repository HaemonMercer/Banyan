// 用使用者自己的文本訓練下一個字的模型（設定 → Typing → Learn from a folder）：
// 桌面版由 Rust 列出資料夾裡的文字檔（`corpus_files`）、逐一讀進來（`corpus_read`）；網頁版與手機用瀏覽器選資料夾
// （`pickCorpusFiles`，檔案在瀏覽器裡讀，不上傳）。兩邊都在這裡用 `NgramTrainer` 訓練（`learnFromSources`），
// 結果存在資料夾的 `.banyan/predict/`（`predict_model_write`），啟動時 `loadFolderNgram` 讀回來交給 `setFolderNgram`。
import { invoke } from "@tauri-apps/api/core";
import { call } from "../shell/backend";
import { NgramTrainer, formatNgram, type NgramLang } from "./ngram";
import { loadPredictData, setFolderNgram } from "./predict";

const LANGS: NgramLang[] = ["zh", "en"];
const INFO_KEY = "banyan.predictFolder";

export interface LearnInfo {
  dir: string;
  files: number;
  /** 讀了幾個字元 */
  chars: number;
  at: string;
}

export function learnInfo(): LearnInfo | null {
  try {
    const v = JSON.parse(localStorage.getItem(INFO_KEY) ?? "null");
    return v && typeof v.dir === "string" ? v : null;
  } catch {
    return null;
  }
}

/** 啟動時讀回訓練好的模型（瀏覽器預覽沒有後端，就沒有） */
export async function loadFolderNgram(): Promise<void> {
  let read = false;
  let any = false;
  for (const lang of LANGS) {
    try {
      const text = await call<string>("predict_model_read", { lang });
      read = true;
      if (text.trim()) any = true;
      setFolderNgram(lang, text);
    } catch {
      // 沒有後端或檔案讀不到：當作沒有
    }
  }
  // 記錄在 localStorage、模型在資料夾裡：換了資料夾（新的沒有模型）就不要再顯示「學過」
  if (read && !any) {
    try {
      localStorage.removeItem(INFO_KEY);
    } catch {
      // 沒關係
    }
  }
}

/** 一次餵多少字（之後讓出主執行緒，畫面才不會卡住） */
const CHUNK = 200_000;
const pause = () => new Promise((r) => setTimeout(r, 0));

/** 這一段到哪裡結束：在 CHUNK 之前最近的換行或空白切開，詞與前文才不會被切斷；找不到就照 CHUNK（不切開代理對） */
function chunkEnd(text: string, start: number): number {
  const max = start + CHUNK;
  if (max >= text.length) return text.length;
  const nl = text.lastIndexOf("\n", max - 1);
  if (nl > start) return nl + 1;
  for (let k = max; k > start + CHUNK / 2; k--) if (/\s/.test(text[k - 1])) return k;
  const code = text.charCodeAt(max - 1);
  return code >= 0xd800 && code <= 0xdbff ? max + 1 : max;
}

/** 一個拿來訓練的文字檔：大小與讀內容的方法 */
export interface CorpusSource {
  size: number;
  read: () => Promise<string>;
}

/** 和 Rust 的 `collect_corpus` 相同：哪些副檔名、單檔多大、最多幾個檔案 */
const CORPUS_EXT = /\.(txt|md|markdown|text)$/i;
const CORPUS_MAX_BYTES = 64 * 1024 * 1024;
const CORPUS_MAX_FILES = 20000;

/** 瀏覽器選的檔案（含資料夾裡的）挑出可以訓練的：照 Rust 的規則略過 `.` 開頭與 node_modules 裡的 */
export function corpusFiles<F extends { name: string; size: number; webkitRelativePath?: string }>(files: Iterable<F>): F[] {
  const out: F[] = [];
  for (const f of files) {
    if (out.length >= CORPUS_MAX_FILES) break;
    const parts = (f.webkitRelativePath || f.name).split("/");
    if (parts.some((p) => p.startsWith(".") || p === "node_modules")) continue;
    if (CORPUS_EXT.test(f.name) && f.size <= CORPUS_MAX_BYTES) out.push(f);
  }
  return out;
}

/** 讀資料夾裡的文字檔訓練（桌面版：Rust 讀本機資料夾），取代之前的結果；onProgress(讀完幾個, 總共幾個) */
export async function learnFromFolder(dir: string, onProgress: (done: number, total: number) => void): Promise<LearnInfo> {
  const files = await invoke<{ path: string; size: number }[]>("corpus_files", { dir });
  return learnFromSources(
    dir,
    files.map((f) => ({ size: f.size, read: () => invoke<string>("corpus_read", { path: f.path }) })),
    onProgress,
  );
}

/**
 * 在瀏覽器裡選一個資料夾（網頁版、手機；不支援選資料夾的瀏覽器就是選好幾個檔案）；取消是 null。
 * 檔案只在這個分頁裡讀，不會上傳，只有訓練好的模型存到資料夾。
 */
export function pickCorpusFiles(): Promise<{ name: string; files: File[] } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ".txt,.md,.markdown,.text,text/plain,text/markdown";
    if ("webkitdirectory" in input) input.webkitdirectory = true;
    let settled = false;
    const finish = (v: { name: string; files: File[] } | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("focus", onFocus);
      resolve(v);
    };
    // 取消：有 cancel 事件的瀏覽器直接知道；舊的瀏覽器看視窗拿回焦點後還是沒有檔案
    const onFocus = () => setTimeout(() => (input.files?.length ? undefined : finish(null)), 500);
    input.addEventListener("cancel", () => finish(null));
    input.addEventListener("change", () => {
      const all = [...(input.files ?? [])];
      if (!all.length) return finish(null);
      const top = all[0].webkitRelativePath?.split("/")[0];
      finish({ name: top || (all.length === 1 ? all[0].name : `${all.length} files`), files: all });
    });
    window.addEventListener("focus", onFocus);
    input.click();
  });
}

/** 讀瀏覽器選的檔案訓練（網頁版、手機） */
export function learnFromFiles(name: string, files: File[], onProgress: (done: number, total: number) => void): Promise<LearnInfo> {
  const picked = corpusFiles(files);
  if (!picked.length) return Promise.reject("No .txt or .md files there");
  return learnFromSources(name, picked.map((f) => ({ size: f.size, read: () => f.text() })), onProgress);
}

/** 用這些文字檔訓練，取代之前的結果；`dir` 是顯示用的名稱 */
export async function learnFromSources(dir: string, files: CorpusSource[], onProgress: (done: number, total: number) => void): Promise<LearnInfo> {
  const d = await loadPredictData();
  const dict = new Set([...d.phrases.values()].flat());
  const trainers = LANGS.map((lang) => new NgramTrainer(lang, dict, { cap: 3_000_000 }));
  let done = 0;
  for (const f of files) {
    try {
      const text = await f.read();
      for (let i = 0; i < text.length; ) {
        const end = chunkEnd(text, i);
        const part = text.slice(i, end);
        for (const t of trainers) t.feed(part);
        i = end;
        await pause();
      }
    } catch {
      // 讀不到的檔案略過
    }
    onProgress(++done, files.length);
  }
  for (const t of trainers) {
    // 使用者的文本不多：出現兩次就留下
    const text = formatNgram(t.model({ minTotal: 2, minCount: 2, top: 8 }));
    await call("predict_model_write", { lang: t.lang, content: text });
    setFolderNgram(t.lang, text);
  }
  const info: LearnInfo = { dir, files: files.length, chars: trainers[0].chars, at: new Date().toISOString() };
  try {
    localStorage.setItem(INFO_KEY, JSON.stringify(info));
  } catch {
    // 記不住只是下次不顯示資料夾名稱
  }
  return info;
}

/** 刪掉訓練好的模型 */
export async function forgetFolder(): Promise<void> {
  for (const lang of LANGS) {
    await call("predict_model_write", { lang, content: "" });
    setFolderNgram(lang, "");
  }
  try {
    localStorage.removeItem(INFO_KEY);
  } catch {
    // 沒關係
  }
}
