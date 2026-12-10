// 共用的參考線元件：傳入參考線和座標換算（例如畫布座標→螢幕座標），畫在一層不擋滑鼠的覆蓋層上。
import type { Guide, Point } from "./snap";

export function SnapGuides({ guides, toScreen }: { guides: Guide[]; toScreen(p: Point): Point }) {
  if (!guides.length) return null;
  const shown = guides.map((g) => ({ ...g, a: toScreen(g.a), b: toScreen(g.b) }));
  return (
    <div className="snap-guides">
      <svg>
        {shown.map((g, i) => {
          if (g.kind === "line") return <line key={i} x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} />;
          // 標記兩端的短線，和線本身垂直
          const vertical = Math.abs(g.a.x - g.b.x) < Math.abs(g.a.y - g.b.y);
          const t = (p: Point) =>
            vertical ? { x1: p.x - 4, y1: p.y, x2: p.x + 4, y2: p.y } : { x1: p.x, y1: p.y - 4, x2: p.x, y2: p.y + 4 };
          return (
            <g key={i}>
              <line x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} />
              <line {...t(g.a)} />
              <line {...t(g.b)} />
            </g>
          );
        })}
      </svg>
      {shown.map((g, i) =>
        g.kind === "measure" ? (
          <span key={i} className="snap-badge" style={{ left: (g.a.x + g.b.x) / 2, top: (g.a.y + g.b.y) / 2 }}>
            {g.label}
          </span>
        ) : null,
      )}
    </div>
  );
}
