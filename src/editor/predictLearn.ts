// 用使用者自己的文本訓練下一個字的模型（設定 → Typing → Learn from a folder）：
// Rust 列出資料夾裡的文字檔（`corpus_files`）、逐一讀進來（`corpus_read`），在這裡用 `NgramTrainer` 訓練，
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

/** 讀資料夾裡的文字檔訓練，取代之前的結果；onProgress(讀完幾個, 總共幾個) */
export async function learnFromFolder(dir: string, onProgress: (done: number, total: number) => void): Promise<LearnInfo> {
  const d = await loadPredictData();
  const dict = new Set([...d.phrases.values()].flat());
  const files = await invoke<{ path: string; size: number }[]>("corpus_files", { dir });
  const trainers = LANGS.map((lang) => new NgramTrainer(lang, dict, { cap: 3_000_000 }));
  let done = 0;
  for (const f of files) {
    try {
      const text = await invoke<string>("corpus_read", { path: f.path });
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
