// 下一個字的 n-gram 模型：從大量文本歸納「前面幾個字 → 接下來打的字」的次數。
//
// - 中文：以字為單位的前文（最多 3 個字）→ 接下來的詞（用詞庫分詞；游標在詞中間時是詞的其餘部分，
//   沒有詞就是單字）。所以「我們明」後面會預測「天」，「明天」後面會預測「見」、「早上」。
// - 英文：前面 1～2 個字（小寫）→ 下一個字。字之間只能有空白（跟 `wordAfter` 一樣）。
//
// 訓練是 `NgramTrainer`（開發時 scripts/train-predict.ts 用維基百科訓練內建的模型；
// App 的設定可以選一個資料夾，用使用者自己的文本再訓練一份）。
// 檔案格式每行一個前文：`前文<Tab>總次數<Tab>字 次數 字 次數…`（依次數由多到少）。
// 預測時從最長的前文開始查，越短的權重越低（stupid backoff），幾份模型的分數加起來。
// 這個檔案不能 import 別的模組：scripts/train-predict.ts 直接用 Node 執行它。
// **改規則時要一起改 ime/src/engine/ngram.rs。**

export type NgramLang = "zh" | "en";

/** 中文前文最多幾個字、英文最多幾個字 */
export const ZH_ORDER = 3;
export const EN_ORDER = 2;
/** 短一級的前文的權重 */
const BACKOFF = 0.4;

export interface NgramRow {
  total: number;
  /** 依次數由多到少 */
  next: [string, number][];
}

export type NgramModel = Map<string, NgramRow>;

const HAN = /[㐀-鿿豈-﫿]+/g;
const isHan = (c: string) => /^[㐀-鿿豈-﫿]$/.test(c);
/** 一串只用空白隔開的英文字 */
const EN_RUN = /[A-Za-z]+(?:'[A-Za-z]+)?(?:[ \t]+[A-Za-z]+(?:'[A-Za-z]+)?)*/g;
const EN_WORD = /[A-Za-z]+(?:'[A-Za-z]+)?/g;

/** 前文用小寫；`I` 開頭的（I、I'm）保留大寫 */
const enKey = (w: string) => (w === "I" || w.startsWith("I'") ? w : w.toLowerCase());
/** 下一個字：大寫開頭的專有名詞（不在一串的開頭）保留大小寫 */
const enNext = (w: string, first: boolean) => (!first && /^[A-Z][a-z]/.test(w) ? w : enKey(w));

/** 詞庫正向最長比對分詞：回傳每個詞的 [開始, 結束) */
export function segment(chars: string[], dict: Set<string>, maxLen = 4): [number, number][] {
  const out: [number, number][] = [];
  let i = 0;
  while (i < chars.length) {
    let len = 1;
    for (let l = Math.min(maxLen, chars.length - i); l >= 2; l--) {
      if (dict.has(chars.slice(i, i + l).join(""))) {
        len = l;
        break;
      }
    }
    out.push([i, i + len]);
    i += len;
  }
  return out;
}

export interface TrainOptions {
  /** 記憶體裡最多幾筆，超過就丟掉次數少的（預設 600 萬） */
  cap?: number;
}

export interface FinishOptions {
  /** 前文至少出現幾次 */
  minTotal?: number;
  /** 下一個字至少出現幾次 */
  minCount?: number;
  /** 下一個字至少佔前文的比例 */
  minShare?: number;
  /** 每個前文最多留幾個 */
  top?: number;
}

/** 逐段餵文本、最後輸出模型檔；記憶體有上限（lossy counting：超過上限就丟掉次數少的） */
export class NgramTrainer {
  /** `前文\t下一個` → 次數；`前文\t`（空的下一個）是前文的總次數 */
  private counts = new Map<string, number>();
  private floor = 1;
  private cap: number;
  private dict: Set<string>;
  readonly lang: NgramLang;
  chars = 0;

  // 不用建構子參數屬性：Node 直接執行 TypeScript 時不支援
  constructor(lang: NgramLang, dict: Set<string> = new Set(), opts: TrainOptions = {}) {
    this.lang = lang;
    this.dict = dict;
    this.cap = opts.cap ?? 6_000_000;
  }

  private add(ctx: string, next: string) {
    const k = ctx + "\t" + next;
    this.counts.set(k, (this.counts.get(k) ?? 0) + 1);
    const t = ctx + "\t";
    this.counts.set(t, (this.counts.get(t) ?? 0) + 1);
    if (this.counts.size > this.cap) this.prune();
  }

  private prune() {
    for (const [k, n] of this.counts) if (n <= this.floor) this.counts.delete(k);
    if (this.counts.size > this.cap * 0.6) this.floor++;
  }

  feed(text: string) {
    this.chars += text.length;
    if (this.lang === "zh") this.feedZh(text);
    else this.feedEn(text);
  }

  private feedZh(text: string) {
    for (const m of text.matchAll(HAN)) {
      const c = [...m[0]];
      const words = segment(c, this.dict);
      // 前文要從詞的開頭算起：「光明|天文臺」不能教「明天」後面接「文臺」
      const starts = new Set(words.map(([s]) => s));
      for (const [s, e] of words) {
        for (let i = Math.max(s, 1); i < e; i++) {
          const next = c.slice(i, e).join("");
          for (let k = 1; k <= ZH_ORDER && i - k >= 0; k++) {
            if (starts.has(i - k)) this.add(c.slice(i - k, i).join(""), next);
          }
        }
      }
    }
  }

  private feedEn(text: string) {
    for (const m of text.matchAll(EN_RUN)) {
      const w = m[0].match(EN_WORD)!;
      for (let i = 1; i < w.length; i++) {
        // 單一字母（縮寫、編號）不當下一個字，a 和 I 除外
        if (w[i].length === 1 && !/^[aI]$/.test(w[i])) continue;
        const next = enNext(w[i], false);
        for (let k = 1; k <= EN_ORDER && i - k >= 0; k++) this.add(w.slice(i - k, i).map(enKey).join(" "), next);
      }
    }
  }

  /** 整理成模型（篩掉次數太少的） */
  model(opts: FinishOptions = {}): NgramModel {
    const { minTotal = 2, minCount = 2, minShare = 0, top = 8 } = opts;
    const rows: NgramModel = new Map();
    for (const [k, n] of this.counts) {
      const tab = k.indexOf("\t");
      const ctx = k.slice(0, tab);
      const next = k.slice(tab + 1);
      let row = rows.get(ctx);
      if (!row) rows.set(ctx, (row = { total: 0, next: [] }));
      if (next) row.next.push([next, n]);
      else row.total = n;
    }
    for (const [ctx, r] of rows) {
      if (this.lang === "en") r.next = mergeCase(r.next);
      r.next = r.next
        .filter(([, n]) => n >= minCount && n >= r.total * minShare)
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(0, top);
      if (r.total < minTotal || !r.next.length) rows.delete(ctx);
    }
    return rows;
  }

  /** 整理成模型檔的文字 */
  finish(opts: FinishOptions = {}): string {
    return formatNgram(this.model(opts));
  }
}

/** 同一個字的大小寫寫法（標題裡的 You、句中的 you）合併，用次數多的寫法 */
function mergeCase(next: [string, number][]): [string, number][] {
  const by = new Map<string, { best: string; top: number; sum: number }>();
  for (const [w, n] of next) {
    const k = w.toLowerCase();
    const e = by.get(k);
    if (!e) by.set(k, { best: w, top: n, sum: n });
    else {
      e.sum += n;
      if (n > e.top || (n === e.top && w === k)) [e.best, e.top] = [w, n];
    }
  }
  return [...by.values()].map((e) => [e.best, e.sum]);
}

export function formatNgram(model: NgramModel): string {
  const lines: string[] = [];
  for (const ctx of [...model.keys()].sort()) {
    const r = model.get(ctx)!;
    lines.push(`${ctx}\t${r.total}\t${r.next.map(([w, n]) => `${w} ${n}`).join(" ")}`);
  }
  return lines.length ? lines.join("\n") + "\n" : "";
}

export function parseNgram(text: string): NgramModel {
  const out: NgramModel = new Map();
  for (const line of text.split("\n")) {
    const a = line.indexOf("\t");
    const b = line.indexOf("\t", a + 1);
    if (a <= 0 || b < 0) continue;
    const f = line.slice(b + 1).trim().split(" ");
    const next: [string, number][] = [];
    for (let i = 0; i + 1 < f.length; i += 2) next.push([f[i], Number(f[i + 1]) || 1]);
    out.set(line.slice(0, a), { total: Number(line.slice(a + 1, b)) || 1, next });
  }
  return out;
}

/** 游標前的中文前文，長的在前（["我們明", "們明", "明"]）；最後一個字不是中文就是空的 */
export function zhContexts(before: string): string[] {
  const m = /[㐀-鿿豈-﫿]+$/.exec(before);
  if (!m) return [];
  const c = [...m[0]].slice(-ZH_ORDER);
  return c.map((_, i) => c.slice(i).join(""));
}

/** 游標前剛打完的英文字（後面空一格）當前文，長的在前（["want to", "to"]） */
export function enContexts(before: string): string[] {
  const m = /(?:^|[^A-Za-z0-9'])([A-Za-z]+(?:'[A-Za-z]+)?(?:[ \t][A-Za-z]+(?:'[A-Za-z]+)?)*) $/.exec(before);
  if (!m) return [];
  const w = m[1].split(/[ \t]/).slice(-EN_ORDER).map(enKey);
  return w.map((_, i) => w.slice(i).join(" "));
}

/** 一份模型與它的權重（使用者自己的文本比內建的重） */
export interface WeightedModel {
  model: NgramModel;
  weight: number;
}

/**
 * 各個候選字的分數：每份模型從最長的前文查起，每短一級乘 0.4，
 * 分數＝權重 × 次數 ÷ 前文總次數，全部加起來。keep 可以篩掉不要的字。
 */
export function ngramScores(models: WeightedModel[], contexts: string[], keep?: (w: string) => boolean): Map<string, number> {
  const score = new Map<string, number>();
  for (const { model, weight } of models) {
    contexts.forEach((ctx, d) => {
      const row = model.get(ctx);
      if (!row) return;
      const f = (weight * BACKOFF ** d) / row.total;
      for (const [w, n] of row.next) {
        if (keep && !keep(w)) continue;
        score.set(w, (score.get(w) ?? 0) + n * f);
      }
    });
  }
  return score;
}

/** 依分數排序取前 limit 個（同分照先出現的） */
export function topScores(score: Map<string, number>, limit: number): string[] {
  return [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([w]) => w);
}

export const hanOnly = (w: string) => [...w].every(isHan);
