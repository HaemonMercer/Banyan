// 引用排版：一份檔案裡全部的引用 → 內文的字和參考文獻。外文交給 citeproc（apa.csl），中文照 zh.ts。
// 只在第一次用到時載入 citeproc（Word 的引用用，之後文件和卡片共用）。
import type { Csl } from "../csl";
import { byStroke, isZh, zhCite, zhEntry, zhLabels } from "./zh";

/** 一小段同樣格式的字 */
export interface Seg {
  t: string;
  b?: boolean;
  i?: boolean;
  sup?: boolean;
}
export const segText = (l: Seg[]) => l.map((s) => s.t).join("");

/** 引用裡的一篇 */
export interface CiteItem {
  /** 同一篇文獻的 key 一樣 */
  key: string;
  csl: Csl;
  locator?: string;
  /** 頁以外的單位（章、圖…），照 CSL 的名字 */
  label?: string;
  prefix?: string;
  suffix?: string;
  /** 作者已經寫在句子裡，只顯示年份 */
  yearOnly?: boolean;
}

export type CiteStyle = "apa" | "apa-zh";
export const STYLES: { id: CiteStyle; name: string; sample: string }[] = [
  { id: "apa", name: "APA 第 7 版", sample: "（王小明，2020）" },
  { id: "apa-zh", name: "APA 第 7 版（中文在前）", sample: "（王小明，2020）" },
];
export const isStyle = (s: string): s is CiteStyle => STYLES.some((x) => x.id === s);

export interface Laid {
  /** 每一個引用的字，順序和傳進來的一樣 */
  cites: Seg[][];
  bib: { key: string; segs: Seg[] }[];
}
export interface Citer {
  lay(style: CiteStyle, list: CiteItem[][]): Laid;
}

/** citeproc 給的 HTML → 一段段的字 */
export function segsOf(html: string): Seg[] {
  const out: Seg[] = [];
  const open: string[] = [];
  for (const [, close, tag, attrs, text] of html.matchAll(/<(\/?)([a-z]+)([^>]*)>|([^<]+)/g)) {
    if (tag) {
      if (close) open.pop();
      else open.push(tag === "span" && /italic/.test(attrs) ? "i" : tag === "span" && /font-style:\s*normal/.test(attrs) ? "n" : tag);
      continue;
    }
    const t = text.replace(/&#(x?)([0-9a-f]+);/gi, (_, x: string, n: string) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&(amp|lt|gt|quot|nbsp);/g, (_, n: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " })[n]!);
    const slant = Math.max(open.lastIndexOf("i"), open.lastIndexOf("em")) > open.lastIndexOf("n");
    const s: Seg = { t, ...(slant && { i: true }), ...(open.includes("b") && { b: true }), ...(open.includes("sup") && { sup: true }) };
    const last = out[out.length - 1];
    if (last && !last.i === !s.i && !last.b === !s.b && !last.sup === !s.sup) last.t += t;
    else out.push(s);
  }
  return out;
}

/** 去掉外層的半形括號 */
function bare(l: Seg[]): Seg[] {
  const out = l.map((s) => ({ ...s }));
  if (!out.length || !out[0].t.startsWith("(") || !out[out.length - 1].t.endsWith(")")) return out;
  out[0].t = out[0].t.slice(1);
  out[out.length - 1].t = out[out.length - 1].t.slice(0, -1);
  return out.filter((s) => s.t);
}

let ready: Citer | null = null;
let loading: Promise<Citer> | null = null;
export const citer = () => ready;
export const loadCiter = () =>
  (loading ??= make().then(
    (c) => (ready = c),
    (e) => {
      loading = null;
      throw e;
    },
  ));

async function make(): Promise<Citer> {
  const [{ default: CSL }, { default: style }, { default: locale }] = await Promise.all([import("citeproc"), import("./csl/apa.csl?raw"), import("./csl/locales-en-US.xml?raw")]);
  let data = new Map<string, Csl>();
  const engine = new CSL.Engine({ retrieveLocale: () => locale, retrieveItem: (key) => ({ ...data.get(key), id: key }) }, style, "en-US", true);

  return {
    lay(order, list) {
      const all = new Map<string, Csl>();
      for (const c of list) for (const x of c) if (!all.has(x.key)) all.set(x.key, x.csl);
      const zhKeys = [...all.keys()].filter((k) => isZh(all.get(k)!)).sort((a, b) => byStroke(all.get(a)!, all.get(b)!));
      const zh = new Set(zhKeys);
      const labels = zhLabels(zhKeys.map((k) => all.get(k)!));
      data = new Map([...all].filter(([k]) => !zh.has(k)));
      engine.updateItems([...data.keys()]);

      // 一個括號裡：中文照筆畫在前、外文照字母在後；有前綴的照選的順序，不然「參見」會跑位
      const clusters: Parameters<typeof engine.rebuildProcessorState>[0] = [];
      const plan = list.map((c, n) => {
        const items = c.map((x) => ({ ...x, csl: all.get(x.key)! }));
        const keep = items.some((x) => x.prefix);
        const at = (x: CiteItem) => zhKeys.indexOf(x.key);
        if (!keep) items.sort((a, b) => (zh.has(a.key) && zh.has(b.key) ? at(a) - at(b) : Number(zh.has(b.key)) - Number(zh.has(a.key))));
        const runs: { zh: boolean; items: CiteItem[]; id: string }[] = [];
        for (const x of items) {
          const last = runs[runs.length - 1];
          if (last?.zh === zh.has(x.key)) last.items.push(x);
          else runs.push({ zh: zh.has(x.key), items: [x], id: `${n}-${runs.length}` });
        }
        for (const r of runs)
          if (!r.zh)
            clusters.push({
              citationID: r.id,
              citationItems: r.items.map((x) => ({ id: x.key, locator: x.locator, label: x.locator ? (x.label ?? "page") : undefined, prefix: x.prefix && `${x.prefix.trim()} `, suffix: x.suffix, "suppress-author": x.yearOnly || undefined })),
              properties: { noteIndex: 0, unsorted: keep },
            });
        return runs;
      });
      const texts = new Map(engine.rebuildProcessorState(clusters, "html").map(([id, , html]) => [id, html]));
      const cites = plan.map((runs) => {
        const wide = runs.some((r) => r.zh);
        const out: Seg[] = [{ t: wide ? "（" : "(" }];
        runs.forEach((r, i) => {
          if (i) out.push({ t: "；" });
          out.push(...(r.zh ? [{ t: zhCite(r.items, labels) }] : bare(segsOf(texts.get(r.id) ?? ""))));
        });
        return merge([...out, { t: wide ? "）" : ")" }]);
      });

      const made = data.size ? engine.makeBibliography() : false;
      const foreign = made ? made[1].map((html, i) => ({ key: made[0].entry_ids[i][0], segs: merge(trim(segsOf(html))) })) : [];
      const native = zhKeys.map((key) => ({ key, segs: merge(zhEntry(all.get(key)!, labels.get(all.get(key)!)!)) }));
      return { cites, bib: order === "apa-zh" ? [...native, ...foreign] : [...foreign, ...native] };
    },
  };
}

/** citeproc 的每一篇前後有換行和空白 */
function trim(l: Seg[]): Seg[] {
  const out = l.map((s) => ({ ...s, t: s.t.replace(/\s*\n\s*/g, "") })).filter((s) => s.t);
  if (out.length) {
    out[0].t = out[0].t.trimStart();
    out[out.length - 1].t = out[out.length - 1].t.trimEnd();
  }
  return out;
}
function merge(l: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const s of l) {
    const last = out[out.length - 1];
    if (last && !last.i === !s.i && !last.b === !s.b && !last.sup === !s.sup) last.t += s.t;
    else if (s.t) out.push({ ...s });
  }
  return out;
}
