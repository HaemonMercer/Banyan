import { boundsOf, newId } from "../desk/board";
import { addShape, boxOf, emptyDiagram, rectOf, snap, type Component, type Diagram, type Pt, type Shape, type ShapeStyle } from "../desk/draw";
import { MODULES, moduleShapes } from "./modules";

/**
 * Sketch：從 Draw 獨立出來的介面設計工具（參考 Figma）。Dock 的一種文件（`kind: "sketch"`），
 * 資料格式和 Draw 一樣是 `Diagram`（`src/desk/draw.ts`），畫面也共用 `DrawView`（`mode="sketch"`）。
 * 這裡是 Sketch 才有的純函式：
 *
 * - **元件（Component）**：選取的圖形變成元件的本體（`Shape.master`＝元件 id，`group` 也是元件 id）。
 *   **實例（Instance）**：本體的複本，每個圖形記住 `inst: { comp, src }`（`src` 是本體裡對應的圖形），
 *   同一個實例的圖形 `group` 相同（實例 id）。
 * - **同步**：每次改圖表都用 `syncComponents(前, 後)` 比對本體改了什麼，只把「改了的屬性」套到實例上，
 *   實例自己改過、本體沒動的屬性（文字、顏色…）就是覆寫，會保留（參考 Figma 的 overrides）。
 * - **模組**：內建的介面模組（按鈕、輸入框、導覽列…，`modules.ts`），插入後是一般的群組，可以再做成元件。
 */

/** 元件的本體圖形（照上下層順序）。 */
export const mainShapes = (d: Diagram, comp: string) => d.shapes.filter((s) => s.master === comp);

/** 圖形所屬的元件（本體或實例）。 */
export const compOf = (s: Shape | undefined) => s?.master ?? s?.inst?.comp;

export const findComponent = (d: Diagram, id: string | undefined) => (id ? d.components?.find((c) => c.id === id) : undefined);

/** 名稱不重複（「Button」已經有了就「Button 2」…）。 */
function freeName(d: Diagram, base: string): string {
  const used = new Set((d.components ?? []).map((c) => c.name.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!used.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

/** 可以做成元件：畫板以外、還不是元件本體或實例的圖形。 */
export const canComponent = (s: Shape) => s.kind !== "frame" && !s.master && !s.inst;

/**
 * 選取的圖形做成元件（群組一起算）；選取裡有畫板、本體或實例就不行。
 * 名稱：最下面那個圖形的圖層名稱（模組的「Button / Label」取「Button」）。
 */
export function createComponent(d: Diagram, ids: Iterable<string>, name?: string): { diagram: Diagram; comp: string } | null {
  const set = new Set(ids);
  const groups = new Set(d.shapes.filter((s) => set.has(s.id) && s.group).map((s) => s.group!));
  const picked = d.shapes.filter((s) => set.has(s.id) || (s.group && groups.has(s.group)));
  if (!picked.length || !picked.every(canComponent)) return null;
  const id = newId();
  const bottom = picked[0];
  const base = (name ?? (bottom.name || bottom.text || "").split(" / ")[0].split("\n")[0]).trim() || "Component";
  const comp: Component = { id, name: freeName(d, base.length > 40 ? base.slice(0, 40) : base) };
  const pick = new Set(picked.map((s) => s.id));
  return {
    diagram: {
      ...d,
      components: [...(d.components ?? []), comp],
      shapes: d.shapes.map((s) => (pick.has(s.id) ? { ...s, master: id, group: id } : s)),
    },
    comp: id,
  };
}

export function renameComponent(d: Diagram, comp: string, name: string): Diagram {
  const n = name.trim();
  const c = findComponent(d, comp);
  if (!c || !n || n === c.name) return d;
  return { ...d, components: d.components!.map((x) => (x.id === comp ? { ...x, name: freeName({ ...d, components: d.components!.filter((y) => y.id !== comp) }, n) } : x)) };
}

/** 本體圖形的複本（實例的一個圖形）。 */
function cloneForInstance(m: Shape, inst: string, dx: number, dy: number, parent?: string): Shape {
  const out: Shape = { ...m, id: newId(), x: m.x + dx, y: m.y + dy, group: inst, inst: { comp: m.master!, src: m.id } };
  delete out.master;
  delete out.locked;
  if (parent) out.parent = parent;
  else delete out.parent;
  return out;
}

/** 放一個實例，左上角在 at；回傳實例 id 與它的圖形 id。 */
export function instantiate(d: Diagram, comp: string, at: Pt): { diagram: Diagram; inst: string; ids: string[] } | null {
  const main = mainShapes(d, comp);
  // 轉過的圖形照實際佔的範圍放
  const b = boundsOf(main.map(boxOf));
  if (!b) return null;
  const inst = newId();
  const shapes = main.map((m) => cloneForInstance(m, inst, at.x - b.x, at.y - b.y));
  return { diagram: { ...d, shapes: [...d.shapes, ...shapes] }, inst, ids: shapes.map((s) => s.id) };
}

/** 實例的圖形（照上下層順序）。 */
export const instanceShapes = (d: Diagram, inst: string) => d.shapes.filter((s) => s.inst && s.group === inst);

/** 解除連結：實例變成一般的群組。 */
export function detachInstances(d: Diagram, ids: Iterable<string>): Diagram {
  const set = new Set(ids);
  const insts = new Set(d.shapes.filter((s) => set.has(s.id) && s.inst).map((s) => s.group!));
  if (!insts.size) return d;
  return {
    ...d,
    shapes: d.shapes.map((s) => {
      if (!s.inst || !insts.has(s.group!)) return s;
      const out = { ...s };
      delete out.inst;
      return out;
    }),
  };
}

/** 實例左上角對應到本體左上角的位移（用一個找得到本體的圖形算）。 */
function instanceOffset(main: Map<string, Shape>, mainOrigin: Pt, shapes: Shape[]): Pt | null {
  for (const s of shapes) {
    const m = main.get(s.inst!.src);
    if (m) return { x: s.x - (m.x - mainOrigin.x), y: s.y - (m.y - mainOrigin.y) };
  }
  const b = boundsOf(shapes.map(rectOf));
  return b ? { x: b.x, y: b.y } : null;
}

/** 重設實例：拿掉所有覆寫，和本體一模一樣（位置照舊）。 */
export function resetInstances(d: Diagram, ids: Iterable<string>): Diagram {
  const set = new Set(ids);
  const insts = [...new Set(d.shapes.filter((s) => set.has(s.id) && s.inst).map((s) => s.group!))];
  let out = d;
  for (const inst of insts) {
    const shapes = instanceShapes(out, inst);
    const comp = shapes[0]?.inst?.comp;
    const main = comp ? mainShapes(out, comp) : [];
    const mb = boundsOf(main.map(rectOf));
    if (!mb || !comp) continue;
    const at = instanceOffset(new Map(main.map((m) => [m.id, m])), mb, shapes)!;
    const bySrc = new Map(shapes.map((s) => [s.inst!.src, s]));
    const parent = shapes[0].parent;
    const fresh = main.map((m) => {
      const c = cloneForInstance(m, inst, at.x - mb.x, at.y - mb.y, parent);
      const old = bySrc.get(m.id);
      return old ? { ...c, id: old.id, hidden: old.hidden } : c;
    });
    for (const f of fresh) if (!f.hidden) delete f.hidden;
    // 換在原本第一個圖形的位置
    const first = out.shapes.findIndex((s) => s.inst && s.group === inst);
    const rest = out.shapes.filter((s) => !(s.inst && s.group === inst));
    rest.splice(Math.min(first, rest.length), 0, ...fresh);
    out = { ...out, shapes: rest };
  }
  return out;
}

const STYLE_KEYS = (s: ShapeStyle) => Object.keys(s) as (keyof ShapeStyle)[];
/** 本體改了、要跟著改的屬性（位置大小另外算） */
const CONTENT_KEYS = ["kind", "text", "src", "path", "name", "hidden", "rot"] as const;

/**
 * 同步實例：比對改之前（prev）與改之後（next）的元件本體，把改了的地方套到每個實例上。
 * - 本體裡改了的屬性、樣式（一個一個比）與相對位置大小 → 實例跟著改；沒改的保留實例自己的（覆寫）。
 * - 本體新增的圖形 → 每個實例加上；刪掉的 → 實例也刪掉。
 * - 本體整個刪掉 → 元件拿掉，實例變成一般的群組。
 * 本體沒變就原封不動回傳 next。
 */
export function syncComponents(prev: Diagram, next: Diagram): Diagram {
  const comps = next.components ?? [];
  if (!comps.length) return next;
  const prevById = new Map(prev.shapes.map((s) => [s.id, s]));
  let shapes = next.shapes;
  let changed = false;
  let components = comps;
  for (const c of comps) {
    const mainNext = shapes.filter((s) => s.master === c.id);
    const mainPrev = prev.shapes.filter((s) => s.master === c.id);
    if (!mainNext.length) {
      // 本體刪掉了：實例解除連結
      components = components.filter((x) => x.id !== c.id);
      shapes = shapes.map((s) => {
        if (s.inst?.comp !== c.id) return s;
        const out = { ...s };
        delete out.inst;
        return out;
      });
      changed = true;
      continue;
    }
    const same = mainNext.length === mainPrev.length && mainNext.every((s) => prevById.get(s.id) === s);
    if (same) continue;
    const pb = boundsOf(mainPrev.map(rectOf));
    const nb = boundsOf(mainNext.map(rectOf))!;
    const prevMain = new Map(mainPrev.map((m) => [m.id, m]));
    const nextIds = new Set(mainNext.map((m) => m.id));
    // 每個實例
    const insts = new Map<string, Shape[]>();
    for (const s of shapes) if (s.inst?.comp === c.id) insts.set(s.group!, [...(insts.get(s.group!) ?? []), s]);
    if (!insts.size) continue;
    const patched = new Map<string, Shape | null>();
    const adds = new Map<string, Shape[]>();
    for (const [inst, list] of insts) {
      const at = (pb && instanceOffset(prevMain, pb, list)) || { x: list[0].x, y: list[0].y };
      const bySrc = new Map(list.map((s) => [s.inst!.src, s]));
      for (const s of list) if (!nextIds.has(s.inst!.src)) patched.set(s.id, null);
      for (const m of mainNext) {
        const pm = prevMain.get(m.id);
        const ex = bySrc.get(m.id);
        const relX = m.x - nb.x;
        const relY = m.y - nb.y;
        if (!pm) {
          // 本體新增的圖形
          if (!ex) adds.set(inst, [...(adds.get(inst) ?? []), cloneForInstance(m, inst, at.x - nb.x, at.y - nb.y, list[0].parent)]);
          continue;
        }
        if (!ex || pm === m) continue;
        let out: Shape = ex;
        const set = <K extends keyof Shape>(k: K, v: Shape[K]) => {
          if (out[k] === v) return;
          if (out === ex) out = { ...ex };
          if (v === undefined) delete out[k];
          else out[k] = v;
        };
        for (const k of CONTENT_KEYS) if (m[k] !== pm[k]) set(k, m[k]);
        const st = STYLE_KEYS(m.style).filter((k) => m.style[k] !== pm.style[k]);
        if (st.length) {
          const style = { ...out.style };
          for (const k of st) (style as Record<string, unknown>)[k] = m.style[k];
          set("style", style);
        }
        const pRelX = pb ? pm.x - pb.x : relX;
        const pRelY = pb ? pm.y - pb.y : relY;
        if (pRelX !== relX || pRelY !== relY || pm.w !== m.w || pm.h !== m.h) {
          set("x", at.x + relX);
          set("y", at.y + relY);
          set("w", m.w);
          set("h", m.h);
        }
        if (out !== ex) patched.set(ex.id, out);
      }
    }
    if (!patched.size && !adds.size) continue;
    changed = true;
    const lastOf = new Map<string, string>();
    for (const [inst, list] of insts) lastOf.set(list[list.length - 1].id, inst);
    const outShapes: Shape[] = [];
    for (const s of shapes) {
      const p = patched.has(s.id) ? patched.get(s.id) : s;
      if (p) outShapes.push(p);
      const inst = lastOf.get(s.id);
      if (inst && adds.has(inst)) outShapes.push(...adds.get(inst)!);
    }
    shapes = outShapes;
  }
  if (!changed) return next;
  const out: Diagram = { ...next, shapes };
  if (components.length) out.components = components;
  else delete out.components;
  return out;
}

/* ─── 模組 ─── */

/** 插入一個內建模組，左上角在 at；兩個以上的圖形是一個群組。 */
export function insertModule(d: Diagram, id: string, at: Pt): { diagram: Diagram; ids: string[] } | null {
  const m = MODULES.find((x) => x.id === id);
  if (!m) return null;
  const parts = moduleShapes(m);
  const group = parts.length > 1 ? newId() : undefined;
  const shapes = parts.map((p) => ({ ...p, id: newId(), x: p.x + snap(at.x), y: p.y + snap(at.y), ...(group ? { group } : {}) }));
  return { diagram: { ...d, shapes: [...d.shapes, ...shapes] }, ids: shapes.map((s) => s.id) };
}

/* ─── 範例（新文件） ─── */

/** 新的 Sketch 文件：一個手機畫面（導覽列、標題、卡片、按鈕），按鈕做成元件，畫面裡放它的實例。 */
export function starterSketch(): Diagram {
  const f = addShape(emptyDiagram(), "frame", 0, 0, { w: 390, h: 844, text: "Phone" });
  let d = f.diagram;
  const into = (r: { diagram: Diagram; ids: string[] }) => {
    const set = new Set(r.ids);
    d = { ...r.diagram, shapes: r.diagram.shapes.map((s) => (set.has(s.id) ? { ...s, parent: f.id } : s)) };
  };
  into(insertModule(d, "navbar-mobile", { x: 0, y: 0 })!);
  into(insertModule(d, "heading", { x: 20, y: 80 })!);
  into(insertModule(d, "card", { x: 20, y: 190 })!);
  // 按鈕：本體放在畫面右邊，畫面裡是實例
  const btn = insertModule(d, "button", { x: 470, y: 0 })!;
  const made = createComponent(btn.diagram, btn.ids)!;
  d = made.diagram;
  into(instantiate(d, made.comp, { x: 20, y: 470 })!);
  return d;
}
