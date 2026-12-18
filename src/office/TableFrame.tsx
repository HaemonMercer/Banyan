// 表格外面的標頭和把手（設計圖 101）：選欄列、換順序、加減、拖大小。Word 和 PowerPoint 共用。
// 座標是紙、投影片自己的；--u 是螢幕上的 1px。
import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as Press } from "react";
import type { CtxItem } from "../ui/ContextMenu";
import { axisOf, dragged, lineArea, MIN, type Area, type Axis, type Sizes } from "./tables";
import "./table-frame.css";

/** 表格在一頁、一欄裡的那一段；PowerPoint 只有一段 */
export interface Piece {
  x: number;
  y: number;
  cols: number[];
  /** 這一段有哪幾列 */
  rows: { at: number; size: number }[];
  /** 欄的標頭要再往上多少：重複的標題列 */
  lift?: number;
  /** 上面緊接著字：欄的標頭平常是細條 */
  tight?: boolean;
}
export interface FrameActs {
  pick(a: Area): void;
  menu(a: Area, axis: Axis, x: number, y: number): void;
  add(axis: Axis, at: number, n: number): void;
  drop(axis: Axis, a: number, b: number): void;
  move(axis: Axis, a: number, b: number, at: number): void;
  /** done 之前只是先看看；null 是取消 */
  size(s: Sizes | null, done: boolean): void;
  fit(axis: Axis, at: number[]): void;
  /** 左上角的圓圈 */
  grab(e: Press): void;
  cuts(axis: Axis, at: number): boolean;
  /** 最後面有幾個是空的 */
  spare(axis: Axis): number;
  /** 表格最寬多少 */
  max(): number;
  /** 每一格的字：拖標頭時跟著游標 */
  texts(): string[][];
}
interface Props {
  pieces: Piece[];
  area: Area | null;
  acts: FrameActs;
  /** 拖大小時表格馬上跟著變；不然只畫線 */
  live?: boolean;
  /** 選到的格子要不要自己塗色 */
  tint?: boolean;
  /** 同步的表格：左上角的標籤，點了打開選單（設計圖 103） */
  tag?: { text: string; tone: "ok" | "warn" | "lock"; title: string; open(x: number, y: number): void };
}
const TAG_ICON = {
  ok: <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M3 21v-5h5" />,
  warn: <path d="m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3M12 9v4M12 17h.01" />,
  lock: <path d="M5 11h14v10H5zM7 11V7a5 5 0 0 1 10 0v4" />,
};
type Going =
  | { kind: "size"; axis: Axis; line: number; by: number; label: string }
  | { kind: "scale"; w: number; h: number; label: string }
  | { kind: "move"; axis: Axis; at: number | null; from: [number, number]; x: number; y: number; texts: string[][] }
  | { kind: "pull"; axis: Axis; n: number; unit: number };

const sum = (l: number[]) => l.reduce((a, b) => a + b, 0);
const ends = (l: number[], from: number) => l.reduce<number[]>((o, n) => [...o, o[o.length - 1] + n], [from]);
const letter = (i: number): string => (i > 25 ? letter(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const cm = (px: number) => ((px / 96) * 2.54).toFixed(1);
const UNIT = { col: "欄", row: "列" };

export default function TableFrame({ pieces, area, acts, live, tint, tag }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [going, setGoing] = useState<Going | null>(null);
  const cols = pieces[0].cols;
  // 一列跨兩頁：兩塊加起來
  const rows: number[] = [];
  for (const r of pieces.flatMap((p) => p.rows)) rows[r.at] = (rows[r.at] ?? 0) + r.size;
  const size = { col: cols.length, row: rows.length };
  const W = sum(cols);
  const axis = area && axisOf(area, size.row, size.col);
  /** 選到的是哪幾欄、哪幾列；整個表格兩邊都算 */
  const chosen = (a: Axis): [number, number] | null => (!area ? null : a === "col" ? (area.t === 0 && area.b === size.row ? [area.l, area.r] : null) : area.l === 0 && area.r === size.col ? [area.t, area.b] : null);
  const has = (a: Axis, i: number) => {
    const c = chosen(a);
    return !!c && i >= c[0] && i < c[1];
  };
  // 縮得很小：只剩灰條
  const [small, setSmall] = useState(false);
  useLayoutEffect(() => setSmall(Math.min(Math.min(...cols) / 13, Math.min(...rows) / 12) * scale() < 1));
  const pickLine = (a: Axis, from: number, to: number) => acts.pick(lineArea(a, Math.min(from, to), Math.max(from, to) + 1, size.row, size.col));

  const scale = () => box.current!.getBoundingClientRect().width / 100;
  const local = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    const k = r.width / 100;
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
  };
  /** end 的 moved：有沒有拖動；null 是按 Esc 取消 */
  const follow = (e: Press, move: (d: { x: number; y: number }, m: PointerEvent) => void, end: (moved: boolean | null) => void) => {
    e.preventDefault();
    e.stopPropagation();
    const k = scale();
    let moved = false;
    const mv = (m: PointerEvent) => {
      const [x, y] = [m.clientX - e.clientX, m.clientY - e.clientY];
      if (!moved && Math.hypot(x, y) < 3) return;
      moved = true;
      move({ x: x / k, y: y / k }, m);
    };
    const stop = (u: Event) => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", esc, true);
      setGoing(null);
      end(u.type === "pointerup" ? moved : null);
    };
    const esc = (u: KeyboardEvent) => {
      if (u.key !== "Escape") return;
      u.preventDefault();
      u.stopPropagation();
      stop(u);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", esc, true);
  };

  /** 離游標最近的線：第幾欄、第幾列前面 */
  const lineAt = (a: Axis, p: { x: number; y: number }) => {
    let best = { at: 0, far: Infinity };
    for (const q of pieces) {
      const list = a === "col" ? ends(q.cols, q.x) : ends(q.rows.map((r) => r.size), q.y);
      const first = a === "col" ? 0 : (q.rows[0]?.at ?? 0);
      const high = sum(q.rows.map((r) => r.size));
      // 不在這一段旁邊：離得比較遠
      const off = a === "col" ? Math.max(q.y - p.y, p.y - q.y - high, 0) : Math.max(q.x - p.x, p.x - q.x - W, 0);
      list.forEach((pos, i) => {
        const far = Math.abs((a === "col" ? p.x : p.y) - pos) + off * 3;
        if (far < best.far) best = { at: first + i, far };
      });
    }
    return best.at;
  };
  const cellAt = (a: Axis, p: { x: number; y: number }) => {
    const at = lineAt(a, p);
    const q = pieces.find((q) => a === "col" || q.rows.some((r) => r.at === at)) ?? pieces[pieces.length - 1];
    const pos = a === "col" ? ends(q.cols, q.x)[at] : q.y + sum(q.rows.filter((r) => r.at < at).map((r) => r.size));
    return Math.max(0, Math.min(size[a] - 1, (a === "col" ? p.x : p.y) < pos ? at - 1 : at));
  };

  const pressHead = (e: Press, a: Axis, i: number) => {
    if (e.button || e.ctrlKey) return void (e.preventDefault(), e.stopPropagation());
    const on = chosen(a);
    if (e.shiftKey && on) return void (e.preventDefault(), e.stopPropagation(), pickLine(a, i < on[0] ? i : on[0], i < on[0] ? on[1] - 1 : i));
    // 已經選取的：拖曳換順序
    if (on && has(a, i) && on[1] - on[0] < size[a]) {
      let to: number | null = null;
      const texts = acts.texts();
      return follow(
        e,
        (_, m) => {
          const p = local(m);
          const at = lineAt(a, p);
          to = (at >= on[0] && at <= on[1]) || acts.cuts(a, at) || acts.cuts(a, on[0]) || acts.cuts(a, on[1]) ? null : at;
          setGoing({ kind: "move", axis: a, at: to, from: on, ...p, texts });
        },
        (moved) => (moved === false ? pickLine(a, i, i) : moved && to !== null && acts.move(a, on[0], on[1], to)),
      );
    }
    pickLine(a, i, i);
    let last = i;
    follow(
      e,
      (_, m) => {
        const to = cellAt(a, local(m));
        if (to !== last) pickLine(a, i, (last = to));
      },
      () => {},
    );
  };
  /** 拖第 i 欄（列）後面的線 */
  const pressEdge = (e: Press, a: Axis, i: number, click?: () => void) => {
    if (e.button) return;
    const list = a === "col" ? cols : rows;
    const on = chosen(a);
    const at = on && has(a, i) ? list.map((_, k) => k).filter((k) => k >= on[0] && k < on[1]) : [i];
    const pos = sum(list.slice(0, i + 1));
    let next: number[] | null = null;
    follow(
      e,
      (d, m) => {
        next = dragged(list, a, at, list[i] + (a === "col" ? d.x : d.y), m.altKey, acts.max());
        setGoing({ kind: "size", axis: a, line: i, by: live ? 0 : sum(next.slice(0, i + 1)) - pos, label: `${cm(next[i])} 公分` });
        acts.size({ [a]: next }, false);
      },
      (moved) => {
        if (moved && next) acts.size({ [a]: next }, true);
        else if (moved === null) acts.size(null, true);
        else click?.();
      },
    );
  };
  const pressScale = (e: Press, dir: "e" | "s" | "se") => {
    if (e.button) return;
    const H = sum(rows);
    let next: Sizes | null = null;
    follow(
      e,
      (d, m) => {
        let kx = dir === "s" ? 1 : Math.min(acts.max() / W, (W + d.x) / W);
        let ky = dir === "e" ? 1 : (H + d.y) / H;
        if (m.shiftKey) kx = ky = dir === "s" ? Math.min(ky, acts.max() / W) : kx;
        const by = (l: number[], a: Axis, k: number) => l.map((n) => Math.max(MIN[a], n * k));
        next = { ...(kx !== 1 && { col: by(cols, "col", kx) }), ...(ky !== 1 && { row: by(rows, "row", ky) }) };
        const [w, h] = [sum(next.col ?? cols), sum(next.row ?? rows)];
        setGoing({ kind: "scale", w, h, label: `${cm(w)} × ${cm(h)} 公分` });
        acts.size(next, false);
      },
      (moved) => (moved && next ? acts.size(next, true) : moved === null && acts.size(null, true)),
    );
  };
  const pressPull = (e: Press, a: Axis) => {
    if (e.button) return;
    const list = a === "col" ? cols : rows;
    const unit = list[list.length - 1];
    let n = 0;
    follow(
      e,
      (d) => {
        const by = (a === "col" ? d.x : d.y) / unit;
        n = by > 0 ? Math.min(30, Math.round(by)) : -Math.min(acts.spare(a), Math.round(-by));
        setGoing({ kind: "pull", axis: a, n, unit });
      },
      (moved) => {
        if (moved === null) return;
        if (!moved) n = 1;
        if (n > 0) acts.add(a, size[a], n);
        else if (n < 0) acts.drop(a, size[a] + n, size[a]);
      },
    );
  };
  const menu = (e: React.MouseEvent, a: Axis, i: number) => {
    e.preventDefault();
    e.stopPropagation();
    const on = chosen(a);
    const here = on && has(a, i) ? lineArea(a, on[0], on[1], size.row, size.col) : lineArea(a, i, i + 1, size.row, size.col);
    if (!on || !has(a, i)) acts.pick(here);
    acts.menu(here, a, e.clientX, e.clientY);
  };

  const along = (a: Axis, from: number, n: number): CSSProperties => (a === "col" ? { left: from, width: n } : { top: from, height: n });
  const lineOf = (a: Axis, pos: number, long: number): CSSProperties => (a === "col" ? { left: pos, height: long } : { top: pos, width: long });

  return (
    <div className={`tf${going ? " going" : ""}${small ? " small" : ""}`} onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <div ref={box} className="tf-rule" />
      {pieces.map((p, n) => {
        const xs = ends(cols, 0);
        const ys = ends(p.rows.map((r) => r.size), 0);
        const H = ys[ys.length - 1];
        const lastPiece = n === pieces.length - 1;
        const head = (a: Axis, i: number, at: number, from: number, long: number) => (
          <button key={at} className={`tf-head ${a}${has(a, at) ? " on" : ""}`} aria-label={`第 ${at + 1} ${UNIT[a]}`} style={along(a, from, long)} onPointerDown={(e) => pressHead(e, a, at)} onContextMenu={(e) => menu(e, a, at)}>
            <span>{a === "col" ? letter(i) : at + 1}</span>
          </button>
        );
        const plus = (a: Axis, at: number, pos: number) =>
          at < size[a] - 1 && (
            <button key={`+${at}`} className={`tf-plus ${a}`} aria-label={`在第 ${at + 1} ${UNIT[a]}後面新增`} style={a === "col" ? { left: pos } : { top: pos }} onPointerDown={(e) => pressEdge(e, a, at, () => acts.add(a, at + 1, 1))}>
              <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" /><path d="M10 5.5v9M5.5 10h9" /></svg>
              <i className={`tf-line ${a}`} style={lineOf(a, 0, a === "col" ? H : W)} />
            </button>
          );
        const edge = (a: Axis, at: number, pos: number) => (
          <i key={`|${at}`} className={`tf-edge ${a}`} style={lineOf(a, pos, a === "col" ? H : W)} onPointerDown={(e) => pressEdge(e, a, at)} onDoubleClick={() => acts.fit(a, has(a, at) ? Array.from({ length: chosen(a)![1] - chosen(a)![0] }, (_, k) => chosen(a)![0] + k) : [at])} />
        );
        const rowTop = (i: number) => ys[p.rows.findIndex((r) => r.at === i)];
        const on = area && p.rows.filter((r) => r.at >= area.t && r.at < area.b);
        const mark = going?.kind === "size" ? (going.axis === "col" ? xs[going.line + 1] : p.rows.some((r) => r.at === going.line) ? rowTop(going.line) + p.rows.find((r) => r.at === going.line)!.size : null) : null;
        const goal = going?.kind === "move" && going.at !== null ? (going.axis === "col" ? xs[going.at] : p.rows.some((r) => r.at === going.at) ? rowTop(going.at) : lastPiece && going.at === size.row ? H : null) : null;
        return (
          <div key={n} className="tf-piece" style={{ left: p.x, top: p.y, width: W, height: H }}>
            {!!on?.length && <i className={`tf-on${tint ? " tint" : ""}`} style={{ left: xs[area!.l], width: xs[area!.r] - xs[area!.l], top: rowTop(on[0].at), height: sum(on.map((r) => r.size)) }} />}
            {cols.map((_, i) => edge("col", i, xs[i + 1]))}
            {p.rows.map((r, i) => edge("row", r.at, ys[i + 1]))}
            <div className={`tf-heads col${p.tight ? " tight" : ""}${axis === "col" ? " on" : ""}`} style={{ width: W, marginTop: -(p.lift ?? 0) }}>
              {cols.map((w, i) => head("col", i, i, xs[i], w))}
              {cols.map((_, i) => plus("col", i, xs[i + 1]))}
            </div>
            <div className="tf-heads row" style={{ height: H }}>
              {p.rows.map((r, i) => head("row", i, r.at, ys[i], r.size))}
              {p.rows.map((r, i) => plus("row", r.at, ys[i + 1]))}
            </div>
            {!n && tag && (
              <button
                className={`tf-sync ${tag.tone}`}
                title={tag.title}
                style={{ marginTop: -(p.lift ?? 0) }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  tag.open(r.left, r.bottom + 4);
                }}
              >
                <svg viewBox="0 0 24 24">{TAG_ICON[tag.tone]}</svg>
                <span>{tag.text}</span>
                <svg viewBox="0 0 24 24" className="chev"><path d="m6 9 6 6 6-6" /></svg>
              </button>
            )}
            {!n && <button className={`tf-knob all${area && chosen("col") && chosen("row") ? " on" : ""}`} aria-label="選整個表格" style={{ marginTop: -(p.lift ?? 0) }} onPointerDown={acts.grab}><svg viewBox="0 0 22 22"><circle cx="11" cy="11" r="4.5" /></svg></button>}
            {!n && <button className={`tf-knob col${going?.kind === "pull" && going.axis === "col" ? " on" : ""}`} aria-label="在最後新增欄" style={{ left: W + (going?.kind === "pull" && going.axis === "col" ? going.n * going.unit : 0) }} onPointerDown={(e) => pressPull(e, "col")}><svg viewBox="0 0 22 22"><path d="M8.8 6.5v9M13.2 6.5v9" /></svg></button>}
            {lastPiece && <button className={`tf-knob row${going?.kind === "pull" && going.axis === "row" ? " on" : ""}`} aria-label="在最後新增列" style={{ top: H + (going?.kind === "pull" && going.axis === "row" ? going.n * going.unit : 0) }} onPointerDown={(e) => pressPull(e, "row")}><svg viewBox="0 0 22 22"><path d="M6.5 8.8h9M6.5 13.2h9" /></svg></button>}
            <i className="tf-h e" style={{ left: W, top: H / 2 }} onPointerDown={(e) => pressScale(e, "e")} />
            {lastPiece && <i className="tf-h s" style={{ left: W / 2, top: H }} onPointerDown={(e) => pressScale(e, "s")} />}
            {lastPiece && <i className="tf-h se" style={{ left: W, top: H }} onPointerDown={(e) => pressScale(e, "se")} />}
            {going?.kind === "size" && mark !== null && (
              <>
                <i className={`tf-line ${going.axis}`} style={lineOf(going.axis, mark + going.by, going.axis === "col" ? H : W)} />
                <span className="tf-tip" style={going.axis === "col" ? { left: mark + going.by, top: 0 } : { left: 0, top: mark + going.by }}>{going.label}</span>
              </>
            )}
            {goal !== null && going?.kind === "move" && <i className={`tf-line ${going.axis}`} style={lineOf(going.axis, goal, going.axis === "col" ? H : W)} />}
            {going?.kind === "scale" && lastPiece && (
              <>
                {!live && pieces.length === 1 && <i className="tf-ghost" style={{ width: going.w, height: going.h }} />}
                <span className="tf-tip" style={{ left: live ? W : going.w, top: live ? H : H + going.h - sum(rows) }}>{going.label}</span>
              </>
            )}
            {going?.kind === "pull" && (going.axis === "col" || lastPiece) && (
              <>
                {Array.from({ length: Math.max(0, going.n) }, (_, i) => <i key={i} className="tf-new" style={going.axis === "col" ? { left: W + i * going.unit, width: going.unit, height: H } : { top: H + i * going.unit, height: going.unit, width: W }} />)}
                {going.n < 0 && <i className="tf-gone" style={going.axis === "col" ? { left: xs[size.col + going.n], width: W - xs[size.col + going.n], height: H } : { top: H - sum(rows.slice(going.n)), height: sum(rows.slice(going.n)), width: W }} />}
                {!!going.n && lastPiece && <span className="tf-tip" style={going.axis === "col" ? { left: W + going.n * going.unit, top: H } : { left: 0, top: H + going.n * going.unit }}>{going.n > 0 ? "加" : "減"} {Math.abs(going.n)} {UNIT[going.axis]}</span>}
              </>
            )}
          </div>
        );
      })}
      {going?.kind === "move" && <Ghost going={going} cols={cols} rows={rows} />}
    </div>
  );
}
/** 跟著游標的那幾欄、幾列 */
function Ghost({ going: { axis, from, x, y, texts }, cols, rows }: { going: Extract<Going, { kind: "move" }>; cols: number[]; rows: number[] }) {
  const part = <T,>(l: T[], on: boolean) => (on ? l.slice(from[0], from[1]) : l.slice(0, 12));
  const [ws, hs] = [part(cols, axis === "col"), part(rows, axis === "row")];
  return (
    <div className="tf-float" style={{ left: x, top: y, gridTemplateColumns: ws.map((w) => `${w}px`).join(" "), gridTemplateRows: hs.map((h) => `${h}px`).join(" ") }}>
      {hs.flatMap((_, i) => ws.map((_, j) => <span key={`${i},${j}`}>{texts[axis === "row" ? from[0] + i : i]?.[axis === "col" ? from[0] + j : j]}</span>))}
    </div>
  );
}

// ---------- 右鍵選單 ----------

export interface MenuActs {
  add(axis: Axis, at: number, n: number): void;
  copy(axis: Axis, a: number, b: number): void;
  drop(axis: Axis, a: number, b: number): void;
  merge?(): void;
  split?(): void;
  clear(): void;
}
/** axis：點在欄或列的標頭上；沒有的話看選了什麼 */
export function tableMenu(a: Area, axis: Axis | null, acts: MenuActs): CtxItem[] {
  const line = (x: Axis) => {
    const [from, to] = x === "col" ? [a.l, a.r] : [a.t, a.b];
    const n = to - from;
    const what = n > 1 ? ` ${n} ${UNIT[x]}` : UNIT[x];
    return {
      before: { label: `前面新增${what}`, icon: "plus", onSelect: () => acts.add(x, from, n) } as CtxItem,
      after: { label: `後面新增${what}`, icon: "plus", onSelect: () => acts.add(x, to, n) } as CtxItem,
      copy: { label: `再製${what}`, icon: "copy", sep: true, onSelect: () => acts.copy(x, from, to) } as CtxItem,
      drop: { label: `刪除${what}`, icon: "trash", danger: true, onSelect: () => acts.drop(x, from, to) } as CtxItem,
    };
  };
  const cells: CtxItem[] = [
    ...(acts.merge ? [{ label: "合併儲存格", icon: "tableGrid" as const, onSelect: acts.merge }] : []),
    ...(acts.split ? [{ label: "取消合併", icon: "tableGrid" as const, onSelect: acts.split }] : []),
    { label: "清除內容", icon: "eraser", onSelect: acts.clear },
  ];
  if (axis) {
    const l = line(axis);
    return [l.before, l.after, l.copy, { label: "清除內容", icon: "eraser", onSelect: acts.clear }, { ...l.drop, sep: true }];
  }
  // 選了好幾格
  if (acts.merge) return cells;
  const [c, r] = [line("col"), line("row")];
  return [c.before, c.after, { ...r.before, sep: true }, r.after, { ...cells[0], sep: true }, ...cells.slice(1), { ...c.drop, sep: true }, r.drop];
}
