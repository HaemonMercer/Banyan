import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PlusIcon, WhiteboardIcon } from "../editor/icons";

/** 放到哪個 Desk 檔案的白板：既有的檔案，或新增一個（日記的白板、All cards 用） */
export function DeskMenu(props: {
  x: number;
  y: number;
  /** y 是選單的下緣（往上開，Card Library 下方的選取列用） */
  above?: boolean;
  files: string[];
  onPick: (file: string | null) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState({ left: props.x, top: props.y });
  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const r = el.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(props.x, h.width - r.width - 8)),
      top: Math.max(8, Math.min(props.above ? props.y - r.height : props.y, h.height - r.height - 8)),
    });
  }, [props.x, props.y, props.above]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.(".bt-send, .jc-add, .cl-sel-desk")) props.onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key);
    };
  });
  const q = query.trim().toLowerCase();
  const files = props.files.filter((f) => !q || f.toLowerCase().includes(q));
  return (
    <div className="popover block-menu board-menu send-menu desk-menu" ref={ref} style={pos} onPointerDown={(e) => e.stopPropagation()}>
      <div className="popover-title">Add to a Desk whiteboard</div>
      {props.files.length > 6 && (
        <input
          className="desk-menu-search"
          value={query}
          placeholder="Find a file"
          spellCheck={false}
          autoFocus
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" && files[0]) props.onPick(files[0]);
            if (e.key === "Escape") props.onClose();
          }}
        />
      )}
      <div className="desk-menu-list">
        {files.map((f) => (
          <button key={f} onClick={() => props.onPick(f)}>
            <span className="glyph">
              <WhiteboardIcon />
            </span>
            <span className="label">{f}</span>
          </button>
        ))}
      </div>
      {props.files.length > 0 && <div className="popover-sep" />}
      <button onClick={() => props.onPick(null)}>
        <span className="glyph">
          <PlusIcon />
        </span>
        <span className="label">New Desk file</span>
      </button>
    </div>
  );
}
