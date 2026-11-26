import { useMemo } from "react";
import type { Board } from "./board";
import { boardThumb } from "./home";

/** 白板縮圖（SVG）：區段、連線、卡片、心智圖主題的方塊 */
export function BoardThumb(props: { board: Board }) {
  const t = useMemo(() => boardThumb(props.board), [props.board]);
  if (!t) return <div className="dh-thumb blank" />;
  const { view } = t;
  // 太小的方塊放大一點才看得到
  const r = Math.max(6, view.w / 60);
  return (
    <svg className="dh-thumb" viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden>
      {t.items.map((it, i) => {
        if (it.kind === "edge") return <line key={i} className="edge" x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} vectorEffect="non-scaling-stroke" />;
        const cls =
          it.kind === "section"
            ? `section${it.color ? ` c-${it.color}` : ""}`
            : it.kind === "card"
              ? `card${it.note ? " note" : ""}${it.color ? ` c-${it.color}` : ""}`
              : `topic${it.root ? " root" : ""}`;
        return <rect key={i} className={cls} x={it.r.x} y={it.r.y} width={it.r.w} height={it.r.h} rx={r} vectorEffect="non-scaling-stroke" />;
      })}
    </svg>
  );
}

