// 白板畫布：平移縮放、新增、選取、拖曳、調整大小、連線、拖放、複製貼上。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as A from "../store/actions";
import type { BoxItem, EdgeItem, Item, Rect } from "../store/model";
import { isBox } from "../store/model";
import { useApp, useSnapshot } from "./app-state";
import {
  bounds,
  clampZoom,
  contains,
  edgeGeom,
  fitCamera,
  hits,
  intersects,
  rectFrom,
  toWorld,
  type Camera,
  type Point,
} from "./geometry";
import { ItemView } from "./ItemView";

export const CARD_DRAG = "application/x-banyan-card";
export const BOARD_DRAG = "application/x-banyan-board";

/** 縮到比這個小，卡片只顯示標題 */
const LOD_ZOOM = 0.45;
const DEFAULT_SIZE: Record<BoxItem["type"], { w: number; h: number | null }> = {
  card: { w: 280, h: null },
  text: { w: 220, h: null },
  section: { w: 560, h: 380 },
  board: { w: 220, h: 120 },
};

type Drag =
  | { kind: "pan"; start: Point; cam: Camera }
  | { kind: "marquee"; start: Point; now: Point; base: Set<string> }
  | { kind: "move"; start: Point; ids: string[]; dx: number; dy: number; moved: boolean }
  | { kind: "resize"; id: string; start: Point; w: number; h: number; dw: number; dh: number }
  | { kind: "connect"; from: string; now: Point };

let clipboard: A.Clip | null = null;

function loadCam(boardId: string): Camera {
  try {
    const v = JSON.parse(localStorage.getItem(`banyan.cam.${boardId}`) ?? "");
    if (typeof v?.z === "number") return v;
  } catch {
    /* 沒存過 */
  }
  return { x: 0, y: 0, z: 1 };
}

export function Canvas() {
  const app = useApp();
  const { store, boardId, selection, setSelection, tool, setTool } = app;
  const snap = useSnapshot(store);
  const items = snap.items[boardId] ?? {};
  const rootRef = useRef<HTMLDivElement>(null);
  const [cam, setCam] = useState<Camera>(() => loadCam(boardId));
  const camRef = useRef(cam);
  camRef.current = cam;
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const [editing, setEditing] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [space, setSpace] = useState(false);
  const [heights, setHeights] = useState<Record<string, number>>({});

  // 切換白板時換成那個白板的相機位置
  useEffect(() => {
    setCam(loadCam(boardId));
    setEditing(null);
  }, [boardId]);
  useEffect(() => {
    const t = setTimeout(() => localStorage.setItem(`banyan.cam.${boardId}`, JSON.stringify(cam)), 300);
    return () => clearTimeout(t);
  }, [cam, boardId]);

  const onMeasure = useCallback((id: string, h: number) => {
    setHeights((prev) => (prev[id] === h ? prev : { ...prev, [id]: h }));
  }, []);

  const boxes = useMemo(() => Object.values(items).filter(isBox).sort((a, b) => a.z - b.z), [items]);
  const edges = useMemo(() => Object.values(items).filter((i): i is EdgeItem => i.type === "edge"), [items]);

  /** 物件的實際範圍（含拖曳中的位移） */
  const rectOf = useCallback(
    (it: BoxItem): Rect => {
      let { x, y, w } = it;
      let h = it.h ?? heights[it.id] ?? 80;
      const d = drag;
      if (d?.kind === "move" && d.ids.includes(it.id)) {
        x += d.dx;
        y += d.dy;
      }
      if (d?.kind === "resize" && d.id === it.id) {
        w = Math.max(80, d.w + d.dw);
        h = Math.max(40, d.h + d.dh);
      }
      return { x, y, w, h };
    },
    [heights, drag],
  );

  const capture = (e: React.PointerEvent) => {
    try {
      rootRef.current!.setPointerCapture(e.pointerId);
    } catch {
      /* 指標已經放開 */
    }
  };

  const screenPoint = (e: { clientX: number; clientY: number }): Point => {
    const r = rootRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const worldPoint = (e: { clientX: number; clientY: number }) => toWorld(camRef.current, screenPoint(e));

  const viewSize = () => {
    const r = rootRef.current?.getBoundingClientRect();
    return { w: r?.width ?? 800, h: r?.height ?? 600 };
  };

  const focusItem = useCallback(
    (id: string) => {
      const it = items[id];
      if (!it || !isBox(it)) return;
      const r = rectOf(it);
      const { w, h } = viewSize();
      const z = camRef.current.z;
      setCam({ z, x: w / 2 - (r.x + r.w / 2) * z, y: h / 2 - (r.y + r.h / 2) * z });
      setSelection(new Set([id]));
      setFlash(id);
      setTimeout(() => setFlash((f) => (f === id ? null : f)), 1200);
    },
    [items, rectOf, setSelection],
  );
  useEffect(() => {
    app.canvas.current = {
      focusItem,
      rectOf: (id) => {
        const it = items[id];
        return it && isBox(it) ? rectOf(it) : null;
      },
    };
  }, [app.canvas, focusItem, items, rectOf]);

  // ---------- 縮放 ----------
  const zoomAt = useCallback((p: Point, z: number) => {
    setCam((c) => {
      const nz = clampZoom(z);
      return { z: nz, x: p.x - ((p.x - c.x) / c.z) * nz, y: p.y - ((p.y - c.y) / c.z) * nz };
    });
  }, []);

  useEffect(() => {
    const el = rootRef.current!;
    const onWheel = (e: WheelEvent) => {
      // 卡片內容可以捲動時讓它自己捲
      if (!e.ctrlKey && !e.metaKey && (e.target as HTMLElement).closest(".scrollable")) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        zoomAt({ x: e.clientX - r.left, y: e.clientY - r.top }, camRef.current.z * Math.exp(-e.deltaY * 0.01));
      } else {
        setCam((c) => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY }));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const fitAll = useCallback(() => {
    const b = bounds(boxes.map(rectOf));
    const { w, h } = viewSize();
    if (b) setCam(fitCamera(b, w, h));
    else setCam({ x: 0, y: 0, z: 1 });
  }, [boxes, rectOf]);

  const resetZoom = useCallback(() => {
    const { w, h } = viewSize();
    zoomAt({ x: w / 2, y: h / 2 }, 1);
  }, [zoomAt]);

  // ---------- 新增 ----------
  const place = (type: BoxItem["type"], at: Point) => {
    store.undo.stopCapturing();
    const size = DEFAULT_SIZE[type];
    const pos = { x: at.x - size.w / 2, y: at.y - (size.h ?? 60) / 2, ...size };
    let id: string;
    if (type === "card") {
      const cardId = A.createCard(store);
      id = A.addItem(store, boardId, { type, cardId, ...pos }).id;
    } else if (type === "text") {
      id = A.addItem(store, boardId, { type, text: "", ...pos }).id;
    } else if (type === "section") {
      id = A.addItem(store, boardId, { type, title: "區塊", ...pos }).id;
    } else {
      const sub = A.createBoard(store);
      id = A.addItem(store, boardId, { type, boardId: sub, ...pos }).id;
    }
    setSelection(new Set([id]));
    if (type !== "board") setEditing(id);
  };

  // ---------- 指標 ----------
  const topBoxAt = (p: Point, except?: string): BoxItem | null => {
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      if (b.id !== except && hits(rectOf(b), p)) return b;
    }
    return null;
  };

  const onBackgroundDown = (e: React.PointerEvent) => {
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains("world")) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    setEditing(null);
    capture(e);
    if (e.button === 1 || space) {
      setDrag({ kind: "pan", start: screenPoint(e), cam });
      return;
    }
    if (e.button !== 0) return;
    if (tool !== "select") {
      place(tool, worldPoint(e));
      setTool("select");
      return;
    }
    const p = worldPoint(e);
    const base = e.shiftKey ? new Set(selection) : new Set<string>();
    setSelection(base);
    setDrag({ kind: "marquee", start: p, now: p, base });
  };

  /** 拖動區塊時，區塊範圍內的物件一起移動 */
  const withSectionContents = (ids: string[]) => {
    const out = new Set(ids);
    for (const id of ids) {
      const it = items[id];
      if (!it || it.type !== "section") continue;
      const sr = rectOf(it);
      for (const b of boxes) if (b.id !== id && contains(sr, rectOf(b))) out.add(b.id);
    }
    return [...out];
  };

  const onItemDown = (e: React.PointerEvent, id: string) => {
    if (e.button === 1 || space) return onBackgroundDown(e);
    if (e.button !== 0 || editing === id) return;
    e.stopPropagation();
    capture(e);
    let sel = selection;
    if (e.shiftKey) {
      sel = new Set(selection);
      if (sel.has(id)) sel.delete(id);
      else sel.add(id);
      setSelection(sel);
    } else if (!selection.has(id)) {
      sel = new Set([id]);
      setSelection(sel);
    }
    if (editing && editing !== id) setEditing(null);
    const moving = [...sel].filter((i) => items[i] && isBox(items[i]));
    if (!moving.length || !sel.has(id)) return;
    store.undo.stopCapturing();
    A.bringToFront(store, boardId, moving);
    setDrag({ kind: "move", start: worldPoint(e), ids: withSectionContents(moving), dx: 0, dy: 0, moved: false });
  };

  const onResizeDown = (e: React.PointerEvent, id: string) => {
    e.stopPropagation();
    const it = items[id];
    if (!it || !isBox(it)) return;
    capture(e);
    const r = rectOf(it);
    setDrag({ kind: "resize", id, start: worldPoint(e), w: r.w, h: r.h, dw: 0, dh: 0 });
  };

  const onConnectDown = (e: React.PointerEvent, id: string) => {
    e.stopPropagation();
    capture(e);
    setDrag({ kind: "connect", from: id, now: worldPoint(e) });
  };

  const onMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.kind === "pan") {
      const p = screenPoint(e);
      setCam({ ...d.cam, x: d.cam.x + p.x - d.start.x, y: d.cam.y + p.y - d.start.y });
      return;
    }
    const p = worldPoint(e);
    if (d.kind === "marquee") {
      const r = rectFrom(d.start, p);
      const sel = new Set(d.base);
      for (const b of boxes) {
        const br = rectOf(b);
        if (b.type === "section" ? contains(r, br) : intersects(r, br)) sel.add(b.id);
      }
      setSelection(sel);
      setDrag({ ...d, now: p });
    } else if (d.kind === "move") {
      const dx = p.x - d.start.x;
      const dy = p.y - d.start.y;
      setDrag({ ...d, dx, dy, moved: d.moved || Math.hypot(dx, dy) * cam.z > 3 });
    } else if (d.kind === "resize") {
      setDrag({ ...d, dw: p.x - d.start.x, dh: p.y - d.start.y });
    } else if (d.kind === "connect") {
      setDrag({ ...d, now: p });
    }
  };

  const onUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    setDrag(null);
    if (!d) return;
    if (d.kind === "move" && d.moved) {
      const patches: Record<string, Partial<Item>> = {};
      for (const id of d.ids) {
        const it = items[id];
        if (it && isBox(it)) patches[id] = { x: it.x + d.dx, y: it.y + d.dy };
      }
      A.updateItems(store, boardId, patches);
      store.undo.stopCapturing();
    } else if (d.kind === "resize") {
      const it = items[d.id];
      if (it && isBox(it)) {
        A.updateItem(store, boardId, d.id, { w: Math.max(80, d.w + d.dw), h: Math.max(40, d.h + d.dh) });
        store.undo.stopCapturing();
      }
    } else if (d.kind === "connect") {
      const target = topBoxAt(worldPoint(e), d.from);
      if (target) {
        store.undo.stopCapturing();
        const { id } = A.addItem(store, boardId, {
          type: "edge",
          from: d.from,
          to: target.id,
          label: "",
          arrow: "end",
          style: "curve",
          color: "default",
        });
        setSelection(new Set([id]));
      }
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains("world")) return;
    place("card", worldPoint(e));
  };

  // ---------- 拖放（卡片庫、白板列表） ----------
  const onDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes(CARD_DRAG) || e.dataTransfer.types.includes(BOARD_DRAG)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  };
  const onDrop = (e: React.DragEvent) => {
    const p = worldPoint(e);
    const cardId = e.dataTransfer.getData(CARD_DRAG);
    const sub = e.dataTransfer.getData(BOARD_DRAG);
    store.undo.stopCapturing();
    if (cardId) {
      e.preventDefault();
      const size = DEFAULT_SIZE.card;
      const r = A.addItem(store, boardId, { type: "card", cardId, x: p.x - size.w / 2, y: p.y - 30, ...size });
      if (r.existed) focusItem(r.id);
      else setSelection(new Set([r.id]));
    } else if (sub && sub !== boardId) {
      e.preventDefault();
      const size = DEFAULT_SIZE.board;
      const r = A.addItem(store, boardId, { type: "board", boardId: sub, x: p.x - size.w / 2, y: p.y - 60, ...size });
      setSelection(new Set([r.id]));
    }
  };

  // ---------- 鍵盤 ----------
  useEffect(() => {
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) store.undo.redo();
        else store.undo.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        store.undo.redo();
        return;
      }
      if (typing(e.target)) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      if (e.key === " " && !e.repeat) {
        setSpace(true);
        e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        setSelection(new Set());
        setEditing(null);
        setTool("select");
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selection.size) {
          store.undo.stopCapturing();
          A.removeItems(store, boardId, [...selection]);
          setSelection(new Set());
        }
      } else if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelection(new Set(Object.keys(items)));
      } else if (mod && e.key.toLowerCase() === "c") {
        const picked = Object.values(items).filter((i) =>
          i.type === "edge" ? selection.has(i.from) && selection.has(i.to) : selection.has(i.id),
        );
        if (picked.length) clipboard = { sourceBoard: boardId, items: picked };
      } else if (mod && e.key.toLowerCase() === "v") {
        if (!clipboard) return;
        e.preventDefault();
        store.undo.stopCapturing();
        let dx = 24;
        let dy = 24;
        if (clipboard.sourceBoard !== boardId) {
          const b = bounds(clipboard.items.filter(isBox).map((i) => ({ x: i.x, y: i.y, w: i.w, h: i.h ?? 80 })));
          const { w, h } = viewSize();
          const c = toWorld(camRef.current, { x: w / 2, y: h / 2 });
          if (b) {
            dx = c.x - (b.x + b.w / 2);
            dy = c.y - (b.y + b.h / 2);
          }
        }
        const created = A.paste(store, boardId, clipboard, dx, dy);
        if (clipboard.sourceBoard === boardId) {
          // 再貼一次時接著往下排
          clipboard = {
            ...clipboard,
            items: clipboard.items.map((i) => (isBox(i) ? { ...i, x: i.x + 24, y: i.y + 24 } : i)),
          };
        }
        setSelection(new Set(created));
      } else if (mod && e.key === "0") {
        e.preventDefault();
        resetZoom();
      } else if (e.shiftKey && e.code === "Digit1") {
        fitAll();
      } else if (!mod && !e.altKey) {
        const t = ({ v: "select", c: "card", t: "text", s: "section", b: "board" } as const)[e.key.toLowerCase()];
        if (t) setTool(t);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === " ") setSpace(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [store, boardId, items, selection, setSelection, setTool, fitAll, resetZoom]);

  // 被刪掉的物件從選取裡拿掉
  useLayoutEffect(() => {
    const alive = [...selection].filter((id) => items[id]);
    if (alive.length !== selection.size) setSelection(new Set(alive));
  }, [items, selection, setSelection]);

  // ---------- 畫面 ----------
  const byId = (id: string) => {
    const it = items[id];
    return it && isBox(it) ? it : null;
  };
  const lod = cam.z < LOD_ZOOM;
  const single = selection.size === 1 ? [...selection][0] : null;
  const marquee = drag?.kind === "marquee" ? rectFrom(drag.start, drag.now) : null;

  const cursor = drag?.kind === "pan" ? "grabbing" : space ? "grab" : tool !== "select" ? "crosshair" : "default";

  return (
    <div
      ref={rootRef}
      className="canvas"
      style={{ cursor, backgroundPosition: `${cam.x}px ${cam.y}px`, backgroundSize: `${24 * cam.z}px ${24 * cam.z}px` }}
      onPointerDown={onBackgroundDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => setDrag(null)}
      onDoubleClick={onDoubleClick}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div className="world" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})` }}>
        <svg className="edges">
          {edges.map((ed) => {
            const a = byId(ed.from);
            const b = byId(ed.to);
            if (!a || !b) return null;
            const g = edgeGeom(rectOf(a), rectOf(b), ed.style, ed.arrow);
            const sel = selection.has(ed.id);
            return (
              <g key={ed.id} className={`edge c-${ed.color}${sel ? " selected" : ""}`}>
                <path
                  d={g.d}
                  className="edge-hit"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setEditing(null);
                    if (e.shiftKey) {
                      const s = new Set(selection);
                      if (s.has(ed.id)) s.delete(ed.id);
                      else s.add(ed.id);
                      setSelection(s);
                    } else setSelection(new Set([ed.id]));
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditing(ed.id);
                  }}
                />
                <path d={g.d} className="edge-line" />
                {g.heads.map((h, i) => (
                  <polygon key={i} points={h} className="edge-head" />
                ))}
              </g>
            );
          })}
          {drag?.kind === "connect" && byId(drag.from) && (
            <path className="edge-line connecting" d={edgeGeom(rectOf(byId(drag.from)!), drag.now, "straight", "none").d} />
          )}
        </svg>
        {edges.map((ed) => {
          const a = byId(ed.from);
          const b = byId(ed.to);
          if (!a || !b || (!ed.label && editing !== ed.id)) return null;
          const { mid } = edgeGeom(rectOf(a), rectOf(b), ed.style, ed.arrow);
          return (
            <div
              key={ed.id}
              className={`edge-label${selection.has(ed.id) ? " selected" : ""}`}
              style={{ left: mid.x, top: mid.y }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setSelection(new Set([ed.id]));
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setEditing(ed.id);
              }}
            >
              {editing === ed.id ? (
                <input
                  autoFocus
                  defaultValue={ed.label}
                  placeholder="標籤"
                  onBlur={(e) => {
                    A.updateItem(store, boardId, ed.id, { label: e.currentTarget.value });
                    setEditing(null);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                />
              ) : (
                ed.label
              )}
            </div>
          );
        })}
        {boxes.map((it) => (
          <ItemView
            key={it.id}
            item={it}
            rect={rectOf(it)}
            autoHeight={it.h === null && !(drag?.kind === "resize" && drag.id === it.id)}
            selected={selection.has(it.id)}
            single={single === it.id}
            editing={editing === it.id}
            flash={flash === it.id}
            lod={lod}
            dragging={drag?.kind === "move" && drag.moved && drag.ids.includes(it.id)}
            onDown={onItemDown}
            onResizeDown={onResizeDown}
            onConnectDown={onConnectDown}
            setEditing={setEditing}
            onMeasure={onMeasure}
          />
        ))}
        {marquee && (
          <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />
        )}
      </div>
      <div className="zoom" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <button title="縮小" onClick={() => zoomAt({ x: viewSize().w / 2, y: viewSize().h / 2 }, cam.z / 1.25)}>
          −
        </button>
        <button className="zoom-value" title="回到 100%（⌘0）" onClick={resetZoom}>
          {Math.round(cam.z * 100)}%
        </button>
        <button title="放大" onClick={() => zoomAt({ x: viewSize().w / 2, y: viewSize().h / 2 }, cam.z * 1.25)}>
          +
        </button>
        <button title="縮放到全部（⇧1）" onClick={fitAll}>
          全部
        </button>
      </div>
    </div>
  );
}
