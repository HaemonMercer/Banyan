// 文獻的書目資料（spec「文獻庫與想法」的「書目資料」）：格式照 CSL-JSON，這裡是讀寫書目資料的純函式。

/** 存在書目資料裡的類型（CSL 1.0.2 的 type） */
export type CslType =
  | "article-journal"
  | "article"
  | "article-newspaper"
  | "article-magazine"
  | "book"
  | "chapter"
  | "thesis"
  | "paper-conference"
  | "report"
  | "dataset"
  | "webpage"
  | "post-weblog"
  | "post"
  | "motion_picture"
  | "broadcast"
  | "song"
  | "performance"
  | "event"
  | "graphic"
  | "software"
  | "interview"
  | "speech"
  | "legislation"
  | "patent"
  | "manuscript"
  | "document";

/**
 * 畫面上的類型（spec「更多類型」）。大部分就是 CSL 的 type；
 * 線上影片、Podcast、遊戲在 CSL 沒有自己的 type，存成相近的 type 再用類別（genre）分辨，見 KIND_GENRE。
 */
export type RefType = CslType | "video" | "podcast" | "game";

/** 類型選單的分組（設計圖 76g）：左欄學術、新聞與網路；右欄影音、表演與藝術、遊戲與軟體、其他 */
export const TYPE_GROUPS: { name: string; types: RefType[] }[] = [
  { name: "學術", types: ["article-journal", "book", "chapter", "thesis", "paper-conference", "report", "article", "dataset"] },
  { name: "新聞與網路", types: ["article-newspaper", "article-magazine", "webpage", "post-weblog", "post"] },
  { name: "影音", types: ["motion_picture", "broadcast", "video", "podcast", "song"] },
  { name: "表演與藝術", types: ["performance", "event", "graphic"] },
  { name: "遊戲與軟體", types: ["game", "software"] },
  { name: "其他", types: ["interview", "speech", "legislation", "patent", "manuscript", "document"] },
];

export const REF_TYPES: RefType[] = TYPE_GROUPS.flatMap((g) => g.types);

export const TYPE_NAMES: Record<RefType, string> = {
  "article-journal": "期刊文章",
  book: "書",
  chapter: "書的章節",
  thesis: "學位論文",
  "paper-conference": "會議論文",
  report: "報告",
  article: "預印本",
  dataset: "資料集",
  "article-newspaper": "報紙文章",
  "article-magazine": "雜誌文章",
  webpage: "網頁",
  "post-weblog": "部落格文章",
  post: "社群貼文",
  motion_picture: "電影",
  broadcast: "影集與電視節目",
  video: "線上影片",
  podcast: "Podcast",
  song: "音樂",
  performance: "戲劇演出",
  event: "展覽",
  graphic: "藝術作品",
  game: "遊戲",
  software: "軟體",
  interview: "訪談",
  speech: "演講",
  legislation: "法規",
  patent: "專利",
  manuscript: "手稿",
  document: "其他",
};

/** 沒有自己 CSL type 的類型：存成哪個 type、類別寫什麼 */
export const KIND_GENRE: Partial<Record<RefType, { type: CslType; genre: string }>> = {
  video: { type: "motion_picture", genre: "線上影片" },
  podcast: { type: "broadcast", genre: "Podcast" },
  game: { type: "software", genre: "遊戲" },
};

/** 一篇的類型（畫面上的） */
export function kindOf(c: Csl | undefined): RefType {
  if (!c) return "document";
  for (const [k, v] of Object.entries(KIND_GENRE)) if (v!.type === c.type && v!.genre === c.genre) return k as RefType;
  return c.type;
}

/** 換成某個類型時存的 type 與類別；離開特別類型時類別拿掉 */
export function typeFields(kind: RefType, c: Csl): Pick<Csl, "type" | "genre"> {
  const special = KIND_GENRE[kind];
  if (special) return { type: special.type, genre: special.genre };
  const wasSpecial = !!KIND_GENRE[kindOf(c)];
  return { type: kind as CslType, genre: wasSpecial ? undefined : c.genre };
}

/** 作者：姓與名分開；機構或分不開的名字整串放在 literal（中文名也可以整串放在姓） */
export interface RefName {
  family?: string;
  given?: string;
  literal?: string;
}

export interface CslDate {
  "date-parts"?: (number | string)[][];
  literal?: string;
  raw?: string;
}

/** 其他名字的標記（spec「文獻的多個名字」）；沒有標記就不寫 */
export type TitleKind = "original" | "translated" | "short" | "alias";
export const TITLE_KINDS: Record<TitleKind, string> = { original: "原名", translated: "譯名", short: "簡稱", alias: "別名" };

/** 一個其他名字；note 是譯名的地區或語言，例如「中國」「English」 */
export interface AltTitle {
  text: string;
  kind?: TitleKind;
  note?: string;
}

/** 一篇文獻的書目資料（CSL-JSON 的欄位，只列用得到的） */
export interface Csl {
  type: CslType;
  title?: string;
  /** 其他名字，有順序；不是 CSL 的欄位，匯出時換成 original-title、title-short（exportTitles） */
  titles?: AltTitle[];
  author?: RefName[];
  editor?: RefName[];
  director?: RefName[];
  performer?: RefName[];
  composer?: RefName[];
  host?: RefName[];
  "executive-producer"?: RefName[];
  translator?: RefName[];
  issued?: CslDate;
  "container-title"?: string;
  "collection-title"?: string;
  volume?: string;
  issue?: string;
  page?: string;
  publisher?: string;
  "publisher-place"?: string;
  edition?: string;
  genre?: string;
  DOI?: string;
  ISBN?: string;
  ISSN?: string;
  URL?: string;
  accessed?: CslDate;
  abstract?: string;
  language?: string;
  note?: string;
  number?: string;
  "event-title"?: string;
  "event-place"?: string;
  "event-date"?: CslDate;
  medium?: string;
  dimensions?: string;
  version?: string;
  archive?: string;
  "citation-key"?: string;
}

export type CslKey = Exclude<keyof Csl, "type">;

/** 人名欄位（有順序的名單） */
export const NAME_KEYS = ["author", "editor", "director", "performer", "composer", "host", "executive-producer", "translator"] as const;
export type NameKey = (typeof NAME_KEYS)[number];
export const isNameKey = (k: string): k is NameKey => (NAME_KEYS as readonly string[]).includes(k);

/** 日期欄位 */
export const DATE_KEYS = ["issued", "accessed", "event-date"] as const;
export type DateKey = (typeof DATE_KEYS)[number];
export const isDateKey = (k: string): k is DateKey => (DATE_KEYS as readonly string[]).includes(k);

/** 文字欄位（不是人名、日期） */
export type TextKey = Exclude<CslKey, NameKey | DateKey | "titles">;

export const FIELD_NAMES: Record<CslKey, string> = {
  title: "標題",
  titles: "其他名字",
  author: "作者",
  editor: "編者",
  director: "導演",
  performer: "演出者",
  composer: "作曲",
  host: "主持人",
  "executive-producer": "監製",
  translator: "譯者",
  issued: "日期",
  "container-title": "出處",
  "collection-title": "叢書",
  volume: "卷",
  issue: "期",
  page: "頁",
  publisher: "出版社",
  "publisher-place": "出版地",
  edition: "版次",
  genre: "學位",
  DOI: "DOI",
  ISBN: "ISBN",
  ISSN: "ISSN",
  URL: "網址",
  accessed: "瀏覽日期",
  abstract: "摘要",
  language: "語言",
  note: "附註",
  number: "編號",
  "event-title": "會議名稱",
  "event-place": "地點",
  "event-date": "演出日期",
  medium: "平台",
  dimensions: "片長",
  version: "版本",
  archive: "典藏",
  "citation-key": "引用鍵",
};

/** 欄位在各類型的叫法（spec「更多類型」的「新的欄位」） */
const KIND_FIELD_NAMES: Partial<Record<RefType, Partial<Record<CslKey, string>>>> = {
  "article-journal": { "container-title": "期刊" },
  chapter: { "container-title": "書名" },
  thesis: { publisher: "學校" },
  "paper-conference": { "container-title": "論文集" },
  report: { publisher: "機構" },
  article: { "container-title": "預印本平台" },
  dataset: { "container-title": "存放處" },
  "article-newspaper": { "container-title": "報紙" },
  "article-magazine": { "container-title": "雜誌" },
  webpage: { "container-title": "網站" },
  "post-weblog": { "container-title": "部落格" },
  post: { "container-title": "平台" },
  motion_picture: { author: "編劇", publisher: "發行商" },
  broadcast: { author: "編劇", "container-title": "節目名稱", publisher: "電視台／平台", number: "集數" },
  video: { author: "編劇", "container-title": "頻道" },
  podcast: { author: "主持人", "container-title": "節目名稱", publisher: "製作單位", number: "集數" },
  song: { author: "演唱／演奏", "container-title": "專輯", publisher: "唱片公司" },
  performance: { author: "劇作家", issued: "首演日期", publisher: "劇團", "event-place": "演出地點" },
  event: { author: "策展人", publisher: "場館", "event-date": "展期" },
  graphic: { author: "藝術家", medium: "媒材", dimensions: "尺寸" },
  game: { author: "開發商", publisher: "發行商", "collection-title": "系列" },
  software: { author: "開發者", publisher: "發行者" },
  interview: { author: "受訪者" },
  speech: { author: "講者", "event-title": "場合" },
  legislation: { author: "立法機關", number: "法規編號" },
  patent: { author: "發明人", number: "專利號", publisher: "專利局" },
};

export function fieldName(type: RefType, key: CslKey): string {
  return KIND_FIELD_NAMES[type]?.[key] ?? FIELD_NAMES[key];
}

const COMMON_HEAD: CslKey[] = ["title", "author", "issued"];
const COMMON_TAIL: CslKey[] = ["abstract", "language", "URL", "note", "citation-key"];
const MEDIA_TAIL: CslKey[] = ["abstract", "language", "URL", "accessed", "note", "citation-key"];

/** 各類型的欄位，照面板上的順序 */
const FIELDS: Record<RefType, CslKey[]> = {
  "article-journal": [...COMMON_HEAD, "container-title", "volume", "issue", "page", "DOI", "ISSN", "translator", ...COMMON_TAIL],
  book: [...COMMON_HEAD, "editor", "translator", "publisher", "publisher-place", "edition", "collection-title", "ISBN", "DOI", ...COMMON_TAIL],
  chapter: [...COMMON_HEAD, "container-title", "editor", "translator", "page", "publisher", "publisher-place", "edition", "ISBN", "DOI", ...COMMON_TAIL],
  thesis: [...COMMON_HEAD, "genre", "publisher", "publisher-place", "DOI", ...COMMON_TAIL],
  "paper-conference": [...COMMON_HEAD, "container-title", "event-title", "editor", "page", "publisher", "publisher-place", "DOI", "ISBN", ...COMMON_TAIL],
  report: [...COMMON_HEAD, "publisher", "publisher-place", "number", "collection-title", "DOI", ...COMMON_TAIL],
  article: [...COMMON_HEAD, "container-title", "number", "version", "DOI", ...COMMON_TAIL],
  dataset: [...COMMON_HEAD, "container-title", "publisher", "version", "DOI", ...COMMON_TAIL],
  "article-newspaper": [...COMMON_HEAD, "container-title", "page", "publisher-place", "accessed", ...COMMON_TAIL],
  "article-magazine": [...COMMON_HEAD, "container-title", "volume", "issue", "page", "ISSN", ...COMMON_TAIL],
  webpage: [...COMMON_HEAD, "container-title", "accessed", ...COMMON_TAIL],
  "post-weblog": [...COMMON_HEAD, "container-title", "accessed", ...COMMON_TAIL],
  post: [...COMMON_HEAD, "container-title", "accessed", ...COMMON_TAIL],
  motion_picture: ["title", "director", "author", "performer", "issued", "publisher", "dimensions", "executive-producer", "composer", "publisher-place", ...MEDIA_TAIL],
  broadcast: ["title", "container-title", "number", "director", "author", "host", "performer", "issued", "publisher", "dimensions", "executive-producer", ...MEDIA_TAIL],
  video: ["title", "director", "author", "container-title", "medium", "issued", "dimensions", ...MEDIA_TAIL],
  podcast: ["title", "author", "container-title", "number", "issued", "medium", "publisher", "dimensions", ...MEDIA_TAIL],
  song: ["title", "author", "container-title", "composer", "issued", "publisher", "medium", "dimensions", ...MEDIA_TAIL],
  performance: ["title", "author", "director", "performer", "publisher", "issued", "event-date", "event-place", ...COMMON_TAIL],
  event: ["title", "author", "publisher", "event-date", "event-place", "issued", ...COMMON_TAIL],
  graphic: ["title", "author", "issued", "medium", "dimensions", "archive", "publisher-place", ...COMMON_TAIL],
  game: ["title", "author", "issued", "publisher", "medium", "collection-title", "version", ...MEDIA_TAIL],
  software: ["title", "author", "issued", "publisher", "medium", "version", "DOI", ...MEDIA_TAIL],
  interview: [...COMMON_HEAD, "container-title", "medium", "publisher-place", ...COMMON_TAIL],
  speech: [...COMMON_HEAD, "event-title", "event-place", "medium", ...COMMON_TAIL],
  legislation: [...COMMON_HEAD, "number", "container-title", "publisher-place", ...COMMON_TAIL],
  patent: [...COMMON_HEAD, "number", "publisher", "publisher-place", ...COMMON_TAIL],
  manuscript: [...COMMON_HEAD, "archive", "publisher-place", "number", ...COMMON_TAIL],
  document: [...COMMON_HEAD, "container-title", "publisher", "publisher-place", "DOI", "ISBN", ...COMMON_TAIL],
};

/** 所有類型的標題後面都有「其他名字」 */
export const TYPE_FIELDS = Object.fromEntries(Object.entries(FIELDS).map(([t, f]) => [t, f.flatMap((k) => (k === "title" ? [k, "titles"] : [k]))])) as Record<RefType, CslKey[]>;

/** 一開始就顯示的欄位（其他沒填的收在「顯示全部 N 個欄位」）：最前面的人、日期、出處 */
export function mainFields(type: RefType): CslKey[] {
  const f = TYPE_FIELDS[type];
  const people = f.filter((k) => isNameKey(k)).slice(0, type === "motion_picture" ? 2 : 1);
  return [...people, "issued", ...f.filter((k) => k === "container-title" || k === "publisher" || (k === "medium" && type === "game")).slice(0, 2)];
}

/** 所有認得的欄位（讀 CSL-JSON 時只留這些） */
const KNOWN = new Set<string>(["type", ...Object.keys(FIELD_NAMES)]);

// ---------- 名字 ----------

const CJK = /[぀-ヿ㐀-鿿가-힯]/;
export const isCjk = (s: string) => CJK.test(s);

/** 名字的顯示：中文「王小明」，英文「Hsu, K.」，機構照原樣 */
export function nameText(n: RefName): string {
  if (n.literal) return n.literal;
  const family = n.family?.trim() ?? "";
  const given = n.given?.trim() ?? "";
  if (!given) return family;
  if (!family) return given;
  if (isCjk(family + given)) return family + given;
  return `${family}, ${initials(given)}`;
}

/** 「Kai-Lin Marie」→「K.-L. M.」 */
export function initials(given: string): string {
  return given
    .split(/\s+/)
    .filter(Boolean)
    .map((w) =>
      w
        .split("-")
        .map((p) => (/^\p{Lu}\.?$/u.test(p) ? p.replace(/\.?$/, ".") : p ? `${[...p][0].toUpperCase()}.` : ""))
        .join("-"),
    )
    .join(" ");
}

/** 作者欄：「王小明、陳大文」，超過三位「王小明 等」 */
export function authorsText(names: RefName[] | undefined): string {
  const list = (names ?? []).map(nameText).filter(Boolean);
  if (list.length > 3) return `${list[0]} 等`;
  return list.join("、");
}

/** 面板上編輯用的全名：「王小明」「Kai Hsu」 */
export function fullName(n: RefName): string {
  if (n.literal) return n.literal;
  const family = n.family?.trim() ?? "";
  const given = n.given?.trim() ?? "";
  if (isCjk(family + given)) return family + given;
  return [given, family].filter(Boolean).join(" ");
}

/**
 * 把打的字拆成作者：一行或用「;」「、」分開一位；英文「姓, 名」或「名 姓」，中文整串放在姓。
 */
export function parseNames(text: string): RefName[] {
  return text
    .split(/\s*(?:\n|;|；|、)\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(parseName);
}

export function parseName(s: string): RefName {
  const t = s.trim();
  if (isCjk(t)) return { family: t };
  if (t.includes(",")) {
    const [family, ...rest] = t.split(",");
    return clean({ family: family.trim(), given: rest.join(",").trim() });
  }
  const words = t.split(/\s+/);
  if (words.length === 1) return { family: t };
  return { family: words[words.length - 1], given: words.slice(0, -1).join(" ") };
}

// ---------- 日期 ----------

/** 年份；沒有是 undefined */
export function yearOf(c: Csl | undefined): number | undefined {
  const parts = c?.issued?.["date-parts"]?.[0];
  const y = Number(parts?.[0]);
  if (Number.isFinite(y) && y > 0) return y;
  const m = /\b(\d{4})\b/.exec(c?.issued?.literal ?? c?.issued?.raw ?? "");
  return m ? Number(m[1]) : undefined;
}

/** 日期的文字：「2020」「2020-03」「2020-03-05」 */
export function dateText(d: CslDate | undefined): string {
  const p = d?.["date-parts"]?.[0];
  if (!p?.length || !Number(p[0])) return d?.literal ?? d?.raw ?? "";
  return p
    .slice(0, 3)
    .map((x, i) => (i ? String(x).padStart(2, "0") : String(x)))
    .join("-");
}

/** 「2020」「2020/3/5」「2020-03」都可以 */
export function parseDate(text: string): CslDate | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const m = /^(\d{4})(?:[-/.年](\d{1,2})(?:[-/.月](\d{1,2})日?)?月?)?$/.exec(t);
  if (!m) return { literal: t };
  return { "date-parts": [[m[1], m[2], m[3]].filter(Boolean).map(Number)] };
}

// ---------- 表格裡的欄位 ----------

/** 最前面的人（表格的「作者」欄、一行灰字）：電影、線上影片是導演，其他是作者 */
export function leadOf(c: Csl | undefined): RefName[] | undefined {
  if (!c) return undefined;
  const k = kindOf(c);
  if ((k === "motion_picture" || k === "video") && c.director?.length) return c.director;
  if (c.author?.length) return c.author;
  if (k === "broadcast") return c.director ?? c.host;
  if (k === "performance") return c.director ?? c.performer;
  return c.editor;
}

/** 出處：期刊、書名、出版社、學校，有哪個用哪個；影音、遊戲照類型（spec「更多類型」的一行灰字） */
export function sourceOf(c: Csl | undefined): string {
  if (!c) return "";
  switch (kindOf(c)) {
    case "book":
    case "thesis":
    case "report":
    case "motion_picture":
    case "performance":
    case "event":
    case "software":
      return c.publisher || c["container-title"] || "";
    case "game":
      return c.medium || c.publisher || "";
    case "video":
      return c["container-title"] || c.medium || "";
    case "graphic":
    case "manuscript":
      return c.archive || c.medium || "";
    case "speech":
      return c["event-title"] || c["event-place"] || "";
    default:
      return c["container-title"] || c.publisher || c["event-title"] || "";
  }
}

/** 識別碼：DOI，沒有就 ISBN */
export function identifierOf(c: Csl | undefined): string {
  return c?.DOI || c?.ISBN || "";
}

// ---------- 讀進來的資料整理 ----------

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length))) as T;

const CSL_TYPES = new Set<string>(REF_TYPES.filter((t) => !KIND_GENRE[t]));

/** 別的軟體、舊版 CSL 的 type 名字 */
const TYPE_ALIASES: Record<string, CslType> = {
  "journal-article": "article-journal",
  "book-chapter": "chapter",
  "book-section": "chapter",
  "edited-book": "book",
  monograph: "book",
  "proceedings-article": "paper-conference",
  dissertation: "thesis",
  "motion-picture": "motion_picture",
  film: "motion_picture",
  movie: "motion_picture",
  video: "motion_picture",
  "posted-content": "article",
  preprint: "article",
  personal_communication: "interview",
  "personal-communication": "interview",
  bill: "legislation",
  regulation: "legislation",
  treaty: "legislation",
  hearing: "legislation",
  musical_score: "song",
  "musical-score": "song",
  "computer-program": "software",
  program: "software",
  exhibition: "event",
  standard: "report",
  pamphlet: "document",
};

export function toType(t: unknown): CslType {
  const s = String(t ?? "");
  if (CSL_TYPES.has(s)) return s as CslType;
  return TYPE_ALIASES[s] ?? "document";
}

/** 認出線上影片、Podcast、遊戲（別的軟體會寫在類別或媒介裡） */
function specialGenre(type: CslType, genre: string | undefined, medium: string | undefined, url: string | undefined): string | undefined {
  const g = `${genre ?? ""} ${medium ?? ""}`;
  if (type === "software" && /game|遊戲|游戏|ゲーム/i.test(g)) return "遊戲";
  if (type === "broadcast" && /podcast/i.test(g)) return "Podcast";
  if (type === "motion_picture" && (/online|youtube|vimeo|線上|bilibili/i.test(g) || (!genre && /youtube\.com|youtu\.be|vimeo\.com/i.test(url ?? "")))) return "線上影片";
  return undefined;
}

const str = (v: unknown): string | undefined => {
  if (Array.isArray(v)) v = v[0];
  if (typeof v === "number") return String(v);
  return typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim() : undefined;
};

function names(v: unknown): RefName[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v
    .map((n): RefName => {
      const o = (n ?? {}) as Record<string, unknown>;
      return clean({ family: str(o.family), given: str(o.given), literal: str(o.literal ?? o.name) });
    })
    .filter((n) => n.family || n.given || n.literal);
  return out.length ? out : undefined;
}

function date(v: unknown): CslDate | undefined {
  if (!v || typeof v !== "object") return typeof v === "string" ? parseDate(v) : undefined;
  const o = v as Record<string, unknown>;
  const parts = Array.isArray(o["date-parts"]) ? (o["date-parts"] as unknown[][]) : undefined;
  if (parts?.[0]?.length && parts[0][0] !== null) return { "date-parts": [parts[0].slice(0, 3).map((x) => Number(x))] };
  const lit = str(o.literal) ?? str(o.raw);
  return lit ? parseDate(lit) : undefined;
}

/** 任何來源的物件整理成我們存的 Csl：只留認得的欄位，型別照規定 */
export function normalize(raw: Record<string, unknown>): Csl {
  const type = toType(raw.type);
  const out: Record<string, unknown> = { type };
  for (const [k, v] of Object.entries(raw)) {
    if (!KNOWN.has(k) || k === "type" || k === "titles") continue;
    if (isNameKey(k)) out[k] = names(v);
    else if (isDateKey(k)) out[k] = date(v);
    else out[k] = str(v);
  }
  out.titles = cleanTitles(
    [
      ...readTitles(raw.titles),
      ...readTitles(raw["banyan-titles"]),
      { text: str(raw["original-title"]) ?? "", kind: "original" },
      { text: str(raw["title-short"]) ?? "", kind: "short" },
    ],
    str(out.title),
  );
  // 不認得的 type 存成「其他」，原本的 type 寫進附註，不丟資料（spec「更多類型」的邊界情況）
  const rawType = str(raw.type);
  if (type === "document" && rawType && rawType !== "document" && !TYPE_ALIASES[rawType]) out.note = [str(out.note), `原本的類型：${rawType}`].filter(Boolean).join("\n");
  const special = specialGenre(type, str(out.genre), str(out.medium), str(out.URL));
  if (special) {
    // 媒介裡寫的是類別（例如 medium: "Podcast"）時拿掉，不要重複
    if (typeof out.medium === "string" && specialGenre(type, undefined, out.medium, undefined) === special && !/^(youtube|vimeo|bilibili)$/i.test(out.medium)) out.medium = undefined;
    out.genre = special;
  }
  if (typeof out.DOI === "string") out.DOI = cleanDoi(out.DOI);
  if (typeof out.page === "string") out.page = out.page.replace(/\s*-{1,2}\s*/g, "–");
  return clean(out) as unknown as Csl;
}

export function cleanDoi(s: string): string {
  return s.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "");
}

// ---------- 其他名字（spec「文獻的多個名字」） ----------

/** 比較名字用：忽略大小寫、空白 */
const sameKey = (s: string | undefined) => (s ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, "");
export const sameName = (a: string | undefined, b: string | undefined) => sameKey(a) === sameKey(b);

/** 整理其他名字：空白的、和標題一樣的不要，重複的只留前面那個 */
export function cleanTitles(list: AltTitle[], title: string | undefined): AltTitle[] {
  const seen = new Set([sameKey(title)]);
  const out: AltTitle[] = [];
  for (const t of list) {
    const text = t.text.replace(/\s+/g, " ").trim();
    const key = sameKey(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    // 地區、語言只有譯名有
    const note = t.kind === "translated" ? t.note?.replace(/\s+/g, " ").trim() : undefined;
    out.push({ text, ...(t.kind && { kind: t.kind }), ...(note && { note }) });
  }
  return out;
}

/** 讀進來的其他名字：型別不對的略過 */
function readTitles(v: unknown): AltTitle[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x): AltTitle[] => {
    const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const text = str(o.text);
    return text ? [{ text, kind: (Object.keys(TITLE_KINDS) as unknown[]).includes(o.kind) ? (o.kind as TitleKind) : undefined, note: str(o.note) }] : [];
  });
}

export const altNames = (c: Csl | undefined): string[] => (c?.titles ?? []).map((t) => t.text);
/** 標題和其他名字 */
export const allNames = (c: Csl | undefined): string[] => [c?.title ?? "", ...altNames(c)].filter(Boolean);

/** 標記的文字：「原名」「譯名・中國」；沒有標記是空字串 */
export const titleTag = (t: AltTitle): string => (t.kind ? [TITLE_KINDS[t.kind], t.note].filter(Boolean).join("・") : "");
/** 從標記的文字讀回來（BibTeX 的 alttitletype） */
export function parseTitleTag(s: string | undefined): Pick<AltTitle, "kind" | "note"> {
  const [name, ...rest] = (s ?? "").split("・");
  const kind = (Object.keys(TITLE_KINDS) as TitleKind[]).find((k) => TITLE_KINDS[k] === name.trim());
  return { kind, note: rest.join("・") || undefined };
}

/** 標題下面的灰字：「又名 A・B」，超過兩個寫「等 N 個」；沒有其他名字是空字串 */
export function akaText(c: Csl | undefined): string {
  const list = altNames(c);
  return list.length ? `又名 ${list.slice(0, 2).join("・")}${list.length > 2 ? ` 等 ${list.length} 個` : ""}` : "";
}

const foldText = (s: string) => asciiFold(s).toLowerCase();
/** 搜尋是靠其他名字對上的：回傳那個名字（畫成「又名 …」）；標題就對上了，或不是名字對上的，是 undefined */
export function akaHit(c: Csl | undefined, query: string): string | undefined {
  if (!c?.titles?.length) return undefined;
  const title = foldText(c.title ?? "");
  const q = foldText(query).trim();
  if (!q || title.includes(q)) return undefined;
  const whole = altNames(c).find((n) => foldText(n).includes(q));
  if (whole) return whole;
  const missing = q.split(/[\s,，、]+/).filter((p) => p && !title.includes(p));
  return altNames(c).find((n) => missing.some((p) => foldText(n).includes(p)));
}

/** 換成 CSL 的欄位：第一個原名、第一個簡稱（排引用用） */
export function stdTitles(c: Csl): Omit<Csl, "titles"> & { "original-title"?: string; "title-short"?: string } {
  const { titles = [], ...rest } = c;
  const first = (k: TitleKind) => titles.find((t) => t.kind === k)?.text;
  const [original, short] = [first("original"), first("short")];
  return { ...rest, ...(original && { "original-title": original }), ...(short && { "title-short": short }) };
}

/** 匯出成 CSL-JSON：CSL 放不下的（譯名、別名、順序）另外整份寫在 banyan-titles，別的軟體會略過 */
export function exportTitles(c: Csl): Record<string, unknown> {
  const out = stdTitles(c);
  const back = cleanTitles([{ text: out["original-title"] ?? "", kind: "original" }, { text: out["title-short"] ?? "", kind: "short" }], c.title);
  return { ...out, ...(c.titles?.length && JSON.stringify(back) !== JSON.stringify(c.titles) && { "banyan-titles": c.titles }) };
}

// ---------- 引用鍵 ----------

/** 自動產生的引用鍵：第一位作者的姓＋年份，例如 wang2020；重複時加 a、b… */
export function makeCitekey(c: Csl, taken: ReadonlySet<string>): string {
  const first = leadOf(c)?.[0];
  const who = first?.family ?? first?.literal ?? first?.given ?? c.title?.split(/\s+/)[0] ?? "ref";
  const base = (asciiFold(who).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") || "ref") + (yearOf(c) ?? "");
  if (!taken.has(base)) return base;
  for (let i = 0; ; i++) {
    const k = base + suffix(i);
    if (!taken.has(k)) return k;
  }
}

const suffix = (i: number): string => (i < 26 ? String.fromCharCode(97 + i) : suffix(Math.floor(i / 26) - 1) + String.fromCharCode(97 + (i % 26)));

export const asciiFold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "");

// ---------- 重複 ----------

/** 比較標題用：忽略大小寫、標點、空白 */
export const titleKey = (s: string | undefined) => asciiFold(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const isbnKey = (s: string | undefined) => (s ?? "").replace(/[^0-9Xx]/g, "").toUpperCase();

export type DupReason = "doi" | "isbn" | "title";
export const DUP_NAMES: Record<DupReason, string> = { doi: "DOI 相同", isbn: "ISBN 相同", title: "名字、年份相同" };

/** 標題和其他名字，拿來比較 */
export const nameKeys = (c: Csl): string[] => [...new Set(allNames(c).map(titleKey))].filter(Boolean);

/** 兩篇可能重複的原因；不重複是 null */
export function dupReason(a: Csl, b: Csl): DupReason | null {
  if (a.DOI && b.DOI && a.DOI.toLowerCase() === b.DOI.toLowerCase()) return "doi";
  const ia = isbnKey(a.ISBN);
  if (ia && ia === isbnKey(b.ISBN)) return "isbn";
  if (yearOf(a) !== yearOf(b)) return null;
  const names = nameKeys(b);
  if (nameKeys(a).some((k) => names.includes(k))) return "title";
  return null;
}

/** 在 list 裡找可能和 c 重複的；回傳第一個的索引與原因 */
export function findDup<T>(c: Csl, list: T[], refOf: (x: T) => Csl | undefined): { at: number; reason: DupReason } | null {
  const doi = c.DOI?.toLowerCase();
  const isbn = isbnKey(c.ISBN);
  const names = new Set(nameKeys(c));
  const year = yearOf(c);
  for (let i = 0; i < list.length; i++) {
    const o = refOf(list[i]);
    if (!o) continue;
    if (doi && o.DOI?.toLowerCase() === doi) return { at: i, reason: "doi" };
    if (isbn && isbnKey(o.ISBN) === isbn) return { at: i, reason: "isbn" };
    if (names.size && yearOf(o) === year && nameKeys(o).some((k) => names.has(k))) return { at: i, reason: "title" };
  }
  return null;
}

/** 填了幾個欄位（合併時預設留比較完整的那一邊） */
export function filledFields(c: Csl): number {
  return Object.entries(c).filter(([k, v]) => k !== "type" && v !== undefined && v !== "").length;
}

/** 欄位的文字（合併、預覽用） */
export function fieldText(c: Csl, key: CslKey): string {
  const v = c[key];
  if (v === undefined) return "";
  if (key === "titles") return altNames(c).join("・");
  if (isNameKey(key)) return (v as RefName[]).map(nameText).join("、");
  if (isDateKey(key)) return dateText(v as CslDate);
  return String(v);
}

/** 一行灰字：「王小明、陳大文・2020・教育心理學報」 */
export function byline(c: Csl | undefined): string {
  if (!c) return "";
  // 戲劇演出：演出年份（沒有用首演）
  const year = kindOf(c) === "performance" ? (yearOf({ ...c, issued: c["event-date"] ?? c.issued }) ?? yearOf(c)) : yearOf(c);
  return [authorsText(leadOf(c)), year, sourceOf(c)].filter(Boolean).join("・");
}

/** 從類型名稱（「電影」「Podcast」）找回類型；BibTeX 的 type、RIS 的 M3 用 */
export function kindByName(name: string | undefined): RefType | undefined {
  const n = name?.trim().toLowerCase();
  if (!n) return undefined;
  return REF_TYPES.find((t) => TYPE_NAMES[t].toLowerCase() === n);
}
