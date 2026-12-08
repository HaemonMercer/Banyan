import { useEffect, useRef, useState, type ReactNode } from "react";
import { BoardIcon, CalendarIcon, CatalogIcon, CommitIcon, DeskIcon, DrawerIcon, FolderIcon, GalleryIcon, GraphIcon, ListIcon, NoteIcon, WhiteboardIcon } from "../editor/icons";
import type { GitTab } from "../git/model";
import { alertDialog } from "../ui/dialogs";

/**
 * 頂端列的分頁切換、檔名改名這些 App 本身就要用的小元件（`Design/Mobile.md` 第 3 步）。
 * 原本在 `DeskView.tsx`、`DrawerView.tsx`、`DayBoard.tsx`；那些畫面用到才載入（`React.lazy`），
 * App 只 import 這裡，才不會把整個 Desk、Drawer 拉進每個 App 的主程式。樣式在 `shell.css`。
 */

/* ─── 頂端列的分頁切換 ─── */

type SwitchItem<T> = [tab: T, label: string, icon: ReactNode];
interface SwitchProps<T> {
  tab: T;
  onTab: (t: T) => void;
}

/** 只有圖示的分段按鈕，放在 App 頂端列的標題後面（名稱在提示裡，Alt+D 輪流換）；每一區的切換都是它 */
function TabSwitch<T extends string>(props: SwitchProps<T> & { label: string; items: SwitchItem<T>[] }) {
  return (
    <div className="desk-switch" role="tablist" aria-label={props.label}>
      {props.items.map(([t, label, icon]) => (
        <button
          key={t}
          className={props.tab === t ? "on" : ""}
          role="tab"
          aria-selected={props.tab === t}
          aria-label={label}
          title={`${label} (Alt+D to switch)`}
          onClick={() => props.onTab(t)}
        >
          {icon}
        </button>
      ))}
    </div>
  );
}

/* ─── 日記：Journal／Whiteboard ─── */

/**
 * 日記的每一天有兩個分頁（頂端列的 `DaySwitch`，Alt＋D 換）：Journal（原本的日記）、Whiteboard（那天的白板，`DayBoardView`）。
 */
export type DayTab = "journal" | "board";

export const nextDayTab = (t: DayTab): DayTab => (t === "journal" ? "board" : "journal");

const DAY_ITEMS: SwitchItem<DayTab>[] = [
  ["journal", "Journal", <CalendarIcon />],
  ["board", "Whiteboard", <WhiteboardIcon />],
];
export const DaySwitch = (props: SwitchProps<DayTab>) => <TabSwitch {...props} label="Journal or Whiteboard" items={DAY_ITEMS} />;

/* ─── Card Library：Cards／Catalogs ─── */

/** Card Library 的兩頁：所有卡片、所有 Catalog（`{ kind: "cards", tab }`；Catalog 的白板算在 Catalogs） */
export type CardsTab = "cards" | "catalogs";
export const nextCardsTab = (t: CardsTab): CardsTab => (t === "cards" ? "catalogs" : "cards");

/** Cards／Catalogs 切換（和 `DaySwitch` 一樣只有圖示；Alt+D 輪流換） */
const CARDS_ITEMS: SwitchItem<CardsTab>[] = [
  ["cards", "Cards", <GalleryIcon />],
  ["catalogs", "Catalogs", <CatalogIcon />],
];
export const CardsSwitch = (props: SwitchProps<CardsTab>) => <TabSwitch {...props} label="Cards or Catalogs" items={CARDS_ITEMS} />;

/* ─── Desk 檔案：Whiteboard／Dock／Tasks ─── */

export type DeskTab = "board" | "dock" | "tasks";

/** Alt+D：Whiteboard → Dock → Tasks → Whiteboard */
export const nextDeskTab = (t: DeskTab): DeskTab => (t === "board" ? "dock" : t === "dock" ? "tasks" : "board");

/** Whiteboard／Dock／Tasks 切換：只有圖示的分段按鈕，放在 App 頂端列的標題後面（名稱在提示裡，Alt+D 輪流換） */
const DESK_ITEMS: SwitchItem<DeskTab>[] = [
  ["board", "Whiteboard", <WhiteboardIcon />],
  ["dock", "Dock", <DeskIcon />],
  ["tasks", "Tasks", <BoardIcon />],
];
export const DeskSwitch = (props: SwitchProps<DeskTab>) => <TabSwitch {...props} label="Whiteboard, Dock or Tasks" items={DESK_ITEMS} />;

/** 改名的文字框：Enter 或離開時確定、Esc 取消（點擊不會傳到外面的卡片） */
export function RenameField(props: { value: string; className?: string; onDone: (name: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => ref.current?.select(), []);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    props.onDone(v);
  };
  return (
    <input
      ref={ref}
      className={`rename-field${props.className ? " " + props.className : ""}`}
      defaultValue={props.value}
      spellCheck={false}
      aria-label="File name"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(e.currentTarget.value);
        else if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

/** 頂端列的檔案名稱：按兩下改名 */
export function FileTitle(props: { name: string; onRename: (to: string) => Promise<string | null> }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <RenameField
        value={props.name}
        className="doc-title-input"
        onDone={(v) => {
          setEditing(false);
          if (v !== null && v.trim() && v.trim() !== props.name) void props.onRename(v).then((err) => void (err && alertDialog(err)));
        }}
      />
    );
  }
  return (
    <span className="doc-title file-title" title="Double-click to rename" onDoubleClick={() => setEditing(true)}>
      {props.name}
    </span>
  );
}

/* ─── Drawer：Library／Files／Graph ─── */

/** 要在 Drawer 裡打開的備註（`item` 是條目 id）。 */
export interface DrawerFocus {
  item: string;
  remark: string;
  stamp: number;
}

/** Drawer 的三頁（像 Desk 檔案的 Whiteboard／Dock／Tasks）：文獻庫、檔案庫、關聯圖。由 App 的畫面決定（`{ kind: "drawer", tab }`）。 */
export type DrawerTab = "library" | "files" | "graph";
export const DRAWER_TABS: readonly DrawerTab[] = ["library", "files", "graph"];
export const nextDrawerTab = (t: DrawerTab): DrawerTab => DRAWER_TABS[(DRAWER_TABS.indexOf(t) + 1) % DRAWER_TABS.length];
/** 存起來的頁名 → 頁（不認得就是文獻庫） */
export const drawerTabOf = (v: unknown): DrawerTab => (DRAWER_TABS.includes(v as DrawerTab) ? (v as DrawerTab) : "library");

/** Library／Files／Graph 切換：跟 `DeskSwitch` 一樣只有圖示，放在 App 頂端列的標題後面（Alt+D 輪流換） */
const DRAWER_ITEMS: SwitchItem<DrawerTab>[] = [
  ["library", "Library", <DrawerIcon />],
  ["files", "Files", <FolderIcon />],
  ["graph", "Graph", <GraphIcon />],
];
export const DrawerSwitch = (props: SwitchProps<DrawerTab>) => <TabSwitch {...props} label="Library, Files or Graph" items={DRAWER_ITEMS} />;

/* ─── Git：Changes／History／Tasks／Notes ─── */

export const GIT_TABS: readonly GitTab[] = ["changes", "history", "tasks", "notes"];
export const nextGitTab = (t: GitTab): GitTab => GIT_TABS[(GIT_TABS.indexOf(t) + 1) % GIT_TABS.length];

/** Banyan Git 的變更／歷史／任務切換（和 `DrawerSwitch` 一樣只有圖示；Alt+D 輪流換） */
const GIT_ITEMS: SwitchItem<GitTab>[] = [
  ["changes", "Changes", <ListIcon />],
  ["history", "History", <CommitIcon />],
  ["tasks", "Tasks", <BoardIcon />],
  ["notes", "Notes", <NoteIcon />],
];
export const GitSwitch = (props: SwitchProps<GitTab>) => <TabSwitch {...props} label="Changes, History, Tasks or Notes" items={GIT_ITEMS} />;
