// 用識別碼查書目資料（spec「新增文獻」）：DOI 查 Crossref、ISBN 查 Open Library、arXiv 查 arXiv，網址讀網頁上的書目標記。
// 怎麼連到外面由呼叫的人決定（桌面版直接連、網頁版經過伺服器的 /api/lookup），這裡只管要連哪裡、怎麼讀回來的資料。
import { cleanDoi, normalize, parseName, type Csl, type RefName } from "./csl";

export type Ident = { kind: "doi" | "isbn" | "arxiv" | "url"; id: string };

export interface Fetched {
  ok: boolean;
  status: number;
  text: string;
}
export type Fetcher = (url: string, accept: string) => Promise<Fetched>;

export const IDENT_NAMES: Record<Ident["kind"], string> = { doi: "DOI", isbn: "ISBN", arxiv: "arXiv", url: "網址" };

/** 看打的字是哪一種識別碼；都不是是 null */
export function detectIdent(text: string): Ident | null {
  const t = text.trim();
  if (!t) return null;
  const doi = /(?:doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[^\s"<>]+)/i.exec(t);
  if (doi && (!/^https?:/i.test(t) || /doi\.org\//i.test(t))) return { kind: "doi", id: doi[1].replace(/[.,;]+$/, "") };
  const arxiv = /(?:arxiv\.org\/(?:abs|pdf)\/|arxiv:\s*)?(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)(?:\.pdf)?$/i.exec(t);
  if (arxiv && (/arxiv/i.test(t) || /^\d{4}\.\d{4,5}(v\d+)?$/.test(t))) return { kind: "arxiv", id: arxiv[1] };
  const digits = t.replace(/^isbn[:\s]*/i, "").replace(/[\s-]/g, "");
  if (/^(97[89])?\d{9}[\dXx]$/.test(digits) && isbnOk(digits)) return { kind: "isbn", id: digits.toUpperCase() };
  if (/^https?:\/\/\S+$/i.test(t)) return { kind: "url", id: t };
  if (/^www\.\S+\.\S+$/i.test(t)) return { kind: "url", id: `https://${t}` };
  return null;
}

/** ISBN 的檢查碼 */
export function isbnOk(s: string): boolean {
  if (s.length === 10) {
    const sum = [...s].reduce((n, c, i) => n + (c.toUpperCase() === "X" ? 10 : Number(c)) * (10 - i), 0);
    return sum % 11 === 0;
  }
  if (s.length === 13) {
    const sum = [...s].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0);
    return sum % 10 === 0;
  }
  return false;
}

export class NotFound extends Error {
  constructor(msg = "查不到，可以手動填") {
    super(msg);
  }
}

/** 查書目資料；查不到丟出 NotFound，連不上丟出一般的錯誤 */
export async function lookup(ident: Ident, get: Fetcher): Promise<Csl> {
  if (ident.kind === "doi") return byDoi(ident.id, get);
  if (ident.kind === "isbn") return byIsbn(ident.id, get);
  if (ident.kind === "arxiv") return byArxiv(ident.id, get);
  return byUrl(ident.id, get);
}

async function json(get: Fetcher, url: string, accept = "application/json"): Promise<unknown | null> {
  const r = await get(url, accept);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`查詢服務回應 ${r.status}`);
  try {
    return JSON.parse(r.text);
  } catch {
    return null;
  }
}

// ---------- DOI ----------

async function byDoi(doi: string, get: Fetcher): Promise<Csl> {
  const id = cleanDoi(doi);
  const cr = (await json(get, `https://api.crossref.org/works/${encodeURIComponent(id)}`)) as { message?: Record<string, unknown> } | null;
  if (cr?.message) return fromCrossref(cr.message);
  // 不是 Crossref 的 DOI（例如 DataCite）：用 doi.org 的內容協商拿 CSL-JSON
  const csl = (await json(get, `https://doi.org/${encodeURI(id)}`, "application/vnd.citationstyles.csl+json")) as Record<string, unknown> | null;
  if (csl && typeof csl === "object" && csl.title) return normalize({ ...csl, DOI: id });
  throw new NotFound();
}

/** Crossref 的格式和 CSL 很像，只是很多欄位是陣列、日期放在好幾個地方 */
export function fromCrossref(m: Record<string, unknown>): Csl {
  const date = (m.issued as { "date-parts"?: unknown[][] } | undefined)?.["date-parts"]?.[0]?.[0] != null ? m.issued : (m["published-print"] ?? m["published-online"] ?? m.created);
  const title = [m.title, m.subtitle].map((x) => (Array.isArray(x) ? x[0] : x)).filter((x) => typeof x === "string" && x.trim());
  return normalize({
    ...m,
    title: title.length === 2 && !String(title[0]).includes(":") ? `${title[0]}: ${title[1]}` : title[0],
    "title-short": m["short-title"],
    issued: date,
    abstract: typeof m.abstract === "string" ? stripTags(m.abstract) : undefined,
    "container-title": m["container-title"],
    ISBN: Array.isArray(m.ISBN) ? m.ISBN[0] : m.ISBN,
    ISSN: Array.isArray(m.ISSN) ? m.ISSN[0] : m.ISSN,
    URL: m.DOI ? `https://doi.org/${m.DOI}` : m.URL,
    genre: undefined,
  });
}

const stripTags = (s: string) =>
  s
    .replace(/<jats:title>[^<]*<\/jats:title>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// ---------- ISBN ----------

async function byIsbn(isbn: string, get: Fetcher): Promise<Csl> {
  const key = `ISBN:${isbn}`;
  const r = (await json(get, `https://openlibrary.org/api/books?bibkeys=${key}&format=json&jscmd=data`)) as Record<string, Record<string, unknown>> | null;
  const b = r?.[key];
  if (!b?.title) throw new NotFound();
  const names = (v: unknown) => (Array.isArray(v) ? v.map((x) => (x as { name?: string }).name).filter((x): x is string => !!x) : []);
  // 其他書名只在 details 裡；查不到就算了
  const more = (await json(get, `https://openlibrary.org/api/books?bibkeys=${key}&format=json&jscmd=details`).catch(() => null)) as Record<string, { details?: { other_titles?: unknown } }> | null;
  const other = more?.[key]?.details?.other_titles;
  const title = b.subtitle ? `${b.title}: ${b.subtitle}` : b.title;
  return normalize({
    type: "book",
    title,
    titles: Array.isArray(other) ? other.map((text) => ({ text, kind: "alias" })) : undefined,
    author: names(b.authors).map(parseName),
    publisher: names(b.publishers)[0],
    "publisher-place": names(b.publish_places)[0],
    issued: typeof b.publish_date === "string" ? { raw: b.publish_date } : undefined,
    ISBN: isbn,
    URL: typeof b.url === "string" ? b.url : undefined,
  });
}

// ---------- arXiv ----------

async function byArxiv(id: string, get: Fetcher): Promise<Csl> {
  const r = await get(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`, "application/atom+xml");
  if (!r.ok) throw new Error(`查詢服務回應 ${r.status}`);
  return fromArxiv(r.text, id);
}

export function fromArxiv(xml: string, id: string): Csl {
  const entry = /<entry>([\s\S]*?)<\/entry>/.exec(xml)?.[1];
  const tag = (s: string, t: string) => unxml(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`).exec(s)?.[1] ?? "");
  if (!entry || !tag(entry, "title") || /<title>Error<\/title>/.test(entry)) throw new NotFound();
  const authors = [...entry.matchAll(/<author>([\s\S]*?)<\/author>/g)].map((m) => parseName(tag(m[1], "name")));
  const doi = tag(entry, "arxiv:doi");
  const journal = tag(entry, "arxiv:journal_ref");
  const bare = id.replace(/v\d+$/, "");
  return normalize({
    type: journal ? "article-journal" : "document",
    title: tag(entry, "title"),
    author: authors,
    issued: { raw: tag(entry, "published").slice(0, 10) },
    abstract: tag(entry, "summary"),
    "container-title": journal || undefined,
    publisher: journal ? undefined : "arXiv",
    number: `arXiv:${bare}`,
    DOI: doi || undefined,
    URL: `https://arxiv.org/abs/${bare}`,
  });
}

const unxml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

// ---------- 網址 ----------

async function byUrl(url: string, get: Fetcher): Promise<Csl> {
  const r = await get(url, "text/html,application/xhtml+xml");
  if (!r.ok) throw new Error(`網站回應 ${r.status}`);
  const page = fromHtml(r.text, url);
  // 網頁上有 DOI：用 Crossref 的比較完整
  if (page.DOI) return byDoi(page.DOI, get).catch(() => page);
  return page;
}

/** 讀網頁上的書目標記（Google Scholar 用的 citation_*、Dublin Core），沒有就當成網頁 */
export function fromHtml(html: string, url: string): Csl {
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => {
    const t = m[0];
    const name = (/\b(?:name|property)\s*=\s*["']([^"']+)["']/i.exec(t)?.[1] ?? "").toLowerCase();
    const content = unxml(/\bcontent\s*=\s*["']([^"']*)["']/i.exec(t)?.[1] ?? "");
    return [name, content] as const;
  });
  const all = (...keys: string[]) => keys.flatMap((k) => metas.filter(([n, c]) => n === k && c).map(([, c]) => c));
  const one = (...keys: string[]) => all(...keys)[0];
  const title = one("citation_title", "dc.title", "og:title") ?? unxml(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  const authors: RefName[] = all("citation_author", "dc.creator").map(parseName);
  const journal = one("citation_journal_title");
  const conf = one("citation_conference_title");
  const book = one("citation_inbook_title", "citation_book_title");
  const thesis = one("citation_dissertation_institution");
  const date = one("citation_publication_date", "citation_date", "citation_online_date", "dc.date", "article:published_time");
  const fp = one("citation_firstpage");
  const lp = one("citation_lastpage");
  const scholarly = !!one("citation_title");
  const host = (() => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();
  // 影音、遊戲的頁面（spec「更多類型」的查詢）：看 og:type 和網站
  const og = (one("og:type") ?? "").toLowerCase();
  const site = one("og:site_name") ?? host;
  const media: { type: string; genre?: string } | null =
    og === "video.movie" ? { type: "motion_picture" }
    : og === "video.episode" || og === "video.tv_show" ? { type: "broadcast" }
    : og.startsWith("video") || /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|bilibili\.com)$/.test(host) ? { type: "motion_picture", genre: "線上影片" }
    : og.startsWith("music") ? { type: "song" }
    : /store\.steampowered\.com$|(^|\.)itch\.io$|store\.epicgames\.com$/.test(host) ? { type: "software", genre: "遊戲" }
    : null;
  const type = journal ? "article-journal" : conf ? "paper-conference" : book ? "chapter" : thesis ? "thesis" : one("citation_technical_report_institution") ? "report" : scholarly ? "document" : media ? media.type : "webpage";
  const isMedia = !scholarly && !!media;
  return normalize({
    type,
    genre: isMedia ? media!.genre : undefined,
    medium: isMedia && media!.genre === "線上影片" ? site : undefined,
    title,
    author: authors,
    issued: date ? { raw: date.slice(0, 10).replace(/\//g, "-") } : undefined,
    "container-title": journal ?? conf ?? book ?? (type === "webpage" ? (one("og:site_name") ?? host) : undefined),
    volume: one("citation_volume"),
    issue: one("citation_issue"),
    page: fp ? (lp ? `${fp}–${lp}` : fp) : undefined,
    publisher: one("citation_publisher", "dc.publisher") ?? thesis ?? one("citation_technical_report_institution"),
    DOI: one("citation_doi", "dc.identifier")?.match(/10\.\d{4,9}\/\S+/)?.[0],
    ISBN: one("citation_isbn"),
    ISSN: one("citation_issn"),
    abstract: one("citation_abstract", "dc.description", "description", "og:description"),
    language: one("citation_language", "dc.language"),
    URL: url,
    accessed: type === "webpage" || isMedia ? { "date-parts": [todayParts()] } : undefined,
  });
}

const todayParts = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()];
};
