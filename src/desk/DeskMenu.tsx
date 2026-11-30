import { useRef, useState } from "react";
import { PlusIcon, WhiteboardIcon } from "../editor/icons";
import { useMenuPosition, usePopoverClose } from "../ui/popover";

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
  const pos = useMenuPosition(ref, props.x, props.y, { above: props.above, within: "parent" });
  usePopoverClose(ref, props.onClose, { ignore: ".bt-send, .jc-add, .cl-sel-desk" });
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
