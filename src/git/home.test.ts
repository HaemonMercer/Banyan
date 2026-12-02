import { describe, expect, it } from "vitest";
import type { GitAccount, RepoEntry } from "./accounts";
import { inScope, matchRepo, MISSING, needsAttention, sortRepos, summaryOf, syncLabel, withoutRepos, type RepoSummary } from "./home";

const sha = "a".repeat(40);
const porcelain = ["# branch.oid " + sha, "# branch.head main", "# branch.upstream origin/main", "# branch.ab +2 -0", "1 .M N... 100644 100644 100644 a b x.txt", "? new.md", ""].join("\0");
const log = `${sha}\x1f\x1fAnn\x1fa@x\x1f1700000000\x1fHEAD -> refs/heads/main\x1fFix the build\0`;
const remotes = "origin\thttps://github.com/acme/game.git (fetch)\norigin\thttps://github.com/acme/game.git (push)\n";

describe("repository summary", () => {
  it("reads branch, sync, changes, last commit and remotes", () => {
    const s = summaryOf(porcelain, log, remotes);
    expect(s).toMatchObject({ branch: "main", upstream: "origin/main", ahead: 2, behind: 0, changes: 2, conflicts: 0 });
    expect(s.last).toEqual({ subject: "Fix the build", time: 1700000000, author: "Ann" });
    expect(s.remotes[0].url).toBe("https://github.com/acme/game.git");
    expect(syncLabel(s)).toBe("↑2");
    expect(needsAttention(s)).toBe(true);
  });

  it("knows when nothing needs doing", () => {
    const clean = summaryOf("# branch.oid " + sha + "\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +0 -0\0", log, "");
    expect(syncLabel(clean)).toBe("Up to date");
    expect(needsAttention(clean)).toBe(false);
    expect(needsAttention(MISSING)).toBe(true);
    expect(syncLabel(summaryOf("# branch.head main\0", "", ""))).toBeNull();
  });
});

describe("scopes, search and sort", () => {
  const acme: GitAccount = { id: "acme", label: "Work", host: "github.com", username: "acme", name: "", email: "" };
  const day = 86400_000;
  const now = 100 * day;
  const repos: RepoEntry[] = [
    { path: "D:/code/game", opened: now - day },
    { path: "D:/code/notes", opened: now - 30 * day, account: "" },
    { path: "D:/code/Alpha", opened: now - 2 * day },
  ];
  const sums: Record<string, RepoSummary> = {
    "D:/code/game": summaryOf(porcelain, log, remotes),
    "D:/code/notes": summaryOf("# branch.head main\0", "", remotes),
    "D:/code/Alpha": { ...summaryOf("# branch.head dev\0", "", ""), last: { subject: "x", time: 1800000000, author: "B" } },
  };
  const scoped = (s: Parameters<typeof inScope>[0]) => repos.filter((r) => inScope(s, r, sums[r.path], [acme], now)).map((r) => r.path.split("/").pop());

  it("filters by recent, attention and account", () => {
    expect(scoped("all")).toEqual(["game", "notes", "Alpha"]);
    expect(scoped("recent")).toEqual(["game", "Alpha"]);
    expect(scoped("attention")).toEqual(["game"]);
    expect(scoped("account:acme")).toEqual(["game"]);
    // notes 指定了系統 git 設定（""）、Alpha 沒有遠端
    expect(scoped("system")).toEqual(["notes", "Alpha"]);
  });

  it("searches name, path, branch and remote", () => {
    expect(matchRepo(repos[2], sums["D:/code/Alpha"], "dev")).toBe(true);
    expect(matchRepo(repos[0], sums["D:/code/game"], "acme game")).toBe(true);
    expect(matchRepo(repos[1], sums["D:/code/notes"], "zzz")).toBe(false);
  });

  it("sorts by name, opened and last commit", () => {
    const names = (k: "name" | "opened" | "commit", desc: boolean) => sortRepos(repos, sums, k, desc).map((r) => r.path.split("/").pop());
    expect(names("name", false)).toEqual(["Alpha", "game", "notes"]);
    expect(names("opened", true)).toEqual(["game", "Alpha", "notes"]);
    expect(names("commit", true)).toEqual(["Alpha", "game", "notes"]);
  });

  it("removes from the list by path regardless of case and slashes", () => {
    expect(withoutRepos(repos, ["d:/code/GAME/"]).map((r) => r.path)).toEqual(["D:/code/notes", "D:/code/Alpha"]);
  });
});
