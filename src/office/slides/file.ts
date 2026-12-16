// 一份打開的 PowerPoint：每張投影片是一棵不可變的 XML，改一個地方就換一棵新的；復原就是換回上一份 Deck。
import { Package, PPTX, readTheme, REL_NS, type Rel, type Theme } from "../pkg";
import { attr, child, el, els, esc, isEl, parseBit, path as down, setChild, textOf, walk, withAttrs, withKids, writeXml, xmlText, type El, type Kid, type Xml } from "../xml";
import { BadFile, Zip } from "../zip";
import { coreXml } from "../word/file";
import { readLook, themed, type Look } from "./theme";

export interface Slide {
  key: string;
  /** 原檔裡的部分；新的投影片是 null */
  part: string | null;
  /** 原本的 p:sldId（保留編號） */
  ref: El | null;
  head: string;
  root: El;
  rels: Rel[];
  /** 講稿，一段一行 */
  notes?: string;
}
export interface Deck {
  slides: Slide[];
  /** 換過的主題；null 是檔案原本的，沒寫是沒動過 */
  look?: Look | null;
  /** 改過的版面，照清單的順序；沒寫是沒動過 */
  plans?: Plan[];
  /** 改過的母片（畫面上叫「主題」）；沒寫是沒動過 */
  tops?: Top[];
}
export interface Top {
  part: string;
  root: El;
  rels: Rel[];
}
/** 一個版面在檔案裡的樣子 */
export interface Plan {
  part: string;
  /** 母片所在的部分 */
  master: string;
  root: El;
  rels: Rel[];
}
export interface Master {
  root: El;
  part: string;
  rels: Rel[];
  theme: Theme;
  map: Record<string, string>;
}
export interface Layout {
  root: El;
  part: string;
  rels: Rel[];
  name: string;
  master: Master;
}

export const PX = 9525;
const tree = (root: El) => down(root, "p:cSld", "p:spTree");
let seq = 0;
const newKey = () => `s${++seq}`;

export class SlideFile {
  private base = new Map<string, Layout>();
  /** 母片 → 主題所在的部分 */
  private themes = new Map<string, { part: string; xml: Xml; map: Record<string, string> }>();
  private look: Deck["look"];
  /** 主題 → 母片的內容 → 換過主題的母片；undefined 是主題沒動過 */
  private views = new Map<Look | null | undefined, Map<El, Master>>();
  private plans: Deck["plans"];
  private tops: Deck["tops"];
  private view?: { look: Deck["look"]; plans: Deck["plans"]; tops: Deck["tops"]; map: Map<string, Layout> };
  private made = new WeakMap<Plan, Layout>();
  private cards = new WeakMap<El, Slide>();
  private bare = new WeakMap<Master, Layout>();
  private lone = new WeakMap<Master, Layout>();
  /** 新版面用過的部分名字 */
  private given = new Set<string>();
  deck: Deck = { slides: [] };
  w = 1280;
  h = 720;
  private pres!: Xml;
  private first!: Deck;
  /** 新投影片存檔時用的部分名字 */
  private names = new Map<string, string>();
  /** 原檔裡每一張的講稿 */
  private noted = new Map<string, { part: string; xml: Xml; text: string }>();

  private constructor(readonly pkg: Package) {}

  static async open(data: Blob | ArrayBuffer): Promise<SlideFile> {
    const pkg = await Package.open(data instanceof Blob ? await data.arrayBuffer() : data);
    const f = new SlideFile(pkg);
    const pres = await pkg.xml(pkg.main);
    if (!pres || pres.root.name !== "p:presentation") throw new BadFile("broken");
    f.pres = pres;
    const sz = child(pres.root, "p:sldSz");
    f.w = Math.round(Number(attr(sz, "cx") ?? 12192000) / PX);
    f.h = Math.round(Number(attr(sz, "cy") ?? 6858000) / PX);
    const rels = await pkg.rels(pkg.main);
    const masters = new Map<string, Master>();
    const layout = async (part: string) => {
      const had = f.base.get(part);
      if (had) return had;
      const x = await pkg.xml(part);
      const own = await pkg.rels(part);
      const mp = own.find((r) => r.type === "slideMaster")?.target ?? "";
      let m = masters.get(mp);
      if (!m) {
        const mx = await pkg.xml(mp);
        const mr = mx ? await pkg.rels(mp) : [];
        const tp = mr.find((r) => r.type === "theme")?.target;
        const tx = await pkg.xml(tp);
        m = { root: mx?.root ?? el("p:sldMaster"), part: mp, rels: mr, theme: readTheme(tx), map: child(mx?.root, "p:clrMap")?.attrs ?? {} };
        if (tp && tx) f.themes.set(mp, { part: tp, xml: tx, map: m.map });
        masters.set(mp, m);
      }
      const l: Layout = { root: x?.root ?? el("p:sldLayout"), part, rels: own, name: attr(child(x?.root, "p:cSld"), "name") ?? "", master: m };
      f.base.set(part, l);
      return l;
    };
    // 先照母片的順序讀版面配置，選單才有固定的順序
    for (const m of rels.filter((r) => r.type === "slideMaster")) {
      const ls = (await pkg.rels(m.target)).filter((r) => r.type === "slideLayout");
      const ids = els(child((await pkg.xml(m.target))?.root, "p:sldLayoutIdLst"), "p:sldLayoutId").map((x) => attr(x, "r:id"));
      const rank = (r: Rel) => (ids.includes(r.id) ? ids.indexOf(r.id) : ids.length);
      for (const l of ls.sort((a, b) => rank(a) - rank(b))) await layout(l.target);
    }
    const slides: Slide[] = [];
    for (const ref of els(child(pres.root, "p:sldIdLst"), "p:sldId")) {
      const part = rels.find((r) => r.id === attr(ref, "r:id"))?.target;
      const x = await pkg.xml(part);
      if (!part || !x) continue;
      const own = await pkg.rels(part);
      const lp = own.find((r) => r.type === "slideLayout")?.target;
      if (lp) await layout(lp);
      const key = newKey();
      const np = own.find((r) => r.type === "notesSlide")?.target;
      const nx = await pkg.xml(np).catch(() => null);
      const notes = nx ? notesText(nx.root) : "";
      if (np && nx) f.noted.set(key, { part: np, xml: nx, text: notes });
      slides.push({ key, part, ref, head: x.head, root: x.root, rels: own, notes });
    }
    f.look = [...f.themes.values()].map((t) => readLook(t.xml.root)).find((l) => l) ?? undefined;
    f.deck = f.first = { slides, look: f.look };
    return f;
  }

  /** 畫面用哪一個主題、哪些版面；之後的 layouts、layoutOf 都是換過的 */
  show({ look, plans, tops }: Pick<Deck, "look" | "plans" | "tops">) {
    this.look = look;
    this.plans = plans;
    this.tops = tops;
    // 調顏色時每動一下就是一個新的
    if (this.views.size > 24) this.views.clear();
  }
  /** 檔案原本的主題顏色，給「換回原本的主題」的縮圖 */
  original(m: Master): Record<string, string> {
    const t = this.themes.get(m.part);
    return t ? readTheme(themed(t.xml, null, t.map)).colors : m.theme.colors;
  }
  private dirty = (look: Deck["look"]): look is Look | null => look !== undefined && look !== this.first.look;
  get layouts(): Map<string, Layout> {
    const { look, plans, tops } = this;
    const other = this.dirty(look);
    if (!other && !plans && !tops) return this.base;
    if (this.view && this.view.look === look && this.view.plans === plans && this.view.tops === tops) return this.view.map;
    const key = other ? (look as Look | null) : undefined;
    let masters = this.views.get(key);
    if (!masters) this.views.set(key, (masters = new Map()));
    const of = (m: Master) => {
      const top = tops?.find((x) => x.part === m.part);
      const root = top?.root ?? m.root;
      if (!other && root === m.root) return m;
      const t = other && this.themes.get(m.part);
      if (!masters.has(root)) masters.set(root, { ...m, root, rels: top?.rels ?? m.rels, ...(t && { theme: readTheme(themed(t.xml, look as Look | null, t.map)) }) });
      return masters.get(root)!;
    };
    const base = [...this.base.values()];
    const map = new Map<string, Layout>();
    for (const p of plans ?? this.allPlans({ slides: [] })) {
      const was = this.base.get(p.part);
      const master = of(base.find((l) => l.master.part === p.master)!.master);
      let l = was && was.root === p.root && was.rels === p.rels && was.master === master ? was : this.made.get(p);
      // 同一個版面沒變就用同一個物件，縮圖才不用重畫
      if (!l || l.master !== master) this.made.set(p, (l = { root: p.root, part: p.part, rels: p.rels, name: attr(child(p.root, "p:cSld"), "name") ?? "", master }));
      map.set(p.part, l);
    }
    this.view = { look, plans, tops, map };
    return map;
  }
  private basePlans?: Plan[];
  allPlans = (deck: Deck): Plan[] => deck.plans ?? (this.basePlans ??= [...this.base.values()].map((l) => ({ part: l.part, master: l.master.part, root: l.root, rels: l.rels })));
  /** 新的版面要用的名字 */
  planName(): string {
    let n = this.base.size;
    let name: string;
    do name = `ppt/slideLayouts/slideLayout${++n}.xml`;
    while (this.pkg.has(name) || this.given.has(name));
    this.given.add(name);
    return name;
  }

  /** 這個部分是母片的話，現在的樣子 */
  masterAt(part: string | null | undefined): Master | undefined {
    for (const l of this.layouts.values()) if (l.master.part === part) return l.master;
  }
  /** 換掉一個母片的內容 */
  withTop(deck: Deck, top: Top): Top[] {
    return [...(deck.tops ?? []).filter((t) => t.part !== top.part), top];
  }

  /** 編輯主題和版面時，把版面、母片當成一張投影片：key 是它的部分名字。版面往上找是母片，母片上面沒有了 */
  asSlide(part: string | null): Slide | undefined {
    const l = part ? (this.layouts.get(part) ?? this.masterAt(part)) : undefined;
    if (!l) return undefined;
    let s = this.cards.get(l.root);
    if (!s || s.key !== l.part || s.rels !== l.rels) this.cards.set(l.root, (s = { key: l.part, part: null, ref: null, head: "", root: l.root, rels: l.rels }));
    return s;
  }
  layoutOf = (s: Slide): Layout | undefined => {
    const own = this.layouts.get(s.key);
    const top = own ? undefined : this.masterAt(s.key);
    if (top) {
      let l = this.lone.get(top);
      if (!l) this.lone.set(top, (l = { root: el("p:sldLayout", { showMasterSp: 0 }), part: "", rels: [], name: "", master: top }));
      return l;
    }
    if (!own) return this.layouts.get(s.rels.find((r) => r.type === "slideLayout")?.target ?? "");
    let l = this.bare.get(own.master);
    if (!l) this.bare.set(own.master, (l = { root: el("p:sldLayout"), part: "", rels: [], name: "", master: own.master }));
    return l;
  };

  /** 用版面配置做一張新的投影片：把配置的文字框抄過來，內容是空的 */
  blank(layoutPart: string): Slide {
    const l = this.layouts.get(layoutPart);
    const shapes = els(tree(l?.root ?? el("x")), "p:sp").flatMap((sp, i) => {
      const ph = placeholder(sp);
      if (!ph || ["dt", "ftr", "sldNum"].includes(attr(ph, "type") ?? "")) return [];
      return [emptyFrame(sp, i + 2)];
    });
    return { key: newKey(), part: null, ref: null, head: "", root: parseRoot(shapes), rels: [{ id: "rId1", type: "slideLayout", full: `${REL_NS}/slideLayout`, target: layoutPart, external: false }] };
  }

  copy = (s: Slide): Slide => ({ ...s, key: newKey(), part: null, ref: null, rels: s.rels.filter((r) => r.type !== "notesSlide" && !r.type.startsWith("comments")) });

  async save(deck: Deck): Promise<Blob> {
    const out = new Map<string, string | null>();
    const was = new Map(this.first.slides.map((s) => [s.key, s]));
    const types = (await this.pkg.xml("[Content_Types].xml"))!;
    let overrides: Kid[] = types.root.kids;
    const presRels = [...(await this.pkg.rels(this.pkg.main))];
    let relsChanged = false;
    const taken = new Set([...this.pkg.zip.names(), ...this.names.values()]);
    const ids = new Set(this.first.slides.map((s) => Number(attr(s.ref, "id"))));
    const refs: El[] = [];
    const add = (name: string, type: string) => void (overrides = [...overrides, el("Override", { PartName: `/${name}`, ContentType: `${PML}.${type}+xml` })]);
    const relId = (list: Rel[]) => {
      let r = list.length + 1;
      while (list.some((x) => x.id === `rId${r}`)) r++;
      return `rId${r}`;
    };
    const free = (make: (n: number) => string) => {
      let n = 1;
      while (taken.has(make(n))) n++;
      taken.add(make(n));
      return make(n);
    };
    let master = presRels.find((r) => r.type === "notesMaster")?.target;
    let masterRef: string | null = null;
    /** 講稿有改的話寫出去，回傳這張投影片的關聯 */
    const notesOf = (s: Slide, part: string): Rel[] => {
      const had = this.noted.get(s.key);
      const text = s.notes ?? "";
      if (text === (had?.text ?? "")) return s.rels;
      if (had) {
        out.set(had.part, writeXml({ head: had.xml.head, root: withNotes(had.xml.root, text) }));
        return s.rels;
      }
      if (!master) {
        // 講稿一定要有講稿母片
        master = free((n) => `ppt/notesMasters/notesMaster${n}.xml`);
        const theme = free((n) => `ppt/theme/theme${n}.xml`);
        out.set(master, NOTES_MASTER);
        out.set(theme, plainTheme());
        out.set(...Package.relsFile(master, [{ id: "rId1", type: "theme", full: `${REL_NS}/theme`, target: theme, external: false }]));
        add(master, "notesMaster");
        overrides = [...overrides, el("Override", { PartName: `/${theme}`, ContentType: "application/vnd.openxmlformats-officedocument.theme+xml" })];
        masterRef = relId(presRels);
        presRels.push({ id: masterRef, type: "notesMaster", full: `${REL_NS}/notesMaster`, target: master, external: false });
        relsChanged = true;
      }
      const name = free((n) => `ppt/notesSlides/notesSlide${n}.xml`);
      out.set(name, writeXml({ head: "", root: withNotes(parseBit(NOTES), text) }));
      out.set(...Package.relsFile(name, [
        { id: "rId1", type: "notesMaster", full: `${REL_NS}/notesMaster`, target: master, external: false },
        { id: "rId2", type: "slide", full: `${REL_NS}/slide`, target: part, external: false },
      ]));
      add(name, "notesSlide");
      relsChanged = true;
      return [...s.rels, { id: relId(s.rels), type: "notesSlide", full: `${REL_NS}/notesSlide`, target: name, external: false }];
    };
    const no1 = Number(attr(this.pres.root, "firstSlideNum") ?? 1);
    for (const [i, s] of deck.slides.entries()) {
      const old = was.get(s.key);
      if (old) {
        if (old.root !== s.root) out.set(s.part!, writeXml({ head: s.head, root: withNo(s.root, no1 + i) }));
        const rels = notesOf(s, s.part!);
        if (old.rels !== rels) out.set(...Package.relsFile(s.part!, rels));
        refs.push(s.ref!);
        continue;
      }
      let name = this.names.get(s.key);
      if (!name) {
        let n = deck.slides.length;
        do name = `ppt/slides/slide${++n}.xml`;
        while (taken.has(name));
        taken.add(name);
        this.names.set(s.key, name);
      }
      out.set(name, writeXml({ head: s.head, root: withNo(s.root, no1 + i) }));
      out.set(...Package.relsFile(name, notesOf(s, name)));
      add(name, "slide");
      const rid = relId(presRels);
      presRels.push({ id: rid, type: "slide", full: `${REL_NS}/slide`, target: name, external: false });
      relsChanged = true;
      let id = 256;
      while (ids.has(id)) id++;
      ids.add(id);
      refs.push(el("p:sldId", { id, "r:id": rid }));
    }
    if (this.dirty(deck.look)) for (const t of this.themes.values()) out.set(t.part, writeXml(themed(t.xml, deck.look, t.map)));
    // 刪掉的投影片：連同講稿、註解一起拿掉
    const kept = new Set(deck.slides.map((s) => s.key));
    const gone = new Set<string>();
    for (const s of this.first.slides) {
      if (kept.has(s.key)) continue;
      relsChanged = true;
      for (const p of [s.part!, ...s.rels.filter((r) => r.type === "notesSlide" || r.type.startsWith("comments")).map((r) => r.target)]) {
        gone.add(p);
        out.set(p, null);
        out.set(Package.relsFile(p, [])[0], null);
      }
    }
    /** 沒有版面的母片：換了主題之後不用了 */
    const off: string[] = [];
    if (deck.plans || deck.tops) {
      const had = this.base;
      const all = this.allPlans(deck);
      const masters = new Map([...this.base.values()].map((l) => [l.master.part, l.master]));
      for (const p of all) {
        const old = had.get(p.part);
        if (old?.root !== p.root) out.set(p.part, writeXml({ head: old ? (await this.pkg.xml(p.part))!.head : "", root: p.root }));
        if (old?.rels !== p.rels) out.set(...Package.relsFile(p.part, p.rels));
        if (old) continue;
        add(p.part, "slideLayout");
        relsChanged = true;
      }
      const stay = new Set(all.map((p) => p.part));
      for (const p of had.keys()) {
        if (stay.has(p)) continue;
        gone.add(p);
        out.set(p, null);
        out.set(Package.relsFile(p, [])[0], null);
        relsChanged = true;
      }
      // 母片記著有哪些版面、照什麼順序。編號和母片的編號不能重複
      const xml = new Map<string, Xml>();
      for (const m of masters.keys()) xml.set(m, (await this.pkg.xml(m))!);
      const used = els(child(this.pres.root, "p:sldMasterIdLst")).map((x) => Number(attr(x, "id")));
      for (const x of xml.values()) used.push(...els(child(x.root, "p:sldLayoutIdLst")).map((k) => Number(attr(k, "id"))));
      let top = Math.max(2147483648, ...used.filter((n) => n > 0));
      for (const [part, m] of masters) {
        if (!all.some((p) => p.master === part)) {
          off.push(part);
          continue;
        }
        const mine = deck.tops?.find((t) => t.part === part);
        const x = { head: xml.get(part)!.head, root: mine?.root ?? xml.get(part)!.root };
        const now = mine?.rels ?? m.rels;
        const want = all.filter((p) => p.master === part).map((p) => p.part);
        if (want.join() === [...had.values()].filter((l) => l.master === m).map((l) => l.part).join()) {
          if (mine && mine.root !== m.root) out.set(part, writeXml(x));
          if (now !== m.rels) out.set(...Package.relsFile(part, now));
          continue;
        }
        const rels = now.filter((r) => !gone.has(r.target));
        const old = els(child(x.root, "p:sldLayoutIdLst"), "p:sldLayoutId");
        const list = want.map((target) => {
          let r = rels.find((k) => k.type === "slideLayout" && k.target === target);
          if (!r) rels.push((r = { id: relId([...now, ...rels]), type: "slideLayout", full: `${REL_NS}/slideLayout`, target, external: false }));
          return old.find((k) => attr(k, "r:id") === r.id) ?? el("p:sldLayoutId", { id: ++top, "r:id": r.id });
        });
        out.set(part, writeXml({ head: x.head, root: setChild(x.root, "p:sldLayoutIdLst", el("p:sldLayoutIdLst", {}, list), ["p:cSld", "p:clrMap", "p:sldLayoutIdLst", "p:transition", "p:timing", "p:hf", "p:txStyles", "p:extLst"]) }));
        out.set(...Package.relsFile(part, rels));
      }
    }
    if (off.length) {
      const last = new Set([...this.themes].filter(([m]) => !off.includes(m)).map(([, t]) => t.part));
      for (const m of off) {
        const theme = this.themes.get(m)?.part;
        for (const p of [m, ...(theme && !last.has(theme) ? [theme] : [])]) {
          gone.add(p);
          out.set(p, null);
          out.set(Package.relsFile(p, [])[0], null);
        }
      }
      relsChanged = true;
    }
    if (relsChanged) {
      out.set("[Content_Types].xml", writeXml({ head: types.head, root: withKids(types.root, overrides.filter((k) => !isEl(k) || !gone.has((attr(k, "PartName") ?? "").slice(1)))) }));
      out.set(...Package.relsFile(this.pkg.main, presRels.filter((r) => !gone.has(r.target))));
    }
    if (off.length || masterRef || refs.length !== this.first.slides.length || refs.some((r, i) => r !== this.first.slides[i].ref)) {
      const list = child(this.pres.root, "p:sldIdLst") ?? el("p:sldIdLst");
      let root = setChild(this.pres.root, "p:sldIdLst", refs.length ? withKids(list, refs) : null, ["p:sldMasterIdLst", "p:notesMasterIdLst", "p:handoutMasterIdLst", "p:sldIdLst", "p:sldSz", "p:notesSz"]);
      if (off.length) {
        const ids = presRels.filter((r) => off.includes(r.target)).map((r) => r.id);
        const ms = child(root, "p:sldMasterIdLst")!;
        root = setChild(root, "p:sldMasterIdLst", withKids(ms, ms.kids.filter((k) => !isEl(k) || !ids.includes(attr(k, "r:id") ?? ""))));
      }
      if (masterRef) root = setChild(root, "p:notesMasterIdLst", el("p:notesMasterIdLst", {}, [el("p:notesMasterId", { "r:id": masterRef })]), ["p:sldMasterIdLst", "p:notesMasterIdLst", "p:handoutMasterIdLst", "p:sldIdLst", "p:sldSz", "p:notesSz"]);
      root = fixSections(root, refs.map((r) => attr(r, "id")!));
      out.set(this.pkg.main, writeXml({ head: this.pres.head, root }));
    }
    // 復原掉的、換掉的主題留下的圖片：沒有地方用到就不存。只看 Banyan 加的，和換掉的版面原本用的
    const maybe = this.pkg.names().filter((n) => /\/media\/banyan\d+\.\w+$/.test(n));
    if (deck.plans || deck.tops) for (const l of this.base.values()) for (const r of [...l.rels, ...l.master.rels]) if (!r.external && /\/media\//.test(r.target)) maybe.push(r.target);
    if (maybe.length) {
      let links = "";
      for (const n of new Set([...this.pkg.names(), ...out.keys()])) if (n.endsWith(".rels")) links += out.has(n) ? (out.get(n) ?? "") : await this.pkg.text(n);
      for (const n of maybe) if (!links.includes(`media/${n.split("/").pop()}"`)) out.set(n, null);
    }
    const blob = await this.pkg.save(PPTX, out);
    const again = await SlideFile.open(await blob.arrayBuffer());
    if (again.deck.slides.length !== deck.slides.length || (deck.plans && again.deck.slides.some((s) => !again.layoutOf(s)))) throw new Error("存檔後打不開");
    return blob;
  }

  close() {
    this.pkg.close();
  }
}

/** 頁碼寫成現在的號碼：有些軟體不會自己算，直接顯示檔案裡的字 */
function withNo(e: El, no: number): El {
  if (e.name === "a:fld" && attr(e, "type") === "slidenum") return setChild(e, "a:t", el("a:t", {}, [String(no)]));
  const kids = e.kids.map((k) => (isEl(k) ? withNo(k, no) : k));
  return kids.some((k, i) => k !== e.kids[i]) ? withKids(e, kids) : e;
}
/** 簡報的「節」記著有哪些投影片：拿掉刪除的，新的放進前一張所在的節 */
function fixSections(root: El, ids: string[]): El {
  const map = (e: El, f: (e: El) => El): El => {
    const kids = e.kids.map((k) => (isEl(k) ? map(k, f) : k));
    return f(kids.some((k, i) => k !== e.kids[i]) ? withKids(e, kids) : e);
  };
  const home = new Map<string, string>();
  let any = "";
  walk(root, (e) => {
    if (!e.name.endsWith(":section")) return;
    any ||= attr(e, "id") ?? "";
    walk(e, (k) => void (k.name.endsWith(":sldId") && home.set(attr(k, "id") ?? "", attr(e, "id") ?? "")));
  });
  if (!any) return root;
  let cur = any;
  const order = ids.map((id) => [id, (cur = home.get(id) ?? cur)] as const);
  return map(root, (e) => {
    if (!e.name.endsWith(":section")) return e;
    const pre = e.name.split(":")[0];
    const mine = order.filter(([, s]) => s === attr(e, "id")).map(([id]) => el(`${pre}:sldId`, { id }));
    return setChild(e, `${pre}:sldIdLst`, el(`${pre}:sldIdLst`, {}, mine));
  });
}

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const parseRoot = (shapes: El[]): El => parseBit(`<p:sld ${NS}><p:cSld><p:spTree>${GROUP}${shapes.map(xmlText).join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
/** 投影片上的空框：位置、樣子都跟著版面的這一個 */
export const emptyFrame = (frame: El, id: number): El =>
  el("p:sp", {}, [el("p:nvSpPr", {}, [el("p:cNvPr", { id, name: attr(down(frame, "p:nvSpPr", "p:cNvPr"), "name") ?? "" }), el("p:cNvSpPr", {}, [el("a:spLocks", { noGrp: 1 })]), el("p:nvPr", {}, [withAttrs(el("p:ph", placeholder(frame)?.attrs), { hasCustomPrompt: null })])]), el("p:spPr"), emptyText()]);
/** 只有標題的版面 */
export const titleOnly = (name: string): El =>
  parseBit(`<p:sldLayout ${NS} preserve="1" userDrawn="1"><p:cSld name="${esc(name)}"><p:spTree>${GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="標題 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-TW"/><a:t>標題</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
const emptyText = () => el("p:txBody", {}, [el("a:bodyPr"), el("a:lstStyle"), el("a:p")]);

// ---------- 講稿 ----------

const PML = "application/vnd.openxmlformats-officedocument.presentationml";
const NOTES = `<p:notes ${NS}><p:cSld><p:spTree>${GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="投影片影像 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="備忘稿 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
const NOTES_MASTER = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="投影片影像 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="備忘稿 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-TW"/><a:t>備忘稿</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`;
/** 講稿的文字框 */
const notesBox = (root: El) => shapesOf(root).find(({ e }) => attr(placeholder(e), "type") === "body");
const lineText = (p: El) => els(p).map((k) => (k.name === "a:br" ? "\v" : textOf(child(k, "a:t") ?? ""))).join("");
const notesText = (root: El) => els(child(notesBox(root)?.e, "p:txBody"), "a:p").map(lineText).join("\n").replace(/\n+$/, "");
/** 換講稿的文字；沒改的那幾段照原樣留著 */
function withNotes(root: El, text: string): El {
  const box = notesBox(root);
  const ps = els(child(box?.e, "p:txBody"), "a:p");
  const was = ps.map(lineText);
  const now = text.split("\n");
  let a = 0;
  while (a < now.length && a < was.length && now[a] === was[a]) a++;
  let z = 0;
  while (z < now.length - a && z < was.length - a && now[now.length - 1 - z] === was[was.length - 1 - z]) z++;
  const fresh = now.slice(a, now.length - z).map((t) =>
    el("a:p", {}, t.split("\v").flatMap((x, i) => [...(i ? [el("a:br")] : []), ...(x ? [el("a:r", {}, [el("a:rPr", { lang: "zh-TW" }), el("a:t", {}, [x])])] : [])])),
  );
  const list = [...ps.slice(0, a), ...fresh, ...ps.slice(ps.length - z)];
  if (!box) {
    const made = child(parseBit(NOTES), "p:cSld");
    const sp = els(child(made, "p:spTree"), "p:sp")[1];
    return addShape(root, () => fillText(sp, list)).root;
  }
  return editShape(root, box.id, (e) => fillText(e, list));
}
/** 換掉圖形裡的段落 */
export function fillText(sp: El, ps: El[]): El {
  const tx = child(sp, "p:txBody") ?? el("p:txBody", {}, [el("a:bodyPr"), el("a:lstStyle")]);
  const next = withKids(tx, [...tx.kids.filter((k) => !isEl(k) || k.name !== "a:p"), ...(ps.length ? ps : [el("a:p")])]);
  return child(sp, "p:txBody") ? withKids(sp, sp.kids.map((k) => (k === tx ? next : k))) : withKids(sp, [...sp.kids, next]);
}

// ---------- 圖形 ----------

const SHAPES = new Set(["p:sp", "p:pic", "p:cxnSp", "p:graphicFrame", "p:grpSp", "p:contentPart", "mc:AlternateContent"]);
export const isShape = (k: Kid): k is El => isEl(k) && SHAPES.has(k.name);

/** 圖形的位置：spTree 裡的第幾個，群組裡的用點接起來，例如 "4.2" */
export const shapesOf = (root: El): { id: string; e: El }[] => (tree(root)?.kids ?? []).flatMap((e, i) => (isShape(e) ? [{ id: String(i), e }] : []));

export function shapeAt(root: El, id: string): El | undefined {
  let cur = tree(root);
  for (const i of id.split(".")) {
    const k: Kid | undefined = cur?.kids[Number(i)];
    if (!k || !isEl(k)) return undefined;
    cur = k;
  }
  return cur;
}

export const nvOf = (e: El): El | undefined => els(e).find((k) => k.name.startsWith("p:nv"));
export const placeholder = (e: El): El | undefined => child(child(nvOf(e), "p:nvPr"), "p:ph");

/** 換掉 spTree */
export function withTree(root: El, f: (t: El) => El): El {
  const c = child(root, "p:cSld")!;
  return setChild(root, "p:cSld", setChild(c, "p:spTree", f(child(c, "p:spTree")!)));
}
export function editShape(root: El, id: string, f: (e: El) => El | null): El {
  const at = id.split(".").map(Number);
  const go = (e: El, d: number): El => withKids(e, e.kids.flatMap((k, i) => (i !== at[d] || !isEl(k) ? [k] : d === at.length - 1 ? (f(k) ?? []) : [go(k, d + 1)])));
  return withTree(root, (t) => go(t, 0));
}

export interface Box { x: number; y: number; w: number; h: number; rot: number; flipH: boolean; flipV: boolean }

export const xfrmOf = (e: El): El | undefined => (e.name === "p:graphicFrame" ? child(e, "p:xfrm") : e.name === "p:grpSp" ? down(e, "p:grpSpPr", "a:xfrm") : down(e, "p:spPr", "a:xfrm"));
export function readBox(x: El | undefined): Box | undefined {
  const off = child(x, "a:off");
  const ext = child(x, "a:ext");
  if (!off || !ext) return undefined;
  const n = (e: El, k: string) => Number(attr(e, k) ?? 0) / PX;
  return { x: n(off, "x"), y: n(off, "y"), w: n(ext, "cx"), h: n(ext, "cy"), rot: Number(attr(x, "rot") ?? 0) / 60000, flipH: attr(x, "flipH") === "1", flipV: attr(x, "flipV") === "1" };
}

/** 同一個文字框在版面配置、母片裡的那一個（位置和文字樣式從那裡繼承） */
export function parents(e: El, l: Layout | undefined): El[] {
  const ph = placeholder(e);
  if (!ph || !l) return [];
  const type = attr(ph, "type") ?? "body";
  const idx = attr(ph, "idx");
  const same = (a: string | undefined, b: string) => (a ?? "body") === b || (["ctrTitle", "title"].includes(a ?? "") && ["ctrTitle", "title"].includes(b));
  const all = (root: El) => els(tree(root)).filter((s) => placeholder(s));
  const inLayout = all(l.root).find((s) => idx !== undefined && attr(placeholder(s), "idx") === idx) ?? all(l.root).find((s) => same(attr(placeholder(s), "type"), type));
  const mt = attr(placeholder(inLayout ?? e), "type") ?? type;
  const want = mt === "subTitle" || mt === "obj" ? "body" : mt;
  const inMaster = all(l.master.root).find((s) => same(attr(placeholder(s), "type"), want));
  return [inLayout, inMaster].filter((s): s is El => !!s);
}

export const boxOf = (e: El, l: Layout | undefined): Box => readBox(xfrmOf(e)) ?? parents(e, l).map((p) => readBox(xfrmOf(p))).find((b) => b) ?? { x: 0, y: 0, w: 100, h: 60, rot: 0, flipH: false, flipV: false };

/** 移動、縮放 */
export function setBox(e: El, b: Pick<Box, "x" | "y" | "w" | "h">): El {
  const v = (n: number) => Math.round(n * PX);
  const old = xfrmOf(e) ?? el(e.name === "p:graphicFrame" ? "p:xfrm" : "a:xfrm");
  let x = setChild(old, "a:off", el("a:off", { x: v(b.x), y: v(b.y) }), ["a:off", "a:ext", "a:chOff", "a:chExt"]);
  x = setChild(x, "a:ext", el("a:ext", { cx: Math.max(0, v(b.w)), cy: Math.max(0, v(b.h)) }), ["a:off", "a:ext", "a:chOff", "a:chExt"]);
  if (e.name === "p:graphicFrame") return setChild(e, "p:xfrm", x);
  const pr = e.name === "p:grpSp" ? "p:grpSpPr" : "p:spPr";
  const p = child(e, pr) ?? el(pr);
  return setChild(e, pr, child(p, "a:xfrm") ? setChild(p, "a:xfrm", x) : withKids(p, [x, ...p.kids]));
}

export const nextId = (root: El) => {
  let n = 1;
  walk(root, (e) => void (e.name === "p:cNvPr" && (n = Math.max(n, Number(attr(e, "id")) || 0))));
  return n + 1;
};

/** 加一個圖形在最上面，回傳新的樹和它的位置 */
export function addShape(root: El, make: (id: number) => El): { root: El; id: string } {
  let at = 0;
  const next = withTree(root, (t) => {
    const ext = t.kids.findIndex((k) => isEl(k) && k.name === "p:extLst");
    at = ext < 0 ? t.kids.length : ext;
    return withKids(t, [...t.kids.slice(0, at), make(nextId(root)), ...t.kids.slice(at)]);
  });
  return { root: next, id: String(at) };
}

/** 上移、下移一層 */
export function moveLayer(root: El, id: string, by: 1 | -1): { root: El; id: string } {
  const up = id.includes(".") ? id.slice(0, id.lastIndexOf(".")) : "";
  const at = Number(id.slice(up ? up.length + 1 : 0));
  const kids = (up ? shapeAt(root, up) : tree(root))!.kids;
  let to = at + by;
  while (kids[to] && !isShape(kids[to])) to += by;
  if (!kids[to]) return { root, id };
  const next = [...kids];
  [next[at], next[to]] = [next[to], next[at]];
  return { root: up ? editShape(root, up, (g) => withKids(g, next)) : withTree(root, (t) => withKids(t, next)), id: up ? `${up}.${to}` : String(to) };
}

export const nv = (tag: string, id: number, name: string, more: El | null = null) => el(tag, {}, [el("p:cNvPr", { id, name }), more ?? el(`${tag.replace("p:nv", "p:cNv")}`), el("p:nvPr")]);
export const geom = (b: Pick<Box, "x" | "y" | "w" | "h">, prst: string, more: El[] = []) =>
  el("p:spPr", {}, [el("a:xfrm", {}, [el("a:off", { x: Math.round(b.x * PX), y: Math.round(b.y * PX) }), el("a:ext", { cx: Math.round(b.w * PX), cy: Math.round(b.h * PX) })]), el("a:prstGeom", { prst }, [el("a:avLst")]), ...more]);

export const textBox = (b: Pick<Box, "x" | "y" | "w" | "h">) => (id: number) =>
  el("p:sp", {}, [nv("p:nvSpPr", id, `文字方塊 ${id}`, el("p:cNvSpPr", { txBox: 1 })), geom(b, "rect", [el("a:noFill")]), el("p:txBody", {}, [el("a:bodyPr", { wrap: "square" }, [el("a:spAutoFit")]), el("a:lstStyle"), el("a:p")])]);
export const figure = (b: Pick<Box, "x" | "y" | "w" | "h">, prst: string) => (id: number) =>
  el("p:sp", {}, [
    nv("p:nvSpPr", id, `圖形 ${id}`),
    geom(b, prst, [el("a:solidFill", {}, [el("a:schemeClr", { val: "accent1" })]), el("a:ln", {}, [el("a:noFill")])]),
    el("p:txBody", {}, [el("a:bodyPr", { anchor: "ctr" }), el("a:lstStyle"), el("a:p", {}, [el("a:pPr", { algn: "ctr" }), el("a:endParaRPr", {}, [el("a:solidFill", {}, [el("a:schemeClr", { val: "bg1" })])])])]),
  ]);
export const picture = (b: Pick<Box, "x" | "y" | "w" | "h">, rid: string) => (id: number) =>
  el("p:pic", {}, [nv("p:nvPicPr", id, `圖片 ${id}`, el("p:cNvPicPr", {}, [el("a:picLocks", { noChangeAspect: 1 })])), el("p:blipFill", {}, [el("a:blip", { "r:embed": rid }), el("a:stretch", {}, [el("a:fillRect")])]), geom(b, "rect")]);

/** 加一個關聯到投影片（圖片） */
export function addRelTo(s: Slide, type: string, target: string): { slide: Slide; id: string } {
  let n = s.rels.length + 1;
  while (s.rels.some((r) => r.id === `rId${n}`)) n++;
  const id = `rId${n}`;
  return { id, slide: { ...s, rels: [...s.rels, { id, type, full: `${REL_NS}/${type}`, target, external: false }] } };
}

export const isHidden = (s: Slide) => attr(s.root, "show") === "0";
export const setHidden = (s: Slide, on: boolean): Slide => ({ ...s, root: withAttrs(s.root, { show: on ? 0 : null }) });

/** 投影片的標題（名稱、測試用） */
export function titleOf(s: Slide): string {
  const t = shapesOf(s.root).find(({ e }) => /title/i.test(attr(placeholder(e), "type") ?? ""));
  return t ? els(child(t.e, "p:txBody"), "a:p").map((p) => els(p, "a:r").map((r) => textOf(child(r, "a:t") ?? "")).join("")).join(" ").trim() : "";
}

/** 預設的佈景主題 */
function plainTheme(): string {
  const C = (n: string, v: string) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`;
  const font = '<a:latin typeface="Calibri"/><a:ea typeface="微軟正黑體"/><a:cs typeface=""/>';
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Banyan"><a:themeElements><a:clrScheme name="Banyan">${C("dk1", "37352F")}${C("lt1", "FFFFFF")}${C("dk2", "44546A")}${C("lt2", "F1F1EF")}${C("accent1", "448361")}${C("accent2", "337EA9")}${C("accent3", "D9730D")}${C("accent4", "CB912F")}${C("accent5", "9065B0")}${C("accent6", "C14C8A")}${C("hlink", "337EA9")}${C("folHlink", "9065B0")}</a:clrScheme><a:fontScheme name="Banyan"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="Banyan"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="9525">${fill}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

/** 一份空白的 PowerPoint：16:9，一張標題投影片 */
export async function blankSlides(w = 1280, h = 720): Promise<Blob> {
  const top = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const ph = (id: number, name: string, type: string, idx: number | null, b: number[] | null, body = "", list = "") =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"${idx === null ? "" : ` idx="${idx}"`}/></p:nvPr></p:nvSpPr><p:spPr>${b ? `<a:xfrm><a:off x="${b[0]}" y="${b[1]}"/><a:ext cx="${b[2]}" cy="${b[3]}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` : ""}</p:spPr><p:txBody><a:bodyPr${body}/><a:lstStyle>${list}</a:lstStyle><a:p><a:r><a:rPr lang="zh-TW"/><a:t>${name}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const layout = (name: string, type: string, shapes: string) => `${top}<p:sldLayout ${NS} type="${type}" preserve="1"><p:cSld name="${name}"><p:spTree>${GROUP}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const T = [838200, 365125, 10515600, 1325563];
  const B = [838200, 1825625, 10515600, 4351338];
  const layouts = [
    layout("標題投影片", "title", ph(2, "標題", "ctrTitle", null, [1524000, 1122363, 9144000, 2387600], ' anchor="b"', '<a:lvl1pPr algn="ctr"><a:defRPr sz="6000"/></a:lvl1pPr>') + ph(3, "副標題", "subTitle", 1, [1524000, 3602038, 9144000, 1655762], "", '<a:lvl1pPr marL="0" indent="0" algn="ctr"><a:buNone/><a:defRPr sz="2400"/></a:lvl1pPr>')),
    layout("標題及內容", "obj", ph(2, "標題", "title", null, null) + ph(3, "內容", "body", 1, null)),
    layout("兩個內容", "twoObj", ph(2, "標題", "title", null, null) + ph(3, "內容", "body", 1, [838200, 1825625, 5181600, 4351338]) + ph(4, "內容", "body", 2, [6172200, 1825625, 5181600, 4351338])),
    layout("只有標題", "titleOnly", ph(2, "標題", "title", null, null)),
    layout("空白", "blank", ""),
  ];
  const levels = (sizes: number[]) => sizes.map((s, i) => `<a:lvl${i + 1}pPr marL="${228600 + 457200 * i}" indent="-228600" algn="l"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="${i ? 500 : 1000}"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="${s}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/></a:defRPr></a:lvl${i + 1}pPr>`).join("");
  const master = `${top}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}${ph(2, "標題", "title", null, T, ' anchor="ctr"')}${ph(3, "內容", "body", 1, B)}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst>${layouts.map((_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:buNone/><a:defRPr sz="4400"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${levels([2800, 2400, 2000, 1800, 1800])}</p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>`;
  const theme = plainTheme();
  const rels = (list: [string, string][]) => `${top}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([t, to], i) => `<Relationship Id="rId${i + 1}" Type="${t.startsWith("http") ? t : `${REL_NS}/${t}`}" Target="${to}"/>`).join("")}</Relationships>`;
  const P = "application/vnd.openxmlformats-officedocument.presentationml";
  const over = (name: string, t: string) => `<Override PartName="/${name}" ContentType="${t}"/>`;
  const slide = xmlText(parseRoot([]));
  const parts = new Map<string, string>([
    ["[Content_Types].xml", `${top}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${over("ppt/presentation.xml", `${P}.presentation.main+xml`)}${over("ppt/slideMasters/slideMaster1.xml", `${P}.slideMaster+xml`)}${layouts.map((_, i) => over(`ppt/slideLayouts/slideLayout${i + 1}.xml`, `${P}.slideLayout+xml`)).join("")}${over("ppt/slides/slide1.xml", `${P}.slide+xml`)}${over("ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml")}${over("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml")}</Types>`],
    ["_rels/.rels", rels([["officeDocument", "ppt/presentation.xml"], ["http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"]])],
    ["docProps/core.xml", coreXml()],
    ["ppt/presentation.xml", `${top}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="${Math.round(w * PX)}" cy="${Math.round(h * PX)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`],
    ["ppt/_rels/presentation.xml.rels", rels([["slideMaster", "slideMasters/slideMaster1.xml"], ["slide", "slides/slide1.xml"], ["theme", "theme/theme1.xml"]])],
    ["ppt/slideMasters/slideMaster1.xml", master],
    ["ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([...layouts.map((_, i): [string, string] => ["slideLayout", `../slideLayouts/slideLayout${i + 1}.xml`]), ["theme", "../theme/theme1.xml"]])],
    ...layouts.flatMap((l, i): [string, string][] => [[`ppt/slideLayouts/slideLayout${i + 1}.xml`, l], [`ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`, rels([["slideMaster", "../slideMasters/slideMaster1.xml"]])]]),
    ["ppt/theme/theme1.xml", theme],
    ["ppt/slides/slide1.xml", top + slide],
    ["ppt/slides/_rels/slide1.xml.rels", rels([["slideLayout", "../slideLayouts/slideLayout1.xml"]])],
  ]);
  // 第一張換成標題投影片，文字框照版面配置
  const raw = await Zip.empty().write(parts, PPTX);
  const f = await SlideFile.open(raw);
  const s = f.deck.slides[0];
  return f.save({ slides: [{ ...s, root: f.blank("ppt/slideLayouts/slideLayout1.xml").root }] });
}
