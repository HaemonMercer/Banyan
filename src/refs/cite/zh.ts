// 中文文獻的 APA 第 7 版寫法：作者全名、全形標點。citeproc 只管外文，中文照這裡。
// 依據：陽明交大圖書館「APA 第 7 版引用格式指引」、臺師大《教育科學研究期刊》撰寫體例。
import { fullName, kindOf, leadOf, TYPE_NAMES, yearOf, type Csl, type RefName } from "../csl";
import type { CiteItem, Seg } from "./engine";

const HAN = /\p{Script=Han}/u;
/** 中文文獻：看語言欄；沒填就看標題（有假名、諺文的不算） */
export function isZh(c: Csl): boolean {
  const lang = c.language?.trim().toLowerCase();
  if (lang) return /^(zh|chi|zho|cmn|yue|中|繁|簡|正體|chinese)/.test(lang);
  const t = c.title || c["container-title"] || (c.author ?? []).map(fullName).join("");
  return HAN.test(t) && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(t);
}

const strokes = new Intl.Collator("zh-Hant-TW-u-co-stroke");
const people = (c: Csl) => (leadOf(c) ?? []).map(fullName).filter(Boolean);
const year = (c: Csl) => yearOf(c) ?? 0;
/** 照作者筆畫，再照年份、標題 */
export const byStroke = (a: Csl, b: Csl) => strokes.compare(people(a).join("、") || (a.title ?? ""), people(b).join("、") || (b.title ?? "")) || year(a) - year(b) || strokes.compare(a.title ?? "", b.title ?? "");

/** 獨立出版的（書名號）；不是的是篇名號 */
const whole = (c: Csl) => !["article-journal", "article-magazine", "article-newspaper", "chapter", "paper-conference", "post-weblog", "post", "webpage"].includes(c.type);

/** 每一篇在內文裡怎麼寫：作者幾位、年份後面的 a、b。list 是這份檔案引用的全部中文文獻，已經排好 */
export function zhLabels(list: Csl[]): Map<Csl, { who: string; year: string }> {
  const out = new Map<Csl, { who: string; year: string }>();
  const when = (c: Csl) => (yearOf(c) ? String(yearOf(c)) : "無日期");
  const short = (c: Csl, n: number) => {
    const p = people(c);
    if (!p.length) return c.title ? (whole(c) ? `《${c.title}》` : `〈${c.title}〉`) : "無作者";
    return p.length <= 2 || n >= p.length ? p.join("、") : `${p.slice(0, n).join("、")}等人`;
  };
  const full = (c: Csl) => people(c).join("、") || short(c, 1);
  for (const c of list) {
    // 縮寫一樣、作者其實不同：多寫幾位
    const rivals = list.filter((x) => x !== c && when(x) === when(c) && full(x) !== full(c));
    let n = 1;
    while (n < people(c).length && rivals.some((x) => short(x, n) === short(c, n))) n++;
    const same = list.filter((x) => when(x) === when(c) && full(x) === full(c));
    const tail = same.length > 1 ? String.fromCharCode(97 + (same.indexOf(c) % 26)) : "";
    out.set(c, { who: short(c, n), year: when(c) + (tail && !yearOf(c) ? `-${tail}` : tail) });
  }
  return out;
}

const UNITS: Record<string, string> = { chapter: "章", volume: "卷", issue: "期", section: "節", paragraph: "段", figure: "圖", table: "表", line: "行", note: "註" };
const place = (x: CiteItem) => {
  if (!x.locator) return "";
  const n = x.locator.replace(/(\d)\s*-\s*(\d)/g, "$1–$2");
  const unit = UNITS[x.label ?? ""];
  return !unit ? `，頁 ${n}` : unit === "圖" || unit === "表" || unit === "註" ? `，${unit} ${n}` : `，第 ${n} ${unit}`;
};

/** 括號裡的中文部分（不含括號） */
export function zhCite(list: CiteItem[], labels: ReturnType<typeof zhLabels>): string {
  const out: string[] = [];
  let last = "";
  for (const x of list) {
    const l = labels.get(x.csl)!;
    const tail = place(x) + (x.suffix ?? "");
    // 同一位作者接著寫年份就好
    if (last && last === l.who && !x.prefix && !x.yearOnly) out[out.length - 1] += `，${l.year}${tail}`;
    else out.push(`${x.prefix ?? ""}${x.yearOnly ? "" : `${l.who}，`}${l.year}${tail}`);
    last = tail || x.yearOnly ? "" : l.who;
  }
  return out.join("；");
}

const stop = (s: string) => (/[。？！?!]$/.test(s) ? s : `${s}。`);
/** 作者：20 位以內全部列，再多列前 19 位和最後一位 */
const names = (l: RefName[]) => {
  const p = l.map(fullName).filter(Boolean);
  return p.length > 20 ? `${p.slice(0, 19).join("、")}…${p[p.length - 1]}` : p.join("、");
};
const DAILY = new Set(["article-newspaper", "article-magazine", "webpage", "post-weblog", "post", "broadcast", "motion_picture", "speech", "interview"]);

/** 參考文獻裡的一篇 */
export function zhEntry(c: Csl, label: { year: string }): Seg[] {
  const out: Seg[] = [];
  const add = (t: string | undefined, b?: boolean) => void (t && out.push(b ? { t, b: true } : { t }));
  const lead = leadOf(c);
  const role = lead?.length ? (lead === c.director ? "（導演）" : lead === c.editor ? "（主編）" : lead === c.host ? "（主持人）" : "") : "";
  const parts = c.issued?.["date-parts"]?.[0] ?? [];
  const day = parts.length > 1 && label.year !== "無日期" && (DAILY.has(c.type) ? parts.slice(1) : c.type === "paper-conference" ? parts.slice(1, 2) : []);
  const when = `（${label.year}${day && day.length ? ` 年 ${day.map((n, i) => `${Number(n)} ${i ? "日" : "月"}`).join(" ")}` : ""}）。`;

  const title = c.title?.trim() || "無標題";
  const kind = kindOf(c);
  const edition = c.edition && (/^\d+$/.test(c.edition) ? `第 ${c.edition} 版` : c.edition);
  const by = c.translator?.length ? `${names(c.translator)}譯` : "";
  const note =
    c.type === "thesis"
      ? (c.genre ?? "學位論文")
      : c.type === "report"
        ? c.number
        : [by, edition].filter(Boolean).join("；");
  const plainTypes = ["book", "thesis", "report", "chapter", "article-journal", "article-magazine", "article-newspaper", "paper-conference", "webpage", "post-weblog", "document", "article", "legislation"];
  const medium = plainTypes.includes(kind) ? "" : `〔${TYPE_NAMES[kind]}〕`;
  const box = c["container-title"];
  const own = whole(c) || (c.type === "webpage" && !!box);
  const who = lead?.length ? names(lead) : "";

  if (who) {
    add(`${who}${role}${when}`);
    add(title, own);
    if (note) add(`（${note}）`);
    add(`${medium}${medium || note || !/[。？！?!]$/.test(title) ? "。" : ""}`);
  } else {
    // 沒有作者：標題放最前面
    add(title, own);
    add(`${note ? `（${note}）` : ""}${medium}${when}`);
  }

  const pages = c.page?.replace(/(\d)\s*-\s*(\d)/g, "$1–$2");
  const house = c.publisher && c.publisher !== who ? c.publisher : "";
  if (c.type === "article-journal" || c.type === "article-magazine") {
    if (box) {
      // 只有期沒有卷的期刊：期數寫在卷的位置
      const vol = c.volume ?? c.issue;
      add(`${box}${vol ? `，${vol}` : ""}`, true);
      add(`${c.volume && c.issue ? `（${c.issue}）` : ""}${pages ? `，${pages}` : ""}。`);
    }
  } else if (c.type === "chapter" || (c.type === "paper-conference" && box)) {
    if (box) {
      add(`載於${c.editor?.length && lead !== c.editor ? `${names(c.editor)}（主編），` : ""}`);
      add(box, true);
      add(`${pages ? `（頁 ${pages}）` : ""}。`);
    }
    if (house) add(stop(house));
  } else if (c.type === "paper-conference" || c.type === "speech") {
    const where = [c["event-title"], c["event-place"]].filter(Boolean).join("，");
    if (where) add(stop(where));
  } else if (c.type === "article-newspaper") {
    if (box) {
      add(box, true);
      add(`${pages ? `，${pages}` : ""}。`);
    }
  } else {
    for (const s of new Set([box, kind === "graphic" ? c.archive : "", house])) if (s) add(stop(s));
  }
  add(c.DOI ? `https://doi.org/${c.DOI.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")}` : c.URL);
  return out;
}
