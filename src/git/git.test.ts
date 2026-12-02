import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { accountFor, addRepo, explainAuthError, parseRemoteUrl, parseState, removeAccount, samePath, type GitAccount } from "./accounts";
import { diffStat, hunkPatch, parseDiff } from "./diff";
import { layoutGraph, rowSegments } from "./graph";
import {
  branchFolders,
  cloneName,
  groupChanges,
  parseCommitInfo,
  parseDecorations,
  parseLog,
  parseNameStatus,
  parseRefs,
  parseRemotes,
  parseSnapshots,
  parseStashes,
  parseStatus,
  relativeTime,
  type Commit,
} from "./model";

describe("status", () => {
  const text = [
    "# branch.oid 1234567890abcdef1234567890abcdef12345678",
    "# branch.head main",
    "# branch.upstream origin/main",
    "# branch.ab +2 -1",
    "1 .M N... 100644 100644 100644 aaa bbb src/a file.ts",
    "1 M. N... 100644 100644 100644 aaa bbb staged.md",
    "1 MM N... 100644 100644 100644 aaa bbb both.md",
    "2 R. N... 100644 100644 100644 aaa bbb R100 new name.md",
    "old name.md",
    "u UU N... 100644 100644 100644 100644 a b c conflict.txt",
    "? 日記/新檔案.md",
    "",
  ].join("\0");

  it("parses branch headers and entries", () => {
    const s = parseStatus(text);
    expect(s.branch).toEqual({ oid: "1234567890abcdef1234567890abcdef12345678", branch: "main", upstream: "origin/main", ahead: 2, behind: 1 });
    expect(s.files.map((f) => f.path)).toEqual(["src/a file.ts", "staged.md", "both.md", "new name.md", "conflict.txt", "日記/新檔案.md"]);
    expect(s.files[3]).toMatchObject({ orig: "old name.md", index: "R" });
  });

  it("groups into conflicted, staged and unstaged", () => {
    const g = groupChanges(parseStatus(text).files);
    expect(g.conflicted.map((f) => f.path)).toEqual(["conflict.txt"]);
    expect(g.staged.map((f) => f.path)).toEqual(["both.md", "new name.md", "staged.md"]);
    expect(g.unstaged.map((f) => f.path)).toEqual(["both.md", "src/a file.ts", "日記/新檔案.md"]);
  });

  it("reads a fresh repository", () => {
    const s = parseStatus("# branch.oid (initial)\0# branch.head main\0");
    expect(s.branch.oid).toBeNull();
    expect(s.branch.branch).toBe("main");
  });
});

describe("refs and log", () => {
  it("parses for-each-ref output", () => {
    const rec = (...f: string[]) => f.join("\x1f") + "\x1e\n";
    const refs = parseRefs(
      rec("refs/heads/main", "aaa", "", "origin/main", "[ahead 1, behind 3]", "*", "1700000000", "Fix") +
        rec("refs/heads/feature/x", "bbb", "", "origin/feature/x", "[gone]", " ", "1700000001", "Wip") +
        rec("refs/remotes/origin/HEAD", "aaa", "", "", "", " ", "0", "") +
        rec("refs/remotes/origin/main", "ccc", "", "", "", " ", "0", "Up") +
        rec("refs/tags/v1", "tagobj", "ddd", "", "", " ", "0", "Release"),
    );
    expect(refs.map((r) => `${r.kind}:${r.name}`)).toEqual(["local:main", "local:feature/x", "remote:origin/main", "tag:v1"]);
    expect(refs[0]).toMatchObject({ current: true, ahead: 1, behind: 3, upstream: "origin/main" });
    expect(refs[1].gone).toBe(true);
    expect(refs[3].sha).toBe("ddd");
    expect(branchFolders(refs.filter((r) => r.kind === "local")).map(([d]) => d)).toEqual(["", "feature"]);
  });

  it("parses decorations with full ref names", () => {
    expect(parseDecorations("HEAD -> refs/heads/main, refs/remotes/origin/main, tag: refs/tags/v1, refs/remotes/origin/HEAD, refs/stash")).toEqual([
      { kind: "local", name: "main", current: true },
      { kind: "remote", name: "origin/main" },
      { kind: "tag", name: "v1" },
    ]);
  });

  it("parses log records", () => {
    const sha = "a".repeat(40);
    const log = parseLog(`${sha}\x1f${"b".repeat(40)} ${"c".repeat(40)}\x1fAnn\x1fann@x.org\x1f1700000000\x1fHEAD -> refs/heads/main\x1fMerge it\0\n`);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ sha, author: "Ann", subject: "Merge it", time: 1700000000 });
    expect(log[0].parents).toHaveLength(2);
  });

  it("parses commit info with a body", () => {
    const info = parseCommitInfo(["f".repeat(40), "", "Ann", "a@x", "1", "Bob", "b@x", "2", "", "Title\n\nLine 1\nLine 2\n"].join("\x1f"));
    expect(info).toMatchObject({ subject: "Title", body: "Line 1\nLine 2", committer: "Bob", parents: [] });
  });

  it("parses name-status with renames", () => {
    expect(parseNameStatus("M\0a.md\0R087\0old.md\0new.md\0A\0b.md\0")).toEqual([
      { status: "M", path: "a.md" },
      { status: "R", orig: "old.md", path: "new.md" },
      { status: "A", path: "b.md" },
    ]);
  });

  it("parses stashes and remotes", () => {
    expect(parseStashes("stash@{0}\x1fabc\x1f10\x1fOn main: wip\0")).toEqual([{ ref: "stash@{0}", sha: "abc", time: 10, message: "On main: wip" }]);
    expect(parseRemotes("origin\thttps://github.com/a/b.git (fetch)\norigin\thttps://github.com/a/b.git (push)\nup\tgit@gitlab.com:c/d.git (fetch)\n")).toEqual([
      { name: "origin", url: "https://github.com/a/b.git" },
      { name: "up", url: "git@gitlab.com:c/d.git" },
    ]);
  });

  it("formats helpers", () => {
    expect(relativeTime(1000, 1000 * 1000 + 3 * 3600 * 1000)).toBe("3 hours ago");
    expect(cloneName("https://github.com/me/My-Repo.git")).toBe("My-Repo");
    expect(cloneName("git@github.com:me/x.git")).toBe("x");
  });
});

describe("diff and partial patches", () => {
  const text = [
    "diff --git a/f.txt b/f.txt",
    "index 111..222 100644",
    "--- a/f.txt",
    "+++ b/f.txt",
    "@@ -1,4 +1,4 @@",
    " one",
    "-two",
    "+TWO",
    "+extra",
    " three",
    "-four",
    "\\ No newline at end of file",
    "",
  ].join("\n");

  it("parses hunks with line numbers", () => {
    const [f] = parseDiff(text);
    expect(f.oldPath).toBe("f.txt");
    expect(f.hunks).toHaveLength(1);
    const h = f.hunks[0];
    expect(h.lines.map((l) => l.kind)).toEqual(["ctx", "del", "add", "add", "ctx", "del", "meta"]);
    expect(h.lines[2]).toMatchObject({ new: 2 });
    expect(h.lines[5]).toMatchObject({ old: 4 });
    expect(diffStat([f])).toEqual({ add: 2, del: 2 });
  });

  it("stages selected lines: unpicked additions dropped, unpicked deletions kept as context", () => {
    const [f] = parseDiff(text);
    const p = hunkPatch(f, 0, new Set([2]))!;
    expect(p.split("\n").slice(4)).toEqual(["@@ -1,4 +1,5 @@", " one", " two", "+TWO", " three", " four", "\\ No newline at end of file", ""]);
  });

  it("unstages selected lines in reverse: unpicked deletions dropped, unpicked additions kept", () => {
    const [f] = parseDiff(text);
    const p = hunkPatch(f, 0, new Set([1]), true)!;
    expect(p.split("\n").slice(4)).toEqual(["@@ -1,5 +1,4 @@", " one", "-two", " TWO", " extra", " three", ""]);
  });

  it("returns null when nothing changes", () => {
    const [f] = parseDiff(text);
    expect(hunkPatch(f, 0, new Set([0]))).toBeNull();
  });
});

describe("graph", () => {
  const c = (sha: string, ...parents: string[]): Commit => ({ sha, parents, author: "", email: "", time: 0, refs: [], subject: sha });

  it("keeps a straight line on one lane", () => {
    const rows = layoutGraph([c("c", "b"), c("b", "a"), c("a")]);
    expect(rows.map((r) => r.col)).toEqual([0, 0, 0]);
    expect(rows[2].lanesOut).toEqual([]);
  });

  it("branches and merges", () => {
    //   m  (merge of x and y)
    //   |\
    //   x y
    //   |/
    //   b
    const rows = layoutGraph([c("m", "x", "y"), c("y", "b"), c("x", "b"), c("b")]);
    expect(rows[0]).toMatchObject({ col: 0, joins: [0, 1] });
    expect(rows[1].col).toBe(1);
    expect(rows[2].col).toBe(0);
    // x 的父提交 b 已經有線道在等：第一個父提交留在左邊，右邊那條斜著併過來
    expect(rows[3].col).toBe(0);
    expect(rowSegments(rows[2], "x")).toContainEqual([1, 0, 0, 2, rows[1].color]);
    expect(rows[1].lanesOut.map((l) => l?.sha)).toEqual(["x", "b"]);
  });

  it("starts a new lane for an unrelated branch tip", () => {
    const rows = layoutGraph([c("t", "a"), c("u", "a"), c("a")]);
    expect(rows[1].col).toBe(1);
    expect(rows[1].lanesIn).toHaveLength(1);
  });
});

describe("accounts", () => {
  const work: GitAccount = { id: "w", label: "Work", host: "github.com", username: "acme-dev", name: "Dev", email: "dev@acme.com" };
  const home: GitAccount = { id: "h", label: "Personal", host: "github.com", username: "me", name: "Me", email: "me@home.org" };
  const lab: GitAccount = { id: "l", label: "Lab", host: "gitlab.com", username: "me", name: "Me", email: "me@lab.org" };
  const all = [work, home, lab];

  it("parses remote URLs", () => {
    expect(parseRemoteUrl("https://github.com/Acme-Dev/x.git")).toEqual({ host: "github.com", owner: "Acme-Dev", ssh: false });
    expect(parseRemoteUrl("git@github.com:me/x.git")).toEqual({ host: "github.com", owner: "me", ssh: true });
    expect(parseRemoteUrl("ssh://git@gitlab.com:2222/me/x")).toEqual({ host: "gitlab.com", owner: "me", ssh: true });
    expect(parseRemoteUrl("not a url")).toBeNull();
  });

  it("picks the account by host and owner", () => {
    expect(accountFor({ path: "a" }, all, [{ name: "origin", url: "https://github.com/me/x" }])?.id).toBe("h");
    expect(accountFor({ path: "a" }, all, [{ name: "origin", url: "git@github.com:acme-dev/x.git" }])?.id).toBe("w");
    expect(accountFor({ path: "a" }, all, [{ name: "origin", url: "https://github.com/someone/x" }])?.id).toBe("w");
    expect(accountFor({ path: "a" }, all, [{ name: "origin", url: "https://gitlab.com/x/y" }])?.id).toBe("l");
    expect(accountFor({ path: "a" }, all, [])).toBeNull();
  });

  it("honours an explicit choice, including the system setting", () => {
    const remotes = [{ name: "origin", url: "https://github.com/me/x" }];
    expect(accountFor({ path: "a", account: "w" }, all, remotes)?.id).toBe("w");
    expect(accountFor({ path: "a", account: "" }, all, remotes)).toBeNull();
  });

  it("reads and updates the state", () => {
    let s = parseState(JSON.stringify({ repos: [{ path: "D:\\a", account: "w" }, { bad: 1 }], accounts: [work, { id: "" }], last: "d:/a" }));
    expect(s.repos).toHaveLength(1);
    expect(s.accounts).toHaveLength(1);
    expect(s.last).toBe("d:/a");
    s = addRepo(s, "D:/A/", 5);
    expect(s.repos).toHaveLength(1);
    expect(s.repos[0].opened).toBe(5);
    s = removeAccount(s, "w");
    expect(s.repos[0].account).toBeUndefined();
    expect(samePath("C:\\x\\y", "c:/X/y/")).toBe(true);
    expect(parseState("garbage")).toEqual({ repos: [], accounts: [] });
  });
});

/** 用系統的 git 產生真正的輸出再解析（沒裝 git 就略過）：格式和 `src-tauri/src/git.rs` 一樣 */
describe("real git output", () => {
  let hasGit = true;
  try {
    execFileSync("git", ["--version"]);
  } catch {
    hasGit = false;
  }
  it.skipIf(!hasGit)("parses status, log and diff from a temporary repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "banyan-git-"));
    const git = (...a: string[]) =>
      execFileSync("git", ["-C", dir, "-c", "core.quotepath=false", "-c", "user.name=T", "-c", "user.email=t@x", ...a], { encoding: "utf8" });
    try {
      git("init", "-q", "-b", "main");
      writeFileSync(join(dir, "a.txt"), "1\n2\n3\n");
      git("add", "-A");
      git("commit", "-q", "-m", "first");
      writeFileSync(join(dir, "a.txt"), "1\nTWO\n3\n");
      writeFileSync(join(dir, "新 檔.md"), "x\n");
      const st = parseStatus(git("status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all"));
      expect(st.branch.branch).toBe("main");
      expect(st.files.map((f) => f.path).sort()).toEqual(["a.txt", "新 檔.md"]);
      const [f] = parseDiff(git("diff", "--no-color", "-U3", "--", "a.txt"));
      expect(f.hunks[0].lines.map((l) => l.kind)).toEqual(["ctx", "del", "add", "ctx"]);
      // 只暫存一行
      execFileSync("git", ["-C", dir, "apply", "--cached", "--recount", "-"], { input: hunkPatch(f, 0, new Set([2]))! });
      expect(git("diff", "--cached", "--stat")).toContain("a.txt");
      const log = parseLog(git("log", "--date-order", "--decorate=full", "-z", "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s", "--branches", "HEAD", "--"));
      expect(log).toHaveLength(1);
      expect(log[0].refs).toContainEqual({ kind: "local", name: "main", current: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("explainAuthError", () => {
  const acc: GitAccount = { id: "w", label: "Work", host: "github.com", username: "dev", name: "D", email: "d@x" };
  const url = "https://github.com/TNDA-Fighters/TndaFighterProject.git";
  const denied = "remote: Write access to repository not granted.\nfatal: unable to access '…': The requested URL returned error: 403";

  it("leaves other errors alone", () => {
    expect(explainAuthError("fatal: not a git repository", acc, url)).toBe("fatal: not a git repository");
  });
  it("says Windows credentials were used when no account matched", () => {
    expect(explainAuthError(denied, null, url)).toContain("Git Credential Manager");
  });
  it("names the account and the organization to grant", () => {
    const m = explainAuthError(denied, acc, url);
    expect(m).toContain("signed in as Work (dev)");
    expect(m).toContain("Resource owner to TNDA-Fighters");
  });
  it("talks about SSH keys for SSH remotes", () => {
    expect(explainAuthError("git@github.com: Permission denied (publickey).", null, "git@github.com:o/r.git")).toContain("SSH agent");
  });
});

describe("snapshots", () => {
  it("parses snapshot refs, newest first, with the commit they were taken on", () => {
    const rec = (id: string, sha: string, parent: string, msg: string) => [`refs/banyan/snapshots/${id}`, sha, parent, "1700000000", msg].join("\x1f") + "\x1e\n";
    const list = parseSnapshots(rec("1000", "a".repeat(40), "b".repeat(40), "wip") + rec("2000", "c".repeat(40), "", "") + rec("bad", "d".repeat(40), "", "x"));
    expect(list.map((s) => s.id)).toEqual(["2000", "1000"]);
    expect(list[1]).toMatchObject({ parent: "b".repeat(40), message: "wip", time: 1700000000 });
    expect(list[0].parent).toBeNull();
  });
});
