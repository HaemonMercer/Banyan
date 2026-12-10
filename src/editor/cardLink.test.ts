import { describe, expect, it } from "vitest";
import * as A from "../store/actions";
import { Store } from "../store/doc";
import { cardChoices } from "./cardLinkUi";
import { fragmentToMarkdown, writeFragment } from "./markdown";

const text = (t: string) => ({ type: "text", text: t });
const link = (id: string) => ({ type: "cardLink", attrs: { id } });
const p = (...content: object[]) => ({ type: "paragraph", content });
const h = (...content: object[]) => ({ type: "heading", attrs: { level: 1 }, content });
const write = (s: Store, id: string, ...content: object[]) =>
  s.transact(() => writeFragment(A.cardBody(s, id)!, { type: "doc", content }));

describe("雙向連結", () => {
  it("名字跟著對方改；摘要、搜尋、Markdown 都看得到名字", () => {
    const s = new Store();
    const a = A.createNamedCard(s, "拖延 *定義*");
    const b = A.createCard(s);
    write(s, b, h(text("研究問題")), p(text("延續 "), link(a), text("。")));
    expect(s.getSnapshot().cards[a].name).toBe("拖延 *定義*");
    expect(s.getSnapshot().cards[b].rest).toBe("延續 拖延 *定義*。");
    A.setCardBody(s, a, "# 新名字");
    expect(s.getSnapshot().cards[b].body).toContain("延續 新名字。");
    expect(fragmentToMarkdown(A.cardBody(s, b)!)).toContain("延續 @新名字。");
  });

  it("反向連結：來源與提到的那一段；改掉連結就消失", () => {
    const s = new Store();
    const a = A.createNamedCard(s, "拖延");
    const b = A.createCard(s);
    write(s, b, h(text("研究問題")), p(text("無關")), { type: "bulletList", content: [{ type: "listItem", content: [p(text("見 "), link(a))] }] }, p(link(a)));
    const board = A.createBoard(s, "論文");
    const t = A.addItem(s, board, { type: "text", text: "x", x: 0, y: 0, w: 100, h: null }).id;
    s.transact(() => writeFragment(A.textDoc(s, board, t)!, { type: "doc", content: [p(text("先讀 "), link(a))] }));
    const got = A.backlinksOf(s, a);
    expect(got).toHaveLength(2);
    expect(got).toContainEqual(expect.objectContaining({ id: b, boardId: null, text: "見 拖延" }));
    expect(got).toContainEqual(expect.objectContaining({ id: t, boardId: board, text: "先讀 拖延" }));
    A.setCardBody(s, b, "# 研究問題");
    expect(A.backlinksOf(s, a).map((l) => l.id)).toEqual([t]);
    expect(A.backlinksOf(s, b)).toEqual([]);
  });

  it("對方被刪除時顯示已刪除，復原後恢復", () => {
    const s = new Store();
    const a = A.createNamedCard(s, "拖延");
    const b = A.createCard(s);
    write(s, b, p(link(a)));
    s.undo.stopCapturing();
    A.deleteCard(s, a);
    expect(s.getSnapshot().cards[b].name).toBe("已刪除的卡片");
    s.undo.undo();
    expect(s.getSnapshot().cards[b].name).toBe("拖延");
  });

  it("名字裡互相連到對方不會無限循環", () => {
    const s = new Store();
    const a = A.createCard(s);
    const b = A.createCard(s);
    write(s, a, h(text("甲 "), link(b)));
    write(s, b, h(text("乙 "), link(a)));
    expect(s.getSnapshot().cards[a].name).toBe("甲 乙");
    expect(s.getSnapshot().cards[b].name).toBe("乙 甲");
  });

  it("@ 選單：最近的、篩選排序、新增", () => {
    const cards = [
      { id: "1", name: "為什麼拖延", updatedAt: 3 },
      { id: "2", name: "拖延", updatedAt: 1 },
      { id: "3", name: "拖延的定義", updatedAt: 2 },
      { id: "4", name: "", updatedAt: 9 },
      { id: "5", name: "自己", updatedAt: 8 },
    ];
    const show = (q: string) => cardChoices(cards, "5", q).map((c) => (c.kind === "new" ? `+${c.name}` : c.id));
    expect(show("")).toEqual(["1", "3", "2"]);
    expect(show("拖延")).toEqual(["3", "2", "1"]);
    expect(show("定義")).toEqual(["3", "+定義"]);
    expect(show("自己")).toEqual([]);
  });
});
