import { describe, expect, it } from "vitest";
import { parseFile } from "../desk/file";
import { parseLibrary } from "../drawer/model";
import { demoSeed, resetDemo, seedDemo, DEMO_FLAG } from "./seed";

function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
  };
}

describe("demo seed", () => {
  it("今天的日記、頁面、Desk 檔案、文獻庫都有內容", () => {
    const s = demoSeed("2026-11-23");
    expect(s["banyan.journal.2026-11-23"]).toContain("[[Getting started]]");
    expect(s["banyan.page.Getting started"]).toMatch(/^# Getting started/);
    const f = parseFile(s["banyan.desk.Demo project"]);
    expect(f.docs.length).toBeGreaterThan(0);
    expect(f.tasks?.cards.length).toBe(4);
    expect(parseLibrary(s["banyan.drawer"]).items.map((i) => i.key)).toContain("ahrens2017");
  });

  it("只寫一次，使用者改過的內容不覆蓋；重設才換回示範資料", () => {
    const st = memStorage();
    seedDemo(st);
    expect(st.getItem(DEMO_FLAG)).toBe("1");
    st.setItem("banyan.page.Getting started", "# Mine");
    st.setItem("banyan.page.Extra", "x");
    seedDemo(st);
    expect(st.getItem("banyan.page.Getting started")).toBe("# Mine");
    resetDemo(st);
    expect(st.getItem("banyan.page.Getting started")).toMatch(/^# Getting started/);
    expect(st.getItem("banyan.page.Extra")).toBeNull();
  });
});
