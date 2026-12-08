import type { ReactNode } from "react";
import type { BarMenu } from "../desk/TableStyleBar";
import { Field, Section, Seg, SegBtn } from "../desk/DocChrome";
import { NumField } from "../ui/NumField";
import { TrashIcon } from "../editor/icons";
import { CustomColor } from "../editor/ColorPicker";
import { axisName, axisRoles, baseKind, CHART_GROUPS, CHART_LABEL, CHART_PALETTES, CHART_STYLES, chartColors, chartRange, isRound, isStacked, labelsOf, lookPatch, partSeries, plotBy, seriesColor, styleOf, withSeriesColor, xGridOf, yLineOf, type ChartData, type ChartPart } from "./chart";
import { chartBgClass, Plot } from "./ChartView";
import { cellName, colIndex } from "./formula";
import { AXIS_ANGLES, AXIS_FMTS, TICK_MARKS, CHART_BGS, CHART_FILLS, CHART_PALETTE_NAMES, LEGEND_AT, type Chart, type ChartBg, type ChartFill, type ChartLabels, type ChartPalette, type LegendAt, type Table, type AxisFmt, type TickMark } from "./model";

/**
 * 圖表的樣式列（參考 Numbers 的圖表格式）：種類、配色、數值標籤、圖例、格線、數列、數值軸、標題——
 * 能放在樣式列上的都在樣式列上（一層的清單或一小塊設定），面板（`ChartOptions`）只放資料範圍與刪除，
 * 樣式列太窄藏起來的（`bar-opt1`／`bar-opt2`）在面板裡標 `bar-dup1`／`bar-dup2`。
 */

type Patch = Partial<Omit<Chart, "id">>;

const LEGEND_LABEL: Record<LegendAt, string> = { top: "Top", bottom: "Bottom", right: "Right" };
const LABELS_LABEL: Record<ChartLabels, string> = { none: "None", value: "Values", percent: "Percentages" };

/** 配色的小色塊 */
function Swatches(props: { palette?: ChartPalette; n?: number }) {
  return (
    <span className="sv-chart-colors">
      {CHART_PALETTES[props.palette ?? "default"].colors.slice(0, props.n ?? 5).map((c) => (
        <i key={c} style={{ background: c }} />
      ))}
    </span>
  );
}

/** 配色清單：一列一種（名稱＋色塊） */
function PaletteList(props: { ch: Chart; onPatch: (p: Patch) => void }) {
  const cur = props.ch.palette ?? "default";
  return (
    <div className="sv-fmt-rows" role="radiogroup" aria-label="Chart colors">
      {CHART_PALETTE_NAMES.map((k) => (
        <button key={k} role="radio" aria-checked={cur === k} className={cur === k ? "on" : undefined} onClick={() => props.onPatch({ palette: k === "default" ? undefined : k, colors: undefined })}>
          <span className="mmb-check">{cur === k ? "✓" : ""}</span>
          <span className="label">{CHART_PALETTES[k].label}</span>
          <span className="hint">
            <Swatches palette={k} n={6} />
          </span>
        </button>
      ))}
    </div>
  );
}

/** 標題：打字，離開或 Enter 時存（空的＝沒有標題） */
function TitleField(props: { ch: Chart; onPatch: (p: Patch) => void; className?: string }) {
  return (
    <input
      className={`dc-input${props.className ? ` ${props.className}` : ""}`}
      defaultValue={props.ch.title}
      key={props.ch.id + props.ch.title}
      placeholder="No title"
      aria-label="Chart title"
      onBlur={(e) => e.target.value !== props.ch.title && props.onPatch({ title: e.target.value })}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.currentTarget.value = props.ch.title;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** 座標軸的名稱（清空＝不畫；像 Numbers 的 Axis Name） */
function AxisName(props: { value: string | undefined; label: string; onSet: (v: string | undefined) => void }) {
  const cur = props.value ?? "";
  return (
    <Field label="Name">
      <input
        className="dc-input"
        defaultValue={cur}
        key={cur}
        placeholder="None"
        aria-label={props.label}
        onBlur={(e) => e.target.value.trim() !== cur && props.onSet(e.target.value.trim() || undefined)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            e.currentTarget.value = cur;
            e.currentTarget.blur();
          }
        }}
      />
    </Field>
  );
}

const Check = (props: { label: string; title?: string; on: boolean; onSet: (v: boolean) => void }) => (
  <label className="dc-check" title={props.title}>
    <input type="checkbox" checked={props.on} onChange={(e) => props.onSet(e.target.checked)} /> {props.label}
  </label>
);

/** 格式按鈕：短的字放得進面板，全名在 title */
const TICK_LABEL: Record<TickMark, string> = { none: "None", out: "Out", in: "In", cross: "Cross" };
const TICK_TITLE: Record<TickMark, string> = { none: "No tick marks", out: "Outside the axis", in: "Inside the axis", cross: "Across the axis" };

/** 刻度記號（Numbers 的 Tick Marks）：None、Out、In、Cross */
function TickField(props: { value: TickMark | undefined; onSet: (v: TickMark | undefined) => void }) {
  return (
    <Field label="Tick marks">
      <Seg label="Tick marks">
        {TICK_MARKS.map((k) => (
          <SegBtn key={k} title={TICK_TITLE[k]} on={(props.value ?? "none") === k} onClick={() => props.onSet(k === "none" ? undefined : k)}>
            {TICK_LABEL[k]}
          </SegBtn>
        ))}
      </Seg>
    </Field>
  );
}

const AXIS_FMT_LABEL: Record<"auto" | AxisFmt, string> = { auto: "Auto", number: "123", currency: "$", percent: "%", scientific: "1E3" };
const AXIS_FMT_TITLE: Record<"auto" | AxisFmt, string> = { auto: "Same as the cells", number: "Number", currency: "Currency", percent: "Percentage", scientific: "Scientific" };

/**
 * 一條座標軸的設定（參考 Numbers 格式面板的 Axis：Value／Category）：
 * `value` 數值軸（名稱、刻度文字、格式與小數、最小最大、分幾格、主要與次要格線、軸線）；
 * `category` 類別軸（名稱、標籤、標籤角度、格線、軸線）；`xvalue` 散佈圖的 x 軸（類別軸的設定＋最小最大）。
 */
export function AxisFields(props: { ch: Chart; onPatch: (p: Patch) => void; role: "value" | "category" | "xvalue" }) {
  const { ch, onPatch, role } = props;
  const scatter = baseKind(ch.type) === "scatter";
  const stacked = isStacked(ch.type);
  if (role === "value")
    return (
      <div className="sv-axis">
        <AxisName value={ch.yTitle} label="Value axis name" onSet={(v) => onPatch({ yTitle: v })} />
        <Check label="Value labels" title="Numbers next to the axis" on={ch.yLabels !== false} onSet={(v) => onPatch({ yLabels: v ? undefined : false })} />
        <hr className="sv-axis-sep" />
        <Field label="Format">
          <Seg label="Value label format">
            {(["auto", ...AXIS_FMTS] as const).map((k) => (
              <SegBtn key={k} title={AXIS_FMT_TITLE[k]} on={(ch.yFmt ?? "auto") === k} onClick={() => onPatch({ yFmt: k === "auto" ? undefined : k })}>
                {AXIS_FMT_LABEL[k]}
              </SegBtn>
            ))}
          </Seg>
        </Field>
        <Field label="Scale">
          <Seg label="Axis scale">
            <SegBtn title="Equal distance for equal differences" on={!ch.yLog || stacked} onClick={() => onPatch({ yLog: undefined })}>
              Linear
            </SegBtn>
            <SegBtn
              title={stacked ? "Stacked charts can't use a logarithmic scale" : "Each gridline is ten times the one below (1, 10, 100…) · zero and negative values can't be shown"}
              on={!!ch.yLog && !stacked}
              disabled={stacked}
              onClick={() => onPatch({ yLog: true })}
            >
              Log
            </SegBtn>
          </Seg>
        </Field>
        <NumField label="Decimals" title="Decimal places on the axis (empty is automatic)" value={ch.yDec} placeholder="Auto" empty min={0} max={6} digits={0} onSet={(v) => onPatch({ yDec: v })} />
        <hr className="sv-axis-sep" />
        <NumField label="Minimum" title="Smallest value on the value axis (empty is automatic)" value={ch.yMin} placeholder="Auto" empty onSet={(v) => onPatch({ yMin: v })} />
        <NumField label="Maximum" title="Largest value on the value axis (empty is automatic)" value={ch.yMax} placeholder="Auto" empty onSet={(v) => onPatch({ yMax: v })} />
        {!(ch.yLog && !stacked) && (
          <NumField label="Steps" title="How many equal steps between the minimum and maximum (empty is automatic)" value={ch.ySteps} placeholder="Auto" empty min={1} max={20} digits={0} onSet={(v) => onPatch({ ySteps: v })} />
        )}
        <hr className="sv-axis-sep" />
        <Check label="Major gridlines" on={ch.grid !== false} onSet={(v) => onPatch({ grid: v ? undefined : false })} />
        <Check label="Minor gridlines" title="A fainter line between each pair of major gridlines" on={!!ch.yMinor} onSet={(v) => onPatch({ yMinor: v || undefined })} />
        <Check label="Axis line" on={yLineOf(ch)} onSet={(v) => onPatch({ yLine: v === scatter ? undefined : v })} />
        <TickField value={ch.yTicks} onSet={(v) => onPatch({ yTicks: v })} />
      </div>
    );
  const angled = role === "xvalue" || baseKind(ch.type) !== "bar";
  return (
    <div className="sv-axis">
      <AxisName value={ch.xTitle} label={role === "xvalue" ? "X axis name" : "Category axis name"} onSet={(v) => onPatch({ xTitle: v })} />
      <Check label={role === "xvalue" ? "Value labels" : "Category labels"} on={ch.xLabels !== false} onSet={(v) => onPatch({ xLabels: v ? undefined : false })} />
      {angled && (
        <Field label="Label angle">
          <Seg label="Label angle">
            {AXIS_ANGLES.map((a) => (
              <SegBtn key={a} title={a === 0 ? "Horizontal" : a === 45 ? "Diagonal" : "Vertical"} on={(ch.xAngle ?? 0) === a} onClick={() => onPatch({ xAngle: a || undefined })}>
                {a === 0 ? "Horizontal" : a === 45 ? "45°" : "90°"}
              </SegBtn>
            ))}
          </Seg>
        </Field>
      )}
      {role === "xvalue" && (
        <>
          <NumField label="Minimum" title="Smallest x value (empty is automatic)" value={ch.xMin} placeholder="Auto" empty onSet={(v) => onPatch({ xMin: v })} />
          <NumField label="Maximum" title="Largest x value (empty is automatic)" value={ch.xMax} placeholder="Auto" empty onSet={(v) => onPatch({ xMax: v })} />
        </>
      )}
      <hr className="sv-axis-sep" />
      <Check label="Gridlines" on={xGridOf(ch)} onSet={(v) => onPatch({ xGrid: v === (scatter && ch.grid !== false) ? undefined : v })} />
      <Check label="Axis line" on={ch.xLine !== false} onSet={(v) => onPatch({ xLine: v ? undefined : false })} />
      <TickField value={ch.xTicks} onSet={(v) => onPatch({ xTicks: v })} />
    </div>
  );
}

const FILL_LABEL: Record<ChartFill, string> = { solid: "Solid", outline: "Outline", gradient: "Gradient" };
const BG_LABEL: Record<ChartBg, string> = { card: "Card", none: "None", dark: "Dark" };
const hasBars = (ch: Chart) => baseKind(ch.type) === "column" || baseKind(ch.type) === "bar";
const hasLines = (ch: Chart) => ["line", "area", "scatter"].includes(baseKind(ch.type));

/**
 * 樣式清單（像 Excel 的 Chart Styles、Numbers 的圖表樣式）：用這張圖表自己的資料畫每個樣式的縮圖，
 * 點了換掉一整組外觀（`lookPatch`）；下面是填色與背景（一按就換，不用進樣式）。
 */
function StyleGallery(props: { ch: Chart; data: ChartData | null; onPatch: (p: Patch) => void }) {
  const { ch, data, onPatch } = props;
  const cur = styleOf(ch);
  return (
    <div>
      <div className="sv-chart-styles" role="radiogroup" aria-label="Chart styles">
        {CHART_STYLES.map((st) => {
          const look = { ...ch, ...lookPatch(st.look) };
          return (
            <button key={st.id} role="radio" aria-checked={cur === st.id} className={`sv-cs${cur === st.id ? " on" : ""}`} title={st.label} onClick={() => onPatch(lookPatch(st.look))}>
              <span className={`sv-cs-thumb${chartBgClass(look)}`}>{data && data.series.length > 0 && data.categories.length > 0 && <Plot data={data} chart={look} w={84} h={56} mini />}</span>
              {st.label}
            </button>
          );
        })}
      </div>
      <div className="sv-chart-look">
        <Field label="Fill">
          <Seg label="Fill">
            {CHART_FILLS.map((k) => (
              <SegBtn key={k} title={FILL_LABEL[k]} on={(ch.fill ?? "solid") === k} onClick={() => onPatch({ fill: k === "solid" ? undefined : k })}>
                {FILL_LABEL[k]}
              </SegBtn>
            ))}
          </Seg>
        </Field>
        <Field label="Background">
          <Seg label="Background">
            {CHART_BGS.map((k) => (
              <SegBtn key={k} title={BG_LABEL[k]} on={(ch.bg ?? "card") === k} onClick={() => onPatch({ bg: k === "card" ? undefined : k })}>
                {BG_LABEL[k]}
              </SegBtn>
            ))}
          </Seg>
        </Field>
      </div>
    </div>
  );
}

/** 長條：外端圓角、間距（像 Numbers 的 Rounded Corners、Excel 的 Gap Width） */
function BarFields(props: { ch: Chart; onPatch: (p: Patch) => void }) {
  const { ch } = props;
  return (
    <>
      <NumField label="Rounded corners" title="How round the outer end of each bar is (0–100%)" value={ch.corners ?? 0} unit="%" min={0} max={100} digits={0} onSet={(v) => props.onPatch({ corners: v || undefined })} />
      <NumField label="Gap" title="Space between bars, as a percent of a bar's width" value={ch.gap ?? 60} unit="%" min={0} max={500} digits={0} onSet={(v) => props.onPatch({ gap: v === undefined || v === 60 ? undefined : v })} />
    </>
  );
}

/** 折線：資料點、平滑曲線 */
function LineFields(props: { ch: Chart; onPatch: (p: Patch) => void }) {
  const { ch } = props;
  return (
    <>
      <label className="dc-check">
        <input type="checkbox" checked={ch.points !== false} onChange={(e) => props.onPatch({ points: e.target.checked ? undefined : false })} /> Data points
      </label>
      {baseKind(ch.type) !== "scatter" && (
        <label className="dc-check">
          <input type="checkbox" checked={!!ch.smooth} onChange={(e) => props.onPatch({ smooth: e.target.checked || undefined })} /> Smooth lines
        </label>
      )}
    </>
  );
}

/** 樣式列上「X Axis」「Y Axis」的說明（橫條圖的數值軸在下面） */
const ROLE_TITLE = { value: "Values", category: "Categories", xvalue: "X values" } as const;

/** 樣式列上圖表的設定（`typeIcon` 是種類按鈕前面的圖示） */
export function chartBarMenus(p: { ch: Chart; data: ChartData | null; onPatch: (patch: Patch) => void; typeIcon: ReactNode }): BarMenu[] {
  const { ch, onPatch } = p;
  const text = (t: string) => <span className="mmb-text">{t}</span>;
  const round = isRound(ch.type);
  const labels = labelsOf(ch);
  const legendAt = ch.legendAt ?? "bottom";
  const out: BarMenu[] = [
    {
      // 不能叫 "chart"：Chart 面板（`BarPanel`）的 id 是 "chart"，同一個 id 會一起打開
      id: "type",
      icon: (
        <>
          {p.typeIcon}
          {text(CHART_LABEL[ch.type])}
        </>
      ),
      title: "Chart type",
      wide: true,
      items: CHART_GROUPS.map((ty) => ty && { label: CHART_LABEL[ty], on: ch.type === ty, onClick: () => onPatch({ type: ty }) }),
    },
    {
      id: "style",
      icon: text(CHART_STYLES.find((st) => st.id === styleOf(ch))?.label ?? "Style"),
      title: "Chart style",
      wide: true,
      items: [],
      body: <StyleGallery ch={ch} data={p.data} onPatch={onPatch} />,
    },
    {
      id: "palette",
      icon: <Swatches palette={ch.palette} />,
      title: `Colors: ${CHART_PALETTES[ch.palette ?? "default"].label}`,
      wide: true,
      items: [],
      body: <PaletteList ch={ch} onPatch={onPatch} />,
    },
    {
      id: "labels",
      icon: text(labels === "none" ? "No labels" : LABELS_LABEL[labels]),
      title: `Value labels: ${LABELS_LABEL[labels]}`,
      wide: true,
      items: (round ? (["none", "value", "percent"] as const) : (["none", "value"] as const)).map((k) => ({
        label: LABELS_LABEL[k],
        hint: k === "value" ? "1,234" : k === "percent" ? "25%" : undefined,
        on: labels === k,
        // 跟預設一樣的不寫（圓的預設百分比、其他預設不寫）
        onClick: () => onPatch({ labels: k === (round ? "percent" : "none") ? undefined : k }),
      })),
    },
    {
      id: "legend",
      icon: text(ch.legend ? `Legend · ${LEGEND_LABEL[legendAt]}` : "No legend"),
      title: ch.legend ? `Legend: ${LEGEND_LABEL[legendAt]}` : "Legend: none",
      wide: true,
      items: [
        { label: "None", on: !ch.legend, onClick: () => onPatch({ legend: false }) },
        null,
        ...LEGEND_AT.map((k) => ({ label: LEGEND_LABEL[k], on: ch.legend && !ch.legendXY && legendAt === k, onClick: () => onPatch({ legend: true, legendAt: k === "bottom" ? undefined : k, legendXY: undefined }) })),
      ],
    },
  ];
  if (hasBars(ch))
    out.push({
      id: "bars",
      icon: text("Bars"),
      title: `Bars: corners ${ch.corners ?? 0}%, gap ${ch.gap ?? 60}%`,
      wide: true,
      className: "bar-opt1",
      items: [],
      body: (
        <div className="sv-fmt-range">
          <BarFields ch={ch} onPatch={onPatch} />
        </div>
      ),
    });
  if (hasLines(ch))
    out.push({
      id: "lines",
      icon: text(ch.smooth ? "Smooth" : "Lines"),
      title: "Data points and smooth lines",
      wide: true,
      className: "bar-opt1",
      items: [],
      body: (
        <div className="sv-fmt-range">
          <LineFields ch={ch} onPatch={onPatch} />
        </div>
      ),
    });
  if (!round)
    out.push(
      {
        id: "grid",
        icon: text("Grid"),
        title: ch.grid === false ? "Gridlines: off" : "Gridlines: on",
        wide: true,
        className: ch.grid === false ? undefined : "on",
        items: [],
        onClick: () => onPatch({ grid: ch.grid === false ? undefined : false }),
      },
      {
        id: "series",
        icon: text(ch.byRow ? "By row" : "By column"),
        title: ch.byRow ? "Each row is a series" : "Each column is a series",
        wide: true,
        className: "bar-opt1",
        items: [
          { label: "By column", hint: "Each column is a series", on: !ch.byRow, onClick: () => onPatch(plotBy(false)) },
          { label: "By row", hint: "Each row is a series", on: ch.byRow, onClick: () => onPatch(plotBy(true)) },
        ],
      },
      ...(["x", "y"] as const).map((a): BarMenu => {
        const role = axisRoles(ch.type)[a];
        const name = a === "x" ? "X Axis" : "Y Axis";
        return {
          id: `axis-${a}`,
          icon: text(name),
          title: `${name} · ${ROLE_TITLE[role]}`,
          wide: true,
          panel: true,
          className: "bar-opt1",
          items: [],
          body: <AxisFields ch={ch} onPatch={onPatch} role={role} />,
        };
      }),
    );
  out.push({
    id: "title",
    icon: text(ch.title ? "Title" : "No title"),
    title: ch.title ? `Title: ${ch.title}` : "Add a title",
    wide: true,
    className: `bar-opt2${ch.title ? " on" : ""}`,
    items: [],
    body: (
      <div className="sv-fmt-range">
        <TitleField ch={ch} onPatch={onPatch} />
      </div>
    ),
  });
  return out;
}

/** 「A1:C5」→ 範圍（含端點）；不對回傳 null */
export function parseRange(text: string): { r0: number; c0: number; r1: number; c1: number } | null {
  const m = /^\s*\$?([A-Za-z]{1,3})\$?(\d+)\s*(?::\s*\$?([A-Za-z]{1,3})\$?(\d+))?\s*$/.exec(text);
  if (!m) return null;
  const a = { r: Number(m[2]) - 1, c: colIndex(m[1].toUpperCase()) };
  const b = m[3] ? { r: Number(m[4]) - 1, c: colIndex(m[3].toUpperCase()) } : a;
  if (a.r < 0 || b.r < 0) return null;
  return { r0: Math.min(a.r, b.r), c0: Math.min(a.c, b.c), r1: Math.max(a.r, b.r), c1: Math.max(a.c, b.c) };
}

/** Chart 面板：資料範圍、刪除；樣式列太窄藏起來的設定（數列、數值軸、標題）也在這裡 */
export function ChartOptions(props: { ch: Chart; table: Table | undefined; onPatch: (p: Patch) => void; onDelete: () => void; onEditData?: () => void }) {
  const { ch, table: src, onPatch } = props;
  const range = `${cellName(ch.r0, ch.c0)}:${cellName(ch.r1, ch.c1)}`;
  return (
    <>
      <Section title="Data">
        <Field label={src?.name ?? "Missing table"}>
          <input
            className="dc-input"
            defaultValue={range}
            key={ch.id + range}
            aria-label="Data range"
            title="Cells to chart, like A1:C5"
            data-no-assist
            data-no-predict
            onBlur={(e) => {
              const r = parseRange(e.target.value);
              if (r && src) onPatch(chartRange(ch, { r0: r.r0, c0: r.c0, r1: Math.min(r.r1, src.rows - 1), c1: Math.min(r.c1, src.cols - 1) }));
              else e.target.value = range;
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </Field>
        {ch.skip?.length ? <p className="dc-note">{ch.skip.length === 1 ? "1 series in this range is left out" : `${ch.skip.length} series in this range are left out`}</p> : null}
        {props.onEditData && src && (
          <button className="dp-btn" onClick={props.onEditData} title="Show the chart's cells on the table: drag over cells to add a series, click a series dot and press Delete to remove it">
            Edit Data References
          </button>
        )}
      </Section>
      <Section title="Title" className="bar-dup2">
        <TitleField ch={ch} onPatch={onPatch} />
      </Section>
      {hasBars(ch) && (
        <Section title="Bars" className="bar-dup1">
          <BarFields ch={ch} onPatch={onPatch} />
        </Section>
      )}
      {hasLines(ch) && (
        <Section title="Lines" className="bar-dup1">
          <LineFields ch={ch} onPatch={onPatch} />
        </Section>
      )}
      {!isRound(ch.type) && (
        <>
          <Section title="Series" className="bar-dup1">
            <label className="dc-check">
              <input type="checkbox" checked={ch.byRow} onChange={(e) => onPatch(plotBy(e.target.checked))} /> Plot rows as series
            </label>
          </Section>
          {(["x", "y"] as const).map((a) => (
            <Section key={a} title={a === "x" ? "X Axis" : "Y Axis"} className="bar-dup1">
              <AxisFields ch={ch} onPatch={onPatch} role={axisRoles(ch.type)[a]} />
            </Section>
          ))}
        </>
      )}
      <Section>
        <button className="dp-btn danger" onClick={props.onDelete}>
          <TrashIcon /> Delete Chart
        </button>
      </Section>
    </>
  );
}

/* ─── 圖上選了某一部分時的樣式列（像 Numbers：選了數列、座標軸、圖例、標題，格式面板換成那一部分的設定） ─── */

/** 數列顏色的色塊：目前的配色＋鮮豔的一組（重複的拿掉），第一個是「跟配色」 */
function SeriesColors(props: { ch: Chart; i: number; onPatch: (p: Patch) => void }) {
  const { ch, i, onPatch } = props;
  const cur = seriesColor(ch, i);
  const colors = [...new Set([...chartColors(ch.palette), ...CHART_PALETTES.bright.colors].map((c) => c.toLowerCase()))];
  return (
    <>
      <div className="mmb-colors sv-series-colors">
        <button className={`mmb-swatch none${ch.colors?.[i] ? "" : " on"}`} title="Palette color" onClick={() => onPatch(withSeriesColor(ch, i, null))} />
        {colors.map((c) => (
          <button key={c} className={`mmb-swatch${cur.toLowerCase() === c ? " on" : ""}`} style={{ background: c }} title={c} onClick={() => onPatch(withSeriesColor(ch, i, c))} />
        ))}
      </div>
      <CustomColor value={ch.colors?.[i] ?? null} onPick={(c) => onPatch(withSeriesColor(ch, i, c))} />
    </>
  );
}

/**
 * 選了圖上某一部分（`part`）時樣式列上的選單：最前面回到整張圖表（Esc），最後是拿掉它（Delete，不能拿掉＝沒有 `onRemove`）。
 * 改字（標題、軸的名稱）由 `onEdit` 在圖上打開輸入框；沒有名稱的軸先放預設的名稱再打開。
 */
export function chartPartMenus(p: {
  ch: Chart;
  part: ChartPart;
  data: ChartData | null;
  onPatch: (patch: Patch) => void;
  onEdit: (part: "title" | "xtitle" | "ytitle") => void;
  onRemove: (() => void) | null;
  onBack: () => void;
}): BarMenu[] {
  const { ch, part, onPatch } = p;
  const text = (t: string) => <span className="mmb-text">{t}</span>;
  const round = isRound(ch.type);
  const out: BarMenu[] = [{ id: "whole", icon: text("‹ Chart"), title: "Select the whole chart (Esc)", wide: true, items: [], onClick: p.onBack }];
  const toggle = (id: string, label: string, title: string, on: boolean, onClick: () => void, className?: string): BarMenu => ({
    id,
    icon: text(label),
    title: `${title}: ${on ? "on" : "off"}`,
    wide: true,
    className: [className, on ? "on" : ""].filter(Boolean).join(" ") || undefined,
    items: [],
    onClick,
  });
  const removeBtn = (title: string): BarMenu[] =>
    p.onRemove ? [{ id: "remove", icon: <TrashIcon />, title: `${title} (Delete)`, items: [], onClick: p.onRemove }] : [];

  if (part === "title" || part === "xtitle" || part === "ytitle") {
    out.push({ id: "edit", icon: text("Edit Text"), title: "Type a new name (or double-click it on the chart)", wide: true, items: [], onClick: () => p.onEdit(part) });
    out.push(...removeBtn(part === "title" ? "Remove the title" : "Remove the axis name"));
    return out;
  }
  if (part === "legend") {
    const at = ch.legendAt ?? "bottom";
    out.push({
      id: "legend-at",
      icon: text(ch.legendXY ? "Moved" : LEGEND_LABEL[at]),
      title: "Legend position — or drag the legend anywhere on the chart",
      wide: true,
      items: LEGEND_AT.map((k) => ({ label: LEGEND_LABEL[k], on: !ch.legendXY && at === k, onClick: () => onPatch({ legendAt: k === "bottom" ? undefined : k, legendXY: undefined }) })),
    });
    out.push(...removeBtn("Hide the legend"));
    return out;
  }
  if (part === "labels") {
    const labels = labelsOf(ch);
    out.push({
      id: "labels",
      icon: text(LABELS_LABEL[labels]),
      title: `Value labels: ${LABELS_LABEL[labels]}`,
      wide: true,
      items: (round ? (["none", "value", "percent"] as const) : (["none", "value"] as const)).map((k) => ({
        label: LABELS_LABEL[k],
        on: labels === k,
        onClick: () => onPatch({ labels: k === (round ? "percent" : "none") ? undefined : k }),
      })),
    });
    out.push(...removeBtn("Hide the value labels"));
    return out;
  }
  if (part === "x" || part === "y") {
    const value = part === "y";
    const role = value ? "value" : baseKind(ch.type) === "scatter" ? "xvalue" : "category";
    const name = axisName(ch.type, part);
    const titleKey = value ? "yTitle" : "xTitle";
    out.push(
      toggle("name", "Name", `${name} name`, !!ch[titleKey], () => (ch[titleKey] ? onPatch({ [titleKey]: undefined }) : p.onEdit(value ? "ytitle" : "xtitle"))),
      toggle("lab", "Labels", value ? "Value labels next to the axis" : "Category labels", (value ? ch.yLabels : ch.xLabels) !== false, () =>
        onPatch(value ? { yLabels: ch.yLabels === false ? undefined : false } : { xLabels: ch.xLabels === false ? undefined : false }),
      ),
      value
        ? toggle("gridl", "Gridlines", "Major gridlines", ch.grid !== false, () => onPatch({ grid: ch.grid === false ? undefined : false }))
        : toggle("gridl", "Gridlines", "Category gridlines", xGridOf(ch), () => onPatch({ xGrid: !xGridOf(ch) })),
    );
    if (value) out.push(toggle("minor", "Minor", "Minor gridlines", !!ch.yMinor, () => onPatch({ yMinor: ch.yMinor ? undefined : true }), "bar-opt1"));
    out.push(
      value
        ? toggle("line", "Line", "Axis line", yLineOf(ch), () => onPatch({ yLine: !yLineOf(ch) }), "bar-opt2")
        : toggle("line", "Line", "Axis line", ch.xLine !== false, () => onPatch({ xLine: ch.xLine === false ? undefined : false }), "bar-opt2"),
    );
    if (value) {
      const stacked = isStacked(ch.type);
      out.push(
        {
          id: "scale",
          icon: text(ch.yLog && !stacked ? "Log" : "Linear"),
          title: "Axis scale",
          wide: true,
          items: [
            { label: "Linear", hint: "1, 2, 3", on: !ch.yLog || stacked, onClick: () => onPatch({ yLog: undefined }) },
            { label: "Logarithmic", hint: "1, 10, 100", on: !!ch.yLog && !stacked, disabled: stacked, onClick: () => onPatch({ yLog: true }) },
          ],
        },
        {
          id: "fmt",
          icon: text(AXIS_FMT_LABEL[ch.yFmt ?? "auto"]),
          title: `Label format: ${AXIS_FMT_TITLE[ch.yFmt ?? "auto"]}`,
          wide: true,
          className: "bar-opt1",
          items: (["auto", ...AXIS_FMTS] as const).map((k) => ({ label: AXIS_FMT_TITLE[k], hint: AXIS_FMT_LABEL[k], on: (ch.yFmt ?? "auto") === k, onClick: () => onPatch({ yFmt: k === "auto" ? undefined : k }) })),
        },
      );
    } else if (baseKind(ch.type) !== "bar")
      out.push({
        id: "angle",
        icon: text(`${ch.xAngle ?? 0}°`),
        title: "Label angle",
        wide: true,
        className: "bar-opt1",
        items: AXIS_ANGLES.map((k) => ({ label: k ? `${k}°` : "Horizontal", on: (ch.xAngle ?? 0) === k, onClick: () => onPatch({ xAngle: k ? k : undefined }) })),
      });
    const ticks = (value ? ch.yTicks : ch.xTicks) ?? "none";
    out.push(
      {
        id: "ticks",
        icon: text(ticks === "none" ? "No ticks" : `Ticks · ${TICK_LABEL[ticks]}`),
        title: "Tick marks",
        wide: true,
        className: "bar-opt1",
        items: TICK_MARKS.map((k) => ({ label: TICK_LABEL[k], hint: k === "none" ? undefined : TICK_TITLE[k], on: ticks === k, onClick: () => onPatch(value ? { yTicks: k === "none" ? undefined : k } : { xTicks: k === "none" ? undefined : k }) })),
      },
      { id: "axis-more", icon: text("Axis"), title: `${name} · ${ROLE_TITLE[role]}`, wide: true, panel: true, items: [], body: <AxisFields ch={ch} onPatch={onPatch} role={role} /> },
    );
    return out;
  }
  // 數列（圓餅、環圈是一塊）：顏色、拿掉這一組
  const i = partSeries(part) ?? 0;
  out.push({
    id: "color",
    icon: <span className="mmb-dot" style={{ background: seriesColor(ch, i) }} />,
    title: round ? "Slice color" : "Series color",
    items: [],
    body: <SeriesColors ch={ch} i={i} onPatch={onPatch} />,
  });
  out.push(...removeBtn("Leave this series out of the chart"));
  return out;
}
