import { describe, expect, it } from "vitest";
import { digest, docMeta, markdownDigest, META_VERSION, usableMeta } from "./docMeta";
import { collectAll } from "../bujo/agenda";
import { allPages, refsOf } from "../pages/refIndex";
import { addCard, emptyBoard, parseBoard, serializeBoard, type Board } from "../desk/board";
import { emptyFile, parseFile, serializeFile } from "../desk/file";
import { gatherCards, findTags } from "../journal/dayBoards";
import { gatherWidgets } from "../bujo/allTasks";
import { collectDocLinks } from "../desk/docLinks";
import { fileSummary } from "../desk/home";

const JOURNAL = [
  "Met with Amy about the thesis.",
  "",
  "Long paragraph that says nothing special",
  "and keeps going on a second line.",
  "",
  "- { } 14:00 Call the lab [[2026-12-02]]",
  "- {x} Read [[@smith2020]]",
  "- [ ] buy milk",
  "",
  "```",
  "- { } not a task in code #nottag",
  "```",
  "",
  "<div class=\"columns\">",
  "",
  "See [[Project X]] and #idea",
  "",
  "</div>",
  "",
  "![photo](media/abc.png)",
  "",
  "plain closing line",
].join("\n");

const src = { page: () => undefined, day: () => undefined, dayTitle: (d: string) => d };

function board(): Board {
  let b = emptyBoard();
  b = addCard(b, { kind: "note" }, 0, 0).board;
  b = addCard(b, { kind: "task" }, 300, 0).board;
  b = addCard(b, { kind: "sheet" }, 0, 300).board;
  b = addCard(b, { kind: "page", name: "Project X" }, 300, 300).board;
  b.cards[0] = { ...b.cards[0], text: "Idea #brainstorm\n" + "x".repeat(5000) };
  b.cards[1] = { ...b.cards[1], text: "## Today\n- [ ] one\n- [x] two" };
  b.cards[2] = { ...b.cards[2], text: JSON.stringify({ big: "y".repeat(10000) }) };
  return b;
}

describe("Vault 的索引（摘要）", () => {
  it("日記：行號不變，任務、連結、標籤、圖片和開頭幾行都在；程式碼與版面標籤拿掉", () => {
    const d = markdownDigest(JOURNAL);
    const lines = d.split("\n");
    expect(lines[5]).toBe(JOURNAL.split("\n")[5]);
    expect(d).toContain("Met with Amy");
    expect(d).not.toContain("not a task in code");
    expect(d).not.toContain("<div");
    expect(d).not.toContain("plain closing line");
    // 用摘要算出來的和用全文一樣
    expect(collectAll({ "2026-11-30": d })).toEqual(collectAll({ "2026-11-30": JOURNAL }));
    expect(refsOf(d)).toEqual(refsOf(JOURNAL));
    expect(findTags(d)).toEqual(findTags(JOURNAL));
    expect(allPages([], [{ kind: "day", key: "2026-11-30", content: d }], () => false)).toEqual(
      allPages([], [{ kind: "day", key: "2026-11-30", content: JOURNAL }], () => false),
    );
  });

  it("每天的白板：Card Library 與 Tasks 視窗的結果一樣，表格資料、長文字拿掉", () => {
    const full = serializeBoard(board());
    const d = digest("dayboards", full);
    expect(d.length).toBeLessThan(full.length / 3);
    const pick = (cs: ReturnType<typeof gatherCards>) => cs.map((g) => ({ kind: g.kind, title: g.title, tags: g.tags, id: g.card.id }));
    expect(pick(gatherCards({ "2026-11-30": d }, src))).toEqual(pick(gatherCards({ "2026-11-30": full }, src)));
    expect(gatherWidgets({ dayBoards: { "2026-11-30": d } })).toEqual(gatherWidgets({ dayBoards: { "2026-11-30": full } }));
    expect(parseBoard(d).cards.length).toBe(4);
  });

  it("Desk 檔案：文件清單、首頁摘要、小組件、文件裡的連結都一樣", () => {
    const f = {
      ...emptyFile(),
      board: board(),
      docs: [
        {
          id: "a",
          title: "Report",
          kind: "word" as const,
          content:
            '# Report\n\nBody text\n\nCites [[@smith2020]] here.\n\n<div class="box" data-style="Quote">\n\nQuoted text\n\n</div>\n\nSome <span data-cs="Key">word</span> later on.',
        },
        { id: "b", title: "Numbers", kind: "sheet" as const, content: JSON.stringify({ sheets: ["z".repeat(8000)] }), folder: "f1" },
      ],
      folders: [{ id: "f1", name: "Data" }],
    };
    const full = serializeFile(f);
    const d = digest("desk", full);
    expect(d.length).toBeLessThan(full.length / 3);
    expect(collectDocLinks(["Thesis"], { Thesis: d })).toEqual(collectDocLinks(["Thesis"], { Thesis: full }));
    expect(fileSummary(parseFile(d))).toEqual(fileSummary(parseFile(full)));
    expect(gatherWidgets({ desks: { Thesis: d } })).toEqual(gatherWidgets({ desks: { Thesis: full } }));
    expect(refsOf(parseFile(d).docs[0].content)).toEqual(["@smith2020"]);
    // 改已存樣式時靠這些字串找到用它的檔案（App 的 rewriteDocsRef 用 hint 篩）
    expect(parseFile(d).docs[0].content).toContain('data-style="Quote"');
    expect(parseFile(d).docs[0].content).toContain('data-cs="Key"');
  });

  it("空白文件沒有索引；舊版本的索引不能用", () => {
    expect(docMeta("pages", "  \n")).toBeNull();
    const m = docMeta("pages", "hello [[x]]");
    expect(usableMeta(m)).toBe(true);
    expect(usableMeta({ v: META_VERSION - 1, d: "" })).toBe(false);
    expect(usableMeta(null)).toBe(false);
  });
});
