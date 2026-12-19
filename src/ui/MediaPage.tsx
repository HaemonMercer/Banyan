// 媒體庫頁（設計圖 78、78b、81e、82）：左邊資料夾樹；格子／清單、類型、篩選、排序、搜尋、上傳、加網址；點一項在右邊打開媒體面板。
import { useEffect, useMemo, useRef, useState } from "react";
import { addFiles, addUrl, draggingFiles, draggingUrl, filesOf, urlOf } from "../media/add";
import { mediaHub, mediaNav, openExternal } from "../media/hub";
import { MediaImage, openLightbox } from "../media/MediaImage";
import { FileCard, MediaTileThumb, PdfBlock, tileTag, VideoBody, WebCard, openBoardMedia } from "../media/MediaBody";
import { fileTypeLabel, fmtBytes, fmtDuration, hostOf, KIND_LABEL, KINDS, mediaMeta } from "../media/kinds";
import { asUrl } from "../media/links";
import { openPdfReader } from "../media/PdfReader";
import { newOffice, OFFICE_NEW } from "../office/OfficePick";
import { deleteMedia, mediaUses, officeKind, renameMedia, type MediaUse } from "../store/media";
import * as F from "../store/mediaFolders";
import { draggedMedia, FOLDER_DRAG, FolderSelect, FolderTree, MEDIA_MOVE, moveFolderTo, moveMediaTo, MoveToFolder } from "./MediaFolders";
import type { Media, MediaKind } from "../store/model";
import { own, type Store } from "../store/doc";
import { formatTime, loadLocal, saveLocal, useApp, useSnapshot, type AppState } from "./app-state";
import { Icon, type IconName } from "./Icon";
import { MoreMenu, Popover, Tip } from "./Menu";

type View = "grid" | "list";
type UseFilter = "all" | "used" | "unused" | "refs" | `board:${string}`;
type TimeFilter = "all" | "today" | "7d" | "30d";
type SortField = "createdAt" | "name" | "size";
interface ViewState {
  view: View;
  kind: MediaKind | "all";
  use: UseFilter;
  time: TimeFilter;
  sort: { field: SortField; dir: "asc" | "desc" };
}

const KEY = "banyan.mediaView";
const DEFAULT: ViewState = { view: "grid", kind: "all", use: "all", time: "all", sort: { field: "createdAt", dir: "desc" } };
const SORT_NAMES: Record<SortField, string> = { createdAt: "加入時間", name: "名字", size: "大小" };
const TIME_NAMES: Record<TimeFilter, string> = { all: "全部", today: "今天", "7d": "過去 7 天", "30d": "過去 30 天" };
const DAY = 86400_000;
export const fileSize = fmtBytes;

/** 雙擊：圖片看大圖、Word 和 PowerPoint 開全螢幕、PDF 打開閱讀器、網頁在右欄、附件用系統的程式打開；影片、音訊打開面板播放 */
export function openMedia(m: Media, app: Pick<AppState, "showMedia" | "openOfficeFile">) {
  if (officeKind(m)) return app.openOfficeFile(m.id);
  if (m.kind === "video" || m.kind === "embed" || m.kind === "audio") app.showMedia(m.id);
  else openBoardMedia(m, openLightbox);
}

/** 每一項的 ⋯ 選單 */
/** onMove：有就多一個「移到資料夾…」 */
export function mediaMenu(m: Media, app: AppState, uses: Map<string, MediaUse[]>, onMove?: () => void) {
  const out: { label: string; icon: IconName; danger?: boolean; onSelect(): void }[] = [];
  if (m.kind === "image") out.push({ label: "看大圖", icon: "expand", onSelect: () => openLightbox(m.id) });
  if (m.kind === "pdf") out.push({ label: "打開", icon: "expand", onSelect: () => openPdfReader(m.id) });
  if (officeKind(m)) out.push({ label: "打開", icon: "expand", onSelect: () => app.openOfficeFile(m.id) });
  if (m.kind === "web") out.push({ label: "在右欄打開", icon: "expand", onSelect: () => mediaNav.browse(m.id) });
  if (m.url) {
    out.push({ label: "用瀏覽器開啟", icon: "external", onSelect: () => void openExternal(m.url!) });
    out.push({ label: "複製網址", icon: "link", onSelect: () => void navigator.clipboard.writeText(m.url!) });
  } else out.push({ label: "下載", icon: "download", onSelect: () => void mediaHub()?.download(m.id) });
  if (onMove && !app.store.readOnly) out.push({ label: "移到資料夾…", icon: "folder", onSelect: onMove });
  if (!app.store.readOnly) out.push({ label: "永久刪除", icon: "trash", danger: true, onSelect: () => void confirmDeleteMedia(app, [m.id], uses) });
  return out;
}

/** 加網址（設計圖 81f） */
export function AddUrlDialog({ onClose }: { onClose(id?: string): void }) {
  const { toast } = useApp();
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const url = asUrl(v.trim()) ?? (v.trim() && !/\s/.test(v.trim()) && v.includes(".") ? asUrl(`https://${v.trim()}`) : null);
  const submit = async () => {
    if (!url || busy) return;
    setBusy(true);
    const r = await addUrl(url, toast);
    onClose(r?.ids[0]);
  };
  return (
    <div className="dialog-mask" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dialog add-url"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onClose())}
      >
        <h2 className="dialog-title">加網址</h2>
        <input className="add-url-input" autoFocus placeholder="https://" value={v} onChange={(e) => setV(e.target.value)} />
        <p className="add-url-hint">YouTube、Vimeo、Bilibili 會變成嵌入影片，其他網址變成網頁書籤。</p>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => onClose()}>
            取消
          </button>
          <button type="submit" className="btn primary" disabled={!url || busy}>
            {busy ? "加入中…" : "加入"}
          </button>
        </div>
      </form>
    </div>
  );
}

/** 用在哪裡的名字與圖示 */
export function useLabel(store: Store, u: MediaUse): { icon: IconName; name: string; kind: string } {
  const snap = store.getSnapshot();
  if (u.kind === "card") return { icon: "card", name: snap.cards[u.cardId]?.name || "未命名卡片", kind: "卡片" };
  if (u.kind === "doc") return { icon: "doc", name: snap.docs[u.docId]?.name || "未命名文件", kind: "文件" };
  if (u.kind === "ref") return { icon: "ref", name: snap.cards[u.cardId]?.name || "未命名文獻", kind: "文獻・附件" };
  if (u.kind === "template") return { icon: "template", name: snap.templates[u.templateId]?.name || "未命名模板", kind: "模板" };
  return { icon: "board", name: snap.boards[u.boardId]?.title || "未命名白板", kind: "白板" };
}

/** 跳到用到圖片的地方 */
export function goToUse(app: AppState, u: MediaUse) {
  if (u.kind === "card") return app.openFocus(u.cardId);
  // 文獻的附件：打開文獻庫和這篇的面板
  if (u.kind === "ref") {
    app.showRefs();
    return app.setOpenCard(u.cardId);
  }
  if (u.kind === "doc") {
    const items = app.store.getSnapshot().items;
    for (const [boardId, list] of Object.entries(items))
      for (const it of Object.values(list)) if (it.type === "doc" && it.docId === u.docId) return app.openBoard(boardId, { focusItem: it.id });
    return;
  }
  if (u.kind === "template") return app.editTemplate(u.templateId);
  app.openBoard(u.boardId, { focusItem: u.itemId });
}

/** 永久刪除：有用到的先問（設計圖 78e） */
export async function confirmDeleteMedia(app: AppState, ids: string[], uses: Map<string, MediaUse[]>): Promise<boolean> {
  const snap = app.store.getSnapshot();
  const all = ids.flatMap((id) => uses.get(id) ?? []);
  const n = all.length;
  if (n) {
    const one = ids.length === 1;
    // 文獻的附件分開算（spec「文獻的附件」：刪除確認把附件算進去）
    const refs = new Set(all.flatMap((u) => (u.kind === "ref" ? [u.cardId] : []))).size;
    const rest = all.filter((u) => u.kind !== "ref").length;
    const where = refs ? `附在 ${refs} 篇文獻上${rest ? `，也用在 ${rest} 個地方` : ""}` : `用在 ${n} 個地方`;
    const ok = await app.confirm({
      title: one ? `永久刪除「${snap.media[ids[0]]?.name ?? "媒體"}」？` : `永久刪除 ${ids.length} 項？`,
      body: `${one ? "它" : "這些"}${where}，刪除後那裡會顯示「已從媒體庫刪除」。`,
      confirmLabel: "刪除",
      danger: true,
    });
    if (!ok) return false;
  }
  app.store.undo.stopCapturing();
  deleteMedia(app.store, ids);
  app.store.undo.stopCapturing();
  app.toast(ids.length > 1 ? `已刪除 ${ids.length} 項` : "已刪除", { label: "復原", run: () => app.store.undo.undo() });
  return true;
}

export function MediaPage() {
  const app = useApp();
  const { store, page, showMedia, toast } = app;
  const snap = useSnapshot(store);
  const [vs, setVs] = useState<ViewState>(() => ({ ...DEFAULT, ...loadLocal<Partial<ViewState>>(KEY, {}) }));
  const update = (p: Partial<ViewState>) =>
    setVs((v) => {
      const next = { ...v, ...p };
      saveLocal(KEY, next);
      return next;
    });
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [over, setOver] = useState(false);
  const [adding, setAdding] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const open = page.kind === "media" && page.media && snap.media[page.media] ? page.media : null;
  const uses = useMemo(() => mediaUses(store), [store, snap]);
  // 資料夾（spec「媒體庫的資料夾」）：null 是全部媒體、F.UNFILED 是未分類
  const folders = snap.mediaFolders;
  const rawScope = page.kind === "media" ? (page.folder ?? null) : null;
  const scope = rawScope && rawScope !== F.UNFILED && !folders[rawScope] ? null : rawScope;
  const inFolder = scope && scope !== F.UNFILED ? scope : null;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [moving, setMoving] = useState<string[] | null>(null);
  const [withSub, setWithSub] = useState(true);
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  // 資料夾被刪掉了（別台裝置、復原）：回到全部媒體
  useEffect(() => {
    if (rawScope !== scope) showMedia(open, null);
  }, [rawScope, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  /** 在目前的資料夾裡打開一份 */
  const show = (id: string | null) => showMedia(id, scope);
  const pickScope = (to: string | null) => {
    setSel(new Set());
    showMedia(null, to);
  };
  const newFolder = (parent: string | null) => {
    if (store.readOnly) return;
    setRenaming(F.createFolder(store, parent));
  };
  const mine = useMemo(() => own(store, snap.media), [store, snap.media]);
  const counts = useMemo(() => F.folderCounts(folders, mine), [folders, mine]);
  const subFolders = inFolder ? F.childFolders(folders, inFolder) : [];

  const list = useMemo(() => {
    const now = Date.now();
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const since = vs.time === "today" ? start.getTime() : vs.time === "7d" ? now - 7 * DAY : vs.time === "30d" ? now - 30 * DAY : 0;
    const needle = q.trim().toLowerCase();
    const out = mine.filter((m) => {
      if (!F.inScope(folders, m, scope, !!needle && withSub)) return false;
      if (needle && !m.name.toLowerCase().includes(needle) && !m.url?.toLowerCase().includes(needle)) return false;
      if (vs.kind !== "all" && m.kind !== vs.kind) return false;
      if (m.createdAt < since) return false;
      const u = uses.get(m.id) ?? [];
      if (vs.use === "used" && !u.length) return false;
      if (vs.use === "unused" && u.length) return false;
      if (vs.use === "refs" && !u.some((x) => x.kind === "ref")) return false;
      if (vs.use.startsWith("board:") && !u.some((x) => (x.kind === "board" || x.kind === "text") && x.boardId === vs.use.slice(6))) return false;
      return true;
    });
    const f = vs.sort.field;
    const dir = vs.sort.dir === "asc" ? 1 : -1;
    return out.sort((a, b) => dir * (f === "name" ? a.name.localeCompare(b.name, "zh-Hant") : a[f] - b[f]) || b.createdAt - a.createdAt);
  }, [mine, uses, vs, q, folders, scope, withSub]);

  const picked = [...sel].filter((id) => snap.media[id]);
  const filtering = vs.use !== "all" || vs.time !== "all";

  /** 在資料夾裡加的新媒體直接放進這個資料夾；原本就有的留在原本的資料夾 */
  const fileIn = (fresh: string[] | undefined) => {
    if (inFolder && fresh?.length) F.moveMedia(store, fresh, inFolder);
  };
  const upload = async (files: File[]) => {
    const r = await addFiles(files, toast);
    fileIn(r?.fresh);
    if (r?.ids.length === 1) show(r.ids[0]);
  };
  const addLink = (url: string) =>
    void addUrl(url, toast).then((r) => {
      fileIn(r?.fresh);
      if (r?.ids[0]) show(r.ids[0]);
    });

  /** 新增一份空白的，直接打開（設計圖 93i） */
  const create = async (kind: "word" | "slides") => {
    const m = await newOffice(kind);
    if (!m) return toast("沒辦法新增檔案，這台裝置的空間可能不夠", undefined, { icon: "error" });
    fileIn([m.id]);
    show(m.id);
    app.openOfficeFile(m.id);
  };

  // 在這一頁 ⌘V：只加進媒體庫
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      // 全螢幕的 Word、PowerPoint 自己處理貼上
      if (document.querySelector(".of-full")) return;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const files = filesOf(e.clipboardData);
      if (store.readOnly) return;
      const url = files.length ? null : urlOf(e.clipboardData);
      if (url) {
        e.preventDefault();
        return addLink(url);
      }
      if (!files.length) return;
      e.preventDefault();
      void upload(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  const click = (e: React.MouseEvent, id: string) => {
    if (e.metaKey || e.ctrlKey) {
      const next = new Set(sel.size ? sel : open ? [open] : []);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setSel(next);
      return;
    }
    if (e.shiftKey && (sel.size || open)) {
      const ids = list.map((m) => m.id);
      const from = ids.indexOf([...(sel.size ? sel : [open!])].pop()!);
      const to = ids.indexOf(id);
      const [a, b] = from < to ? [from, to] : [to, from];
      setSel(new Set([...sel, ...ids.slice(Math.max(0, a), b + 1)]));
      return;
    }
    setSel(new Set());
    show(id);
  };

  const menu = (m: Media) => mediaMenu(m, app, uses, () => setMoving([m.id]));

  /** 拖格子、清單的一項：選了好幾項而且這項在裡面時，一起拖 */
  const dragStart = (e: React.DragEvent, id: string) => {
    if (store.readOnly) return e.preventDefault();
    const ids = sel.has(id) ? [...sel].filter((x) => snap.media[x]) : [id];
    e.dataTransfer.setData(MEDIA_MOVE, JSON.stringify(ids));
    e.dataTransfer.effectAllowed = "move";
    const label = document.createElement("div");
    label.className = "mdrag-ghost";
    label.textContent = ids.length > 1 ? `${ids.length} 項` : (snap.media[id]?.name ?? "");
    document.body.append(label);
    e.dataTransfer.setDragImage(label, 12, 12);
    setTimeout(() => label.remove());
  };
  /** 格子裡的資料夾卡片：可以放媒體和資料夾進去 */
  const folderDrop = (id: string) => ({
    onDragOver: (e: React.DragEvent) => {
      const t = [...e.dataTransfer.types];
      if (store.readOnly || !(t.includes(MEDIA_MOVE) || t.includes(FOLDER_DRAG))) return;
      e.preventDefault();
      e.stopPropagation();
      setDropFolder(id);
    },
    onDragLeave: (e: React.DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropFolder((d) => (d === id ? null : d)),
    onDrop: (e: React.DragEvent) => {
      setDropFolder(null);
      const ids = draggedMedia(e);
      const f = e.dataTransfer.getData(FOLDER_DRAG);
      if (!ids.length && !f) return;
      e.preventDefault();
      e.stopPropagation();
      if (ids.length) moveMediaTo(app, ids, id);
      else if (f !== id) moveFolderTo(app, f, id);
    },
  });

  const download = async (ids: string[]) => {
    const hub = mediaHub();
    if (!hub) return;
    let bad = 0;
    for (const id of ids) if (!(await hub.download(id))) bad++;
    if (bad) toast(navigator.onLine ? "有檔案下載不到" : "離線，有檔案還沒下載", undefined, { icon: "error" });
  };

  const downloadAll = async () => {
    const hub = mediaHub();
    if (!hub) return;
    toast("正在下載全部媒體…", undefined, { icon: "spin", stay: true });
    const r = await hub.downloadAll((done, total) => toast(`正在下載全部媒體…（${done}/${total}）`, undefined, { icon: "spin", stay: true }));
    toast(r.failed ? `有 ${r.failed} 個下載不到，連上之後再試一次` : "全部媒體都在這台裝置上了", undefined, r.failed ? { icon: "error" } : undefined);
  };

  const removePicked = async () => {
    if (await confirmDeleteMedia(app, picked, uses)) setSel(new Set());
  };

  const usedCount = (id: string) => uses.get(id)?.length ?? 0;
  const usedText = (id: string) => (usedCount(id) ? `用在 ${usedCount(id)} 處` : "沒有用到");

  const boards = Object.values(snap.boards).sort((a, b) => b.updatedAt - a.updatedAt);

  const bar = picked.length > 1 ? (
    <div className="view-bar pick-bar">
      <button className="icon-btn" onClick={() => setSel(new Set())} aria-label="取消選取">
        <Icon name="x" size={16} />
      </button>
      <span className="pick-count">已選 {picked.length} 項</span>
      <span className="grow" />
      {!store.readOnly && (
        <button className="btn small" onClick={() => setMoving(picked)}>
          <Icon name="folder" size={16} />
          移到資料夾
        </button>
      )}
      <button className="btn small" onClick={() => void download(picked)}>
        <Icon name="download" size={16} />
        下載
      </button>
      {!store.readOnly && (
        <button className="btn small pick-delete" onClick={() => void removePicked()}>
          永久刪除
        </button>
      )}
    </div>
  ) : (
    <div className="view-bar">
      {(["grid", "list"] as const).map((v) => (
        <Tip key={v} label={v === "grid" ? "格子" : "清單"}>
          <button className={`view-tab icon-only${vs.view === v ? " on" : ""}`} onClick={() => update({ view: v })}>
            <Icon name={v} size={16} />
          </button>
        </Tip>
      ))}
      <span className="grow" />
      <Popover
        align="right"
        button={(_, toggle) => (
          <Tip label="篩選">
            <button className={`icon-btn${filtering ? " on" : ""}`} onClick={toggle}>
              <Icon name="filter" size={16} />
            </button>
          </Tip>
        )}
      >
        {() => (
          <div className="menu-list media-filter">
            <div className="menu-label">用在</div>
            {(
              [
                ["all", "全部"],
                ["used", "有用到"],
                ["unused", "沒有用到"],
                ["refs", "文獻庫"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} className={vs.use === k ? "checked" : ""} onClick={() => update({ use: k })}>
                {label}
                {vs.use === k && <Icon name="check" size={16} />}
              </button>
            ))}
            {boards.slice(0, 8).map((b) => (
              <button key={b.id} className={vs.use === `board:${b.id}` ? "checked" : ""} onClick={() => update({ use: `board:${b.id}` })}>
                <Icon name="board" size={16} />
                {b.title || "未命名白板"}
                {vs.use === `board:${b.id}` && <Icon name="check" size={16} />}
              </button>
            ))}
            <div className="menu-sep" />
            <div className="menu-label">加入時間</div>
            {(Object.keys(TIME_NAMES) as TimeFilter[]).map((k) => (
              <button key={k} className={vs.time === k ? "checked" : ""} onClick={() => update({ time: k })}>
                {TIME_NAMES[k]}
                {vs.time === k && <Icon name="check" size={16} />}
              </button>
            ))}
          </div>
        )}
      </Popover>
      <Popover
        align="right"
        button={(_, toggle) => (
          <Tip label="排序">
            <button className="icon-btn" onClick={toggle}>
              <Icon name="sort" size={16} />
            </button>
          </Tip>
        )}
      >
        {() => (
          <div className="menu-list">
            <div className="menu-label">排序依據</div>
            {(Object.keys(SORT_NAMES) as SortField[]).map((f) => (
              <button key={f} className={vs.sort.field === f ? "checked" : ""} onClick={() => update({ sort: { ...vs.sort, field: f } })}>
                {SORT_NAMES[f]}
                {vs.sort.field === f && <Icon name="check" size={16} />}
              </button>
            ))}
            <div className="menu-sep" />
            {(["desc", "asc"] as const).map((d) => (
              <button key={d} className={vs.sort.dir === d ? "checked" : ""} onClick={() => update({ sort: { ...vs.sort, dir: d } })}>
                {d === "desc" ? "新到舊／大到小／Z→A" : "舊到新／小到大／A→Z"}
                {vs.sort.dir === d && <Icon name="check" size={16} />}
              </button>
            ))}
          </div>
        )}
      </Popover>
      {searching && inFolder && (
        <label className="msub-toggle">
          <input type="checkbox" checked={withSub} onChange={(e) => setWithSub(e.target.checked)} />
          包含子資料夾
        </label>
      )}
      {searching ? (
        <label className="view-search">
          <Icon name="search" size={16} />
          <input
            autoFocus
            placeholder={inFolder ? `在「${F.folderName(folders[inFolder])}」裡搜尋` : "搜尋名字"}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() => !q && setSearching(false)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQ("");
                setSearching(false);
              }
            }}
          />
        </label>
      ) : (
        <Tip label="搜尋">
          <button className="icon-btn" onClick={() => setSearching(true)}>
            <Icon name="search" />
          </button>
        </Tip>
      )}
      {!store.readOnly && (
        <Tip label={inFolder ? `在「${F.folderName(folders[inFolder])}」裡新增資料夾` : "新增資料夾"}>
          <button className="icon-btn" aria-label="新增資料夾" onClick={() => newFolder(inFolder)}>
            <Icon name="folder" size={16} />
          </button>
        </Tip>
      )}
      {mediaHub()?.ws.kind === "remote" && <MoreMenu title="更多" items={[{ label: "下載全部到這台裝置", icon: "download", onSelect: () => void downloadAll() }]} />}
      {!store.readOnly && (
        <button className="btn small" onClick={() => setAdding(true)}>
          <Icon name="link" size={16} />
          加網址
        </button>
      )}
      {!store.readOnly && (
        <Popover
          className="bar-new"
          align="right"
          button={(open, toggle) => (
            <button className="btn small" aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
              <Icon name="plus" size={16} />
              新增
              <Icon name="chevD" size={14} />
            </button>
          )}
        >
          {(close) => (
            <div className="menu-list">
              {OFFICE_NEW.map((n) => (
                <button key={n.kind} onClick={() => (close(), void create(n.kind))}>
                  {n.label}
                </button>
              ))}
            </div>
          )}
        </Popover>
      )}
      {!store.readOnly && (
        <button className="btn primary small" onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={16} />
          上傳
        </button>
      )}
    </div>
  );

  const kinds = KINDS.filter((k) => own(store, snap.media).some((m) => m.kind === k));
  const kindPill = kinds.length > 1 || vs.kind !== "all" ? (
    <Popover
      button={(_, toggle) => (
        <button className={`pill kind-pill${vs.kind !== "all" ? " on" : ""}`} onClick={toggle}>
          類型：{vs.kind === "all" ? "全部" : KIND_LABEL[vs.kind]}
          <Icon name="chevD" size={14} />
        </button>
      )}
    >
      {(close) => (
        <div className="menu-list">
          {(["all", ...KINDS] as const).map((k) => (
            <button
              key={k}
              className={vs.kind === k ? "checked" : ""}
              onClick={() => {
                update({ kind: k });
                close();
              }}
            >
              {k === "all" ? "全部" : KIND_LABEL[k]}
              {vs.kind === k && <Icon name="check" size={16} />}
            </button>
          ))}
        </div>
      )}
    </Popover>
  ) : null;

  const pills = filtering && (
    <div className="pills inline">
      {vs.use !== "all" && (
        <button className="pill" onClick={() => update({ use: "all" })}>
          用在：{vs.use === "used" ? "有用到" : vs.use === "unused" ? "沒有用到" : vs.use === "refs" ? "文獻庫" : snap.boards[vs.use.slice(6)]?.title || "未命名白板"}
          <Icon name="x" size={14} />
        </button>
      )}
      {vs.time !== "all" && (
        <button className="pill" onClick={() => update({ time: "all" })}>
          加入時間：{TIME_NAMES[vs.time]}
          <Icon name="x" size={14} />
        </button>
      )}
    </div>
  );

  const isOn = (id: string) => sel.has(id) || (!sel.size && open === id);

  const folderCards = subFolders.length > 0 && !q.trim() && (
    <>
      <div className="mfolder-label">資料夾</div>
      <div className={vs.view === "grid" ? "mfolder-cards" : "mfolder-rows"}>
        {subFolders.map((f) => {
          const n = counts[f.id] ?? 0;
          const k = F.childFolders(folders, f.id).length;
          return (
            <div
              key={f.id}
              className={`mfolder-card${dropFolder === f.id ? " target" : ""}`}
              draggable={!store.readOnly}
              onDragStart={(e) => {
                e.dataTransfer.setData(FOLDER_DRAG, f.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              {...folderDrop(f.id)}
              onClick={() => pickScope(f.id)}
            >
              <Icon name="folder" size={vs.view === "grid" ? 20 : 16} className="mfolder-icon" />
              <span className="mfolder-card-text">
                <span className="mfolder-card-name">{F.folderName(f)}</span>
                <span className="mfolder-card-meta">{[k && `${k} 個資料夾`, `${n} 項`].filter(Boolean).join("・")}</span>
              </span>
            </div>
          );
        })}
      </div>
      {list.length > 0 && <div className="mfolder-label">媒體</div>}
    </>
  );

  const content = !Object.keys(snap.media).length && !inFolder ? (
    <div className="page-empty">
      <Icon name="image" size={28} />
      <p>{store.readOnly ? "媒體庫還是空的" : "媒體庫還是空的：可以上傳檔案、加網址，或直接拖進來"}</p>
      {!store.readOnly && (
        <button className="btn primary" onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={16} />
          上傳
        </button>
      )}
    </div>
  ) : !list.length && !q.trim() && !filtering && vs.kind === "all" ? (
    subFolders.length ? null : (
      <div className="page-empty">
        <Icon name={inFolder ? "folder" : "image"} size={28} />
        <p>{scope === F.UNFILED ? "每一項都已經放進資料夾了" : store.readOnly ? "這個資料夾是空的" : "這個資料夾是空的：可以上傳、加網址，或把媒體拖進來"}</p>
      </div>
    )
  ) : !list.length ? (
    <div className="page-empty">
      <p>沒有符合的項目</p>
      <button
        className="btn"
        onClick={() => {
          setQ("");
          update({ kind: "all", use: "all", time: "all" });
        }}
      >
        清除篩選
      </button>
    </div>
  ) : vs.view === "grid" ? (
    <div className="mgrid">
      {list.map((m) => (
        <div key={m.id} className={`mgrid-cell k-${m.kind}${isOn(m.id) ? " on" : ""}`} draggable={!store.readOnly} onDragStart={(e) => dragStart(e, m.id)} onClick={(e) => click(e, m.id)} onDoubleClick={() => openMedia(m, app)}>
          <div className="mgrid-pic">
            <MediaTileThumb m={m} />
            {m.kind === "image" ? (m.mime === "image/gif" || m.mime === "image/svg+xml") && <span className="gif-tag">{m.mime === "image/gif" ? "GIF" : "SVG"}</span> : <span className="gif-tag">{tileTag(m)}</span>}
            <MoreMenu className="cell-more" items={menu(m)} />
          </div>
          <div className="mgrid-name">{m.name}</div>
          <div className="mgrid-meta">
            {mediaMeta(m)}・{usedText(m.id)}
          </div>
          {(!scope || (q.trim() && withSub && F.folderOf(folders, m) !== scope)) && F.folderOf(folders, m) && (
            <div className="mgrid-folder">
              <Icon name="folder" size={12} className="mfolder-icon" />
              <span>{F.pathText(folders, F.folderOf(folders, m))}</span>
            </div>
          )}
        </div>
      ))}
    </div>
  ) : (
    <div className={`ctable mtable${!open && !scope ? " with-folder" : ""}`}>
      <div className="ctable-head">
        <span />
        <span>名字</span>
        {!open && <span>類型</span>}
        {!open && <span>詳細</span>}
        <span>大小</span>
        {!open && <span>用在</span>}
        {!open && !scope && <span>資料夾</span>}
        <span>加入時間</span>
        <span />
      </div>
      {list.map((m) => (
        <div key={m.id} className={`ctable-row${isOn(m.id) ? " on" : ""}`} draggable={!store.readOnly} onDragStart={(e) => dragStart(e, m.id)} onClick={(e) => click(e, m.id)} onDoubleClick={() => openMedia(m, app)}>
          <span className="mtable-pic">
            <MediaTileThumb m={m} />
          </span>
          <span className="mtable-name">{m.name}</span>
          {!open && <span className="muted">{typeName(m)}</span>}
          {!open && <span className="muted">{detailOf(m)}</span>}
          <span className="muted">{m.size ? fileSize(m.size) : "—"}</span>
          {!open && <UsedChips store={store} uses={uses.get(m.id) ?? []} />}
          {!open && !scope && (
            <span className={`mtable-folder${F.folderOf(folders, m) ? "" : " muted"}`}>
              {F.folderOf(folders, m) ? (
                <>
                  <Icon name="folder" size={13} className="mfolder-icon" />
                  <span>{F.pathText(folders, F.folderOf(folders, m))}</span>
                </>
              ) : (
                "未分類"
              )}
            </span>
          )}
          <span className="muted">{formatTime(m.createdAt)}</span>
          <MoreMenu className="row-more" items={menu(m)} />
        </div>
      ))}
    </div>
  );

  return (
    <div
      className={`page media-page${open ? " with-panel" : ""}${over ? " drop-over" : ""}`}
      onDragOver={(e) => {
        if (store.readOnly || !(draggingFiles(e.dataTransfer) || draggingUrl(e.dataTransfer))) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const files = filesOf(e.dataTransfer);
        if (store.readOnly) return;
        const url = files.length ? null : urlOf(e.dataTransfer);
        if (url) {
          e.preventDefault();
          return addLink(url);
        }
        if (!files.length) return;
        e.preventDefault();
        void upload(files);
      }}
    >
      {adding && (
        <AddUrlDialog
          onClose={(id) => {
            setAdding(false);
            if (id) {
              if (inFolder && !snap.media[id]) F.moveMedia(store, [id], inFolder);
              show(id);
            }
          }}
        />
      )}
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          void upload(files);
        }}
      />
      <FolderTree scope={scope} counts={counts} total={mine.length} renaming={renaming} setRenaming={setRenaming} onPick={pickScope} onNew={newFolder} />
      {moving && (
        <MoveToFolder
          sub={moving.length > 1 ? `${snap.media[moving[0]]?.name ?? ""} 等 ${moving.length} 項` : snap.media[moving[0]]?.name}
          current={moving.every((id) => F.folderOf(folders, snap.media[id]) === F.folderOf(folders, snap.media[moving[0]])) ? F.folderOf(folders, snap.media[moving[0]]) : "\0"}
          onClose={() => setMoving(null)}
          onPick={(to) => {
            moveMediaTo(app, moving, to);
            setMoving(null);
            setSel(new Set());
          }}
        />
      )}
      <div className="media-main">
        <div className="page-inner">
          <div className="page-head">
            <h1 className="page-title">{inFolder ? F.folderName(folders[inFolder]) : scope === F.UNFILED ? "未分類" : "全部媒體"}</h1>
            {inFolder && (
              <div className="page-sub">
                {[subFolders.length && `${subFolders.length} 個資料夾`, `${list.length} 項`].filter(Boolean).join("・")}
              </div>
            )}
          </div>
          {bar}
          {(kindPill || pills || Object.keys(snap.media).length > 0) && (
            <div className="media-filters">
              <span className="media-narrow-folder">
                <FolderSelect value={scope} onChange={pickScope} />
              </span>
              {kindPill}
              {pills}
              {Object.keys(snap.media).length > 0 && <span className="media-count">{list.length} 項</span>}
            </div>
          )}
          {folderCards}
          {content}
        </div>
      </div>
      {open && <MediaPanel key={open} id={open} uses={uses.get(open) ?? []} allUses={uses} />}
    </div>
  );
}

const typeName = (m: Media) => {
  if (m.kind === "image") return ({ "image/png": "PNG 圖片", "image/jpeg": "JPEG 圖片", "image/gif": "GIF 圖片", "image/webp": "WebP 圖片", "image/svg+xml": "SVG 圖片" } as Record<string, string>)[m.mime] ?? "圖片";
  if (m.kind === "file") return `${fileTypeLabel(m)} 檔案`;
  return KIND_LABEL[m.kind];
};

/** 清單的「詳細」：尺寸、長度、頁數、網站 */
const detailOf = (m: Media) => {
  if (m.kind === "image") return `${m.w}×${m.h}`;
  if (m.kind === "video" || m.kind === "audio" || m.kind === "embed") return fmtDuration(m.duration) || "—";
  if (m.kind === "pdf") return m.pages ? `${m.pages} 頁` : "—";
  if (m.kind === "web") return hostOf(m.url);
  return fileTypeLabel(m);
};

/** 面板上方的預覽 */
function PanelPreview({ m }: { m: Media }) {
  if (m.kind === "image")
    return (
      <div className="media-panel-pic" onDoubleClick={() => openLightbox(m.id)}>
        <MediaImage id={m.id} badge />
      </div>
    );
  if (m.kind === "video" || m.kind === "embed")
    return (
      <div className="media-panel-pic video" style={{ aspectRatio: m.kind === "embed" ? "16 / 9" : `${m.w || 16} / ${m.h || 9}` }}>
        <VideoBody m={m} where="block" />
      </div>
    );
  if (m.kind === "pdf")
    return (
      <div className="media-panel-pic plain">
        <PdfBlock m={m} />
      </div>
    );
  if (m.kind === "web")
    return (
      <div className="media-panel-pic plain">
        <WebCard m={m} />
      </div>
    );
  return (
    <div className="media-panel-pic plain">
      <FileCard m={m} where="block" />
    </div>
  );
}

function UsedChips({ store, uses }: { store: Store; uses: MediaUse[] }) {
  if (!uses.length) return <span className="muted">沒有用到</span>;
  const max = 2;
  return (
    <span className="col-boards">
      {uses.slice(0, max).map((u, i) => (
        <span key={i} className="chip">
          {useLabel(store, u).name}
        </span>
      ))}
      {uses.length > max && <span className="chip-more">+{uses.length - max}</span>}
    </span>
  );
}

/** 媒體面板（設計圖 78b） */
/** onClose：不在媒體庫頁時（關係圖頁）關掉面板；沒有就回到媒體庫 */
export function MediaPanel({ id, uses, allUses, onClose }: { id: string; uses: MediaUse[]; allUses: Map<string, MediaUse[]>; onClose?(): void }) {
  const app = useApp();
  const { store, showMedia } = app;
  const snap = useSnapshot(store);
  const m = snap.media[id];
  const [naming, setNaming] = useState(false);
  const [moving, setMoving] = useState(false);
  if (!m) return null;
  const folder = F.folderOf(snap.mediaFolders, m);
  // 別人的媒體（在分享的白板上）不在我的資料夾裡
  const mineMedia = !store.ownerName(id);
  const who = m.createdBy ? (mediaHub()?.sync?.peers.find((p) => p.user.id === m.createdBy)?.user.name ?? "") : "";
  return (
    <aside className="media-panel">
      {moving && (
        <MoveToFolder
          sub={m.name}
          current={folder}
          onClose={() => setMoving(false)}
          onPick={(to) => {
            setMoving(false);
            moveMediaTo(app, [id], to);
          }}
        />
      )}
      <div className="media-panel-tools">
        {(m.kind === "image" || m.kind === "pdf" || m.kind === "web" || officeKind(m)) && (
          <Tip label={m.kind === "image" ? "全螢幕看" : m.kind === "pdf" ? "打開閱讀器" : m.kind === "web" ? "在右欄打開" : "全螢幕"}>
            <button className="icon-btn" onClick={() => openMedia(m, app)}>
              <Icon name="expand" size={16} />
            </button>
          </Tip>
        )}
        <Tip label="關閉">
          <button className="icon-btn" onClick={() => (onClose ? onClose() : showMedia(null))}>
            <Icon name="x" size={16} />
          </button>
        </Tip>
      </div>
      <PanelPreview m={m} />
      {naming && !store.readOnly ? (
        <input
          className="media-panel-name editing"
          autoFocus
          defaultValue={m.name}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => {
            store.undo.stopCapturing();
            renameMedia(store, id, e.target.value);
            setNaming(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
            if (e.key === "Escape") {
              e.currentTarget.value = m.name;
              e.currentTarget.blur();
            }
          }}
        />
      ) : (
        <h2 className="media-panel-name" onClick={() => setNaming(true)}>
          {m.name}
        </h2>
      )}
      <dl className="media-panel-info">
        {mineMedia && (
          <>
            <dt>資料夾</dt>
            <dd className="media-folder-line">
              <button className="media-folder-chip" onClick={() => showMedia(id, folder ?? F.UNFILED)} title="打開這個資料夾">
                <Icon name={folder ? "folder" : "unfiled"} size={14} className={folder ? "mfolder-icon" : undefined} />
                <span>{folder ? F.pathText(snap.mediaFolders, folder) : "未分類"}</span>
              </button>
              {!store.readOnly && (
                <button className="btn small" onClick={() => setMoving(true)}>
                  移動
                </button>
              )}
            </dd>
          </>
        )}
        <dt>類型</dt>
        <dd>{typeName(m)}</dd>
        {m.url && (
          <>
            <dt>網址</dt>
            <dd className="media-url">
              <a href={m.url} onClick={(e) => (e.preventDefault(), void openExternal(m.url!))} title={m.url}>
                {m.url}
              </a>
            </dd>
          </>
        )}
        {m.kind === "web" && m.desc && (
          <>
            <dt>摘要</dt>
            <dd className="media-desc">{m.desc}</dd>
          </>
        )}
        {(m.kind === "image" || (m.kind === "video" && m.w > 0)) && (
          <>
            <dt>尺寸</dt>
            <dd>
              {m.w} × {m.h}
            </dd>
          </>
        )}
        {(m.kind === "video" || m.kind === "audio" || m.kind === "embed") && fmtDuration(m.duration) && (
          <>
            <dt>長度</dt>
            <dd>{fmtDuration(m.duration)}</dd>
          </>
        )}
        {m.kind === "pdf" && (
          <>
            <dt>頁數</dt>
            <dd>{m.pages ? `${m.pages} 頁` : m.pages === 0 ? "有密碼" : "—"}</dd>
          </>
        )}
        {m.size > 0 && (
          <>
            <dt>大小</dt>
            <dd>{fileSize(m.size)}</dd>
          </>
        )}
        <dt>加入</dt>
        <dd>
          {formatTime(m.createdAt)}
          {who && `・${who}`}
        </dd>
      </dl>
      <div className="media-panel-sep" />
      <div className="media-panel-label">
        用在 <span>{uses.length}</span>
      </div>
      {uses.length ? (
        <ul className="media-uses">
          {uses.map((u, i) => {
            const l = useLabel(store, u);
            return (
              <li key={i} onClick={() => goToUse(app, u)}>
                <Icon name={l.icon} size={16} />
                <span className="name">{l.name}</span>
                <span className="kind">{l.kind}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted media-unused">還沒有用在任何地方</p>
      )}
      <div className="media-panel-sep" />
      <div className="media-panel-actions">
        {m.url ? (
          <button className="btn small" onClick={() => void openExternal(m.url!)}>
            <Icon name="external" size={16} />
            用瀏覽器開啟
          </button>
        ) : (
          <button className="btn small" onClick={() => void mediaHub()?.download(id)}>
            <Icon name="download" size={16} />
            下載
          </button>
        )}
        {m.kind === "file" && (
          <button className="btn small" onClick={() => openMedia(m, app)}>
            打開
          </button>
        )}
        <span className="grow" />
        {!store.readOnly && (
          <button className="btn-link danger" onClick={() => void confirmDeleteMedia(app, [id], allUses).then((ok) => ok && showMedia(null))}>
            永久刪除
          </button>
        )}
      </div>
    </aside>
  );
}
