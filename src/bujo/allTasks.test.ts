import { describe, expect, it } from "vitest";
import { archiveWidget, editWidget, gatherWidgets, widgetDoc } from "./allTasks";
import { addNote, addTaskCard, emptyBoard, parseBoard, serializeBoard } from "../desk/board";
import { emptyFile, parseFile, serializeFile } from "../desk/file";
import { setTaskTitle, toggleTaskRow } from "../desk/taskCard";
import { addCard, starterTasks } from "../desk/tasks";

const boardJson = (text: string) => {
  const { board, id } = addTaskCard(addNote(emptyBoard(), 0, 0, "- [ ] not a widget").board, 0, 0, text);
  return { json: serializeBoard(board), board, id };
};

describe("Tasks 視窗：所有白板上的 Task 小組件", () => {
  it("只收 Task 小組件，一個一組；日記、頁面、看板、便利貼裡的待辦不算", () => {
    const day = boardJson("## Errands\n- [ ] milk\n- [ ] \n");
    const desk = boardJson("- [x] ship\n");
    const kanban = starterTasks();
    const { board: tasks } = addCard(kanban, kanban.lists[0].id, "kanban card");
    const file = serializeFile({ ...emptyFile(), board: desk.board, tasks });
    const ws = gatherWidgets({ desks: { Plan: file }, dayBoards: { "2026-11-26": day.json } });
    expect(ws.map((w) => [w.origin.kind, w.title, w.rows.map((r) => r.text)])).toEqual([
      ["dayboard", "Errands", ["milk"]],
      ["board", "", ["ship"]],
    ]);
    expect(widgetDoc(ws[0].origin)).toEqual({ store: "dayBoards", key: "2026-11-26" });
    expect(widgetDoc(ws[1].origin)).toEqual({ store: "desks", key: "Plan" });
  });

  it("改名、打勾寫回那張白板", () => {
    const day = boardJson("- [ ] a\n");
    const [w] = gatherWidgets({ dayBoards: { d: day.json } });
    const renamed = editWidget(day.json, w.origin, (t) => setTaskTitle(t, "Groceries"));
    const card = parseBoard(renamed).cards.find((c) => c.id === day.id)!;
    expect(card.text).toBe("## Groceries\n- [ ] a\n");
    const checked = editWidget(renamed, w.origin, (t) => toggleTaskRow(t, 1));
    expect(parseBoard(checked).cards.find((c) => c.id === day.id)!.text).toBe("## Groceries\n- [x] a\n");

    const desk = boardJson("- [ ] b\n");
    const file = serializeFile({ ...emptyFile(), board: desk.board });
    const [d] = gatherWidgets({ desks: { F: file } });
    const out = editWidget(file, d.origin, (t) => setTaskTitle(t, "Launch"));
    expect(parseFile(out).board.cards.find((c) => c.id === desk.id)!.text).toBe("## Launch\n- [ ] b\n");
    expect(editWidget(file, { kind: "board", file: "F", card: "missing" }, (t) => t + "x")).toBe(file);
  });

  it("封存：記在 ref 上，存讀不變，可以取消封存", () => {
    const day = boardJson("- [ ] a\n");
    const [w] = gatherWidgets({ dayBoards: { d: day.json } });
    expect(w.archived).toBe(false);
    const on = archiveWidget(day.json, w.origin, true);
    expect(parseBoard(on).cards.find((c) => c.id === day.id)!.ref).toEqual({ kind: "task", archived: true });
    expect(gatherWidgets({ dayBoards: { d: on } })[0].archived).toBe(true);
    // 已經封存再封存不變
    expect(archiveWidget(on, w.origin, true)).toBe(on);
    const off = archiveWidget(on, w.origin, false);
    expect(parseBoard(off).cards.find((c) => c.id === day.id)!.ref).toEqual({ kind: "task" });

    const desk = boardJson("- [ ] b\n");
    const file = serializeFile({ ...emptyFile(), board: desk.board });
    const [d] = gatherWidgets({ desks: { F: file } });
    const out = archiveWidget(file, d.origin, true);
    expect(gatherWidgets({ desks: { F: out } })[0].archived).toBe(true);
  });
});
