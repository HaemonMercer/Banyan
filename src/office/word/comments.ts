// Word 的註解：讀寫 comments.xml、commentsExtended.xml（回覆與已解決），和在編輯器裡新增、回覆、解決。
// 註解的清單放在編輯器文件的 notes 屬性，範圍是文字上的 comment 標記，所以復原、重做都有效。
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Package } from "../pkg";
import { PLAIN, timeOf } from "./changes";
import { attr, el, els, textOf, walk, withAttrs, withKids, writeXml, type El, type Xml } from "../xml";

export interface Note {
  id: string;
  by: string;
  /** 毫秒；0 是不知道 */
  at: number;
  text: string;
  done: boolean;
  /** 回覆的是哪一則 */
  parent: string | null;
}
export interface Thread extends Note {
  replies: Note[];
  /** 在文件裡的位置；空的是不在內文裡（例如文字方塊裡） */
  ranges: Range[];
}
export interface Range {
  from: number;
  to: number;
  /** 沒有框到文字，只有一個點 */
  point?: boolean;
}

const W14 = "http://schemas.microsoft.com/office/word/2010/wordml";
const W15 = "http://schemas.microsoft.com/office/word/2012/wordml";
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const CT = "application/vnd.openxmlformats-officedocument.wordprocessingml.";

const stamp = (t: number) => {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const newPara = () => (Math.floor(Math.random() * 0x7ffffffe) + 1).toString(16).toUpperCase().padStart(8, "0");

const lastPara = (c: El) => els(c, "w:p").pop();
const words = (c: El) =>
  els(c, "w:p")
    .map((p) => {
      const out: string[] = [];
      walk(p, (x) => void (x.name === "w:t" ? out.push(textOf(x)) : x.name === "w:tab" ? out.push("\t") : x.name === "w:br" && out.push("\n")));
      return out.join("");
    })
    .join("\n")
    .trim();

export class Comments {
  list: Note[] = [];
  /** 寫過一次之後每次都要寫：關聯已經登記了 */
  private wrote = false;
  private constructor(
    private pkg: Package,
    private xml: Xml | null,
    private ext: Xml | null,
    private names: { main: string; ext: string; ids?: string },
  ) {}

  static async read(pkg: Package): Promise<Comments> {
    const rels = await pkg.rels(pkg.main);
    const part = (t: string) => rels.find((r) => r.type === t && !r.external)?.target;
    const dir = pkg.main.replace(/[^/]*$/, "");
    const names = { main: part("comments") ?? `${dir}comments.xml`, ext: part("commentsExtended") ?? `${dir}commentsExtended.xml`, ids: part("commentsIds") };
    const c = new Comments(pkg, await pkg.xml(part("comments")).catch(() => null), await pkg.xml(part("commentsExtended")).catch(() => null), names);
    const more = new Map(els(c.ext?.root, "w15:commentEx").map((e) => [attr(e, "w15:paraId") ?? "", e]));
    const all = els(c.xml?.root, "w:comment");
    const byPara = new Map(all.map((e) => [attr(lastPara(e), "w14:paraId") ?? "-", attr(e, "w:id") ?? ""]));
    c.list = all.map((e) => {
      const x = more.get(attr(lastPara(e), "w14:paraId") ?? "-");
      return {
        id: attr(e, "w:id") ?? "",
        by: attr(e, "w:author") ?? "",
        at: timeOf(attr(e, "w:date")),
        text: words(e),
        done: ["1", "true"].includes(attr(x, "w15:done") ?? ""),
        parent: byPara.get(attr(x, "w15:paraIdParent") ?? "") ?? null,
      };
    });
    return c;
  }

  /** 和原檔不一樣時，要一起寫出去的部分。gone 是內文已經刪掉的註解 */
  async write(now: Note[], gone: Set<string>): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const keep = now.filter((n) => !gone.has(n.id));
    if (!this.wrote && JSON.stringify(keep) === JSON.stringify(this.list)) return out;
    this.wrote = true;
    const had = new Map(els(this.xml?.root, "w:comment").map((e) => [attr(e, "w:id") ?? "", e]));
    const paras = new Map<string, string>();
    const made = keep.map((n) => {
      const old = had.get(n.id);
      const p = old && lastPara(old);
      const para = (p && attr(p, "w14:paraId")) || newPara();
      paras.set(n.id, para);
      if (old) return !p || attr(p, "w14:paraId") ? old : withKids(old, old.kids.map((k) => (k === p ? withAttrs(p, { "w14:paraId": para }) : k)));
      const lines = n.text.split("\n");
      return el(
        "w:comment",
        { "w:id": n.id, "w:author": n.by, "w:date": stamp(n.at), "w:initials": [...n.by][0] ?? "" },
        lines.map((t, i) => el("w:p", i === lines.length - 1 ? { "w14:paraId": para } : {}, [el("w:r", {}, [el("w:t", { "xml:space": "preserve" }, [t])])])),
      );
    });
    const root = ready(this.xml?.root ?? el("w:comments", { "xmlns:w": W }), { w14: W14 });
    out.set(this.names.main, writeXml({ head: this.xml?.head ?? "", root: withKids(root, made) }));

    const exs = new Map(els(this.ext?.root, "w15:commentEx").map((e) => [attr(e, "w15:paraId") ?? "", e]));
    const byId = new Set(keep.map((n) => n.id));
    const lines = keep.map((n) => {
      const id = paras.get(n.id)!;
      return withAttrs(exs.get(id) ?? el("w15:commentEx", { "w15:paraId": id }), { "w15:paraIdParent": n.parent && byId.has(n.parent) ? paras.get(n.parent) : null, "w15:done": n.done ? 1 : 0 });
    });
    out.set(this.names.ext, writeXml({ head: this.ext?.head ?? "", root: withKids(ready(this.ext?.root ?? el("w15:commentsEx", {}), { w15: W15 }), lines) }));

    // Word 另外記的識別碼：刪掉的也拿掉
    const ids = this.names.ids ? await this.pkg.xml(this.names.ids).catch(() => null) : null;
    if (ids && gone.size) {
      const left = new Set(paras.values());
      const bad = new Set(this.list.filter((n) => gone.has(n.id)).map((n) => attr(lastPara(had.get(n.id)!), "w14:paraId")));
      out.set(this.names.ids!, writeXml({ head: ids.head, root: withKids(ids.root, els(ids.root).filter((e) => left.has(attr(e, "w16cid:paraId") ?? "") || !bad.has(attr(e, "w16cid:paraId")))) }));
    }
    await this.pkg.addRel(this.pkg.main, "comments", this.names.main);
    await this.pkg.addRel(this.pkg.main, "commentsExtended", this.names.ext);
    await this.pkg.addType(this.names.main, `${CT}comments+xml`);
    await this.pkg.addType(this.names.ext, `${CT}commentsExtended+xml`);
    return out;
  }
}

/** 根元素宣告用到的命名空間；舊的程式看不懂的可以略過 */
function ready(root: El, ns: Record<string, string>): El {
  const add: Record<string, string> = {};
  for (const [k, v] of Object.entries(ns)) if (!attr(root, `xmlns:${k}`)) add[`xmlns:${k}`] = v;
  const skip = (attr(root, "mc:Ignorable") ?? "").split(/\s+/).filter(Boolean);
  const more = Object.keys(ns).filter((k) => !skip.includes(k) && k !== root.name.split(":")[0]);
  if (more.length) {
    if (!attr(root, "xmlns:mc")) add["xmlns:mc"] = MC;
    add["mc:Ignorable"] = [...skip, ...more].join(" ");
  }
  return withAttrs(root, add);
}

// ---------- 在文件裡的位置 ----------

export const notesOf = (doc: PMNode): Note[] => JSON.parse((doc.attrs.notes as string) || "[]") as Note[];

/** 每一則在文件裡的範圍 */
export function rangesOf(doc: PMNode): Map<string, Range[]> {
  const out = new Map<string, Range[]>();
  doc.descendants((n, pos) => {
    if (n.type.name === "frame") return false;
    if (!n.isInline) return;
    const end = pos + n.nodeSize;
    const add = (id: string, point?: boolean) => {
      const list = out.get(id) ?? [];
      const last = list[list.length - 1];
      if (last && last.to === pos && !point) last.to = end;
      else list.push({ from: pos, to: end, ...(point && { point }) });
      out.set(id, list);
    };
    const ref = n.type.name === "raw" && /^cref-(.+)$/.exec(n.attrs.kind as string);
    if (ref) add(ref[1], true);
    for (const m of n.marks) if (m.type.name === "comment") add(m.attrs.id as string);
  });
  return out;
}

/** 一串一串的，照文件裡的順序 */
export function threads(doc: PMNode): Thread[] {
  const list = notesOf(doc);
  if (!list.length) return [];
  const at = rangesOf(doc);
  const ids = new Set(list.map((n) => n.id));
  const root = (n: Note): Note => {
    let k = n;
    for (let i = 0; i < 20 && k.parent && ids.has(k.parent); i++) k = list.find((x) => x.id === k.parent)!;
    return k;
  };
  const out = new Map<string, Thread>();
  for (const n of list) if (root(n) === n) out.set(n.id, { ...n, replies: [], ranges: at.get(n.id) ?? [] });
  for (const n of list) if (root(n) !== n) out.get(root(n).id)?.replies.push(n);
  const first = (t: Thread) => t.ranges[0]?.from ?? Infinity;
  return [...out.values()].sort((a, b) => first(a) - first(b) || 0);
}

const nextId = (list: Note[]) => String(list.reduce((n, x) => Math.max(n, Number(x.id) || 0), -1) + 1);
const pointXml = (id: string) => `<w:commentRangeStart w:id="${id}"/><w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r>`;

/** 加一則；parent 是回覆哪一則 */
export function addNote(state: EditorState, ranges: Range[], by: string, text: string, parent: string | null = null): Transaction {
  const list = notesOf(state.doc);
  const { schema } = state;
  // 剛刪掉文字的註解可能還在：編號不能重複
  const id = nextId([...list, ...[...rangesOf(state.doc).keys()].map((k) => ({ id: k }) as Note)]);
  const tr = state.tr.setMeta(PLAIN, true);
  let marked = false;
  for (const r of ranges) {
    if (r.point) continue;
    state.doc.nodesBetween(r.from, r.to, (n) => {
      if (n.isInline && (n.isText ? n.text!.trim() : n.type.name !== "raw")) marked = true;
      return n.type.name !== "frame";
    });
    if (marked) tr.addMark(r.from, r.to, schema.marks.comment.create({ id }));
  }
  // 沒有字可以框：放一個點
  if (!marked && ranges.length) tr.insert(ranges[0].point ? ranges[0].to : ranges[0].from, schema.nodes.raw.create({ xml: pointXml(id), kind: `cref-${id}` }));
  return tr.setDocAttribute("notes", JSON.stringify([...list, { id, by, at: Date.now(), text, done: false, parent } satisfies Note]));
}

export function setDone(state: EditorState, id: string, done: boolean): Transaction {
  return state.tr.setDocAttribute("notes", JSON.stringify(notesOf(state.doc).map((n) => (n.id === id ? { ...n, done } : n))));
}

// ---------- 讀：哪些註解的範圍可以變成文字上的標記 ----------

const SKIP = new Set(["w:del", "w:moveFrom", "w:moveTo", "w:sdt", "w:fldSimple", "mc:AlternateContent", "w:pPr"]);
/** 開頭、結尾、編號都在段落裡，而且兩頭旁邊都有字的。其他的照原樣留著，不畫底色 */
export function spans(body: El): Set<string> {
  const seen = new Map<string, { s: number; e: number; r: number; ok: boolean }>();
  const of = (id: string) => seen.get(id) ?? (seen.set(id, { s: 0, e: 0, r: 0, ok: true }), seen.get(id)!);
  const para = (p: El) => {
    /** 這一段裡開始了還沒遇到字的 */
    const fresh = new Set<string>();
    let text = false;
    let ended = new Set<string>();
    const go = (e: El) => {
      for (const k of els(e)) {
        const id = attr(k, "w:id") ?? "";
        if (k.name === "w:commentRangeStart") (of(id).s++, fresh.add(id));
        else if (k.name === "w:commentRangeEnd") {
          const x = of(id);
          x.e++;
          if (!x.s || fresh.has(id) || !text) x.ok = false;
          ended.add(id);
        } else if (k.name === "w:r") {
          for (const t of els(k)) {
            const ref = attr(t, "w:id") ?? "";
            if (t.name === "w:commentReference") {
              const x = of(ref);
              x.r++;
              if (!ended.has(ref)) x.ok = false;
            } else if ((t.name === "w:t" && textOf(t).trim()) || t.name === "w:drawing") (text = true), fresh.clear();
          }
        } else if (!SKIP.has(k.name) && !k.name.startsWith("m:")) go(k);
      }
    };
    go(p);
    for (const id of fresh) of(id).ok = false;
    ended = new Set();
  };
  const blocks = (e: El) => {
    for (const k of els(e)) {
      if (k.name === "w:p") para(k);
      else if (k.name === "w:commentRangeStart" || k.name === "w:commentRangeEnd") of(attr(k, "w:id") ?? "").ok = false;
      else if (k.name === "w:tbl" || k.name === "w:tr" || k.name === "w:tc") blocks(k);
    }
  };
  blocks(body);
  return new Set([...seen].filter(([, x]) => x.ok && x.s === 1 && x.e === 1 && x.r === 1).map(([id]) => id));
}
export const commentMark = (schema: Schema, id: string) => schema.marks.comment.create({ id });

// ---------- 畫面 ----------

interface TalkState {
  /** 正在寫的新註解要放在哪裡 */
  draft: Range | null;
  /** 右欄選到的那一則 */
  active: string | null;
  /** 右欄選到的那一項修訂 */
  rev: Range | null;
  deco: DecorationSet;
}
export const talkKey = new PluginKey<TalkState>("wdTalk");
/** 有註解的字：淡黃底 */
export const talkPlugin = () => {
  const draw = (doc: PMNode, { draft, active, rev }: Omit<TalkState, "deco">): TalkState => {
    const out: Decoration[] = [];
    for (const t of threads(doc)) {
      if (t.done && t.id !== active) continue;
      for (const r of t.ranges) {
        const a = { class: `${r.point ? "wd-cmt-at" : "wd-cmt"}${t.id === active ? " on" : ""}`, "data-cmt": t.id };
        out.push(r.point ? Decoration.node(r.from, r.to, a) : Decoration.inline(r.from, r.to, a));
      }
    }
    if (draft && draft.to > draft.from) out.push(Decoration.inline(draft.from, draft.to, { class: "wd-cmt on" }));
    if (rev && rev.to > rev.from) out.push(Decoration.inline(rev.from, rev.to, { class: "wd-rev" }));
    return { draft, active, rev, deco: DecorationSet.create(doc, out) };
  };
  return new Plugin<TalkState>({
    key: talkKey,
    state: {
      init: (_, s) => draw(s.doc, { draft: null, active: null, rev: null }),
      apply: (tr, old) => {
        const meta = tr.getMeta(talkKey) as Partial<TalkState> | undefined;
        if (!tr.docChanged && !meta) return old;
        const move = (r: Range | null) => {
          const x = r && { from: tr.mapping.map(r.from, 1), to: tr.mapping.map(r.to, -1) };
          return x && x.to >= x.from ? x : null;
        };
        return draw(tr.doc, { draft: move(old.draft), active: old.active, rev: move(old.rev), ...meta });
      },
    },
    props: { decorations: (s) => talkKey.getState(s)?.deco },
  });
};
