// 匯入匯出的檔案格式：RIS、CSL-JSON，以及依副檔名或內容分辨格式（BibTeX 在 bibtex.ts）。
import { parseBibtex, toBibtex, type Parsed } from "./bibtex";
import { dateText, exportTitles, kindByName, kindOf, KIND_GENRE, normalize, parseDate, parseName, TYPE_NAMES, type Csl, type CslType, type RefName, type RefType } from "./csl";

export type Format = "bibtex" | "ris" | "csl";
export const FORMAT_NAMES: Record<Format, string> = { bibtex: "BibTeX", ris: "RIS", csl: "CSL-JSON" };
export const FORMAT_EXT: Record<Format, string> = { bibtex: "bib", ris: "ris", csl: "json" };
export const FORMAT_MIME: Record<Format, string> = { bibtex: "application/x-bibtex", ris: "application/x-research-info-systems", csl: "application/json" };

/** 依檔名和內容分辨格式；認不出來是 null */
export function detectFormat(name: string, text: string): Format | null {
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "bib" || ext === "bibtex") return "bibtex";
  if (ext === "ris") return "ris";
  if (ext === "json" || ext === "csljson") return "csl";
  const t = text.trimStart();
  if (t.startsWith("[") || t.startsWith("{")) return "csl";
  if (/^TY\s{2}-/m.test(t)) return "ris";
  if (/@\s*[A-Za-z]+\s*[{(]/.test(t)) return "bibtex";
  return null;
}

/** 讀檔案；格式不對時丟出錯誤 */
export function parseFile(format: Format, text: string): Parsed[] {
  if (format === "bibtex") return parseBibtex(text);
  if (format === "ris") return parseRis(text);
  return parseCslJson(text);
}

// ---------- CSL-JSON ----------

export function parseCslJson(text: string): Parsed[] {
  const data = JSON.parse(text) as unknown;
  const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as { items?: unknown }).items) ? (data as { items: unknown[] }).items : [data];
  return list
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map((o) => {
      const csl = normalize({ ...o, "citation-key": o["citation-key"] ?? o.citationKey ?? (typeof o.id === "string" && !/^\d+$/.test(o.id) ? o.id : undefined) });
      const kw = o.keyword ?? o.keywords;
      const tags = typeof kw === "string" ? kw.split(/[,;]/).map((t) => t.trim()).filter(Boolean) : Array.isArray(kw) ? kw.map(String) : [];
      return { csl, tags };
    });
}

export function toCslJson(list: { csl: Csl; key: string; tags: string[] }[]): string {
  return JSON.stringify(
    list.map(({ csl, key, tags }) => {
      const { "citation-key": _, ...rest } = exportTitles(csl);
      return { id: key, ...rest, "citation-key": key, ...(tags.length ? { keyword: tags.join(", ") } : {}) };
    }),
    null,
    2,
  );
}

// ---------- RIS ----------

const RIS_IN: Record<string, RefType> = {
  JOUR: "article-journal",
  JFULL: "article-journal",
  EJOUR: "article-journal",
  INPR: "article",
  MGZN: "article-magazine",
  NEWS: "article-newspaper",
  BOOK: "book",
  EBOOK: "book",
  EDBOOK: "book",
  CHAP: "chapter",
  ECHAP: "chapter",
  THES: "thesis",
  CONF: "paper-conference",
  CPAPER: "paper-conference",
  RPRT: "report",
  DATA: "dataset",
  ELEC: "webpage",
  WEB: "webpage",
  BLOG: "post-weblog",
  MPCT: "motion_picture",
  VIDEO: "video",
  SOUND: "song",
  MUSIC: "song",
  ART: "graphic",
  COMP: "software",
  PCOMM: "interview",
  SPEECH: "speech",
  PAT: "patent",
  STAT: "legislation",
  BILL: "legislation",
  LEGAL: "legislation",
  MANSCPT: "manuscript",
  UNPB: "manuscript",
};
/** 沒有寫在這裡的類型匯出成 GEN，類型名稱放在 M3 */
const RIS_OUT: Partial<Record<RefType, string>> = {
  "article-journal": "JOUR",
  article: "INPR",
  "article-magazine": "MGZN",
  "article-newspaper": "NEWS",
  book: "BOOK",
  chapter: "CHAP",
  thesis: "THES",
  "paper-conference": "CPAPER",
  report: "RPRT",
  dataset: "DATA",
  webpage: "ELEC",
  "post-weblog": "BLOG",
  motion_picture: "MPCT",
  video: "VIDEO",
  podcast: "SOUND",
  song: "SOUND",
  graphic: "ART",
  game: "COMP",
  software: "COMP",
  interview: "PCOMM",
  speech: "SPEECH",
  patent: "PAT",
  legislation: "STAT",
  manuscript: "MANSCPT",
  document: "GEN",
};

/** 導演放在 A3、演出者放在 A4 的類型（其他類型 A3 是編者、A4 是譯者） */
const FILMISH = new Set<RefType>(["motion_picture", "video", "broadcast", "performance"]);
/** 地點寫在 CY 的類型 */
const EVENTISH = new Set<RefType>(["performance", "event", "speech"]);

export function parseRis(text: string): Parsed[] {
  const out: Parsed[] = [];
  let cur: Record<string, string[]> | null = null;
  let last = "";
  for (const line of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const m = /^([A-Z][A-Z0-9])\s{1,2}-\s?(.*)$/.exec(line);
    if (!m) {
      // 上一個欄位接續的行
      if (cur && last && line.trim()) cur[last][cur[last].length - 1] += ` ${line.trim()}`;
      continue;
    }
    const [, tag, value] = m;
    if (tag === "TY") {
      cur = { TY: [value.trim()] };
      last = "TY";
      continue;
    }
    if (!cur) continue;
    if (tag === "ER") {
      out.push(risToCsl(cur));
      cur = null;
      continue;
    }
    (cur[tag] ??= []).push(value.trim());
    last = tag;
  }
  if (cur) out.push(risToCsl(cur));
  return out;
}

function risToCsl(r: Record<string, string[]>): Parsed {
  const one = (...tags: string[]) => tags.map((t) => r[t]?.[0]).find((v) => v);
  const m3 = one("M3");
  let type: RefType = RIS_IN[r.TY[0]] ?? "document";
  // GEN 之類的：類型名稱寫在 M3；SOUND 的 M3 是 Podcast 時是 Podcast
  const named = kindByName(m3);
  if (named && (type === "document" || r.TY[0] === "GEN" || r.TY[0] === "SOUND" || r.TY[0] === "COMP")) type = named;
  const special = KIND_GENRE[type];
  const film = FILMISH.has(type);
  const people = (...tags: string[]): RefName[] | undefined => {
    const list = tags.flatMap((t) => r[t] ?? []).map((n) => (/^\{.*\}$/.test(n) ? { literal: n.slice(1, -1) } : parseName(n)));
    return list.length ? list : undefined;
  };
  const sp = one("SP");
  const ep = one("EP");
  const da = one("DA", "PY", "Y1");
  const issued = da ? risDate(da) : undefined;
  const container = type === "article-journal" || type === "article-magazine" || type === "article-newspaper" ? one("JF", "T2", "JO", "JA", "J2") : type === "book" ? undefined : one("T2", "BT", "JF");
  const raw: Record<string, unknown> = {
    type: special ? special.type : (type as CslType),
    title: one("TI", "T1", "CT") ?? (type === "book" ? one("BT") : undefined),
    titles: [
      ...(r.OP ?? []).map((text) => ({ text, kind: "original" })),
      ...(r.TT ?? []).map((text) => ({ text, kind: "translated" })),
      ...(r.ST ?? []).map((text) => ({ text, kind: "short" })),
    ],
    author: people("AU", "A1"),
    editor: film ? people("ED") : people("ED", "A2", "A3"),
    director: film ? people("A3") : undefined,
    performer: film ? people("A4") : undefined,
    translator: film ? undefined : people("A4"),
    "container-title": container,
    "collection-title": type === "book" ? one("T2", "T3") : one("T3"),
    volume: one("VL"),
    issue: type === "report" || NUMBERED.has(type) ? undefined : one("IS", "CP"),
    number: type === "report" || NUMBERED.has(type) ? one("IS") : undefined,
    page: sp ? (ep ? `${sp}–${ep}` : sp) : undefined,
    publisher: one("PB"),
    "publisher-place": EVENTISH.has(type) ? undefined : one("CY", "PP"),
    "event-place": EVENTISH.has(type) ? one("CY") : undefined,
    medium: one("M1"),
    dimensions: one("M2"),
    version: type === "software" || type === "game" || type === "dataset" ? one("ET") : undefined,
    edition: type === "software" || type === "game" || type === "dataset" ? undefined : one("ET"),
    genre: special ? special.genre : type === "thesis" ? m3 : undefined,
    DOI: one("DO"),
    ISBN: type === "book" || type === "chapter" ? one("SN") : undefined,
    ISSN: type === "article-journal" ? one("SN") : undefined,
    URL: one("UR", "L2"),
    abstract: one("AB", "N2"),
    language: one("LA"),
    note: one("N1"),
    issued,
    accessed: one("Y2") ? { raw: one("Y2") } : undefined,
  };
  return { csl: normalize(raw), tags: r.KW ?? [] };
}

/** RIS 的日期「2020/03/05/」「2020」 */
function risDate(s: string) {
  const [y, m, d] = s.split("/").map((x) => Number(x));
  if (!y) return parseDate(s);
  return { "date-parts": [[y, m, d].filter((x) => x)] };
}

/** 編號存在 number 的類型 */
const NUMBERED = new Set<RefType>(["report", "broadcast", "podcast", "patent", "legislation", "manuscript", "article"]);

export function toRis(c: Csl, key: string, tags: string[] = []): string {
  const t = kindOf(c);
  const film = FILMISH.has(t);
  const lines: string[] = [`TY  - ${RIS_OUT[t] ?? "GEN"}`];
  const add = (tag: string, v: string | undefined) => v && lines.push(`${tag}  - ${v}`);
  const name = (n: RefName) => (n.literal ? `{${n.literal}}` : n.given ? `${n.family ?? ""}, ${n.given}` : n.family ?? "");
  add("TI", c.title);
  // 其他名字：原名、簡稱只能放一個，譯名可以好幾個；別名 RIS 沒有地方放
  add("OP", c.titles?.find((t) => t.kind === "original")?.text);
  c.titles?.forEach((t) => t.kind === "translated" && add("TT", t.text));
  add("ST", c.titles?.find((t) => t.kind === "short")?.text);
  c.author?.forEach((n) => add("AU", name(n)));
  c.editor?.forEach((n) => add("ED", name(n)));
  if (film) {
    c.director?.forEach((n) => add("A3", name(n)));
    c.performer?.forEach((n) => add("A4", name(n)));
  } else c.translator?.forEach((n) => add("A4", name(n)));
  const p = c.issued?.["date-parts"]?.[0];
  add("PY", p?.[0] ? String(p[0]) : (c.issued?.literal ?? c.issued?.raw));
  if (p && p.length > 1) add("DA", `${p[0]}/${String(p[1]).padStart(2, "0")}/${p[2] ? String(p[2]).padStart(2, "0") : ""}`);
  if (t === "article-journal" || t === "article-magazine" || t === "article-newspaper") add("JF", c["container-title"]);
  else add("T2", c["container-title"]);
  add(t === "book" ? "T2" : "T3", c["collection-title"]);
  add("VL", c.volume);
  add("IS", c.issue ?? c.number);
  const [sp, ep] = (c.page ?? "").split("–");
  add("SP", sp);
  add("EP", ep);
  add("PB", c.publisher);
  add("CY", EVENTISH.has(t) ? c["event-place"] : c["publisher-place"]);
  add("ET", c.edition ?? c.version);
  add("M1", c.medium);
  add("M2", c.dimensions);
  // 類型名稱：學位論文寫學位；GEN、Podcast、遊戲寫類型名稱，匯回時認得出來
  add("M3", t === "thesis" ? c.genre : !RIS_OUT[t] || t === "podcast" || t === "game" ? TYPE_NAMES[t] : undefined);
  add("DO", c.DOI);
  add("SN", c.ISBN ?? c.ISSN);
  add("UR", c.URL);
  add("Y2", c.accessed ? dateText(c.accessed) : undefined);
  add("AB", c.abstract);
  add("LA", c.language);
  add("N1", c.note);
  tags.forEach((t) => add("KW", t));
  add("ID", key);
  lines.push("ER  - ");
  return lines.join("\n");
}

// ---------- 匯出 ----------

export function exportAs(format: Format, list: { csl: Csl; key: string; tags: string[] }[]): string {
  if (format === "csl") return toCslJson(list);
  if (format === "ris") return list.map((x) => toRis(x.csl, x.key, x.tags)).join("\n\n") + "\n";
  return list.map((x) => toBibtex(x.csl, x.key, x.tags)).join("\n\n") + "\n";
}
