import { expect, it } from "vitest";
import * as Y from "yjs";
import * as A from "./actions";
import { Store } from "./doc";
import type { SketchItem } from "./model";
import { editSketch, swapSketch } from "./sketch";
import { decodeItem, encodeItem } from "./versions";

function make() {
  const doc = new Y.Doc();
  const s = new Store(doc);
  const b = A.createBoard(s, "板");
  const { id } = A.addItem(s, b, { type: "sketch", engine: "p5", name: "粒子", code: "let a = 1 // 0~9", from: "x", x: 0, y: 0, w: 480, h: 320 });
  s.undo.stopCapturing();
  const of = (i = id, board = b) => s.getSnapshot().items[board][i] as SketchItem;
  return { doc, s, b, id, of };
}

it("改程式會更新快照，可以復原", () => {
  const { s, b, id, of } = make();
  editSketch(s, b, id, { from: 8, to: 9, text: "5" });
  expect(of().code).toBe("let a = 5 // 0~9");
  s.undo.undo();
  expect(of().code).toBe("let a = 1 // 0~9");
});

it("兩個人改不同的地方會合在一起", () => {
  const { doc, s, b, id, of } = make();
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  const s2 = new Store(other);
  editSketch(s, b, id, { from: 8, to: 9, text: "5" });
  editSketch(s2, b, id, { from: 15, to: 16, text: "20" });
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
  expect(of().code).toBe("let a = 5 // 0~20");
});

it("複製貼上各改各的；換範本保留位置", () => {
  const { s, b, of } = make();
  const [copy] = A.paste(s, b, { sourceBoard: b, items: [of()] }, 10, 10);
  editSketch(s, b, copy, { from: 8, to: 9, text: "7" });
  expect([of().code, of(copy).code]).toEqual(["let a = 1 // 0~9", "let a = 7 // 0~9"]);
  swapSketch(s, b, copy, { engine: "three", code: "新的", name: "星空", from: "stars" });
  expect(of(copy)).toMatchObject({ engine: "three", code: "新的", name: "星空", w: 480, x: 10 });
});

it("歷史放回去之後還能一起編輯", () => {
  const { s, b, id, of } = make();
  const items = A.itemsOf(s, b)!;
  const data = JSON.parse(JSON.stringify(encodeItem(items.get(id)!)));
  s.transact(() => items.set("back", decodeItem(data)));
  expect(items.get("back")!.get("code")).toBeInstanceOf(Y.Text);
  editSketch(s, b, "back", { from: 8, to: 9, text: "3" });
  expect(of("back").code).toBe("let a = 3 // 0~9");
});
