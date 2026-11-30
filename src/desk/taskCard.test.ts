import { describe, expect, it } from "vitest";
import { addTaskRow, clearDoneRows, dropDepths, indentTaskRow, moveTaskRow, removeTaskRow, subtree, setTaskRowText, setTaskTitle, taskProgress, taskRows, taskTitle, toggleTaskRow } from "./taskCard";
import { addTaskCard, boardData, emptyBoard, parseBoard, serializeBoard } from "./board";

describe("Task 小組件", () => {
  it("新增、改內容、打勾、刪除都以行為單位", () => {
    let t = addTaskRow("", "Buy milk").text;
    expect(t).toBe("- [ ] Buy milk\n");
    t = addTaskRow(t, "Call mom").text;
    expect(taskRows(t).map((r) => r.text)).toEqual(["Buy milk", "Call mom"]);
    t = toggleTaskRow(t, 0);
    expect(t).toBe("- [x] Buy milk\n- [ ] Call mom\n");
    expect(taskProgress(t)).toEqual({ done: 1, total: 2 });
    t = setTaskRowText(t, 1, "Call\nDad");
    expect(t).toBe("- [x] Buy milk\n- [ ] Call Dad\n");
    t = toggleTaskRow(t, 0);
    expect(taskRows(t)[0].state).toBe("open");
    expect(removeTaskRow(t, 0)).toBe("- [ ] Call Dad\n");
  });

  it("接在某一項後面", () => {
    const t = "- [ ] a\n- [ ] c\n";
    const res = addTaskRow(t, "b", 0);
    expect(res).toEqual({ text: "- [ ] a\n- [ ] b\n- [ ] c\n", line: 1 });
  });

  it("不是任務的行留著，畫面上不顯示", () => {
    const t = "Groceries\n- [ ] eggs\n- {x} done\n";
    expect(taskRows(t)).toEqual([
      { line: 1, state: "open", text: "eggs", depth: 0 },
      { line: 2, state: "done", text: "done", depth: 0 },
    ]);
    expect(removeTaskRow(t, 0)).toBe(t);
    expect(clearDoneRows(t)).toBe("Groceries\n- [ ] eggs\n");
  });

  it("名稱是最上面的標題行", () => {
    expect(taskTitle("- [ ] a\n")).toBe("");
    let t = setTaskTitle("- [ ] a\n", "Groceries");
    expect(t).toBe("## Groceries\n- [ ] a\n");
    expect(taskTitle(t)).toBe("Groceries");
    t = setTaskTitle(t, "Shop\nnow");
    expect(t).toBe("## Shop now\n- [ ] a\n");
    expect(taskRows(t)).toEqual([{ line: 1, state: "open", text: "a", depth: 0 }]);
    expect(setTaskTitle(t, "  ")).toBe("- [ ] a\n");
    // 任務後面的標題不算名稱
    expect(taskTitle("- [ ] a\n## Later\n")).toBe("");
    expect(setTaskTitle("", "New")).toBe("## New\n");
  });

  it("子任務：縮排、凸排、跟著父項目", () => {
    let t = "- [ ] a\n- [ ] b\n- [ ] c\n";
    // 第一項不能縮排
    expect(indentTaskRow(t, 0, 1)).toBe(t);
    t = indentTaskRow(t, 1, 1);
    expect(t).toBe("- [ ] a\n  - [ ] b\n- [ ] c\n");
    // 最多比上一項深一層
    expect(indentTaskRow(t, 1, 1)).toBe(t);
    t = indentTaskRow(t, 2, 1);
    t = indentTaskRow(t, 2, 1);
    expect(t).toBe("- [ ] a\n  - [ ] b\n    - [ ] c\n");
    expect(taskRows(t).map((r) => r.depth)).toEqual([0, 1, 2]);
    expect(subtree(t, 0)).toEqual([0, 1, 2]);
    expect(subtree(t, 1)).toEqual([1, 2]);
    // 凸排時子任務一起移
    expect(indentTaskRow(t, 1, -1)).toBe("- [ ] a\n- [ ] b\n  - [ ] c\n");
    expect(indentTaskRow(t, 0, -1)).toBe(t);
  });

  it("子任務：新增、打勾、刪除", () => {
    const t = "- [ ] a\n  - [ ] b\n- [ ] c\n";
    // 接在有子任務的項目後面＝第一個子任務；接在子任務後面＝同一層
    expect(addTaskRow(t, "x", 0)).toEqual({ text: "- [ ] a\n  - [ ] x\n  - [ ] b\n- [ ] c\n", line: 1 });
    expect(addTaskRow(t, "x", 1).text).toBe("- [ ] a\n  - [ ] b\n  - [ ] x\n- [ ] c\n");
    expect(addTaskRow(t, "x").text).toBe(t + "- [ ] x\n");
    // 打勾連子任務一起；取消打勾不動子任務
    const done = toggleTaskRow(t, 0);
    expect(done).toBe("- [x] a\n  - [x] b\n- [ ] c\n");
    expect(toggleTaskRow(done, 0)).toBe("- [ ] a\n  - [x] b\n- [ ] c\n");
    expect(toggleTaskRow(t, 1)).toBe("- [ ] a\n  - [x] b\n- [ ] c\n");
    // 刪掉父項目，子任務往上提
    expect(removeTaskRow(t, 0)).toBe("- [ ] b\n- [ ] c\n");
    expect(clearDoneRows("- [x] a\n  - [ ] b\n    - [ ] d\n- [ ] c\n")).toBe("- [ ] b\n  - [ ] d\n- [ ] c\n");
    expect(taskProgress(t)).toEqual({ done: 0, total: 3 });
  });

  it("拖曳：搬到別的位置、變成子任務", () => {
    const t = "## L\n- [ ] a\n- [ ] b\n  - [ ] b1\n- [ ] c\n";
    // c 拖到 a 下面當子任務
    expect(moveTaskRow(t, 4, 2, 1)).toBe("## L\n- [ ] a\n  - [ ] c\n- [ ] b\n  - [ ] b1\n");
    // b 連子任務拖到最後、變成 c 的子任務
    expect(moveTaskRow(t, 2, 5, 1)).toBe("## L\n- [ ] a\n- [ ] c\n  - [ ] b\n    - [ ] b1\n");
    // 層數超過範圍就夾住：拖到第一項前面只能是最上層
    expect(moveTaskRow(t, 4, 1, 3)).toBe("## L\n- [ ] c\n- [ ] a\n- [ ] b\n  - [ ] b1\n");
    // 放在自己的子任務裡、原地不動
    expect(moveTaskRow(t, 2, 3, 1)).toBe(t);
    expect(moveTaskRow(t, 2, 2, 0)).toBe(t);
    // 原地改層數：b 變成 a 的子任務
    expect(moveTaskRow(t, 2, 2, 1)).toBe("## L\n- [ ] a\n  - [ ] b\n    - [ ] b1\n- [ ] c\n");
    // b1 前面：後一項是 b1（第 1 層）時最少第 0 層、最多第 1 層
    expect(dropDepths(t, 4, 3)).toEqual({ min: 0, max: 1 });
  });

  it("白板存讀：內容留在 text", () => {
    const { board } = addTaskCard(emptyBoard(), 10, 20, "- [ ] x\n");
    const back = parseBoard(serializeBoard(board));
    expect(back.cards[0].ref).toEqual({ kind: "task" });
    expect(back.cards[0].text).toBe("- [ ] x\n");
    expect(boardData(back).cards[0]).toMatchObject({ ref: { kind: "task" }, text: "- [ ] x\n" });
  });
});
