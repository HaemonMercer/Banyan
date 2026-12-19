import { describe, expect, it } from "vitest";
import { delatex, parseBibtex, splitAuthors, toBibtex } from "./bibtex";
import { authorsText, byline, dupReason, fieldName, initials, kindOf, makeCitekey, nameText, parseDate, parseNames, REF_TYPES, sourceOf, TYPE_FIELDS, TYPE_GROUPS, TYPE_NAMES, typeFields, yearOf, type Csl } from "./csl";
import { detectFormat, exportAs, parseCslJson, parseFile, parseRis, toRis } from "./formats";
import { detectIdent, fromArxiv, fromCrossref, fromHtml, isbnOk } from "./lookup";

const BIB = String.raw`
@string{jap = "Journal of Applied Psychology"}
@comment{這一段不算}
@article{hsu2019,
  title = {Procrastination as {Emotion} Regulation Failure},
  author = {Hsu, Kai and Lin, M. and {World Health Organization}},
  journal = jap,
  year = 2019,
  month = mar,
  volume = {104},
  number = {2},
  pages = {112--130},
  doi = {https://doi.org/10.1037/APL0000412},
  keywords = {拖延, 情緒},
  abstract = "An {"}emotion{"} account of M{\"u}ller's work"
}
@book{carter2016,
  title={Time, Motivation, and the Self},
  author={Carter, Anne},
  publisher={Northfield Press},
  address={Boston},
  year={2016},
  isbn={978-0-306-40615-7}
}
@phdthesis{lin2018, title={大學生學業拖延量表之編製}, author={林佳慧}, school={國立臺灣師範大學}, year={2018}}
@inproceedings{okafor2017, title={Self-compassion and academic delay}, author={Okafor, N. and Reyes, J. and Wu, T. and Kim, S.}, booktitle={Proc. ICEP 2017}, year={2017}, pages={1--8}}
`;

describe("BibTeX", () => {
  it("讀條目、@string、作者、月份、頁碼、DOI、關鍵字", () => {
    const list = parseBibtex(BIB);
    expect(list).toHaveLength(4);
    const [a, b, c, d] = list;
    expect(a.csl).toMatchObject({
      type: "article-journal",
      title: "Procrastination as Emotion Regulation Failure",
      "container-title": "Journal of Applied Psychology",
      volume: "104",
      issue: "2",
      page: "112–130",
      DOI: "10.1037/APL0000412",
      "citation-key": "hsu2019",
      issued: { "date-parts": [[2019, 3]] },
      abstract: 'An "emotion" account of Müller\'s work',
    });
    expect(a.csl.author).toEqual([{ family: "Hsu", given: "Kai" }, { family: "Lin", given: "M." }, { literal: "World Health Organization" }]);
    expect(a.tags).toEqual(["拖延", "情緒"]);
    expect(b.csl).toMatchObject({ type: "book", publisher: "Northfield Press", "publisher-place": "Boston", ISBN: "978-0-306-40615-7" });
    expect(c.csl).toMatchObject({ type: "thesis", publisher: "國立臺灣師範大學", author: [{ family: "林佳慧" }], genre: "博士論文" });
    expect(d.csl).toMatchObject({ type: "paper-conference", "container-title": "Proc. ICEP 2017" });
  });

  it("LaTeX 的字", () => {
    expect(delatex(String.raw`Schr{\"o}dinger \'{e}t\'e \c{c}a {\ss} \& co --- {DNA}`)).toBe("Schrödinger été ça ß & co — DNA");
    expect(splitAuthors("Hsu, Kai and Lin, Mei-Ling and others")).toEqual([
      { family: "Hsu", given: "Kai" },
      { family: "Lin", given: "Mei-Ling" },
    ]);
    expect(splitAuthors("Jane van Doe")).toEqual([{ family: "Doe", given: "Jane van" }]);
  });

  it("壞掉的條目略過，不會讓整個檔案失敗", () => {
    expect(parseBibtex("@article{x, title={A}}\n@misc{broken, title={B}")).toHaveLength(1);
    expect(parseBibtex("沒有條目")).toEqual([]);
  });

  it("再匯出和原檔的欄位一致", () => {
    for (const p of parseBibtex(BIB)) {
      const key = p.csl["citation-key"]!;
      const again = parseBibtex(toBibtex(p.csl, key, p.tags))[0];
      expect(again.csl).toEqual(p.csl);
      expect(again.tags).toEqual(p.tags);
    }
  });

  it("200 篇一次匯入", () => {
    const text = Array.from({ length: 200 }, (_, i) => `@article{k${i}, title={Paper ${i}}, author={Doe, J.}, year={${2000 + (i % 20)}}, journal={J}, doi={10.1/${i}}}`).join("\n");
    const list = parseBibtex(text);
    expect(list).toHaveLength(200);
    expect(new Set(list.map((x) => x.csl.DOI)).size).toBe(200);
  });
});

describe("RIS 與 CSL-JSON", () => {
  const RIS = `TY  - JOUR
TI  - 拖延與自我調節：一個整合模型
AU  - 王小明
AU  - 陳怡君
PY  - 2020/03/05/
JF  - 教育心理學報
VL  - 51
IS  - 3
SP  - 345
EP  - 372
DO  - 10.6251/BEP.202003_51(3).0002
KW  - 拖延
KW  - 自我調節
ER  -

TY  - BOOK
TI  - Time, Motivation, and the Self
AU  - Carter, Anne
PB  - Northfield Press
SN  - 9780306406157
PY  - 2016
ER  - `;

  it("讀 RIS", () => {
    const [a, b] = parseRis(RIS);
    expect(a.csl).toMatchObject({ type: "article-journal", title: "拖延與自我調節：一個整合模型", "container-title": "教育心理學報", page: "345–372", issued: { "date-parts": [[2020, 3, 5]] } });
    expect(a.csl.author).toEqual([{ family: "王小明" }, { family: "陳怡君" }]);
    expect(a.tags).toEqual(["拖延", "自我調節"]);
    expect(b.csl).toMatchObject({ type: "book", ISBN: "9780306406157", author: [{ family: "Carter", given: "Anne" }] });
  });

  it("RIS 再匯出欄位一致", () => {
    for (const p of parseRis(RIS)) expect(parseRis(toRis(p.csl, "k", p.tags))[0]).toEqual(p);
  });

  it("CSL-JSON 讀寫，id 當引用鍵", () => {
    const text = JSON.stringify([{ id: "smith2019", type: "article-journal", title: "A", author: [{ family: "Smith", given: "J" }], issued: { "date-parts": [["2019", "4"]] }, foo: 1, keyword: "x, y" }]);
    const [p] = parseCslJson(text);
    expect(p.csl).toEqual({ type: "article-journal", title: "A", author: [{ family: "Smith", given: "J" }], issued: { "date-parts": [[2019, 4]] }, "citation-key": "smith2019" });
    expect(p.tags).toEqual(["x", "y"]);
    const back = parseCslJson(exportAs("csl", [{ csl: p.csl, key: "smith2019", tags: p.tags }]))[0];
    expect(back).toEqual(p);
  });

  it("分辨格式", () => {
    expect(detectFormat("a.bib", "")).toBe("bibtex");
    expect(detectFormat("a.txt", "TY  - JOUR\nER  - ")).toBe("ris");
    expect(detectFormat("x", "[{}]")).toBe("csl");
    expect(detectFormat("x", "@article{a,}")).toBe("bibtex");
    expect(detectFormat("x.txt", "hello")).toBeNull();
    expect(parseFile("ris", RIS)).toHaveLength(2);
  });
});

describe("書目資料", () => {
  it("作者的顯示", () => {
    expect(nameText({ family: "王小明" })).toBe("王小明");
    expect(nameText({ family: "王", given: "小明" })).toBe("王小明");
    expect(nameText({ family: "Hsu", given: "Kai-Lin Marie" })).toBe("Hsu, K.-L. M.");
    expect(initials("M.")).toBe("M.");
    expect(authorsText([{ family: "王小明" }, { family: "陳大文" }])).toBe("王小明、陳大文");
    expect(authorsText([{ family: "A" }, { family: "B" }, { family: "C" }, { family: "Moreau", given: "L" }].reverse())).toBe("Moreau, L. 等");
    expect(parseNames("Hsu, Kai; Mei Lin\n王小明")).toEqual([{ family: "Hsu", given: "Kai" }, { family: "Lin", given: "Mei" }, { family: "王小明" }]);
  });

  it("日期、年份、出處", () => {
    expect(parseDate("2020/3/5")).toEqual({ "date-parts": [[2020, 3, 5]] });
    expect(parseDate("2020年3月")).toEqual({ "date-parts": [[2020, 3]] });
    expect(yearOf({ type: "book", issued: { literal: "September 2004" } })).toBe(2004);
    expect(sourceOf({ type: "book", publisher: "P", "container-title": "C" })).toBe("P");
    expect(sourceOf({ type: "article-journal", "container-title": "J" })).toBe("J");
  });

  it("引用鍵：姓加年份，重複加 a、b", () => {
    const c: Csl = { type: "book", author: [{ family: "Müller" }], issued: { "date-parts": [[2020]] } };
    expect(makeCitekey(c, new Set())).toBe("muller2020");
    expect(makeCitekey(c, new Set(["muller2020", "muller2020a"]))).toBe("muller2020b");
    expect(makeCitekey({ type: "book", author: [{ family: "王" }], issued: { "date-parts": [[2020]] } }, new Set())).toBe("王2020");
  });

  it("可能重複：DOI、ISBN、標題與年份（忽略大小寫、標點）", () => {
    expect(dupReason({ type: "book", DOI: "10.1/A" }, { type: "book", DOI: "10.1/a" })).toBe("doi");
    expect(dupReason({ type: "book", ISBN: "978-0-306-40615-7" }, { type: "book", ISBN: "9780306406157" })).toBe("isbn");
    expect(dupReason({ type: "book", title: "Time, Motivation!", issued: { "date-parts": [[2016]] } }, { type: "book", title: "time motivation", issued: { "date-parts": [[2016]] } })).toBe("title");
    expect(dupReason({ type: "book", title: "A", issued: { "date-parts": [[2016]] } }, { type: "book", title: "A", issued: { "date-parts": [[2017]] } })).toBeNull();
  });
});

describe("識別碼", () => {
  it("分辨 DOI、ISBN、arXiv、網址", () => {
    expect(detectIdent("10.1037/edu0000412")).toEqual({ kind: "doi", id: "10.1037/edu0000412" });
    expect(detectIdent("https://doi.org/10.1037/edu0000412.")).toEqual({ kind: "doi", id: "10.1037/edu0000412" });
    expect(detectIdent("978-0-306-40615-7")).toEqual({ kind: "isbn", id: "9780306406157" });
    expect(detectIdent("ISBN 0-306-40615-2")).toEqual({ kind: "isbn", id: "0306406152" });
    expect(detectIdent("9780306406158")).toBeNull();
    expect(detectIdent("arXiv:2101.00001v2")).toEqual({ kind: "arxiv", id: "2101.00001v2" });
    expect(detectIdent("https://arxiv.org/abs/2101.00001")).toEqual({ kind: "arxiv", id: "2101.00001" });
    expect(detectIdent("2101.00001")).toEqual({ kind: "arxiv", id: "2101.00001" });
    expect(detectIdent("https://example.com/paper")).toEqual({ kind: "url", id: "https://example.com/paper" });
    expect(detectIdent("隨便打的字")).toBeNull();
    expect(isbnOk("080442957X")).toBe(true);
  });

  it("讀 Crossref", () => {
    const c = fromCrossref({ type: "journal-article", title: ["Procrastination"], subtitle: ["A review"], author: [{ given: "Kai", family: "Hsu" }, { name: "WHO" }], "container-title": ["J. Appl. Psychol."], issued: { "date-parts": [[2019, 5]] }, page: "112-130", DOI: "10.1037/apl0000412", ISSN: ["0021-9010"], abstract: "<jats:p>Hi <i>there</i></jats:p>" });
    expect(c).toMatchObject({ type: "article-journal", title: "Procrastination: A review", "container-title": "J. Appl. Psychol.", page: "112–130", ISSN: "0021-9010", abstract: "Hi there", URL: "https://doi.org/10.1037/apl0000412" });
    expect(c.author).toEqual([{ family: "Hsu", given: "Kai" }, { literal: "WHO" }]);
    // 沒有 issued 時用出版日期
    expect(fromCrossref({ type: "book", title: ["B"], issued: { "date-parts": [[null]] }, "published-print": { "date-parts": [[2001]] } }).issued).toEqual({ "date-parts": [[2001]] });
  });

  it("讀 arXiv", () => {
    const xml = `<feed><entry><id>x</id><published>2021-01-02T00:00:00Z</published><title>Deep
      Thing &amp; More</title><summary> S </summary><author><name>Ada Lovelace</name></author><author><name>Alan Turing</name></author></entry></feed>`;
    expect(fromArxiv(xml, "2101.00001v2")).toMatchObject({ title: "Deep Thing & More", author: [{ family: "Lovelace", given: "Ada" }, { family: "Turing", given: "Alan" }], issued: { "date-parts": [[2021, 1, 2]] }, URL: "https://arxiv.org/abs/2101.00001", publisher: "arXiv" });
    expect(() => fromArxiv("<feed></feed>", "1")).toThrow();
  });

  it("讀網頁上的書目標記，沒有就當成網頁", () => {
    const html = `<html><head><title>x</title><meta name="citation_title" content="A &amp; B"><meta name="citation_author" content="Hsu, Kai"><meta name="citation_author" content="Lin, Mei"><meta name="citation_journal_title" content="J"><meta name="citation_publication_date" content="2019/05/01"><meta name="citation_firstpage" content="3"><meta name="citation_lastpage" content="9"></head></html>`;
    expect(fromHtml(html, "https://x.org/a")).toMatchObject({ type: "article-journal", title: "A & B", "container-title": "J", page: "3–9", issued: { "date-parts": [[2019, 5, 1]] } });
    const page = fromHtml(`<title>Hello</title><meta property="og:site_name" content="Site">`, "https://www.x.org/a");
    expect(page).toMatchObject({ type: "webpage", title: "Hello", "container-title": "Site", URL: "https://www.x.org/a" });
    expect(page.accessed).toBeDefined();
  });
});

describe("更多類型（電影、遊戲、戲劇⋯⋯）", () => {
  const film: Csl = {
    type: "motion_picture",
    title: "Inception",
    director: [{ family: "Nolan", given: "Christopher" }],
    author: [{ family: "Nolan", given: "Christopher" }],
    performer: [{ family: "DiCaprio", given: "Leonardo" }, { family: "Watanabe", given: "Ken" }],
    issued: { "date-parts": [[2010, 7, 16]] },
    publisher: "Warner Bros.",
    dimensions: "148 分鐘",
    URL: "https://www.imdb.com/title/tt1375666/",
  };
  const game: Csl = {
    type: "software",
    genre: "遊戲",
    title: "The Legend of Zelda: Breath of the Wild",
    author: [{ literal: "Nintendo EPD" }],
    issued: { "date-parts": [[2017, 3, 3]] },
    publisher: "Nintendo",
    medium: "Nintendo Switch",
    "collection-title": "The Legend of Zelda",
    version: "1.6.0",
  };
  const play: Csl = {
    type: "performance",
    title: "等待果陀",
    author: [{ family: "Beckett", given: "Samuel" }],
    director: [{ family: "吳興國" }],
    publisher: "當代傳奇劇場",
    issued: { "date-parts": [[1953]] },
    "event-date": { "date-parts": [[2005, 5, 1]] },
    "event-place": "臺北",
  };
  const podcast: Csl = { type: "broadcast", genre: "Podcast", title: "Episode 1: The Alibi", author: [{ family: "Koenig", given: "Sarah" }], "container-title": "Serial", number: "1", issued: { "date-parts": [[2014, 10, 3]] } };
  const video: Csl = { type: "motion_picture", genre: "線上影片", title: "But what is a neural network?", director: [{ literal: "3Blue1Brown" }], "container-title": "3Blue1Brown", medium: "YouTube", issued: { "date-parts": [[2017, 10, 5]] }, URL: "https://www.youtube.com/watch?v=aircAruvnKk" };

  it("類型分組涵蓋每一種，名稱不重複", () => {
    expect(TYPE_GROUPS.map((g) => g.name)).toEqual(["學術", "新聞與網路", "影音", "表演與藝術", "遊戲與軟體", "其他"]);
    expect(new Set(REF_TYPES).size).toBe(REF_TYPES.length);
    expect(new Set(REF_TYPES.map((t) => TYPE_NAMES[t])).size).toBe(REF_TYPES.length);
    for (const t of REF_TYPES) expect(TYPE_FIELDS[t][0]).toBe("title");
  });

  it("線上影片、Podcast、遊戲用類別分辨；換類型時留下已填的值", () => {
    expect(kindOf(game)).toBe("game");
    expect(kindOf(podcast)).toBe("podcast");
    expect(kindOf(video)).toBe("video");
    expect(kindOf(film)).toBe("motion_picture");
    expect(kindOf({ type: "software", title: "Zotero" })).toBe("software");
    expect(typeFields("game", { type: "document" })).toEqual({ type: "software", genre: "遊戲" });
    expect(typeFields("book", game)).toEqual({ type: "book", genre: undefined });
    expect(typeFields("book", { type: "thesis", genre: "碩士論文" })).toEqual({ type: "book", genre: "碩士論文" });
  });

  it("欄位照類型改名字", () => {
    expect(fieldName("motion_picture", "author")).toBe("編劇");
    expect(fieldName("motion_picture", "publisher")).toBe("發行商");
    expect(fieldName("game", "author")).toBe("開發商");
    expect(fieldName("game", "medium")).toBe("平台");
    expect(fieldName("performance", "author")).toBe("劇作家");
    expect(fieldName("performance", "publisher")).toBe("劇團");
    expect(fieldName("song", "container-title")).toBe("專輯");
    expect(fieldName("podcast", "author")).toBe("主持人");
    expect(fieldName("article-journal", "author")).toBe("作者");
    expect(TYPE_FIELDS.motion_picture.slice(0, 4)).toEqual(["title", "titles", "director", "author"]);
  });

  it("一行灰字：電影是導演、遊戲是開發商與平台、戲劇是演出年份", () => {
    expect(byline(film)).toBe("Nolan, C.・2010・Warner Bros.");
    expect(byline(game)).toBe("Nintendo EPD・2017・Nintendo Switch");
    expect(byline(play)).toBe("Beckett, S.・2005・當代傳奇劇場");
    expect(byline(podcast)).toBe("Koenig, S.・2014・Serial");
    expect(byline(video)).toBe("3Blue1Brown・2017・3Blue1Brown");
    expect(makeCitekey(film, new Set())).toBe("nolan2010");
    expect(makeCitekey(game, new Set())).toBe("nintendoepd2017");
  });

  it("CSL-JSON：別的軟體的類型、媒介裡的類別、不認得的類型", () => {
    const [a, b, c, d] = parseCslJson(
      JSON.stringify([
        { type: "motion-picture", title: "Film" },
        { type: "software", title: "Game", genre: "Video game" },
        { type: "broadcast", title: "Ep", medium: "Podcast" },
        { type: "map", title: "Taipei", note: "1:5000" },
      ]),
    ).map((p) => p.csl);
    expect(a.type).toBe("motion_picture");
    expect(kindOf(b)).toBe("game");
    expect(kindOf(c)).toBe("podcast");
    expect(c.medium).toBeUndefined();
    expect(d.type).toBe("document");
    expect(d.note).toBe("1:5000\n原本的類型：map");
  });

  const keys = ["film", "game", "play", "podcast", "video"];
  const list = [film, game, play, podcast, video];
  const strip = (c: Csl) => ({ ...c, "citation-key": undefined });

  it("BibTeX 匯出再匯回：類型、角色、新欄位都還在", () => {
    const text = list.map((c, i) => toBibtex(c, keys[i])).join("\n\n");
    expect(text).toContain("@misc{film,");
    expect(text).toContain("type = {電影}");
    expect(text).toContain("@software{game,");
    expect(text).toContain("director = {Nolan, Christopher}");
    const back = parseBibtex(text).map((p) => p.csl);
    back.forEach((c, i) => {
      expect(kindOf(c)).toBe(kindOf(list[i]));
      expect(strip(c)).toEqual(strip({ ...list[i], "citation-key": keys[i] }));
    });
  });

  it("RIS 匯出再匯回：電影 MPCT、導演 A3、演出者 A4", () => {
    const ris = toRis(film, "film");
    expect(ris).toMatch(/^TY {2}- MPCT/);
    expect(ris).toContain("A3  - Nolan, Christopher");
    expect(ris).toContain("A4  - DiCaprio, Leonardo");
    expect(toRis(game, "game")).toContain("M3  - 遊戲");
    expect(toRis(play, "play")).toMatch(/^TY {2}- GEN[\s\S]*M3 {2}- 戲劇演出/);
    for (const c of [film, game, podcast, video]) {
      const [back] = parseRis(toRis(c, "k"));
      expect(kindOf(back.csl)).toBe(kindOf(c));
      expect(back.csl.title).toBe(c.title);
    }
    const [f] = parseRis(toRis(film, "film"));
    expect(f.csl.director).toEqual(film.director);
    expect(f.csl.performer).toEqual(film.performer);
    expect(f.csl.dimensions).toBe("148 分鐘");
    const [g] = parseRis(toRis(game, "game"));
    expect(g.csl.medium).toBe("Nintendo Switch");
    expect(g.csl.version).toBe("1.6.0");
  });

  it("網址：YouTube 是線上影片、og:type video.movie 是電影、Steam 是遊戲", () => {
    const page = (type: string) => `<html><head><meta property="og:title" content="T"><meta property="og:type" content="${type}"><meta property="og:site_name" content="YouTube"></head></html>`;
    const yt = fromHtml(page("video.other"), "https://www.youtube.com/watch?v=x");
    expect(kindOf(yt)).toBe("video");
    expect(yt.medium).toBe("YouTube");
    expect(kindOf(fromHtml(page("video.movie"), "https://www.imdb.com/title/tt1/"))).toBe("motion_picture");
    expect(kindOf(fromHtml(page("website"), "https://store.steampowered.com/app/1/"))).toBe("game");
    expect(kindOf(fromHtml(page("website"), "https://example.com/"))).toBe("webpage");
  });
});
