// 表格外面的標頭和把手（設計圖 101）。座標是投影片自己的。
import { useRef } from "react";
import { useRows } from "../measure";
import TableFrame, { type FrameActs } from "../TableFrame";
import type { Area } from "../tables";
import type { El } from "../xml";
import type { Box } from "./file";
import { sizesOf } from "./table";

export default function TableMarks({ id, e, b, area, acts }: { id: string; e: El; b: Box; area: Area | null; acts: FrameActs }) {
  const ref = useRef<HTMLDivElement>(null);
  // 列高照畫面：字多的時候會比檔案裡寫的高
  const rows = useRows(() => ref.current?.closest("[data-slide]")?.querySelector<HTMLElement>(`.sl-own [data-shape="${id}"] table`), sizesOf(e, "row"), [id, e]);
  return (
    <div ref={ref}>
      <TableFrame live tint pieces={[{ x: b.x, y: b.y, cols: sizesOf(e, "col"), rows: rows.map((size, at) => ({ at, size })) }]} area={area} acts={acts} />
    </div>
  );
}
