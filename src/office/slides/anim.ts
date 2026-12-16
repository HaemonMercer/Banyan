// 換頁與動畫（Design/office-spec.md 第 7 節 D，設計圖 96d、96e）：讀寫 p:transition、p:timing。
// 只認得「出現」：直接、淡入、飛入、擦入。有任何一個不認得，那一張就當成看不懂，檔案不動。
import { attr, child, el, els, isEl, path as down, textOf, walk, withKids, type El, type Kid } from "../xml";
import { nvOf, placeholder, shapesOf } from "./file";
import { inner } from "./SlideArt";

// ---------- 換頁 ----------

export type TurnKind = "none" | "fade" | "push" | "wipe";
export interface Turn {
  /** other：檔案裡別的效果，播放時直接換 */
  kind: TurnKind | "other";
  /** 往哪個方向推、擦 */
  dir: Dir;
  /** 毫秒 */
  ms: number;
}
/** 從哪一邊來 */
export type Dir = "l" | "r" | "t" | "b";

const P14 = "http://schemas.microsoft.com/office/powerpoint/2010/main";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
/** 檔案裡寫的是往哪裡去，和從哪裡來相反 */
const TO: Record<Dir, string> = { l: "r", r: "l", t: "d", b: "u" };
const FROM: Record<string, Dir> = { r: "l", l: "r", d: "t", u: "b" };

const holds = (e: El, name: string) => e.name === name || (e.name === "mc:AlternateContent" && els(e).some((k) => child(k, name)));
const turnEl = (root: El) => {
  const e = els(root).find((k) => holds(k, "p:transition"));
  if (e?.name !== "mc:AlternateContent") return e;
  return child(child(e, "mc:Choice"), "p:transition") ?? child(child(e, "mc:Fallback"), "p:transition");
};
const effectOf = (t: El | undefined) => els(t).find((k) => k.name !== "p:sndAc" && k.name !== "p:extLst");

export function turnOf(root: El): Turn {
  const t = turnEl(root);
  const e = effectOf(t);
  const long = Object.entries(t?.attrs ?? {}).find(([k]) => k.endsWith(":dur"))?.[1];
  const ms = Number(long) || { slow: 1000, med: 750 }[attr(t, "spd") ?? ""] || 500;
  const kind = { "p:fade": "fade", "p:push": "push", "p:wipe": "wipe" }[e?.name ?? ""] as TurnKind | undefined;
  return { kind: kind ?? (e ? "other" : "none"), dir: FROM[attr(e, "dir") ?? "l"] ?? "r", ms };
}

/** 放在格式規定的位置：cSld、clrMapOvr、transition、timing、extLst */
function putPart(root: El, name: "p:transition" | "p:timing", next: El | null): El {
  const kids = root.kids.filter((k) => !isEl(k) || !holds(k, name));
  if (next) {
    const after = name === "p:transition" ? ["p:timing", "p:extLst"] : ["p:extLst"];
    const at = kids.findIndex((k) => isEl(k) && after.some((n) => holds(k, n)));
    kids.splice(at < 0 ? kids.length : at, 0, next);
  }
  return withKids(root, kids);
}

export function setTurn(root: El, c: { kind: TurnKind; ms: number }): El {
  const was = turnEl(root);
  const now = turnOf(root);
  // 自動換頁的時間、聲音照原樣留著
  const keep = els(was).filter((k) => k !== effectOf(was));
  const attrs = Object.fromEntries(Object.entries(was?.attrs ?? {}).filter(([k]) => k !== "spd" && !k.includes(":")));
  if (c.kind === "none") return putPart(root, "p:transition", Object.keys(attrs).length || keep.length ? el("p:transition", attrs, keep) : null);
  // 推入從右邊來、擦去從左邊開始；原本有方向的不變
  const dir = now.kind === c.kind ? now.dir : c.kind === "push" ? "r" : "l";
  const effect = el(`p:${c.kind}`, c.kind === "fade" || dir === "r" ? {} : { dir: TO[dir] });
  const spd = c.ms <= 500 ? "fast" : c.ms <= 750 ? "med" : "slow";
  const make = (more: Record<string, string | number>) => el("p:transition", { spd, ...attrs, ...more }, [effect, ...keep]);
  return putPart(
    root,
    "p:transition",
    el("mc:AlternateContent", { "xmlns:mc": MC }, [el("mc:Choice", { "xmlns:p14": P14, Requires: "p14" }, [make({ "p14:dur": Math.round(c.ms) })]), el("mc:Fallback", {}, [make({})])]),
  );
}

// ---------- 出現 ----------

export type Effect = "appear" | "fade" | "fly" | "wipe";
export type When = "click" | "with" | "after";
export interface Anim {
  /** 圖形的編號（p:cNvPr 的 id） */
  sp: string;
  /** 只有這一段；沒有是整個 */
  para?: number;
  effect: Effect;
  dir: Dir;
  when: When;
  ms: number;
  delay: number;
}
/** 一個物件的動畫；by：一段一段出來，parts 是每一段 */
export interface Entry {
  sp: string;
  by: boolean;
  parts: Anim[];
}

const PRESET: Record<string, Effect> = { 1: "appear", 10: "fade", 2: "fly", 22: "wipe" };
const ID: Record<Effect, number> = { appear: 1, fade: 10, fly: 2, wipe: 22 };
const SIDE: Record<string, Dir> = { 8: "l", 2: "r", 1: "t", 4: "b" };
const CODE: Record<Dir, number> = { l: 8, r: 2, t: 1, b: 4 };
const WIPE: Record<Dir, string> = { l: "left", r: "right", t: "up", b: "down" };

/** 圖形的編號；新舊兩種寫法包在一起的，兩份是同一個編號 */
export const spOf = (e: El): string | undefined => attr(child(nvOf(inner(e)), "p:cNvPr"), "id");
const hosts = (root: El) => new Map(shapesOf(root).flatMap(({ id, e }) => (spOf(e) ? [[spOf(e)!, { id, e: inner(e) }] as const] : [])));
const parasOf = (e: El | undefined) =>
  e?.name === "p:sp" ? els(child(e, "p:txBody"), "a:p").flatMap((p, i) => (els(p, "a:r").some((r) => textOf(child(r, "a:t") ?? "").trim()) || els(p, "a:fld").length ? [{ i, lvl: Number(attr(child(p, "a:pPr"), "lvl") ?? 0) }] : [])) : [];

const timingOf = (root: El) => els(root).find((k) => holds(k, "p:timing"));

/** 這一張的動畫，照順序；null 是有看不懂的 */
export function animsOf(root: El): Anim[] | null {
  const t = timingOf(root);
  if (!t) return [];
  if (t.name !== "p:timing") return null;
  try {
    return readTiming(t, hosts(root));
  } catch {
    return null;
  }
}
const no = (): never => {
  throw new Error("看不懂");
};
const delayOf = (c: El | undefined) => {
  const list = els(child(c, "p:stCondLst"), "p:cond");
  if (list.length !== 1 || Object.keys(list[0].attrs).some((k) => k !== "delay") || list[0].kids.some(isEl)) return no();
  const n = Number(attr(list[0], "delay"));
  return Number.isFinite(n) ? n : no();
};
const only = (e: El | undefined, names: string[]) => {
  if (!e || Object.keys(e.attrs).some((k) => !names.includes(k))) no();
  return e!;
};
function readTiming(t: El, known: ReturnType<typeof hosts>): Anim[] {
  if (els(child(t, "p:bldLst")).some((b) => b.name !== "p:bldP")) no();
  const top = child(down(t, "p:tnLst", "p:par", "p:cTn"), "p:childTnLst");
  if (!top) return [];
  const list = els(top);
  if (!list.length) return [];
  const main = child(list[0], "p:cTn");
  if (list.length > 1 || list[0].name !== "p:seq" || attr(main, "nodeType") !== "mainSeq") no();
  const out: Anim[] = [];
  const pars = (c: El | undefined) => els(child(c, "p:childTnLst")).map((p) => (p.name === "p:par" ? child(p, "p:cTn")! : no()));
  for (const click of pars(main))
    for (const group of pars(click))
      for (const c of pars(group)) {
        only(c, ["id", "presetID", "presetClass", "presetSubtype", "fill", "grpId", "nodeType"]);
        if (els(c).some((k) => k.name !== "p:stCondLst" && k.name !== "p:childTnLst")) no();
        const effect = attr(c, "presetClass") === "entr" ? PRESET[attr(c, "presetID") ?? ""] : undefined;
        const when = { clickEffect: "click", withEffect: "with", afterEffect: "after" }[attr(c, "nodeType") ?? ""] as When | undefined;
        const side = attr(c, "presetSubtype") ?? "0";
        const dir = effect === "fly" || effect === "wipe" ? SIDE[side] : "b";
        if (!effect || !when || !dir) return no();
        let ms = 0;
        const targets = new Set<string>();
        let para: number | undefined;
        for (const b of els(child(c, "p:childTnLst"))) {
          if (!["p:set", "p:animEffect", "p:anim"].includes(b.name)) no();
          const bhvr = child(b, "p:cBhvr");
          const tn = only(child(bhvr, "p:cTn"), ["id", "dur", "fill"]);
          if (b.name === "p:set") {
            if (textOf(down(bhvr, "p:attrNameLst", "p:attrName") ?? "") !== "style.visibility") no();
          } else ms = Math.max(ms, Number(attr(tn, "dur")) || no());
          const sp = child(child(bhvr, "p:tgtEl"), "p:spTgt");
          const inside = els(sp);
          const rg = down(sp, "p:txEl", "p:pRg");
          if (!sp || inside.length > 1 || (inside.length && (!rg || attr(rg, "st") !== attr(rg, "end")))) no();
          if (rg) para = Number(attr(rg, "st"));
          targets.add(`${attr(sp, "spid")}/${para ?? ""}`);
        }
        const sp = [...targets][0]?.split("/")[0];
        if (targets.size !== 1 || !known.has(sp)) no();
        out.push({ sp, ...(para === undefined ? {} : { para }), effect, dir, when, ms: effect === "appear" ? 0 : ms, delay: delayOf(c) });
      }
  return out;
}

/** 同一個文字框接在一起的幾段算一項 */
export function entriesOf(list: Anim[]): Entry[] {
  const out: Entry[] = [];
  for (const a of list) {
    const was = out[out.length - 1];
    if (a.para !== undefined && was?.by && was.sp === a.sp && a.para > was.parts[was.parts.length - 1].para!) was.parts.push(a);
    else out.push({ sp: a.sp, by: a.para !== undefined, parts: [a] });
  }
  return out;
}
export const flatten = (list: Entry[]): Anim[] => list.flatMap((e) => e.parts);

/** 一段一段：最外層的重點各一次，下一層跟著一起 */
function split(root: El, a: Anim): Anim[] {
  const ps = parasOf(hosts(root).get(a.sp)?.e);
  const top = Math.min(...ps.map((p) => p.lvl));
  return ps.map((p, n) => ({ ...a, para: p.i, when: n === 0 ? a.when : p.lvl > top ? "with" : a.when, delay: n ? 0 : a.delay }));
}
export const canSplit = (e: El | undefined) => parasOf(e && inner(e)).length > 1;

/** 改一個物件的動畫；effect 是 null 就拿掉 */
export function setAnim(root: El, sp: string, c: { effect?: Effect | null; dir?: Dir; when?: When; ms?: number; by?: boolean }): El {
  const list = entriesOf(animsOf(root) ?? []);
  const at = list.findIndex((e) => e.sp === sp);
  if (c.effect === null) return writeAnims(root, flatten(list.filter((e) => e.sp !== sp)));
  const was = list[at]?.parts[0];
  const base: Anim = was ?? { sp, effect: "fade", dir: "b", when: "click", ms: 500, delay: 0 };
  const effect = c.effect ?? base.effect;
  // 換效果：飛入從下面、擦入從左邊開始
  const dir = c.dir ?? (effect === base.effect && was ? base.dir : effect === "wipe" ? "l" : "b");
  const ms = effect === "appear" ? 0 : (c.ms ?? (base.ms || 500));
  const next: Anim = { ...base, effect, dir, ms, when: c.when ?? base.when, para: undefined };
  const by = c.by ?? list[at]?.by ?? false;
  let entry: Entry;
  if (by && (!list[at]?.by || c.when)) entry = { sp, by, parts: split(root, next) };
  else if (by) entry = { sp, by, parts: list[at].parts.map((p) => ({ ...p, effect, dir, ms })) };
  else entry = { sp, by, parts: [next] };
  return writeAnims(root, flatten(at < 0 ? [...list, entry] : list.map((e, i) => (i === at ? entry : e))));
}
export function moveAnim(root: El, from: number, to: number): El {
  const list = entriesOf(animsOf(root) ?? []);
  const [it] = list.splice(from, 1);
  list.splice(to > from ? to - 1 : to, 0, it);
  return writeAnims(root, flatten(list));
}
export const clearAnims = (root: El) => putPart(root, "p:timing", null);

/** 物件刪了、字改了：動畫跟著改，不要留下指到不存在的東西 */
export function tidy(old: El, root: El): El {
  const t = timingOf(root);
  if (!t || old === root) return root;
  const now = hosts(root);
  const list = timingOf(old) === t ? animsOf(old) : null;
  if (list) {
    const was = hosts(old);
    let changed = false;
    const next = entriesOf(list).flatMap((e): Entry[] => {
      const h = now.get(e.sp);
      if (!h) return (changed = true), [];
      if (!e.by || h.e === was.get(e.sp)?.e) return [e];
      const had = parasOf(was.get(e.sp)?.e).map((p) => p.i);
      const ps = parasOf(h.e).map((p) => p.i);
      if (had.join() === ps.join()) return [e];
      changed = true;
      // 本來每一段都有：照新的段落重排；只有幾段的留下還在的
      const all = had.join() === e.parts.map((p) => p.para).join();
      const parts = all ? split(root, { ...e.parts[0], para: undefined }) : e.parts.filter((p) => ps.includes(p.para!));
      return parts.length ? [{ ...e, parts }] : [];
    });
    return changed ? writeAnims(root, flatten(next)) : root;
  }
  // 看不懂的：只拿掉指到不存在的東西的那幾個
  const ids = new Set<string>();
  walk(child(child(root, "p:cSld"), "p:spTree")!, (e) => void (e.name === "p:cNvPr" && ids.add(attr(e, "id") ?? "")));
  const lost = (e: El) => {
    let any = false;
    walk(e, (k) => void (k.name === "p:spTgt" && !ids.has(attr(k, "spid") ?? "") && (any = true)));
    return any;
  };
  if (!lost(t) && !els(child(t, "p:bldLst")).some((b) => !ids.has(attr(b, "spid") ?? ""))) return root;
  const prune = (e: El): El | null => {
    if (/^p:bld(P|Graphic|Dgm|OleChart)$/.test(e.name) && !ids.has(attr(e, "spid") ?? "")) return null;
    const c = child(e, "p:cTn") ?? child(child(e, "p:cMediaNode"), "p:cTn");
    if ((c && attr(c, "presetClass") && lost(e)) || (/^p:(video|audio)$/.test(e.name) && lost(e))) return null;
    const kids = e.kids.flatMap((k): Kid[] => {
      const x = isEl(k) ? prune(k) : k;
      return x === null ? [] : [x];
    });
    if (kids.length === e.kids.length && kids.every((k, i) => k === e.kids[i])) return e;
    // 空的外層一起拿掉
    if (["p:childTnLst", "p:bldLst"].includes(e.name) && !kids.some(isEl)) return null;
    if ((e.name === "p:par" || e.name === "p:seq") && !child(kids.find((k): k is El => isEl(k) && k.name === "p:cTn"), "p:childTnLst")) return null;
    if (e.name === "p:tnLst" && !kids.some(isEl)) return null;
    return withKids(e, kids);
  };
  const next = prune(t);
  return putPart(root, "p:timing", next && (next.name !== "p:timing" || child(next, "p:tnLst")) ? next : null);
}

// ---------- 播放的步驟 ----------

export interface Cue extends Anim {
  /** 存檔用：同一個圖形的第幾組 */
  grp?: number;
  /** 這一步開始後幾毫秒 */
  at: number;
}
/** 第 0 步是一進來就自己演的，之後每一步按一下 */
export function stepsOf(list: Anim[]): Cue[][] {
  const steps: Cue[][] = [[]];
  let base = 0;
  let end = 0;
  for (const a of list) {
    if (a.when === "click") (steps.push([]), (base = end = 0));
    else if (a.when === "after") base = end;
    steps[steps.length - 1].push({ ...a, at: base + a.delay });
    end = Math.max(end, base + a.delay + a.ms);
  }
  return steps;
}

/** 照 PowerPoint 的寫法整份重寫 */
export function writeAnims(root: El, list: Anim[]): El {
  if (!list.length) return clearAnims(root);
  const known = hosts(root);
  let n = 2;
  const id = () => ++n;
  const cond = (delay: number | string) => el("p:stCondLst", {}, [el("p:cond", { delay })]);
  const par = (attrs: Record<string, string | number | undefined>, start: El, kids: El[]) => el("p:par", {}, [el("p:cTn", attrs, [start, el("p:childTnLst", {}, kids)])]);
  // 同一個圖形有好幾個動畫時，每一個一組編號
  const groups = new Map<string, number>();
  const blds: El[] = [];
  const tagged: (Anim & { grp?: number })[] = list.map((a) => ({ ...a }));
  for (const e of entriesOf(tagged)) {
    const h = known.get(e.sp)?.e;
    if (h?.name !== "p:sp") continue;
    const g = groups.get(e.sp) ?? 0;
    groups.set(e.sp, g + 1);
    e.parts.forEach((p: Anim & { grp?: number }) => (p.grp = g));
    const plain = placeholder(h) || attr(down(h, "p:nvSpPr", "p:cNvSpPr"), "txBox") === "1";
    blds.push(el("p:bldP", { spid: e.sp, grpId: g, ...(e.by ? { build: "p" } : plain ? {} : { animBg: 1 }) }));
  }
  const effectEl = (a: Cue): El => {
    const own = id();
    const tgt = () => el("p:tgtEl", {}, [el("p:spTgt", { spid: a.sp }, a.para === undefined ? [] : [el("p:txEl", {}, [el("p:pRg", { st: a.para, end: a.para })])])]);
    const names = (s: string) => el("p:attrNameLst", {}, [el("p:attrName", {}, [s])]);
    const kids = [el("p:set", {}, [el("p:cBhvr", {}, [el("p:cTn", { id: id(), dur: 1, fill: "hold" }, [cond(0)]), tgt(), names("style.visibility")]), el("p:to", {}, [el("p:strVal", { val: "visible" })])])];
    if (a.effect === "fade" || a.effect === "wipe") kids.push(el("p:animEffect", { transition: "in", filter: a.effect === "fade" ? "fade" : `wipe(${WIPE[a.dir]})` }, [el("p:cBhvr", {}, [el("p:cTn", { id: id(), dur: a.ms }), tgt()])]));
    if (a.effect === "fly") {
      const from = { x: { l: "0-#ppt_w/2", r: "1+#ppt_w/2", t: "#ppt_x", b: "#ppt_x" }[a.dir], y: { l: "#ppt_y", r: "#ppt_y", t: "0-#ppt_h/2", b: "1+#ppt_h/2" }[a.dir] };
      for (const k of ["x", "y"] as const) {
        const tav = (tm: number, val: string) => el("p:tav", { tm }, [el("p:val", {}, [el("p:strVal", { val })])]);
        kids.push(el("p:anim", { calcmode: "lin", valueType: "num" }, [el("p:cBhvr", { additive: "base" }, [el("p:cTn", { id: id(), dur: a.ms, fill: "hold" }), tgt(), names(`ppt_${k}`)]), el("p:tavLst", {}, [tav(0, from[k]), tav(100000, `#ppt_${k}`)])]));
      }
    }
    const side = a.effect === "fly" || a.effect === "wipe" ? CODE[a.dir] : 0;
    return par({ id: own, presetID: ID[a.effect], presetClass: "entr", presetSubtype: side, fill: "hold", grpId: a.grp, nodeType: `${a.when}Effect` }, cond(a.delay), kids);
  };
  const clicks = stepsOf(tagged).flatMap((cues, i) => {
    if (!cues.length) return [];
    const outer = id();
    const inside: El[] = [];
    let k = 0;
    while (k < cues.length) {
      const group = id();
      const base = cues[k].at - cues[k].delay;
      const kids = [effectEl(cues[k++])];
      while (k < cues.length && cues[k].when === "with") kids.push(effectEl(cues[k++]));
      inside.push(par({ id: group, fill: "hold" }, cond(base), kids));
    }
    const start = i ? cond("indefinite") : el("p:stCondLst", {}, [el("p:cond", { delay: "indefinite" }), el("p:cond", { evt: "onBegin", delay: 0 }, [el("p:tn", { val: 2 })])]);
    return [par({ id: outer, fill: "hold" }, start, inside)];
  });
  const move = (name: string, evt: string) => el(name, {}, [el("p:cond", { evt, delay: 0 }, [el("p:tgtEl", {}, [el("p:sldTgt")])])]);
  const seq = el("p:seq", { concurrent: 1, nextAc: "seek" }, [el("p:cTn", { id: 2, dur: "indefinite", nodeType: "mainSeq" }, [el("p:childTnLst", {}, clicks)]), move("p:prevCondLst", "onPrev"), move("p:nextCondLst", "onNext")]);
  const root_ = el("p:par", {}, [el("p:cTn", { id: 1, dur: "indefinite", restart: "never", nodeType: "tmRoot" }, [el("p:childTnLst", {}, [seq])])]);
  return putPart(root, "p:timing", el("p:timing", {}, [el("p:tnLst", {}, [root_]), ...(blds.length ? [el("p:bldLst", {}, blds)] : [])]));
}

// ---------- 名稱 ----------

export const EFFECTS: [Effect, string][] = [["appear", "直接"], ["fade", "淡入"], ["fly", "飛入"], ["wipe", "擦入"]];
export const WHENS: [When, string][] = [["click", "按一下"], ["with", "和前一個一起"], ["after", "接在前一個後面"]];

/** 給人看的名字：裡面的字，沒有字就用種類 */
export function nameOf(root: El, sp: string): string {
  const all = hosts(root);
  const e = all.get(sp)?.e;
  if (!e) return "";
  const words = (x: El | undefined) => els(child(x, "p:txBody"), "a:p").map((p) => els(p, "a:r").map((r) => textOf(child(r, "a:t") ?? "")).join("")).filter((t) => t.trim());
  const type = attr(placeholder(e), "type");
  if (e.name === "p:sp") {
    const mine = words(e);
    if (placeholder(e) && !/title/i.test(type ?? "") && mine.length > 1) {
      const title = words([...all.values()].find((h) => /title/i.test(attr(placeholder(h.e), "type") ?? ""))?.e)[0];
      return title ? `${title}的重點` : mine[0];
    }
    return mine[0]?.trim() || "圖形";
  }
  if (e.name === "p:graphicFrame") return down(e, "a:graphic", "a:graphicData", "a:tbl") ? "表格" : "圖表";
  return { "p:pic": "圖片", "p:cxnSp": "線條", "p:grpSp": "群組" }[e.name] ?? "物件";
}
export function noteOf(e: Entry): string {
  const a = e.parts[0];
  const clicks = e.parts.filter((p) => p.when === "click").length;
  const when = WHENS.find(([w]) => w === a.when)![1];
  if (e.by) return `一點一點出來・${clicks ? `${clicks} 下` : when}`;
  return `${EFFECTS.find(([k]) => k === a.effect)![1]}・${when}`;
}
/** 下一步會出現什麼（講者畫面） */
export function cueName(root: El, list: Anim[], step: number): string {
  const a = stepsOf(list)[step]?.[0];
  if (!a) return "";
  if (a.para === undefined) return `「${nameOf(root, a.sp)}」出現`;
  const e = entriesOf(list).find((x) => x.parts.some((p) => p.sp === a.sp && p.para === a.para))!;
  return `第 ${e.parts.filter((p) => p === e.parts[0] || p.when !== "with").findIndex((p) => p.para === a.para) + 1} 個重點出現`;
}
/** 圖形在畫面上的位置（data-shape） */
export const placesOf = (root: El) => new Map([...hosts(root)].map(([sp, h]) => [sp, h.id]));
