import { trackPointer } from "../ui/track";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Calc } from "./calc";
import { axisScale, axisStyle, axisText, barPath, baseKind, chartData, isChartPart, isRound, isStacked, labelsOf, logAxis, minorTicks, partSeries, scatterOf, seriesColor, shortNumber, smoothPath, stackRanges, valueAxis, valueText, xGridOf, yLineOf, type ChartData, type ChartPart, type Series } from "./chart";
import type { Chart, Table, TickMark } from "./model";
import { useSheetZoom } from "./zoom";

/** 在圖上直接改的字：標題、軸的名稱、圖例的第幾項（改的是表格裡那一格） */
export type ChartText = "title" | "xtitle" | "ytitle" | `legend${number}`;

type Box = { x: number; y: number; w: number; h: number };

/**
 * 畫布上的一張圖表（SVG）：拖曳搬動、右下角改大小；資料跟著表格即時更新。
 * 圖上的每一部分都可以分別選取、修改（像 Numbers）：選了圖表再點一下選到那一部分（`part`，畫一個框、樣式列換成它的設定），
 * 連按兩下標題、軸的名稱、圖例的一項直接改字（`editing`，輸入框疊在原本的字上），拖圖例可以放到圖裡任何地方（`legendXY`）。
 */
export function ChartView(props: {
  chart: Chart;
  table: Table | null;
  calc: Calc;
  selected: boolean;
  /** 選了的那一部分（沒有＝整張圖表） */
  part?: ChartPart | null;
  /** 按下：`part` 是按到的那一部分（圖表已經選了才算，第一下只選圖表） */
  onDown: (e: React.PointerEvent, part: ChartPart | null) => void;
  /** 選一部分（拖完圖例） */
  onPart?: (part: ChartPart | null) => void;
  onPatch?: (patch: Partial<Omit<Chart, "id">>) => void;
  onResize: (w: number, h: number) => void;
  /** 改大小時的輔助對齊：拿拖曳中的大小，回傳吸附後的大小（alt 是按住 Alt，不吸附） */
  snapSize?: (w: number, h: number, alt: boolean) => { w: number; h: number };
  onResizeEnd?: () => void;
  /** 選取時圖表下方的「Edit Data References」（像 Numbers）；正在編輯資料參照時不畫，圖表標成 `refs` */
  onEditData?: () => void;
  editingData?: boolean;
  /** 正在改的字；`onEdit` 開始改（連按兩下），`onEditDone` 改好（null＝取消） */
  editing?: ChartText | null;
  onEdit?: (what: ChartText) => void;
  onEditDone?: (what: ChartText, text: string | null) => void;
  /** 圖例第 i 項能不能改（名稱在表格的標題格才能改） */
  legendEditable?: (i: number) => boolean;
}) {
  const { chart: ch0 } = props;
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [legendXY, setLegendXY] = useState<{ x: number; y: number } | null>(null);
  const ch = legendXY ? { ...ch0, legendXY } : ch0;
  const w = size?.w ?? ch.w;
  const h = size?.h ?? ch.h;
  const data = useMemo(() => (props.table ? chartData(ch0, props.table, props.calc) : null), [ch0, props.table, props.calc]);
  const zoom = useSheetZoom();
  const root = useRef<HTMLDivElement>(null);
  const part = props.selected && !props.editingData ? (props.part ?? null) : null;
  const editing = props.selected ? (props.editing ?? null) : null;

  /** 畫面上的位置 → 圖表裡的座標（畫布有縮放、白板也有縮放：用量到的比例） */
  const local = () => {
    const el = root.current!;
    const rr = el.getBoundingClientRect();
    const k = rr.width / (el.offsetWidth || 1) || 1;
    return { k, box: (r: DOMRect): Box => ({ x: (r.left - rr.left) / k, y: (r.top - rr.top) / k, w: r.width / k, h: r.height / k }) };
  };

  // 選了的部分：畫框（數列一個元素一個框，包在別的框裡的不畫；其他的部分合成一個框）
  const [boxes, setBoxes] = useState<Box[]>([]);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !part || editing) return setBoxes((b) => (b.length ? [] : b));
    const { box } = local();
    // 圖例量裡面的字（排在上下、右邊時圖例本身比字寬）
    const els = [...el.querySelectorAll(part === "legend" ? ".sc-legend > span" : `[data-part="${part}"]`)];
    // 數列畫在裁切範圍裡：超出圖的部分（座標軸設了最大值）不算
    const svg = el.querySelector(".sc-plot");
    const lim = svg ? box(svg.getBoundingClientRect()) : null;
    const clip = (b: Box): Box => {
      if (!lim || partSeries(part) === null) return b;
      const x0 = Math.max(b.x, lim.x);
      const y0 = Math.max(b.y, lim.y);
      return { x: x0, y: y0, w: Math.min(b.x + b.w, lim.x + lim.w) - x0, h: Math.min(b.y + b.h, lim.y + lim.h) - y0 };
    };
    let out = els.map((x) => clip(box(x.getBoundingClientRect()))).filter((b) => b.w >= 0 && b.h >= 0 && b.w + b.h > 0);
    if (partSeries(part) !== null) out = out.filter((b, i) => !out.some((o, j) => j !== i && o.x <= b.x && o.y <= b.y && o.x + o.w >= b.x + b.w && o.y + o.h >= b.y + b.h && (j < i || o.w * o.h > b.w * b.h)));
    else if (out.length) {
      const x0 = Math.min(...out.map((b) => b.x));
      const y0 = Math.min(...out.map((b) => b.y));
      const x1 = Math.max(...out.map((b) => b.x + b.w));
      const y1 = Math.max(...out.map((b) => b.y + b.h));
      out = [{ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }];
    }
    const next = out.map((b) => ({ x: Math.round(b.x - 2), y: Math.round(b.y - 2), w: Math.round(b.w + 4), h: Math.round(b.h + 4) }));
    setBoxes((b) => (JSON.stringify(b) === JSON.stringify(next) ? b : next));
  });

  // 改字：輸入框疊在原本的字上（還沒有標題時先畫一個空的標題列）
  const [editAt, setEditAt] = useState<{ what: ChartText; box: Box; text: string } | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !editing) return setEditAt(null);
    const target = editing.startsWith("legend") ? el.querySelector(`[data-legend="${editing.slice(6)}"]`) : el.querySelector(`[data-part="${editing}"]`);
    if (!target) return setEditAt(null);
    const b = local().box(target.getBoundingClientRect());
    setEditAt({ what: editing, box: b, text: editing === "title" ? ch0.title : (target.textContent ?? "") });
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const resize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let out = { w: ch.w, h: ch.h };
    const move = (ev: PointerEvent) => {
      if (!ev.buttons) return up();
      out = { w: Math.max(200, Math.round(ch.w + (ev.clientX - x0) / zoom)), h: Math.max(150, Math.round(ch.h + (ev.clientY - y0) / zoom)) };
      if (props.snapSize) {
        const sn = props.snapSize(out.w, out.h, ev.altKey);
        out = { w: Math.round(sn.w), h: Math.round(sn.h) };
      }
      setSize(out);
    };
    const up = () => {
      setSize(null);
      props.onResizeEnd?.();
      if (out.w !== ch.w || out.h !== ch.h) props.onResize(out.w, out.h);
    };
    trackPointer(move, up, { cancel: true });
  };

  /** 拖圖例：放到圖裡任何地方（相對於圖的左上角，不超出圖） */
  const legendDown = (e: React.PointerEvent) => {
    const lg = root.current?.querySelector<HTMLElement>(".sc-legend");
    const host = lg?.parentElement;
    if (!lg || !host) return props.onPart?.("legend");
    e.preventDefault();
    e.stopPropagation();
    const { k, box } = local();
    // 圖例的字的範圍（排在上下時圖例本身是整個寬度）
    const items = [...lg.children].map((c) => box(c.getBoundingClientRect()));
    const hb = box(host.getBoundingClientRect());
    const sx = Math.min(...items.map((b) => b.x)) - hb.x;
    const sy = Math.min(...items.map((b) => b.y)) - hb.y;
    const lw = Math.max(...items.map((b) => b.x + b.w)) - hb.x - sx;
    const lh = Math.max(...items.map((b) => b.y + b.h)) - hb.y - sy;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let last: { x: number; y: number } | null = null;
    const clamp = (v: number, hi: number) => Math.round(Math.max(0, Math.min(Math.max(0, hi), v)));
    const move = (ev: PointerEvent) => {
      if (!ev.buttons) return up();
      const dx = (ev.clientX - x0) / k;
      const dy = (ev.clientY - y0) / k;
      if (!last && Math.hypot(dx, dy) < 3) return;
      last = { x: clamp(sx + dx, hb.w - lw), y: clamp(sy + dy, hb.h - lh) };
      setLegendXY(last);
    };
    const up = () => {
      setLegendXY(null);
      if (last) props.onPatch?.({ legendXY: last });
      props.onPart?.("legend");
    };
    trackPointer(move, up, { cancel: true });
  };

  /** 按到哪一部分（圖表已經選了才算） */
  const partAt = (t: EventTarget) => {
    const el = (t as Element).closest?.("[data-part]");
    const raw = el && root.current?.contains(el) ? el.getAttribute("data-part") : null;
    return props.selected && !props.editingData && isChartPart(raw) ? raw : null;
  };
  const down = (e: React.PointerEvent) => {
    if (editing && (e.target as Element).closest(".sc-edit")) return;
    const p = partAt(e.target);
    if (p === "legend" && e.button === 0 && props.onPatch) return legendDown(e);
    props.onDown(e, p);
  };
  const dbl = (e: React.MouseEvent) => {
    if (!props.selected || props.editingData || !props.onEdit) return;
    const lg = (e.target as Element).closest?.("[data-legend]");
    if (lg) {
      const i = Number(lg.getAttribute("data-legend"));
      if (props.legendEditable?.(i)) props.onEdit(`legend${i}`);
      return;
    }
    const p = partAt(e.target);
    if (p === "title" || p === "xtitle" || p === "ytitle") props.onEdit(p);
  };

  const showTitle = !!ch.title || editing === "title";
  return (
    <div
      ref={root}
      className={`sc-chart${props.selected ? " on" : ""}${part ? " part" : ""}${props.editingData ? " refs" : ""}${chartBgClass(ch)}`}
      style={{ left: ch.x, top: ch.y, width: w, height: h }}
      onPointerDown={down}
      onDragStart={(e) => e.preventDefault()}
      onDoubleClick={dbl}
    >
      {showTitle && (
        <div className="sc-chart-title">
          <span data-part="title">{ch.title}</span>
        </div>
      )}
      {!data ? (
        <div className="sc-chart-empty">The table for this chart was deleted.</div>
      ) : !data.series.length || !data.categories.length ? (
        <div className="sc-chart-empty">No numbers to chart in this range.</div>
      ) : (
        <Plot data={data} chart={ch} w={w} h={h - (showTitle ? 30 : 8)} />
      )}
      {boxes.map((b, i) => (
        <span key={i} className="sc-part-box" style={{ left: b.x, top: b.y, width: b.w, height: b.h }} />
      ))}
      {editing && editAt?.what === editing && props.onEditDone && <EditText key={editing} what={editing} at={editAt} chartW={w} onDone={(t) => props.onEditDone!(editing, t)} />}
      {props.selected && !props.editingData && <span className="sc-chart-rs" onPointerDown={resize} />}
      {props.selected && !props.editingData && !part && props.onEditData && props.table && (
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

/** 疊在字上的輸入框：Enter 或離開＝改好、Esc＝取消；按鍵不傳給畫布 */
function EditText(props: { what: ChartText; at: { box: Box; text: string }; chartW: number; onDone: (text: string | null) => void }) {
  const done = useRef(false);
  // 拿掉時 ref 已經是 null：打的字另外記著
  const value = useRef(props.at.text);
  const onDone = useRef(props.onDone);
  onDone.current = props.onDone;
  const finish = (t: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone.current(t);
  };
  // 點到圖表外面時圖表先取消選取、輸入框直接拿掉（收不到 blur）：拿掉時也算改好。
  // 等一下再確認真的拿掉了（開發中 StrictMode 會先假裝拿掉一次、馬上放回來）
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      setTimeout(() => !alive.current && !done.current && finish(value.current));
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const { box } = props.at;
  const kind = props.what === "title" ? "title" : props.what.startsWith("legend") ? "legend" : "axis";
  const wMin = kind === "title" ? 160 : 110;
  const width = Math.min(props.chartW - 8, Math.max(wMin, box.w + 24));
  // 放在字的中間，但不超出圖表（左邊直寫的軸名稱）
  const left = Math.max(4, Math.min(props.chartW - width - 4, box.x + box.w / 2 - width / 2));
  return (
    <input
      className={`sc-edit ${kind}`}
      style={{ left, top: box.y + box.h / 2, width }}
      defaultValue={props.at.text}
      aria-label={kind === "title" ? "Chart title" : kind === "legend" ? "Series name" : "Axis name"}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => (value.current = e.currentTarget.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          finish(e.currentTarget.value);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        }
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

export type PlotLook = Pick<
  Chart,
  | "type" | "legend" | "legendAt" | "palette" | "grid" | "labels" | "yMin" | "yMax" | "fill" | "corners" | "gap" | "points" | "smooth"
  | "yTitle" | "xTitle" | "yLabels" | "xLabels" | "yLine" | "xLine" | "yMinor" | "xGrid" | "ySteps" | "yFmt" | "yDec" | "xAngle" | "xMin" | "xMax"
  | "yLog" | "yTicks" | "xTicks" | "colors" | "legendXY"
>;

/**
 * 一張圖表的圖（SVG＋圖例）：Excel 的畫布、白板的表格、文件裡嵌入的圖表都用它。
 * `mini`：樣式清單的縮圖（沒有刻度、標籤、圖例，邊界很小）。背景（`Chart.bg`）由外框的 class 決定（`chartBgClass`）。
 * 圖上的每一部分是自己的元素、標 `data-part`（`chart.ts` 的 `ChartPart`：軸、軸的名稱、圖例、數列、數值標籤），Excel 畫布上的 `ChartView` 靠它分別選取、修改；
 * 圖例每一項標 `data-legend`（第幾項）。
 */
export function Plot(props: { data: ChartData; chart: PlotLook; w: number; h: number; mini?: boolean }) {
  const { data, chart: ch, w, mini } = props;
  const kind = baseKind(ch.type);
  const round = isRound(ch.type);
  const stacked = isStacked(ch.type);
  const color = (i: number) => seriesColor(ch, i);
  const labels = mini ? "none" : labelsOf(ch);
  const st = data.style;
  const scatter = kind === "scatter" ? scatterOf(data) : null;
  // 圖例拖到圖裡（`legendXY`）：不佔位置，疊在圖上
  const free = !!(ch.legend && !mini && ch.legendXY);
  const legendAt = ch.legend && !mini && !free ? (ch.legendAt ?? "bottom") : null;
  const names = round ? data.categories : (scatter?.series ?? data.series).map((s) => s.name);
  const legendW = legendAt === "right" ? Math.round(Math.min(160, Math.max(80, w * 0.28))) : 0;
  const pw0 = w - legendW;
  const h = Math.max(mini ? 10 : 60, props.h - (legendAt === "top" || legendAt === "bottom" ? 24 : 0));
  // clipPath、漸層的 id：useId 的字元在 url() 裡不一定合法，只留英數字
  const clip = `scc${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const fill = ch.fill ?? "solid";
  const grad = (i: number) => `${clip}g${i}`;
  /** 填色：實心、外框（淡色＋邊線）、漸層 */
  const paint = (i: number): React.SVGProps<SVGPathElement> =>
    fill === "gradient" ? { fill: `url(#${grad(i)})` } : fill === "outline" ? { fill: color(i), fillOpacity: 0.25, stroke: color(i), strokeWidth: 1.5 } : { fill: color(i) };
  /** 漸層：外端淡、基準線那端深（橫條是左深右淡） */
  const gradients = (across: boolean) =>
    fill === "gradient" &&
    names.map((_n, i) => (
      <linearGradient key={i} id={grad(i)} x1={across ? 0 : 0} y1={across ? 0 : 1} x2={across ? 1 : 0} y2={0}>
        <stop offset="0" stopColor={color(i)} />
        <stop offset="1" stopColor={color(i)} stopOpacity={0.55} />
      </linearGradient>
    ));
  const lineKey = kind === "line" || kind === "scatter";

  const legend = (legendAt || free) && (
    <div
      className={`sc-legend${free ? ` free${ch.legendAt === "right" ? " col" : ""}` : ""}`}
      data-part="legend"
      style={free ? { left: ch.legendXY!.x, top: ch.legendXY!.y } : legendAt === "right" ? { width: legendW } : undefined}
    >
      {names.map((n, i) => (
        <span key={i} data-legend={i}>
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
      {(legendAt === "bottom" || legendAt === "right" || free) && legend}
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
              <g key={i} data-part={`s${i}`}>
                <path d={d} fillRule="evenodd" stroke="var(--sv-chart-bg)" strokeWidth={mini ? 1 : 1.5} {...paint(i)}>
                  <title>{`${data.categories[i]}: ${valueText(v, st)} (${pct})`}</title>
                </path>
                {labels !== "none" && v / total > 0.06 && (
                  <text data-part="labels" x={cx + lr * Math.cos(mid)} y={cy + lr * Math.sin(mid)} className={`sc-pie-label${fill === "outline" ? " on-light" : ""}`}>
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
      <text key={key} data-part="x" x={x} y={y - 6} className="sc-axis" textAnchor="end" transform={`rotate(-${angle} ${x} ${y - 6})`}>
        {text}
      </text>
    ) : (
      <text key={key} data-part="x" x={x} y={y} className="sc-axis" textAnchor="middle">
        {text}
      </text>
    );
  /** 軸的名稱：左邊的直寫、下面的置中（`swap`：橫條圖，左邊是類別軸 `x`、下面是數值軸 `y`） */
  const axisTitles = (swap: boolean, left: number, pw: number, ph: number, labels: number) => {
    const leftTitle = swap ? ch.xTitle : ch.yTitle;
    const bottomTitle = swap ? ch.yTitle : ch.xTitle;
    return (
    !mini && (
      <>
        {leftTitle && (
          <text data-part={swap ? "xtitle" : "ytitle"} className="sc-axis-title" transform="rotate(-90)" x={-(top + ph / 2)} y={13} textAnchor="middle">
            {leftTitle}
          </text>
        )}
        {bottomTitle && (
          <text data-part={swap ? "ytitle" : "xtitle"} className="sc-axis-title" x={left + pw / 2} y={top + ph + labels + 13} textAnchor="middle">
            {bottomTitle}
          </text>
        )}
      </>
    )
    );
  };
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
  const tickMarks = (kind: TickMark | undefined, ats: number[], base: number, upright: boolean, key: "tx" | "ty") => {
    if (mini || !kind || kind === "none") return null;
    const [a, b] = kind === "out" ? [0, 5] : kind === "in" ? [-5, 0] : [-4, 4];
    const d = upright ? -1 : 1;
    return <g data-part={key === "tx" ? "x" : "y"}>{ats.map((p, i) =>
      upright ? (
        <line key={`${key}${i}`} x1={base + d * a} x2={base + d * b} y1={p} y2={p} className="sc-tick" />
      ) : (
        <line key={`${key}${i}`} x1={p} x2={p} y1={base + d * a} y2={base + d * b} className="sc-tick" />
      ),
    )}</g>;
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
              <text data-part="y" x={left - 6 - yPad} y={Y(t) + 4} className="sc-axis" textAnchor="end">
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
        {xLine && <line data-part="x" x1={left} x2={left + pw} y1={top + ph} y2={top + ph} className="sc-zero" />}
        {yLine && <line data-part="y" x1={left} x2={left} y1={top} y2={top + ph} className="sc-zero" />}
        {tickMarks(ch.yTicks, yAxis.ticks.map(Y), left, true, "ty")}
        {tickMarks(ch.xTicks, xAxis.ticks.map(X), top + ph, false, "tx")}
        {axisTitles(false, left, pw, ph, labelH(xTexts, xLab, angle) + xPad)}
        <g clipPath={`url(#${clip})`}>
          {scatter.series.map((s, si) => (
            <g key={si} data-part={`s${si}`}>
            {s.values.map((v, i) => {
              const x = xs[i];
              if (v === null || x === null || x === undefined) return null;
              return (
                <g key={`${si}-${i}`}>
                  <circle cx={X(x)} cy={Y(v)} r={mini ? 2 : 4} fill={color(si)} fillOpacity={fill === "outline" ? 0.25 : 0.85} stroke={fill === "outline" ? color(si) : undefined} strokeWidth={1.5}>
                    <title>{`${s.name}: (${shortNumber(x)}, ${valueText(v, st)})`}</title>
                  </circle>
                  {labels !== "none" && (
                    <text data-part="labels" x={X(x)} y={Y(v) - 8} className="sc-val" textAnchor="middle">
                      {valueText(v, st)}
                    </text>
                  )}
                </g>
              );
            })}
            </g>
          ))}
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
          <path key={`${si}-${i}`} data-part={`s${si}`} d={d} {...paint(si)}>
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
              <text key={`t${si}-${i}`} data-part="labels" x={lo + len / 2} y={top + off + bw / 2 + 4} className={`sc-val in${fill === "outline" ? " on-light" : ""}`} textAnchor="middle">
                {t}
              </text>
            ) : (
              <text key={`t${si}-${i}`} data-part="labels" x={left + off + bw / 2} y={lo + len / 2 + 4} className={`sc-val in${fill === "outline" ? " on-light" : ""}`} textAnchor="middle">
                {t}
              </text>
            ),
          );
        } else
          texts.push(
            horizontal ? (
              <text key={`t${si}-${i}`} data-part="labels" x={v >= 0 ? pb + 4 : pb - 4} y={top + off + bw / 2 + 4} className="sc-val" textAnchor={v >= 0 ? "start" : "end"}>
                {t}
              </text>
            ) : (
              <text key={`t${si}-${i}`} data-part="labels" x={left + off + bw / 2} y={v >= 0 ? pb - 4 : pb + 12} className="sc-val" textAnchor="middle">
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
          <g key={si} data-part={`s${si}`}>
            <path d={linePath(hi) + back + "Z"} fill={areaFill(si)} opacity={areaOpacity} />
            <path d={linePath(hi)} fill="none" stroke={color(si)} strokeWidth={mini ? 1 : 1.5} strokeLinejoin="round" />
            {dots(si, hi, s)}
          </g>,
        );
        if (labels !== "none")
          s.values.forEach((v, i) => {
            if (!v || !inRange(ranges[si][i][1])) return;
            texts.push(
              <text key={`t${si}-${i}`} data-part="labels" x={x(i)} y={hi[i][1] - 5} className="sc-val" textAnchor="middle">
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
        <g key={si} data-part={`s${si}`}>
          {segs
            .filter((g) => g.length)
            .map((g, gi) => (
              <g key={gi}>
                {kind === "area" && <path d={`M${g[0][0]},${zero}` + linePath(g).replace(/^M/, "L") + `L${g[g.length - 1][0]},${zero}Z`} fill={areaFill(si)} opacity={areaOpacity} />}
                <path d={linePath(g)} fill="none" stroke={color(si)} strokeWidth={mini ? 1.2 : 2} strokeLinejoin="round" strokeLinecap="round" />
                {/* 線很細：一條看不見的粗線讓它好點 */}
                {!mini && <path d={linePath(g)} className="sc-hit" />}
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
            <text key={`t${si}-${i}`} data-part="labels" x={p[0]} y={p[1] - 7} className="sc-val" textAnchor="middle">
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
              <text data-part="y" x={at(t)} y={top + ph + 15 + bottomPad} className="sc-axis" textAnchor="middle">
                {valTexts[ti]}
              </text>
            )}
          </g>
        ) : (
          <g key={t}>
            {grid && <line x1={left} x2={left + pw} y1={at(t)} y2={at(t)} className="sc-grid" />}
            {yLab && (
              <text data-part="y" x={left - 6 - leftPad} y={at(t) + 4} className="sc-axis" textAnchor="end">
                {valTexts[ti]}
              </text>
            )}
          </g>
        ),
      )}
      {xLab &&
        catTexts.map((c, i) =>
          i % every ? null : horizontal ? (
            <text key={i} data-part="x" x={left - 6 - leftPad} y={top + band * (i + 0.5) + 4} className="sc-axis" textAnchor="end">
              {c}
            </text>
          ) : (
            bottomLabel(i, left + band * (i + 0.5), top + ph + 16 + bottomPad, c, angle)
          ),
        )}
      <g clipPath={`url(#${clip})`}>{marks}</g>
      {xLine && (horizontal ? <line data-part="x" x1={zero} x2={zero} y1={top} y2={top + ph} className="sc-zero" /> : <line data-part="x" x1={left} x2={left + pw} y1={zero} y2={zero} className="sc-zero" />)}
      {yLine && (horizontal ? <line data-part="y" x1={left} x2={left + pw} y1={top + ph} y2={top + ph} className="sc-zero" /> : <line data-part="y" x1={left} x2={left} y1={top} y2={top + ph} className="sc-zero" />)}
      {/* 刻度記號：數值軸在每個刻度、類別軸在類別之間（像 Excel） */}
      {tickMarks(ch.yTicks, ticks.map(at), horizontal ? top + ph : left, !horizontal, "ty")}
      {tickMarks(ch.xTicks, Array.from({ length: n + 1 }, (_x, i) => (horizontal ? top : left) + band * i), horizontal ? left : top + ph, horizontal, "tx")}
      {axisTitles(horizontal, left, pw, ph, (horizontal ? labelH(valTexts, yLab, 0) : labelH(catTexts, xLab, angle)) + bottomPad)}
      {texts}
    </svg>,
  );
}

/** 圖表外框的背景 class（`Chart.bg`）：Excel 畫布的 `.sc-chart`、文件嵌入的外框、樣式縮圖都加 */
export const chartBgClass = (ch: Pick<Chart, "bg">) => (ch.bg && ch.bg !== "card" ? ` bg-${ch.bg}` : "");
