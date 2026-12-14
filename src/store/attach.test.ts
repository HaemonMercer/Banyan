// 文獻的附件（spec「文獻的附件」）
import { describe, expect, it } from "vitest";
import { P, REFS_BOARD, REFS_DB } from "../refs/ids";
import { valueOf } from "./database";
import { Store } from "./doc";
import { addMedia, deleteMedia, mediaUses } from "./media";
import * as A from "./actions";
import * as R from "./refs";

const PDF = "a".repeat(64);
const ZIP = "b".repeat(64);
const IMG = "c".repeat(64);
const pdf = { id: PDF, kind: "pdf" as const, name: "wang2020.pdf", mime: "application/pdf", size: 10, w: 0, h: 0, createdAt: 1, createdBy: "" };
const zip = { id: ZIP, kind: "file" as const, name: "補充資料", mime: "application/zip", size: 10, w: 0, h: 0, createdAt: 1, createdBy: "" };
const img = { id: IMG, kind: "image" as const, name: "圖", mime: "image/png", size: 10, w: 10, h: 10, createdAt: 1, createdBy: "" };

function setup() {
  const s = new Store();
  [pdf, zip, img].forEach((m) => addMedia(s, m));
  const [a, b] = R.addRefs(s, [{ csl: { type: "book", title: "A" } }, { csl: { type: "book", title: "B" } }]);
  s.undo.stopCapturing();
  return { s, a, b };
}

const attachProp = (s: Store) => {
  const db = s.getSnapshot().items[REFS_BOARD][REFS_DB];
  if (db.type !== "database") throw new Error("no db");
  return db.props.find((p) => p.id === P.attach)!;
};

describe("文獻的附件", () => {
  it("附上、不重複、調順序、移除；可以復原", () => {
    const { s, a } = setup();
    expect(R.addAttachments(s, a, [ZIP, PDF])).toBe(2);
    expect(R.addAttachments(s, a, [PDF])).toBe(0);
    expect(s.getSnapshot().cards[a].attach).toEqual([ZIP, PDF]);
    expect(s.getSnapshot().cards[a].attachPdf).toBe(true);
    s.undo.stopCapturing();
    R.moveAttachment(s, a, PDF, 0);
    expect(s.getSnapshot().cards[a].attach).toEqual([PDF, ZIP]);
    R.moveAttachment(s, a, PDF, 2);
    expect(s.getSnapshot().cards[a].attach).toEqual([ZIP, PDF]);
    s.undo.stopCapturing();
    R.removeAttachment(s, a, ZIP);
    R.removeAttachment(s, a, PDF);
    expect(s.getSnapshot().cards[a].attach).toBeUndefined();
    // 媒體還在
    expect(s.getSnapshot().media[PDF]).toBeTruthy();
    s.undo.undo();
    expect(s.getSnapshot().cards[a].attach).toEqual([ZIP, PDF]);
  });

  it("一般卡片不能附", () => {
    const s = new Store();
    addMedia(s, pdf);
    const c = A.createCard(s, "# 卡片");
    expect(R.addAttachments(s, c, [PDF])).toBe(0);
  });

  it("用在：算進文獻；附件屬性的值（有 PDF、有附件）跟著媒體變", () => {
    const { s, a, b } = setup();
    R.addAttachments(s, a, [PDF]);
    R.addAttachments(s, b, [ZIP, PDF]);
    expect(mediaUses(s).get(PDF)).toEqual([
      { kind: "ref", cardId: a },
      { kind: "ref", cardId: b },
    ]);
    const p = attachProp(s);
    expect(valueOf(s.getSnapshot().cards[a], p)).toBe("pdf");
    deleteMedia(s, [PDF]);
    // 媒體刪了：這篇的附件還在（顯示「已刪除」），但不再算「有 PDF」
    expect(s.getSnapshot().cards[a].attach).toEqual([PDF]);
    expect(valueOf(s.getSnapshot().cards[a], p)).toBe("some");
    expect(valueOf(s.getSnapshot().cards[b], p)).toBe("some");
    const c = R.addRefs(s, [{ csl: { type: "book", title: "C" } }])[0];
    expect(valueOf(s.getSnapshot().cards[c], p)).toBeUndefined();
  });

  it("移出文獻庫拿掉附件清單；合併時附件合在一起", () => {
    const { s, a, b } = setup();
    R.addAttachments(s, a, [PDF, ZIP]);
    R.addAttachments(s, b, [IMG, PDF]);
    R.mergeRefs(s, a, b, []);
    expect(s.getSnapshot().cards[a].attach).toEqual([PDF, ZIP, IMG]);
    R.unmakeRefs(s, [a]);
    expect(s.getSnapshot().cards[a].attach).toBeUndefined();
    expect(mediaUses(s).get(PDF)).toBeUndefined();
    s.undo.undo();
    expect(s.getSnapshot().cards[a].attach).toEqual([PDF, ZIP, IMG]);
  });
});
