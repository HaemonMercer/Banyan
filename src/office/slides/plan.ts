// 編輯版面（Design/office-spec.md「第三輪改進」B）：版面上的框、它們的樣子，以及用這個版面的投影片怎麼跟著變。
import type { TextChange, TextState } from "../ui";
import { attr, child, el, els, parseBit, setChild, withAttrs, withKids, xmlText, type El } from "../xml";
import { addShape, boxOf, editShape, emptyFrame, geom, nv, parents, placeholder, shapeAt, shapesOf, withTree, xfrmOf, type Box, type Deck, type Layout, type Plan, type Slide, type SlideFile } from "./file";
import type { Rect } from "./insert";
import { withMark } from "./mark";
import type { Ctx } from "./style";
import { changeSlideRun, TextStyle } from "./text";

export type FrameKind = "title" | "body" | "pic";
export const FRAME_NAMES: Record<FrameKind, string> = { title: "標題", body: "內文", pic: "圖片" };
const SMALL = ["dt", "ftr", "sldNum"];
const typeOf = (e: El) => attr(placeholder(e), "type") ?? "body";
/** 這個東西是哪一種框；日期、頁尾、頁碼和專門放圖表的不算 */
export const frameKind = (e: El | undefined): FrameKind | null => {
  if (!e || !placeholder(e)) return null;
  const t = typeOf(e);
  return /title/i.test(t) && t !== "subTitle" ? "title" : t === "pic" ? "pic" : ["body", "obj", "subTitle"].includes(t) ? "body" : null;
};
/** 有哪些框，用來比兩個版面像不像 */
export const frameKeys = (root: El): string =>
  shapesOf(root).filter(({ e }) => placeholder(e) && !SMALL.includes(typeOf(e))).map(({ e }) => ({ ctrTitle: "title", obj: "body" })[typeOf(e)] ?? typeOf(e)).sort().join();
export const hasTitle = (root: El) => shapesOf(root).some(({ e }) => frameKind(e) === "title");
/** 還沒放圖片的圖片框 */
export const emptyPic = (e: El | undefined) => e?.name === "p:sp" && frameKind(e) === "pic";

const para = (text: string, lvl = 0) => el("a:p", {}, [lvl > 0 && el("a:pPr", { lvl }), el("a:r", {}, [el("a:rPr", { lang: "zh-TW" }), el("a:t", {}, [text])])]);
/** 10、11、12 習慣留給日期、頁尾、頁碼 */
const nextIdx = (root: El) => Math.max(12, ...shapesOf(root).map(({ e }) => Number(attr(placeholder(e), "idx") ?? 0))) + 1;

export const frame = (kind: FrameKind, b: Rect, root: El) => (id: number): El => {
  const e = el("p:sp", {}, [
    nv("p:nvSpPr", id, `${FRAME_NAMES[kind]} ${id}`, el("p:cNvSpPr", {}, [el("a:spLocks", { noGrp: 1 })])),
    geom(b, "rect"),
    el("p:txBody", {}, [
      el("a:bodyPr"),
      el("a:lstStyle", {}, [kind === "pic" && el("a:lvl1pPr", { marL: 0, indent: 0, algn: "ctr" }, [el("a:buNone"), el("a:defRPr", { sz: 1800 })])]),
      ...(kind === "body" ? ["第一層", "第二層", "第三層"].map(para) : [para(FRAME_NAMES[kind])]),
    ]),
  ]);
  return withPh(e, el("p:ph", kind === "title" ? { type: "title" } : { type: kind, idx: nextIdx(root) }));
};
const withPh = (e: El, ph: El | null): El => {
  const nvp = els(e).find((k) => k.name.startsWith("p:nv"))!;
  return setChild(e, nvp.name, setChild(nvp, "p:nvPr", setChild(child(nvp, "p:nvPr") ?? el("p:nvPr"), "p:ph", ph, ["p:ph", "a:audioCd", "a:videoFile", "p:custDataLst", "p:extLst"])));
};
/** 提示的文字改過：PowerPoint 才會用這裡寫的，不用它自己的 */
export const prompted = (e: El): El => {
  const ph = placeholder(e);
  return ph && attr(ph, "hasCustomPrompt") !== "1" ? withPh(e, withAttrs(ph, { hasCustomPrompt: 1 })) : e;
};
/** 貼上、再製的框換新的編號；第二個標題框改成內文框 */
export function settle(root: El, ids: string[]): El {
  let next = root;
  for (const id of ids) {
    const e = shapeAt(next, id)!;
    const ph = placeholder(e);
    if (!ph || !frameKind(e)) continue;
    const more = frameKind(e) === "title" && shapesOf(next).some((x) => x.id !== id && frameKind(x.e) === "title");
    if (frameKind(e) === "title" && !more) continue;
    const idx = nextIdx(next);
    next = editShape(next, id, (x) => withPh(x, withAttrs(ph, { idx, ...(more && { type: "body" }) })));
  }
  return next;
}

// ---------- 框的樣子 ----------

const LEVELS = ["a:defPPr", ...Array.from({ length: 9 }, (_, i) => `a:lvl${i + 1}pPr`), "a:extLst"];
const PPR = ["a:lnSpc", "a:spcBef", "a:spcAft", "a:buClrTx", "a:buClr", "a:buSzTx", "a:buSzPct", "a:buSzPts", "a:buFontTx", "a:buFont", "a:buNone", "a:buAutoNum", "a:buChar", "a:buBlip", "a:tabLst", "a:defRPr", "a:extLst"];
const TX = ["a:bodyPr", "a:lstStyle", "a:p"];
export type Anchor = "t" | "ctr" | "b";

export function frameText(e: El, level: number, l: Layout | undefined, c: Ctx): { text: TextState; anchor: Anchor } {
  const s = new TextStyle(c, e, child(e, "p:txBody"), l);
  const { p, r } = s.level(level);
  return {
    text: { b: !!r.b, i: !!r.i, u: !!r.u, size: r.size ?? 18, font: r.ea || r.latin || "", color: r.color ?? "#000", align: { ctr: "center", r: "right", just: "justify" }[p.algn ?? ""] ?? "left", list: p.bu?.auto ? "number" : p.bu ? "bullet" : null },
    anchor: (attr(s.body, "anchor") as Anchor | undefined) ?? "t",
  };
}
/** 清單樣式裡的一層 */
function changeLevel(lst: El, level: number, { align, list, ...run }: TextChange): El {
  const name = `a:lvl${level + 1}pPr`;
  let lv = child(lst, name) ?? el(name);
  if (align) lv = withAttrs(lv, { algn: { center: "ctr", right: "r", justify: "just" }[align] ?? "l" });
  if (list !== undefined) {
    for (const k of ["a:buNone", "a:buAutoNum", "a:buChar", "a:buBlip"]) lv = setChild(lv, k, null);
    const b = list === null ? el("a:buNone") : list === "bullet" ? el("a:buChar", { char: "•" }) : el("a:buAutoNum", { type: "arabicPeriod" });
    const hang = list === null ? 0 : list === "bullet" ? 228600 : 342900;
    lv = withAttrs(setChild(lv, b.name, b, PPR), { marL: 457200 * level + hang, indent: -hang });
  }
  if (Object.keys(run).length) {
    const was = child(lv, "a:defRPr");
    const next = parseBit(changeSlideRun(was ? xmlText({ ...was, name: "a:rPr", raw: undefined }) : "<a:rPr/>", run));
    lv = setChild(lv, "a:defRPr", el("a:defRPr", next.attrs, next.kids), PPR);
  }
  return setChild(lst, name, lv, LEVELS);
}
/** 改這一層的樣子：寫在框的清單樣式裡，投影片上的字才會跟著。up：樣子寫在別的地方，框裡有寫到的才改 */
export function changeFrame(e: El, level: number, c: TextChange, up = false): El {
  const { align, list: _, ...run } = c;
  const tx = child(e, "p:txBody") ?? el("p:txBody", {}, [el("a:bodyPr"), el("a:lstStyle"), el("a:p")]);
  const was = child(tx, "a:lstStyle") ?? el("a:lstStyle");
  const lst = up && !child(was, `a:lvl${level + 1}pPr`) ? was : changeLevel(was, level, c);
  // 版面自己的字寫死了同一項的話拿掉，不然這裡看不到改了什麼
  const drop = [run.size !== undefined && "sz", run.b !== undefined && "b", run.i !== undefined && "i", run.u !== undefined && "u"].filter((k): k is string => !!k);
  const gone = [...(run.color ? ["a:solidFill", "a:gradFill"] : []), ...(run.font ? ["a:latin", "a:ea"] : [])];
  const clean = (r: El) => withKids(withAttrs(r, Object.fromEntries(drop.map((k) => [k, null]))), r.kids.filter((k) => typeof k === "string" || !gone.includes(k.name)));
  const kids = (setChild(tx, "a:lstStyle", lst, TX)).kids.map((p) => {
    if (typeof p === "string" || p.name !== "a:p" || Number(attr(child(p, "a:pPr"), "lvl") ?? 0) !== level) return p;
    return withKids(p, p.kids.map((k) => {
      if (typeof k === "string") return k;
      if (k.name === "a:endParaRPr") return clean(k);
      if (k.name === "a:pPr") return align ? withAttrs(k, { algn: null }) : k;
      const rp = child(k, "a:rPr");
      return rp ? setChild(k, "a:rPr", clean(rp)) : k;
    }));
  });
  return setChild(e, "p:txBody", withKids(tx, kids));
}
export function anchored(e: El, anchor: Anchor): El {
  const tx = child(e, "p:txBody") ?? el("p:txBody", {}, [el("a:bodyPr"), el("a:lstStyle"), el("a:p")]);
  return setChild(e, "p:txBody", setChild(tx, "a:bodyPr", withAttrs(child(tx, "a:bodyPr") ?? el("a:bodyPr"), { anchor }), TX));
}

// ---------- 「主題」那一格（設計圖 98c） ----------

const STYLES = ["p:titleStyle", "p:bodyStyle", "p:otherStyle", "p:extLst"];
const MASTER = ["p:cSld", "p:clrMap", "p:sldLayoutIdLst", "p:transition", "p:timing", "p:hf", "p:txStyles", "p:extLst"];
/** 改母片上的標題、內文：和 PowerPoint 一樣寫在母片的文字樣式裡 */
export function changeTop(root: El, id: string, level: number, c: TextChange): El {
  const kind = frameKind(shapeAt(root, id));
  if (!kind) return editShape(root, id, (e) => changeFrame(e, level, c));
  const st = child(root, "p:txStyles") ?? el("p:txStyles");
  const name = kind === "title" ? "p:titleStyle" : "p:bodyStyle";
  const next = setChild(root, "p:txStyles", setChild(st, name, changeLevel(child(st, name) ?? el(name), level, c), STYLES), MASTER);
  return editShape(next, id, (e) => changeFrame(e, level, c, true));
}
/** 版面上這一種框；副標題有自己的樣子，不算 */
const sameKind = (p: Plan, kind: "title" | "body") => shapesOf(p.root).filter(({ e }) => frameKind(e) === kind && typeOf(e) !== "subTitle");
const ownLook = (e: El) => {
  const tx = child(e, "p:txBody");
  return els(child(tx, "a:lstStyle")).some((l) => Object.keys(l.attrs).length > 0 || l.kids.length > 0) || attr(child(tx, "a:bodyPr"), "anchor") !== undefined;
};
/** 有這一種框的版面，和其中自己設定過樣子的 */
export function lookers(plans: Plan[], master: string, kind: "title" | "body"): { all: Plan[]; own: Plan[] } {
  const all = plans.filter((p) => p.master === master && sameKind(p, kind).length);
  return { all, own: all.filter((p) => sameKind(p, kind).some(({ e }) => ownLook(e))) };
}
/** 「全部改成一樣」：拿掉版面自己的樣子；位置和大小不動 */
export const sameLooks = (plans: Plan[], master: string, kind: "title" | "body"): Plan[] =>
  plans.map((p) => {
    if (p.master !== master) return p;
    const root = sameKind(p, kind).filter(({ e }) => ownLook(e)).reduce((r, { id }) => editShape(r, id, (e) => {
      const tx = child(e, "p:txBody")!;
      const body = child(tx, "a:bodyPr");
      return setChild(e, "p:txBody", setChild(body ? setChild(tx, "a:bodyPr", withAttrs(body, { anchor: null }), TX) : tx, "a:lstStyle", el("a:lstStyle"), TX));
    }), p.root);
    return root === p.root ? p : { ...p, root };
  });

// ---------- 頁碼 ----------

export const isNum = (e: El | undefined) => !!e && attr(placeholder(e), "type") === "sldNum";
const numOf = (root: El) => shapesOf(root).find(({ e }) => isNum(e));
const LAYOUT = ["p:cSld", "p:clrMapOvr", "p:transition", "p:timing", "p:hf", "p:extLst"];
/** 母片或版面的頁碼開關，PowerPoint 也認得；沒寫過的看用它的投影片是不是都有頁碼 */
export function numOn(root: El, slides: Slide[] = []): boolean {
  const hf = child(root, "p:hf");
  return hf ? attr(hf, "sldNum") !== "0" : slides.length > 0 && slides.every((s) => numOf(s.root));
}
const flagged = (root: El, on: boolean) => {
  const hf = child(root, "p:hf") ?? el("p:hf", { hdr: 0, ftr: 0, dt: 0 });
  return setChild(root, "p:hf", withAttrs(hf, { sldNum: on ? null : 0 }), root.name === "p:sldMaster" ? MASTER : LAYOUT);
};
/** 加上頁碼；b 是位置，沒有就跟著上一層 */
function withNum(root: El, b?: Rect, idx?: string): El {
  if (numOf(root)) return root;
  const at = idx ?? (shapesOf(root).some(({ e }) => attr(placeholder(e), "idx") === "12") ? String(nextIdx(root)) : "12");
  return addShape(root, (id) => {
    const style = b && el("a:lvl1pPr", { algn: "r" }, [el("a:defRPr", { sz: 1200 }, [el("a:solidFill", {}, [el("a:schemeClr", { val: "tx2" })])])]);
    const e = el("p:sp", {}, [
      nv("p:nvSpPr", id, `頁碼 ${id}`, el("p:cNvSpPr", {}, [el("a:spLocks", { noGrp: 1 })])),
      b ? geom(b, "rect") : el("p:spPr"),
      el("p:txBody", {}, [el("a:bodyPr", b ? { anchor: "ctr" } : {}), el("a:lstStyle", {}, [style]), el("a:p", {}, [el("a:fld", { id: "{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}", type: "slidenum" }, [el("a:rPr", { lang: "zh-TW" }), el("a:t", {}, ["‹#›"])])])]),
    ]);
    return withPh(e, el("p:ph", { type: "sldNum", sz: "quarter", idx: at }));
  }).root;
}
/** 新的版面：主題開著頁碼的話它也有 */
export const planNumbered = (p: Plan): Plan => ({ ...p, root: flagged(withNum(p.root), true) });
/** 投影片照版面有沒有頁碼 */
export function numbered(s: Slide, l: El | undefined, on: boolean): Slide {
  const n = numOf(s.root);
  if (!!n === on) return s;
  const up = l && numOf(l);
  const root = n ? withTree(s.root, (t) => withKids(t, t.kids.filter((k) => typeof k === "string" || !isNum(k)))) : withNum(s.root, undefined, up ? attr(placeholder(up.e), "idx") : undefined);
  return { ...s, root };
}
/** 頁碼的開關。part 是母片：全部的版面一起；是版面：只有它。投影片跟著加上或拿掉 */
export function setNumbers(f: SlideFile, deck: Deck, part: string, on: boolean): Pick<Deck, "slides" | "plans" | "tops"> {
  const list = f.allPlans(deck);
  const master = f.masterAt(part) ?? f.layouts.get(part)!.master;
  const all = master.part === part;
  // 預設在右下角，大小照投影片
  let root = on ? withNum(master.root, { x: f.w * 0.70625, y: f.h * 0.92685, w: f.w * 0.225, h: f.h * 0.05325 }) : master.root;
  if (all) root = flagged(root, on);
  const mine = new Map(list.filter((p) => (all ? p.master === part : p.part === part)).map((p) => [p.part, { ...p, root: flagged(on ? withNum(p.root) : p.root, on) }]));
  return {
    plans: list.map((p) => mine.get(p.part) ?? p),
    tops: root === master.root ? deck.tops : f.withTop(deck, { part: master.part, root, rels: master.rels }),
    slides: deck.slides.map((s) => {
      const p = mine.get(s.rels.find((r) => r.type === "slideLayout")?.target ?? "");
      return p ? numbered(s, p.root, on) : s;
    }),
  };
}

/** 「顯示共用的東西」：母片上的標誌和裝飾 */
export const sharedOn = (root: El) => attr(root, "showMasterSp") !== "0";
export const setShared = (root: El, on: boolean) => withAttrs(root, { showMasterSp: on ? null : 0 });

// ---------- 圖片框 ----------

type Crop = [l: number, t: number, r: number, b: number];
/** 填滿框，多的從兩邊裁掉。k：圖片的寬高比 */
const cover = (k: number, b: Rect): Crop => {
  const f = b.w / b.h;
  const x = k > f ? (1 - f / k) / 2 : 0;
  const y = k < f ? (1 - k / f) / 2 : 0;
  return [x, y, x, y];
};
const srcRect = (c: Crop) => {
  const [l, t, r, b] = c.map((n) => Math.round(n * 100000) || undefined);
  return el("a:srcRect", { l, t, r, b });
};
const FILL = ["a:blip", "a:srcRect", "a:tile", "a:stretch"];

/** 圖片放進圖片框：還是跟著版面的位置 */
export function filled(e: El, rid: string, pic: { w: number; h: number }, b: Rect): El {
  const c = child(child(e, "p:nvSpPr"), "p:cNvPr") ?? el("p:cNvPr");
  const ph = placeholder(e);
  return el("p:pic", {}, [
    el("p:nvPicPr", {}, [c, el("p:cNvPicPr", {}, [el("a:picLocks", { noGrp: 1, noChangeAspect: 1 })]), el("p:nvPr", {}, [ph])]),
    el("p:blipFill", {}, [el("a:blip", { "r:embed": rid }), srcRect(cover(pic.w / pic.h, b)), el("a:stretch", {}, [el("a:fillRect")])]),
    child(e, "p:spPr") ?? el("p:spPr"),
  ]);
}
/** 框的大小變了：重新裁，圖片才不會變形 */
export function recrop(e: El, from: Box, to: Box): El {
  const fill = child(e, "p:blipFill");
  if (!fill || !from.w || !from.h || !to.w || !to.h || Math.abs(from.w / from.h - to.w / to.h) < 1e-4) return e;
  const n = (k: string) => Number(attr(child(fill, "a:srcRect"), k) ?? 0) / 100000;
  const k = (from.w / Math.max(0.01, 1 - n("l") - n("r"))) / (from.h / Math.max(0.01, 1 - n("t") - n("b")));
  return setChild(e, "p:blipFill", setChild(fill, "a:srcRect", srcRect(cover(k, to)), FILL));
}

// ---------- 投影片跟著變 ----------

const keyOf = (e: El) => `${typeOf(e)}|${attr(placeholder(e), "idx") ?? ""}`;
const framesOf = (root: El) => new Map(shapesOf(root).filter(({ e }) => placeholder(e) && !SMALL.includes(typeOf(e))).map(({ e }) => [keyOf(e), e]));
const isEmpty = (e: El) => e.name === "p:sp" && !els(child(e, "p:txBody"), "a:p").some((p) => els(p).some((k) => ["a:r", "a:fld", "a:br"].includes(k.name)));

/** 框要被刪掉了：它給的位置和樣子抄到投影片上的這一個 */
function pinned(e: El, from: El, l: Layout): El {
  const pr = child(e, "p:spPr") ?? el("p:spPr");
  const up = child(from, "p:spPr");
  const ORDER = ["a:xfrm", "a:custGeom", "a:prstGeom", "a:noFill", "a:solidFill", "a:gradFill", "a:blipFill", "a:pattFill", "a:grpFill", "a:ln", "a:effectLst", "a:effectDag", "a:scene3d", "a:sp3d", "a:extLst"];
  const group = (n: string) => (/Geom$/.test(n) ? "geom" : /Fill$/.test(n) ? "fill" : n);
  const own = els(pr).map((k) => group(k.name));
  let next = pr;
  for (const k of els(up)) if (k.name !== "a:extLst" && k.name !== "a:xfrm" && k.name !== "a:blipFill" && !own.includes(group(k.name))) next = setChild(next, k.name, k, ORDER);
  if (!child(pr, "a:xfrm")) next = setChild(next, "a:xfrm", xfrmOf(from) ?? child(child(geomAt(boxOf(e, l)), "p:spPr"), "a:xfrm")!, ORDER);
  let out = child(e, "p:spPr") ? setChild(e, "p:spPr", next) : withKids(e, [...e.kids.slice(0, 1), next, ...e.kids.slice(1)]);
  const tx = child(out, "p:txBody");
  const was = child(from, "p:txBody");
  if (tx && was) {
    let lst = child(tx, "a:lstStyle") ?? el("a:lstStyle");
    for (const k of els(child(was, "a:lstStyle"))) if (!child(lst, k.name)) lst = setChild(lst, k.name, k, LEVELS);
    const body = child(tx, "a:bodyPr") ?? el("a:bodyPr");
    out = setChild(out, "p:txBody", setChild(setChild(tx, "a:bodyPr", { ...withKids(body, body.kids), attrs: { ...child(was, "a:bodyPr")?.attrs, ...body.attrs } }, TX), "a:lstStyle", lst, TX));
  }
  return out;
}
const geomAt = (b: Box) => el("x", {}, [geom(b, "rect")]);

/** 版面從 old 改成 next：用它的投影片加上新的空框，拿掉刪除的空框，有內容的留在原地 */
export function follow(slides: Slide[], old: Layout, next: Layout): Slide[] {
  const was = framesOf(old.root);
  const now = framesOf(next.root);
  const added = [...now].filter(([k]) => !was.has(k)).map(([, e]) => e);
  const moved = [...was].some(([k, e]) => !now.has(k) || xfrmOf(now.get(k)!) !== xfrmOf(e));
  if (!added.length && !moved) return slides;
  return slides.map((s) => {
    if (s.rels.find((r) => r.type === "slideLayout")?.target !== old.part) return s;
    let root = s.root;
    const gone: string[] = [];
    for (const { id, e } of shapesOf(root)) {
      if (!placeholder(e) || SMALL.includes(typeOf(e))) continue;
      const from = parents(e, old)[0];
      const key = from && was.get(keyOf(from)) === from ? keyOf(from) : null;
      if (key === null) continue;
      const to = now.get(key);
      if (to) {
        if (e.name === "p:pic" && !xfrmOf(e)) {
          const x = recrop(e, boxOf(e, old), boxOf(e, next));
          if (x !== e) root = editShape(root, id, () => x);
        }
      } else if (isEmpty(e)) gone.push(id);
      else root = editShape(root, id, () => pinned(e, from, old));
    }
    if (gone.length) root = withTree(root, (t) => withKids(t, t.kids.filter((_, i) => !gone.includes(String(i)))));
    for (const e of added) root = addShape(root, (id) => emptyFrame(e, id)).root;
    return root === s.root ? s : { ...s, root };
  });
}

// ---------- 換版面、換回版面的樣子 ----------

/** 版面上的哪一個框管這一個；好幾個搶同一個框時，編號一樣的才算 */
function homeOf(root: El, e: El, l: Layout): El | undefined {
  const from = parents(e, l)[0];
  if (!from || !shapesOf(l.root).some((x) => x.e === from)) return undefined;
  const same = (x: El) => attr(placeholder(x), "idx") === attr(placeholder(from), "idx");
  return same(e) || !shapesOf(root).some((x) => x.e !== e && placeholder(x.e) && parents(x.e, l)[0] === from) ? from : undefined;
}

/** 留在原地時抄下來的位置和樣子拿掉；字自己的樣子留著 */
function loose(e: El): El {
  const pr = child(e, "p:spPr");
  const tx = child(e, "p:txBody");
  const out = pr && e.name !== "p:graphicFrame" ? setChild(e, "p:spPr", setChild(pr, "a:xfrm", null)) : e;
  if (!tx) return out;
  const body = child(tx, "a:bodyPr") ?? el("a:bodyPr");
  return setChild(out, "p:txBody", setChild(setChild(tx, "a:bodyPr", { ...withKids(body, body.kids), attrs: {} }, TX), "a:lstStyle", el("a:lstStyle"), TX));
}

/**
 * 換成另一個版面：標題對標題、內文對內文、圖片對圖片照順序放。
 * 放不下的留在原地，空的框拿掉，新版面多的框加上空的。自己移動過、改過樣子的保持原樣；
 * 之前放不下而留在原地的，這次有框就跟著框的位置。
 */
export function relayout(s: Slide, old: Layout | undefined, next: Layout): Slide {
  const kindOf = (e: El) => frameKind(e) ?? typeOf(e);
  const to = [...framesOf(next.root).values()];
  const from = shapesOf(s.root)
    .filter(({ e }) => placeholder(e) && !SMALL.includes(typeOf(e)))
    .map(({ id, e }) => {
      const up = old && homeOf(s.root, e, old);
      return { id, e, up, lost: !!old && !up, kind: kindOf(up ?? e), empty: isEmpty(e) };
    });
  const pairs = new Map<string, El>();
  const left = new Set(to);
  for (const kind of new Set(from.map((x) => x.kind))) {
    const spots = to.filter((x) => kindOf(x) === kind);
    const mine = from.filter((x) => x.kind === kind);
    // 框不夠時，有內容的先放
    const line = mine.length > spots.length ? [...mine.filter((x) => !x.empty), ...mine.filter((x) => x.empty)] : mine;
    spots.forEach((spot, i) => line[i] && (pairs.set(line[i].id, spot), left.delete(spot)));
  }
  const taken = new Set([...shapesOf(next.root), ...shapesOf(s.root)].map(({ e }) => Number(attr(placeholder(e), "idx") ?? 0)));
  let root = s.root;
  const gone: string[] = [];
  for (const { id, e, up, lost, empty } of from) {
    const spot = pairs.get(id);
    if (spot) {
      let x = withPh(lost ? loose(e) : e, withAttrs(el("p:ph", placeholder(spot)!.attrs), { hasCustomPrompt: null }));
      if (x.name === "p:pic" && !xfrmOf(x)) x = recrop(x, boxOf(e, old), boxOf(x, next));
      root = editShape(root, id, () => x);
    } else if (empty) gone.push(id);
    else {
      // 換一個沒用過的編號，才不會跟到新版面上不相干的框
      let idx = 13;
      while (taken.has(idx)) idx++;
      taken.add(idx);
      const x = up && old ? pinned(e, up, old) : e;
      root = editShape(root, id, () => withPh(x, withAttrs(placeholder(x)!, { ...(up && { type: attr(placeholder(up), "type") ?? null }), idx: frameKind(up ?? x) === "title" ? null : idx })));
    }
  }
  if (gone.length) root = withTree(root, (t) => withKids(t, t.kids.filter((_, i) => !gone.includes(String(i)))));
  for (const e of left) root = addShape(root, (id) => emptyFrame(e, id)).root;
  return { ...s, root, rels: s.rels.map((r) => (r.type === "slideLayout" ? { ...r, target: next.part } : r)) };
}

const LOOKS = ["a:ln", "a:noFill", "a:solidFill", "a:gradFill", "a:blipFill", "a:pattFill", "a:grpFill", "a:effectLst", "a:effectDag", "a:latin", "a:ea", "a:cs", "a:sym"];
/** 拿掉自己的位置、大小和字的樣子。只有一部分字有的粗體、斜體、底線是強調，留著 */
function plain(e: El, l: Layout): El {
  if (e.name === "p:pic") {
    if (!xfrmOf(e)) return e;
    const x = setChild(e, "p:spPr", el("p:spPr"));
    return recrop(x, boxOf(e, l), boxOf(x, l));
  }
  const tx = child(e, "p:txBody");
  let out = setChild(e, "p:spPr", el("p:spPr"));
  if (!tx) return out;
  const runs = els(tx, "a:p").flatMap((p) => els(p).filter((k) => ["a:r", "a:fld"].includes(k.name)));
  const whole = ["b", "i", "u"].filter((k) => runs.every((r) => attr(child(r, "a:rPr"), k) !== undefined));
  const bare = (r: El) => withKids(withAttrs(r, Object.fromEntries(["sz", ...whole].map((k) => [k, null]))), r.kids.filter((k) => typeof k === "string" || !LOOKS.includes(k.name)));
  const ps = els(tx).map((p) => {
    if (p.name === "a:bodyPr") return { ...withKids(p, p.kids), attrs: {} };
    if (p.name === "a:lstStyle") return el("a:lstStyle");
    if (p.name !== "a:p") return p;
    return withKids(p, p.kids.flatMap((k): El["kids"] => {
      if (typeof k === "string") return [k];
      if (k.name === "a:pPr") return attr(k, "lvl") ? [el("a:pPr", { lvl: attr(k, "lvl") })] : [];
      if (k.name === "a:endParaRPr") return [bare(k)];
      const rp = child(k, "a:rPr");
      return [rp ? setChild(k, "a:rPr", bare(rp)) : k];
    }));
  });
  out = setChild(out, "p:txBody", withKids(tx, ps));
  return out;
}
/** 「換回版面的樣子」；沒有東西要換就是 null。表格、放在內文框裡的圖片不處理 */
export function restore(s: Slide, ids: string[], l: Layout | undefined): Slide | null {
  if (!l) return null;
  let root = s.root;
  for (const id of ids) {
    const e = id.includes(".") ? undefined : shapeAt(s.root, id);
    if (!e || !placeholder(e) || !(e.name === "p:sp" || (e.name === "p:pic" && frameKind(e) === "pic")) || !homeOf(s.root, e, l)) continue;
    const x = plain(e, l);
    if (xmlText(x) !== xmlText(e)) root = editShape(root, id, () => x);
  }
  return root === s.root ? null : { ...s, root };
}

// ---------- 清單 ----------

export const usedBy = (slides: Slide[]): Map<string, number> => {
  const n = new Map<string, number>();
  for (const s of slides) {
    const t = s.rels.find((r) => r.type === "slideLayout")?.target ?? "";
    n.set(t, (n.get(t) ?? 0) + 1);
  }
  return n;
};
export const PLAN_NAME_MAX = 40;
export const named = (p: Plan, name: string): Plan => ({ ...p, root: setChild(p.root, "p:cSld", withAttrs(child(p.root, "p:cSld")!, { name })) });
/** 同一組裡沒有用過的名字 */
export function freshPlan(list: Plan[], master: string, name: string): string {
  const has = new Set(list.filter((p) => p.master === master).map((p) => attr(child(p.root, "p:cSld"), "name")));
  const base = name.replace(/ \d+$/, "") || "版面";
  if (!has.has(name) && name) return name;
  let n = 2;
  while (has.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}
/** 複製一份；type 拿掉，才不會被當成原本那一種 */
export const copyPlan = (f: SlideFile, p: Plan, list: Plan[]): Plan =>
  named({ ...p, part: f.planName(), root: withAttrs(withMark(p.root, null), { type: null, matchingName: null, preserve: 1, userDrawn: 1 }) }, freshPlan(list, p.master, attr(child(p.root, "p:cSld"), "name") ?? ""));
