// 畫面下方的 Floating Bar：依目前選取的物件顯示可以調整的格式。
import * as A from "../store/actions";
import { COLORS, isBox, type Arrow, type BoxItem, type Color, type EdgeItem, type Item, type Rect } from "../store/model";
import { useApp, useSnapshot } from "./app-state";

const COLOR_NAMES: Record<Color, string> = {
  default: "預設",
  red: "紅",
  orange: "橙",
  yellow: "黃",
  green: "綠",
  blue: "藍",
  purple: "紫",
  gray: "灰",
};

type Align = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";

export function FloatingBar() {
  const { store, boardId, selection, setSelection, canvas } = useApp();
  const snap = useSnapshot(store);
  const items = snap.items[boardId] ?? {};
  const picked = [...selection].map((id) => items[id]).filter(Boolean) as Item[];
  if (!picked.length) return null;

  const boxes = picked.filter(isBox);
  const edges = picked.filter((i): i is EdgeItem => i.type === "edge");
  const patchAll = (patch: Partial<Item>, list: Item[] = picked) => {
    store.undo.stopCapturing();
    A.updateItems(store, boardId, Object.fromEntries(list.map((i) => [i.id, patch])));
  };
  const color = picked[0].color;

  const rects = () =>
    boxes.map((b) => ({ b, r: canvas.current?.rectOf(b.id) ?? { x: b.x, y: b.y, w: b.w, h: b.h ?? 0 } }));

  const align = (how: Align) => {
    const rs = rects();
    const x1 = Math.min(...rs.map(({ r }) => r.x));
    const y1 = Math.min(...rs.map(({ r }) => r.y));
    const x2 = Math.max(...rs.map(({ r }) => r.x + r.w));
    const y2 = Math.max(...rs.map(({ r }) => r.y + r.h));
    const at = (r: Rect): Partial<BoxItem> =>
      ({
        left: { x: x1 },
        hcenter: { x: (x1 + x2) / 2 - r.w / 2 },
        right: { x: x2 - r.w },
        top: { y: y1 },
        vcenter: { y: (y1 + y2) / 2 - r.h / 2 },
        bottom: { y: y2 - r.h },
      })[how];
    store.undo.stopCapturing();
    A.updateItems(store, boardId, Object.fromEntries(rs.map(({ b, r }) => [b.id, at(r)])));
  };

  const distribute = (axis: "x" | "y") => {
    const size = axis === "x" ? "w" : "h";
    const rs = rects().sort((a, b) => a.r[axis] - b.r[axis]);
    const first = rs[0].r[axis];
    const last = rs[rs.length - 1].r[axis] + rs[rs.length - 1].r[size];
    const total = rs.reduce((n, { r }) => n + r[size], 0);
    const gap = (last - first - total) / (rs.length - 1);
    let pos = first;
    const patches: Record<string, Partial<Item>> = {};
    for (const { b, r } of rs) {
      patches[b.id] = { [axis]: pos };
      pos += r[size] + gap;
    }
    store.undo.stopCapturing();
    A.updateItems(store, boardId, patches);
  };

  const fixed = boxes.filter((b) => (b.type === "card" || b.type === "text") && b.h !== null);
  const edge = edges.length === 1 && boxes.length === 0 ? edges[0] : null;

  return (
    <div className="floating-bar" onPointerDown={(e) => e.stopPropagation()}>
      <div className="group swatches" title="顏色">
        {COLORS.map((c) => (
          <button
            key={c}
            className={`swatch c-${c}${c === color ? " on" : ""}`}
            title={COLOR_NAMES[c]}
            onClick={() => patchAll({ color: c })}
          />
        ))}
      </div>

      {edge && (
        <>
          <div className="group">
            <Seg value={edge.style} onChange={(v) => patchAll({ style: v })} options={[["straight", "直線"], ["curve", "曲線"]]} />
          </div>
          <div className="group">
            <Seg<Arrow>
              value={edge.arrow}
              onChange={(v) => patchAll({ arrow: v })}
              options={[["none", "—"], ["end", "→"], ["start", "←"], ["both", "↔"]]}
            />
          </div>
        </>
      )}

      {fixed.length > 0 && (
        <div className="group">
          <button onClick={() => patchAll({ h: null }, fixed)}>高度自動</button>
        </div>
      )}

      {boxes.length >= 2 && (
        <div className="group" title="對齊">
          <button title="靠左對齊" onClick={() => align("left")}>⇤</button>
          <button title="水平置中" onClick={() => align("hcenter")}>↔</button>
          <button title="靠右對齊" onClick={() => align("right")}>⇥</button>
          <button title="靠上對齊" onClick={() => align("top")}>⤒</button>
          <button title="垂直置中" onClick={() => align("vcenter")}>↕</button>
          <button title="靠下對齊" onClick={() => align("bottom")}>⤓</button>
        </div>
      )}
      {boxes.length >= 3 && (
        <div className="group" title="平均分布">
          <button title="水平平均分布" onClick={() => distribute("x")}>⋯</button>
          <button title="垂直平均分布" onClick={() => distribute("y")}>⋮</button>
        </div>
      )}

      <div className="group">
        <button
          title="從白板移除（卡片會留在卡片庫）"
          onClick={() => {
            store.undo.stopCapturing();
            A.removeItems(store, boardId, picked.map((i) => i.id));
            setSelection(new Set());
          }}
        >
          從白板移除
        </button>
      </div>
    </div>
  );
}

function Seg<T extends string>({ value, onChange, options }: { value: T; onChange(v: T): void; options: [T, string][] }) {
  return (
    <>
      {options.map(([v, label]) => (
        <button key={v} className={v === value ? "on" : ""} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </>
  );
}
