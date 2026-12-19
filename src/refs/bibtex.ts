// BibTeX 的讀寫（spec「新增文獻」的匯入檔案、「匯出與複製」）。讀進來轉成 CSL-JSON，寫出去從 CSL-JSON 轉。
import { cleanDoi, parseTitleTag, titleTag, type AltTitle, kindByName, kindOf, KIND_GENRE, normalize, parseName, TYPE_NAMES, type Csl, type CslType, type NameKey, type RefName, type RefType } from "./csl";

export interface Parsed {
  csl: Csl;
  /** 檔案裡的標籤（BibTeX 的 keywords、RIS 的 KW） */
  tags: string[];
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

const TYPES: Record<string, RefType> = {
  article: "article-journal",
  software: "software",
  dataset: "dataset",
  movie: "motion_picture",
  video: "motion_picture",
  music: "song",
  audio: "song",
  performance: "performance",
  artwork: "graphic",
  image: "graphic",
  patent: "patent",
  legislation: "legislation",
  legal: "legislation",
  law: "legislation",
  unpublished: "manuscript",
  book: "book",
  booklet: "book",
  mvbook: "book",
  inbook: "chapter",
  incollection: "chapter",
  inproceedings: "paper-conference",
  conference: "paper-conference",
  phdthesis: "thesis",
  mastersthesis: "thesis",
  thesis: "thesis",
  techreport: "report",
  report: "report",
  online: "webpage",
  electronic: "webpage",
  www: "webpage",
};

// ---------- 讀 ----------

/** 讀一整個 .bib 檔：回傳每一篇；看不懂的條目略過 */
export function parseBibtex(text: string): Parsed[] {
  const strings: Record<string, string> = { ...Object.fromEntries(Object.keys(MONTHS).map((m) => [m, m])) };
  const out: Parsed[] = [];
  let i = 0;
  while (true) {
    const at = text.indexOf("@", i);
    if (at < 0) break;
    const m = /^@\s*([A-Za-z]+)\s*([{(])/.exec(text.slice(at, at + 40));
    if (!m) {
      i = at + 1;
      continue;
    }
    const kind = m[1].toLowerCase();
    const open = at + m[0].length - 1;
    const end = matchClose(text, open);
    if (end < 0) break;
    const inner = text.slice(open + 1, end);
    i = end + 1;
    if (kind === "comment" || kind === "preamble") continue;
    if (kind === "string") {
      const f = fields(inner, strings, false);
      Object.assign(strings, Object.fromEntries(Object.entries(f.values).map(([k, v]) => [k.toLowerCase(), v])));
      continue;
    }
    const f = fields(inner, strings, true);
    out.push(toCsl(kind, f.key, f.values));
  }
  return out;
}

/** 對應的右括號位置；括號裡的引號不算 */
function matchClose(s: string, open: number): number {
  const close = s[open] === "{" ? "}" : ")";
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "{" || (c === "(" && close === ")")) depth++;
    else if (c === "}" || (c === ")" && close === ")")) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** 條目裡面：「key, name = value, ...」 */
function fields(s: string, strings: Record<string, string>, withKey: boolean): { key: string; values: Record<string, string> } {
  let i = 0;
  let key = "";
  if (withKey) {
    const comma = s.indexOf(",");
    if (comma < 0 || /=/.test(s.slice(0, comma))) key = "";
    else {
      key = s.slice(0, comma).trim();
      i = comma + 1;
    }
  }
  const values: Record<string, string> = {};
  while (i < s.length) {
    const m = /^\s*,?\s*([^\s=,{}"#]+)\s*=\s*/.exec(s.slice(i));
    if (!m) break;
    i += m[0].length;
    const name = m[1].toLowerCase();
    let value = "";
    // 用 # 接起來的好幾段
    while (i < s.length) {
      while (/\s/.test(s[i] ?? "")) i++;
      const c = s[i];
      if (c === "{") {
        const end = matchClose(s, i);
        if (end < 0) return { key, values };
        value += s.slice(i + 1, end);
        i = end + 1;
      } else if (c === '"') {
        let j = i + 1;
        let depth = 0;
        for (; j < s.length; j++) {
          if (s[j] === "\\") j++;
          else if (s[j] === "{") depth++;
          else if (s[j] === "}") depth--;
          else if (s[j] === '"' && depth === 0) break;
        }
        value += s.slice(i + 1, j);
        i = j + 1;
      } else {
        const w = /^[^\s,#}]+/.exec(s.slice(i))?.[0] ?? "";
        value += strings[w.toLowerCase()] ?? w;
        i += w.length;
      }
      while (/\s/.test(s[i] ?? "")) i++;
      if (s[i] === "#") i++;
      else break;
    }
    values[name] = value;
  }
  return { key, values };
}

const ACCENTS: Record<string, string> = { "`": "\u0300", "'": "\u0301", "^": "\u0302", "~": "\u0303", "=": "\u0304", ".": "\u0307", '"': "\u0308", r: "\u030a", H: "\u030b", v: "\u030c", u: "\u0306", c: "\u0327", k: "\u0328" };
const SYMBOLS: Record<string, string> = { ss: "ß", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", o: "ø", O: "Ø", aa: "å", AA: "Å", l: "ł", L: "Ł", i: "ı", j: "ȷ" };

/** LaTeX 的字轉成一般的字，拿掉保護大小寫的括號 */
export function delatex(s: string): string {
  return s
    .replace(/\\([`'^~=."])\s*\{?\\?([A-Za-z])\}?/g, (_, a, c) => (c + ACCENTS[a]).normalize("NFC"))
    .replace(/\\([rHvuck])\s*\{\\?([A-Za-z])\}/g, (_, a, c) => (c + ACCENTS[a]).normalize("NFC"))
    .replace(/\\([rHvuck]) ([A-Za-z])/g, (_, a, c) => (c + ACCENTS[a]).normalize("NFC"))
    .replace(/\{?\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L|i|j)\}?(?![A-Za-z])/g, (_, k) => SYMBOLS[k])
    .replace(/\\textemdash\b\s*|---/g, "—")
    .replace(/\\textendash\b\s*|--/g, "–")
    .replace(/\\&/g, "&")
    .replace(/\\%/g, "%")
    .replace(/\\\$/g, "$")
    .replace(/\\_/g, "_")
    .replace(/\\#/g, "#")
    .replace(/~/g, " ")
    .replace(/\\(?:emph|textit|textbf|textsc|textrm|mathrm|url)\s*/g, "")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 「Hsu, Kai and Lin, M. and {World Health Organization}」 */
export function splitAuthors(raw: string): RefName[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  const words = raw.split(/(\s+and\s+|[{}])/i);
  for (const w of words) {
    if (w === "{") depth++;
    if (w === "}") depth--;
    if (depth === 0 && /^\s+and\s+$/i.test(w)) {
      parts.push(cur);
      cur = "";
    } else cur += w;
  }
  parts.push(cur);
  return parts
    .map((p) => p.trim())
    .filter((p) => p && p.toLowerCase() !== "others")
    .map((p): RefName => {
      // 整串包在括號裡：機構名
      if (/^\{[^{}]*\}$/.test(p)) return { literal: delatex(p) };
      return parseName(delatex(p));
    });
}

/** 有哪幾個 alttitle、alttitle2…，照順序；同一條目的欄位不能重複，所以加號碼 */
const altFields = (f: Record<string, string>): string[] =>
  Object.keys(f)
    .flatMap((k) => /^alttitle(\d*)$/.exec(k)?.[1] ?? [])
    .sort((a, b) => Number(a) - Number(b));

/** 其他名字：第一個原名、第一個簡稱用 biblatex 的欄位，其他寫成 alttitle（BibTeX 會略過，Banyan 匯回時讀得到） */
function altOut(list: AltTitle[] = []): [string, string | undefined][] {
  const original = list.find((t) => t.kind === "original");
  const short = list.find((t) => t.kind === "short");
  const rest = list.filter((t) => t !== original && t !== short);
  return [
    ["origtitle", original?.text],
    ["shorttitle", short?.text],
    ...rest.flatMap((t, i): [string, string | undefined][] => [
      [`alttitle${i ? i + 1 : ""}`, t.text],
      [`alttitletype${i ? i + 1 : ""}`, titleTag(t)],
    ]),
  ];
}

function toCsl(kind: string, key: string, f: Record<string, string>): Parsed {
  const v = (k: string) => (f[k] !== undefined ? delatex(f[k]) : undefined);
  let type: RefType = TYPES[kind] ?? (f.url && kind === "misc" ? "webpage" : "document");
  if (kind === "inbook" && !f.booktitle) type = "book";
  // Banyan 匯出的 @misc、@software 等：類型名稱寫在 type（spec「更多類型」的匯入與匯出）
  const named = kindByName(v("type"));
  if (named) type = named;
  const sub = v("entrysubtype")?.toLowerCase();
  if (type === "article-journal" && sub === "newspaper") type = "article-newspaper";
  if (type === "article-journal" && sub === "magazine") type = "article-magazine";
  const special = KIND_GENRE[type];
  const csl: CslType = special ? special.type : (type as CslType);
  const online = type === "webpage" || type === "post-weblog" || type === "post";
  const raw: Record<string, unknown> = {
    type: csl,
    "citation-key": key || undefined,
    title: v("title"),
    titles: [
      { text: v("origtitle") ?? "", kind: "original" },
      { text: v("shorttitle") ?? "", kind: "short" },
      ...altFields(f).map((n) => ({ text: v(`alttitle${n}`) ?? "", ...parseTitleTag(v(`alttitletype${n}`)) })),
    ],
    author: f.author ? splitAuthors(f.author) : undefined,
    editor: f.editor ? splitAuthors(f.editor) : undefined,
    "container-title": v("journaltitle") ?? v("journal") ?? v("booktitle") ?? (online ? v("organization") : undefined),
    "collection-title": v("series"),
    volume: v("volume"),
    issue: v("number") && !NUMBERED.has(type) ? v("number") : v("issue"),
    number: v("number") && NUMBERED.has(type) ? v("number") : undefined,
    page: v("pages"),
    publisher: v("publisher") ?? v("school") ?? v("institution") ?? (online ? undefined : v("organization")),
    "publisher-place": v("address") ?? v("location"),
    edition: v("edition"),
    genre: special ? special.genre : kind === "phdthesis" ? "博士論文" : kind === "mastersthesis" ? "碩士論文" : named ? undefined : v("type"),
    "event-title": v("eventtitle"),
    "event-place": v("venue"),
    "event-date": f.eventdate ? { raw: v("eventdate") } : undefined,
    medium: v("howpublished"),
    version: v("version"),
    dimensions: v("dimensions"),
    archive: v("archive"),
    ...Object.fromEntries(ROLE_FIELDS.map((k) => [k, f[k] ? splitAuthors(f[k]) : undefined])),
    DOI: f.doi ? cleanDoi(v("doi")!) : undefined,
    ISBN: v("isbn"),
    ISSN: v("issn"),
    URL: f.url ? f.url.trim() : undefined,
    abstract: v("abstract"),
    language: v("langid") ?? v("language"),
    note: v("note"),
    issued: dateOf(f),
    accessed: f.urldate ? { raw: v("urldate") } : undefined,
  };
  const tags = (v("keywords") ?? "")
    .split(/[,;]/)
    .map((t) => t.trim())
    .filter(Boolean);
  return { csl: normalize(raw), tags };
}

function dateOf(f: Record<string, string>) {
  const d = f.date ? delatex(f.date) : "";
  const m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/.exec(d);
  if (m) return { "date-parts": [[m[1], m[2], m[3]].filter(Boolean).map(Number)] };
  const year = Number(delatex(f.year ?? "").replace(/\D.*$/, ""));
  if (!year) return f.year ? { literal: delatex(f.year) } : undefined;
  const mon = f.month ? (MONTHS[delatex(f.month).slice(0, 3).toLowerCase()] ?? Number(delatex(f.month))) : 0;
  return { "date-parts": [mon ? [year, mon] : [year]] };
}

// ---------- 寫 ----------

/** 這些類型有 BibTeX／biblatex 的條目；其他寫成 @misc，類型名稱放在 type */
const OUT_TYPES: Partial<Record<RefType, string>> = {
  "article-journal": "article",
  "article-newspaper": "article",
  "article-magazine": "article",
  book: "book",
  chapter: "incollection",
  thesis: "phdthesis",
  "paper-conference": "inproceedings",
  report: "techreport",
  webpage: "online",
  "post-weblog": "online",
  post: "online",
  software: "software",
  game: "software",
  dataset: "dataset",
  patent: "patent",
  document: "misc",
};

/** number 是編號（不是期）的類型：報告、集數、專利號、法規編號 */
const NUMBERED = new Set<RefType>(["report", "broadcast", "podcast", "patent", "legislation", "manuscript", "article"]);

/** BibTeX 沒有的角色：寫成同名的欄位（BibTeX 會略過，Banyan 匯回時讀得到） */
const ROLE_FIELDS: NameKey[] = ["director", "performer", "composer", "host", "executive-producer", "translator"];

const escape = (s: string) => s.replace(/([&%$#_])/g, "\\$1").replace(/–/g, "--").replace(/—/g, "---");

const bibName = (n: RefName) => (n.literal ? `{${escape(n.literal)}}` : n.given ? `${escape(n.family ?? "")}, ${escape(n.given)}` : escape(n.family ?? ""));

/** 一篇寫成 BibTeX；key 是引用鍵 */
export function toBibtex(c: Csl, key: string, tags: string[] = []): string {
  const t = kindOf(c);
  let kind = OUT_TYPES[t] ?? "misc";
  if (t === "thesis" && /碩士|master/i.test(c.genre ?? "")) kind = "mastersthesis";
  const parts = c.issued?.["date-parts"]?.[0];
  const container = kind === "article" ? "journal" : kind === "online" ? "organization" : "booktitle";
  const publisher = t === "thesis" ? "school" : t === "report" ? "institution" : "publisher";
  // @misc、@software 寫上類型名稱，匯回時才認得出來
  const typeName = t === "thesis" ? (!/^(博士|碩士)論文$/.test(c.genre ?? "") ? c.genre : undefined) : !OUT_TYPES[t] || t === "game" ? TYPE_NAMES[t] : undefined;
  const sub = t === "article-newspaper" ? "newspaper" : t === "article-magazine" ? "magazine" : undefined;
  const people = (k: NameKey) => c[k]?.map(bibName).join(" and ");
  const fields: [string, string | undefined][] = [
    ["title", c.title],
    ...altOut(c.titles),
    ["author", people("author")],
    ["editor", people("editor")],
    ...ROLE_FIELDS.map((k): [string, string | undefined] => [k, people(k)]),
    [container, c["container-title"]],
    ["series", c["collection-title"]],
    ["eventtitle", c["event-title"]],
    ["venue", c["event-place"]],
    ["eventdate", c["event-date"] ? dateStr(c["event-date"]) : undefined],
    ["entrysubtype", sub],
    ["howpublished", c.medium],
    ["version", c.version],
    ["dimensions", c.dimensions],
    ["archive", c.archive],
    ["year", parts?.[0] ? String(parts[0]) : (c.issued?.literal ?? c.issued?.raw)],
    ["month", parts?.[1] ? String(parts[1]) : undefined],
    ["date", parts?.[2] ? parts.map((x, i) => (i ? String(x).padStart(2, "0") : String(x))).join("-") : undefined],
    ["volume", c.volume],
    ["number", c.issue ?? c.number],
    ["pages", c.page],
    [publisher, c.publisher],
    ["address", c["publisher-place"]],
    ["edition", c.edition],
    ["type", typeName],
    ["doi", c.DOI],
    ["isbn", c.ISBN],
    ["issn", c.ISSN],
    ["url", c.URL],
    ["urldate", c.accessed ? dateStr(c.accessed) : undefined],
    ["abstract", c.abstract],
    ["langid", c.language],
    ["note", c.note],
    ["keywords", tags.length ? tags.join(", ") : undefined],
  ];
  const body = fields
    .filter(([, v]) => v)
    .map(([k, v]) => `  ${k} = {${k === "url" || k === "doi" || k === "author" || k === "editor" || (ROLE_FIELDS as string[]).includes(k) ? v : protect(escape(v!))}}`)
    .join(",\n");
  return `@${kind}{${key},\n${body}\n}`;
}

/** 英文標題裡的大寫字母包起來，排版時才不會被改成小寫（只包縮寫） */
const protect = (s: string) => s.replace(/\b([A-Z]{2,}[A-Za-z]*)\b/g, "{$1}");


const dateStr = (d: NonNullable<Csl["accessed"]>) => d.raw ?? d.literal ?? d["date-parts"]?.[0]?.map((x, i) => (i ? String(x).padStart(2, "0") : String(x))).join("-");
