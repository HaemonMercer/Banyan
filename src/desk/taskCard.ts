import { cycleState, lineTask, setLineTask, type TaskState } from "../bujo/tasks";

/**
 * 白板的 Task 小組件（`CardRef` 的 `task`）：一張卡片是一份待辦清單。
 *
 * 內容存在卡片的 text，就是 Markdown 的待辦清單（每項一行 `- [ ] 內容`、完成是 `- [x] 內容`），
 * 和日記、頁面裡的待辦同一種寫法，所以 `collectTasks`、`setTaskAt` 都能直接用，
 * 送到 Dock 也還是一份清單。不是任務的行（使用者貼進來的）留著不動，畫面上不顯示。
 *
 * 子任務是縮排的項目（每層兩個空白 `  - [ ] 內容`，也就是 Markdown 的巢狀清單）；`TaskRow.depth` 是層數，
 * 一項的子任務是緊接在它後面、層數比它深的那幾項（`subtree`）。縮排最多比上一項深一層（`indentTaskRow`）。
 *
 * 這裡都是純函式：輸入舊的 text、回傳新的 text。位置一律用行號（`TaskRow.line`）。
 */

export interface TaskRow {
  /** 行號（0 起算） */
  line: number;
  state: TaskState;
  /** 內容（行內 Markdown，不含清單與任務標記） */
  text: string;
  /** 第幾層（0 是最上層，子任務 1、2…） */
  depth: number;
}

const lines = (text: string) => (text ? text.replace(/\n+$/, "").split("\n") : []);
const join = (ls: string[]) => (ls.length ? ls.join("\n") + "\n" : "");
/** 一行只能有一項：換行換成空白 */
const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ");
/** 行首縮排的層數（兩個空白一層，Tab 算一層） */
const depthOf = (l: string) => Math.floor(/^[ \t]*/.exec(l)![0].replace(/\t/g, "  ").length / 2);
/** 把一行的縮排改成 d 層 */
const withDepth = (l: string, d: number) => "  ".repeat(Math.max(0, d)) + l.replace(/^[ \t]*/, "");
const taskAt = (ls: string[], line: number) => (ls[line] !== undefined ? lineTask(ls[line]) : null);

/** 卡片上的每一項（照順序） */
export function taskRows(text: string): TaskRow[] {
  const out: TaskRow[] = [];
  lines(text).forEach((l, i) => {
    const t = lineTask(l);
    if (t) out.push({ line: i, state: t.state, text: l.slice(t.prefix), depth: depthOf(l) });
  });
  return out;
}

/** 名稱寫在第一個任務前面的標題行（`## 名稱`） */
const TITLE = /^ {0,3}#{1,6}[ \t]+(.*?)[ \t#]*$/;
function titleLine(ls: string[]): number {
  for (let i = 0; i < ls.length; i++) {
    if (lineTask(ls[i])) return -1;
    if (TITLE.test(ls[i])) return i;
  }
  return -1;
}

/** 小組件的名稱（沒有取名是空字串，畫面上顯示「Tasks」） */
export function taskTitle(text: string): string {
  const ls = lines(text);
  const i = titleLine(ls);
  return i < 0 ? "" : TITLE.exec(ls[i])![1].trim();
}

/** 改名：寫成最上面的 `## 名稱`；空的就拿掉標題行 */
export function setTaskTitle(text: string, title: string): string {
  const ls = lines(text);
  const i = titleLine(ls);
  const t = oneLine(title).trim();
  if (i >= 0) {
    if (t) ls[i] = `## ${t}`;
    else ls.splice(i, 1);
  } else if (t) ls.unshift(`## ${t}`);
  return join(ls);
}

/** 完成幾項／共幾項（子任務也算；取消的、還沒打字的空項目不算） */
export function taskProgress(text: string): { done: number; total: number } {
  const rows = taskRows(text).filter((r) => r.state !== "cancelled" && r.state !== "event" && r.text.trim());
  return { done: rows.filter((r) => r.state === "done").length, total: rows.length };
}

/** 第 line 行的子任務的最後一行（沒有子任務就是 line 自己） */
function subtreeEnd(ls: string[], line: number): number {
  const d = depthOf(ls[line]);
  let end = line;
  for (let i = line + 1; i < ls.length; i++) {
    if (!lineTask(ls[i])) continue;
    if (depthOf(ls[i]) <= d) break;
    end = i;
  }
  return end;
}

/** 一項和它所有子任務的行號 */
export function subtree(text: string, line: number): number[] {
  const ls = lines(text);
  if (!taskAt(ls, line)) return [];
  const out: number[] = [];
  for (let i = line; i <= subtreeEnd(ls, line); i++) if (lineTask(ls[i])) out.push(i);
  return out;
}

/**
 * 新增一項：after 是行號（接在那一行後面、層數一樣；那一項有子任務時變成它的第一個子任務），
 * 沒有就加在最後（最上層）。回傳新的 text 與那一項的行號。
 */
export function addTaskRow(text: string, item = "", after?: number): { text: string; line: number } {
  const ls = lines(text);
  const inside = after !== undefined && after >= 0 && after < ls.length;
  const at = inside ? after + 1 : ls.length;
  const depth = !inside ? 0 : depthOf(ls[after]) + (taskAt(ls, after) && subtreeEnd(ls, after) > after ? 1 : 0);
  ls.splice(at, 0, withDepth("- [ ] " + oneLine(item).trim(), depth));
  return { text: join(ls), line: at };
}

/**
 * 縮排（1：變成上一項的子任務）或凸排（-1），它的子任務跟著一起移。
 * 縮排最多比上一項深一層，最上層不能再凸排；不能改就原樣回傳。
 */
export function indentTaskRow(text: string, line: number, delta: 1 | -1): string {
  const ls = lines(text);
  if (!taskAt(ls, line)) return text;
  const d = depthOf(ls[line]);
  if (delta < 0 && d === 0) return text;
  if (delta > 0) {
    let prev = line - 1;
    while (prev >= 0 && !lineTask(ls[prev])) prev--;
    if (prev < 0 || d > depthOf(ls[prev])) return text;
  }
  const end = subtreeEnd(ls, line);
  for (let i = line; i <= end; i++) if (lineTask(ls[i])) ls[i] = withDepth(ls[i], depthOf(ls[i]) + delta);
  return join(ls);
}

/**
 * 拖曳：把第 line 行（連子任務）搬到 slot 這一行前面（slot 是原本 text 的行號，等於行數就是最後），
 * 變成第 depth 層。slot 在它自己的子任務範圍裡就不動。
 */
export function moveTaskRow(text: string, line: number, slot: number, depth: number): string {
  const ls = lines(text);
  if (!taskAt(ls, line)) return text;
  const end = subtreeEnd(ls, line);
  if (slot > line && slot <= end) return text;
  const { min, max } = dropDepths(text, line, slot);
  const shift = Math.min(max, Math.max(min, depth)) - depthOf(ls[line]);
  const moved = ls.slice(line, end + 1).map((l) => (lineTask(l) ? withDepth(l, depthOf(l) + shift) : l));
  const rest = [...ls.slice(0, line), ...ls.slice(end + 1)];
  const at = slot > end ? slot - moved.length : slot;
  rest.splice(at, 0, ...moved);
  const out = join(rest);
  return out === join(ls) ? text : out;
}

/** 搬到 slot 前面時可以放的層數：最多比前一項深一層，最少讓後一項還是合法的子任務 */
export function dropDepths(text: string, line: number, slot: number): { min: number; max: number } {
  const ls = lines(text);
  const end = taskAt(ls, line) ? subtreeEnd(ls, line) : line;
  const skip = (i: number) => (i >= line && i <= end) || !lineTask(ls[i]);
  let prev = slot - 1;
  while (prev >= 0 && skip(prev)) prev--;
  let next = slot;
  while (next < ls.length && skip(next)) next++;
  const max = prev >= 0 ? depthOf(ls[prev]) + 1 : 0;
  const min = next < ls.length ? Math.max(0, depthOf(ls[next]) - 1) : 0;
  return { min: Math.min(min, max), max };
}

/** 改一項的內容（標記與縮排不動） */
export function setTaskRowText(text: string, line: number, value: string): string {
  const ls = lines(text);
  const t = taskAt(ls, line);
  if (!t) return text;
  ls[line] = ls[line].slice(0, t.prefix) + oneLine(value);
  return join(ls);
}

/** 打勾／取消打勾；打勾時還沒做的子任務一起打勾（取消打勾不動子任務） */
export function toggleTaskRow(text: string, line: number): string {
  const ls = lines(text);
  const t = taskAt(ls, line);
  if (!t) return text;
  const next = cycleState(t.state);
  const rows = next === "done" ? subtree(text, line) : [line];
  for (const i of rows) {
    if (i === line) ls[i] = setLineTask(ls[i], next);
    else if (lineTask(ls[i])?.state === "open") ls[i] = setLineTask(ls[i], "done");
  }
  return join(ls);
}

/** 拿掉一些行；它們的子任務往上提一層（接到原本的上一層） */
function removeLines(ls: string[], drop: Set<number>): string[] {
  const lift = new Map<number, number>();
  for (const line of drop) {
    for (let i = line + 1; i <= subtreeEnd(ls, line); i++) lift.set(i, (lift.get(i) ?? 0) + 1);
  }
  return ls.flatMap((l, i) => (drop.has(i) ? [] : lift.has(i) && lineTask(l) ? [withDepth(l, depthOf(l) - lift.get(i)!)] : [l]));
}

/** 刪掉一項（它的子任務留著，往上提一層） */
export function removeTaskRow(text: string, line: number): string {
  const ls = lines(text);
  if (!taskAt(ls, line)) return text;
  return join(removeLines(ls, new Set([line])));
}

/** 拿掉所有已完成的項目（還沒做完的子任務留著，往上提） */
export function clearDoneRows(text: string): string {
  const ls = lines(text);
  return join(removeLines(ls, new Set(ls.flatMap((l, i) => (lineTask(l)?.state === "done" ? [i] : [])))));
}
