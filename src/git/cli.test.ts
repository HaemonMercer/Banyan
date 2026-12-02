import { describe, expect, it } from "vitest";
import { appendOutput, changesRepo, cliHint, MAX_OUTPUT, parseCommand, pushHistory, splitArgs, TRIMMED } from "./cli";

describe("Git command line", () => {
  it("splits like a shell", () => {
    expect(splitArgs(`commit -m "Fix the \\"login\\" page" --author='A B <a@b>'`)).toEqual(["commit", "-m", 'Fix the "login" page', "--author=A B <a@b>"]);
    expect(splitArgs(`log  --oneline   -5`)).toEqual(["log", "--oneline", "-5"]);
    expect(splitArgs(`commit -m ""`)).toEqual(["commit", "-m", ""]);
    expect(splitArgs(`add "C:\Code\a b.txt"`)).toEqual(["add", "C:\Code\a b.txt"]);
    expect(splitArgs(`commit -m "oops`)).toEqual({ error: 'Missing closing " quote' });
  });

  it("drops a leading git and knows clear", () => {
    expect(parseCommand("git status")).toEqual({ kind: "git", args: ["status"] });
    expect(parseCommand("status -s")).toEqual({ kind: "git", args: ["status", "-s"] });
    expect(parseCommand("  ")).toEqual({ kind: "empty" });
    expect(parseCommand("cls")).toEqual({ kind: "clear" });
    expect(parseCommand("git")).toMatchObject({ kind: "error" });
  });

  it("rewrites progress lines in place", () => {
    let s = appendOutput("", "Receiving objects:  10%\r");
    s = appendOutput(s, "Receiving objects:  50%\rReceiving objects: 100%, done.\nDone\n");
    expect(s).toBe("Receiving objects: 100%, done.\nDone\n");
    // \r\n 被切在兩段之間
    expect(appendOutput(appendOutput(appendOutput("", "a\r"), "\nb\r"), "\nc")).toBe("a\nb\nc");
    const big = appendOutput("", "x\n".repeat(MAX_OUTPUT));
    expect(big.startsWith(TRIMMED)).toBe(true);
    expect(big.length).toBeLessThanOrEqual(MAX_OUTPUT + TRIMMED.length);
  });

  it("explains editor and password failures", () => {
    expect(cliHint("error: There was a problem with the editor 'false'.")).toMatch(/-m/);
    expect(cliHint("fatal: could not read Username for 'https://github.com': terminal prompts disabled")).toMatch(/token/);
    expect(cliHint("fatal: not a git repository")).toBe(null);
  });

  it("keeps history and knows read-only commands", () => {
    expect(pushHistory(["status"], "status")).toEqual(["status"]);
    expect(pushHistory(["status"], " log ")).toEqual(["status", "log"]);
    expect(pushHistory([], "")).toEqual([]);
    expect(changesRepo(["log", "--oneline"])).toBe(false);
    expect(changesRepo(["--no-pager", "status"])).toBe(false);
    expect(changesRepo(["checkout", "main"])).toBe(true);
  });
});
