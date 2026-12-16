import { describe, expect, it } from "vitest";
import type { Csl } from "../csl";
import { loadCiter, segText, type CiteItem, type CiteStyle } from "./engine";

const zhBook: Csl = { type: "book", title: "卡片筆記法的實踐", author: [{ family: "王小明" }], issued: { "date-parts": [[2020]] }, publisher: "寫作出版社" };
const zhPaper: Csl = { type: "article-journal", title: "卡片式寫作與論文的組織", author: [{ family: "陳大文" }, { family: "李", given: "小華" }], issued: { "date-parts": [[2021]] }, "container-title": "教育研究學刊", volume: "14", issue: "1", page: "1-22" };
const zhThree: Csl = { type: "thesis", title: "筆記方法的影響", author: [{ family: "林怡君" }, { family: "張三" }, { family: "李四" }], issued: { "date-parts": [[2022]] }, publisher: "某某大學", genre: "未出版碩士論文" };
const book: Csl = { type: "book", title: "How to take smart notes", author: [{ family: "Ahrens", given: "Sönke" }], issued: { "date-parts": [[2017]] }, publisher: "CreateSpace" };
const paper: Csl = { type: "article-journal", title: "The pen is mightier than the keyboard", author: [{ family: "Mueller", given: "Pam A." }, { family: "Oppenheimer", given: "Daniel M." }], issued: { "date-parts": [[2014]] }, "container-title": "Psychological Science", volume: "25", issue: "6", page: "1159-1168", DOI: "10.1177/0956797614524581" };
const it_ = (csl: Csl, more: Partial<CiteItem> = {}): CiteItem => ({ key: csl.title!, csl, ...more });
const lay = async (list: CiteItem[][], style: CiteStyle = "apa") => {
  const l = (await loadCiter(style)).lay(style, list);
  return { cites: l.cites.map(segText), bib: l.bib.map((b) => segText(b.segs)), raw: l };
};

describe("引用排版", () => {
  it("內文：中文全形、外文半形，放在一起中文在前", async () => {
    const { cites } = await lay([[it_(zhBook)], [it_(zhPaper)], [it_(zhThree)], [it_(book)], [it_(paper)], [it_(paper), it_(book), it_(zhPaper), it_(zhBook)]]);
    expect(cites).toEqual(["（王小明，2020）", "（陳大文、李小華，2021）", "（林怡君等人，2022）", "(Ahrens, 2017)", "(Mueller & Oppenheimer, 2014)", "（王小明，2020；陳大文、李小華，2021；Ahrens, 2017; Mueller & Oppenheimer, 2014）"]);
  });
  it("頁碼、前綴、只顯示年份；有前綴就照選的順序", async () => {
    const { cites } = await lay([
      [it_(zhBook, { locator: "12-15" })],
      [it_(book, { locator: "12" })],
      [it_(book, { locator: "12-15" })],
      [it_(zhBook, { yearOnly: true })],
      [it_(book, { yearOnly: true })],
      [it_(book, { prefix: "see" }), it_(zhBook, { prefix: "參見", locator: "12" })],
    ]);
    expect(cites).toEqual(["（王小明，2020，頁 12–15）", "(Ahrens, 2017, p. 12)", "(Ahrens, 2017, pp. 12–15)", "（2020）", "(2017)", "（see Ahrens, 2017；參見王小明，2020，頁 12）"]);
  });
  it("參考文獻：兩種順序、標點、粗斜體", async () => {
    const all = [[it_(zhPaper), it_(paper), it_(zhBook), it_(book), it_(zhThree)]];
    const foreign = ["Ahrens, S. (2017). How to take smart notes. CreateSpace.", "Mueller, P. A., & Oppenheimer, D. M. (2014). The pen is mightier than the keyboard. Psychological Science, 25(6), 1159–1168. https://doi.org/10.1177/0956797614524581"];
    const zh = ["王小明（2020）。卡片筆記法的實踐。寫作出版社。", "林怡君、張三、李四（2022）。筆記方法的影響（未出版碩士論文）。某某大學。", "陳大文、李小華（2021）。卡片式寫作與論文的組織。教育研究學刊，14（1），1–22。"];
    const a = await lay(all);
    expect(a.bib).toEqual([...foreign, ...zh]);
    expect((await lay(all, "apa-zh")).bib).toEqual([...zh, ...foreign]);
    expect(a.raw.bib[0].segs.filter((s) => s.i).map((s) => s.t)).toEqual(["How to take smart notes"]);
    expect(a.raw.bib[4].segs.filter((s) => s.b).map((s) => s.t)).toEqual(["教育研究學刊，14"]);
  });
  it("同作者同一年加 a、b；沒有作者、沒有日期", async () => {
    const zh2: Csl = { ...zhBook, title: "二、續集" };
    const en2: Csl = { ...book, title: "Another book" };
    const l = await lay([[it_(zhBook)], [it_(zh2)], [it_(book)], [it_(en2)], [it_({ type: "webpage", title: "卡片的歷史" })], [it_({ type: "book", title: "書" })]]);
    expect(l.cites.slice(0, 4).sort()).toEqual(["(Ahrens, 2017a)", "(Ahrens, 2017b)", "（王小明，2020a）", "（王小明，2020b）"]);
    expect(l.cites.slice(4)).toEqual(["（〈卡片的歷史〉，無日期）", "（《書》，無日期）"]);
    expect(l.bib.filter((b) => /2020a|2017a/.test(b))).toHaveLength(2);
    expect(l.bib).toContain("卡片的歷史（無日期）。");
  });
  it("書的章節、報紙、網頁", async () => {
    const l = await lay([
      [
        it_({ type: "chapter", title: "從閱讀到寫作：中小學現況大調查", author: [{ family: "何琦瑜" }], issued: { "date-parts": [[2007]] }, "container-title": "教出寫作力", editor: [{ family: "何琦瑜" }, { family: "吳毓珍" }], page: "172-176", publisher: "天下" }),
        it_({ type: "article-newspaper", title: "行動書車－不如垃圾車", author: [{ family: "潘西對" }], issued: { "date-parts": [[2007, 4, 23]] }, "container-title": "自由時報", URL: "http://example.com/a" }),
      ],
    ]);
    expect(l.bib).toEqual(["何琦瑜（2007）。從閱讀到寫作：中小學現況大調查。載於何琦瑜、吳毓珍（主編），教出寫作力（頁 172–176）。天下。", "潘西對（2007 年 4 月 23 日）。行動書車－不如垃圾車。自由時報。http://example.com/a"]);
  });
  it("連續排兩次結果一樣", async () => {
    const a = await lay([[it_(book)], [it_(paper)]]);
    expect((await lay([[it_(book)], [it_(paper)]])).raw).toEqual(a.raw);
    expect((await lay([[it_(paper)]])).bib).toHaveLength(1);
    expect(await lay([])).toMatchObject({ cites: [], bib: [] });
  });
  const mixed = () => [[it_(zhPaper)], [it_(book, { locator: "12-15" })], [it_(zhBook, { locator: "12" }), it_(paper)], [it_(zhBook, { yearOnly: true, locator: "3" })], [it_(zhPaper), it_(book, { locator: "3", label: "chapter", prefix: "see" })]];
  it("Chicago：作者和年份中間是空格，頁碼不寫「頁」", async () => {
    const l = await lay(mixed(), "chicago");
    expect(l.cites).toEqual(["（陳大文、李小華 2021）", "(Ahrens 2017, 12–15)", "（王小明 2020，12；Mueller and Oppenheimer 2014）", "（2020，3）", "（陳大文、李小華 2021；see Ahrens 2017, chap. 3）"]);
    expect(l.bib).toEqual([
      "Ahrens, Sönke. 2017. How to Take Smart Notes. CreateSpace.",
      "Mueller, Pam A., and Daniel M. Oppenheimer. 2014. “The Pen Is Mightier than the Keyboard.” Psychological Science 25 (6): 1159–68. https://doi.org/10.1177/0956797614524581.",
      "王小明。2020。《卡片筆記法的實踐》。寫作出版社。",
      "陳大文、李小華。2021。〈卡片式寫作與論文的組織〉。《教育研究學刊》14（1）：1–22。",
    ]);
  });
  it("Chicago 的書章節：卷數只印一次", async () => {
    const l = await lay([[it_({ type: "chapter", title: "Working memory", author: [{ family: "Baddeley", given: "Alan" }], issued: { "date-parts": [[1974]] }, "container-title": "The psychology", volume: "8", page: "47-89", publisher: "Academic Press" })]], "chicago");
    expect(l.bib).toEqual(["Baddeley, Alan. 1974. “Working Memory.” In The Psychology, vol. 8. Academic Press."]);
  });
  it("IEEE：中英文一起編號，照出現的順序；中間插一篇後面跟著變", async () => {
    const l = await lay(mixed(), "ieee");
    expect(l.cites).toEqual(["[1]", "[2, pp. 12–15]", "[3, 頁 12], [4]", "[3, 頁 3]", "[1], see [2, Ch. 3]"]);
    expect(l.bib).toEqual([
      "[1]\t陳大文、李小華，「卡片式寫作與論文的組織」，《教育研究學刊》，第 14 卷第 1 期，頁 1–22，2021。",
      "[2]\tS. Ahrens, How to take smart notes. CreateSpace, 2017.",
      "[3]\t王小明，《卡片筆記法的實踐》，寫作出版社，2020。",
      "[4]\tP. A. Mueller and D. M. Oppenheimer, “The pen is mightier than the keyboard,” Psychological Science, vol. 25, no. 6, pp. 1159–1168, 2014, doi: 10.1177/0956797614524581.",
    ]);
    const more = await lay([[it_(zhThree)], ...mixed()], "ieee");
    expect(more.cites.slice(0, 4)).toEqual(["[1]", "[2]", "[3, pp. 12–15]", "[4, 頁 12], [5]"]);
    // 一個引用裡照號碼排
    expect((await lay([[it_(book)], [it_(zhBook)], [it_(zhBook), it_(book)]], "ieee")).cites[2]).toBe("[1], [2]");
  });
  it("MLA：沒有年份；同作者好幾篇加標題；沒有頁碼時作者一定要寫", async () => {
    const l = await lay(mixed(), "mla");
    expect(l.cites).toEqual(["（陳大文、李小華）", "(Ahrens 12–15)", "（王小明 12；Mueller and Oppenheimer）", "（3）", "（陳大文、李小華；see Ahrens, ch. 3）"]);
    expect(l.bib[3]).toBe("陳大文、李小華。〈卡片式寫作與論文的組織〉。《教育研究學刊》，14 卷 1 期，2021，頁 1–22。");
    const two = await lay([[it_(zhBook, { yearOnly: true })], [it_({ ...zhBook, title: "續集" }, { locator: "5" })], [it_(book, { yearOnly: true })]], "mla");
    expect([...two.cites].sort()).toEqual(["(Ahrens)", "（王小明，《卡片筆記法的實踐》）", "（王小明，《續集》5）"].sort());
    expect(two.bib.filter((b) => b.startsWith("———。"))).toHaveLength(1);
  });
  it("換來換去再換回 APA，和原本一樣", async () => {
    const before = (await lay(mixed())).raw;
    for (const s of ["chicago", "ieee", "mla", "apa-zh"] as const) await lay(mixed(), s);
    expect((await lay(mixed())).raw).toEqual(before);
  });
});
