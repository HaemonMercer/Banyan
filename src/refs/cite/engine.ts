// 引用排版：一份檔案裡全部的引用 → 內文的字和參考文獻。外文交給 citeproc（csl/ 裡的格式檔），中文照 zh.ts。
// 只在第一次用到時載入 citeproc（Word 的引用用，之後文件和卡片共用）。
import { stdTitles, type Csl } from "../csl";
import { byStroke, isZh, zhCite, zhEntry, zhLabels, zhPlace, type ZhStyle } from "./zh";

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

export type CiteStyle = "apa" | "apa-zh" | "chicago" | "ieee" | "mla";
/** csl：Zotero 認格式的代號，也是格式檔的名字 */
export const STYLES: { id: CiteStyle; name: string; sample: string; csl: string }[] = [
  { id: "apa", name: "APA 第 7 版", sample: "（王小明，2020）", csl: "apa" },
  { id: "apa-zh", name: "APA 第 7 版（中文在前）", sample: "（王小明，2020）", csl: "apa" },
  { id: "chicago", name: "Chicago（作者－年份）", sample: "（王小明 2020）", csl: "chicago-author-date" },
  { id: "ieee", name: "IEEE", sample: "[1]", csl: "ieee" },
  { id: "mla", name: "MLA 第 9 版", sample: "（王小明 12）", csl: "modern-language-association" },
];
const cslName = (s: CiteStyle) => STYLES.find((x) => x.id === s)!.csl;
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

const FILES: Record<string, () => Promise<{ default: string }>> = {
  apa: () => import("./csl/apa.csl?raw"),
  "chicago-author-date": () => import("./csl/chicago-author-date.csl?raw"),
  ieee: () => import("./csl/ieee.csl?raw"),
  "modern-language-association": () => import("./csl/modern-language-association.csl?raw"),
};
const ready = new Map<string, Citer>();
const loading = new Map<string, Promise<Citer>>();
/** 這種格式的排版；還沒載入是 null */
export const citer = (style: string) => (isStyle(style) ? (ready.get(cslName(style)) ?? null) : null);
export function loadCiter(style: CiteStyle): Promise<Citer> {
  const name = cslName(style);
  const had = loading.get(name);
  if (had) return had;
  const job = make(name);
  loading.set(name, job);
  job.then(
    (c) => ready.set(name, c),
    () => loading.delete(name),
  );
  return job;
}

/** Chicago 的格式檔沒檢查有沒有頁碼，citeproc 又把沒寫單位的當成頁：參考文獻裡的卷數會多印一次（vol. 8, 8） */
const NO_PAGE = /<else-if is-numeric="volume" locator="page"(?=>)/g;

async function make(name: string): Promise<Citer> {
  const [{ default: CSL }, { default: file }, { default: locale }] = await Promise.all([import("citeproc"), FILES[name](), import("./csl/locales-en-US.xml?raw")]);
  let data = new Map<string, Csl>();
  const engine = new CSL.Engine({ retrieveLocale: () => locale, retrieveItem: (key) => ({ ...stdTitles(data.get(key)!), id: key }) }, file.replace(NO_PAGE, '$& variable="locator"'), "en-US", true);
  type Cluster = Parameters<typeof engine.rebuildProcessorState>[0][number];
  const toCsl = (x: CiteItem) => ({ id: x.key, locator: x.locator, label: x.locator ? (x.label ?? "page") : undefined, prefix: x.prefix && `${x.prefix.trim()} `, suffix: x.suffix, "suppress-author": x.yearOnly || undefined });
  const run = (clusters: Cluster[]) => new Map(engine.rebuildProcessorState(clusters, "html").map(([id, , html]) => [id, segsOf(html)]));
  const entries = () => {
    const made = data.size ? engine.makeBibliography() : false;
    return made ? made[1].map((html, i) => ({ key: made[0].entry_ids[i][0], segs: merge(trim(segsOf(html))) })) : [];
  };

  /** 照號碼的（IEEE）：中文、外文一起編號，順序是第一次引用的先後 */
  const numbered = (all: Map<string, Csl>, list: CiteItem[][]): Laid => {
    data = all;
    engine.updateItems([...all.keys()]);
    const keys = [...all.keys()];
    const no = (x: CiteItem) => keys.indexOf(x.key) + 1;
    const plan = list.map((c) => (c.some((x) => x.prefix) ? c : [...c].sort((a, b) => no(a) - no(b))));
    const texts = run(plan.flatMap((c, n) => c.map((x, i) => ({ citationID: `${n}-${i}`, citationItems: [toCsl({ ...x, yearOnly: false })], properties: { noteIndex: 0 } }))));
    const cites = plan.map((c, n) => {
      const out: Seg[] = [];
      c.forEach((x, i) => {
        if (i) out.push({ t: ", " });
        const zh = isZh(all.get(x.key)!);
        out.push(...(zh ? [{ t: `${x.prefix ? `${x.prefix} ` : ""}[${no(x)}${x.locator ? `, ${zhPlace(x)}` : ""}]${x.suffix ?? ""}` }] : (texts.get(`${n}-${i}`) ?? [])));
      });
      return merge(out);
    });
    const bib = entries().map((b) => {
      const c = all.get(b.key)!;
      const body = isZh(c) ? zhEntry(c, "ieee") : numberOff(b.segs);
      return { key: b.key, segs: merge([{ t: `[${keys.indexOf(b.key) + 1}]\t` }, ...body]) };
    });
    return { cites, bib };
  };

  return {
    lay(style, list) {
      const all = new Map<string, Csl>();
      for (const c of list) for (const x of c) if (!all.has(x.key)) all.set(x.key, x.csl);
      if (style === "ieee") return numbered(all, list);
      const how: ZhStyle = style === "apa-zh" ? "apa" : style;
      const zhKeys = [...all.keys()].filter((k) => isZh(all.get(k)!)).sort((a, b) => byStroke(all.get(a)!, all.get(b)!));
      const zh = new Set(zhKeys);
      const labels = zhLabels(zhKeys.map((k) => all.get(k)!), how);
      data = new Map([...all].filter(([k]) => !zh.has(k)));
      engine.updateItems([...data.keys()]);

      // 一個括號裡：中文照筆畫在前、外文照字母在後；有前綴的照選的順序，不然「參見」會跑位
      const clusters: Cluster[] = [];
      const plan = list.map((c, n) => {
        // MLA 沒有年份：作者拿掉又沒有頁碼就什麼都不剩，所以照樣寫作者
        const items = c.map((x) => ({ ...x, csl: all.get(x.key)!, yearOnly: x.yearOnly && (style !== "mla" || !!x.locator) }));
        const keep = items.some((x) => x.prefix);
        const at = (x: CiteItem) => zhKeys.indexOf(x.key);
        if (!keep) items.sort((a, b) => (zh.has(a.key) && zh.has(b.key) ? at(a) - at(b) : Number(zh.has(b.key)) - Number(zh.has(a.key))));
        const runs: { zh: boolean; items: CiteItem[]; id: string }[] = [];
        for (const x of items) {
          const last = runs[runs.length - 1];
          if (last?.zh === zh.has(x.key)) last.items.push(x);
          else runs.push({ zh: zh.has(x.key), items: [x], id: `${n}-${runs.length}` });
        }
        for (const r of runs) if (!r.zh) clusters.push({ citationID: r.id, citationItems: r.items.map(toCsl), properties: { noteIndex: 0, unsorted: keep } });
        return runs;
      });
      const texts = run(clusters);
      const cites = plan.map((runs) => {
        const wide = runs.some((r) => r.zh);
        const out: Seg[] = [{ t: wide ? "（" : "(" }];
        runs.forEach((r, i) => {
          if (i) out.push({ t: "；" });
          out.push(...(r.zh ? [{ t: zhCite(r.items, labels, how) }] : bare(texts.get(r.id) ?? [])));
        });
        return merge([...out, { t: wide ? "）" : ")" }]);
      });

      const foreign = entries();
      let last = "";
      const native = zhKeys.map((key) => {
        const c = all.get(key)!;
        const segs = merge(zhEntry(c, how, labels.get(c)!, last));
        last = labels.get(c)!.all;
        return { key, segs };
      });
      return { cites, bib: style === "apa-zh" ? [...native, ...foreign] : [...foreign, ...native] };
    },
  };
}

/** 拿掉 citeproc 放在最前面的號碼 */
function numberOff(l: Seg[]): Seg[] {
  const out = l.map((s) => ({ ...s }));
  if (out[0]) out[0].t = out[0].t.replace(/^\[\d+\]\s*/, "");
  return out.filter((s) => s.t);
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
