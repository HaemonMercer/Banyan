import { addCard, boardOrder, moveCard, parseTasks, serializeTasks, starterTasks, tasksData, tasksFrom, updateCard, type TaskBoard, type TaskCard } from "../desk/tasks";

/**
 * Banyan Git 的任務（每個儲存庫一個看板）。看板本身就是 Desk 的 Tasks（`desk/tasks.ts`、畫面 `TasksView`），
 * Git 另外記每張卡片的編號（`T-12`，提交訊息與分支名稱用它連到卡片）、分支、GitHub issue。純函式。
 *
 * 存在 App 設定資料夾的 `git-tasks.json`（Rust `git_tasks_read`／`git_tasks_write`；只在這台電腦，不放進儲存庫）：
 * `{ repos: { <儲存庫路徑，小寫、正斜線>: { board, seq, links: { <卡片 id>: { num, branch?, issue? } } } } }`。
 *
 * 連結的規則：
 * - 分支名稱有 `T-12`（`T-12-fix-login`、`feature/T-12`）＝在做那張卡片（`taskOfBranch`）。
 * - 提交訊息有 `T-12` 就列在卡片上；`Fixes T-12`（close／fix／resolve 各種變化）＝完成（`taskRefs`）。
 * - 卡片連到 GitHub issue 時，訊息同時寫 `#34`，GitHub 也會連起來、合併到預設分支時關掉 issue。
 */

export interface TaskLink {
  /** 卡片的編號（`T-12`），刪掉的不再使用 */
  num: number;
  /** 從這張卡片開的分支 */
  branch?: string;
  /** 連到的 GitHub issue 號碼 */
  issue?: number;
}

export interface RepoTasks {
  /** `TasksView` 的值（看板的 JSON 字串） */
  board: string;
  /** 用過的最大編號 */
  seq: number;
  links: Record<string, TaskLink>;
}

export interface TasksFile {
  repos: Record<string, RepoTasks>;
}

export const EMPTY_TASKS: TasksFile = { repos: {} };

/** 儲存庫的鍵：Windows 路徑不分大小寫、斜線方向不拘 */
export const repoKey = (path: string) => path.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const posInt = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 0);

export function parseTasksFile(text: string): TasksFile {
  let o: unknown;
  try {
    o = JSON.parse(text || "{}");
  } catch {
    return EMPTY_TASKS;
  }
  if (!isObj(o) || !isObj(o.repos)) return EMPTY_TASKS;
  const repos: Record<string, RepoTasks> = {};
  for (const [k, v] of Object.entries(o.repos)) {
    if (!isObj(v)) continue;
    const links: Record<string, TaskLink> = {};
    let seq = posInt(v.seq);
    for (const [id, l] of Object.entries(isObj(v.links) ? v.links : {})) {
      if (!isObj(l) || !posInt(l.num)) continue;
      const link: TaskLink = { num: posInt(l.num) };
      if (typeof l.branch === "string" && l.branch) link.branch = l.branch;
      if (posInt(l.issue)) link.issue = posInt(l.issue);
      links[id] = link;
      seq = Math.max(seq, link.num);
    }
    repos[repoKey(k)] = { board: serializeTasks(tasksFrom(v.board)), seq, links };
  }
  return { repos };
}

export function formatTasksFile(f: TasksFile): string {
  const repos: Record<string, unknown> = {};
  for (const [k, t] of Object.entries(f.repos)) repos[k] = { board: tasksData(parseTasks(t.board)), seq: t.seq, links: t.links };
  return JSON.stringify({ repos });
}

/** 這個儲存庫的任務（沒有就是新的看板：To do、Doing、Done） */
export function repoTasks(f: TasksFile, path: string): RepoTasks {
  return f.repos[repoKey(path)] ?? { board: serializeTasks(starterTasks()), seq: 0, links: {} };
}

export const withRepoTasks = (f: TasksFile, path: string, t: RepoTasks): TasksFile => ({ repos: { ...f.repos, [repoKey(path)]: t } });

/** 新的卡片（`TasksView` 加的）照看板上的順序給編號；已經有的不變（復原時刪掉又放回來的卡片還是同一個號碼） */
export function numberCards(t: RepoTasks): RepoTasks {
  const b = parseTasks(t.board);
  const missing = boardOrder(b).filter((id) => !t.links[id]);
  if (!missing.length) return t;
  let seq = t.seq;
  const links = { ...t.links };
  for (const id of missing) links[id] = { num: ++seq };
  return { ...t, seq, links };
}

export const taskKey = (num: number) => `T-${num}`;

/** 卡片的編號與連結（還沒編號是 undefined） */
export const linkOf = (t: RepoTasks, cardId: string): TaskLink | undefined => t.links[cardId];

export function cardByNum(t: RepoTasks, num: number): TaskCard | undefined {
  const id = Object.keys(t.links).find((k) => t.links[k].num === num);
  return id ? parseTasks(t.board).cards.find((c) => c.id === id) : undefined;
}

export function setLink(t: RepoTasks, cardId: string, patch: Partial<Omit<TaskLink, "num">>): RepoTasks {
  const cur = t.links[cardId];
  if (!cur) return t;
  const next: TaskLink = { ...cur, ...patch };
  for (const k of ["branch", "issue"] as const) if (next[k] === undefined || next[k] === "" || next[k] === 0) delete next[k];
  return { ...t, links: { ...t.links, [cardId]: next } };
}

/** 改看板（拿最新的看板 → 新的看板） */
export const editBoard = (t: RepoTasks, fn: (b: TaskBoard) => TaskBoard): RepoTasks => numberCards({ ...t, board: serializeTasks(fn(parseTasks(t.board))) });

/* ─── 分支與提交 ─── */

/** 卡片 → 分支名稱：`T-12-fix-login`（標題只留英數字，太長截掉；中文標題就只有編號） */
export function branchForTask(num: number, title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug ? `${taskKey(num)}-${slug}` : taskKey(num);
}

/** 分支在做哪張卡片：名稱裡的 `T-12`（前面是開頭或 `/`，後面是結尾或 `-`） */
export function taskOfBranch(branch: string | null | undefined): number | null {
  const m = /(?:^|\/)T-(\d+)(?=$|[-_/])/i.exec(branch ?? "");
  return m ? Number(m[1]) : null;
}

/** `Fixes T-1`、`closes: T-2, T-3 and T-4`：關鍵字後面接著的一串編號 */
const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b\s*:?\s*(T-\d+(?:\s*(?:,|，|and)\s*T-\d+)*)/gi;

/** 訊息提到的卡片：`T-12`；前面是 close／fix／resolve（各種變化）是完成 */
export function taskRefs(message: string): { num: number; close: boolean }[] {
  const out = new Map<number, boolean>();
  for (const m of message.matchAll(/\bT-(\d+)\b/gi)) out.set(Number(m[1]), false);
  for (const m of message.matchAll(CLOSING)) for (const n of m[1].matchAll(/T-(\d+)/gi)) out.set(Number(n[1]), true);
  return [...out].map(([num, close]) => ({ num, close }));
}

/**
 * 提交訊息加上卡片：還沒提到才加，空一行後寫 `Refs T-12` 或 `Fixes T-12`；
 * 卡片連到 GitHub issue 時同一行加 `#34`（GitHub 認得 `Fixes #34`）。
 */
export function mentionTask(message: string, num: number, close: boolean, issue?: number): string {
  const refs = taskRefs(message).find((r) => r.num === num);
  if (refs && (refs.close || !close)) return message;
  const verb = close ? "Fixes" : "Refs";
  const line = `${verb} ${taskKey(num)}${issue ? `, ${verb.toLowerCase()} #${issue}` : ""}`;
  const body = message.replace(/\s+$/, "");
  return body ? `${body}\n\n${line}` : line;
}

/** 提到卡片的提交（`git_task_commits` 的輸出：sha、作者、時間、主旨、內文，`\x1f` 分欄、`\0` 分筆） */
export interface TaskCommit {
  sha: string;
  author: string;
  time: number;
  subject: string;
  refs: { num: number; close: boolean }[];
}

export function parseTaskCommits(text: string): TaskCommit[] {
  const out: TaskCommit[] = [];
  for (const rec of text.split("\0")) {
    const [sha, author, time, subject, body = ""] = rec.replace(/^\n+/, "").split("\x1f");
    if (!sha || !/^[0-9a-f]{7,64}$/.test(sha)) continue;
    const refs = taskRefs(`${subject}\n${body}`);
    if (refs.length) out.push({ sha, author, time: Number(time) || 0, subject, refs });
  }
  return out;
}

/** 卡片編號 → 提到它的提交（新的在前） */
export function commitsByTask(commits: TaskCommit[]): Map<number, TaskCommit[]> {
  const m = new Map<number, TaskCommit[]>();
  for (const c of commits) for (const r of c.refs) m.set(r.num, [...(m.get(r.num) ?? []), c]);
  return m;
}

/** 完成的清單：叫 Done 的，沒有就是最後一個 */
export function doneList(b: TaskBoard): string | undefined {
  return (b.lists.find((l) => /^(done|完成)$/i.test(l.title.trim())) ?? b.lists[b.lists.length - 1])?.id;
}

/** 完成這些卡片：打勾並搬到 Done 清單（已經完成的不動）。回傳新的任務與真的完成了的卡片 */
export function completeTasks(t: RepoTasks, nums: number[]): { tasks: RepoTasks; done: TaskCard[] } {
  const b = parseTasks(t.board);
  const ids = Object.keys(t.links).filter((id) => nums.includes(t.links[id].num));
  const cards = b.cards.filter((c) => ids.includes(c.id) && !c.done);
  if (!cards.length) return { tasks: t, done: [] };
  const to = doneList(b);
  let nb = b;
  for (const c of cards) {
    nb = updateCard(nb, c.id, { done: true });
    if (to && c.list !== to) nb = moveCard(nb, c.id, to, Infinity);
  }
  return { tasks: { ...t, board: serializeTasks(nb) }, done: cards };
}

/** 在做的清單：叫 Doing／In progress 的，沒有就是第二個 */
export function doingList(b: TaskBoard): string | undefined {
  return (b.lists.find((l) => /^(doing|in progress|進行中)$/i.test(l.title.trim())) ?? b.lists[1] ?? b.lists[0])?.id;
}

/* ─── GitHub issue ─── */

/** 把 issue 加到看板（第一個清單；已經有連到它的卡片就回傳那張） */
export function addIssueCard(t: RepoTasks, issue: { number: number; title: string; body?: string | null; closed?: boolean }): { tasks: RepoTasks; id: string } {
  const has = Object.keys(t.links).find((id) => t.links[id].issue === issue.number && parseTasks(t.board).cards.some((c) => c.id === id));
  if (has) return { tasks: t, id: has };
  const b = parseTasks(t.board);
  const list = issue.closed ? doneList(b) : b.lists[0]?.id;
  if (!list) return { tasks: t, id: "" };
  const r = addCard(b, list, issue.title, { ...(issue.body?.trim() ? { desc: issue.body.trim() } : {}), ...(issue.closed ? { done: true } : {}) });
  const next = numberCards({ ...t, board: serializeTasks(r.board) });
  return { tasks: setLink(next, r.id, { issue: issue.number }), id: r.id };
}

/** issue 號碼 → 連到它的卡片 id */
export function cardOfIssue(t: RepoTasks, issue: number): string | undefined {
  const cards = parseTasks(t.board).cards;
  return Object.keys(t.links).find((id) => t.links[id].issue === issue && cards.some((c) => c.id === id));
}
