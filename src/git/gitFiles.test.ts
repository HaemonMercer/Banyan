import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  addIgnores,
  escapeIgnore,
  hasIgnore,
  ignoreChoices,
  lfsTrack,
  parseCheckIgnore,
  parseIgnore,
  parseIgnored,
  parseLfsFiles,
  parseLfsRules,
  removeLine,
  setIgnoreLine,
  toggleIgnore,
} from "./gitFiles";

describe(".gitignore lines", () => {
  const text = "# Build\r\n/target/\r\n\r\n!keep.log\r\n*.log\r\n";

  it("reads headings, rules, negations and blanks", () => {
    expect(parseIgnore(text)).toEqual([
      { line: 0, kind: "heading", text: "Build" },
      { line: 1, kind: "rule", pattern: "/target/", negate: false, off: false },
      { line: 2, kind: "blank" },
      { line: 3, kind: "rule", pattern: "keep.log", negate: true, off: false },
      { line: 4, kind: "rule", pattern: "*.log", negate: false, off: false },
    ]);
  });

  it("adds missing rules under a heading and keeps CRLF", () => {
    const out = addIgnores(text, ["*.log", ".DS_Store", "Thumbs.db"], "OS");
    expect(out).toBe("# Build\r\n/target/\r\n\r\n!keep.log\r\n*.log\r\n\r\n# OS\r\n.DS_Store\r\nThumbs.db\r\n");
    expect(addIgnores(text, ["*.log"], "x")).toBe(text);
    expect(addIgnores("", ["a"])).toBe("a\n");
  });

  it("turns rules off and on, edits and removes lines", () => {
    const off = toggleIgnore(text, 4);
    expect(off.split("\r\n")[4]).toBe("#off *.log");
    expect(parseIgnore(off)[4]).toMatchObject({ kind: "rule", off: true, pattern: "*.log" });
    expect(hasIgnore(off, "*.log")).toBe(false);
    expect(toggleIgnore(off, 4)).toBe(text);
    // 加一條原本停用的規則＝打開它
    expect(addIgnores(off, ["*.log"])).toBe(text);
    expect(toggleIgnore(text, 0)).toBe(text);
    expect(setIgnoreLine(text, 1, "/out/")).toContain("/out/\r\n");
    expect(setIgnoreLine(text, 1, "")).toBe(removeLine(text, 1));
    expect(removeLine(text, 2)).toBe("# Build\r\n/target/\r\n!keep.log\r\n*.log\r\n");
  });

  it("suggests file, extension and folder patterns", () => {
    expect(ignoreChoices("Assets/Art/hero [old].psd")).toEqual([
      { label: "This file", pattern: "/Assets/Art/hero \\[old].psd" },
      { label: "All .psd files", pattern: "*.psd" },
      { label: "Folder Assets/Art/", pattern: "/Assets/Art/" },
    ]);
    expect(escapeIgnore("#notes")).toBe("\\#notes");
    expect(ignoreChoices("README")).toHaveLength(1);
  });

  it("parses ignored files and check-ignore", () => {
    expect(parseIgnored("? a.txt\0! target/\0! b.log\0")).toEqual(["b.log", "target/"]);
    expect(parseCheckIgnore(".gitignore:5:*.log\tdebug.log\n")).toEqual({ source: ".gitignore", line: 5, pattern: "*.log" });
    expect(parseCheckIgnore("")).toBeNull();
  });
});

describe("Git LFS rules", () => {
  it("adds rules like git lfs track and lists them", () => {
    const t = lfsTrack("*.txt text\n", ["*.psd", "My Art/*.png", "*.psd"]);
    expect(t).toBe("*.txt text\n*.psd filter=lfs diff=lfs merge=lfs -text\nMy[[:space:]]Art/*.png filter=lfs diff=lfs merge=lfs -text\n");
    expect(parseLfsRules(t)).toEqual([
      { line: 1, pattern: "*.psd" },
      { line: 2, pattern: "My Art/*.png" },
    ]);
    expect(lfsTrack(t, ["*.psd"])).toBe(t);
  });

  it("parses ls-files with sizes", () => {
    const out = "4d7a2146b9c1 * Art/hero.psd (12 MB)\n9f86d081884c - Audio/theme.wav (3.1 MB)\n";
    expect(parseLfsFiles(out)).toEqual([
      { oid: "4d7a2146b9c1", present: true, path: "Art/hero.psd", size: "12 MB" },
      { oid: "9f86d081884c", present: false, path: "Audio/theme.wav", size: "3.1 MB" },
    ]);
  });
});

/** 寫出來的檔案真的被 git 照預期解讀（沒裝 git 就略過） */
describe("with real git", () => {
  let hasGit = true;
  try {
    execFileSync("git", ["--version"]);
  } catch {
    hasGit = false;
  }
  it.skipIf(!hasGit)("ignores what the editor wrote, and #off rules do nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "banyan-ignore-"));
    const git = (...a: string[]) => {
      try {
        return execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" });
      } catch (e) {
        return String((e as { stdout?: string }).stdout ?? "");
      }
    };
    try {
      git("init", "-q");
      let text = addIgnores("", ["*.log", "/build/"], "Build");
      text = addIgnores(text, ignoreChoices("Art/hero [old].psd").slice(0, 1).map((c) => c.pattern));
      text = toggleIgnore(text, parseIgnore(text).find((l) => l.kind === "rule" && l.pattern === "/build/")!.line);
      writeFileSync(join(dir, ".gitignore"), text);
      const check = (p: string) => git("check-ignore", "--no-index", "-v", p).trim();
      expect(check("debug.log")).toContain("*.log");
      expect(check("Art/hero [old].psd")).toContain("hero");
      expect(check("build/out.bin")).toBe("");
      writeFileSync(join(dir, ".gitattributes"), lfsTrack("", ["My Art/*.png"]));
      expect(git("check-attr", "filter", "--", "My Art/a.png").trim()).toBe("My Art/a.png: filter: lfs");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
