import { describe, expect, it } from "vitest";
import { animsOf, clearAnims, cueName, entriesOf, moveAnim, nameOf, noteOf, setAnim, setTurn, spOf, stepsOf, tidy, turnOf } from "./anim";
import { removeAt } from "./arrange";
import { addShape, blankSlides, editShape, figure, fillText, shapesOf, SlideFile, type Slide } from "./file";
import { child, el, els, parseBit, withKids, writeXml, xmlText, type El } from "../xml";

const p = (t: string, lvl = 0) => el("a:p", {}, [lvl ? el("a:pPr", { lvl }) : null, el("a:r", {}, [el("a:t", {}, [t])])]);
/** 標題、三個重點（第二個底下還有一層）、一個方形 */
async function deck() {
  const f = await SlideFile.open(await blankSlides());
  let s: Slide = f.blank([...f.layouts.values()][1].part);
  const [t, b] = shapesOf(s.root);
  let root = editShape(s.root, t.id, (e) => fillText(e, [p("研究問題")]));
  root = editShape(root, b.id, (e) => fillText(e, [p("一"), p("二"), p("二之一", 1), p("三")]));
  root = addShape(root, figure({ x: 800, y: 300, w: 200, h: 100 }, "rect")).root;
  s = { ...s, root };
  const [title, body, box] = shapesOf(root).map((x) => spOf(x.e)!);
  return { f, s, title, body, box };
}
const order = (root: El) => els(root).map((k) => k.name);
const bare = (e: El): El => ({ name: e.name, attrs: e.attrs, kids: e.kids.map((k) => (typeof k === "string" ? k : bare(k))) });

describe("換頁", () => {
  it("寫成新舊兩種都看得懂的，放在對的位置；存檔重開一樣", async () => {
    const { f, s, box } = await deck();
    let root = setAnim(s.root, box, { effect: "fade" });
    root = setTurn(root, { kind: "push", ms: 600 });
    expect(order(root)).toEqual(["p:cSld", "p:clrMapOvr", "mc:AlternateContent", "p:timing"]);
    expect(xmlText(root)).toContain('p14:dur="600"><p:push/>');
    const again = await SlideFile.open(await f.save({ slides: [{ ...s, root }] }));
    expect(turnOf(again.deck.slides[0].root)).toEqual({ kind: "push", dir: "r", ms: 600 });
    expect(turnOf(setTurn(root, { kind: "wipe", ms: 600 })).dir).toBe("l");
    expect(order(setTurn(root, { kind: "none", ms: 600 }))).toEqual(["p:cSld", "p:clrMapOvr", "p:timing"]);
  });
  it("別的效果當成 other；自動換頁的設定留著", async () => {
    const { s } = await deck();
    const root = withKids(s.root, [...s.root.kids, parseBit('<p:transition spd="slow" advTm="3000"><p:blinds/></p:transition>')]);
    expect(turnOf(root)).toMatchObject({ kind: "other", ms: 1000 });
    expect(xmlText(setTurn(root, { kind: "fade", ms: 500 }))).toContain('spd="fast" advTm="3000"><p:fade/>');
    expect(xmlText(setTurn(root, { kind: "none", ms: 500 }))).toContain('<p:transition advTm="3000"/>');
  });
});

describe("出現", () => {
  it("四種效果寫了再讀都一樣", async () => {
    const { s, title, body, box } = await deck();
    let root = setAnim(s.root, title, { effect: "appear", when: "with" });
    root = setAnim(root, body, { effect: "wipe", when: "after", ms: 800 });
    root = setAnim(root, box, { effect: "fly", dir: "l" });
    const list = animsOf(parseBit(writeXml({ head: "", root: bare(root) }).replace(/^<\?xml.*\n/, "")))!;
    expect(list.map((a) => [a.sp, a.effect, a.dir, a.when, a.ms])).toEqual([[title, "appear", "b", "with", 0], [body, "wipe", "l", "after", 800], [box, "fly", "l", "click", 500]]);
    expect(stepsOf(list).map((x) => x.map((c) => c.at))).toEqual([[0, 0], [0]]);
    expect(xmlText(root)).toContain('evt="onBegin"');
    expect(xmlText(root)).toContain(`<p:bldP spid="${box}" grpId="0" animBg="1"/>`);
    // 效果和清單的組號要對得上
    expect(xmlText(root).match(/fill="hold" grpId="0" nodeType/g)).toHaveLength(3);
    const ids = [...xmlText(child(root, "p:timing")!).matchAll(/<p:cTn id="(\d+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("一點一點出來：下一層跟著上一層，字改了就跟著改", async () => {
    const { s, title, body } = await deck();
    let root = setAnim(s.root, body, { effect: "fade" });
    root = setAnim(root, body, { by: true });
    expect(animsOf(root)!.map((a) => [a.para, a.when])).toEqual([[0, "click"], [1, "click"], [2, "with"], [3, "click"]]);
    const [e] = entriesOf(animsOf(root)!);
    expect([nameOf(root, body), noteOf(e)]).toEqual(["研究問題的重點", "一點一點出來・3 下"]);
    expect([1, 2, 3].map((n) => cueName(root, animsOf(root)!, n))).toEqual(["第 1 個重點出現", "第 2 個重點出現", "第 3 個重點出現"]);
    const at = shapesOf(root)[1].id;
    const more = tidy(root, editShape(root, at, (x) => fillText(x, [p("一"), p("二"), p("三"), p("四"), p("五")])));
    expect(animsOf(more)!.map((a) => [a.para, a.when])).toEqual([0, 1, 2, 3, 4].map((n) => [n, "click"]));
    expect(nameOf(root, title)).toBe("研究問題");
    expect(animsOf(setAnim(root, body, { by: false }))).toHaveLength(1);
  });
  it("換順序、拿掉、刪掉物件", async () => {
    const { s, title, body, box } = await deck();
    let root = [title, body, box].reduce((r, sp) => setAnim(r, sp, { effect: "fade" }), s.root);
    root = moveAnim(root, 2, 0);
    expect(animsOf(root)!.map((a) => a.sp)).toEqual([box, title, body]);
    const gone = tidy(root, removeAt(root, [shapesOf(root)[2].id]));
    expect(animsOf(gone)!.map((a) => a.sp)).toEqual([title, body]);
    expect(animsOf(setAnim(gone, title, { effect: null }))!.map((a) => a.sp)).toEqual([body]);
    expect(order(clearAnims(root))).toEqual(["p:cSld", "p:clrMapOvr"]);
  });
  it("看不懂的：整張當成不認得；刪掉物件時只拿掉它的", async () => {
    const { s, title, box } = await deck();
    const root = [title, box].reduce((r, sp) => setAnim(r, sp, { effect: "fade" }), s.root);
    const odd = parseBit(xmlText(root).replace('presetID="10"', 'presetID="26"'));
    expect(animsOf(odd)).toBeNull();
    const gone = tidy(odd, removeAt(odd, [shapesOf(odd)[2].id]));
    const left = xmlText(child(gone, "p:timing")!);
    expect(left).toContain(`spid="${title}"`);
    expect(left).not.toContain(`spid="${box}"`);
    const none = tidy(gone, removeAt(gone, [shapesOf(gone)[0].id]));
    expect(child(none, "p:timing")).toBeUndefined();
  });
});
