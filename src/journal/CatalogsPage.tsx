import { useMemo, useRef, useState } from "react";
import { BoardThumb } from "../desk/BoardThumb";
import { CatalogIcon, CloseIcon, OpenIcon, PencilIcon, PlusIcon, SearchIcon, TrashIcon } from "../editor/icons";
import { alertDialog, promptDialog, toast } from "../ui/dialogs";
import { Menu, MenuRow, MenuSep } from "../ui/Menu";
import {
  catalogNamed,
  catalogSectionIds,
  catalogUsage,
  cleanCatalogName,
  listCatalogs,
  matchCatalogs,
  parseCatalog,
  renameCatalogText,
  setSectionsCatalog,
  type Catalog,
} from "./catalogs";
import { dayBoardContent } from "./dayBoards";
import { dayTitle } from "./journal";
import type { Docs } from "./useJournals";
import "./cardLibrary.css";

/**
 * Card Library 的 Catalogs 頁（`{ kind: "cards", tab: "catalogs" }`）：所有 Catalog 一格一格（白板縮圖、名稱、
 * 白板上幾張卡片、每天白板上幾個 Catalog 區段、最近一天），點了打開 Catalog 的白板。
 * 「+ Catalog」新增；右鍵 Open／Rename…／Delete；Ctrl＋點一下多選，Delete 刪掉選取的（每天白板上的 Catalog 區段變回一般區段，給 Undo）。
 */
export function CatalogsPage(props: {
  catalogs: Docs;
  dayBoards: Docs;
  now: string;
  onOpen: (id: string) => void;
  /** 新增一個 Catalog（回傳 id） */
  onCreate: (name: string) => string;
}) {
  const { catalogs, dayBoards, now } = props;
  const [query, setQuery] = useState("");
  const list = useMemo(() => listCatalogs(catalogs.contents), [catalogs.contents]);
  const shown = useMemo(() => matchCatalogs(list, query), [list, query]);
  const usage = useMemo(
    () =>
      catalogUsage(
        dayBoards.view,
        list.map((c) => c.id),
      ),
    [dayBoards.view, list],
  );
  const boards = useMemo(() => new Map(list.map((c) => [c.id, parseCatalog(catalogs.contents[c.id]).board])), [list, catalogs.contents]);
  const [selRaw, setSel] = useState<string[]>([]);
  const sel = selRaw.filter((id) => list.some((c) => c.id === id));
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const create = async () => {
    const v = await promptDialog({ title: "New catalog", message: "Cards in catalog sections on your day whiteboards show up on its whiteboard.", ok: "Create", value: query.trim() });
    const name = v === null ? "" : cleanCatalogName(v);
    if (!name) return;
    const same = catalogNamed(list, name);
    if (same) return props.onOpen(same.id);
    props.onOpen(props.onCreate(name));
  };

  const rename = async (c: Catalog) => {
    const v = await promptDialog({ title: "Rename catalog", message: "Its name changes everywhere; your sections and cards stay as they are.", ok: "Rename", value: c.name });
    const name = v === null ? "" : cleanCatalogName(v);
    if (!name || name === c.name) return;
    const same = catalogNamed(list, name);
    if (same && same.id !== c.id) return void alertDialog(`There's already a catalog named “${same.name}”.`);
    catalogs.modify(c.id, (t) => renameCatalogText(t, name));
  };

  /** 刪掉 Catalog：它的白板、每天白板上歸到它的區段變回一般區段（卡片不動）；給 Undo */
  const remove = (ids: string[]) => {
    const gone = list.filter((c) => ids.includes(c.id));
    if (!gone.length) return;
    const saved = gone.map((c) => ({ id: c.id, text: catalogs.contents[c.id] }));
    const strips: { date: string; id: string; sections: string[] }[] = [];
    for (const [date, json] of Object.entries(dayBoards.view)) {
      for (const c of gone) {
        const sections = catalogSectionIds(json, c.id);
        if (sections.length) strips.push({ date, id: c.id, sections });
      }
    }
    for (const s of strips) dayBoards.modify(s.date, (t) => dayBoardContent(setSectionsCatalog(t, s.sections, undefined)));
    for (const c of gone) catalogs.update(c.id, "");
    setSel([]);
    toast({
      text: gone.length > 1 ? `Deleted ${gone.length} catalogs` : `Deleted the catalog “${gone[0].name}”`,
      action: {
        label: "Undo",
        run: () => {
          for (const s of saved) catalogs.update(s.id, s.text);
          for (const s of strips) dayBoards.modify(s.date, (t) => dayBoardContent(setSectionsCatalog(t, s.sections, s.id)));
        },
      },
    });
  };

  const click = (c: Catalog, e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || sel.length) {
      setSel((s) => (s.includes(c.id) ? s.filter((x) => x !== c.id) : [...s, c.id]));
      return;
    }
    props.onOpen(c.id);
  };

  const meta = (c: Catalog) => {
    const u = usage.get(c.id);
    const n = boards.get(c.id)?.cards.length ?? 0;
    const parts = [n === 1 ? "1 card" : `${n} cards`];
    if (u?.sections) parts.push(u.sections === 1 ? "1 section" : `${u.sections} sections`);
    if (u?.last) parts.push(dayTitle(u.last, now));
    return parts.join(" · ");
  };

  return (
    <div
      ref={rootRef}
      className={`card-library catalogs-page${sel.length ? " selecting" : ""}`}
      tabIndex={-1}
      onPointerDown={(e) => {
        // 點空白處取消選取
        if (!(e.target as HTMLElement).closest(".ct-tile, button, input, .popover")) setSel([]);
      }}
      onKeyDown={(e) => {
        if (e.defaultPrevented || e.nativeEvent.isComposing) return;
        if ((e.target as HTMLElement).closest("input, textarea, [contenteditable]")) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
          e.preventDefault();
          setSel(shown.map((c) => c.id));
        } else if (e.key === "Escape" && sel.length && !menu) {
          e.preventDefault();
          setSel([]);
        } else if ((e.key === "Delete" || e.key === "Backspace") && sel.length) {
          e.preventDefault();
          remove(sel);
        }
      }}
    >
      <div className="cl-top">
        <label className="cl-search">
          <SearchIcon />
          <input value={query} placeholder="Find a catalog…" spellCheck={false} onChange={(e) => setQuery(e.target.value)} aria-label="Find a catalog" />
          {query && (
            <button className="cl-clear-q" onClick={() => setQuery("")} title="Clear" aria-label="Clear search">
              <CloseIcon />
            </button>
          )}
        </label>
        <button className="cl-btn" onClick={() => void create()} title="Make a new catalog">
          <PlusIcon /> Catalog
        </button>
      </div>

      <div className="cl-body">
        {!catalogs.ready ? (
          <div className="cl-empty">Loading…</div>
        ) : list.length === 0 ? (
          <div className="cl-empty">
            No catalogs yet. On a day's Whiteboard, choose Insert ▸ Catalog section — its cards gather on the catalog's own whiteboard here.
          </div>
        ) : shown.length === 0 ? (
          <div className="cl-empty">No catalogs match.</div>
        ) : (
          <div className="cl-grid">
            {shown.map((c) => (
              <div key={c.id} className={`cl-cell${sel.includes(c.id) ? " selected" : ""}`}>
                <button
                  className={`ct-tile${sel.includes(c.id) ? " picked" : ""}`}
                  onClick={(e) => click(c, e)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ id: c.id, x: e.clientX, y: e.clientY });
                  }}
                  title={sel.length ? (sel.includes(c.id) ? "Click to unselect" : "Click to select") : `Open the whiteboard of “${c.name}” (Ctrl+click to select)`}
                >
                  <BoardThumb board={boards.get(c.id)!} />
                  <span className="ct-name">
                    <CatalogIcon />
                    <span>{c.name}</span>
                  </span>
                  <span className="ct-meta">{meta(c)}</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="cl-foot">
        <span>Catalogs</span>
        <span className="cl-foot-n">{shown.length}</span>
        {sel.length > 0 && (
          <>
            <span className="cl-sep" />
            <span className="cl-picked">{sel.length} selected</span>
            <button className="cl-link" onClick={() => setSel([])} title="Clear selection (Esc)">
              Clear
            </button>
            <span className="cl-sep" />
            <button className="cl-btn danger" onClick={() => remove(sel)} title="Delete the selected catalogs (Delete)">
              <TrashIcon /> Delete
            </button>
          </>
        )}
      </div>

      {menu &&
        (() => {
          const c = list.find((x) => x.id === menu.id);
          if (!c) return null;
          const many = sel.includes(c.id) && sel.length > 1;
          const close = () => setMenu(null);
          return (
            <Menu x={menu.x} y={menu.y} onClose={close}>
              {!many && (
                <>
                  <MenuRow
                    icon={<OpenIcon />}
                    label="Open whiteboard"
                    onClick={() => {
                      close();
                      props.onOpen(c.id);
                    }}
                  />
                  <MenuRow
                    icon={<PencilIcon />}
                    label="Rename…"
                    onClick={() => {
                      close();
                      void rename(c);
                    }}
                  />
                  <MenuSep />
                </>
              )}
              <MenuRow
                icon={<TrashIcon />}
                label={many ? `Delete ${sel.length} catalogs` : "Delete catalog"}
                danger
                onClick={() => {
                  close();
                  remove(many ? sel : [c.id]);
                }}
              />
            </Menu>
          );
        })()}
    </div>
  );
}
