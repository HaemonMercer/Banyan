import { useEffect, useRef, useState, type PointerEvent } from "react";
import { spanOf, type LineSel } from "./codeText";

/** 一次最多畫幾行（大檔案先畫一部分；選取或標出的行一定畫到） */
const LIMIT = 4000;

/**
 * 一行一行的程式碼（上色後的 HTML，`codeText.ts` 的 `highlightLines`）：筆記的程式碼引用用
 * （挑選框的預覽、提交裡的整個檔案、引用的預覽卡）。給了 onSel 就能選行：點行選一行、Shift 加點延伸、拖曳選一段，
 * 再點一次選好的那一行取消。拖曳用指標事件（`data-line`）。
 */
export function CodeLines(props: {
  lines: string[];
  /** lines[0] 的行號 */
  first?: number;
  sel?: LineSel | null;
  onSel?: (s: LineSel | null) => void;
  /** 標出的行（引用指到的） */
  focus?: LineSel | null;
  /** 這一行捲到中間（換了才捲） */
  scrollTo?: number | null;
  className?: string;
}) {
  const first = props.first ?? 1;
  const root = useRef<HTMLDivElement>(null);
  const anchor = useRef<number | null>(null);
  const [all, setAll] = useState(false);
  const need = Math.max(props.sel?.end ?? 0, props.focus?.end ?? 0, props.scrollTo ?? 0) - first + 50;
  const count = all ? props.lines.length : Math.min(props.lines.length, Math.max(LIMIT, need));

  useEffect(() => {
    if (!props.scrollTo) return;
    const el = root.current?.querySelector(`[data-line="${props.scrollTo}"]`);
    // 在捲動容器裡捲到中間（不要讓整頁一起捲）
    const box = root.current?.closest(".gn-scroll") ?? root.current;
    if (el instanceof HTMLElement && box instanceof HTMLElement) box.scrollTop = el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2;
  }, [props.scrollTo, props.lines]);

  const lineAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-line]");
    return el && root.current?.contains(el) ? Number(el.dataset.line) : null;
  };
  const down = (e: PointerEvent, n: number) => {
    if (!props.onSel || e.button !== 0) return;
    e.preventDefault();
    const sel = props.sel;
    if (e.shiftKey && anchor.current !== null) {
      props.onSel(spanOf(anchor.current, n));
      return;
    }
    if (sel && sel.start === n && sel.end === n) {
      anchor.current = null;
      props.onSel(null);
      return;
    }
    anchor.current = n;
    props.onSel({ start: n, end: n });
    const from = n;
    const move = (ev: globalThis.PointerEvent) => {
      const at = lineAt(ev.clientX, ev.clientY);
      if (at !== null) props.onSel?.(spanOf(from, at));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const inside = (s: LineSel | null | undefined, n: number) => !!s && n >= s.start && n <= s.end;
  return (
    <div className={`gd gn-lines${props.onSel ? " pickable" : ""}${props.className ? ` ${props.className}` : ""}`} ref={root}>
      {props.lines.slice(0, count).map((html, i) => {
        const n = first + i;
        return (
          <div
            key={n}
            data-line={n}
            className={`gd-line ctx gn-plain${inside(props.sel, n) ? " on" : ""}${inside(props.focus, n) ? " focus" : ""}`}
            onPointerDown={(e) => down(e, n)}
          >
            <span className="gd-no">{n}</span>
            <span className="gd-text" dangerouslySetInnerHTML={{ __html: html || " " }} />
          </div>
        );
      })}
      {count < props.lines.length && (
        <button className="gd-more" onClick={() => setAll(true)}>
          Show all {props.lines.length} lines
        </button>
      )}
    </div>
  );
}
