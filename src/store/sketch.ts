// 互動畫布的修改操作（spec「互動畫布」）。程式是 Y.Text：好幾個人可以一起改。
import * as Y from "yjs";
import { itemsOf, updateItem } from "./actions";
import type { Store } from "./doc";
import type { SketchItem } from "./model";

const codeText = (s: Store, boardId: string, id: string): Y.Text | null => {
  const v = itemsOf(s, boardId)?.get(id)?.get("code");
  return v instanceof Y.Text ? v : null;
};

/** 換掉程式裡的一段 */
export function editSketch(s: Store, boardId: string, id: string, e: { from: number; to: number; text: string }) {
  const t = codeText(s, boardId, id);
  if (!t || t.toString().slice(e.from, e.to) === e.text) return;
  s.transact(() => {
    t.delete(e.from, e.to - e.from);
    t.insert(e.from, e.text);
  });
}

/** 換成另一個範本：程式和引擎都換，位置、大小、背景不變 */
export function swapSketch(s: Store, boardId: string, id: string, t: Pick<SketchItem, "engine" | "code" | "name" | "from">) {
  s.transact(() => {
    const { code, ...rest } = t;
    updateItem(s, boardId, id, rest);
    const y = codeText(s, boardId, id);
    if (!y) return;
    y.delete(0, y.length);
    y.insert(0, code);
  });
}
