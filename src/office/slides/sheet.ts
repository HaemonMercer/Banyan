// 有版面的「我的主題」（Design/office-spec.md 第 7 節 D「連版面一起存」）。
// 主題檔是一份沒有投影片的 PowerPoint：存的時候把母片、版面搬進空白的檔案，套用時搬進簡報，走同一段程式。
import type { SlideThemeData } from "../../store/model";
import { attr, child, isEl, setChild, withAttrs, withKids, type El } from "../xml";
import { REL_NS, type Rel } from "../pkg";
import { blankSlides, editShape, isShape, placeholder, readBox, setBox, shapesOf, SlideFile, xfrmOf, type Deck, type Layout, type Plan, type Slide } from "./file";
import { markOf, signed, sumOf, withMark, type Mark } from "./mark";
import { frameKeys, numbered, numOn, recrop, relayout } from "./plan";
import type { Look } from "./theme";

export const MAX_SHEET = 20 * 1024 * 1024;
const code = () => crypto.randomUUID().slice(0, 13);

interface Bit {
  root: El;
  rels: Rel[];
}
interface Kit {
  top: Bit;
  plans: Bit[];
}

// ---------- 搬過去 ----------

const SOFT = /^(a:hlink\w*|p:custDataLst|p:bg|[ap]:ext|p:controls|p:timing|p:transition)$/;
/** 連到沒有搬過來的東西（圖表、其他投影片）：連結拿掉，圖形整個拿掉 */
function prune(e: El, lost: Set<string>): El {
  const uses = (x: El): boolean => Object.entries(x.attrs).some(([k, v]) => k.startsWith("r:") && lost.has(v)) || x.kids.some((k) => isEl(k) && uses(k));
  const go = (x: El): El =>
    withKids(x, x.kids.flatMap((k) => {
      if (!isEl(k) || !uses(k)) return [k];
      if (SOFT.test(k.name)) return [];
      const next = go(k);
      return isShape(k) && k.name !== "p:grpSp" && uses(next) ? [] : [next];
    }));
  return uses(e) ? go(e) : e;
}

/** 大小不同的投影片：位置照比例，標誌和圖形不變形，貼著邊或橫跨整張的還是貼著 */
function fitted(root: El, from: SlideFile, to: SlideFile): El {
  const kx = to.w / from.w;
  const ky = to.h / from.h;
  if (Math.abs(kx - 1) < 0.005 && Math.abs(ky - 1) < 0.005) return root;
  const k = Math.min(kx, ky);
  const axis = (at: number, len: number, all: number, by: number): [number, number] => {
    const n = len * (len > all * 0.6 ? by : k);
    return [at <= 1 ? at * by : at + len >= all - 1 ? (at + len) * by - n : (at + len / 2) * by - n / 2, n];
  };
  let next = root;
  for (const { id, e } of shapesOf(root)) {
    const b = readBox(xfrmOf(e));
    if (!b) continue;
    const pic = e.name === "p:pic" && !(b.w > from.w * 0.6 && b.h > from.h * 0.6);
    const [x, w] = placeholder(e) ? [b.x * kx, b.w * kx] : axis(b.x, b.w, pic ? Infinity : from.w, kx);
    const [y, h] = placeholder(e) ? [b.y * ky, b.h * ky] : axis(b.y, b.h, pic ? Infinity : from.h, ky);
    const now = { ...b, x, y, w, h };
    next = editShape(next, id, (o) => (e.name === "p:pic" ? recrop(setBox(o, now), b, now) : setBox(o, now)));
  }
  if (Math.abs(ky - 1) < 0.005) return next;
  // 整張變大變小：字和縮排也是
  const text = (e: El): El => {
    const at = ["sz", "marL", "indent"].filter((a) => /^a:(lvl\dpPr|pPr|defRPr|rPr|endParaRPr)$/.test(e.name) && attr(e, a));
    const kids = e.kids.map((c) => (isEl(c) ? text(c) : c));
    const own = at.length ? withAttrs(e, Object.fromEntries(at.map((a) => [a, Math.round(Number(attr(e, a)) * ky / (a === "sz" ? 100 : 1)) * (a === "sz" ? 100 : 1)]))) : e;
    return at.length || kids.some((c, i) => c !== e.kids[i]) ? withKids(own, kids) : e;
  };
  return text(next);
}

/** 圖片抄到 to，母片和版面改成可以直接放進去的樣子 */
async function carry(from: SlideFile, top: Bit, plans: Bit[], to: SlideFile): Promise<Kit> {
  const one = async ({ root, rels }: Bit): Promise<Bit> => {
    const keep: Rel[] = [];
    const lost = new Set<string>();
    for (const r of rels) {
      if (["slideMaster", "slideLayout", "theme"].includes(r.type)) continue;
      const target = r.external ? r.target : /\/media\//.test(r.target) ? await to.pkg.take(from.pkg, r.target) : null;
      if (target) keep.push({ ...r, target });
      else lost.add(r.id);
    }
    return { root: fitted(prune(setChild(root, "p:sldLayoutIdLst", null), lost), from, to), rels: keep };
  };
  const out: Kit = { top: await one(top), plans: [] };
  for (const p of plans) out.plans.push(await one(p));
  return out;
}

const withRel = (rels: Rel[], type: string, target: string): Rel[] => {
  let n = rels.length + 1;
  while (rels.some((r) => r.id === `rId${n}`)) n++;
  return [...rels, { id: `rId${n}`, type, full: `${REL_NS}/${type}`, target, external: false }];
};

/** 舊的版面對到新的哪一個：同一個來源、名字一樣、框一樣；都沒有是 undefined */
export function matchLayout(old: Layout, list: Layout[]): Layout | undefined {
  const id = markOf(old.root)?.id;
  const keys = frameKeys(old.root);
  const alike = list.filter((l) => frameKeys(l.root) === keys);
  return (
    (id ? list.find((l) => markOf(l.root)?.id === id) : undefined) ??
    (old.name.trim() ? list.find((l) => l.name.trim() === old.name.trim()) : undefined) ??
    alike.find((l) => attr(l.root, "type") === attr(old.root, "type")) ??
    alike[0]
  );
}

export interface Dressed {
  change: Deck;
  /** 換了版面、留著原本版面的張數 */
  moved: number;
  kept: number;
}
/** part：換掉哪一組母片；其他組一起併過來 */
function merge(file: SlideFile, deck: Deck, kit: Kit, look: Look, part: string): Dressed {
  file.show(deck);
  const old = file.layouts;
  const m = file.masterAt(part) ?? [...old.values()][0].master;
  const clr = child(m.root, "p:clrMap");
  const topRoot = clr ? setChild(kit.top.root, "p:clrMap", clr) : kit.top.root;
  const top = { part: m.part, root: signed(topRoot, "top"), rels: withRel(kit.top.rels, "theme", m.rels.find((r) => r.type === "theme")!.target) };
  const fresh = kit.plans.map((p): Plan => ({ part: file.planName(), master: m.part, root: signed(p.root, markOf(p.root)?.id ?? code()), rels: withRel(p.rels, "slideMaster", m.part) }));
  const now: Deck = { slides: deck.slides, look, plans: fresh, tops: [top] };
  file.show(now);
  const list = [...file.layouts.values()];
  // 更新同一個主題：自己加的版面留著，不去對名字
  const again = !!deck.look?.custom?.sheet && deck.look.id === look.id;
  const to = new Map<string, Layout>();
  const stay: Plan[] = [];
  const used = new Set(deck.slides.map((s) => s.rels.find((r) => r.type === "slideLayout")?.target));
  for (const p of file.allPlans(deck)) {
    if (!used.has(p.part)) continue;
    const mark = markOf(p.root);
    const hit = again && (!mark || mark.kept) ? undefined : matchLayout(old.get(p.part)!, list);
    if (hit) to.set(p.part, hit);
    else stay.push({ ...p, master: m.part, root: signed(p.root, mark?.id ?? code(), true), rels: p.rels.map((r) => (r.type === "slideMaster" ? { ...r, target: m.part } : r)) });
  }
  let moved = 0;
  const slides = deck.slides.map((s): Slide => {
    const part = s.rels.find((r) => r.type === "slideLayout")?.target ?? "";
    const l = to.get(part);
    if (!l) return s;
    moved++;
    const next = relayout(s, old.get(part), l);
    return child(l.root, "p:hf") ? numbered(next, l.root, numOn(l.root)) : next;
  });
  file.show(deck);
  return { change: { slides, look, plans: [...fresh, ...stay], tops: [top] }, moved, kept: slides.length - moved };
}

// ---------- 套用 ----------

const kits = new WeakMap<SlideFile, Map<SlideFile, Promise<Kit>>>();
/** 先把圖片搬進來（要一點時間），回傳的函式再換到當時的簡報上 */
export async function dress(file: SlideFile, sheet: SlideFile): Promise<(deck: Deck, look: Look, part: string) => Dressed> {
  let mine = kits.get(file);
  if (!mine) kits.set(file, (mine = new Map()));
  let kit = mine.get(sheet);
  if (!kit) {
    const ls = [...sheet.layouts.values()];
    if (!ls.length) throw new Error("主題檔沒有版面");
    mine.set(sheet, (kit = carry(sheet, ls[0].master, ls.filter((l) => l.master === ls[0].master), file)));
  }
  const ready = await kit;
  return (deck, look, part) => merge(file, deck, ready, look, part);
}

// ---------- 存起來 ----------

export interface Packed {
  blob: Blob;
  layouts: number;
  /** 記下現在的樣子已經存起來了 */
  mark(deck: Deck): Pick<Deck, "plans" | "tops">;
}
/** part 這一組的母片和版面做成主題檔 */
export async function pack(file: SlideFile, deck: Deck, part: string, custom: SlideThemeData): Promise<Packed> {
  const m = file.masterAt(part)!;
  const seen = new Set<string>();
  const marks = new Map<string, Mark>();
  const mine = file.allPlans(deck).filter((p) => p.master === part);
  for (const p of mine) {
    let id = markOf(p.root)?.id;
    if (!id || seen.has(id)) id = code();
    seen.add(id);
    marks.set(p.part, { id, sum: sumOf(p.root) });
  }
  const top: Mark = { id: "top", sum: sumOf(m.root) };
  const f = await SlideFile.open(await blankSlides(file.w, file.h));
  try {
    const kit = await carry(file, m, mine.map((p) => ({ root: withMark(p.root, marks.get(p.part)!), rels: p.rels })), f);
    const { change } = merge(f, { slides: [] }, kit, { id: "", custom }, [...f.layouts.values()][0].master.part);
    const blob = await f.save(change);
    return {
      blob,
      layouts: mine.length,
      mark: (d) => {
        file.show(d);
        const now = file.masterAt(part);
        return {
          plans: file.allPlans(d).map((p) => (marks.has(p.part) ? { ...p, root: withMark(p.root, marks.get(p.part)!) } : p)),
          tops: now ? file.withTop(d, { part, root: withMark(now.root, top), rels: now.rels }) : d.tops,
        };
      },
    };
  } finally {
    f.close();
  }
}

export interface Drift {
  /** 改過的、自己加的、刪掉的版面數 */
  changed: number;
  added: number;
  gone: number;
  /** 「主題」那一格改過 */
  top: boolean;
}
/** 用了有版面的主題之後，自己改過什麼 */
export function driftOf(file: SlideFile, deck: Deck): Drift | null {
  const c = deck.look?.custom;
  const top = c?.sheet ? [...file.layouts.values()].map((l) => l.master).find((m) => markOf(m.root)) : undefined;
  if (!top) return null;
  const marks = file.allPlans(deck).filter((p) => p.master === top.part).map((p) => ({ m: markOf(p.root), root: p.root }));
  const from = marks.filter(({ m }) => m && !m.kept);
  return {
    changed: from.filter(({ m, root }) => m!.sum !== sumOf(root)).length,
    added: marks.filter(({ m }) => !m).length,
    gone: Math.max(0, (c!.layouts ?? 0) - from.length),
    top: markOf(top.root)!.sum !== sumOf(top.root),
  };
}
export const drifted = (d: Drift | null) => !!d && (d.top || d.changed + d.added + d.gone > 0);

/** 這一組用到幾張圖片 */
export const pictures = (file: SlideFile, part: string) =>
  new Set([...file.layouts.values()].filter((l) => l.master.part === part).flatMap((l) => [...l.rels, ...l.master.rels]).filter((r) => r.type === "image").map((r) => r.target)).size;
