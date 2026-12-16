import { undo } from "@tiptap/pm/history";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { DOCX, Package } from "../pkg";
import { parseXml } from "../xml";
import { Zip } from "../zip";
import { changePlugin, changesOf, paraMark, rowMark, setTracking, settle, settleAll, track, trackedJoin } from "./changes";
import { addNote, threads } from "./comments";
import { insertTable, plugins, setPara, setRun } from "./editor";
import { blankWord, plain, WordFile } from "./file";

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const SECT = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>';
const WHO = (id: number, by = "林編輯") => `w:id="${id}" w:author="${by}" w:date="2026-12-16T09:12:00Z"`;
const T = (t: string, rpr = "") => `<w:r>${rpr}<w:t xml:space="preserve">${t}</w:t></w:r>`;
const D = (t: string) => `<w:r><w:delText xml:space="preserve">${t}</w:delText></w:r>`;
const P = (s: string, ppr = "") => `<w:p>${ppr}${s}</w:p>`;

async function open(body: string, settings = "") {
  const zip = Zip.read(await (await blankWord()).arrayBuffer());
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const more: [string, string][] = settings
    ? [
        ["word/settings.xml", `<w:settings ${NS}>${settings}</w:settings>`],
        ["word/_rels/document.xml.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${R}/settings" Target="settings.xml"/></Relationships>`],
      ]
    : [];
  return WordFile.open(await zip.write(new Map([["word/document.xml", `<w:document ${NS}><w:body>${body}${SECT}</w:body></w:document>`], ...more]), DOCX));
}
const xmlOf = async (b: Blob, n = "word/document.xml") => (await (await Package.open(await b.arrayBuffer())).text(n)) ?? "";

/** 和畫面一樣的編輯器，只是沒有 DOM */
class Ed {
  state: EditorState;
  constructor(readonly f: WordFile, on = true, readonly me = "我") {
    this.state = EditorState.create({ doc: f.doc, plugins: [...plugins(f, () => {}), changePlugin(() => me)] });
    if (on) this.go(setTracking(this.state, true));
  }
  go = (tr: Transaction) => void (this.state = this.state.apply(track(this.state, tr, this.me)));
  at(t: string, end = false): number {
    let out = -1;
    this.state.doc.descendants((n, p) => void (out < 0 && n.isText && n.text!.includes(t) && (out = p + n.text!.indexOf(t) + (end ? t.length : 0))));
    if (out < 0) throw new Error(`找不到 ${t}`);
    return out;
  }
  select(a: number, b = a) {
    this.go(this.state.tr.setSelection(TextSelection.create(this.state.doc, a, b)));
    return this;
  }
  pick = (t: string) => this.select(this.at(t), this.at(t, true));
  type(t: string) {
    for (const c of t) this.go(this.state.tr.insertText(c));
    return this;
  }
  back() {
    const { $from, empty } = this.state.selection;
    if (!empty) this.go(this.state.tr.deleteSelection());
    else if (!$from.parentOffset) trackedJoin(-1)(this.state, this.go);
    else this.go(this.state.tr.delete($from.pos - 1, $from.pos));
    return this;
  }
  key(name: string) {
    for (const p of this.state.plugins) if (p.props.handleKeyDown?.call(p, { state: this.state, dispatch: this.go } as never, { key: name, code: name, keyCode: 0, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false } as never)) return this;
    return this;
  }
  list = () => changesOf(this.state.doc, this.f.look.styles);
  say = () => this.list().map((c) => c.note || `${c.was}→${c.now}`);
  settle(yes: boolean) {
    for (let i = 0; i < 500; i++) {
      const c = this.list()[0];
      if (!c) return this;
      this.go(settle(this.state, c, yes));
      this.state.doc.check();
    }
    throw new Error("做不完");
  }
  /** 一次全部，結果要和一項一項做的一樣 */
  all(yes: boolean) {
    const had = this.state;
    this.go(settleAll(this.state, this.f.look.styles, yes));
    this.state.doc.check();
    expect(this.list()).toEqual([]);
    const once = this.state;
    this.state = had;
    this.settle(yes);
    expect(once.doc.toJSON()).toEqual(this.state.doc.toJSON());
    this.state = once;
    return this;
  }
  text = () => plain(this.state.doc);
}

describe("Word 的修訂", () => {
  const given = P(`${T("五個")}<w:del ${WHO(1)}>${D("工作天")}</w:del><w:ins ${WHO(2)}>${T("上班日")}</w:ins>${T("內回覆")}`);

  it("讀出別人的修訂，沒改就原樣寫回；接受和拒絕", async () => {
    const f = await open(given);
    const e = new Ed(f, false);
    expect(e.say()).toEqual(["工作天→上班日"]);
    expect([e.list()[0].by, new Date(e.list()[0].at).getHours()]).toEqual(["林編輯", 9]);
    expect(e.text()).toBe("五個上班日內回覆");
    expect(await xmlOf(await f.save(f.doc))).toContain(given);
    const yes = new Ed(f, false).settle(true);
    expect(yes.text()).toBe("五個上班日內回覆");
    const no = new Ed(f, false).settle(false);
    expect(no.text()).toBe("五個工作天內回覆");
    expect(await xmlOf(await f.save(no.state.doc))).not.toMatch(/w:(ins|del|delText)\b/);
  });

  it("改了同一段別的地方，修訂照樣寫得出來：連結裡的、搬移的、刪掉的功能變數、別人加了又有人刪的", async () => {
    const body = P(
      `${T("頭")}<w:hyperlink w:anchor="a"><w:ins ${WHO(1)}>${T("連結")}</w:ins></w:hyperlink><w:moveFrom ${WHO(2)}>${T("搬")}</w:moveFrom><w:moveTo ${WHO(3)}>${T("到")}</w:moveTo>` +
        `<w:del ${WHO(4)}><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:delInstrText>PAGE</w:delInstrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:del><w:ins ${WHO(5)}><w:del ${WHO(6, "王")}>${D("兩層")}</w:del></w:ins>${T("尾")}`,
    );
    const f = await open(body);
    const e = new Ed(f, false);
    e.select(e.at("尾", true)).type("巴");
    expect(await xmlOf(await f.save(e.state.doc))).toContain(body.replace(">尾<", ">尾巴<"));
  });

  it("打字記成新增，刪字留著；自己剛打的字刪掉就真的不見", async () => {
    const f = await open(P(T("編輯部會在五個工作天內回覆。")));
    const e = new Ed(f);
    e.pick("工作天").type("上班日");
    expect(e.say()).toEqual(["工作天→上班日"]);
    e.back();
    expect(e.say()).toEqual(["工作天→上班"]);
    e.type("日").select(e.at("編輯部", true)).back().back();
    expect(e.say()).toEqual(["輯部→", "工作天→上班日"]);
    expect(e.state.selection.from).toBe(e.at("編", true));
    const xml = await xmlOf(await f.save(e.state.doc));
    parseXml(xml);
    expect(xml).toMatch(/<w:del w:id="1001" w:author="我" w:date="[^"]+Z"><w:r><w:delText xml:space="preserve">輯部<\/w:delText><\/w:r><\/w:del>/);
    expect(new Set([...xml.matchAll(/w:id="(\d+)"/g)].map((m) => m[1])).size).toBe(3);
    const again = await WordFile.open(await f.save(e.state.doc));
    expect(again.doc.attrs.track).toBe(true);
    expect(changesOf(again.doc, again.look.styles).map((c) => `${c.was}→${c.now}`)).toEqual(["輯部→", "工作天→上班日"]);
    while (undo(e.state, (t) => (e.state = e.state.apply(t))));
    expect(e.list()).toEqual([]);
    expect(e.text()).toBe("編輯部會在五個工作天內回覆。");
  });

  it("換段、合併：拒絕就變回原本的段落", async () => {
    const f = await open(P(T("第一段文字")) + P(T("第二段"), '<w:pPr><w:jc w:val="center"/></w:pPr>'));
    const e = new Ed(f);
    e.select(e.at("第一段", true)).key("Enter");
    expect(e.text()).toBe("第一段\n文字\n第二段");
    expect(e.say()).toEqual(["→\n"]);
    // 剛分開的馬上合回去：沒有修訂
    e.back();
    expect([e.say(), e.text()]).toEqual([[], "第一段文字\n第二段"]);
    // 合併別人原本的兩段
    e.select(e.at("第二段")).back();
    expect(e.say()).toEqual(["\n→"]);
    expect(await xmlOf(await f.save(e.state.doc))).toMatch(/<w:pPr><w:rPr><w:del w:id="\d+" [^>]+\/><\/w:rPr><\/w:pPr>/);
    const doc = e.state;
    e.settle(false);
    expect(e.text()).toBe("第一段文字\n第二段");
    e.state = doc;
    e.settle(true);
    expect(e.text()).toBe("第一段文字第二段");
    expect(e.state.doc.firstChild!.childCount).toBe(1);
  });

  it("格式：記下原本的，改回去就沒有了", async () => {
    const f = await open(P(T("一般的字")));
    const e = new Ed(f);
    const bold = (b: boolean) => setRun(f, { b })(e.pick("一般").state, e.go);
    bold(true);
    setPara(f, { align: "center" })(e.state, e.go);
    expect(e.say().sort()).toEqual(["格式：粗體", "段落格式：置中"]);
    const xml = await xmlOf(await f.save(e.state.doc));
    expect(xml).toMatch(/<w:rPr><w:b\/><w:bCs\/><w:rPrChange [^>]+><w:rPr\/><\/w:rPrChange><\/w:rPr>/);
    expect(xml).toMatch(/<w:pPr><w:jc w:val="center"\/><w:pPrChange [^>]+><w:pPr\/><\/w:pPrChange><\/w:pPr>/);
    const s = e.state;
    e.settle(false);
    expect(await xmlOf(await f.save(e.state.doc))).not.toMatch(/w:(b|jc|rPrChange|pPrChange)\b/);
    e.state = s;
    e.settle(true);
    const kept = await xmlOf(await f.save(e.state.doc));
    expect(kept).toContain("<w:b/>");
    expect(kept).not.toContain("Change");
  });

  it("表格：整張加進來、別人刪掉的一列", async () => {
    const f = await open(P(T("前")) + P(T("後")));
    const e = new Ed(f);
    e.select(e.at("前", true));
    insertTable(f)(e.state, e.go);
    expect(await xmlOf(await f.save(e.state.doc))).toMatch(/<w:trPr><w:ins w:id="\d+" [^>]+\/><\/w:trPr>/);
    e.settle(false);
    expect([e.text(), e.state.doc.textContent.length]).toEqual(["前\n後", 2]);
    const row = (t: string, pr = "") => `<w:tr>${pr}<w:tc><w:p>${T(t)}</w:p></w:tc></w:tr>`;
    const g = await open(`<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="3000"/></w:tblGrid>${row("甲")}${row("乙", `<w:trPr><w:del ${WHO(9)}/></w:trPr>`)}</w:tbl>${P("")}`);
    const t = new Ed(g, false);
    expect(t.say()).toEqual(["乙\n→"]);
    const had = t.state;
    t.settle(true);
    expect(t.text().trim()).toBe("甲");
    t.state = had;
    t.settle(false);
    t.state.doc.descendants((n) => void (n.type.name === "table_row" && expect(rowMark(n.attrs.pr)).toEqual({ ins: null, del: null })));
    expect(t.text().trim()).toBe("甲\n乙");
  });

  it("追蹤的開關存在檔案裡；「只能追蹤修訂」一直開著", async () => {
    const f = await open(P(T("字")), '<w:zoom w:percent="100"/><w:compat/>');
    expect([f.doc.attrs.track, f.forced, f.locked]).toEqual([false, false, false]);
    const e = new Ed(f);
    expect(await xmlOf(await f.save(e.state.doc), "word/settings.xml")).toContain('<w:zoom w:percent="100"/><w:trackRevisions/><w:compat/>');
    e.go(setTracking(e.state, false));
    expect(await xmlOf(await f.save(e.state.doc), "word/settings.xml")).not.toContain("trackRevisions");
    const g = await open(P(T("字")), '<w:documentProtection w:edit="trackedChanges" w:enforcement="1"/>');
    expect([g.doc.attrs.track, g.forced, g.locked]).toEqual([true, true, false]);
  });

  it("沒有追蹤時，在別人的修訂中間打的字是一般的字；加註解不會變成修訂", async () => {
    const f = await open(given);
    const e = new Ed(f, false);
    e.select(e.at("工作天") + 1).type("X").select(e.at("上班日") + 1).type("Y");
    expect(e.say()).toEqual(["工→", "作天→上", "→班日"]);
    e.go(setTracking(e.state, true));
    const n = e.list().length;
    e.go(addNote(e.state, [{ from: e.at("內回"), to: e.at("內回", true) }], "我", "說明"));
    expect([e.list().length, threads(e.state.doc).length]).toEqual([n, 1]);
  });

  it("全部接受、全部拒絕：好幾個人、兩層的、格式和表格列混在一起，⌘Z 一次復原", async () => {
    const C = (id: number, k: string) => `<w:${k}Change ${WHO(id, "王")}><w:${k}/></w:${k}Change>`;
    const row = (t: string, pr: string) => `<w:tr><w:trPr>${pr}</w:trPr><w:tc><w:p>${T(t)}</w:p></w:tc></w:tr>`;
    const f = await open(
      P(`${T("頭")}<w:ins ${WHO(1)}>${T("加")}<w:del ${WHO(2, "王")}>${D("兩層")}</w:del></w:ins>${T("粗", `<w:rPr><w:b/>${C(3, "rPr")}</w:rPr>`)}`, `<w:pPr><w:jc w:val="center"/><w:rPr><w:del ${WHO(4)}/></w:rPr>${C(5, "pPr")}</w:pPr>`) +
        P(`<w:del ${WHO(6)}>${D("刪")}</w:del>${T("尾")}`, `<w:pPr><w:jc w:val="right"/>${C(7, "pPr")}</w:pPr>`) +
        `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="3000"/></w:tblGrid>${row("甲", "")}${row("乙", `<w:ins ${WHO(8)}/>`)}${row("丙", `<w:del ${WHO(9, "王")}/>`)}</w:tbl>${P(T("完"))}`,
    );
    const yes = new Ed(f, false).all(true);
    expect(yes.text()).toBe("頭加粗尾\n甲\n乙\n完");
    const no = new Ed(f, false).all(false);
    expect(no.text()).toBe("頭粗\n刪尾\n甲\n丙\n完");
    expect(await xmlOf(await f.save(no.state.doc))).not.toMatch(/w:(ins|del|b|jc|\w+Change)\b/);
    undo(no.state, (t) => (no.state = no.state.apply(t)));
    expect(no.state.doc.eq(f.doc)).toBe(true);
  });

  it("隨便改：全部拒絕變回原文，全部接受和沒有追蹤時一樣", async () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const f = await open(P(T("天地玄黃宇宙洪荒"), '<w:pPr><w:jc w:val="center"/></w:pPr>') + P(T("日月盈昃")) + P("") + P(T("辰宿列張") + T("寒來暑往", "<w:rPr><w:b/></w:rPr>")) + P(T("秋收冬藏")));
    const orig = await xmlOf(await f.save(f.doc));
    for (let round = 0; round < 150; round++) {
      const e = new Ed(f);
      // 同樣的動作做在沒有追蹤的純文字上
      let model = e.text();
      const log: string[] = [];
      for (let k = 0; k < 8; k++) {
        // 看得到的位置：避開刪掉的字，才能和純文字對照
        const spots: number[] = [];
        e.state.doc.descendants((n, p) => {
          if (n.isTextblock) spots.push(...Array.from({ length: n.content.size + 1 }, (_, i) => p + 1 + i));
          return !n.isTextblock;
        });
        const pos = [spots[rnd(spots.length)], spots[rnd(spots.length)]].sort((a, b) => a - b);
        const shown = (p: number) => {
          let out = "";
          e.state.doc.nodesBetween(0, p, (n, q) => {
            if (!n.isTextblock) return true;
            n.forEach((k, o) => void (k.isText && !k.marks.some((m) => m.type.name === "del") && (out += k.text!.slice(0, Math.max(0, p - q - 1 - o)))));
            if (q + n.nodeSize <= p && !paraMark(n.attrs.ppr).del) out += "\n";
            return false;
          });
          return out;
        };
        const [a, b] = pos.map((p) => shown(p).length);
        const op = rnd(4);
        log.push(`${op}@${pos}`);
        if (op === 0) e.select(pos[0]).type("ab"), (model = `${model.slice(0, a)}ab${model.slice(a)}`);
        else if (op === 1 && pos[0] === pos[1]) continue;
        else if (op === 1) e.select(pos[0], pos[1]).back(), (model = model.slice(0, a) + model.slice(b));
        else if (op === 2) e.select(pos[0]).key("Enter"), (model = `${model.slice(0, a)}\n${model.slice(a)}`);
        else e.select(pos[0], pos[1]).type("Z"), (model = `${model.slice(0, a)}Z${model.slice(b)}`);
        e.state.doc.check();
        expect(shown(e.state.doc.content.size).replace(/\n$/, ""), `${round} ${log.join(" ")}`).toBe(model);
      }
      const s = e.state;
      const saved = await WordFile.open(await f.save(s.doc));
      expect(changesOf(saved.doc, saved.look.styles).map((c) => [c.was, c.now]), log.join(" ")).toEqual(e.list().map((c) => [c.was, c.now]));
      e.all(false);
      expect(e.text(), `拒絕 ${log.join(" ")}`).toBe(plain(f.doc));
      expect((await xmlOf(await f.save(e.state.doc))).replace(/ xml:space="preserve"/g, ""), log.join(" ")).toBe(orig.replace(/ xml:space="preserve"/g, ""));
      e.state = s;
      e.all(true);
      expect(e.text(), `接受 ${log.join(" ")}`).toBe(model);
    }
  });
});
