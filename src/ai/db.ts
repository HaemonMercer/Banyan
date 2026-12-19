// 資料庫的結構與行事曆（spec「伺服器的 MCP 第四批」）：edit_database、calendar。
// 欄位、檢視、選項、專案都可以用名字或 id 指。
import { computedCards, effType, rollupFns } from "../store/compute";
import { calcsOf, opsOf, parseDateText, propOf, splitDate, valueOf } from "../store/database";
import * as D from "../store/dbActions";
import { encodeFormula, parse, refsOf } from "../store/formula";
import type { CalcKind, DatabaseItem, DbFilter, DbRef, DbSort, DbView, FilterOp, PropDef, PropOption, PropType, RollupFn, ViewKind } from "../store/model";
import { archiveProject, createProject, moveProject, renameProject, setDbProject } from "../store/projects";
import { uid, updateItems } from "../store/actions";
import type { Store } from "../store/doc";
import { isRefsDb } from "../refs/ids";
import { freeSpot } from "./board";
import { color, Ctx, has, list, num, oneOf, runOps, str, unknownOp, type Args } from "./ops";
import { cardName, dbName, sourceDb, TYPE_NAMES, ToolError, viewOf } from "./tools";

export const TYPES = ["text", "number", "select", "multi", "date", "check", "url", "created", "updated", "relation", "rollup", "formula"] as const;
export const VIEWS = ["board", "table", "list", "gallery", "calendar", "timeline", "chart"] as const;

type At = { ref: DbRef; db: DatabaseItem; /** 指的那個物件（連結的話檢視是它的） */ box: DbRef };

function dbAt(c: Ctx, x: unknown): At {
  const id = c.id(x);
  const v = c.v;
  const src = sourceDb(v, id);
  if (!src) throw new ToolError(`找不到資料庫（id: ${id || "沒有給"}），可能已經刪除，或不給 AI 讀。請用 browse（databases）找。`);
  const boardId = Object.keys(v.snap.items).find((b) => v.snap.items[b][id])!;
  for (const b of [src.ref.boardId, boardId]) c.editable(b);
  return { ...src, box: { boardId, dbId: id } };
}

const named = <T extends { id: string; name: string }>(all: T[], x: unknown): T | undefined => {
  const k = str(x).trim();
  return all.find((p) => p.id === k) ?? all.find((p) => p.name === k) ?? all.find((p) => p.name.toLowerCase() === k.toLowerCase());
};
function prop(at: At, x: unknown): PropDef {
  const p = named(at.db.props, x);
  if (!p) throw new ToolError(`「${dbName(at.db)}」沒有「${str(x)}」這一欄。有的欄：${at.db.props.map((q) => q.name).join("、")}`);
  return p;
}
function view(c: Ctx, at: At, x: unknown): DbView {
  const views = D.getDb(c.s, at.box.boardId, at.box.dbId)!.views;
  const v = x === undefined ? views[0] : named(views, x);
  if (!v) throw new ToolError(`「${dbName(at.db)}」沒有「${str(x)}」這個檢視。有的檢視：${views.map((q) => q.name).join("、")}`);
  return v;
}

const option = (x: unknown, i: number): PropOption => {
  const o = (typeof x === "string" ? { name: x } : (x ?? {})) as Args;
  const name = str(o.name).trim();
  if (!name) throw new ToolError("選項要有名字。");
  return { id: uid(), name, color: color(o.color) ?? (["gray", "orange", "purple", "green", "blue", "pink", "yellow", "brown", "red"] as const)[i % 9] };
};
function options(x: unknown): PropOption[] {
  if (x === undefined) return [];
  if (!Array.isArray(x)) throw new ToolError("options 要是陣列，例如 [\"未開始\", { \"name\": \"完成\", \"color\": \"green\" }]。");
  const out = x.map(option);
  if (new Set(out.map((o) => o.name)).size < out.length) throw new ToolError("選項的名字重複了。");
  return out;
}

/** 公式：[欄位名稱] 換成存的寫法；看不懂就退回 */
function formula(db: DatabaseItem, text: string, self?: string): string {
  if (!text.trim()) throw new ToolError("要給 formula，例如 =[樣本數]*2，欄位名稱放在中括號裡。");
  const stored = encodeFormula(text.trim().replace(/^=/, ""), db.props);
  const bad = [...stored.matchAll(/\[(?!#)([^\]]*)\]/g)].map((m) => m[1]);
  if (bad.length) throw new ToolError(`公式裡的「${bad.join("、")}」不是這個資料庫的欄位。`);
  if (self && refsOf(stored).includes(self)) throw new ToolError("公式不能用到自己。");
  try {
    parse(stored);
  } catch (e) {
    throw new ToolError(`公式寫錯了：${e instanceof Error ? e.message : String(e)}`);
  }
  return stored;
}

function format(o: Args): Partial<PropDef> {
  const n = o.number_format as Args | undefined;
  const out: Partial<PropDef> = {};
  const df = oneOf(o.date_format, ["short", "ymd", "full", "mdy", "dmy", "relative"] as const, "date_format ");
  if (df) out.dateFormat = df;
  if (n && typeof n === "object")
    out.numFormat = { ...(num(n.decimals) !== undefined && { decimals: num(n.decimals) }), ...(has(n, "thousands") && { thousands: !!n.thousands }), ...(has(n, "percent") && { percent: !!n.percent }), ...(has(n, "currency") && { currency: oneOf(n.currency, ["NT$", "$", ""] as const, "currency ") }) };
  return out;
}

function rollup(c: Ctx, at: At, x: unknown): PropDef["rollup"] {
  const r = (x ?? {}) as Args;
  const rel = prop(at, r.relation);
  if (rel.type !== "relation" || !rel.target) throw new ToolError(`「${rel.name}」不是關係欄，彙總要先有關係欄。`);
  const target = D.getDb(c.s, rel.target.boardId, rel.target.dbId);
  if (!target) throw new ToolError("關係連到的資料庫已經不在了。");
  const p = str(r.column) === "名稱" || !r.column ? null : named(target.props, r.column);
  if (p === undefined) throw new ToolError(`「${dbName(target)}」沒有「${str(r.column)}」這一欄。`);
  const fns = rollupFns(p ? effType(p) : "name");
  const fn = (oneOf<RollupFn>(r.fn, fns, "fn ") ?? "show") as RollupFn;
  const opts = list(r.options).map((n) => named(p?.options ?? [], n)?.id ?? (() => { throw new ToolError(`沒有「${n}」這個選項。`); })());
  return { rel: rel.id, prop: p?.id ?? "name", fn, ...(opts.length && { options: opts }) };
}

/** 新增一欄 */
function addColumn(c: Ctx, box: DbRef, o: Args): string {
  const { s } = c;
  const at = dbAt(c, box.dbId);
  const name = str(o.name).trim();
  if (!name) throw new ToolError("欄位要有 name。");
  if (at.db.props.some((p) => p.name === name)) throw new ToolError(`已經有「${name}」這一欄了。`);
  const type = oneOf<PropType>(o.type, TYPES, "type ") ?? "text";
  const { boardId, dbId } = at.ref;
  if (type === "relation") {
    const t = dbAt(c, o.target);
    return D.addRelation(s, boardId, dbId, name, t.ref, o.two_way !== false);
  }
  const extra: Partial<PropDef> = { ...format(o) };
  if (type === "select" || type === "multi") extra.options = options(o.options);
  else if (o.options !== undefined) throw new ToolError("只有單選（select）和多選（multi）有 options。");
  if (type === "formula") extra.formula = formula(at.db, str(o.formula));
  if (type === "rollup") extra.rollup = rollup(c, at, o.rollup);
  const id = D.addProp(s, boardId, dbId, name, type, extra);
  if (type === "formula") checkLoop(c, at.ref, id);
  return id;
}

/** 公式算得出來嗎：互相用到就退回 */
function checkLoop(c: Ctx, ref: DbRef, id: string) {
  const db = D.getDb(c.s, ref.boardId, ref.dbId)!;
  const seen = new Set<string>();
  const walk = (p: string, path: string[]): void => {
    if (path.includes(p)) throw new ToolError("公式互相用到對方，算不出來。");
    if (seen.has(p)) return;
    seen.add(p);
    const d = propOf(db, p);
    if (d?.type === "formula") for (const r of refsOf(d.formula ?? "")) walk(r, [...path, p]);
  };
  walk(id, []);
}

function viewPatch(c: Ctx, at: At, kind: ViewKind, o: Args): Partial<DbView> {
  const p = (x: unknown) => prop(at, x).id;
  const orName = (x: unknown) => (str(x) === "名稱" || str(x) === "name" ? "name" : p(x));
  const opt = (k: string) => (o[k] === null || o[k] === "" ? null : p(o[k]));
  const out: Partial<DbView> = {};
  if (has(o, "name")) out.name = str(o.name);
  if (has(o, "group_by")) {
    out.group = opt("group_by");
    const g = out.group ? propOf(at.db, out.group) : null;
    if (g && g.type !== "select" && g.type !== "check") throw new ToolError("group_by 只能用單選或勾選的欄。");
    if (!g && kind === "board") throw new ToolError("看板一定要有分欄。");
  }
  if (has(o, "filters")) {
    if (!Array.isArray(o.filters)) throw new ToolError("filters 要是陣列。");
    out.filters = (o.filters as Args[]).map((f): DbFilter => {
      const id = orName(f.column);
      const d = id === "name" ? undefined : propOf(at.db, id)!;
      const ops = opsOf(d ? effType(d) : "name");
      const op = oneOf<FilterOp>(f.op, ops, `「${d?.name ?? "名稱"}」的 op `);
      if (!op) throw new ToolError(`篩選要有 op。「${d?.name ?? "名稱"}」可以用：${ops.join(", ")}。`);
      return { id: uid(), prop: id, op, ...filterValue(c, d, op, f.value) };
    });
  }
  if (has(o, "sorts")) {
    if (!Array.isArray(o.sorts)) throw new ToolError("sorts 要是陣列。");
    out.sorts = (o.sorts as Args[]).map((f): DbSort => ({ prop: orName(f.column), dir: oneOf(f.dir, ["asc", "desc"] as const, "dir ") ?? "asc" }));
  }
  if (has(o, "show")) {
    const ids = list(o.show).map(p);
    out.shown = ids;
    out.hidden = at.db.props.filter((x) => !ids.includes(x.id)).map((x) => x.id);
    out.cols = ["name", ...ids];
  }
  if (has(o, "calculations")) {
    const m = (o.calculations ?? {}) as Record<string, unknown>;
    out.calcs = Object.fromEntries(
      Object.entries(m).map(([k, x]) => {
        const id = orName(k);
        const d = id === "name" ? undefined : propOf(at.db, id)!;
        return [id, oneOf<CalcKind>(x, calcsOf(d ? effType(d) : "name"), `「${k}」的計算`)!];
      }),
    );
  }
  for (const [k, f] of [["date", "date"], ["end_date", "end"], ["color_by", "colorBy"], ["chart_by", "by"], ["measure", "measure"]] as const) if (has(o, k)) (out as Args)[f] = opt(k);
  const ch = oneOf(o.chart, ["bar", "donut", "line"] as const, "chart ");
  if (ch) out.chart = ch;
  const sc = oneOf(o.scale, ["week", "month", "quarter"] as const, "scale ");
  if (sc) out.scale = sc;
  const ag = oneOf(o.agg, ["sum", "avg"] as const, "agg ");
  if (ag) out.agg = ag;
  return out;
}

/** 篩選的值：選項用名字、關係用卡片 id、日期用看得懂的寫法 */
function filterValue(c: Ctx, p: PropDef | undefined, op: FilterOp, x: unknown): Pick<DbFilter, "value"> {
  if (op === "any") {
    const all = list(x);
    if (!all.length) throw new ToolError("any 要給 value：選項名稱的陣列。");
    return { value: all.map((n) => (p?.type === "relation" ? c.card(n) : (named(p?.options ?? [], n)?.id ?? (() => { throw new ToolError(`「${p?.name}」沒有「${n}」這個選項。`); })()))) };
  }
  if (!["contains", "notContains", "eq", "gt", "lt", "after", "before"].includes(op)) return {};
  const t = String(x ?? "").trim();
  if (!t) throw new ToolError(`${op} 要給 value。`);
  if (op === "after" || op === "before") {
    const d = splitDate(parseDateText(t) ?? "")?.start;
    if (!d) throw new ToolError(`看不懂日期「${t}」。`);
    return { value: d };
  }
  if (["eq", "gt", "lt"].includes(op) && num(t) === undefined) throw new ToolError(`「${t}」不是數字。`);
  return { value: t };
}

const OPS = ["create_database", "rename_database", "link_database", "add_column", "update_column", "remove_column", "add_option", "update_option", "remove_option", "add_view", "update_view", "remove_view", "remove_rows", "set_project", "create_project", "update_project"];

export async function editDatabase(c: Ctx, a: Args) {
  const { s } = c;
  let cur = a.database !== undefined ? dbAt(c, a.database).box.dbId : "";
  const on = (o: Args) => dbAt(c, o.database ?? cur);
  const project = (x: unknown): string | null => {
    if (x === null || x === "") return null;
    const id = c.id(x);
    const p = named(Object.values(c.v.snap.projects), id);
    if (!p) throw new ToolError(`找不到專案「${id}」。用 browse（databases）看有哪些專案。`);
    return p.id;
  };
  const results = await runOps(a, (op, o) => {
    switch (op) {
      case "create_database": {
        const kind = oneOf<ViewKind>(o.view, VIEWS, "view ") ?? "table";
        let ref: DbRef;
        if (o.board !== undefined && o.board !== null) {
          const b = c.board(o.board);
          const [x, y] = [num(o.x), num(o.y)];
          ref = { boardId: b, dbId: D.createDatabase(s, b, x !== undefined && y !== undefined ? { x, y } : freeSpot(c, b), kind) };
        } else {
          const dbId = D.createLooseDatabase(s, kind);
          ref = { boardId: Object.keys(s.getSnapshot().items).find((b) => s.getSnapshot().items[b][dbId])!, dbId };
        }
        updateItems(s, ref.boardId, { [ref.dbId]: { title: str(o.title) } });
        cur = c.name(o, ref.dbId);
        if (o.project !== undefined) setDbProject(s, ref, project(o.project));
        // 給了欄位：先加好，再拿掉內建的「狀態」（除非看板還要用它，或 AI 自己也叫「狀態」）
        if (Array.isArray(o.columns)) {
          const auto = D.getDb(s, ref.boardId, ref.dbId)!.props;
          const want = o.columns as Args[];
          for (const col of want) {
            const same = auto.find((p) => p.name === str(col.name).trim());
            if (!same) {
              c.name(col, addColumn(c, ref, col));
              continue;
            }
            const t = oneOf<PropType>(col.type, TYPES, "type ") ?? same.type;
            if (t !== same.type) D.setPropType(s, ref.boardId, ref.dbId, same.id, t);
            if (col.options !== undefined) D.updateProp(s, ref.boardId, ref.dbId, same.id, { options: options(col.options) });
            c.name(col, same.id);
          }
          for (const p of auto) if (!want.some((w) => str(w.name).trim() === p.name) && !usable(s, ref, p.id)) D.removeProp(s, ref.boardId, ref.dbId, p.id);
        }
        const db = D.getDb(s, ref.boardId, ref.dbId)!;
        return { database: ref.dbId, columns: db.props.map((p) => `${p.name}（${TYPE_NAMES[p.type]}）`), views: db.views.map((v) => v.name) };
      }
      case "rename_database": {
        const at = on(o);
        if (isRefsDb(at.ref.boardId, at.ref.dbId)) throw new ToolError("文獻庫不能改名。");
        D.renameDatabase(s, at.ref.boardId, at.ref.dbId, str(o.title));
        return;
      }
      case "link_database": {
        const at = on(o);
        const b = c.board(o.board);
        if (s.isSharedBoard(b) && at.ref.boardId !== b) throw new ToolError("這個白板有分享給別人，把別處的資料庫連過來別人也看不到內容，所以不做。");
        const [x, y] = [num(o.x), num(o.y)];
        return { item: c.name(o, D.createLink(s, b, x !== undefined && y !== undefined ? { x, y } : freeSpot(c, b), at.ref)) };
      }
      case "add_column": {
        const at = on(o);
        return { column: c.name(o, addColumn(c, at.box, o)) };
      }
      case "update_column": {
        const at = on(o);
        const { boardId, dbId } = at.ref;
        const p = prop(at, o.column);
        const type = oneOf<PropType>(o.type, TYPES, "type ");
        if (p.locked && (type || o.formula !== undefined || o.rollup !== undefined)) throw new ToolError(`「${p.name}」是文獻庫內建的欄，只能改顯示格式。`);
        if (type && type !== p.type) {
          if (D.usedByView(s, boardId, dbId, p.id)) throw new ToolError(`有檢視（看板、日曆或時間軸）正在用「${p.name}」，不能換類型。先改那個檢視。`);
          if (type === "relation" || type === "rollup") throw new ToolError("不能把現有的欄換成關係或彙總：請新增一欄。");
          const loss = D.lossOf(s, p, type);
          if (loss) c.needDelete(`把「${p.name}」換成${TYPE_NAMES[type]}（會清掉 ${loss} 張卡片的值）`);
          D.setPropType(s, boardId, dbId, p.id, type);
        }
        const now = dbAt(c, at.ref.dbId);
        const name = has(o, "name") ? str(o.name).trim() : undefined;
        if (name === "") throw new ToolError("name 是空的。");
        if (name && now.db.props.some((x) => x.id !== p.id && x.name === name)) throw new ToolError(`已經有「${name}」這一欄了。`);
        if (name && p.locked) throw new ToolError(`「${p.name}」是文獻庫內建的欄，不能改名。`);
        const t = type ?? p.type;
        D.updateProp(s, boardId, dbId, p.id, {
          ...(name && { name }),
          ...format(o),
          ...(t === "formula" && (o.formula !== undefined || type === "formula") && { formula: formula(now.db, str(o.formula), p.id) }),
          ...(t === "rollup" && o.rollup !== undefined && { rollup: rollup(c, now, o.rollup) }),
        });
        if (t === "formula") checkLoop(c, at.ref, p.id);
        if (p.type === "relation" && has(o, "two_way") && !!p.twin !== !!o.two_way) {
          if (!o.two_way) c.needDelete("關掉雙向關係（對面的欄會刪除）");
          D.setTwoWay(s, boardId, dbId, p.id, !!o.two_way);
        }
        return;
      }
      case "remove_column": {
        const at = on(o);
        const p = prop(at, o.column);
        c.needDelete(`刪除欄位「${p.name}」`);
        if (p.locked) throw new ToolError(`「${p.name}」是文獻庫內建的欄，不能刪。`);
        if (D.usedByView(s, at.ref.boardId, at.ref.dbId, p.id)) throw new ToolError(`有檢視（看板、日曆或時間軸）正在用「${p.name}」，不能刪。先改那個檢視。`);
        const n = D.usageOf(s, p.id);
        D.removeProp(s, at.ref.boardId, at.ref.dbId, p.id);
        return { removed: p.name, clearedCells: n };
      }
      case "add_option":
      case "update_option":
      case "remove_option": {
        const at = on(o);
        const p = prop(at, o.column);
        if ((p.type !== "select" && p.type !== "multi") || p.id === "ref-coll") throw new ToolError(p.id === "ref-coll" ? "收藏集用 edit_references 改。" : `「${p.name}」不是單選或多選。`);
        if (op === "add_option") {
          const n = option({ name: o.name, color: o.color }, p.options.length);
          if (named(p.options, n.name)) throw new ToolError(`已經有「${n.name}」這個選項了。`);
          D.updateProp(s, at.ref.boardId, at.ref.dbId, p.id, { options: [...p.options, n] });
          return;
        }
        const x = named(p.options, o.option);
        if (!x) throw new ToolError(`「${p.name}」沒有「${str(o.option)}」這個選項。有的選項：${p.options.map((q) => q.name).join("、")}`);
        if (op === "remove_option") {
          const n = D.usageOf(s, p.id, x.id);
          if (n) c.needDelete(`拿掉選項「${x.name}」（有 ${n} 張卡片在用）`);
          D.removeOption(s, at.ref.boardId, at.ref.dbId, p.id, x.id);
          return;
        }
        D.updateProp(s, at.ref.boardId, at.ref.dbId, p.id, { options: p.options.map((q) => (q.id === x.id ? { ...q, ...(str(o.name).trim() && { name: str(o.name).trim() }), ...(color(o.color) && { color: color(o.color)! }) } : q)) });
        return;
      }
      case "add_view": {
        const at = on(o);
        const kind = oneOf<ViewKind>(o.kind, VIEWS, "kind ");
        if (!kind) throw new ToolError(`要給 kind：${VIEWS.join(", ")}。`);
        const id = D.addView(s, at.box.boardId, at.box.dbId, kind);
        D.updateView(s, at.box.boardId, at.box.dbId, id, viewPatch(c, dbAt(c, at.box.dbId), kind, o));
        return { view: c.name(o, id) };
      }
      case "update_view": {
        const at = on(o);
        const w = view(c, at, o.view !== undefined ? c.id(o.view) : undefined);
        const kind = oneOf<ViewKind>(o.kind, VIEWS, "kind ");
        if (kind && kind !== w.kind) D.setViewKind(s, at.box.boardId, at.box.dbId, w.id, kind);
        D.updateView(s, at.box.boardId, at.box.dbId, w.id, viewPatch(c, dbAt(c, at.box.dbId), kind ?? w.kind, o));
        if (has(o, "position")) {
          const vs = D.getDb(s, at.box.boardId, at.box.dbId)!.views;
          D.moveView(s, at.box.boardId, at.box.dbId, vs.findIndex((x) => x.id === w.id), Math.max(0, Math.min(vs.length - 1, (num(o.position) ?? 1) - 1)));
        }
        return;
      }
      case "remove_view": {
        const at = on(o);
        if (D.getDb(s, at.box.boardId, at.box.dbId)!.views.length < 2) throw new ToolError("最後一個檢視不能拿掉。");
        D.removeView(s, at.box.boardId, at.box.dbId, view(c, at, o.view).id);
        return;
      }
      case "remove_rows": {
        const at = on(o);
        if (isRefsDb(at.ref.boardId, at.ref.dbId)) throw new ToolError("文獻庫的文獻不能這樣拿出來：要刪除用 delete。");
        const items = s.getSnapshot().items[at.ref.boardId];
        const ids = c.ids(o.rows).map((x) => {
          const it = Object.values(items).find((i) => i.type === "card" && i.dbId === at.ref.dbId && i.cardId === c.card(x));
          if (!it) throw new ToolError(`「${cardName(c.v, x)}」不在這個資料庫裡。`);
          return it.id;
        });
        if (!ids.length) throw new ToolError("rows 是空的：要給卡片的 id。");
        D.removeRows(s, ids);
        return { removed: ids.length, note: "卡片還在卡片庫" };
      }
      case "set_project": {
        setDbProject(s, on(o).ref, project(o.project));
        return;
      }
      case "create_project":
        if (!str(o.name).trim()) throw new ToolError("專案要有 name。");
        return { project: c.name(o, createProject(s, str(o.name).trim())) };
      case "update_project": {
        const p = project(o.project);
        if (!p) throw new ToolError("要給 project。");
        if (has(o, "name")) renameProject(s, p, str(o.name));
        if (has(o, "archived")) archiveProject(s, p, !!o.archived);
        if (has(o, "position")) moveProject(s, p, (num(o.position) ?? 1) - 1);
        return;
      }
      default:
        throw unknownOp(op, OPS);
    }
  });
  return { ...(cur && { database: cur }), done: (a.ops as unknown[]).length, results };
}

const usable = (s: Store, ref: DbRef, id: string) => D.usedByView(s, ref.boardId, ref.dbId, id);

// ---------- calendar ----------

/** 某段時間裡的事件：所有有日期的資料庫 */
export function calendar(s: Store, a: Args) {
  const day = (x: unknown, what: string) => {
    const d = splitDate(parseDateText(str(x)) ?? "")?.start.slice(0, 10);
    if (!d) throw new ToolError(`${what} 要是日期，例如 2026-12-19。`);
    return d;
  };
  const from = day(a.from, "from");
  const to = day(a.to, "to");
  if (to < from) throw new ToolError("to 不能在 from 前面。");
  const v = viewOf(s);
  const only = new Set(list(a.databases));
  const events: { database: { id: string; name: string }; column: string; id: string; name: string; start: string; end?: string; fixed?: true }[] = [];
  const sources: object[] = [];
  let hidden = 0;
  for (const { boardId, db } of D.allDatabases(s)) {
    if (v.h.dbs.has(db.id) || (only.size && !only.has(db.id)) || isRefsDb(boardId, db.id)) continue;
    const dates = db.props.filter((p) => p.type === "date" || (p.type === "formula" && effType(p) === "date"));
    if (!dates.length) continue;
    sources.push({ id: db.id, name: dbName(db), dateColumns: dates.map((p) => p.name) });
    const cards = computedCards(v.snap, { boardId, dbId: db.id });
    for (const it of Object.values(v.snap.items[boardId])) {
      if (it.type !== "card" || it.dbId !== db.id) continue;
      const card = cards[it.cardId];
      if (!card) continue;
      for (const p of dates) {
        const q = card.calc?.[p.id];
        const d = splitDate(p.type === "formula" ? (q?.t === "date" ? q.v : undefined) : valueOf(card, p));
        if (!d || d.start.slice(0, 10) > to || (d.end ?? d.start).slice(0, 10) < from) continue;
        if (v.h.cards.has(card.id)) {
          hidden++;
          continue;
        }
        events.push({ database: { id: db.id, name: dbName(db) }, column: p.name, id: card.id, name: cardName(v, card.id), start: d.start, ...(d.end && { end: d.end }), ...(p.type === "formula" && { fixed: true as const }) });
      }
    }
  }
  events.sort((x, y) => x.start.localeCompare(y.start));
  return { from, to, events: events.slice(0, 500), ...(events.length > 500 && { more: events.length - 500 }), calendars: sources, ...(hidden && { note: `另有 ${hidden} 個不給 AI 讀的事件` }), hint: "新增事件用 create_cards（database、values），改時間用 set_values。" };
}


