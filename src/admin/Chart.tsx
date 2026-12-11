// 一條線的圖表：滑過看數值，沒有資料的時段留空白。
import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { chartTop, chartX, segments } from "./chart-math";
import { clock, when } from "./types";

const H = 92;

export function Chart({ title, value, points, span, step, now, min, format, tick = format, whole }: {
  title: string;
  value: string;
  points: [number, number][];
  span: number;
  step: number;
  now: number;
  /** 縱軸至少到多少 */
  min: number;
  format(v: number): string;
  tick?(v: number): string;
  /** 縱軸只用整數 */
  whole?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const [w, setW] = useState(440);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current!;
    const ob = new ResizeObserver(() => setW(Math.max(1, el.clientWidth)));
    ob.observe(el);
    return () => ob.disconnect();
  }, []);

  const top = chartTop(Math.max(0, ...points.map((p) => p[1])), min, whole);
  const x = (t: number) => chartX(t, now, span, w);
  const y = (v: number) => H - (v / top) * H;
  const lines = segments(points, step).map((s) => s.map(([t, v]) => `${x(t).toFixed(1)} ${y(v).toFixed(1)}`));
  const xs = segments(points, step).map((s) => [x(s[0][0]), x(s[s.length - 1][0])]);
  const move = (e: PointerEvent) => {
    if (!points.length) return;
    const px = e.clientX - ref.current!.getBoundingClientRect().left;
    let best = 0;
    points.forEach((p, i) => Math.abs(x(p[0]) - px) < Math.abs(x(points[best][0]) - px) && (best = i));
    setHover(points[best][0]);
  };
  const at = points.find((p) => p[0] === hover);
  const ticks = span ? [0, 1, 2, 3, 4].map((i) => now - span + (span * i) / 4) : [];
  const label = (t: number, i: number) => (i === 4 ? "現在" : span > 86400_000 ? `${new Date(t).getMonth() + 1}/${new Date(t).getDate()}` : clock(t));
  return (
    <div className="admin-card chart">
      <div className="chart-head">
        <span id={id}>{title}</span>
        <b>{value}</b>
      </div>
      <div className="chart-row">
        <div className="chart-plot" ref={ref} onPointerMove={move} onPointerLeave={() => setHover(null)}>
          <svg width={w} height={H} role="img" aria-labelledby={id}>
            {[0, 0.5, 1].map((f) => <line key={f} x1="0" x2={w} y1={H * f} y2={H * f} className={f === 1 ? "axis" : "grid"} />)}
            {lines.map((l, i) =>
              l.length > 1 ? (
                <g key={i}>
                  <path className="area" d={`M${xs[i][0]} ${H}L${l.join("L")}L${xs[i][1]} ${H}Z`} />
                  <path className="line" d={`M${l.join("L")}`} />
                </g>
              ) : (
                <circle key={i} className="dot" cx={xs[i][0]} cy={l[0].split(" ")[1]} r="2.500" />
              ),
            )}
            {at && (
              <>
                <line x1={x(at[0])} x2={x(at[0])} y1="0" y2={H} className="cross" />
                <circle className="mark" cx={x(at[0])} cy={y(at[1])} r="4.500" />
              </>
            )}
          </svg>
          {at && (
            <div className="chart-tip" style={x(at[0]) > w / 2 ? { right: w - x(at[0]) + 10 } : { left: x(at[0]) + 10 }}>
              <b>{format(at[1])}</b>
              {when(at[0])}
            </div>
          )}
          <div className="chart-x">
            {ticks.map((t, i) => <span key={i}>{label(t, i)}</span>)}
          </div>
        </div>
        <div className="chart-y" style={{ height: H }}>
          {[top, top / 2, 0].map((v) => <span key={v}>{tick(v)}</span>)}
        </div>
      </div>
    </div>
  );
}
