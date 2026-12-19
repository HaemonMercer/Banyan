// 媒體庫的資料夾（spec「媒體庫的資料夾」，設計圖 82–82d）：
// 媒體庫頁左邊的資料夾樹、移到資料夾的挑選視窗、資料夾選單（白板右欄）、資料夾欄（選媒體視窗）、刪除與全部下載。
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { mediaHub } from "../media/hub";
import { own } from "../store/doc";
import * as F from "../store/mediaFolders";
import type { MediaFolder } from "../store/model";
import { loadLocal, saveLocal, useApp, useSnapshot, type AppState } from "./app-state";
import { Pop, Row, Sep, type At } from "./database/Pop";
import { Icon } from "./Icon";
import { Popover, Tip } from "./Menu";

/** 從格子、清單拖媒體（值是 id 的 JSON 陣列） */
export const MEDIA_MOVE = "application/x-banyan-media-move";
/** 拖資料夾 */
export const FOLDER_DRAG = "application/x-banyan-media-folder";
const FOLDS = "banyan.media.folds";

const has = (e: React.DragEvent, type: string) => [...e.dataTransfer.types].includes(type);
export const draggedMedia = (e: React.DragEvent): string[] => {
  try {
    const v = JSON.parse(e.dataTransfer.getData(MEDIA_MOVE) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** 搬媒體並提示；folder 是 null 時回到未分類 */
export function moveMediaTo(app: Pick<AppState, "store" | "toast">, ids: string[], folder: string | null) {
  const all = app.store.getSnapshot().mediaFolders;
  app.store.undo.stopCapturing();
  const n = F.moveMedia(app.store, ids, folder);
  app.store.undo.stopCapturing();
  const where = folder ? `「${F.folderName(all[folder])}」` : "未分類";
  if (n) app.toast(`已把 ${n} 項移到${where}`, { label: "復原", run: () => app.store.undo.undo() });
  else app.toast(`都已經在${where}裡`);
}

/** 搬資料夾並說明搬不了的原因 */
export function moveFolderTo(app: Pick<AppState, "store" | "toast">, id: string, parent: string | null, index?: number) {
  const all = app.store.getSnapshot().mediaFolders;
  const r = F.moveFolder(app.store, id, parent, index);
  if (r === "inside") app.toast("不能放進自己底下的資料夾");
  if (r === "taken") app.toast(`那一層已經有「${F.folderName(all[id])}」`);
}

/** 刪除資料夾：空的直接刪，有東西的先問（設計圖 82c） */
export async function confirmDeleteFolder(app: AppState, id: string): Promise<boolean> {
  const snap = app.store.getSnapshot();
  const all = snap.mediaFolders;
  const f = all[id];
  if (!f) return false;
  const below = F.folderAndBelow(all, id);
  const subs = below.length - 1;
  const items = own(app.store, snap.media).filter((m) => below.includes(F.folderOf(all, m) ?? "")).length;
  if (subs || items) {
    const up = F.parentOf(all, id);
    const what = [subs && `${subs} 個資料夾`, items && `${items} 項媒體`].filter(Boolean).join("、");
    const ok = await app.confirm({
      title: `刪除資料夾「${F.folderName(f)}」？`,
      body: `「${F.folderName(f)}」裡有 ${what}。刪除資料夾後它們會移到${up ? `「${F.folderName(all[up])}」` : "媒體庫最上層"}，不會被刪除。`,
      note: "可以用 ⌘Z 復原。",
      confirmLabel: "刪除資料夾",
      danger: true,
    });
    if (!ok) return false;
  }
  F.deleteFolder(app.store, id);
  app.toast("已刪除資料夾", { label: "復原", run: () => app.store.undo.undo() });
  return true;
}

/** 資料夾的「全部下載」：打包成 ZIP，子資料夾照樣是資料夾 */
export async function downloadFolder(app: AppState, id: string) {
  const hub = mediaHub();
  const snap = app.store.getSnapshot();
  const all = snap.mediaFolders;
  if (!hub || !all[id]) return;
  const below = F.folderAndBelow(all, id);
  const top = F.folderPath(all, id).length - 1;
  const list = own(app.store, snap.media)
    .filter((m) => below.includes(F.folderOf(all, m) ?? ""))
    .map((m) => ({ id: m.id, dir: F.folderPath(all, F.folderOf(all, m)).slice(top + 1).map(F.folderName).join("/") }));
  if (!list.length) return app.toast("這個資料夾是空的");
  app.toast(`正在打包 ${list.length} 項…`, undefined, { icon: "spin", stay: true });
  const r = await hub.downloadZip(list, F.folderName(all[id]));
  if (r.failed) app.toast(navigator.onLine ? `有 ${r.failed} 個檔案下載不到，沒有放進 ZIP` : `離線，有 ${r.failed} 個檔案還沒下載，沒有放進 ZIP`, undefined, { icon: "error" });
  else app.toast(`已下載 ${list.length} 項`);
}

/** 新增資料夾後馬上改名的輸入框；同一層同名時紅框和提示（設計圖 82c） */
function NameInput({ folder, onDone }: { folder: MediaFolder; onDone(): void }) {
  const { store } = useApp();
  const [taken, setTaken] = useState<string | null>(null);
  const commit = (el: HTMLInputElement) => {
    const v = el.value.trim();
    if (!v || F.renameFolder(store, folder.id, v)) return onDone();
    setTaken(v);
    el.focus();
  };
  return (
    <span className="mfolder-input">
      <input
        className={`dbs-sec-input${taken ? " bad" : ""}`}
        autoFocus
        defaultValue={folder.name}
        onFocus={(e) => e.currentTarget.select()}
        onClick={(e) => e.stopPropagation()}
        onChange={() => taken && setTaken(null)}
        onBlur={(e) => commit(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") commit(e.currentTarget);
          if (e.key === "Escape") onDone();
        }}
      />
      {taken && <span className="mfolder-taken">這一層已經有「{taken}」</span>}
    </span>
  );
}

/** 媒體庫頁左邊的資料夾樹（設計圖 82） */
export function FolderTree({ scope, counts, total, renaming, setRenaming, onPick, onNew }: {
  /** null 是全部媒體 */
  scope: string | null;
  counts: Record<string, number>;
  total: number;
  renaming: string | null;
  setRenaming(id: string | null): void;
  onPick(scope: string | null): void;
  onNew(parent: string | null): void;
}) {
  const app = useApp();
  const { store } = app;
  const snap = useSnapshot(store);
  const all = snap.mediaFolders;
  const ro = store.readOnly;
  const [folds, setFolds] = useState<Record<string, boolean>>(() => loadLocal(FOLDS, {}));
  const [menu, setMenu] = useState<{ at: At; id: string } | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string | null; where: "before" | "after" | "in" } | null>(null);

  const setFold = (id: string, closed: boolean) =>
    setFolds((f) => {
      if (!!f[id] === closed) return f;
      const next = { ...f, [id]: closed };
      saveLocal(FOLDS, next);
      return next;
    });
  // 打開的資料夾、正在改名的資料夾：上層都展開
  useEffect(() => {
    for (const id of [scope, renaming]) if (id && all[id]) F.folderPath(all, F.parentOf(all, id)).forEach((f) => setFold(f.id, false));
  }, [scope, renaming, all]); // eslint-disable-line react-hooks/exhaustive-deps

  // 資料夾拖曳：上面四分之一是前面、下面四分之一是後面，中間是放進去；拖媒體只能放進去
  const whereOf = (e: React.DragEvent): "before" | "after" | "in" => {
    if (!has(e, FOLDER_DRAG)) return "in";
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    return y < 0.25 ? "before" : y > 0.75 ? "after" : "in";
  };
  const accepts = (e: React.DragEvent) => !ro && (has(e, FOLDER_DRAG) || has(e, MEDIA_MOVE));
  const drop = (e: React.DragEvent, target: string | null, where: "before" | "after" | "in") => {
    setOver(null);
    if (!accepts(e)) return;
    e.preventDefault();
    const ids = draggedMedia(e);
    if (ids.length) return moveMediaTo(app, ids, target);
    const id = e.dataTransfer.getData(FOLDER_DRAG);
    if (!id || id === target) return;
    if (!target || where === "in") return moveFolderTo(app, id, target);
    const parent = F.parentOf(all, target);
    const list = F.childFolders(all, parent).filter((f) => f.id !== id);
    moveFolderTo(app, id, parent, list.findIndex((f) => f.id === target) + (where === "after" ? 1 : 0));
  };
  const dropProps = (target: string | null, foldersOnly = false) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!accepts(e) || (foldersOnly && !has(e, FOLDER_DRAG))) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const where = target ? whereOf(e) : "in";
      setOver((o) => (o?.id === target && o.where === where ? o : { id: target, where }));
    },
    onDragLeave: (e: React.DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver((o) => (o?.id === target ? null : o)),
    onDrop: (e: React.DragEvent) => drop(e, target, target ? whereOf(e) : "in"),
  });

  const tree = (parent: string | null, depth: number): ReactNode =>
    F.childFolders(all, parent).map((f) => {
      const kids = F.childFolders(all, f.id);
      const open = !folds[f.id];
      const hint = over?.id === f.id ? (over.where === "in" ? " target" : ` drop-${over.where}`) : "";
      return (
        <li key={f.id}>
          <div
            className={`refs-row${scope === f.id ? " on" : ""}${menu?.id === f.id ? " menu" : ""}${hint}`}
            style={{ paddingLeft: 6 + Math.min(depth, 6) * 16 }}
            data-folder={f.id}
            draggable={!ro && renaming !== f.id}
            onDragStart={(e) => {
              e.dataTransfer.setData(FOLDER_DRAG, f.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            {...dropProps(f.id)}
            onClick={() => onPick(f.id)}
            onDoubleClick={() => !ro && setRenaming(f.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              if (!ro) setMenu({ at: { x: e.clientX, y: e.clientY }, id: f.id });
            }}
          >
            <button
              className={`refs-fold${kids.length ? "" : " none"}`}
              aria-label={open ? "收合" : "展開"}
              onClick={(e) => {
                e.stopPropagation();
                setFold(f.id, open);
              }}
            >
              {kids.length > 0 && <Icon name={open ? "chevD" : "chevR"} size={12} />}
            </button>
            <Icon name="folder" size={15} className="mfolder-icon" />
            {renaming === f.id ? <NameInput folder={f} onDone={() => setRenaming(null)} /> : <span className="refs-name">{F.folderName(f)}</span>}
            <span className="refs-count">{counts[f.id] || ""}</span>
            {!ro && renaming !== f.id && (
              <button
                className="icon-btn refs-more"
                aria-label="資料夾選項"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenu({ at: e.currentTarget.getBoundingClientRect(), id: f.id });
                }}
              >
                <Icon name="more" size={14} />
              </button>
            )}
          </div>
          {open && kids.length > 0 && <ul>{tree(f.id, depth + 1)}</ul>}
        </li>
      );
    });

  const fixed = (id: string | null, icon: "image" | "unfiled", label: string, n: number) => (
    <div className={`refs-row${scope === id ? " on" : ""}${id && over?.id === id ? " target" : ""}`} onClick={() => onPick(id)} {...(id ? dropProps(id) : {})}>
      <span className="refs-fold none" />
      <Icon name={icon} size={15} />
      <span className="refs-name">{label}</span>
      <span className="refs-count">{n}</span>
    </div>
  );

  // 未分類的拖放：放進去就是拿出資料夾
  const unfiled = (
    <div
      className={`refs-row${scope === F.UNFILED ? " on" : ""}${over?.id === F.UNFILED ? " target" : ""}`}
      onClick={() => onPick(F.UNFILED)}
      onDragOver={(e) => {
        if (ro || !has(e, MEDIA_MOVE)) return;
        e.preventDefault();
        setOver({ id: F.UNFILED, where: "in" });
      }}
      onDragLeave={() => setOver((o) => (o?.id === F.UNFILED ? null : o))}
      onDrop={(e) => {
        setOver(null);
        const ids = draggedMedia(e);
        if (!ids.length) return;
        e.preventDefault();
        moveMediaTo(app, ids, null);
      }}
    >
      <span className="refs-fold none" />
      <Icon name="unfiled" size={15} />
      <span className="refs-name">未分類</span>
      <span className="refs-count">{counts[F.UNFILED] ?? 0}</span>
    </div>
  );

  return (
    <nav className="mfolders" aria-label="資料夾">
      <div className="refs-rows">
        {fixed(null, "image", "全部媒體", total)}
        {unfiled}
        <div className={`refs-sec mfolders-sec${over?.id === null ? " drop-in" : ""}`} {...dropProps(null, true)}>
          資料夾
          {!ro && (
            <Tip label="新增資料夾">
              <button className="icon-btn" aria-label="新增資料夾" onClick={() => onNew(null)}>
                <Icon name="plus" size={14} />
              </button>
            </Tip>
          )}
        </div>
        <ul className="refs-tree">{tree(null, 0)}</ul>
        {!ro && (
          <button className="refs-empty" onClick={() => onNew(null)}>
            ＋ 新增資料夾
          </button>
        )}
      </div>
      {menu && (
        <Pop at={menu.at} onClose={() => setMenu(null)} alignRight={"width" in menu.at}>
          <Row icon="plus" label="新增子資料夾" onClick={() => (setMenu(null), onNew(menu.id))} />
          <Row icon="pencil" label="改名" onClick={() => (setMenu(null), setRenaming(menu.id))} />
          <Row icon="out" label="移到…" onClick={() => (setMenu(null), setMoving(menu.id))} />
          <Row icon="download" label="全部下載（ZIP）" onClick={() => (setMenu(null), void downloadFolder(app, menu.id))} />
          <Sep />
          <Row icon="trash" label="刪除資料夾" danger onClick={() => (setMenu(null), void confirmDeleteFolder(app, menu.id).then((ok) => ok && scope && !store.getSnapshot().mediaFolders[scope] && onPick(null)))} />
        </Pop>
      )}
      {moving && all[moving] && (
        <MoveToFolder
          title="移到"
          sub={`資料夾「${F.folderName(all[moving])}」`}
          current={F.parentOf(all, moving)}
          exclude={F.folderAndBelow(all, moving)}
          topLabel="媒體庫最上層"
          onClose={() => setMoving(null)}
          onPick={(to) => {
            setMoving(null);
            moveFolderTo(app, moving, to);
          }}
        />
      )}
    </nav>
  );
}

/** 移到資料夾的挑選視窗（設計圖 82c）：樹狀、可以搜尋、最上面「未分類」、可以新增資料夾 */
export function MoveToFolder({ title = "移到資料夾", sub, current, exclude = [], topLabel = "未分類（媒體庫最上層）", onPick, onClose }: {
  title?: string;
  sub?: string;
  /** 現在所在的資料夾；null 是最上層 */
  current: string | null;
  /** 不能選的（搬資料夾時是自己和底下的） */
  exclude?: string[];
  topLabel?: string;
  onPick(folder: string | null): void;
  onClose(): void;
}) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const all = snap.mediaFolders;
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<string | null>(current);
  const [making, setMaking] = useState(false);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return F.flatFolders(all).filter(({ folder }) => !exclude.includes(folder.id) && (!needle || F.pathText(all, folder.id).toLowerCase().includes(needle)));
  }, [all, q, exclude]);
  const make = (name: string) => {
    setMaking(false);
    const n = name.trim();
    if (!n) return;
    const parent = pick && all[pick] ? pick : null;
    const id = F.createFolder(store, parent, n);
    setPick(id);
  };
  return (
    <div className="dialog-mask" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="dialog move-folder"
        role="dialog"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !making) (e.stopPropagation(), onClose());
          if (e.key === "Enter" && !making && !e.nativeEvent.isComposing && pick !== current && (pick === null || all[pick])) onPick(pick);
        }}
      >
        <h2 className="dialog-title">{title}</h2>
        {sub && <p className="move-folder-sub">{sub}</p>}
        <label className="view-search move-folder-search">
          <Icon name="search" size={16} />
          <input autoFocus placeholder="搜尋資料夾" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="move-folder-list" role="listbox">
          {!q.trim() && (
            <button className={`move-folder-row${pick === null ? " on" : ""}`} role="option" aria-selected={pick === null} onClick={() => setPick(null)} onDoubleClick={() => onPick(null)}>
              <Icon name="unfiled" size={15} />
              <span className="grow">{topLabel}</span>
              {pick === null && <Icon name="check" size={16} />}
            </button>
          )}
          {rows.map(({ folder, depth }) => (
            <button
              key={folder.id}
              className={`move-folder-row${pick === folder.id ? " on" : ""}`}
              role="option"
              aria-selected={pick === folder.id}
              style={{ paddingLeft: 10 + (q.trim() ? 0 : Math.min(depth, 6) * 18) }}
              onClick={() => setPick(folder.id)}
              onDoubleClick={() => onPick(folder.id)}
            >
              <Icon name="folder" size={15} className="mfolder-icon" />
              <span className="grow">{q.trim() ? F.pathText(all, folder.id) : F.folderName(folder)}</span>
              {folder.id === current && <span className="move-folder-now">現在在這裡</span>}
              {pick === folder.id && <Icon name="check" size={16} />}
            </button>
          ))}
          {q.trim() && !rows.length && <p className="muted move-folder-none">沒有符合的資料夾</p>}
        </div>
        {making ? (
          <input
            className="add-url-input move-folder-new"
            autoFocus
            placeholder={pick && all[pick] ? `在「${F.folderName(all[pick])}」裡新增資料夾` : "新增資料夾"}
            onBlur={(e) => make(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              e.stopPropagation();
              if (e.key === "Enter") make(e.currentTarget.value);
              if (e.key === "Escape") setMaking(false);
            }}
          />
        ) : (
          !store.readOnly && (
            <button className="refs-empty move-folder-add" onClick={() => setMaking(true)}>
              ＋ 新增資料夾
            </button>
          )
        )}
        <div className="dialog-actions">
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={pick === current} onClick={() => onPick(pick)}>
            移到這裡
          </button>
        </div>
      </div>
    </div>
  );
}

/** 選資料夾的下拉選單（白板右欄的媒體分頁，設計圖 82d）；value null 是全部媒體 */
export function FolderSelect({ value, onChange }: { value: string | null; onChange(v: string | null): void }) {
  const { store } = useApp();
  const all = useSnapshot(store).mediaFolders;
  const rows = F.flatFolders(all);
  if (!rows.length) return null;
  const label = value === F.UNFILED ? "未分類" : value && all[value] ? F.pathText(all, value) : "全部媒體";
  const item = (v: string | null, icon: "image" | "unfiled" | "folder", text: string, depth = 0, close: () => void) => (
    <button key={v ?? "all"} className={value === v ? "checked" : ""} style={{ paddingLeft: 10 + Math.min(depth, 6) * 16 }} onClick={() => (onChange(v), close())}>
      <Icon name={icon} size={15} className={icon === "folder" ? "mfolder-icon" : undefined} />
      <span className="grow">{text}</span>
      {value === v && <Icon name="check" size={16} />}
    </button>
  );
  return (
    <Popover
      className="folder-select"
      button={(open, toggle) => (
        <button className={`folder-select-btn${value ? " on" : ""}`} aria-haspopup="listbox" aria-expanded={open} onClick={toggle}>
          <Icon name={value === F.UNFILED ? "unfiled" : value ? "folder" : "image"} size={15} className={value && value !== F.UNFILED ? "mfolder-icon" : undefined} />
          <span className="grow">{label}</span>
          <Icon name="chevD" size={14} />
        </button>
      )}
    >
      {(close) => (
        <div className="menu-list folder-select-list">
          {item(null, "image", "全部媒體", 0, close)}
          {item(F.UNFILED, "unfiled", "未分類", 0, close)}
          <div className="menu-sep" />
          {rows.map(({ folder, depth }) => item(folder.id, "folder", F.folderName(folder), depth, close))}
          <div className="menu-hint">選了資料夾：列出裡面和子資料夾的媒體</div>
        </div>
      )}
    </Popover>
  );
}

/** 選媒體視窗左邊的資料夾欄（設計圖 82d）；value null 是全部媒體 */
export function FolderColumn({ value, onChange }: { value: string | null; onChange(v: string | null): void }) {
  const { store } = useApp();
  const all = useSnapshot(store).mediaFolders;
  const rows = F.flatFolders(all);
  const row = (v: string | null, icon: "image" | "unfiled" | "folder", text: string, depth = 0) => (
    <button
      key={v ?? "all"}
      className={`picker-folder${value === v ? " on" : ""}`}
      style={{ paddingLeft: 8 + Math.min(depth, 4) * 12 }}
      title={text}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onChange(v)}
    >
      <Icon name={icon} size={14} className={icon === "folder" ? "mfolder-icon" : undefined} />
      <span>{text}</span>
    </button>
  );
  return (
    <div className="picker-folders">
      {row(null, "image", "全部媒體")}
      {row(F.UNFILED, "unfiled", "未分類")}
      {rows.map(({ folder, depth }) => row(folder.id, "folder", F.folderName(folder), depth))}
    </div>
  );
}
