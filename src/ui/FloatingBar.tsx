// Floating Bar（設計圖 03、15）：選取物件時出現在畫布下方中間，依選取的東西顯示可以調整的格式。
import * as A from "../store/actions";
import { COLORS, EDGE_COLORS, isBox, type Arrow, type BoxItem, type Color, type EdgeItem, type EdgeStyle, type Item, type Rect } from "../store/model";
import { useApp, useSnapshot } from "./app-state";
import { Icon, type IconName } from "./Icon";
import { MoreMenu, Popover, Tip, type MenuItem } from "./Menu";

const COLOR_NAMES: Record<Color, string> = {
  default: "預設", gray: "灰", brown: "棕", orange: "橙", yellow: "黃",
  green: "綠", blue: "藍", purple: "紫", pink: "粉", red: "紅",
};
const KIND_NAMES: Record<Item["type"], string> = { card: "卡片", text: "文字", section: "區塊", board: "子白板", edge: "連線" };

type Align = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";
const ALIGNS: { how: Align; label: string; icon: IconName }[] = [
  { how: "left", label: "靠左對齊", icon: "alignLeft" },
  { how: "hcenter", label: "水平置中", icon: "alignHCenter" },
  { how: "right", label: "靠右對齊", icon: "alignRight" },
  { how: "top", label: "靠上對齊", icon: "alignTop" },
  { how: "vcenter", label: "垂直置中", icon: "alignVCenter" },
  { how: "bottom", label: "靠下對齊", icon: "alignBottom" },
];
const ARROWS: [Arrow, string][] = [["none", "—"], ["end", "→"], ["start", "←"], ["both", "↔"]];
const STYLES: [EdgeStyle, string][] = [["straight", "直線"], ["curve", "曲線"]];

export function FloatingBar({ onOpenEditing }: { onOpenEditing(id: string): void }) {
  const { store, boardId, selection, setSelection, openFocus, openBoard, canvas } = useApp();
  const snap = useSnapshot(store);
  const items = snap.items[boardId] ?? {};
  const picked = [...selection].map((id) => items[id]).filter(Boolean) as Item[];
  if (!picked.length) return null;

  const boxes = picked.filter(isBox);
  const edges = picked.filter((i): i is EdgeItem => i.type === "edge");
  const onlyEdges = boxes.length === 0;
  const patchAll = (patch: Partial<Item>, list: Item[] = picked) => {
    store.undo.stopCapturing();
    A.updateItems(store, boardId, Object.fromEntries(list.map((i) => [i.id, patch])));
  };
  const color = picked[0].color;
  const kinds = new Set(picked.map((i) => i.type));
  const label = picked.length === 1 || kinds.size === 1 ? KIND_NAMES[picked[0].type] : `${picked.length} 個物件`;
  const single = picked.length === 1 ? picked[0] : null;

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
  const edge = onlyEdges && edges.length === 1 ? edges[0] : null;

  const remove = () => {
    store.undo.stopCapturing();
    A.removeItems(store, boardId, picked.map((i) => i.id));
    setSelection(new Set());
  };
  const moreItems: MenuItem[] = [
    ...(fixed.length ? [{ label: "高度自動", icon: "height" as IconName, onSelect: () => patchAll({ h: null }, fixed) }] : []),
    { label: "從白板移除", icon: "trash" as IconName, onSelect: remove },
  ];

  return (
    <div className="fbar float">
      <span className="fbar-kind">{label}</span>

      {edge ? (
        <>
          <div className="fbar-group">
            {STYLES.map(([v, t]) => (
              <button key={v} className={`seg${edge.style === v ? " on" : ""}`} onClick={() => patchAll({ style: v })}>
                {t}
              </button>
            ))}
          </div>
          <div className="fbar-group">
            {ARROWS.map(([v, t]) => (
              <button key={v} className={`seg arrow${edge.arrow === v ? " on" : ""}`} title="箭頭" onClick={() => patchAll({ arrow: v })}>
                {t}
              </button>
            ))}
          </div>
          <div className="fbar-group">
            {EDGE_COLORS.map((c) => (
              <button
                key={c}
                className={`swatch line c-${c}${c === color ? " on" : ""}`}
                title={COLOR_NAMES[c]}
                onClick={() => patchAll({ color: c })}
              />
            ))}
          </div>
          <div className="fbar-group">
            <button className="fbar-btn" title="從白板移除" onClick={remove}>
              <Icon name="trash" />
              從白板移除
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="fbar-group">
            <Popover
              className="color-pop"
              align="left"
              up
              button={(open, toggle) => (
                <Tip label="顏色">
                  <button className={`color-btn${open ? " on" : ""}`} onClick={toggle}>
                    <span className={`swatch c-${color}`} />
                    <Icon name="chevD" size={12} />
                  </button>
                </Tip>
              )}
            >
              {(close) => (
                <div className="color-menu">
                  <div className="menu-label">顏色</div>
                  <div className="color-grid">
                    {COLORS.map((c) => (
                      <Tip key={c} label={`${COLOR_NAMES[c]}色`.replace("預設色", "預設")}>
                        <button
                          className={`swatch big c-${c}${c === color ? " on" : ""}`}
                          onClick={() => {
                            patchAll({ color: c }, boxes);
                            close();
                          }}
                        />
                      </Tip>
                    ))}
                  </div>
                </div>
              )}
            </Popover>
          </div>

          {single?.type === "card" && (
            <div className="fbar-group">
              <button className="fbar-btn" onClick={() => openFocus(single.cardId)}>
                <Icon name="expand" />
                打開
              </button>
            </div>
          )}
          {single?.type === "board" && (
            <div className="fbar-group">
              <button className="fbar-btn" onClick={() => openBoard(single.boardId)}>
                <Icon name="enter" />
                進入
              </button>
            </div>
          )}
          {single?.type === "section" && (
            <div className="fbar-group">
              <button className="fbar-btn" onClick={() => onOpenEditing(single.id)}>
                <Icon name="pencil" />
                改名
              </button>
            </div>
          )}
          {boxes.length >= 2 && (
            <div className="fbar-group">
              {ALIGNS.map((a) => (
                <Tip key={a.how} label={a.label}>
                  <button className="icon-btn" onClick={() => align(a.how)}>
                    <Icon name={a.icon} />
                  </button>
                </Tip>
              ))}
              {boxes.length >= 3 && (
                <>
                  <Tip label="水平平均分布">
                    <button className="icon-btn" onClick={() => distribute("x")}>
                      <Icon name="distH" />
                    </button>
                  </Tip>
                  <Tip label="垂直平均分布">
                    <button className="icon-btn" onClick={() => distribute("y")}>
                      <Icon name="distV" />
                    </button>
                  </Tip>
                </>
              )}
            </div>
          )}
          <div className="fbar-group">
            <MoreMenu title="更多" items={moreItems} up />
          </div>
        </>
      )}
    </div>
  );
}
