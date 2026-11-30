import { describe, expect, it } from "vitest";
import { localSearch, mergeHits, snippetOf, vaultHit } from "./search";
import { emptyFile, serializeFile } from "../desk/file";

const desk = serializeFile({
  ...emptyFile(),
  docs: [{ id: "d1", title: "Budget memo", kind: "word", content: "# Budget\n\nThe lab needs a new microscope." }],
});

const src = {
  journals: { "2026-11-30": "- { } call Amy about the microscope", "2026-11-29": "nothing" },
  pages: { Microscopes: "Notes about lenses", Ideas: "brainstorm" },
  files: { Thesis: desk },
  pageNames: ["Microscopes", "Ideas", "Unloaded page"],
  dayNames: ["2026-11-30", "2026-11-29"],
  fileNames: ["Thesis"],
  dayTitle: (d: string) => (d === "2026-11-30" ? "Nov 30" : "Nov 29"),
};

describe("全 App 的搜尋", () => {
  it("名稱相符的在前，再來是內容；同一份只出現一次", () => {
    const hits = localSearch("microscope", src);
    expect(hits.map((h) => h.key)).toEqual(["page:microscopes", "day:2026-11-30", "doc:Thesis/d1"]);
    expect(hits[0].byName).toBe(true);
    expect(hits[1].snippet).toContain("microscope");
  });

  it("Dock 文件與檔案的名稱、日記的日期標題都找得到", () => {
    expect(localSearch("budget", src)[0]).toMatchObject({ key: "doc:Thesis/d1", title: "Thesis / Budget memo", byName: true });
    expect(localSearch("Nov 29", src)[0].target).toEqual({ kind: "day", date: "2026-11-29" });
    expect(localSearch("thes", src)[0].target).toEqual({ kind: "file", name: "Thesis" });
    expect(localSearch("  ", src)).toEqual([]);
  });

  it("摘要：前後留一點字", () => {
    expect(snippetOf("first line\n\nsecond has the word here", "word")).toBe("first line second has the word here");
    const long = `${"x".repeat(50)} needle ${"y".repeat(200)}`;
    const s = snippetOf(long, "needle")!;
    expect(s.startsWith("…")).toBe(true);
    expect(s.endsWith("…")).toBe(true);
    expect(s).toContain("needle");
    expect(snippetOf("abc", "zzz")).toBeNull();
  });

  it("Vault 的結果接在後面，已經找到的不重複；Drawer 的紀錄不算", () => {
    const local = localSearch("microscope", src);
    const remote = [
      vaultHit({ kind: "journals", id: "2026-11-30", snippet: "call Amy" }, src.dayTitle)!,
      vaultHit({ kind: "pages", id: "Lab", snippet: "the microscope room" }, src.dayTitle)!,
    ];
    expect(vaultHit({ kind: "items", id: "x", snippet: "" }, src.dayTitle)).toBeNull();
    expect(mergeHits(local, remote).map((h) => h.key)).toEqual([...local.map((h) => h.key), "page:lab"]);
  });
});
