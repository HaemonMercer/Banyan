// 表格外面的標頭和把手（設計圖 101）。座標是投影片自己的。
import { useRef } from "react";
import { useRows } from "../measure";
import TableFrame, { type FrameActs } from "../TableFrame";
import type { CtxItem } from "../../ui/ContextMenu";
import { tagOf, type SyncTag } from "../word/WordTable";
import type { Area } from "../tables";
import type { El } from "../xml";
import type { Box } from "./file";
import { sizesOf } from "./table";

/** sync：同步的表格（Design/office-spec.md「同步的表格」，設計圖 103b）；超出投影片時下面多一個提示 */
export default function TableMarks({ id, e, b, area, acts, sync, slideH, onMenu }: { id: string; e: El; b: Box; area: Area | null; acts: FrameActs; sync?: (SyncTag & { over?: CtxItem[] }) | null; slideH?: number; onMenu?(x: number, y: number, items: CtxItem[]): void }) {
  const ref = useRef<HTMLDivElement>(null);
  // 列高照畫面：字多的時候會比檔案裡寫的高
  const rows = useRows(() => ref.current?.closest("[data-slide]")?.querySelector<HTMLElement>(`.sl-own [data-shape="${id}"] table`), sizesOf(e, "row"), [id, e]);
  const H = rows.reduce((a, x) => a + x, 0);
  const W = sizesOf(e, "col").reduce((a, x) => a + x, 0);
  return (
    <div ref={ref}>
      <TableFrame live tint pieces={[{ x: b.x, y: b.y, cols: sizesOf(e, "col"), rows: rows.map((size, at) => ({ at, size })) }]} area={area} acts={acts} tag={onMenu && tagOf(sync ?? null, onMenu)} />
      {sync?.over && onMenu && slideH !== undefined && b.y + H > slideH + 0.5 && (
        <button
          className="tf-sync warn tf-over"
          style={{ left: b.x + W, top: b.y + H }}
          onPointerDown={(ev) => {
            ev.stopPropagation();
            ev.preventDefault();
            const r = ev.currentTarget.getBoundingClientRect();
            onMenu(r.left, r.bottom + 4, sync.over!);
          }}
        >
          <svg viewBox="0 0 24 24"><path d="m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3M12 9v4M12 17h.01" /></svg>
          <span>超出投影片</span>
          <svg viewBox="0 0 24 24" className="chev"><path d="m6 9 6 6 6-6" /></svg>
        </button>
      )}
    </div>
  );
}
