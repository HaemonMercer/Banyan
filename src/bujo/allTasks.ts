import { parseBoard, readingOrder, serializeBoard, taskRef, updateCard, type Board, type Card } from "../desk/board";
import { parseFile, serializeFile } from "../desk/file";
import { taskRows, taskTitle, type TaskRow } from "../desk/taskCard";
import type { TaskState } from "./tasks";

/**
 * 頂端列月曆旁的 Tasks 視窗：列出所有白板（Desk 檔案的白板與每天的白板）上的 Task 小組件
 * （`CardRef` 的 `task`，`desk/taskCard.ts`），一個小組件一組。日記、頁面、Tasks 看板的任務不列；
 * 封存的小組件（`ref.archived`）平常不列，視窗最下面的「Archived」打開才列出來（可以取消封存）。
 *
 * 改內容一律經過 `editWidget`：拿那份資料目前的內容、改那張卡片的 text、回傳改好的內容
 * （交給那一組 `Docs.modify`，`widgetDoc` 說是哪一組的哪一份）。
 */

/** 小組件在哪裡 */
export type WidgetOrigin =
  /** Desk 檔案白板上的 */
  | { kind: "board"; file: string; card: string }
  /** 某天白板上的 */
  | { kind: "dayboard"; date: string; card: string };

export interface TaskWidget {
  /** 畫面用的唯一鍵 */
  key: string;
  origin: WidgetOrigin;
  /** 名稱（沒有取名是空字串） */
  title: string;
  /** 卡片的 text（改的時候用最新的，這裡只是畫面用） */
  text: string;
  /** 每一項（不含還沒打字的空項目） */
  rows: TaskRow[];
  /** 封存了 */
  archived: boolean;
}

export type WidgetStore = "desks" | "dayBoards";
export const widgetDoc = (o: WidgetOrigin): { store: WidgetStore; key: string } =>
  o.kind === "dayboard" ? { store: "dayBoards", key: o.date } : { store: "desks", key: o.file };

function fromBoard(out: TaskWidget[], b: Board, origin: (card: string) => WidgetOrigin) {
  for (const c of readingOrder(b.cards)) {
    if (c.ref.kind !== "task") continue;
    const o = origin(c.id);
    out.push({
      key: o.kind === "dayboard" ? `dayboard:${o.date}:${c.id}` : `board:${o.file}:${c.id}`,
      origin: o,
      title: taskTitle(c.text),
      text: c.text,
      rows: taskRows(c.text).filter((r) => r.text.trim()),
      archived: c.ref.archived === true,
    });
  }
}

/** 所有的 Task 小組件（含封存的，`archived`）：每天的白板新的日子在前，Desk 檔案照名稱；同一張白板照閱讀順序。 */
export function gatherWidgets(src: { desks?: Record<string, string>; dayBoards?: Record<string, string> }): TaskWidget[] {
  const out: TaskWidget[] = [];
  const sorted = (r: Record<string, string> | undefined, desc = false) =>
    Object.entries(r ?? {}).sort(([a], [b]) => (desc ? b.localeCompare(a) : a.localeCompare(b)));
  for (const [date, json] of sorted(src.dayBoards, true)) {
    if (json.includes('"task"')) fromBoard(out, parseBoard(json), (card) => ({ kind: "dayboard", date, card }));
  }
  for (const [file, json] of sorted(src.desks)) {
    if (json.includes('"task"')) fromBoard(out, parseFile(json).board, (card) => ({ kind: "board", file, card }));
  }
  return out;
}

/** 還沒做完的（未完成、已排程） */
export const isPending = (r: { state: TaskState }) => r.state === "open" || r.state === "scheduled";

/**
 * 改一個小組件：content 是那份資料（`widgetDoc`）目前的內容，fn 拿卡片目前的 text 回傳新的；
 * 回傳改好的內容（找不到那張卡片或沒變就原樣）。
 */
export function editWidget(content: string, o: WidgetOrigin, fn: (text: string) => string): string {
  return patchWidget(content, o, (c) => {
    const text = fn(c.text);
    return text === c.text ? null : { text };
  });
}

/** 封存／取消封存一個小組件（回傳改好的內容） */
export function archiveWidget(content: string, o: WidgetOrigin, archived: boolean): string {
  return patchWidget(content, o, (c) => (c.ref.kind === "task" && !!c.ref.archived !== archived ? { ref: taskRef(archived) } : null));
}

function patchWidget(content: string, o: WidgetOrigin, fn: (c: Card) => Partial<Omit<Card, "id">> | null): string {
  const edit = (b: Board): Board | null => {
    const c = b.cards.find((x) => x.id === o.card);
    if (c?.ref.kind !== "task") return null;
    const p = fn(c);
    return p ? updateCard(b, c.id, p) : null;
  };
  if (o.kind === "dayboard") {
    const b = edit(parseBoard(content || "{}"));
    return b ? serializeBoard(b) : content;
  }
  const f = parseFile(content);
  const b = edit(f.board);
  return b ? serializeFile({ ...f, board: b }) : content;
}

