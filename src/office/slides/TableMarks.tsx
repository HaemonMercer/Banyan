// 表格外面的把手（設計圖 96c）：點了選整欄、整列，兩欄中間新增，拖邊線改大小。座標是投影片自己的。
import { useLayoutEffect, useRef, useState } from "react";
import type { El } from "../xml";
import type { Box } from "./file";
import { sizesOf, type Axis } from "./table";

export interface Line {
  axis: Axis;
  at: number;
}
interface Props {
  id: string;
  e: El;
  b: Box;
  line: Line | null;
  onPick(l: Line): void;
  onMenu(l: Line, x: number, y: number): void;
  onAdd(axis: Axis, at: number): void;
  onSize(ev: React.PointerEvent, axis: Axis, at: number, size: number): void;
}
const same = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => Math.abs(n - b[i]) < 0.5);

export default function TableMarks({ id, e, b, line, onPick, onMenu, onAdd, onSize }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const cols = sizesOf(e, "col");
  // 列高照畫面：字多的時候會比檔案裡寫的高
  const [rows, setRows] = useState(() => sizesOf(e, "row"));
  const [plus, setPlus] = useState<Line | null>(null);
  useLayoutEffect(() => {
    const t = ref.current?.closest("[data-slide]")?.querySelector<HTMLElement>(`.sl-own [data-shape="${id}"] table`);
    if (!t) return;
    const read = () => {
      const next = [...t.querySelectorAll("tr")].map((r) => r.offsetHeight);
      setRows((was) => (same(was, next) ? was : next));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(t);
    return () => ro.disconnect();
  }, [id, e]);
  const total = { w: cols.reduce((a, n) => a + n, 0), h: rows.reduce((a, n) => a + n, 0) };
  const side = (axis: Axis) => {
    const list = axis === "col" ? cols : rows;
    let pos = 0;
    return list.map((size, at) => {
      const from = pos;
      pos += size;
      const on = line?.axis === axis && line.at === at;
      const end = { [axis === "col" ? "left" : "top"]: pos };
      const name = `第 ${at + 1} ${axis === "col" ? "欄" : "列"}`;
      return (
        <div key={`${axis}${at}`}>
          <button
            className={`tb-bar ${axis}${on ? " on" : ""}`}
            aria-label={name}
            style={axis === "col" ? { left: from, width: size } : { top: from, height: size }}
            onPointerDown={(ev) => {
              ev.stopPropagation();
              ev.preventDefault();
              if (ev.button === 0) onPick({ axis, at });
            }}
            onContextMenu={(ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              onMenu({ axis, at }, ev.clientX, ev.clientY);
            }}
          />
          {on && <i className="tb-on" style={axis === "col" ? { left: from, width: size, top: 0, height: total.h } : { top: from, height: size, left: 0, width: total.w }} />}
          <i className={`tb-edge ${axis}`} style={{ ...end, [axis === "col" ? "height" : "width"]: axis === "col" ? total.h : total.w }} onPointerDown={(ev) => onSize(ev, axis, at, size)} />
          <button
            className={`tb-plus ${axis}`}
            aria-label={`在${name}後面新增`}
            style={end}
            onPointerEnter={() => setPlus({ axis, at: at + 1 })}
            onPointerLeave={() => setPlus(null)}
            onPointerDown={(ev) => (ev.stopPropagation(), ev.preventDefault())}
            onClick={() => (setPlus(null), onAdd(axis, at + 1))}
          >
            <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" /><path d="M10 5.5v9M5.5 10h9" /></svg>
          </button>
          {plus?.axis === axis && plus.at === at + 1 && <i className={`tb-line ${axis}`} style={{ ...end, [axis === "col" ? "height" : "width"]: axis === "col" ? total.h : total.w }} />}
        </div>
      );
    });
  };
  return (
    <div ref={ref} className="tb-marks" style={{ left: b.x, top: b.y }} onDoubleClick={(ev) => ev.stopPropagation()}>
      {side("col")}
      {side("row")}
    </div>
  );
}
