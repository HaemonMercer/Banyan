// PowerPoint 全螢幕右邊的新增列（Design/office-spec.md「新增列：快速放東西到投影片」，設計圖 93m、93m2）。
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MediaTileThumb } from "../../media/MediaBody";
import type { Media } from "../../store/model";
import { useApp, useSnapshot } from "../../ui/app-state";
import { Icon } from "../../ui/Icon";
import { Tip } from "../../ui/Menu";
import type { Tool } from "./insert";
import type { FrameKind } from "./plan";
import "./insert.css";

export type MenuKind = "shape" | "line" | "image" | "table";
type Kind = "select" | "text" | MenuKind | FrameKind;

const ART: Record<Kind | "add", string> = {
  select: '<path d="M6 4l12 7.5-5.2 1.3L10 18z"/>',
  text: '<path d="M5 7V5h14v2M12 5v14M9.5 19h5"/>',
  shape: '<path d="M13 8.5v-3A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H8"/><circle cx="14.5" cy="14.5" r="5.5"/>',
  line: '<path d="M5 19L19 5"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M5 17l5-4 3 2.5 3-2.5 4 3.5"/>',
  table: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16M4 14.5h16M10 5v14"/>',
  title: '<rect x="3.5" y="5" width="17" height="14" rx="2" stroke-dasharray="2.6 2.4"/><path d="M9 10V9h6v1M12 9v6"/>',
  body: '<rect x="3.5" y="5" width="17" height="14" rx="2" stroke-dasharray="2.6 2.4"/><path d="M7.5 9.5h9M7.5 12h9M7.5 14.5h5"/>',
  pic: '<rect x="3.5" y="5" width="17" height="14" rx="2" stroke-dasharray="2.6 2.4"/><path d="M6.5 15.5l3.5-3.5 2.5 2 2.5-2.5 2.5 2.5"/>',
  add: '<rect x="3.5" y="5" width="17" height="12" rx="2"/><path d="M12 8.2v5.6M9.2 11h5.6M8 20h8"/>',
};
export const TOOLS: { kind: Kind; label: string; code: string }[] = [
  { kind: "select", label: "選取", code: "KeyV" },
  { kind: "text", label: "文字", code: "KeyT" },
  { kind: "shape", label: "圖形", code: "KeyS" },
  { kind: "line", label: "線條", code: "KeyL" },
  { kind: "image", label: "圖片", code: "KeyI" },
  { kind: "table", label: "表格", code: "KeyG" },
];
/** 編輯版面時的（設計圖 97b） */
export const PLAN_TOOLS: typeof TOOLS = [
  TOOLS[0],
  { kind: "title", label: "標題框", code: "KeyT" },
  { kind: "body", label: "內文框", code: "KeyB" },
  { kind: "pic", label: "圖片框", code: "KeyP" },
  ...TOOLS.filter((t) => ["shape", "line", "image"].includes(t.kind)),
];
const FRAMES: Kind[] = ["title", "body", "pic"];
const SHAPES: [string, string, string][] = [
  ["rect", "方形", '<path d="M4 6h16v12H4z"/>'],
  ["roundRect", "圓角方形", '<rect x="4" y="6" width="16" height="12" rx="3.5"/>'],
  ["ellipse", "圓形", '<circle cx="12" cy="12" r="7.5"/>'],
  ["triangle", "三角形", '<path d="M12 5l8 14H4z"/>'],
  ["diamond", "菱形", '<path d="M12 4l8 8-8 8-8-8z"/>'],
  ["rightArrow", "箭頭", '<path d="M4 9.5h9V6l7 6-7 6v-3.5H4z"/>'],
  ["star5", "星形", '<path d="M12 4l2.4 5.2 5.6.6-4.2 3.8 1.2 5.6-5-2.8-5 2.8 1.2-5.6L4 9.8l5.6-.6z"/>'],
  ["wedgeRectCallout", "對話框", '<path d="M4 5.5h16v10h-9l-3.5 4v-4H4z"/>'],
];
const LINES: [string, string][] = [
  ["直線", ART.line],
  ["單箭頭", '<path d="M5 19L19 5M11 5h8v8"/>'],
  ["雙箭頭", '<path d="M5 19L19 5M12 5h7v7M5 12v7h7"/>'],
];
const MAX = { cols: 8, rows: 6 };

const Art = ({ d, size = 20 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={(1.45 * 24) / size} strokeLinecap="round" strokeLinejoin="round" aria-hidden dangerouslySetInnerHTML={{ __html: d }} />
);

interface Props {
  tool: Tool | null;
  menu: MenuKind | null;
  /** 點了外面：收起選單，工具還選著 */
  close(): void;
  /** 按工具：快捷鍵也走這裡 */
  press(kind: Kind): void;
  /** 在選單裡選好了 */
  choose(t: Tool): void;
  /** 圖片要先讀進來；null 是從電腦選 */
  image(id: string | null): void;
  addSlide(): void;
  /** 選版面再新增；at 是按鈕的位置 */
  addWith(at: DOMRect): void;
  /** 編輯版面；title：已經有標題框了 */
  plan?: { title: boolean; /** 正在改「主題」：框不能新增 */ top?: boolean };
}

export default function InsertBar({ tool, menu, close, press, choose, image, addSlide, addWith, plan }: Props) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const down = (e: Event) => !root.current?.contains(e.target as Node) && close();
    window.addEventListener("pointerdown", down, true);
    return () => window.removeEventListener("pointerdown", down, true);
  });
  const on = menu ?? (tool?.kind === "frame" ? tool.frame : tool?.kind) ?? "select";
  const shape = tool?.kind === "shape" ? tool.prst : null;
  const arrows = tool?.kind === "line" ? tool.arrows : null;
  const MENUS: Record<MenuKind, () => ReactNode> = {
    shape: () => (
      <div className="ins-menu ins-shapes">
        {SHAPES.map(([prst, name, d]) => (
          <button key={prst} className={shape === prst ? "on" : ""} aria-label={name} title={name} onClick={() => choose({ kind: "shape", prst })}>
            <Art d={d} size={23} />
          </button>
        ))}
      </div>
    ),
    line: () => (
      <div className="ins-menu ins-lines">
        {LINES.map(([name, d], i) => (
          <button key={name} className={arrows === i ? "on" : ""} onClick={() => choose({ kind: "line", arrows: i as 0 | 1 | 2 })}>
            <Art d={d} size={16} />
            {name}
          </button>
        ))}
      </div>
    ),
    image: () => <Images pick={image} />,
    table: () => <Grid pick={(cols, rows) => choose({ kind: "table", cols, rows })} />,
  };
  return (
    <div ref={root} className="ins-bar float" role="toolbar" aria-label="新增" aria-orientation="vertical" onPointerDown={(e) => !(e.target as Element).closest("input") && e.preventDefault()}>
      {(plan ? PLAN_TOOLS : TOOLS).map(({ kind, label, code }) => (
        <div key={kind} className={`ins-slot${plan && kind === "shape" ? " apart" : ""}`}>
          <Tip label={plan?.top && FRAMES.includes(kind) ? `${label}：在版面裡新增` : kind === "title" && plan?.title ? "標題框：每個版面一個" : label} shortcut={code.slice(3)}>
            <button className={`tool${on === kind ? " on" : ""}`} disabled={plan && ((kind === "title" && plan.title) || (plan.top && FRAMES.includes(kind)))} aria-label={label} aria-pressed={on === kind} onClick={() => press(kind)}>
              <Art d={ART[kind]} />
            </button>
          </Tip>
          {menu === kind && MENUS[menu]()}
        </div>
      ))}
      {!plan && <>
      <span className="ins-sep" />
      <Tip label="新增投影片">
        <button className="tool" aria-label="新增投影片" onClick={addSlide}>
          <Art d={ART.add} />
        </button>
      </Tip>
      <Tip label="選版面新增">
        <button className="ins-which" aria-label="選版面新增投影片" onClick={(e) => addWith(e.currentTarget.getBoundingClientRect())}>
          <Icon name="chevD" size={12} />
        </button>
      </Tip>
      </>}
    </div>
  );
}

/** 滑過選幾欄幾列 */
function Grid({ pick }: { pick(cols: number, rows: number): void }) {
  const [at, setAt] = useState({ c: 2, r: 2 });
  return (
    <div className="ins-menu ins-grid">
      <div>
        {Array.from({ length: MAX.cols * MAX.rows }, (_, i) => {
          const c = i % MAX.cols;
          const r = Math.floor(i / MAX.cols);
          return <button key={i} className={c <= at.c && r <= at.r ? "on" : ""} aria-label={`${c + 1} 欄 × ${r + 1} 列`} onPointerEnter={() => setAt({ c, r })} onFocus={() => setAt({ c, r })} onClick={() => pick(c + 1, r + 1)} />;
        })}
      </div>
      <span>
        {at.c + 1} 欄 × {at.r + 1} 列
      </span>
    </div>
  );
}

export function Images({ pick }: { pick(id: string | null): void }) {
  const { store } = useApp();
  const media = useSnapshot(store).media;
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const all: Media[] = Object.values(media).filter((m) => m.kind === "image").sort((a, b) => b.createdAt - a.createdAt);
  const list = all.filter((m) => m.name.toLowerCase().includes(q));
  return (
    <div className="ins-menu ins-images">
      <button className="ins-up" onClick={() => pick(null)}>
        <Icon name="upload" size={16} />
        上傳圖片
      </button>
      {all.length > 0 && (
        <>
          <div className="menu-sep" />
          <label className="ins-search">
            <Icon name="search" size={16} />
            <input value={query} placeholder="搜尋媒體庫" onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="ins-tiles">
            {list.map((m) => (
              <button key={m.id} title={m.name} aria-label={m.name || "圖片"} onClick={() => pick(m.id)}>
                <MediaTileThumb m={m} />
              </button>
            ))}
            {!list.length && <p>找不到圖片</p>}
          </div>
        </>
      )}
    </div>
  );
}
