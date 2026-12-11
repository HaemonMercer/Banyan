// 白板表格（spec「白板表格」，設計圖 45–45c）。一次只有一格是編輯器，其他格只是顯示。
import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Selection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { CellText, LinkTips, RichEditor, type CaretAt, type CellKeys } from "../editor/RichEditor";
import type { TableItem } from "../store/model";
import * as T from "../store/table";
import { useApp } from "./app-state";
import { Pop, Row, Sep } from "./database/Pop";
import { Icon } from "./Icon";

interface Props {
  item: TableItem;
  /** 現在的寬度（拖角改大小時和 item.w 不一樣） */
  w: number;
  selected: boolean;
  editing: boolean;
  lod: boolean;
  /** 雙擊的位置；按 Enter 進入編輯時沒有 */
  caretAt: CaretAt | null;
  /** 別人正在編輯的格子：「列 id:欄 id」 */
  watched: string;
  setEditing(id: string | null): void;
}

interface Cell {
  r: string;
  c: string;
  caret: "start" | "end" | CaretAt;
}

/** 拖曳把手換順序：to 是拿掉自己之後的位置，line 是藍線的位置，at 是跟著游標的那一份的位置（表格座標） */
interface LineDrag {
  axis: T.Axis;
  id: string;
  to: number;
  line: number;
  at: number;
}

const stop = (e: React.SyntheticEvent) => e.stopPropagation();
/** 按把手時不要搶走格子裡的焦點 */
const quiet = { onMouseDown: (e: React.MouseEvent) => e.preventDefault(), onDoubleClick: stop };

export function TableView({ item, w, selected, editing, lod, caretAt, watched, setEditing }: Props) {
  const { store, boardId, toast } = useApp();
  const { cols, rows } = item;
  const ref = useRef<HTMLDivElement>(null);
  const [cell, setCell] = useState<Cell | null>(null);
  const [hover, setHover] = useState<{ r: string; c: string } | null>(null);
  const [menu, setMenu] = useState<{ axis: T.Axis; id: string; at: DOMRect } | null>(null);
  const [drag, setDrag] = useState<LineDrag | null>(null);
  const [resize, setResize] = useState<{ c: string; w: number } | null>(null);
  const tools = (selected || editing) && !lod && !store.readOnly;

  const widths = (w === item.w ? cols.map((c) => c.w) : T.scaleCols(cols, w)).map((v, i) => (resize?.c === cols[i].id ? resize.w : v));
  const lefts = widths.map((_, i) => widths.slice(0, i).reduce((a, b) => a + b, 0));
  const total = widths.reduce((a, b) => a + b, 0);

  // 開始編輯：雙擊的那一格，沒有就是左上角
  const alive = !!cell && rows.some((r) => r.id === cell.r) && cols.some((c) => c.id === cell.c);
  useLayoutEffect(() => {
    if (!editing) return setCell(null);
    if (cell && !alive) return setEditing(null); // 正在編輯的那一列被刪掉了
    if (cell) return;
    const el = caretAt && document.elementFromPoint(caretAt.x, caretAt.y)?.closest<HTMLElement>("[data-cell]");
    const hit = el && ref.current?.contains(el) ? el.dataset.cell!.split(":") : null;
    setCell(hit ? { r: hit[0], c: hit[1], caret: caretAt! } : { r: rows[0].id, c: cols[0].id, caret: "end" });
  }, [editing, cell, alive]);
  // 一格打的字自己算一步復原
  useEffect(() => {
    if (!cell) return;
    T.ensureCell(store, boardId, item.id, cell.r, cell.c);
    store.undo.stopCapturing();
    return () => store.undo.stopCapturing();
  }, [cell?.r, cell?.c]);

  const index = (id: string, list: { id: string }[]) => list.findIndex((x) => x.id === id);
  const goTo = (r: number, c: number, caret: "start" | "end") => setCell({ r: rows[r].id, c: cols[c].id, caret });

  const onKey = (e: KeyboardEvent, view: EditorView): boolean => {
    if (!cell) return false;
    const r = index(cell.r, rows);
    const c = index(cell.c, cols);
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") {
      setEditing(null);
      return true;
    }
    if (e.key === "Tab") {
      const n = r * cols.length + c + (e.shiftKey ? -1 : 1);
      if (n < 0) return true;
      if (n < rows.length * cols.length) goTo(Math.floor(n / cols.length), n % cols.length, "end");
      else {
        store.undo.stopCapturing();
        const line = T.addLine(store, boardId, item.id, "row", rows.length);
        if (line) setCell({ r: line, c: cols[0].id, caret: "end" });
      }
      return true;
    }
    if (e.key === "Enter" && !e.shiftKey && !mod) {
      if (r + 1 < rows.length) goTo(r + 1, c, "end");
      return true;
    }
    if (mod || e.shiftKey || e.altKey || !view.state.selection.empty) return false;
    const { doc, selection: sel } = view.state;
    if (e.key === "ArrowLeft" && c > 0 && sel.head <= Selection.atStart(doc).head) goTo(r, c - 1, "end");
    else if (e.key === "ArrowRight" && c + 1 < cols.length && sel.head >= Selection.atEnd(doc).head) goTo(r, c + 1, "start");
    else if (e.key === "ArrowUp" && r > 0 && sel.$head.index(0) === 0 && view.endOfTextblock("up")) goTo(r - 1, c, "end");
    else if (e.key === "ArrowDown" && r + 1 < rows.length && sel.$head.index(0) === doc.childCount - 1 && view.endOfTextblock("down")) goTo(r + 1, c, "end");
    else return false;
    return true;
  };

  const keys: CellKeys = {
    key: onKey,
    undo: (redo) => (redo ? store.undo.redo() : store.undo.undo()),
    paste: (data) => {
      const grid = T.parseTable(data.getData("text/html"), data.getData("text/plain"));
      if (!grid || !cell) return false;
      store.undo.stopCapturing();
      if (T.fillCells(store, boardId, item.id, cell.r, cell.c, grid)) toast(`最多 ${T.MAX_COLS} 欄、${T.MAX_ROWS} 列，多的部分沒有貼上`);
      store.undo.stopCapturing();
      return true;
    },
  };

  const add = (axis: T.Axis, at: number) => {
    store.undo.stopCapturing();
    T.addLine(store, boardId, item.id, axis, at);
    store.undo.stopCapturing();
  };

  /** 螢幕上的位置換成表格座標 */
  const local = (e: { clientX: number; clientY: number }) => {
    const el = ref.current!;
    const b = el.getBoundingClientRect();
    const z = b.width / el.offsetWidth || 1;
    return { x: (e.clientX - b.left) / z, y: (e.clientY - b.top) / z };
  };
  /** 每一欄（列）的起點，最後再加上終點 */
  const edgesOf = (axis: T.Axis): number[] => {
    if (axis === "col") return [...lefts, total];
    const els = rows.map((r) => ref.current!.querySelector<HTMLElement>(`[data-cell="${T.cellKey(r.id, cols[0].id)}"]`)!);
    const last = els[els.length - 1];
    return [...els.map((el) => el.offsetTop), last.offsetTop + last.offsetHeight];
  };

  const onGrip = (e: React.PointerEvent<HTMLElement>, axis: T.Axis, id: string) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const start = local(e);
    const from = index(id, axis === "col" ? cols : rows);
    const edges = edgesOf(axis);
    let now: LineDrag | null = null;
    const move = (ev: PointerEvent) => {
      const p = local(ev);
      const d = axis === "col" ? p.x - start.x : p.y - start.y;
      if (!now && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      const pos = axis === "col" ? p.x : p.y;
      // 游標過了哪幾個的中線，就放在它們後面
      let gap = 0;
      while (gap < edges.length - 1 && pos > (edges[gap] + edges[gap + 1]) / 2) gap++;
      if (gap === from || gap === from + 1) gap = from;
      now = { axis, id, to: gap > from ? gap - 1 : gap, line: edges[gap], at: edges[from] + d };
      setDrag({ ...now });
    };
    const end = (ev: PointerEvent) => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", esc, true);
      setDrag(null);
      if (ev.type !== "pointerup") return;
      if (!now) return setMenu({ axis, id, at: el.getBoundingClientRect() });
      if (now.to === from) return;
      store.undo.stopCapturing();
      T.moveLine(store, boardId, item.id, axis, id, now.to);
      store.undo.stopCapturing();
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopPropagation();
      ev.preventDefault();
      end(new PointerEvent("pointercancel"));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    window.addEventListener("keydown", esc, true);
  };

  const onColEdge = (e: React.PointerEvent<HTMLElement>, i: number) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const x0 = local(e).x;
    const c = cols[i].id;
    let next = widths[i];
    const move = (ev: PointerEvent) => {
      next = Math.max(T.MIN_COL, Math.round(cols[i].w + local(ev).x - x0));
      setResize({ c, w: next });
    };
    const end = (ev: PointerEvent) => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      setResize(null);
      if (ev.type === "pointerup" && next !== cols[i].w) setWidth(c, next);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };
  const setWidth = (c: string, v: number) => {
    store.undo.stopCapturing();
    T.setColWidths(store, boardId, item.id, { [c]: v });
    store.undo.stopCapturing();
  };

  const active = drag ? { r: drag.axis === "row" ? drag.id : "", c: drag.axis === "col" ? drag.id : "" } : menu ? { r: menu.axis === "row" ? menu.id : "", c: menu.axis === "col" ? menu.id : "" } : null;
  const at = active ?? hover;
  const hoverCol = at ? index(at.c, cols) : -1;
  const hoverRow = at ? index(at.r, rows) : -1;
  // 列的把手要知道那一列的高度，畫好之後才量得到
  const [rowSpot, setRowSpot] = useState<{ top: number; h: number } | null>(null);
  useLayoutEffect(() => {
    if (!tools || hoverRow < 0) return;
    const el = ref.current?.querySelector<HTMLElement>(`[data-cell="${T.cellKey(rows[hoverRow].id, cols[0].id)}"]`);
    if (el && (rowSpot?.top !== el.offsetTop || rowSpot.h !== el.offsetHeight)) setRowSpot({ top: el.offsetTop, h: el.offsetHeight });
  });

  const menuLine = menu && index(menu.id, menu.axis === "col" ? cols : rows);
  const run = (fn: () => void) => () => {
    setMenu(null);
    store.undo.stopCapturing();
    fn();
    store.undo.stopCapturing();
  };

  return (
    <div
      ref={ref}
      className={`tbl${editing ? " editing" : ""}`}
      style={{ width: total }}
      onPointerMove={(e) => {
        if (!tools || drag || menu || resize) return;
        const k = (e.target as HTMLElement).closest<HTMLElement>("[data-cell]")?.dataset.cell?.split(":");
        if (k && (k[0] !== hover?.r || k[1] !== hover.c)) setHover({ r: k[0], c: k[1] });
      }}
      onPointerLeave={() => !drag && !menu && setHover(null)}
    >
      <LinkTips>
        <div className="tbl-grid" style={{ gridTemplateColumns: widths.map((v) => `${v}px`).join(" ") }}>
          {rows.map((r, ri) =>
            cols.map((c, ci) => {
              const key = T.cellKey(r.id, c.id);
              const on = editing && alive && cell!.r === r.id && cell!.c === c.id;
              const head = (item.headRow && ri === 0) || (item.headCol && ci === 0);
              const hl = active && (active.r === r.id || active.c === c.id);
              return (
                <div
                  key={key}
                  data-cell={key}
                  className={`tbl-cell${head ? " head" : ""}${on ? " on" : ""}${hl ? (drag ? " moving" : " hl") : ""}`}
                  onPointerDown={editing ? stop : undefined}
                  onMouseDown={(e) => {
                    if (!editing || on || e.button !== 0) return;
                    e.preventDefault(); // 焦點交給新的編輯器
                    setCell({ r: r.id, c: c.id, caret: { x: e.clientX, y: e.clientY, scrollTop: 0 } });
                  }}
                >
                  {on ? (
                    <Editor item={item} cell={cell!} cellKeys={keys} />
                  ) : (
                    <CellBody store={store} boardId={boardId} id={item.id} r={r.id} c={c.id} text={item.cells[key] ?? ""} watch={watched.includes(key)} />
                  )}
                </div>
              );
            }),
          )}
        </div>
      </LinkTips>
      {tools && (
        <>
          {cols.map((c, i) => (
            <div
              key={c.id}
              className={`tbl-edge${resize?.c === c.id ? " on" : ""}`}
              style={{ left: lefts[i] + widths[i] }}
              onPointerDown={(e) => onColEdge(e, i)}
              onMouseDown={quiet.onMouseDown}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setWidth(c.id, T.COL_W);
              }}
            />
          ))}
          {hoverCol >= 0 && (
            <Grip axis="col" on={!!active} style={{ left: lefts[hoverCol] + widths[hoverCol] / 2 + (drag?.axis === "col" ? drag.at - lefts[hoverCol] : 0) }} onDown={(e) => onGrip(e, "col", cols[hoverCol].id)} />
          )}
          {hoverRow >= 0 && rowSpot && (
            <Grip axis="row" on={!!active} style={{ top: rowSpot.top + rowSpot.h / 2 + (drag?.axis === "row" ? drag.at - rowSpot.top : 0) }} onDown={(e) => onGrip(e, "row", rows[hoverRow].id)} />
          )}
          {drag && <div className={`tbl-drop ${drag.axis}`} style={drag.axis === "col" ? { left: drag.line } : { top: drag.line }} />}
          {drag && <Ghost key={drag.id} table={ref} drag={drag} />}
          {cols.length < T.MAX_COLS && (
            <button className="tbl-add col" aria-label="加一欄" onPointerDown={stop} {...quiet} onClick={() => add("col", cols.length)}>
              <Icon name="plus" size={14} />
            </button>
          )}
          {rows.length < T.MAX_ROWS && (
            <button className="tbl-add row" aria-label="加一列" onPointerDown={stop} {...quiet} onClick={() => add("row", rows.length)}>
              <Icon name="plus" size={14} />
            </button>
          )}
        </>
      )}
      {menu && menuLine !== null && menuLine >= 0 && (
        <Pop at={menu.at} onClose={() => setMenu(null)}>
          <Row icon={menu.axis === "col" ? "insL" : "insU"} label={menu.axis === "col" ? "在左邊插入" : "在上面插入"} onClick={run(() => T.addLine(store, boardId, item.id, menu.axis, menuLine))} />
          <Row icon={menu.axis === "col" ? "insR" : "insD"} label={menu.axis === "col" ? "在右邊插入" : "在下面插入"} onClick={run(() => T.addLine(store, boardId, item.id, menu.axis, menuLine + 1))} />
          <Sep />
          <Row
            icon="trash"
            danger
            disabled={(menu.axis === "col" ? cols : rows).length <= 1}
            label={menu.axis === "col" ? "刪除欄" : "刪除列"}
            onClick={run(() => T.removeLine(store, boardId, item.id, menu.axis, menu.id))}
          />
        </Pop>
      )}
    </div>
  );
}

function Grip({ axis, on, style, onDown }: { axis: T.Axis; on: boolean; style: React.CSSProperties; onDown(e: React.PointerEvent<HTMLElement>): void }) {
  return (
    <button className={`tbl-grip ${axis}${on ? " on" : ""}`} aria-label={axis === "col" ? "欄的選單" : "列的選單"} style={style} onPointerDown={onDown} {...quiet}>
      <Icon name="grip" size={14} />
    </button>
  );
}

/** 拖曳中跟著游標的那一欄（列） */
function Ghost({ table, drag }: { table: React.RefObject<HTMLDivElement | null>; drag: LineDrag }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const cells = [...table.current!.querySelectorAll<HTMLElement>("[data-cell]")].filter((el) => el.dataset.cell!.split(":")[drag.axis === "row" ? 0 : 1] === drag.id);
    const first = cells[0];
    const last = cells[cells.length - 1];
    const el = ref.current!;
    el.style.width = `${last.offsetLeft + last.offsetWidth - first.offsetLeft}px`;
    el.style.height = `${last.offsetTop + last.offsetHeight - first.offsetTop}px`;
    el.replaceChildren(
      ...cells.map((c) => {
        const copy = c.cloneNode(true) as HTMLElement;
        copy.removeAttribute("data-cell");
        copy.querySelectorAll("[contenteditable]").forEach((x) => x.removeAttribute("contenteditable"));
        copy.style.cssText = `position:absolute;left:${c.offsetLeft - first.offsetLeft}px;top:${c.offsetTop - first.offsetTop}px;width:${c.offsetWidth}px;height:${c.offsetHeight}px`;
        return copy;
      }),
    );
  }, []);
  return <div ref={ref} className="tbl-ghost" style={drag.axis === "col" ? { left: drag.at, top: 14 } : { left: 14, top: drag.at }} />;
}

function Editor({ item, cell, cellKeys }: { item: TableItem; cell: Cell; cellKeys: CellKeys }) {
  const { store, boardId } = useApp();
  const fragment = T.cellDoc(store, boardId, item.id, cell.r, cell.c);
  if (!fragment) return null;
  const spot = typeof cell.caret === "string" ? null : cell.caret;
  return (
    <RichEditor
      fragment={fragment}
      docId={`${item.id}/${T.cellKey(cell.r, cell.c)}`}
      className="cell-body"
      autoFocus={typeof cell.caret === "string" ? cell.caret : "end"}
      caretAt={spot}
      handles={false}
      cell={cellKeys}
    />
  );
}

/** 沒在編輯的格子。別人正在編輯的要看得到對方的游標 */
const CellBody = memo(function CellBody(p: { store: ReturnType<typeof useApp>["store"]; boardId: string; id: string; r: string; c: string; text: string; watch: boolean }) {
  // 復原之後格子會換成新的一份，所以每次資料變動都看一下
  const fragment = useSyncExternalStore(p.store.subscribe, () => T.cellDoc(p.store, p.boardId, p.id, p.r, p.c));
  if (!fragment) return null;
  if (p.watch) return <RichEditor watch fragment={fragment} className="cell-body" handles={false} cell={NO_KEYS} />;
  return <CellText fragment={fragment} className="cell-body" />;
});
const NO_KEYS: CellKeys = { key: () => false, undo: () => {}, paste: () => false };
