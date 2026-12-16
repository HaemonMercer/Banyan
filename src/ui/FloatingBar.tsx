// Floating Bar（設計圖 03、15；spec「Floating Bar 只放樣式」）：選取物件時出現在畫布下方中間，只放可以調整外觀的東西。
import { lazy, Suspense, type ReactNode, type SVGProps } from "react";
import * as A from "../store/actions";
import { COLORS, EDGE_COLORS, EDGE_WIDTH, edgeDashArray, isBox, type Arrow, type Color, type EdgeDash, type EdgeItem, type EdgeStyle, type EdgeWeight, type Item, type MindLayout, type MindPalette } from "../store/model";
import * as Docs from "../store/docs";
import { MARGINS, PAPERS, toPage, type PageSetup, type PaperMargin, type PaperSize } from "../store/paper";
import { buildMind, inMind, MIND_PALETTES, mindRoot } from "../store/mind";
import { useApp, useSnapshot } from "./app-state";
import { Icon } from "./Icon";
import { Popover, Tip } from "./Menu";

const SketchBar = lazy(() => import("../sketch/SketchBar"));

const COLOR_NAMES: Record<Color, string> = {
  default: "預設", gray: "灰", brown: "棕", orange: "橙", yellow: "黃",
  green: "綠", blue: "藍", purple: "紫", pink: "粉", red: "紅",
};

type Opt<T> = [value: T, name: string, sample: ReactNode];

/** 線的示意圖：w 寬、d 路徑 */
const draw = (w: number, d: string, more: SVGProps<SVGPathElement> = {}) => (
  <svg width={w} height={24} viewBox={`0 0 ${w} 24`} fill="none" stroke="currentColor" strokeWidth={1.6} aria-hidden="true">
    <path d={d} {...more} />
  </svg>
);
const LINE = "M2 12H58";
const dashed = (w: number, d: string, dash: EdgeDash) =>
  draw(w, d, { strokeWidth: 2, strokeDasharray: edgeDashArray(dash, 2), strokeLinecap: dash === "dot" ? "round" : "butt" });

const STYLES: Opt<EdgeStyle>[] = [
  ["curve", "曲線", draw(24, "M3 6C13 6 11 18 21 18")],
  ["straight", "直線", draw(24, "M3 6L21 18")],
  ["elbow", "折線", draw(24, "M3 6h6a3 3 0 0 1 3 3v6a3 3 0 0 0 3 3h6")],
];
const DASHES: Opt<EdgeDash>[] = [
  ["solid", "實線", dashed(60, LINE, "solid")],
  ["dash", "虛線", dashed(60, LINE, "dash")],
  ["dot", "點線", dashed(60, LINE, "dot")],
];
const WEIGHTS: Opt<EdgeWeight>[] = [
  ["thin", "細", draw(60, LINE, { strokeWidth: EDGE_WIDTH.thin })],
  ["medium", "中", draw(60, LINE, { strokeWidth: EDGE_WIDTH.medium })],
  ["thick", "粗", draw(60, LINE, { strokeWidth: EDGE_WIDTH.thick })],
];
const ARROWS: Opt<Arrow>[] = [
  ["none", "沒有箭頭", draw(24, "M3 12H21")],
  ["end", "終點箭頭", draw(24, "M3 12H20M15 7l5 5-5 5")],
  ["start", "起點箭頭", draw(24, "M21 12H4M9 7l-5 5 5 5")],
  ["both", "兩端箭頭", draw(24, "M4 12H20M8 8l-4 4 4 4M16 8l4 4-4 4")],
];

const LAYOUTS: Opt<MindLayout>[] = [
  ["right", "向右", draw(24, "M3 9.5h6v5H3zM9 12h3M20 6h-3c-3 0-2 6-5 6h8M12 12c3 0 2 6 5 6h3")],
  ["both", "左右兩邊", draw(24, "M9 9.5h6v5H9zM15 12h2c2 0 1-5 4-5M17 12c2 0 1 5 4 5M9 12H7C5 12 6 7 3 7M7 12c-2 0-1 5-4 5")],
];

/** 一個圖示按鈕，點了往上彈出選單；按鈕的圖示就是目前的樣式 */
function StyleMenu<T extends string>(p: { label: string; options: Opt<T>[]; value: T; icon?: ReactNode; onPick(v: T): void }) {
  return (
    <Popover
      className="edge-pop"
      align="center"
      up
      button={(open, toggle) => (
        <Tip label={p.label}>
          <button className={`color-btn edge-btn${open ? " on" : ""}`} aria-label={p.label} onClick={toggle}>
            {p.icon ?? p.options.find(([v]) => v === p.value)?.[2]}
            <Icon name="chevD" size={12} />
          </button>
        </Tip>
      )}
    >
      {(close) => (
        <div className="edge-opts">
          {p.options.map(([v, name, sample]) => (
            <button
              key={v}
              className={`edge-opt${v === p.value ? " on" : ""}`}
              onClick={() => {
                p.onPick(v);
                close();
              }}
            >
              {sample}
              {name}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}

/** 顏色按鈕：點了往上彈出色點 */
function ColorMenu(p: { colors: Color[]; value: Color; line?: boolean; onPick(c: Color): void }) {
  const line = p.line ? " line" : "";
  return (
    <Popover
      className="color-pop"
      align="center"
      up
      button={(open, toggle) => (
        <Tip label="顏色">
          <button className={`color-btn${open ? " on" : ""}`} aria-label="顏色" onClick={toggle}>
            <span className={`swatch${line} c-${p.value}`} />
            <Icon name="chevD" size={12} />
          </button>
        </Tip>
      )}
    >
      {(close) => (
        <div className="color-menu">
          <div className="menu-label">顏色</div>
          <div className="color-grid" style={{ gridTemplateColumns: `repeat(${Math.min(p.colors.length, 5)}, 24px)` }}>
            {p.colors.map((c) => (
              <Tip key={c} label={`${COLOR_NAMES[c]}色`.replace("預設色", "預設")}>
                <button
                  className={`swatch${line} big c-${c}${c === p.value ? " on" : ""}`}
                  onClick={() => {
                    p.onPick(c);
                    close();
                  }}
                />
              </Tip>
            ))}
          </div>
        </div>
      )}
    </Popover>
  );
}

const PALETTES: [MindPalette, string][] = [["vivid", "繽紛"], ["soft", "柔和"], ["cool", "冷色"], ["warm", "暖色"], ["gray", "灰色"]];
const dots = (p: MindPalette, n: number) =>
  MIND_PALETTES[p].slice(0, n).map((c, i) => <span key={i} className="palette-dot" style={{ background: c }} />);

/** 心智圖的配色（設計圖 30d）：點了不關，可以接著試別組 */
function PaletteMenu(p: { value: MindPalette; onPick(v: MindPalette): void }) {
  return (
    <Popover
      className="palette-pop"
      align="center"
      up
      button={(open, toggle) => (
        <Tip label="配色">
          <button className={`color-btn${open ? " on" : ""}`} aria-label="配色" onClick={toggle}>
            <span className="palette-dots">{dots(p.value, 3)}</span>
            <Icon name="chevD" size={12} />
          </button>
        </Tip>
      )}
    >
      {() => (
        <div className="palette-menu">
          <div className="menu-label">配色</div>
          {PALETTES.map(([v, name]) => (
            <button key={v} className={`palette-opt${v === p.value ? " on" : ""}`} onClick={() => p.onPick(v)}>
              <span className="palette-dots wide">{dots(v, 6)}</span>
              {name}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}

const MARGIN_NAMES: Record<PaperMargin, string> = { narrow: "窄", normal: "標準", wide: "寬" };

/** 文字按鈕，點了往上彈出選單；右邊是淡色的尺寸 */
function TextMenu<T extends string>(p: { label: string; button: string; options: [value: T, name: string, note: string][]; value: T; onPick(v: T): void }) {
  return (
    <Popover
      className="edge-pop"
      align="center"
      up
      button={(open, toggle) => (
        <Tip label={p.label}>
          <button className={`color-btn text-btn${open ? " on" : ""}`} aria-label={p.label} onClick={toggle}>
            {p.button}
            <Icon name="chevD" size={12} />
          </button>
        </Tip>
      )}
    >
      {(close) => (
        <div className="edge-opts paper-opts">
          {p.options.map(([v, name, note]) => (
            <button
              key={v}
              className={`edge-opt${v === p.value ? " on" : ""}`}
              onClick={() => {
                p.onPick(v);
                close();
              }}
            >
              {name}
              <span className="note">{note}</span>
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}

/** 紙張、方向、邊界；Word 也用這一組。不在選單裡的寫「自訂」，好幾種的寫「多種」 */
export function PaperControls({ size, landscape: wide, margin, set }: { size: PaperSize | "" | null; landscape: boolean | null; margin: PaperMargin | "" | null; set(patch: Partial<PageSetup>): void }) {
  return (
    <>
      <div className="fbar-group">
        <TextMenu
          label="紙張"
          button={size || (size === null ? "多種紙張" : "自訂紙張")}
          options={(Object.keys(PAPERS) as PaperSize[]).map((k) => [k, k, PAPERS[k].map(Math.round).join(" × ")])}
          value={size as PaperSize}
          onPick={(size) => set({ size })}
        />
      </div>
      <div className="fbar-group">
        {([[false, "直式", "M7 4.5h10v15H7z"], [true, "橫式", "M4.500 7h15v10h-15z"]] as const).map(([landscape, label, d]) => (
          <Tip key={label} label={label}>
            <button className={`icon-btn${wide === landscape ? " on" : ""}`} aria-label={label} aria-pressed={wide === landscape} onClick={() => set({ landscape })}>
              {draw(24, d, { strokeLinejoin: "round" })}
            </button>
          </Tip>
        ))}
      </div>
      <div className="fbar-group">
        <TextMenu
          label="邊界"
          button={margin ? `${MARGIN_NAMES[margin]}邊界` : margin === null ? "多種邊界" : "自訂邊界"}
          options={(Object.keys(MARGINS) as PaperMargin[]).map((k) => [k, MARGIN_NAMES[k], `${MARGINS[k]} 公分`])}
          value={margin as PaperMargin}
          onPick={(margin) => set({ margin })}
        />
      </div>
    </>
  );
}

/** 文件的紙張、方向、邊界（設計圖 55b） */
export function PageMenus({ docIds }: { docIds: string[] }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const page = toPage((snap.docs[docIds[0]] ?? snap.templates[docIds[0]])?.page);
  const set = (patch: Partial<PageSetup>) => {
    store.undo.stopCapturing();
    Docs.setPage(store, docIds, patch);
    store.undo.stopCapturing();
  };
  return <PaperControls {...page} set={set} />;
}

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
  const sketches = boxes.filter((b) => b.type === "sketch");
  if (sketches.length && sketches.length === boxes.length)
    return (
      <Suspense fallback={null}>
        <SketchBar items={sketches} />
      </Suspense>
    );
  const patchAll = (patch: Partial<Item>, list: Item[] = picked) => {
    store.undo.stopCapturing();
    A.updateItems(store, boardId, Object.fromEntries(list.map((i) => [i.id, patch])));
  };
  const color = (onlyEdges ? picked[0] : boxes[0]).color;
  const fixed = boxes.filter((b) => (b.type === "card" || b.type === "text") && b.h !== null);
  // 選的都是表格：標題列、標題欄的開關
  const tables = boxes.filter((b) => b.type === "table");
  const heads = tables.length === boxes.length ? tables : [];
  // 選的都是文件：紙張設定
  const docs = boxes.filter((b) => b.type === "doc");
  const onlyDocs = docs.length > 0 && docs.length === boxes.length;
  const mind = buildMind(items);
  const inTree = boxes.find((b) => inMind(mind, b));
  const root = inTree && items[mindRoot(mind, inTree.id)];
  const onRoot = picked.length === 1 && root && isBox(root) && root.id === picked[0].id ? root : null;
  const edge = onlyEdges ? edges[0] : null;

  return (
    <div className="fbar float">
      {edge ? (
        <>
          <div className="fbar-group">
            <StyleMenu label="走法" options={STYLES} value={edge.style} onPick={(style) => patchAll({ style }, edges)} />
            <StyleMenu
              label="線型"
              options={DASHES}
              value={edge.dash ?? "solid"}
              icon={dashed(24, "M1 12H23", edge.dash ?? "solid")}
              onPick={(dash) => patchAll({ dash }, edges)}
            />
            <StyleMenu
              label="粗細"
              options={WEIGHTS}
              value={edge.weight ?? "thin"}
              icon={draw(24, "M2 5.5h20v1.5H2zM2 10.5h20v3H2zM2 17h20v4.5H2z", { fill: "currentColor", stroke: "none" })}
              onPick={(weight) => patchAll({ weight }, edges)}
            />
            <StyleMenu label="箭頭" options={ARROWS} value={edge.arrow} onPick={(arrow) => patchAll({ arrow }, edges)} />
          </div>
          <div className="fbar-group">
            <ColorMenu colors={EDGE_COLORS} value={color} line onPick={(c) => patchAll({ color: c }, edges)} />
          </div>
        </>
      ) : (
        <>
          {root && isBox(root) && (
            <div className="fbar-group">
              <StyleMenu
                label="排列"
                options={LAYOUTS}
                value={root.mindLayout ?? "right"}
                onPick={(v) => {
                  store.undo.stopCapturing();
                  A.setMindLayout(store, boardId, root.id, v);
                }}
              />
            </div>
          )}
          {onlyDocs && <PageMenus docIds={docs.map((d) => d.docId)} />}
          {!onlyDocs && <div className="fbar-group">
            {/* 中心主題改的是整組配色；卡片當中心主題時，還是可以改卡片的底色 */}
            {onRoot && (
              <PaletteMenu
                value={onRoot.mindPalette ?? "vivid"}
                onPick={(v) => {
                  store.undo.stopCapturing();
                  A.setMindPalette(store, boardId, onRoot.id, v);
                }}
              />
            )}
            {onRoot?.type !== "node" && !onlyDocs && <ColorMenu colors={COLORS} value={color} onPick={(c) => patchAll({ color: c }, boxes)} />}
          </div>}
          {heads.length > 0 && (
            <div className="fbar-group">
              {([["headRow", "標題列"], ["headCol", "標題欄"]] as const).map(([k, label]) => (
                <Tip key={k} label={label}>
                  <button className={`icon-btn${heads[0][k] ? " on" : ""}`} aria-label={label} aria-pressed={heads[0][k]} onClick={() => patchAll({ [k]: !heads[0][k] }, heads)}>
                    <Icon name={k} size={22} />
                  </button>
                </Tip>
              ))}
            </div>
          )}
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
