import { boundsOf } from "../desk/board";
import { rectOf, shapeD, type Shape } from "../desk/draw";
import { fillCss, strokeCss, textCss } from "../desk/DrawStyleBar";
import { useMenuPlacement } from "../desk/menuPlacement";
import { MODULE_GROUPS, MODULES, moduleShapes } from "./modules";
import "./sketch.css";

/** 插入選單裡的一項：內建模組或這份文件的元件 */
export type InsertItem = { type: "module"; id: string } | { type: "comp"; id: string };

type Mini = Omit<Shape, "id">;

/** 縮圖：照比例縮小畫出圖形與文字（淺色，像畫板裡的樣子）。 */
export function MiniShapes({ shapes, w = 96, h = 56 }: { shapes: Mini[]; w?: number; h?: number }) {
  const b = boundsOf(shapes.map(rectOf));
  if (!b) return <svg width={w} height={h} aria-hidden />;
  const k = Math.min((w - 6) / b.w, (h - 6) / b.h, 1);
  const ox = (w - b.w * k) / 2 - b.x * k;
  const oy = (h - b.h * k) / 2 - b.y * k;
  return (
    <svg className="sk-mini dw-light" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <g transform={`translate(${ox} ${oy}) scale(${k})`}>
        {shapes.map((s, i) =>
          s.kind === "text" ? (
            s.text ? (
              <text
                key={i}
                x={s.style.align === "center" ? s.x + s.w / 2 : s.style.align === "right" ? s.x + s.w : s.x}
                y={s.y + s.h / 2}
                dominantBaseline="central"
                textAnchor={s.style.align === "center" ? "middle" : s.style.align === "right" ? "end" : "start"}
                fontSize={s.style.size}
                fontWeight={s.style.weight}
                fill={textCss(s.style.color)}
              >
                {s.text.split("\n")[0]}
              </text>
            ) : null
          ) : (
            <path
              key={i}
              transform={`translate(${s.x} ${s.y})`}
              d={shapeD(s)}
              fill={s.kind === "image" ? "#e5e7eb" : fillCss(s.style.fill)}
              stroke={strokeCss(s.style.stroke)}
              strokeWidth={s.style.stroke === "none" ? 0 : s.style.width}
            />
          ),
        )}
      </g>
    </svg>
  );
}

/**
 * Sketch 工具列的 Insert：上面是這份文件的元件（插入實例），下面是內建模組（分類）。
 * 點一下放進選取的畫板（或畫面中央的畫板）裡、接在最下面；也可以直接拖到畫布上。
 */
export function ModuleMenu(props: {
  x: number;
  y: number;
  components: { id: string; name: string; shapes: Shape[] }[];
  onPick: (item: InsertItem) => void;
  onDrag: (e: React.PointerEvent, item: InsertItem) => void;
  onClose: () => void;
}) {
  const { ref, pos } = useMenuPlacement(props.x, props.y, props.onClose);
  const card = (key: string, item: InsertItem, label: string, shapes: Mini[]) => (
    <button key={key} className="sk-card" title={`${label} — click to add, or drag onto the canvas`} onPointerDown={(e) => props.onDrag(e, item)} onClick={(e) => e.detail === 0 && props.onPick(item)}>
      <MiniShapes shapes={shapes} />
      <span className="sk-card-label">{label}</span>
    </button>
  );
  return (
    <div className="popover board-menu board-ui sk-menu" ref={ref} style={pos} onWheel={(e) => e.stopPropagation()}>
      <div className="sk-menu-scroll">
        <div className="popover-title">Components</div>
        {props.components.length ? (
          <div className="sk-grid">{props.components.map((c) => card(c.id, { type: "comp", id: c.id }, c.name, c.shapes))}</div>
        ) : (
          <p className="sk-empty">Select shapes and press Ctrl+Alt+K to make a component you can reuse.</p>
        )}
        {MODULE_GROUPS.map((g) => (
          <div key={g}>
            <div className="popover-title">{g}</div>
            <div className="sk-grid">{MODULES.filter((m) => m.group === g).map((m) => card(m.id, { type: "module", id: m.id }, m.label, moduleShapes(m)))}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
