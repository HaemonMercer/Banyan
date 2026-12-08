import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CatalogIcon, PlusIcon } from "../editor/icons";
import { usePopoverClose } from "../ui/popover";
import { catalogNamed, cleanCatalogName, matchCatalogs, type Catalog } from "./catalogs";

/**
 * 選一個 Catalog（白板的 Insert ▾ → Catalog section、區段右鍵 File under a catalog…）：搜尋框＋既有的 Catalog，
 * 打的名字沒有同名的就多一列 New catalog “…”。外觀和文獻區段的 `CitePicker` 一樣（board.css 的 `.board-picker`）。
 */
export function CatalogPicker(props: {
  x: number;
  y: number;
  catalogs: Catalog[];
  /** 這個區段現在歸到的 Catalog（標 Filed） */
  current?: string;
  onPick: (id: string) => void;
  /** 新增一個（名稱已整理過） */
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => matchCatalogs(props.catalogs, query), [props.catalogs, query]);
  const name = cleanCatalogName(query);
  const canCreate = !!name && !catalogNamed(props.catalogs, name);
  // 列：既有的 Catalog，最後是新增
  const rows = shown.length + (canCreate ? 1 : 0);
  useEffect(() => {
    // 先選到不是現在這個的第一個；只有新增時選新增
    const i = shown.findIndex((c) => c.id !== props.current);
    setActive(i >= 0 ? i : canCreate ? shown.length : 0);
  }, [shown, canCreate, props.current]);
  useEffect(() => {
    ref.current?.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }, [active]);
  useEffect(() => {
    const focus = () => ref.current?.querySelector("input")?.focus({ preventScroll: true });
    focus();
    const t = setTimeout(focus, 30);
    return () => clearTimeout(t);
  }, []);
  const [pos, setPos] = useState({ left: props.x, top: props.y });
  useLayoutEffect(() => {
    const host = ref.current?.parentElement?.getBoundingClientRect();
    if (!host) return;
    setPos({
      left: Math.max(8, Math.min(props.x, host.width - 340 - 8)),
      top: Math.max(8, Math.min(props.y, host.height - 380 - 8)),
    });
  }, [props.x, props.y]);
  usePopoverClose(ref, props.onClose, { esc: false });
  const choose = (i: number) => {
    if (i < shown.length) props.onPick(shown[i].id);
    else if (canCreate) props.onCreate(name);
  };
  return (
    <div className="board-picker cite-picker popover" ref={ref} style={pos} role="dialog" aria-label="File under a catalog">
      <input
        value={query}
        placeholder={props.catalogs.length ? "File this section under a catalog, or name a new one" : "Name a new catalog"}
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, rows - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            choose(active);
          } else if (e.key === "Escape") {
            e.preventDefault();
            props.onClose();
          }
        }}
      />
      <div className="bp-list">
        {rows === 0 && <div className="popover-empty">{props.catalogs.length ? "No matching catalogs" : "Type a name to make your first catalog"}</div>}
        {shown.map((c, i) => (
          <button
            key={c.id}
            className={`${i === active ? "active" : ""}${c.id === props.current ? " cited" : ""}`}
            onMouseMove={() => i !== active && setActive(i)}
            onClick={() => choose(i)}
          >
            <span className="glyph">
              <CatalogIcon />
            </span>
            <span className="cp-text">
              <span className="label">{c.name}</span>
            </span>
            {c.id === props.current && <span className="bp-tag">Filed</span>}
          </button>
        ))}
        {canCreate && (
          <button
            className={`create${active === shown.length ? " active" : ""}`}
            onMouseMove={() => active !== shown.length && setActive(shown.length)}
            onClick={() => choose(shown.length)}
          >
            <span className="glyph">
              <PlusIcon />
            </span>
            <span className="cp-text">
              <span className="label">New catalog “{name}”</span>
            </span>
          </button>
        )}
      </div>
      <div className="popover-footer">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> choose
        </span>
        <span>
          <kbd>Enter</kbd> file
        </span>
        <span>
          <kbd>Esc</kbd> close
        </span>
      </div>
    </div>
  );
}
