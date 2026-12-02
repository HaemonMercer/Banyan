import { describe, expect, it } from "vitest";
import { addCard, parseTasks, serializeTasks, starterTasks } from "../desk/tasks";
import { ghRepoOf, isGitHubHost, matchIssue, parseIssues } from "./github";
import {
  addIssueCard,
  branchForTask,
  cardOfIssue,
  commitsByTask,
  completeTasks,
  editBoard,
  formatTasksFile,
  mentionTask,
  numberCards,
  parseTaskCommits,
  parseTasksFile,
  repoKey,
  repoTasks,
  taskOfBranch,
  taskRefs,
  withRepoTasks,
  type RepoTasks,
} from "./tasks";

const fresh = (): RepoTasks => ({ board: serializeTasks(starterTasks()), seq: 0, links: {} });
const withCards = (...titles: string[]) => {
  let t = fresh();
  for (const title of titles) t = editBoard(t, (b) => addCard(b, b.lists[0].id, title).board);
  return t;
};
const nums = (t: RepoTasks) => Object.fromEntries(parseTasks(t.board).cards.map((c) => [c.title, t.links[c.id]?.num]));

describe("Git tasks", () => {
  it("numbers new cards once and never reuses a number", () => {
    let t = withCards("A", "B");
    expect(nums(t)).toEqual({ A: 1, B: 2 });
    // 刪掉 B 再加 C：C 是 3
    const b = parseTasks(t.board).cards.find((c) => c.title === "B")!;
    t = editBoard(t, (x) => ({ ...x, cards: x.cards.filter((c) => c.id !== b.id) }));
    t = editBoard(t, (x) => addCard(x, x.lists[0].id, "C").board);
    expect(nums(t)).toEqual({ A: 1, C: 3 });
    expect(numberCards(t)).toBe(t);
  });

  it("finds mentions and closing keywords", () => {
    expect(taskRefs("Polish the toolbar (T-1)")).toEqual([{ num: 1, close: false }]);
    expect(taskRefs("Add history\n\nFixes T-2")).toEqual([{ num: 2, close: true }]);
    expect(taskRefs("closes: T-3, T-4 and T-5; refs T-6")).toEqual([
      { num: 3, close: true },
      { num: 4, close: true },
      { num: 5, close: true },
      { num: 6, close: false },
    ]);
    expect(taskRefs("Resolved t-7")).toEqual([{ num: 7, close: true }]);
    expect(taskRefs("PT-12 and T-1x are not tasks")).toEqual([]);
    expect(taskRefs("prefix fixed T-8")).toEqual([{ num: 8, close: true }]);
    expect(taskRefs("suffixes T-9")).toEqual([{ num: 9, close: false }]);
  });

  it("adds the task to a commit message only when missing", () => {
    expect(mentionTask("Fix login", 12, false)).toBe("Fix login\n\nRefs T-12");
    expect(mentionTask("Fix login\n\nDetails", 12, true, 34)).toBe("Fix login\n\nDetails\n\nFixes T-12, fixes #34");
    expect(mentionTask("T-12 fix login", 12, false)).toBe("T-12 fix login");
    // 只提到、但要完成：加上 Fixes
    expect(mentionTask("T-12 fix login", 12, true)).toBe("T-12 fix login\n\nFixes T-12");
    expect(mentionTask("Fixes T-12", 12, true)).toBe("Fixes T-12");
  });

  it("names branches after the card and reads them back", () => {
    expect(branchForTask(12, "Fix the login page!")).toBe("T-12-fix-the-login-page");
    expect(branchForTask(3, "修正登入")).toBe("T-3");
    expect(branchForTask(4, "Café crème")).toBe("T-4-cafe-creme");
    expect(taskOfBranch("T-12-fix-login")).toBe(12);
    expect(taskOfBranch("feature/T-7")).toBe(7);
    expect(taskOfBranch("t-5_x")).toBe(5);
    expect(taskOfBranch("PT-5")).toBe(null);
    expect(taskOfBranch("T-5x")).toBe(null);
    expect(taskOfBranch(null)).toBe(null);
  });

  it("completes cards: checks them and moves them to Done", () => {
    const t = withCards("A", "B");
    const { tasks, done } = completeTasks(t, [2, 99]);
    expect(done.map((c) => c.title)).toEqual(["B"]);
    const b = parseTasks(tasks.board);
    const card = b.cards.find((c) => c.title === "B")!;
    expect(card.done).toBe(true);
    expect(b.lists.find((l) => l.id === card.list)!.title).toBe("Done");
    expect(completeTasks(tasks, [2]).done).toEqual([]);
  });

  it("parses commits that mention tasks", () => {
    const sha = "a".repeat(40);
    const text = [[sha, "Ada", "100", "Toolbar", "Refs T-1\nFixes T-2"].join("\x1f"), ["b".repeat(40), "Kai", "90", "No task", ""].join("\x1f")].join("\0");
    const cs = parseTaskCommits(text);
    expect(cs).toHaveLength(1);
    const by = commitsByTask(cs);
    expect(by.get(2)?.[0].refs).toContainEqual({ num: 2, close: true });
    expect(by.get(1)?.[0].sha).toBe(sha);
  });

  it("round-trips the file and keys repositories by path", () => {
    const t = withCards("A");
    const f = withRepoTasks({ repos: {} }, "C:\\Code\\App\\", t);
    expect(Object.keys(f.repos)).toEqual(["c:/code/app"]);
    const back = parseTasksFile(formatTasksFile(f));
    expect(repoTasks(back, "c:/code/app").links).toEqual(t.links);
    expect(parseTasks(repoTasks(back, "C:/Code/App").board).cards[0].title).toBe("A");
    expect(repoKey("D:\\x\\")).toBe("d:/x");
    expect(parseTasksFile("not json")).toEqual({ repos: {} });
  });

  it("puts a GitHub issue on the board once", () => {
    const r = addIssueCard(fresh(), { number: 34, title: "Crash", body: "Steps" });
    expect(cardOfIssue(r.tasks, 34)).toBe(r.id);
    expect(r.tasks.links[r.id]).toEqual({ num: 1, issue: 34 });
    const again = addIssueCard(r.tasks, { number: 34, title: "Crash" });
    expect(again.id).toBe(r.id);
    expect(again.tasks).toBe(r.tasks);
    const closed = addIssueCard(r.tasks, { number: 9, title: "Old", closed: true });
    const c = parseTasks(closed.tasks.board).cards.find((x) => x.id === closed.id)!;
    expect(c.done).toBe(true);
  });
});

describe("GitHub", () => {
  it("reads the repository from remote URLs", () => {
    expect(ghRepoOf("https://github.com/ada-lin/banyan.git")).toEqual({ host: "github.com", owner: "ada-lin", repo: "banyan" });
    expect(ghRepoOf("git@github.com:TNDA-Fighters/TndaFighterProject.git")).toEqual({ host: "github.com", owner: "TNDA-Fighters", repo: "TndaFighterProject" });
    expect(ghRepoOf("ssh://git@github.com/me/my.app")).toEqual({ host: "github.com", owner: "me", repo: "my.app" });
    expect(ghRepoOf("https://github.com/me")).toBe(null);
    expect(ghRepoOf("https://github.com/me/../x")).toBe(null);
    expect(isGitHubHost("github.com", null)).toBe(true);
    expect(isGitHubHost("gitlab.com", null)).toBe(false);
  });

  it("parses issues and leaves out pull requests", () => {
    const json = JSON.stringify([
      { number: 3, title: "Bug", body: null, state: "open", user: { login: "ada" }, labels: [{ name: "bug", color: "d73a4a" }], comments: 2, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-02T00:00:00Z", html_url: "u" },
      { number: 4, title: "PR", state: "open", pull_request: {} },
    ]);
    const list = parseIssues(json);
    expect(list.map((i) => i.number)).toEqual([3]);
    expect(list[0]).toMatchObject({ body: "", user: "ada", comments: 2, labels: [{ name: "bug", color: "d73a4a" }] });
    expect(matchIssue(list[0], "#3 bug")).toBe(true);
    expect(matchIssue(list[0], "feature")).toBe(false);
    expect(parseIssues("oops")).toEqual([]);
  });
});
