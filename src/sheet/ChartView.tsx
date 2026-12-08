import { useId, useMemo, useState } from "react";
import type { Calc } from "./calc";
import { axisScale, axisStyle, axisText, barPath, baseKind, chartColors, chartData, isRound, isStacked, labelsOf, logAxis, minorTicks, scatterOf, shortNumber, smoothPath, stackRanges, valueAxis, valueText, xGridOf, yLineOf, type ChartData, type Series } from "./chart";
import type { Chart, Table, TickMark } from "./model";
import { useSheetZoom } from "./zoom";

/** 畫布上的一張圖表（SVG）：拖曳搬動、右下角改大小；資料跟著表格即時更新。 */
export function ChartView(props: {
  chart: Chart;
  table: Table | null;
  calc: Calc;
  selected: boolean;
  onDown: (e: React.PointerEvent) => void;
  onResize: (w: number, h: number) => void;
  /** 改大小時的輔助對齊：拿拖曳中的大小，回傳吸附後的大小（alt 是按住 Alt，不吸附） */
  snapSize?: (w: number, h: number, alt: boolean) => { w: number; h: number };
  onResizeEnd?: () => void;
  /** 選取時圖表下方的「Edit Data References」（像 Numbers）；正在編輯資料參照時不畫，圖表標成 `refs` */
  onEditData?: () => void;
  editingData?: boolean;
}) {
  const { chart: ch } = props;
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const w = size?.w ?? ch.w;
  const h = size?.h ?? ch.h;
  const data = useMemo(() => (props.table ? chartData(ch, props.table, props.calc) : null), [ch, props.table, props.calc]);
  const zoom = useSheetZoom();

  const resize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let out = { w: ch.w, h: ch.h };
    const move = (ev: PointerEvent) => {
      out = { w: Math.max(200, Math.round(ch.w + (ev.clientX - x0) / zoom)), h: Math.max(150, Math.round(ch.h + (ev.clientY - y0) / zoom)) };
      if (props.snapSize) {
        const sn = props.snapSize(out.w, out.h, ev.altKey);
        out = { w: Math.round(sn.w), h: Math.round(sn.h) };
      }
      setSize(out);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setSize(null);
      props.onResizeEnd?.();
      if (out.w !== ch.w || out.h !== ch.h) props.onResize(out.w, out.h);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className={`sc-chart${props.selected ? " on" : ""}${props.editingData ? " refs" : ""}${chartBgClass(ch)}`} style={{ left: ch.x, top: ch.y, width: w, height: h }} onPointerDown={props.onDown}>
      {ch.title && <div className="sc-chart-title">{ch.title}</div>}
      {!data ? (
        <div className="sc-chart-empty">The table for this chart was deleted.</div>
      ) : !data.series.length || !data.categories.length ? (
        <div className="sc-chart-empty">No numbers to chart in this range.</div>
      ) : (
        <Plot data={data} chart={ch} w={w} h={h - (ch.title ? 30 : 8)} />
      )}
      {props.selected && !props.editingData && <span className="sc-chart-rs" onPointerDown={resize} />}
      {props.selected && !props.editingData && props.onEditData && props.table && (
        <button
          className="sc-editdata"
          title="Show the chart's cells on the table: drag over cells to add a series, click a series dot and press Delete to remove it"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={props.onEditData}
        >
          Edit Data References
        </button>
      )}
    </div>
  );
}

export type PlotLook = Pick<
  Chart,
  | "type" | "legend" | "legendAt" | "palette" | "grid" | "labels" | "yMin" | "yMax" | "fill" | "corners" | "gap" | "points" | "smooth"
  | "yTitle" | "xTitle" | "yLabels" | "xLabels" | "yLine" | "xLine" | "yMinor" | "xGrid" | "ySteps" | "yFmt" | "yDec" | "xAngle" | "xMin" | "xMax"
  | "yLog" | "yTicks" | "xTicks"
>;

/**
 * 一張圖表的圖（SVG＋圖例）：Excel 的畫布、白板的表格、文件裡嵌入的圖表都用它。
 * `mini`：樣式清單的縮圖（沒有刻度、標籤、圖例，邊界很小）。背景（`Chart.bg`）由外框的 class 決定（`chartBgClass`）。
 */
export function Plot(props: { data: ChartData; chart: PlotLook; w: number; h: number; mini?: boolean }) {
  const { data, chart: ch, w, mini } = props;
  const kind = baseKind(ch.type);
  const round = isRound(ch.type);
  const stacked = isStacked(ch.type);
  const colors = chartColors(ch.palette);
  const color = (i: number) => colors[i % colors.length];
  const labels = mini ? "none" : labelsOf(ch);
  const st = data.style;
  const scatter = kind === "scatter" ? scatterOf(data) : null;
  const legendAt = ch.legend && !mini ? (ch.legendAt ?? "bottom") : null;
  const names = round ? data.categories : (scatter?.series ?? data.series).map((s) => s.name);
  const legendW = legendAt === "right" ? Math.round(Math.min(160, Math.max(80, w * 0.28))) : 0;
  const pw0 = w - legendW;
  const h = Math.max(mini ? 10 : 60, props.h - (legendAt === "top" || legendAt === "bottom" ? 24 : 0));
  // clipPath、漸層的 id：useId 的字元在 url() 裡不一定合法，只留英數字
  const clip = `scc${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const fill = ch.fill ?? "solid";
  const grad = (i: number) => `${clip}g${i % colors.length}`;
  /** 填色：實心、外框（淡色＋邊線）、漸層 */
  const paint = (i: number): React.SVGProps<SVGPathElement> =>
    fill === "gradient" ? { fill: `url(#${grad(i)})` } : fill === "outline" ? { fill: color(i), fillOpacity: 0.25, stroke: color(i), strokeWidth: 1.5 } : { fill: color(i) };
  /** 漸層：外端淡、基準線那端深（橫條是左深右淡） */
  const gradients = (across: boolean) =>
    fill === "gradient" &&
    colors.map((c, i) => (
      <linearGradient key={i} id={grad(i)} x1={across ? 0 : 0} y1={across ? 0 : 1} x2={across ? 1 : 0} y2={0}>
        <stop offset="0" stopColor={c} />
        <stop offset="1" stopColor={c} stopOpacity={0.55} />
      </linearGradient>
    ));
  const lineKey = kind === "line" || kind === "scatter";

  const legend = legendAt && (
    <div className="sc-legend" style={legendAt === "right" ? { width: legendW } : undefined}>
      {names.map((n, i) => (
        <span key={i}>
          <i className={lineKey ? "ln" : undefined} style={{ background: color(i) }} />
          {n || "—"}
        </span>
      ))}
    </div>
  );
  const box = (svg: React.ReactNode) => (
    <div className={`sc-plotbox lg-${legendAt ?? "none"}`}>
      {legendAt === "top" && legend}
      {svg}
      {(legendAt === "bottom" || legendAt === "right") && legend}
    </div>
  );

  if (round) {
    const vals = (data.series[0]?.values ?? []).map((v) => Math.max(0, v ?? 0));
    const total = vals.reduce((a, b) => a + b, 0);
    const r = Math.max(4, Math.min(pw0, h) / 2 - (mini ? 3 : 14));
    const ri = kind === "donut" ? r * 0.56 : 0;
    const cx = pw0 / 2;
    const cy = h / 2;
    let a = -Math.PI / 2;
    const p = (ang: number, rr: number) => `${cx + rr * Math.cos(ang)},${cy + rr * Math.sin(ang)}`;
    return box(
      <svg width={pw0} height={h} className="sc-plot">
        <defs>{gradients(false)}</defs>
        {total > 0 &&
          vals.map((v, i) => {
            if (!v) return null;
            const da = (v / total) * Math.PI * 2;
            const a0 = a;
            a += da;
            const mid = a0 + da / 2;
            const big = da > Math.PI ? 1 : 0;
            const full = da >= Math.PI * 2 - 1e-6;
            const ring = (rr: number) => `M${cx - rr},${cy}a${rr},${rr} 0 1,0 ${2 * rr},0a${rr},${rr} 0 1,0 ${-2 * rr},0`;
            const d = full
              ? ring(r) + (ri ? ring(ri) : "")
              : ri
                ? `M${p(a0, r)}A${r},${r} 0 ${big} 1 ${p(a, r)}L${p(a, ri)}A${ri},${ri} 0 ${big} 0 ${p(a0, ri)}Z`
                : `M${cx},${cy}L${p(a0, r)}A${r},${r} 0 ${big} 1 ${p(a, r)}Z`;
            const pct = `${Math.round((v / total) * 100)}%`;
            const lr = ri ? (r + ri) / 2 : r * 0.62;
            return (
              <g key={i}>
                <path d={d} fillRule="evenodd" stroke="var(--sv-chart-bg)" strokeWidth={mini ? 1 : 1.5} {...paint(i)}>
                  <title>{`${data.categories[i]}: ${valueText(v, st)} (${pct})`}</title>
                </path>
                {labels !== "none" && v / total > 0.06 && (
                  <text x={cx + lr * Math.cos(mid)} y={cy + lr * Math.sin(mid)} className={`sc-pie-label${fill === "outline" ? " on-light" : ""}`}>
                    {labels === "percent" ? pct : valueText(v, st)}
                  </text>
                )}
              </g>
            );
          })}
      </svg>,
    );
  }

  const grid = ch.grid !== false;
  const showPoints = ch.points !== false;
  const right = mini ? 3 : 14;
  const top = mini ? 3 : labels !== "none" ? 16 : 10;
  // 座標軸（Numbers 的 Axis 設定）：名稱、刻度文字與類別標籤、斜的標籤、格線、軸線、刻度格式
  const ast = axisStyle(ch, st);
  const yLab = !mini && ch.yLabels !== false;
  const xLab = !mini && ch.xLabels !== false;
  const xGrid = xGridOf(ch);
  const yLine = yLineOf(ch);
  const xLine = ch.xLine !== false;
  const TITLE = 18;
  const longest = (texts: string[]) => Math.max(1, ...texts.map((t) => t.length));
  /** 下方標籤的高度（斜的、直的照最長的字：字寬約 6.5px，斜 45° 往下佔 0.71 倍再加字高） */
  const labelH = (texts: string[], shown: boolean, angle: number) =>
    mini ? 3 : shown ? (angle ? 14 + Math.min(angle === 90 ? 90 : 70, longest(texts) * (angle === 90 ? 6.5 : 4.6) + (angle === 90 ? 0 : 6)) : 22) : 8;
  /** 下方需要的高度：標籤＋軸的名稱 */
  const bottomFor = (texts: string[], shown: boolean, angle: number, title?: string) => labelH(texts, shown, angle) + (title && !mini ? TITLE : 0);
  /** 左邊需要的寬度：刻度文字或類別標籤＋軸的名稱（直的） */
  const leftFor = (texts: string[], shown: boolean, title?: string, cap = 400) => (mini ? 3 : (shown ? Math.min(cap, 12 + longest(texts) * 6.5) : 8) + (title ? TITLE : 0));
  /** 下方的一個標籤：斜的、直的從字尾對齊、繞著那一點轉（往左下排，像 Excel、Numbers） */
  const bottomLabel = (key: React.Key, x: number, y: number, text: string, angle: number) =>
    angle ? (
      <text key={key} x={x} y={y - 6} className="sc-axis" textAnchor="end" transform={`rotate(-${angle} ${x} ${y - 6})`}>
        {text}
      </text>
    ) : (
      <text key={key} x={x} y={y} className="sc-axis" textAnchor="middle">
        {text}
      </text>
    );
  /** 軸的名稱：左邊的直寫、下面的置中 */
  const axisTitles = (leftTitle: string | undefined, bottomTitle: string | undefined, left: number, pw: number, ph: number, labels: number) =>
    !mini && (
      <>
        {leftTitle && (
          <text className="sc-axis-title" transform="rotate(-90)" x={-(top + ph / 2)} y={13} textAnchor="middle">
            {leftTitle}
          </text>
        )}
        {bottomTitle && (
          <text className="sc-axis-title" x={left + pw / 2} y={top + ph + labels + 13} textAnchor="middle">
            {bottomTitle}
          </text>
        )}
      </>
    );
  /** 次要格線：主要格線之間各一條 */
  const minorOf = (ticks: number[], log: boolean) => (ch.yMinor && !mini ? minorTicks(ticks, log) : []);
  /** 刻度記號往外或跨過軸線時，文字再讓開一點 */
  const padOf = (k?: TickMark) => (!mini && (k === "out" || k === "cross") ? 4 : 0);
  const yPad = padOf(ch.yTicks);
  const xPad = padOf(ch.xTicks);
  /**
   * 刻度記號（Numbers 的 Tick Marks）：`at` 是沿著軸的位置、`base` 是軸線的位置；
   * `upright`＝軸是直的（左邊，記號是橫的、往左是外面），否則軸在下面（往下是外面）
   */
  const tickMarks = (kind: TickMark | undefined, ats: number[], base: number, upright: boolean, key: string) => {
    if (mini || !kind || kind === "none") return null;
    const [a, b] = kind === "out" ? [0, 5] : kind === "in" ? [-5, 0] : [-4, 4];
    const d = upright ? -1 : 1;
    return ats.map((p, i) =>
      upright ? (
        <line key={`${key}${i}`} x1={base + d * a} x2={base + d * b} y1={p} y2={p} className="sc-tick" />
      ) : (
        <line key={`${key}${i}`} x1={p} x2={p} y1={base + d * a} y2={base + d * b} className="sc-tick" />
      ),
    );
  };
  /** 折線：直線或平滑曲線 */
  const linePath = (g: readonly (readonly [number, number])[]) => (ch.smooth ? smoothPath(g) : g.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join(""));

  if (scatter) {
    const xs = scatter.xs;
    const ys = scatter.series.flatMap((s) => s.values).filter((v): v is number => v !== null);
    const xAxis = valueAxis(xs.filter((v): v is number => v !== null), ch.xMin, ch.xMax, false);
    const ylog = !!ch.yLog;
    const yAxis = ylog ? logAxis(ys, ch.yMin, ch.yMax) : valueAxis(ys, ch.yMin, ch.yMax, true, ch.ySteps);
    const angle = mini ? 0 : (ch.xAngle ?? 0);
    const xTexts = xAxis.ticks.map((t) => shortNumber(t));
    const left = leftFor(yAxis.ticks.map((t) => axisText(t, ast)), yLab, ch.yTitle) + yPad;
    const bottom = bottomFor(xTexts, xLab, angle, ch.xTitle) + xPad;
    const pw = Math.max(10, pw0 - left - right);
    const ph = Math.max(6, h - top - bottom);
    const fx = axisScale(xAxis.t0, xAxis.t1);
    const fy = axisScale(yAxis.t0, yAxis.t1, ylog);
    const X = (v: number) => left + fx(v) * pw;
    const Y = (v: number) => top + ph - fy(v) * ph;
    return box(
      <svg width={pw0} height={h} className="sc-plot">
        <defs>
          <clipPath id={clip}>
            <rect x={left - 5} y={top - 5} width={pw + 10} height={ph + 10} />
          </clipPath>
        </defs>
        {minorOf(yAxis.ticks, ylog).map((t) => (
          <line key={`m${t}`} x1={left} x2={left + pw} y1={Y(t)} y2={Y(t)} className="sc-grid minor" />
        ))}
        {yAxis.ticks.map((t) => (
          <g key={`y${t}`}>
            {grid && <line x1={left} x2={left + pw} y1={Y(t)} y2={Y(t)} className="sc-grid" />}
            {yLab && (
              <text x={left - 6 - yPad} y={Y(t) + 4} className="sc-axis" textAnchor="end">
                {axisText(t, ast)}
              </text>
            )}
          </g>
        ))}
        {xAxis.ticks.map((t, i) => (
          <g key={`x${t}`}>
            {xGrid && <line x1={X(t)} x2={X(t)} y1={top} y2={top + ph} className="sc-grid" />}
            {xLab && bottomLabel(i, X(t), top + ph + 16 + xPad, xTexts[i], angle)}
          </g>
        ))}
        {xLine && <line x1={left} x2={left + pw} y1={top + ph} y2={top + ph} className="sc-zero" />}
        {yLine && <line x1={left} x2={left} y1={top} y2={top + ph} className="sc-zero" />}
        {tickMarks(ch.yTicks, yAxis.ticks.map(Y), left, true, "ty")}
        {tickMarks(ch.xTicks, xAxis.ticks.map(X), top + ph, false, "tx")}
        {axisTitles(ch.yTitle, ch.xTitle, left, pw, ph, labelH(xTexts, xLab, angle) + xPad)}
        <g clipPath={`url(#${clip})`}>
          {scatter.series.map((s, si) =>
            s.values.map((v, i) => {
              const x = xs[i];
              if (v === null || x === null || x === undefined) return null;
              return (
                <g key={`${si}-${i}`}>
                  <circle cx={X(x)} cy={Y(v)} r={mini ? 2 : 4} fill={color(si)} fillOpacity={fill === "outline" ? 0.25 : 0.85} stroke={fill === "outline" ? color(si) : undefined} strokeWidth={1.5}>
                    <title>{`${s.name}: (${shortNumber(x)}, ${valueText(v, st)})`}</title>
                  </circle>
                  {labels !== "none" && (
                    <text x={X(x)} y={Y(v) - 8} className="sc-val" textAnchor="middle">
                      {valueText(v, st)}
                    </text>
                  )}
                </g>
              );
            }),
          )}
        </g>
      </svg>,
    );
  }

  const ranges = stacked ? stackRanges(data.series) : null;
  const all = ranges ? ranges.flatMap((r) => r.flatMap(([a, b]) => [a, b])) : data.series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  // 對數刻度：堆疊的不適用（疊起來的長度在對數上沒有意義）
  const log = !!ch.yLog && !stacked;
  const { ticks, t0, t1 } = log ? logAxis(all, ch.yMin, ch.yMax) : valueAxis(all, ch.yMin, ch.yMax, true, ch.ySteps);
  const horizontal = kind === "bar";
  // 斜的標籤只給下面的類別（橫條圖的類別在左邊，一律橫寫）
  const angle = mini || horizontal ? 0 : (ch.xAngle ?? 0);
  const valTexts = ticks.map((t) => axisText(t, ast));
  const cut = angle ? 18 : horizontal ? 16 : 12;
  const catTexts = data.categories.map((c) => (c.length > cut ? c.slice(0, cut - 1) + "…" : c));
  // 左邊、下面各是哪一條軸的刻度記號（橫條圖的數值軸在下面）
  const leftPad = horizontal ? xPad : yPad;
  const bottomPad = horizontal ? yPad : xPad;
  const left = (horizontal ? leftFor(catTexts, xLab, ch.xTitle, 120) : leftFor(valTexts, yLab, ch.yTitle)) + leftPad;
  const bottom = (horizontal ? bottomFor(valTexts, yLab, 0, ch.yTitle) : bottomFor(catTexts, xLab, angle, ch.xTitle)) + bottomPad;
  const pw = Math.max(10, pw0 - left - right - (horizontal && labels !== "none" ? 24 : 0));
  const ph = Math.max(6, h - top - bottom);
  const n = data.categories.length;
  const k = data.series.length;
  const scale = axisScale(t0, t1, log);
  // 數值 → 位置（直的：y；橫的：x）
  const at = (v: number) => (horizontal ? left + scale(v) * pw : top + ph - scale(v) * ph);
  const band = (horizontal ? ph : pw) / n;
  const zero = at(Math.max(t0, Math.min(t1, 0)));
  const every = Math.max(1, Math.ceil((n * (angle === 90 ? 14 : angle ? 18 : 46)) / (horizontal ? ph * 2.2 : pw)));
  const inRange = (v: number) => v >= t0 - 1e-9 && v <= t1 + 1e-9;
  const tip = (s: Series, i: number, v: number) => <title>{`${s.name} · ${data.categories[i]}: ${valueText(v, st)}`}</title>;
  const marks: React.ReactNode[] = [];
  const texts: React.ReactNode[] = [];

  if (kind === "column" || kind === "bar") {
    // 間距是長條寬度的百分之幾（像 Excel 的 Gap Width）：一組 k 根（堆疊是 1 根）＋間距＝一個類別的寬度
    const per = stacked ? 1 : k;
    const bw = band / (per + (ch.gap ?? 60) / 100);
    const gap = band - bw * per;
    const thin = !stacked && k > 1 ? 1 : 0;
    // 堆疊只有最外面那一段是圓角
    const outer = (si: number, i: number, v: number) => !data.series.slice(si + 1).some((s) => (v > 0 ? (s.values[i] ?? 0) > 0 : (s.values[i] ?? 0) < 0));
    data.series.forEach((s, si) =>
      s.values.forEach((v, i) => {
        if (v === null) return;
        const [a0, b0] = ranges ? ranges[si][i] : [0, v];
        const pa = at(a0);
        const pb = at(b0);
        const lo = Math.min(pa, pb);
        const len = Math.max(1, Math.abs(pb - pa));
        const off = band * i + gap / 2 + (stacked ? 0 : bw * si);
        const thick = Math.max(1, bw - thin);
        const r = stacked && !outer(si, i, v) ? 0 : (((ch.corners ?? 0) / 100) * thick) / 2;
        const d = horizontal ? barPath(lo, top + off, len, thick, r, v >= 0 ? "right" : "left") : barPath(left + off, lo, thick, len, r, v >= 0 ? "up" : "down");
        marks.push(
          <path key={`${si}-${i}`} d={d} {...paint(si)}>
            {tip(s, i, v)}
          </path>,
        );
        if (labels === "none" || !v || !inRange(b0)) return;
        const t = valueText(v, st);
        if (stacked) {
          // 堆疊：放得下才寫在那一段中間
          if (len < (horizontal ? t.length * 6.5 + 6 : 14)) return;
          texts.push(
            horizontal ? (
              <text key={`t${si}-${i}`} x={lo + len / 2} y={top + off + bw / 2 + 4} className={`sc-val in${fill === "outline" ? " on-light" : ""}`} textAnchor="middle">
                {t}
              </text>
            ) : (
              <text key={`t${si}-${i}`} x={left + off + bw / 2} y={lo + len / 2 + 4} className={`sc-val in${fill === "outline" ? " on-light" : ""}`} textAnchor="middle">
                {t}
              </text>
            ),
          );
        } else
          texts.push(
            horizontal ? (
              <text key={`t${si}-${i}`} x={v >= 0 ? pb + 4 : pb - 4} y={top + off + bw / 2 + 4} className="sc-val" textAnchor={v >= 0 ? "start" : "end"}>
                {t}
              </text>
            ) : (
              <text key={`t${si}-${i}`} x={left + off + bw / 2} y={v >= 0 ? pb - 4 : pb + 12} className="sc-val" textAnchor="middle">
                {t}
              </text>
            ),
          );
      }),
    );
  } else {
    const x = (i: number) => left + band * (i + 0.5);
    const areaOpacity = fill === "gradient" ? 1 : fill === "outline" ? 0.12 : stacked ? 0.5 : 0.22;
    const areaFill = (si: number) => (fill === "gradient" ? `url(#${grad(si)})` : color(si));
    const dots = (si: number, pts: (readonly [number, number] | null)[], s: Series) =>
      showPoints &&
      pts.map((p, i) =>
        p ? (
          <circle key={i} cx={p[0]} cy={p[1]} r={mini ? 1.5 : 3} fill={fill === "outline" ? "var(--sv-chart-bg)" : color(si)} stroke={fill === "outline" ? color(si) : undefined} strokeWidth={1.5}>
            {tip(s, i, s.values[i] ?? 0)}
          </circle>
        ) : null,
      );
    data.series.forEach((s, si) => {
      // 堆疊的區域：每個類別都有值（沒有的當 0），夾在下一層與這一層之間
      if (ranges) {
        const hi = ranges[si].map(([, b], i) => [x(i), at(b)] as const);
        const lo = ranges[si].map(([a], i) => [x(i), at(a)] as const).reverse();
        const back = linePath(lo).replace(/^M/, "L");
        marks.push(
          <g key={si}>
            <path d={linePath(hi) + back + "Z"} fill={areaFill(si)} opacity={areaOpacity} />
            <path d={linePath(hi)} fill="none" stroke={color(si)} strokeWidth={mini ? 1 : 1.5} strokeLinejoin="round" />
            {dots(si, hi, s)}
          </g>,
        );
        if (labels !== "none")
          s.values.forEach((v, i) => {
            if (!v || !inRange(ranges[si][i][1])) return;
            texts.push(
              <text key={`t${si}-${i}`} x={x(i)} y={hi[i][1] - 5} className="sc-val" textAnchor="middle">
                {valueText(v, st)}
              </text>,
            );
          });
        return;
      }
      const pts = s.values.map((v, i) => (v === null ? null : ([x(i), at(v)] as const)));
      const segs: (readonly [number, number])[][] = [[]];
      pts.forEach((p) => (p ? segs[segs.length - 1].push(p) : segs.push([])));
      marks.push(
        <g key={si}>
          {segs
            .filter((g) => g.length)
            .map((g, gi) => (
              <g key={gi}>
                {kind === "area" && <path d={`M${g[0][0]},${zero}` + linePath(g).replace(/^M/, "L") + `L${g[g.length - 1][0]},${zero}Z`} fill={areaFill(si)} opacity={areaOpacity} />}
                <path d={linePath(g)} fill="none" stroke={color(si)} strokeWidth={mini ? 1.2 : 2} strokeLinejoin="round" strokeLinecap="round" />
              </g>
            ))}
          {dots(si, pts, s)}
        </g>,
      );
      if (labels !== "none")
        pts.forEach((p, i) => {
          const v = s.values[i];
          if (!p || v === null || !inRange(v)) return;
          texts.push(
            <text key={`t${si}-${i}`} x={p[0]} y={p[1] - 7} className="sc-val" textAnchor="middle">
              {valueText(v, st)}
            </text>,
          );
        });
    });
  }

  return box(
    <svg width={pw0} height={h} className="sc-plot">
      <defs>
        <clipPath id={clip}>
          <rect x={left} y={top} width={pw} height={ph} />
        </clipPath>
        {gradients(horizontal)}
      </defs>
      {minorOf(ticks, log).map((t) =>
        horizontal ? (
          <line key={`m${t}`} x1={at(t)} x2={at(t)} y1={top} y2={top + ph} className="sc-grid minor" />
        ) : (
          <line key={`m${t}`} x1={left} x2={left + pw} y1={at(t)} y2={at(t)} className="sc-grid minor" />
        ),
      )}
      {xGrid &&
        Array.from({ length: n + 1 }, (_x, i) =>
          horizontal ? (
            <line key={`c${i}`} x1={left} x2={left + pw} y1={top + band * i} y2={top + band * i} className="sc-grid" />
          ) : (
            <line key={`c${i}`} x1={left + band * i} x2={left + band * i} y1={top} y2={top + ph} className="sc-grid" />
          ),
        )}
      {ticks.map((t, ti) =>
        horizontal ? (
          <g key={t}>
            {grid && <line x1={at(t)} x2={at(t)} y1={top} y2={top + ph} className="sc-grid" />}
            {yLab && (
              <text x={at(t)} y={top + ph + 15 + bottomPad} className="sc-axis" textAnchor="middle">
                {valTexts[ti]}
              </text>
            )}
          </g>
        ) : (
          <g key={t}>
            {grid && <line x1={left} x2={left + pw} y1={at(t)} y2={at(t)} className="sc-grid" />}
            {yLab && (
              <text x={left - 6 - leftPad} y={at(t) + 4} className="sc-axis" textAnchor="end">
                {valTexts[ti]}
              </text>
            )}
          </g>
        ),
      )}
      {xLab &&
        catTexts.map((c, i) =>
          i % every ? null : horizontal ? (
            <text key={i} x={left - 6 - leftPad} y={top + band * (i + 0.5) + 4} className="sc-axis" textAnchor="end">
              {c}
            </text>
          ) : (
            bottomLabel(i, left + band * (i + 0.5), top + ph + 16 + bottomPad, c, angle)
          ),
        )}
      <g clipPath={`url(#${clip})`}>{marks}</g>
      {xLine && (horizontal ? <line x1={zero} x2={zero} y1={top} y2={top + ph} className="sc-zero" /> : <line x1={left} x2={left + pw} y1={zero} y2={zero} className="sc-zero" />)}
      {yLine && (horizontal ? <line x1={left} x2={left + pw} y1={top + ph} y2={top + ph} className="sc-zero" /> : <line x1={left} x2={left} y1={top} y2={top + ph} className="sc-zero" />)}
      {/* 刻度記號：數值軸在每個刻度、類別軸在類別之間（像 Excel） */}
      {tickMarks(ch.yTicks, ticks.map(at), horizontal ? top + ph : left, !horizontal, "ty")}
      {tickMarks(ch.xTicks, Array.from({ length: n + 1 }, (_x, i) => (horizontal ? top : left) + band * i), horizontal ? left : top + ph, horizontal, "tx")}
      {axisTitles(horizontal ? ch.xTitle : ch.yTitle, horizontal ? ch.yTitle : ch.xTitle, left, pw, ph, (horizontal ? labelH(valTexts, yLab, 0) : labelH(catTexts, xLab, angle)) + bottomPad)}
      {texts}
    </svg>,
  );
}

/** 圖表外框的背景 class（`Chart.bg`）：Excel 畫布的 `.sc-chart`、文件嵌入的外框、樣式縮圖都加 */
export const chartBgClass = (ch: Pick<Chart, "bg">) => (ch.bg && ch.bg !== "card" ? ` bg-${ch.bg}` : "");
