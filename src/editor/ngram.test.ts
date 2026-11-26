import { describe, expect, it } from "vitest";
import {
  NgramTrainer,
  enContexts,
  formatNgram,
  hanOnly,
  ngramScores,
  parseNgram,
  segment,
  topScores,
  zhContexts,
} from "./ngram";
import { parsePhrases, predictAfter, predictNext, predictWords } from "./predict";

const dict = new Set(["明天", "天氣", "早上", "我們"]);

describe("segment", () => {
  it("matches the longest word first", () => {
    expect(segment([..."我們明天早上"], dict)).toEqual([
      [0, 2],
      [2, 4],
      [4, 6],
    ]);
    expect(segment([..."你好"], dict)).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });
});

describe("contexts", () => {
  it("takes up to three Chinese characters", () => {
    expect(zhContexts("hello 我們明")).toEqual(["我們明", "們明", "明"]);
    expect(zhContexts("明")).toEqual(["明"]);
    expect(zhContexts("明，")).toEqual([]);
  });
  it("takes up to two English words before a space", () => {
    expect(enContexts("I want to ")).toEqual(["want to", "to"]);
    expect(enContexts("So I ")).toEqual(["so I", "I"]);
    expect(enContexts("end. Go ")).toEqual(["go"]);
    expect(enContexts("to")).toEqual([]);
    expect(enContexts("to  ")).toEqual([]);
  });
});

describe("NgramTrainer", () => {
  it("learns the rest of a word and the next word in Chinese", () => {
    const t = new NgramTrainer("zh", dict);
    t.feed("我們明天早上見。我們明天早上去，明天天氣好");
    const m = t.model({ minTotal: 1, minCount: 1 });
    expect(m.get("明")!.next[0]).toEqual(["天", 3]);
    expect(m.get("明天")!.next[0]).toEqual(["早上", 2]);
    expect(m.get("我們明")!.next[0]).toEqual(["天", 2]);
    // 前文從詞的開頭算起（「們」在「我們」中間）
    expect(m.get("們明天")).toBeUndefined();
    expect(m.get("們明")).toBeUndefined();
    // 不跨過標點
    expect(m.get("見")).toBeUndefined();
  });

  it("learns next words in English, keeping proper nouns", () => {
    const t = new NgramTrainer("en");
    t.feed("I want to go. I want to see New York. we want to\nsee");
    const m = t.model({ minTotal: 1, minCount: 1 });
    expect(m.get("want")!.next).toEqual([["to", 3]]);
    expect(m.get("want to")!.next[0]).toEqual(["go", 1]);
    expect(m.get("see")!.next).toEqual([["New", 1]]);
    expect(m.get("to")!.next.map(([w]) => w)).toEqual(["go", "see"]);
  });

  it("drops rare entries when memory is full", () => {
    const t = new NgramTrainer("en", new Set(), { cap: 20 });
    for (let i = 0; i < 30; i++) t.feed(`common word w${i} x`);
    t.feed("common word");
    const m = t.model({ minTotal: 1, minCount: 1 });
    expect(m.get("common")!.next[0][0]).toBe("word");
    expect(m.size).toBeLessThan(10);
  });

  it("round-trips through the file format", () => {
    const t = new NgramTrainer("en");
    t.feed("want to go want to see want it");
    const m = t.model();
    const back = parseNgram(formatNgram(m));
    expect(back).toEqual(m);
    expect(back.get("want")).toEqual({ total: 3, next: [["to", 2]] });
  });
});

describe("ngramScores", () => {
  const model = parseNgram("明\t10\t天 6 白 4\n我們明\t3\t白 3\n");
  it("prefers the longer context", () => {
    expect(topScores(ngramScores([{ model, weight: 1 }], zhContexts("我們明")), 5)).toEqual(["白", "天"]);
    expect(topScores(ngramScores([{ model, weight: 1 }], zhContexts("明")), 5)).toEqual(["天", "白"]);
  });
  it("adds models by weight and filters", () => {
    const mine = parseNgram("明\t2\t星 2\n");
    const s = ngramScores([{ model, weight: 1 }, { model: mine, weight: 2 }], ["明"], hanOnly);
    expect(topScores(s, 1)).toEqual(["星"]);
  });
});

describe("predictions with the model", () => {
  const models = [{ model: parseNgram("明天\t10\t早上 6 見 4\nwant to\t9\tgo 9\nto\t20\tbe 20\n"), weight: 1 }];
  it("puts model guesses before phrase continuations", () => {
    const phrases = parsePhrases("明天\n明白\n");
    expect(predictNext(phrases, "明天", 9, models).map((p) => p.text)).toEqual(["早上", "見"]);
    expect(predictNext(phrases, "明", 9, models).map((p) => p.text)).toEqual(["天", "白"]);
  });
  it("uses two words of context for the next English word", () => {
    expect(predictAfter(new Map(), new Map(), "to", 5, models, enContexts("want to "))[0].text).toBe("go");
    expect(predictAfter(new Map(), new Map(), "to", 5, models, enContexts("used to "))[0].text).toBe("be");
  });
  it("ranks completions that fit the words before", () => {
    const after = ngramScores(models, enContexts("want to "));
    expect(predictWords(["good", "go"], new Map(), "g", 5, after)[0].text).toBe("go");
    expect(predictWords(["good", "go"], new Map(), "g", 5)[0].text).toBe("good");
  });
});
