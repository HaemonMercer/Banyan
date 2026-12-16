// 編輯主題和版面時左邊的清單（設計圖 97b、98）：最上面是「主題」，下面是各個版面。點一個就編輯它，雙擊改名，拖曳換順序。
import { Fragment, useEffect, useRef, useState } from "react";
import { Icon } from "../../ui/Icon";
import type { Layout, SlideFile } from "./file";
import { Thumb, TopThumb } from "./LayoutMenu";
import { PLAN_NAME_MAX } from "./plan";
import type { Look } from "./theme";

const W = 168;
interface Props {
  file: SlideFile;
  look?: Look | null;
  list: Layout[];
  /** 主題的名字 */
  theme: string;
  used: Map<string, number>;
  pick: string | null;
  onPick(part: string): void;
  /** 正在改名的 */
  naming: string | null;
  setNaming(part: string | null): void;
  onName(part: string, name: string): void;
  /** 放到 before 前面；null 是最後 */
  onMove(part: string, before: string | null): void;
  onMenu(part: string, x: number, y: number): void;
  onAdd(): void;
}

export default function PlanList({ file, look, list, theme, used, pick, onPick, naming, setNaming, onName, onMove, onMenu, onAdd }: Props) {
  const ref = useRef<HTMLElement>(null);
  /** 拖曳中：放在哪一個前面 */
  const [over, setOver] = useState<{ part: string; end: boolean } | null>(null);
  useEffect(() => {
    ref.current?.querySelector(".pl-item.on")?.scrollIntoView({ block: "nearest" });
  }, [pick, list.length]);
  const drag = (l: Layout, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const start = e.clientY;
    // 只在同一組母片裡換順序
    const mates = list.filter((x) => x.master === l.master);
    let to: number | null = null;
    const mv = (m: PointerEvent) => {
      if (to === null && Math.abs(m.clientY - start) < 6) return;
      const at = mates.findIndex((x) => {
        const r = ref.current?.querySelector(`[data-plan="${CSS.escape(x.part)}"]`)?.getBoundingClientRect();
        return r && m.clientY < r.top + r.height / 2;
      });
      to = at < 0 ? mates.length : at;
      setOver(at < 0 ? { part: mates[mates.length - 1].part, end: true } : { part: mates[at].part, end: false });
    };
    const end = (u: Event) => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setOver(null);
      const from = mates.indexOf(l);
      if (to === null || u.type !== "pointerup" || to === from || to === from + 1) return;
      onMove(l.part, mates[to]?.part ?? null);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  return (
    <nav ref={ref} className="pl-list" aria-label="主題和版面">
      <div className="pl-scroll">
        {list.map((l, i) => {
          const n = used.get(l.part) ?? 0;
          const { master } = l;
          return (
            <Fragment key={l.part}>
            {list[i - 1]?.master !== master && (
              <div className={`pl-item top${master.part === pick ? " on" : ""}${i ? " first" : ""}`} data-top={master.part} onPointerDown={() => onPick(master.part)} onContextMenu={(e) => (e.preventDefault(), e.stopPropagation())}>
                <TopThumb file={file} top={master} look={look} w={W} />
                <div>
                  <b>主題</b>
                  <span title={theme}>{theme}</span>
                </div>
              </div>
            )}
            <div
              data-plan={l.part}
              className={`pl-item${l.part === pick ? " on" : ""}${over?.part === l.part ? (over.end ? " below" : " above") : ""}`}
              onPointerDown={(e) => {
                if ((e.target as Element).closest("input")) return;
                onPick(l.part);
                drag(l, e);
              }}
              onDoubleClick={() => setNaming(l.part)}
              onContextMenu={(e) => {
                if ((e.target as Element).closest("input")) return e.stopPropagation();
                e.preventDefault();
                e.stopPropagation();
                onPick(l.part);
                onMenu(l.part, e.clientX, e.clientY);
              }}
            >
              <Thumb file={file} layout={l} look={look} w={W} />
              <div>
                {naming === l.part ? (
                  <input
                    autoFocus
                    aria-label="版面的名稱"
                    defaultValue={l.name}
                    maxLength={PLAN_NAME_MAX}
                    onFocus={(e) => e.target.select()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === "Escape") e.currentTarget.value = l.name;
                      if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
                    }}
                    onBlur={(e) => (onName(l.part, e.target.value.trim()), setNaming(null))}
                  />
                ) : (
                  <b title={l.name}>{l.name || "未命名版面"}</b>
                )}
                <span>{n ? `${n} 張在用` : "沒有在用"}</span>
              </div>
            </div>
            </Fragment>
          );
        })}
      </div>
      <button className="pl-add" onClick={onAdd}>
        <Icon name="plus" size={14} />
        新增版面
      </button>
    </nav>
  );
}
