// 第一批的完成標準：20 篇中英文文獻，和照 APA 第 7 版手排的一樣。
// 外文照 APA 手冊的寫法，中文照陽明交大圖書館指引（全形標點、作者全名）。
import { expect, it } from "vitest";
import type { Csl } from "../csl";
import { loadCiter, segText } from "./engine";

const d = (...n: number[]) => ({ "date-parts": [n] });
const p = (s: string) => s.split("; ").map((x) => (x.includes(", ") ? { family: x.split(", ")[0], given: x.split(", ")[1] } : { family: x }));
/** [資料, 內文, 參考文獻（* 是斜體、** 是粗體）] */
const LIST: [Csl, string, string][] = [
  [{ type: "book", title: "How to take smart notes: One simple technique to boost writing", author: p("Ahrens, Sönke"), issued: d(2017), publisher: "CreateSpace" }, "(Ahrens, 2017)", "Ahrens, S. (2017). *How to take smart notes: One simple technique to boost writing*. CreateSpace."],
  [{ type: "book", title: "Cognitive psychology and its implications", author: p("Anderson, John R."), issued: d(2015), edition: "8", publisher: "Worth" }, "(Anderson, 2015)", "Anderson, J. R. (2015). *Cognitive psychology and its implications* (8th ed.). Worth."],
  [{ type: "chapter", title: "Working memory", author: p("Baddeley, Alan; Hitch, Graham"), issued: d(1974), "container-title": "The psychology of learning and motivation", editor: p("Bower, Gordon H."), volume: "8", page: "47-89", publisher: "Academic Press" }, "(Baddeley & Hitch, 1974)", "Baddeley, A., & Hitch, G. (1974). Working memory. In G. H. Bower (Ed.), *The psychology of learning and motivation* (Vol. 8, pp. 47–89). Academic Press."],
  [{ type: "article-journal", title: "Organizational principles of note-taking", author: p("Bui, Dung C.; Myerson, Joel; Hale, Sandra"), issued: d(2013), "container-title": "Journal of Educational Psychology", volume: "105", issue: "2", page: "299-309", DOI: "10.1037/a0030367" }, "(Bui et al., 2013)", "Bui, D. C., Myerson, J., & Hale, S. (2013). Organizational principles of note-taking. *Journal of Educational Psychology*, *105*(2), 299–309. https://doi.org/10.1037/a0030367"],
  [{ type: "thesis", title: "Writing with cards", author: p("Carter, Mia"), issued: d(2019), genre: "Doctoral dissertation", publisher: "University of Somewhere", URL: "https://example.edu/1" }, "(Carter, 2019)", "Carter, M. (2019). *Writing with cards* [Doctoral dissertation, University of Somewhere]. https://example.edu/1"],
  [{ type: "article-journal", title: "The pen is mightier than the keyboard", author: p("Mueller, Pam A.; Oppenheimer, Daniel M."), issued: d(2014), "container-title": "Psychological Science", volume: "25", issue: "6", page: "1159-1168", DOI: "10.1177/0956797614524581" }, "(Mueller & Oppenheimer, 2014)", "Mueller, P. A., & Oppenheimer, D. M. (2014). The pen is mightier than the keyboard. *Psychological Science*, *25*(6), 1159–1168. https://doi.org/10.1177/0956797614524581"],
  [{ type: "article-newspaper", title: "Paper notes return", author: p("Reed, Tom"), issued: d(2021, 3, 5), "container-title": "The Daily Paper", URL: "https://example.com/paper" }, "(Reed, 2021)", "Reed, T. (2021, March 5). Paper notes return. *The Daily Paper*. https://example.com/paper"],
  [{ type: "article-journal", title: "First study", author: p("Smith, Jane"), issued: d(2018), "container-title": "Memory", volume: "3", page: "1-9" }, "(Smith, 2018a)", "Smith, J. (2018a). First study. *Memory*, *3*, 1–9."],
  [{ type: "article-journal", title: "Second study", author: p("Smith, Jane"), issued: d(2018), "container-title": "Memory", volume: "3", page: "10-19" }, "(Smith, 2018b)", "Smith, J. (2018b). Second study. *Memory*, *3*, 10–19."],
  [{ type: "webpage", title: "Depression", author: [{ literal: "World Health Organization" }], issued: d(2023, 3, 31), URL: "https://example.org/depression" }, "(World Health Organization, 2023)", "World Health Organization. (2023, March 31). *Depression*. https://example.org/depression"],

  [{ type: "book", title: "卡片筆記法的實踐", author: p("王小明"), issued: d(2020), publisher: "寫作出版社" }, "（王小明，2020a）", "王小明（2020a）。**卡片筆記法的實踐**。寫作出版社。"],
  [{ type: "book", title: "寫作的習慣", author: p("王小明"), issued: d(2020), edition: "2", publisher: "寫作出版社" }, "（王小明，2020b）", "王小明（2020b）。**寫作的習慣**（第 2 版）。寫作出版社。"],
  [{ type: "chapter", title: "從閱讀到寫作", author: p("何琦瑜"), issued: d(2007), "container-title": "教出寫作力", editor: p("何琦瑜; 吳毓珍"), page: "172-176", publisher: "天下" }, "（何琦瑜，2007）", "何琦瑜（2007）。從閱讀到寫作。載於何琦瑜、吳毓珍（主編），**教出寫作力**（頁 172–176）。天下。"],
  [{ type: "thesis", title: "筆記方法對寫作的影響", author: p("林怡君"), issued: d(2022), genre: "未出版碩士論文", publisher: "某某大學教育研究所" }, "（林怡君，2022）", "林怡君（2022）。**筆記方法對寫作的影響**（未出版碩士論文）。某某大學教育研究所。"],
  [{ type: "article-journal", title: "卡片式寫作與論文的組織", author: p("陳大文; 李小華"), issued: d(2021), "container-title": "教育研究學刊", volume: "14", issue: "1", page: "1-22" }, "（陳大文、李小華，2021）", "陳大文、李小華（2021）。卡片式寫作與論文的組織。**教育研究學刊，14**（1），1–22。"],
  [{ type: "webpage", title: "國民閱讀調查", author: [{ literal: "國家圖書館" }], issued: d(2023, 4, 23), URL: "https://example.tw/read" }, "（國家圖書館，2023）", "國家圖書館（2023 年 4 月 23 日）。國民閱讀調查。https://example.tw/read"],
  [{ type: "article-journal", title: "大學生筆記策略之研究", author: p("張文華; 趙一; 錢二"), issued: d(2016), "container-title": "教育心理學報", volume: "47", issue: "4", page: "1-20", DOI: "10.1234/x.2016" }, "（張文華等人，2016）", "張文華、趙一、錢二（2016）。大學生筆記策略之研究。**教育心理學報，47**（4），1–20。https://doi.org/10.1234/x.2016"],
  [{ type: "book", title: "記憶的藝術", author: p("黃美玲"), translator: p("葉青"), issued: d(2015), publisher: "遠方" }, "（黃美玲，2015）", "黃美玲（2015）。**記憶的藝術**（葉青譯）。遠方。"],
  [{ type: "article-newspaper", title: "行動書車－不如垃圾車", author: p("潘西對"), issued: d(2007, 4, 23), "container-title": "自由時報", URL: "http://example.com/a" }, "（潘西對，2007）", "潘西對（2007 年 4 月 23 日）。行動書車－不如垃圾車。**自由時報**。http://example.com/a"],
  [{ type: "report", title: "數位學習白皮書", author: [{ literal: "教育部" }], issued: d(2011) }, "（教育部，2011）", "教育部（2011）。**數位學習白皮書**。"],
];

it("20 篇中英文文獻和手排的一樣", async () => {
  const c = await loadCiter("apa");
  const cites = LIST.map(([csl], i) => [{ key: String(i), csl }]);
  const l = c.lay("apa", cites);
  expect(l.cites.map(segText)).toEqual(LIST.map((x) => x[1]));
  const bib = l.bib.map((b) => b.segs.map((s) => (s.b ? `**${s.t}**` : s.i ? `*${s.t}*` : s.t)).join(""));
  const foreign = LIST.slice(0, 10).map((x) => x[2]);
  const zh = LIST.slice(10).map((x) => x[2]);
  expect(bib.slice(0, 10)).toEqual(foreign);
  expect([...bib.slice(10)].sort()).toEqual([...zh].sort());
  // 筆畫：王 4、何 7、林 8、國、張、教、陳 11、黃 12、潘 15
  const order = bib.slice(10).map((s) => s[0]).join("");
  expect(order).toMatch(/^王王何林[國張教陳]{4}黃潘$/);
  expect(c.lay("apa-zh", cites).bib.map((b) => b.key)).toEqual([...l.bib.slice(10), ...l.bib.slice(0, 10)].map((b) => b.key));
});
