// spec「文獻的多個名字」
import { describe, expect, it } from "vitest";
import { cardChoices } from "../editor/cardLinkUi";
import * as R from "../store/refs";
import { P, REFS_BOARD, REFS_DB } from "./ids";
import { Store } from "../store/doc";
import { arrange, rowsOf } from "../store/database";
import { applyCards } from "../ui/cardFilter";
import { search } from "../ai/tools";
import type { DatabaseItem } from "../store/model";
import { exportAs, parseFile } from "./formats";
import { parseBibtex } from "./bibtex";
import { lookup } from "./lookup";
import { itemOf, stale } from "../office/word/cite";
import { akaHit, akaText, cleanTitles, dupReason, findDup, normalize, stdTitles, type AltTitle, type Csl } from "./csl";

const titles: AltTitle[] = [
  { text: "千と千尋の神隠し", kind: "original" },
  { text: "千與千尋", kind: "translated", note: "中國" },
  { text: "Spirited Away", kind: "translated", note: "English" },
  { text: "神隱", kind: "short" },
  { text: "The Spiriting Away of Sen", kind: "alias" },
  { text: "沒有標記的" },
];
const film: Csl = { type: "motion_picture", title: "神隱少女", titles, director: [{ literal: "宮崎駿" }], issued: { "date-parts": [[2001]] } };
const byText = (l: AltTitle[] = []) => [...l].sort((a, b) => (a.text < b.text ? -1 : 1));

describe("其他名字", () => {
  it("整理：空白、和標題一樣的不要，重複的只留一個，地區只有譯名有", () => {
    expect(cleanTitles([{ text: " " }, { text: "ABC" }, { text: "X  y", kind: "alias", note: "中國" }, { text: "x Y" }], "a b c")).toEqual([{ text: "X y", kind: "alias" }]);
  });

  it("又名：最多兩個；只有靠其他名字對上才顯示", () => {
    expect(akaText(film)).toBe("又名 千と千尋の神隠し・千與千尋 等 6 個");
    expect(akaText({ type: "book", title: "a" })).toBe("");
    expect(akaHit(film, "SPIRITED")).toBe("Spirited Away");
    expect(akaHit(film, "神隱")).toBeUndefined();
    expect(akaHit(film, "宮崎駿")).toBeUndefined();
    expect(akaHit(film, "宮崎駿 spirited")).toBe("Spirited Away");
  });

  it("任何一個名字和年份相同就可能重複", () => {
    const other: Csl = { type: "motion_picture", title: "spirited away", issued: { "date-parts": [[2001]] } };
    expect(dupReason(film, other)).toBe("title");
    expect(findDup(other, [film], (x) => x)).toEqual({ at: 0, reason: "title" });
    expect(dupReason(film, { ...other, issued: { "date-parts": [[2002]] } })).toBeNull();
  });

  it("CSL-JSON、BibTeX 匯出再匯回不會掉；RIS 不帶別名", () => {
    const back = (f: "csl" | "bibtex" | "ris") => parseFile(f, exportAs(f, [{ csl: film, key: "k", tags: [] }]))[0].csl.titles;
    expect(back("csl")).toEqual(titles);
    expect(byText(back("bibtex"))).toEqual(byText(titles));
    expect(back("ris")).toEqual([titles[0], { text: "千與千尋", kind: "translated" }, { text: "Spirited Away", kind: "translated" }, titles[3]]);
    const csl = JSON.parse(exportAs("csl", [{ csl: film, key: "k", tags: [] }]))[0];
    expect(csl).toMatchObject({ "original-title": "千と千尋の神隠し", "title-short": "神隱" });
    expect(csl.titles).toBeUndefined();
  });

  it("讀別的軟體的欄位", () => {
    expect(normalize({ type: "book", title: "A", "original-title": "B", "title-short": "a" }).titles).toEqual([{ text: "B", kind: "original" }]);
    expect(parseBibtex("@book{k, title={A}, origtitle={B}, shorttitle={C}}")[0].csl.titles).toEqual([{ text: "B", kind: "original" }, { text: "C", kind: "short" }]);
    expect(normalize({ type: "book", title: "A", titles: "x" }).titles).toBeUndefined();
  });

  it("查 DOI、ISBN 帶進來；查不到其他書名也不影響", async () => {
    const ok = (o: unknown) => ({ ok: true, status: 200, text: JSON.stringify(o) });
    const cr = await lookup({ kind: "doi", id: "10.1/x" }, async () => ok({ message: { type: "book", title: ["T"], "original-title": ["O"], "short-title": ["S"] } }));
    expect(cr.titles).toEqual([{ text: "O", kind: "original" }, { text: "S", kind: "short" }]);
    const key = "ISBN:9780306406157";
    const isbn = (details: () => ReturnType<typeof ok>) => lookup({ kind: "isbn", id: "9780306406157" }, async (u) => (u.includes("jscmd=details") ? details() : ok({ [key]: { title: "T" } })));
    expect((await isbn(() => ok({ [key]: { details: { other_titles: ["U"] } } }))).titles).toEqual([{ text: "U", kind: "alias" }]);
    expect(
      (
        await isbn(() => {
          throw new Error("x");
        })
      ).title,
    ).toBe("T");
  });

  it("排引用與 Word 只給 CSL 認得的欄位", () => {
    expect(stdTitles(film)).not.toHaveProperty("titles");
    const item = itemOf("c1", film);
    expect(item.itemData).toMatchObject({ "original-title": "千と千尋の神隠し" });
    expect(item.itemData).not.toHaveProperty("titles");
    expect(stale(item, film)).toBe(false);
    expect(stale(item, { ...film, titles: titles.slice(1) })).toBe(true);
  });
});

describe("文獻庫裡的其他名字", () => {
  const make = () => {
    const s = new Store();
    const [a, b] = R.addRefs(s, [{ csl: film }, { csl: { type: "book", title: "Other", issued: { "date-parts": [[2001]] } } }]);
    return { s, a, b, ref: (id: string) => s.getSnapshot().cards[id]?.ref };
  };

  it("設為主要名稱：對調，原本的標題沒有標記；一步復原", () => {
    const { s, a, ref } = make();
    R.swapTitle(s, a, "Spirited Away");
    expect(s.getSnapshot().cards[a].name).toBe("Spirited Away");
    expect(ref(a)!.titles![2]).toEqual({ text: "神隱少女" });
    s.undo.undo();
    expect(ref(a)).toMatchObject({ title: "神隱少女", titles });
  });

  it("標題改成其中一個名字，那個名字不再列；全部刪掉就沒有這一欄", () => {
    const { s, a, ref } = make();
    R.setRefField(s, a, "title", "千與千尋");
    expect(ref(a)!.titles!.map((t) => t.text)).not.toContain("千與千尋");
    R.setRefTitles(s, a, []);
    expect(ref(a)).not.toHaveProperty("titles");
  });

  it("合併：其他名字合在一起，靠其他名字認出來的標題也留著", () => {
    const { s, a, b, ref } = make();
    R.setRefField(s, b, "title", "Sen to Chihiro");
    R.setRefTitles(s, b, [{ text: "spirited away" }, { text: "神隱少女" }]);
    expect(R.duplicates(s.getSnapshot())).toMatchObject([{ a, b, reason: "title" }]);
    R.mergeRefs(s, a, b, []);
    expect(ref(a)!.title).toBe("神隱少女");
    expect(ref(a)!.titles!.map((t) => t.text)).toEqual([...titles.map((t) => t.text), "Sen to Chihiro"]);
  });

  it("搜尋、篩選、選單都比對其他名字", () => {
    const { s, a } = make();
    const snap = s.getSnapshot();
    const db = snap.items[REFS_BOARD][REFS_DB] as DatabaseItem;
    const rows = rowsOf(snap.items[REFS_BOARD], REFS_DB);
    const ids = (q: string, op?: "contains" | "notContains") =>
      arrange(db, { ...db.views[0], filters: op ? [{ id: "f", prop: "name", op, value: q }] : [] }, rows, snap.cards, op ? "" : q).flatMap((l) => l.rows.map((r) => r.cardId));
    expect(ids("spirited")).toEqual([a]);
    expect(ids("spirited", "contains")).toEqual([a]);
    expect(ids("spirited", "notContains")).not.toContain(a);
    expect(applyCards(Object.values(snap.cards), () => [], { query: "spirited", filters: [], sort: { field: "title", dir: "asc" } }).map((c) => c.id)).toEqual([a]);
    expect(cardChoices(Object.values(snap.cards), null, "spirited")[0]).toMatchObject({ id: a, name: "神隱少女", aka: "Spirited Away" });
    const hit = search(s, "spirited").results[0];
    expect(hit).toMatchObject({ id: a, name: "神隱少女" });
    expect(hit.snippet).toContain("又名 Spirited Away");
  });

  it("舊的文獻庫補上「其他名字」欄，表格先藏起來", () => {
    const { s } = make();
    const db = () => s.getSnapshot().items[REFS_BOARD][REFS_DB] as DatabaseItem;
    const m = (s.boards.get(REFS_BOARD)!.get("items") as any).get(REFS_DB);
    s.run(() => {
      m.get("props").delete(P.names);
      m.get("views").forEach((v: any) => v.get("hidden") && v.set("hidden", []));
    });
    R.ensureRefs(s);
    expect(db().props.map((p) => p.id)).toContain(P.names);
    expect(db().views[0].hidden).toEqual([P.names]);
  });
});
