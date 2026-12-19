// 白板的工具（spec「伺服器的 MCP 第三批」）：edit_board、arrange_board。
// 物件可以用物件 id、卡片 id（這個白板上的那一張）或前面步驟的 $代號 指。
import { addItem, addMindNode, attachMind, createBoardIn, detachMind, findCardItem, findOnCanvas, itemsOf, maxZ, moveBoard, removeItems, renameBoard, setMindLayout, setMindPalette, updateItems, type NewItem } from "../store/actions";
import { buildMind, kidsOf, layoutMind, MIND_PALETTES, mindRoot, mindTree } from "../store/mind";
import { boardSize } from "../store/media";
import { EDGE_COLORS, isBox, type Arrow, type BoxItem, type EdgeItem, type Item, type MindLayout, type MindPalette, type Rect, type Side } from "../store/model";
import { addLine, addTable, ensureCell, fillCells, MAX_COLS, MAX_ROWS, removeLine } from "../store/table";
import { fragmentFromMarkdown } from "../editor/markdown";
import { color, Ctx, has, list, num, oneOf, runOps, str, unknownOp, type Args } from "./ops";
import { cardName, ToolError } from "./tools";

const GAP = 24;
const PAD = 32;
const HEAD = 56;
const CARD_W = 280;

/** 物件大概多高：沒存高度的照字數估（和 cardGrid 一樣，寧可多留） */
export function heightOf(c: Ctx, it: BoxItem): number {
  if (it.h) return it.h;
  const lines = (t: string, per: number) => t.split("\n").reduce((h, l) => h + Math.ceil(Math.max(1, l.length) / per) * 28, 0);
  const per = Math.max(4, Math.floor(it.w / 18));
  if (it.type === "card") return it.collapsed ? 48 : Math.min(900, 48 + lines(c.v.snap.cards[it.cardId]?.body ?? "", per));
  if (it.type === "text" || it.type === "node") return 16 + lines(it.text, per);
  if (it.type === "table") return it.rows.length * 40;
  return 160;
}

const boxesOf = (c: Ctx, board: string) => Object.values(c.s.getSnapshot().items[board] ?? {}).filter(isBox).filter((b) => !(b.type === "card" && b.dbId));
const rectOf = (c: Ctx, b: BoxItem): Rect => ({ x: b.x, y: b.y, w: b.w, h: heightOf(c, b) });

/** 心智圖的節點在哪裡：位置是排出來的，不是存的 */
const mindRects = (c: Ctx, board: string) => {
  const items = c.s.getSnapshot().items[board] ?? {};
  const wide = (b: BoxItem) => (b.type === "node" ? Math.max(b.w, Math.min(320, Math.max(...b.text.split("\n").map((l) => l.length)) * 16 + 28)) : b.w);
  const m = buildMind(items);
  return { m, spots: layoutMind(items, m, (b) => ({ w: wide(b), h: heightOf(c, b) })) };
};

/** 白板內容右邊的空位 */
export function freeSpot(c: Ctx, board: string, except: ReadonlySet<string> = new Set()): { x: number; y: number } {
  const { spots } = mindRects(c, board);
  const rs = boxesOf(c, board).filter((b) => !except.has(b.id) && (!b.mindParent || spots.has(b.id))).map((b) => spots.get(b.id)?.rect ?? rectOf(c, b));
  return rs.length ? { x: Math.max(...rs.map((r) => r.x + r.w)) + 80, y: Math.min(...rs.map((r) => r.y)) } : { x: 80, y: 80 };
}

/** 找這個白板上的物件 */
export function itemIn(c: Ctx, board: string, x: unknown): string {
  const id = c.id(x);
  const items = c.s.getSnapshot().items[board] ?? {};
  const hit = items[id] ? id : c.s.cards.has(id) ? findCardItem(c.s, board, id) : (Object.values(items).find((i) => (i.type === "board" && i.boardId === id) || (i.type === "doc" && i.docId === id) || (i.type === "image" && i.media === id))?.id ?? null);
  const it = hit ? items[hit] : undefined;
  const h = c.v.h;
  const hidden = it && ((it.type === "card" && h.cards.has(it.cardId)) || (it.type === "doc" && h.docs.has(it.docId)) || (it.type === "board" && h.boards.has(it.boardId)) || (it.type === "image" && h.media.has(it.media)));
  if (!it || hidden) throw new ToolError(`這個白板上沒有這個物件（${id}）。物件的 id 用 read 讀白板就看得到；也可以給卡片的 id。`);
  return it.id;
}

/** 放在哪裡：給了 x、y 用它；給了 section 放進區塊下方；不然找空位 */
function spot(c: Ctx, board: string, o: Args): { x: number; y: number } {
  const [x, y] = [num(o.x), num(o.y)];
  if (x !== undefined && y !== undefined) return { x, y };
  return freeSpot(c, board);
}

/** 區塊裡最下面的空位；放完要把區塊撐大 */
function inSection(c: Ctx, board: string, sec: string, sizes: { w: number; h: number }[]): { x: number; y: number }[] {
  const items = c.s.getSnapshot().items[board];
  const s = items[sec];
  if (s?.type !== "section") throw new ToolError("section 要是區塊的物件 id。");
  const r = rectOf(c, s);
  const inner = boxesOf(c, board).filter((b) => b.id !== sec && b.type !== "section").map((b) => rectOf(c, b)).filter((b) => b.x + b.w / 2 >= r.x && b.x + b.w / 2 <= r.x + r.w && b.y + b.h / 2 >= r.y && b.y + b.h / 2 <= r.y + r.h);
  const top = inner.length ? Math.max(...inner.map((b) => b.y + b.h)) + GAP : r.y + HEAD;
  const cols = Math.max(1, Math.floor((r.w - PAD * 2 + GAP) / ((sizes[0]?.w ?? CARD_W) + GAP)));
  const at = grid(sizes, cols);
  const bottom = top + at.h + PAD;
  const right = r.x + PAD * 2 + at.w;
  updateItems(c.s, board, { [sec]: { ...(bottom > r.y + r.h && { h: bottom - r.y }), ...(right > r.x + r.w && { w: right - r.x }) } as Partial<Item> });
  return at.at.map((p) => ({ x: r.x + PAD + p.x, y: top + p.y }));
}

/** 排成格子：每一列一樣高，欄寬照最寬的 */
export function grid(sizes: { w: number; h: number }[], cols: number, gap = GAP): { w: number; h: number; at: { x: number; y: number }[] } {
  const n = Math.max(1, Math.min(cols, sizes.length || 1));
  const widths = Array.from({ length: n }, (_, k) => Math.max(0, ...sizes.filter((_, i) => i % n === k).map((s) => s.w)));
  const at: { x: number; y: number }[] = [];
  let y = 0;
  for (let i = 0; i < sizes.length; i += n) {
    const row = sizes.slice(i, i + n);
    let x = 0;
    row.forEach((_, k) => {
      at.push({ x, y });
      x += widths[k] + gap;
    });
    y += Math.max(...row.map((r) => r.h)) + gap;
  }
  return { w: widths.reduce((a, b) => a + b, 0) + gap * (n - 1), h: Math.max(0, y - gap), at };
}

const ARROWS = ["none", "end", "start", "both"] as const;
const STYLES = ["straight", "curve", "elbow"] as const;
const SIDES = ["left", "right", "top", "bottom"] as const;
const LAYOUTS = ["right", "both"] as const;
const PALETTES = Object.keys(MIND_PALETTES) as MindPalette[];

function edgeFields(o: Args): Partial<EdgeItem> {
  const col = color(o.color);
  if (col && !EDGE_COLORS.includes(col)) throw new ToolError(`連線的顏色只能是 ${EDGE_COLORS.join(", ")}。`);
  const out: Partial<EdgeItem> = {
    label: has(o, "label") ? str(o.label) : undefined,
    arrow: oneOf<Arrow>(o.arrow, ARROWS, "arrow "),
    style: oneOf(o.style, STYLES, "style "),
    dash: oneOf(o.dash, ["solid", "dash", "dot"] as const, "dash "),
    weight: oneOf(o.weight, ["thin", "medium", "thick"] as const, "weight "),
    fromSide: oneOf<Side>(o.from_side, SIDES, "from_side "),
    toSide: oneOf<Side>(o.to_side, SIDES, "to_side "),
    color: col,
  };
  for (const k of Object.keys(out) as (keyof EdgeItem)[]) if (out[k as keyof typeof out] === undefined) delete out[k as keyof typeof out];
  return out;
}

interface Tree {
  text?: unknown;
  card?: unknown;
  ref?: unknown;
  children?: unknown;
}

const OPS = ["create_board", "rename_board", "move_board", "add_cards", "add_text", "add_section", "add_table", "add_media", "connect", "add_mindmap", "add_node", "attach_node", "detach_node", "update", "move", "remove", "set_cells", "add_lines", "remove_lines"];

export async function editBoard(c: Ctx, a: Args) {
  const { s } = c;
  /** 這次呼叫預設的白板；沒有指定 board 時，create_board 之後換成新的 */
  let cur = a.board !== undefined ? c.board(a.board) : "";
  const on = (o: Args) => (o.board !== undefined ? c.board(o.board) : cur || c.board(undefined));
  const nodes = { n: 0 };
  const results = await runOps(a, (op, o) => {
    switch (op) {
      case "create_board": {
        const parent = o.parent !== undefined && o.parent !== null ? c.board(o.parent) : null;
        const [x, y] = [num(o.x), num(o.y)];
        const r = createBoardIn(s, str(o.title) || "未命名白板", { parent, ...(x !== undefined && y !== undefined ? { at: { x, y } } : parent && { at: freeSpot(c, parent) }) });
        if (a.board === undefined) cur = r.id;
        return { board: c.name(o, r.id) };
      }
      case "rename_board": {
        if (!str(o.title).trim()) throw new ToolError("要給 title。");
        renameBoard(s, on(o), str(o.title));
        return;
      }
      case "move_board": {
        const id = on(o);
        const parent = o.parent === null || o.parent === undefined || o.parent === "" ? null : c.board(o.parent);
        // 子白板預設跟上層一樣分享
        if (parent && s.isSharedBoard(parent) && !s.isSharedBoard(id)) throw new ToolError("上層白板有分享給別人，搬進去會讓別人看到這個私人的白板，所以不做。請使用者自己搬。");
        const r = moveBoard(s, id, parent, { index: num(o.index) });
        if (!r.ok) throw new ToolError("不能把白板放到自己或自己的子白板裡。");
        return;
      }
      case "add_cards": {
        const b = on(o);
        const ids = c.ids(o.cards).map((x) => c.card(x));
        if (!ids.length) throw new ToolError("cards 是空的。");
        ids.forEach((id) => c.noLeak(b, "cards", id, cardName(c.v, id)));
        const fresh = ids.filter((id) => !findOnCanvas(s, b, id));
        const sizes = fresh.map((cardId) => ({ w: CARD_W, h: heightOf(c, { type: "card", cardId, w: CARD_W, h: null } as BoxItem) }));
        const at = o.section !== undefined ? inSection(c, b, itemIn(c, b, o.section), sizes) : (() => {
          const p = spot(c, b, o);
          return grid(sizes, num(o.columns) ?? 3).at.map((q) => ({ x: p.x + q.x, y: p.y + q.y }));
        })();
        const col = color(o.color);
        const items = fresh.map((cardId, i) => addItem(s, b, { type: "card", cardId, ...at[i], w: CARD_W, h: null, ...(col && { color: col }) }).id);
        return { items: ids.map((id) => ({ card: id, item: findOnCanvas(s, b, id) })), ...(fresh.length < ids.length && { alreadyThere: ids.length - fresh.length }), added: items.length };
      }
      case "add_text": {
        const b = on(o);
        if (!str(o.text).trim()) throw new ToolError("要給 text。");
        const w = num(o.w) ?? CARD_W;
        const p = o.section !== undefined ? inSection(c, b, itemIn(c, b, o.section), [{ w, h: heightOf(c, { type: "text", text: str(o.text), w, h: null } as BoxItem) }])[0] : spot(c, b, o);
        return { item: c.name(o, addItem(s, b, { type: "text", text: str(o.text), ...p, w, h: null, ...(color(o.color) && { color: color(o.color) }) }).id) };
      }
      case "add_section": {
        const b = on(o);
        const around = c.ids(o.around).map((x) => itemIn(c, b, x));
        let r: Rect;
        if (around.length) {
          const rs = around.map((id) => rectOf(c, s.getSnapshot().items[b][id] as BoxItem));
          const x = Math.min(...rs.map((q) => q.x)) - PAD;
          const y = Math.min(...rs.map((q) => q.y)) - HEAD;
          r = { x, y, w: Math.max(...rs.map((q) => q.x + q.w)) + PAD - x, h: Math.max(...rs.map((q) => q.y + q.h)) + PAD - y };
        } else r = { ...spot(c, b, o), w: num(o.w) ?? 660, h: num(o.h) ?? 420 };
        return { item: c.name(o, addItem(s, b, { type: "section", title: str(o.title), ...r, ...(color(o.color) && { color: color(o.color) }) }).id) };
      }
      case "add_table": {
        const b = on(o);
        const cells = rowsOf(o.cells);
        const id = addTable(s, b, spot(c, b, o));
        tableTo(c, b, id, cells);
        updateItems(s, b, { [id]: { ...(has(o, "head_row") && { headRow: !!o.head_row }), ...(has(o, "head_col") && { headCol: !!o.head_col }) } as Partial<Item> });
        return { item: c.name(o, id) };
      }
      case "add_media": {
        const b = on(o);
        const id = c.media(o.media);
        c.noLeak(b, "media", id, c.v.snap.media[id].name);
        return { item: c.name(o, addItem(s, b, { type: "image", media: id, ...spot(c, b, o), ...boardSize(c.v.snap.media[id]) } as NewItem).id) };
      }
      case "connect": {
        const b = on(o);
        const [from, to] = [itemIn(c, b, o.from), itemIn(c, b, o.to)];
        if (from === to) throw new ToolError("不能連到自己。");
        const f = edgeFields(o);
        const old = Object.values(s.getSnapshot().items[b]).find((e) => e.type === "edge" && ((e.from === from && e.to === to) || (e.from === to && e.to === from)));
        if (old) {
          if (Object.keys(f).length) updateItems(s, b, { [old.id]: f });
          return { item: c.name(o, old.id), note: "本來就有連線，改了它的樣子" };
        }
        return { item: c.name(o, addItem(s, b, { type: "edge", from, to, label: "", arrow: "end", style: "curve", color: "default", ...f } as NewItem).id) };
      }
      case "add_mindmap": {
        const b = on(o);
        const root = o.card !== undefined ? placeCard(c, b, o.card, spot(c, b, o)) : addItem(s, b, { type: "node", text: str(o.text) || "中心主題", ...spot(c, b, o), w: 100, h: null } as NewItem).id;
        branch(c, b, root, o.children, nodes, 0);
        const layout = oneOf<MindLayout>(o.layout, LAYOUTS, "layout ");
        if (layout) setMindLayout(s, b, root, layout);
        const pal = oneOf<MindPalette>(o.palette, PALETTES, "palette ");
        if (pal) setMindPalette(s, b, root, pal);
        // 沒有指定位置：左邊的分支不要蓋到原本的內容
        if (num(o.x) === undefined || num(o.y) === undefined) {
          const { m, spots } = mindRects(c, b);
          const at = s.getSnapshot().items[b][root] as BoxItem;
          const left = Math.min(...mindTree(m, root).map((id) => spots.get(id)?.rect.x ?? at.x));
          if (left < at.x) updateItems(s, b, { [root]: { x: at.x + (at.x - left) } });
        }
        return { item: c.name(o, root), nodes: nodes.n + 1 };
      }
      case "add_node": {
        const b = on(o);
        const parent = itemIn(c, b, o.parent);
        mindable(c, b, parent);
        const id = o.card !== undefined ? placeCard(c, b, o.card, { x: 0, y: 0 }) : addMindNode(s, b, { parent });
        if (o.card !== undefined) attachMind(s, b, id, { parent });
        else updateItems(s, b, { [id]: { text: str(o.text) } as Partial<Item> });
        branch(c, b, id, o.children, nodes, 0);
        return { item: c.name(o, id) };
      }
      case "attach_node": {
        const b = on(o);
        const [id, parent] = [itemIn(c, b, o.item), itemIn(c, b, o.parent)];
        mindable(c, b, parent);
        mindable(c, b, id);
        const after = o.after !== undefined ? itemIn(c, b, o.after) : undefined;
        attachMind(s, b, id, { parent, ...(after && { ref: after, where: "after" as const }) });
        if ((s.getSnapshot().items[b][id] as BoxItem).mindParent !== parent) throw new ToolError("不能接到自己的下層。");
        return;
      }
      case "detach_node": {
        const b = on(o);
        detachMind(s, b, itemIn(c, b, o.item), spot(c, b, o));
        return;
      }
      case "update": {
        const b = on(o);
        for (const x of o.items !== undefined ? list(o.items) : [o.item]) update(c, b, itemIn(c, b, x), o);
        return;
      }
      case "move": {
        const b = on(o);
        const ids = (o.items !== undefined ? list(o.items) : [o.item]).map((x) => itemIn(c, b, x));
        const all = s.getSnapshot().items[b];
        const bs = ids.map((id) => all[id]).filter(isBox);
        if (!bs.length) throw new ToolError("連線不能移動，移動它接的物件就好。");
        if (o.section !== undefined) {
          const at = inSection(c, b, itemIn(c, b, o.section), bs.map((q) => ({ w: q.w, h: heightOf(c, q) })));
          updateItems(s, b, Object.fromEntries(bs.map((q, i) => [q.id, at[i]])));
          return;
        }
        const [x, y] = [num(o.x), num(o.y)];
        const dx = num(o.dx) ?? (x !== undefined ? x - Math.min(...bs.map((q) => q.x)) : 0);
        const dy = num(o.dy) ?? (y !== undefined ? y - Math.min(...bs.map((q) => q.y)) : 0);
        if (!dx && !dy) throw new ToolError("要給 x、y（左上角移到哪裡）、dx、dy（移動多少）或 section（移進哪個區塊）。");
        updateItems(s, b, Object.fromEntries(bs.map((q) => [q.id, { x: q.x + dx, y: q.y + dy }])));
        return;
      }
      case "remove": {
        const b = on(o);
        const ids = (o.items !== undefined ? list(o.items) : [o.item]).map((x) => itemIn(c, b, x));
        const all = s.getSnapshot().items[b];
        for (const id of ids) {
          const t = all[id]?.type;
          if (t === "board") throw new ToolError("子白板不能從白板上拿掉：要搬走用 move_board，要刪除用 delete。");
          if ((t === "database" && !(all[id] as { source?: unknown }).source) || t === "doc") c.needDelete(`拿掉${t === "doc" ? "文件" : "資料庫"}（內容會一起刪除）`);
        }
        removeItems(s, b, ids);
        return { removed: ids.length };
      }
      case "set_cells": {
        const b = on(o);
        const id = itemIn(c, b, o.item);
        const t = table(c, b, id);
        const [r, k] = [(num(o.row) ?? 1) - 1, (num(o.column) ?? 1) - 1];
        if (!t.rows[r] || !t.cols[k]) throw new ToolError(`表格有 ${t.rows.length} 列、${t.cols.length} 欄，沒有第 ${r + 1} 列第 ${k + 1} 欄。`);
        if (fillCells(s, b, id, t.rows[r].id, t.cols[k].id, rowsOf(o.cells))) throw new ToolError(`表格最多 ${MAX_COLS} 欄、${MAX_ROWS} 列，放不下。`);
        return;
      }
      case "add_lines":
      case "remove_lines": {
        const b = on(o);
        const id = itemIn(c, b, o.item);
        const axis = oneOf(o.axis, ["row", "col"] as const, "axis ") ?? "row";
        const at = (num(o.at) ?? NaN) - 1;
        const n = Math.max(1, num(o.count) ?? 1);
        for (let i = 0; i < n; i++) {
          const t = table(c, b, id);
          const lines = axis === "row" ? t.rows : t.cols;
          if (op === "add_lines") {
            if (!addLine(s, b, id, axis, Number.isNaN(at) ? lines.length : at + i)) throw new ToolError(`表格最多 ${MAX_COLS} 欄、${MAX_ROWS} 列。`);
          } else {
            if (!lines[at]) throw new ToolError(`沒有第 ${at + 1} ${axis === "row" ? "列" : "欄"}。`);
            if (lines.length === 1) throw new ToolError("最後一列或一欄不能刪。");
            removeLine(s, b, id, axis, lines[at].id);
          }
        }
        return;
      }
      default:
        throw unknownOp(op, OPS);
    }
  });
  return { board: cur || undefined, done: (a.ops as unknown[]).length, results };
}

function placeCard(c: Ctx, b: string, x: unknown, at: { x: number; y: number }): string {
  const cardId = c.card(x);
  c.noLeak(b, "cards", cardId, cardName(c.v, cardId));
  return addItem(c.s, b, { type: "card", cardId, ...at, w: CARD_W, h: null }).id;
}

function mindable(c: Ctx, b: string, id: string) {
  const t = c.s.getSnapshot().items[b][id]?.type;
  if (t !== "node" && t !== "card") throw new ToolError("心智圖的節點只能是文字節點或卡片。");
}

/** 一層一層接上去 */
function branch(c: Ctx, b: string, parent: string, kids: unknown, n: { n: number }, depth: number) {
  if (kids === undefined || kids === null) return;
  if (!Array.isArray(kids)) throw new ToolError("children 要是陣列，每一項是文字或 { text, children }。");
  if (depth > 12) throw new ToolError("心智圖太深了，最多 12 層。");
  for (const k of kids as (string | Tree)[]) {
    if (++n.n > 300) throw new ToolError("一次最多新增 300 個節點。");
    const t: Tree = typeof k === "string" ? { text: k } : (k ?? {});
    let id: string;
    if (t.card !== undefined) attachMind(c.s, b, (id = placeCard(c, b, t.card, { x: 0, y: 0 })), { parent });
    else {
      if (!str(t.text).trim()) throw new ToolError("節點要有 text 或 card。");
      id = addMindNode(c.s, b, { parent });
      updateItems(c.s, b, { [id]: { text: str(t.text) } as Partial<Item> });
    }
    c.name(t as Args, id);
    branch(c, b, id, t.children, n, depth + 1);
  }
}

function rowsOf(x: unknown): string[][] {
  if (!Array.isArray(x) || !x.length || !x.every(Array.isArray)) throw new ToolError("cells 要是二維陣列：每一列是一個陣列，例如 [[\"名稱\",\"年份\"],[\"Steel\",\"2007\"]]。");
  const w = Math.max(...(x as unknown[][]).map((r) => r.length));
  if (!w) throw new ToolError("cells 是空的。");
  if (w > MAX_COLS || x.length > MAX_ROWS) throw new ToolError(`表格最多 ${MAX_COLS} 欄、${MAX_ROWS} 列。`);
  return (x as unknown[][]).map((r) => Array.from({ length: w }, (_, i) => (r[i] === undefined || r[i] === null ? "" : String(r[i]))));
}

function table(c: Ctx, b: string, id: string) {
  const t = c.s.getSnapshot().items[b][id];
  if (t?.type !== "table") throw new ToolError("這個物件不是表格。");
  return t;
}

/** 新的表格是 3×3：改成剛好放得下 */
function tableTo(c: Ctx, b: string, id: string, cells: string[][]) {
  const { s } = c;
  for (const [axis, want] of [["row", cells.length], ["col", cells[0].length]] as const) {
    const lines = () => (axis === "row" ? table(c, b, id).rows : table(c, b, id).cols);
    while (lines().length > want) removeLine(s, b, id, axis, lines()[lines().length - 1].id);
    while (lines().length < want) addLine(s, b, id, axis, lines().length);
  }
  const t = table(c, b, id);
  t.rows.forEach((r) => t.cols.forEach((k) => ensureCell(s, b, id, r.id, k.id)));
  fillCells(s, b, id, t.rows[0].id, t.cols[0].id, cells);
}

function update(c: Ctx, b: string, id: string, o: Args) {
  const { s } = c;
  const it = s.getSnapshot().items[b][id];
  const patch: Record<string, unknown> = {};
  if (it.type === "edge") {
    Object.assign(patch, edgeFields(o));
    if (o.from !== undefined) patch.from = itemIn(c, b, o.from);
    if (o.to !== undefined) patch.to = itemIn(c, b, o.to);
    if ((patch.from ?? it.from) === (patch.to ?? it.to)) throw new ToolError("不能連到自己。");
  } else {
    const col = color(o.color);
    if (col) patch.color = col;
    for (const k of ["x", "y", "w", "h"] as const) {
      const n = num(o[k]);
      if (n === undefined) continue;
      if ((k === "w" || k === "h") && n < 20) throw new ToolError("w、h 太小了。");
      if (it.type === "table" && (k === "w" || k === "h")) continue;
      patch[k] = n;
    }
    if (has(o, "title")) {
      if (it.type !== "section" && it.type !== "database") throw new ToolError("title 只能用在區塊；卡片的名字用 edit_card 改。");
      patch.title = str(o.title);
    }
    if (has(o, "text")) {
      if (it.type === "node") patch.text = str(o.text);
      else if (it.type === "text") s.transact(() => itemsOf(s, b)!.get(id)!.set("doc", fragmentFromMarkdown(str(o.text))));
      else throw new ToolError("text 只能用在文字和心智圖節點；卡片的內容用 edit_card 改。");
    }
    if (has(o, "collapsed")) {
      const inMind = it.type === "node" || it.mindParent || kidsOf(buildMind(s.getSnapshot().items[b]), id).length;
      if (it.type === "card" || it.type === "doc" || it.type === "image") patch.collapsed = !!o.collapsed;
      else if (inMind) patch.mindCollapsed = !!o.collapsed;
      else throw new ToolError("這個物件不能摺疊。");
    }
    if (it.type === "table") {
      if (has(o, "head_row")) patch.headRow = !!o.head_row;
      if (has(o, "head_col")) patch.headCol = !!o.head_col;
    }
    const layout = oneOf<MindLayout>(o.layout, LAYOUTS, "layout ");
    const pal = oneOf<MindPalette>(o.palette, PALETTES, "palette ");
    if (layout || pal) {
      const root = mindRoot(buildMind(s.getSnapshot().items[b]), id);
      if (layout) setMindLayout(s, b, root, layout);
      if (pal) setMindPalette(s, b, root, pal);
    }
  }
  if (Object.keys(patch).length) updateItems(s, b, { [id]: patch as Partial<Item> });
}

// ---------- arrange_board ----------

interface Group {
  title?: unknown;
  color?: unknown;
  items?: unknown;
  section?: unknown;
}

/** 排列：位置由 Banyan 算，不重疊 */
export function arrangeBoard(c: Ctx, a: Args) {
  const { s } = c;
  const b = c.board(a.board);
  const layout = oneOf(a.layout, ["sections", "grid", "row", "column"] as const, "layout ") ?? (a.groups ? "sections" : "grid");
  const cols = Math.max(1, Math.min(12, Math.floor(num(a.columns) ?? 3)));
  const all = () => s.getSnapshot().items[b];
  /** 放得進排列的物件：卡片還不在白板上就先放上來 */
  const pick = (x: unknown): string => {
    const id = c.id(x);
    if (c.s.cards.has(id) && !findOnCanvas(s, b, id)) return placeCard(c, b, id, { x: 0, y: 0 });
    const k = itemIn(c, b, id);
    const it = all()[k];
    if (!isBox(it) || it.type === "section") throw new ToolError("items 只能是卡片、文字、表格、媒體等物件，不能是連線或區塊。");
    if (it.mindParent) throw new ToolError("心智圖裡的節點位置是自動排的，不能單獨排；可以排中心主題。");
    if (it.type === "card" && it.dbId) throw new ToolError("在資料庫裡的卡片不能排在白板上。");
    return k;
  };
  const sizeOf = (id: string) => {
    const it = all()[id] as BoxItem;
    return { w: it.w, h: heightOf(c, it) };
  };
  if (layout !== "sections") {
    const given = list(a.items).map(pick);
    const ids = given.length ? given : boxesOf(c, b).filter((x) => !x.mindParent && x.type !== "section").sort((x, y) => x.y - y.y || x.x - y.x).map((x) => x.id);
    if (!ids.length) throw new ToolError("這個白板上沒有可以排的物件。");
    const g = grid(ids.map(sizeOf), layout === "row" ? ids.length : layout === "column" ? 1 : cols);
    const bs = ids.map((id) => all()[id] as BoxItem);
    const p = { x: num(a.x) ?? Math.min(...bs.map((x) => x.x)), y: num(a.y) ?? Math.min(...bs.map((x) => x.y)) };
    updateItems(s, b, Object.fromEntries(ids.map((id, i) => [id, { x: p.x + g.at[i].x, y: p.y + g.at[i].y }])));
    return { board: b, arranged: ids.length };
  }
  const groups = Array.isArray(a.groups) ? (a.groups as Group[]) : [];
  if (!groups.length) throw new ToolError("排成區塊要給 groups：[{ title, items }]。");
  const seen = new Set<string>();
  const plan = groups.map((g, i) => {
    const ids = list(g.items).map(pick);
    for (const id of ids) {
      if (seen.has(id)) throw new ToolError(`第 ${i + 1} 組：「${str(g.title)}」裡有物件已經在別組（${id}）。`);
      seen.add(id);
    }
    const inner = grid(ids.map(sizeOf), cols);
    const sec = g.section !== undefined ? itemIn(c, b, g.section) : null;
    if (sec && all()[sec].type !== "section") throw new ToolError(`第 ${i + 1} 組：section 不是區塊。`);
    return { g, ids, inner, sec, w: Math.max(inner.w, CARD_W) + PAD * 2, h: Math.max(inner.h, 120) + HEAD + PAD };
  });
  // 要排的東西和沿用的區塊都先不算，其他的內容不會被蓋到
  const moving = new Set([...seen, ...plan.flatMap((p) => (p.sec ? [p.sec] : []))]);
  const rest = boxesOf(c, b).filter((x) => !moving.has(x.id) && !x.mindParent);
  const start = { x: num(a.x) ?? (rest.length ? freeSpot(c, b, moving).x : 80), y: num(a.y) ?? (rest.length ? freeSpot(c, b, moving).y : 80) };
  const across = Math.max(1, Math.min(plan.length, Math.floor(num(a.sections_per_row) ?? Math.ceil(Math.sqrt(plan.length)))));
  const outer = grid(plan.map((p) => ({ w: p.w, h: p.h })), across, 60);
  const sections = plan.map((p, i) => {
    const o = { x: start.x + outer.at[i].x, y: start.y + outer.at[i].y };
    const col = color(p.g.color);
    let sec = p.sec;
    if (sec) updateItems(s, b, { [sec]: { ...o, w: p.w, h: p.h, ...(p.g.title !== undefined && { title: str(p.g.title) }), ...(col && { color: col }) } as Partial<Item> });
    else sec = addItem(s, b, { type: "section", title: str(p.g.title), ...o, w: p.w, h: p.h, z: -maxZ(s, b) - 1 - i, ...(col && { color: col }) }).id;
    updateItems(s, b, Object.fromEntries(p.ids.map((id, k) => [id, { x: o.x + PAD + p.inner.at[k].x, y: o.y + HEAD + p.inner.at[k].y }])));
    return { title: str(p.g.title), section: sec, items: p.ids.length };
  });
  return { board: b, sections };
}

