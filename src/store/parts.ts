// 一個工作區由好幾份 Yjs 文件組成（spec「權限：個人的卡片庫與媒體庫、白板分享」）：
//   ""         個人空間（本機工作區、還沒拆開的伺服器工作區只有這一份）
//   "b/<id>"   一個白板
//   "s/<id>"   放上分享白板的一張卡片、一份文件組件或一個媒體
// 每份文件最外層都是同樣的 cards、boards、media…，裡面的 id 不重複；
// Roots 把各份文件同名的 Y.Map 合起來，讀寫的人不用管東西在哪一份。
import * as Y from "yjs";

export const ROOT_NAMES = ["cards", "boards", "docs", "projects", "media", "mediaFolders", "collections", "templates", "slideThemes", "annotations"] as const;
export type RootName = (typeof ROOT_NAMES)[number];

export interface PartHost {
  /** 照加入的順序；"" 一定在第一個 */
  docsInOrder(): Y.Doc[];
  /** 新的 id 要放進哪一份文件 */
  homeFor(root: RootName, id: string): Y.Doc;
  /** 現在這次修改的來源（寫進別份文件時用同一個，才會一起復原） */
  readonly origin: unknown;
}

/** 好幾份文件裡同名的 Y.Map 合起來 */
export class Roots<V = Y.Map<unknown>> {
  constructor(
    private host: PartHost,
    readonly name: RootName,
  ) {}

  private maps(): Y.Map<V>[] {
    return this.host.docsInOrder().map((d) => d.getMap<V>(this.name));
  }

  /** 有這個 id 的那份 */
  mapOf(id: string): Y.Map<V> | undefined {
    for (const m of this.maps()) if (m.has(id)) return m;
    return undefined;
  }

  docOf(id: string): Y.Doc | undefined {
    return this.mapOf(id)?.doc ?? undefined;
  }

  get(id: string): V | undefined {
    return this.mapOf(id)?.get(id);
  }

  has(id: string): boolean {
    return !!this.mapOf(id);
  }

  set<T extends V>(id: string, value: T): T {
    const doc = this.docOf(id) ?? this.host.homeFor(this.name, id);
    let out = value;
    doc.transact(() => (out = doc.getMap<V>(this.name).set(id, value) as T), this.host.origin);
    return out;
  }

  delete(id: string) {
    const m = this.mapOf(id);
    if (m) m.doc!.transact(() => m.delete(id), this.host.origin);
  }

  get size(): number {
    return this.maps().reduce((n, m) => n + m.size, 0);
  }

  forEach(fn: (value: V, id: string) => void) {
    for (const m of this.maps()) m.forEach((v, k) => fn(v, k));
  }

  *keys(): IterableIterator<string> {
    for (const m of this.maps()) yield* m.keys();
  }

  *values(): IterableIterator<V> {
    for (const m of this.maps()) yield* m.values();
  }

  *entries(): IterableIterator<[string, V]> {
    for (const m of this.maps()) yield* m.entries();
  }

  [Symbol.iterator]() {
    return this.entries();
  }

  /** 這個型別是不是其中一份文件的這個 Y.Map */
  owns(type: unknown): boolean {
    return type instanceof Y.Map && !type._item && !!type.doc && (type.doc.share.get(this.name) as unknown) === type;
  }

  toJSON(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const m of this.maps()) Object.assign(out, m.toJSON());
    return out;
  }
}

type UndoOpts = ConstructorParameters<typeof Y.UndoManager>[1];

interface Step {
  mgrs: Y.UndoManager[];
  at: number;
  group: number;
}

/**
 * 跨好幾份文件的復原：每份文件一個 Y.UndoManager，這裡記下每一步動到哪幾個。
 * 同一次修改寫進好幾份文件（例如把卡片搬去分享）算一步。
 */
export class MultiUndo {
  private mgrs = new Map<Y.Doc, Y.UndoManager>();
  private undos: Step[] = [];
  private redos: Step[] = [];
  private busy = false;
  private group = 0;

  constructor(
    private opts: UndoOpts,
    private timeout = 500,
  ) {}

  add(doc: Y.Doc) {
    if (this.mgrs.has(doc)) return;
    const types = [...doc.share.values()].filter((t) => t instanceof Y.Map) as unknown as Y.Map<unknown>[];
    const m = new Y.UndoManager(types, { ...this.opts, doc });
    m.on("stack-item-added", ({ type }: { type: "undo" | "redo" }) => {
      if (this.busy || type !== "undo") return;
      this.redos = [];
      const top = this.undos[this.undos.length - 1];
      const now = Date.now();
      if (top && top.group === this.group && !top.mgrs.includes(m) && now - top.at < this.timeout) top.mgrs.push(m);
      else {
        this.undos.push({ mgrs: [m], at: now, group: this.group });
        // 其他文件的下一個修改另起一步，和這裡對齊
        for (const o of this.mgrs.values()) if (o !== m) o.stopCapturing();
      }
    });
    this.mgrs.set(doc, m);
  }

  remove(doc: Y.Doc) {
    const m = this.mgrs.get(doc);
    if (!m) return;
    m.destroy();
    this.mgrs.delete(doc);
    const drop = (list: Step[]) => list.map((s) => ({ ...s, mgrs: s.mgrs.filter((x) => x !== m) })).filter((s) => s.mgrs.length);
    this.undos = drop(this.undos);
    this.redos = drop(this.redos);
  }

  /** 每份文件自己的（測試和舊的程式碼用） */
  managerOf(doc: Y.Doc) {
    return this.mgrs.get(doc);
  }

  private run(from: Step[], to: Step[], redo: boolean) {
    const s = from.pop();
    if (!s) return null;
    this.busy = true;
    try {
      for (const m of [...s.mgrs].reverse()) {
        if (redo) m.redo();
        else m.undo();
      }
    } finally {
      this.busy = false;
    }
    to.push(s);
    this.stopCapturing();
    return s;
  }

  undo() {
    return this.run(this.undos, this.redos, false);
  }

  redo() {
    return this.run(this.redos, this.undos, true);
  }

  canUndo() {
    return this.undos.length > 0;
  }

  canRedo() {
    return this.redos.length > 0;
  }

  get undoStack(): readonly Step[] {
    return this.undos;
  }

  get redoStack(): readonly Step[] {
    return this.redos;
  }

  stopCapturing() {
    this.group++;
    for (const m of this.mgrs.values()) m.stopCapturing();
  }

  clear() {
    for (const m of this.mgrs.values()) m.clear();
    this.undos = [];
    this.redos = [];
  }

  destroy() {
    for (const m of this.mgrs.values()) m.destroy();
    this.mgrs.clear();
  }
}

/** 文件 → 它所屬工作區合起來的 Y.Map（編輯器從 Y.XmlFragment 找卡片、媒體用） */
const joined = new WeakMap<Y.Doc, (name: RootName) => Roots>();

export function joinDoc(doc: Y.Doc, roots: (name: RootName) => Roots) {
  joined.set(doc, roots);
}

const partial = new WeakSet<Y.Doc>();
/** 這份文件屬於拆開的工作區：找不到的卡片可能只是沒有分享給我（spec「權限」） */
export const markPartial = (doc: Y.Doc) => void partial.add(doc);
export const isPartial = (doc: Y.Doc | null | undefined) => !!doc && partial.has(doc);

/** 在這份文件所屬的整個工作區裡找；不屬於任何工作區的文件只找它自己 */
export function lookup(doc: Y.Doc | null | undefined, name: RootName, id: string): unknown {
  if (!doc) return undefined;
  const r = joined.get(doc);
  return r ? r(name).get(id) : doc.getMap(name).get(id);
}

/** 把 from 每個最外層 Y.Map 的內容抄到 to（id 不重複；合成一份時用） */
export function copyInto(from: Y.Doc, to: Y.Doc) {
  to.transact(() => {
    for (const r of ROOT_NAMES) from.getMap(r).forEach((v, k) => to.getMap(r).set(k, v instanceof Y.AbstractType ? v.clone() : v));
  });
}
