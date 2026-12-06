import { describe, expect, it } from "vitest";
import { codeRefMarkdown } from "./codeRef";
import { allNotes, commitAxis, entrySummary, groupByCommit, groupByFile, matchNote, noteCodeRefs, rangeText, type NoteEntry } from "./noteIndex";
import type { NoteDoc } from "./notes";

const note = (id: string, text: string, updated = 1, title = id): NoteDoc => ({ id, title, text, updated });
const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);

describe("Notes 頁", () => {
  it("攤平所有筆記，空的不算", () => {
    const list = allNotes({ [A]: [note("n1", "x"), { id: "n2", title: " ", text: " \n", updated: 1 }], [B]: [note("n1", "")] });
    expect(list.map((e) => `${e.sha[0]}:${e.note.id}`)).toEqual(["a:n1", "b:n1"]);
  });

  it("找出筆記裡的程式碼引用，照順序、不重複", () => {
    const text = [
      codeRefMarkdown({ path: "src/a.ts", start: 3, end: 5 }, "x"),
      "see [`b`](code:src/b%20c.ts) and [`a`](<code:src/a.ts#L3-L5>)",
      "[web](https://example.com) [`bad`](code:)",
    ].join("\n\n");
    expect(noteCodeRefs(text)).toEqual([{ path: "src/a.ts", start: 3, end: 5 }, { path: "src/b c.ts" }]);
  });

  it("搜尋標題、內容與提交的資料", () => {
    const e: NoteEntry = { sha: A, note: note("n1", "Cache the layout", 1, "Perf") };
    expect(matchNote(e, "perf layout")).toBe(true);
    expect(matchNote(e, "graph")).toBe(false);
    expect(matchNote(e, "graph", "Faster graph")).toBe(true);
    expect(matchNote(e, "aaaa")).toBe(true);
  });

  it("依提交分組：新的提交在前，不知道時間的放最後", () => {
    const entries: NoteEntry[] = [
      { sha: A, note: note("n1", "1", 5) },
      { sha: B, note: note("n1", "2", 1) },
      { sha: A, note: note("n2", "3", 2) },
      { sha: C, note: note("n1", "4", 9) },
    ];
    const times: Record<string, number> = { [A]: 100, [B]: 200 };
    const g = groupByCommit(entries, (s) => times[s]);
    expect(g.map((x) => x.sha[0])).toEqual(["b", "a", "c"]);
    expect(g[1].notes.map((n) => n.id)).toEqual(["n1", "n2"]);
  });

  it("依檔案分組：一份筆記引用好幾個檔案就在每一組，沒有引用的另外列", () => {
    const e1: NoteEntry = { sha: A, note: note("n1", "[`x`](code:src/z.ts#L1) [`y`](code:src/a.ts#L4-L6) [`w`](code:src/a.ts)", 1) };
    const e2: NoteEntry = { sha: B, note: note("n1", "[`y`](code:src/a.ts#L9)", 5) };
    const e3: NoteEntry = { sha: C, note: note("n1", "plain", 3) };
    const { files, unlinked } = groupByFile([e1, e2, e3]);
    expect(files.map((f) => f.path)).toEqual(["src/a.ts", "src/z.ts"]);
    expect(files[0].hits.map((h) => h.entry.sha[0])).toEqual(["b", "a"]);
    expect(files[0].hits[1].refs.map(rangeText)).toEqual(["4-6", null]);
    expect(unlinked).toEqual([e3]);
  });

  it("清單的摘要把引用連結換成標籤", () => {
    expect(entrySummary("- see [`src/a.ts:3-5`](code:src/a.ts#L3-L5) here")).toBe("see src/a.ts:3-5 here");
  });

  it("提交時間軸：歷史的每個提交一列並帶上筆記，有筆記卻不在歷史裡的另外列", () => {
    const D = "d".repeat(40);
    const entries: NoteEntry[] = [
      { sha: B, note: note("n1", "on b") },
      { sha: B, note: note("n2", "more") },
      { sha: D, note: note("n1", "rebased", 5) },
    ];
    const { rows, rest } = commitAxis([A, B.toUpperCase(), C, B], entries, false, () => undefined);
    expect(rows.map((r) => [r.sha, r.notes.map((n) => n.id)])).toEqual([
      [A, []],
      [B, ["n1", "n2"]],
      [C, []],
    ]);
    expect(rest.map((r) => r.sha)).toEqual([D]);
    // 只看有筆記的
    expect(commitAxis([A, B, C], entries, true, () => undefined).rows.map((r) => r.sha)).toEqual([B]);
  });
});
