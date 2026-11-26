// 訓練內建的「下一個字」模型（src/editor/predict/zh-ngram.txt、en-ngram.txt）：
//   node scripts/train-predict.ts zh <文本.txt> [最多幾 MB]
//   node scripts/train-predict.ts en <文本.txt> [最多幾 MB]
// 文本是純文字（UTF-8），內建的模型用維基百科（Hugging Face 的 wikimedia/wikipedia，CC BY-SA 4.0）。
// 中文會先用 opencc-js 轉成台灣繁體，分詞用 phrases.txt。演算法在 src/editor/ngram.ts。
import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import * as OpenCC from "opencc-js";
import { NgramTrainer, type NgramLang } from "../src/editor/ngram.ts";

const [lang, file, maxMb] = process.argv.slice(2) as [NgramLang, string, string?];
if ((lang !== "zh" && lang !== "en") || !file) {
  console.error("usage: node scripts/train-predict.ts zh|en <text file> [max MB]");
  process.exit(1);
}
const out = join(import.meta.dirname, "..", "src", "editor", "predict");
const limit = (Number(maxMb) || Infinity) * 1024 * 1024;

const dict = new Set(
  readFileSync(join(out, "phrases.txt"), "utf8")
    .split("\n")
    .map((w) => w.trim())
    .filter(Boolean),
);
// 台灣習慣寫「台」：轉換結果的「臺」一律換成「台」
const cn2tw = OpenCC.Converter({ from: "cn", to: "twp" });
const toTw = lang === "zh" ? (s: string) => cn2tw(s).replaceAll("臺", "台") : (s: string) => s;
const trainer = new NgramTrainer(lang, dict, { cap: 8_000_000 });

const started = Date.now();
let read = 0;
let next = 50 * 1024 * 1024;
const lines = createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
for await (const line of lines) {
  read += Buffer.byteLength(line) + 1;
  // 只用有句子的行：沒有句號的多半是標題（英文標題每個字大寫開頭，會教錯大小寫）
  if (/[.!?。！？]/.test(line)) trainer.feed(toTw(line));
  if (read > next) {
    console.log(`${(read / 1048576).toFixed(0)} MB, ${((Date.now() - started) / 1000).toFixed(0)} s`);
    next += 50 * 1024 * 1024;
  }
  if (read > limit) break;
}

const text = trainer.finish(lang === "zh" ? { minTotal: 30, minCount: 8, minShare: 0.01, top: 8 } : { minTotal: 30, minCount: 8, minShare: 0.015, top: 8 });
const name = `${lang}-ngram.txt`;
writeFileSync(join(out, name), text);
console.log(`${name}: ${text.split("\n").length - 1} contexts, ${(Buffer.byteLength(text) / 1048576).toFixed(1)} MB`);
