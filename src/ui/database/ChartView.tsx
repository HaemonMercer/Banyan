// 資料庫的圖表（spec「更多檢視」，設計圖 37d）：長條、圓環、折線。
import { chartData, ticks, type Segment } from "../../store/database";
import type { Card, DatabaseItem, DbView } from "../../store/model";

const W = 508;
const H = 270;
const TOP = 28;
const BASE = 230;
const LEFT = 36;

const short = (s: string, n: number) => ([...s].length > n ? `${[...s].slice(0, Math.max(1, n - 1)).join("")}…` : s);

export function ChartView({ db, view, cards, onPick }: { db: DatabaseItem; view: DbView; cards: Card[]; onPick?(at: Element, s: Segment): void }) {
  const data = chartData(db, view, cards);
  const kind = view.chart ?? "bar";
  const pick = (s: Segment) =>
    onPick && s.cards.length
      ? { className: "db-seg-pick", onPointerDown: (e: React.PointerEvent) => e.button === 0 && e.stopPropagation(), onClick: (e: React.MouseEvent) => onPick(e.currentTarget, s), onDoubleClick: (e: React.MouseEvent) => e.stopPropagation() }
      : {};
  return (
    <svg className="db-chartv" viewBox={`0 0 ${W} ${H}`} width={W} height={H}>
      {data.length > 0 && (kind === "donut" ? <Donut data={data} pick={pick} /> : <Axes data={data} line={kind === "line"} pick={pick} />)}
    </svg>
  );
}

type Pick = (s: Segment) => object;

function Axes({ data, line, pick }: { data: Segment[]; line: boolean; pick: Pick }) {
  const marks = ticks(data.map((s) => s.value));
  const lo = marks[0];
  const hi = marks[marks.length - 1];
  const y = (v: number) => BASE - ((v - lo) / (hi - lo)) * (BASE - TOP);
  const slot = (W - LEFT) / data.length;
  const x = (i: number) => LEFT + slot * (i + 0.5);
  const bar = Math.min(80, slot * 0.6);
  // 太擠就隔幾個寫一次
  const every = Math.ceil(30 / slot);
  return (
    <>
      {marks.map((v) => (
        <g key={v}>
          <line x1={LEFT} x2={W} y1={y(v)} y2={y(v)} className="db-chart-grid" />
          <text x={LEFT - 10} y={y(v) + 4} textAnchor="end" className="db-chart-muted">
            {v}
          </text>
        </g>
      ))}
      {line && <polyline points={data.map((s, i) => `${x(i)},${y(s.value)}`).join(" ")} className="db-chart-line" />}
      {data.map((s, i) => {
        const top = Math.min(y(s.value), y(0));
        return (
          <g key={s.key} {...pick(s)}>
            {line ? (
              <>
                <circle cx={x(i)} cy={y(s.value)} r={12} fill="transparent" />
                <circle cx={x(i)} cy={y(s.value)} r={3.5} className="db-chart-dot" />
              </>
            ) : (
              <rect x={x(i) - bar / 2} y={top} width={bar} height={Math.abs(y(s.value) - y(0))} rx={Math.min(4, bar / 4)} className={`c-${s.color}`} />
            )}
            {i % every === 0 && (
              <>
                <text x={x(i)} y={(s.value < 0 && !line ? y(s.value) + 18 : top - (line ? 10 : 7))} textAnchor="middle" className="db-chart-num">
                  {s.value}
                </text>
                <text x={x(i)} y={BASE + 24} textAnchor="middle" className="db-chart-label">
                  <title>{s.label}</title>
                  {short(s.label, Math.floor((slot * every) / 13))}
                </text>
              </>
            )}
          </g>
        );
      })}
    </>
  );
}

function Donut({ data, pick }: { data: Segment[]; pick: Pick }) {
  const parts = data.filter((s) => s.value > 0);
  const total = parts.reduce((n, s) => n + s.value, 0);
  if (!total) return null;
  const R = 81;
  const C = 2 * Math.PI * R;
  const gap = Math.min(38, (H - 20) / parts.length);
  let sum = 0;
  return (
    <>
      {parts.map((s) => {
        const len = (s.value / total) * C;
        const at = sum;
        sum += len;
        return (
          <g key={s.key} {...pick(s)}>
            <circle
              cx={120}
              cy={H / 2}
              r={R}
              className={`db-chart-arc c-${s.color}`}
              strokeDasharray={`${parts.length > 1 ? Math.max(1, len - 2) : len} ${C}`}
              strokeDashoffset={-at}
              transform={`rotate(-90 120 ${H / 2})`}
            />
          </g>
        );
      })}
      <text x={120} y={H / 2 + 11} textAnchor="middle" className="db-chart-total">
        {Math.round(total * 100) / 100}
      </text>
      {parts.map((s, i) => {
        const y = H / 2 + (i - (parts.length - 1) / 2) * gap;
        return (
          <g key={s.key} {...pick(s)}>
            <rect x={270} y={y - 14} width={W - 270} height={28} fill="transparent" />
            <rect x={276} y={y - 6} width={12} height={12} rx={3} className={`c-${s.color}`} />
            <text x={298} y={y + 5} className="db-chart-label">
              <title>{s.label}</title>
              {short(s.label, 8)}
            </text>
            <text x={448} y={y + 5} textAnchor="end" className="db-chart-num">
              {s.value}
            </text>
            <text x={W - 4} y={y + 5} textAnchor="end" className="db-chart-muted">
              {Math.round((s.value / total) * 100)}%
            </text>
          </g>
        );
      })}
    </>
  );
}
