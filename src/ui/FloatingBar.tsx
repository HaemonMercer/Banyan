// Floating Bar（設計圖 03、15；spec「Floating Bar 只放樣式」）：選取物件時出現在畫布下方中間，只放可以調整外觀的東西。
import * as A from "../store/actions";
import { COLORS, EDGE_COLORS, isBox, type Arrow, type Color, type EdgeItem, type EdgeStyle, type Item } from "../store/model";
import { useApp, useSnapshot } from "./app-state";
import { Icon } from "./Icon";
import { Popover, Tip } from "./Menu";

const COLOR_NAMES: Record<Color, string> = {
  default: "預設", gray: "灰", brown: "棕", orange: "橙", yellow: "黃",
  green: "綠", blue: "藍", purple: "紫", pink: "粉", red: "紅",
};

const ARROWS: [Arrow, string][] = [["none", "—"], ["end", "→"], ["start", "←"], ["both", "↔"]];
const STYLES: [EdgeStyle, string][] = [["straight", "直線"], ["curve", "曲線"]];

/** 只放可以調整外觀的東西；動作（打開、進入、改名、移除、對齊）在右鍵選單 */
export function FloatingBar() {
  const { store, boardId, selection } = useApp();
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
  const color = (onlyEdges ? picked[0] : boxes[0]).color;
  const fixed = boxes.filter((b) => (b.type === "card" || b.type === "text") && b.h !== null);
  const edge = onlyEdges && edges.length === 1 ? edges[0] : null;

  return (
    <div className="fbar float">
      {onlyEdges ? (
        <>
          {edge && (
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
            </>
          )}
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
          {fixed.length > 0 && (
            <div className="fbar-group">
              <Tip label="高度自動">
                <button className="icon-btn" onClick={() => patchAll({ h: null }, fixed)}>
                  <Icon name="height" />
                </button>
              </Tip>
            </div>
          )}
        </>
      )}
    </div>
  );
}
