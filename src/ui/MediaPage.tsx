// 媒體庫頁（設計圖 78、78b）：格子／清單、篩選、排序、搜尋、上傳；點一張在右邊打開媒體面板。
import { useEffect, useMemo, useRef, useState } from "react";
import { addFiles, draggingFiles, filesOf } from "../media/add";
import { mediaHub } from "../media/hub";
import { MediaImage, openLightbox } from "../media/MediaImage";
import { deleteMedia, mediaUses, renameMedia, type MediaUse } from "../store/media";
import type { Media } from "../store/model";
import type { Store } from "../store/doc";
import { formatTime, loadLocal, saveLocal, useApp, useSnapshot, type AppState } from "./app-state";
import { Icon, type IconName } from "./Icon";
import { MoreMenu, Popover, Tip } from "./Menu";

type View = "grid" | "list";
type UseFilter = "all" | "used" | "unused" | `board:${string}`;
type TimeFilter = "all" | "today" | "7d" | "30d";
type SortField = "createdAt" | "name" | "size";
interface ViewState {
  view: View;
  use: UseFilter;
  time: TimeFilter;
  sort: { field: SortField; dir: "asc" | "desc" };
}

const KEY = "banyan.mediaView";
const DEFAULT: ViewState = { view: "grid", use: "all", time: "all", sort: { field: "createdAt", dir: "desc" } };
const SORT_NAMES: Record<SortField, string> = { createdAt: "加入時間", name: "名字", size: "大小" };
const TIME_NAMES: Record<TimeFilter, string> = { all: "全部", today: "今天", "7d": "過去 7 天", "30d": "過去 30 天" };
const DAY = 86400_000;
export const ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/heic,image/heif,.heic,.heif";

export const fileSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** 用在哪裡的名字與圖示 */
export function useLabel(store: Store, u: MediaUse): { icon: IconName; name: string; kind: string } {
  const snap = store.getSnapshot();
  if (u.kind === "card") return { icon: "card", name: snap.cards[u.cardId]?.name || "未命名卡片", kind: "卡片" };
  if (u.kind === "doc") return { icon: "doc", name: snap.docs[u.docId]?.name || "未命名文件", kind: "文件" };
  return { icon: "board", name: snap.boards[u.boardId]?.title || "未命名白板", kind: "白板" };
}

/** 跳到用到圖片的地方 */
export function goToUse(app: AppState, u: MediaUse) {
  if (u.kind === "card") return app.openFocus(u.cardId);
  if (u.kind === "doc") {
    const items = app.store.getSnapshot().items;
    for (const [boardId, list] of Object.entries(items))
      for (const it of Object.values(list)) if (it.type === "doc" && it.docId === u.docId) return app.openBoard(boardId, { focusItem: it.id });
    return;
  }
  app.openBoard(u.boardId, { focusItem: u.itemId });
}

/** 永久刪除：有用到的先問（設計圖 78e） */
export async function confirmDeleteMedia(app: AppState, ids: string[], uses: Map<string, MediaUse[]>): Promise<boolean> {
  const snap = app.store.getSnapshot();
  const n = ids.reduce((sum, id) => sum + (uses.get(id)?.length ?? 0), 0);
  if (n) {
    const one = ids.length === 1;
    const ok = await app.confirm({
      title: one ? `永久刪除「${snap.media[ids[0]]?.name ?? "圖片"}」？` : `永久刪除 ${ids.length} 張圖片？`,
      body: `${one ? "這張圖片" : "這些圖片"}用在 ${n} 個地方，刪除後那裡會顯示「圖片已刪除」。`,
      confirmLabel: "刪除",
      danger: true,
    });
    if (!ok) return false;
  }
  app.store.undo.stopCapturing();
  deleteMedia(app.store, ids);
  app.store.undo.stopCapturing();
  app.toast(ids.length > 1 ? `已刪除 ${ids.length} 張圖片` : "已刪除圖片", { label: "復原", run: () => app.store.undo.undo() });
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
  const fileRef = useRef<HTMLInputElement>(null);
  const open = page.kind === "media" && page.media && snap.media[page.media] ? page.media : null;
  const uses = useMemo(() => mediaUses(store), [store, snap]);

  const list = useMemo(() => {
    const now = Date.now();
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const since = vs.time === "today" ? start.getTime() : vs.time === "7d" ? now - 7 * DAY : vs.time === "30d" ? now - 30 * DAY : 0;
    const needle = q.trim().toLowerCase();
    const out = Object.values(snap.media).filter((m) => {
      if (needle && !m.name.toLowerCase().includes(needle)) return false;
      if (m.createdAt < since) return false;
      const u = uses.get(m.id) ?? [];
      if (vs.use === "used" && !u.length) return false;
      if (vs.use === "unused" && u.length) return false;
      if (vs.use.startsWith("board:") && !u.some((x) => (x.kind === "board" || x.kind === "text") && x.boardId === vs.use.slice(6))) return false;
      return true;
    });
    const f = vs.sort.field;
    const dir = vs.sort.dir === "asc" ? 1 : -1;
    return out.sort((a, b) => dir * (f === "name" ? a.name.localeCompare(b.name, "zh-Hant") : a[f] - b[f]) || b.createdAt - a.createdAt);
  }, [snap.media, uses, vs, q]);

  const picked = [...sel].filter((id) => snap.media[id]);
  const filtering = vs.use !== "all" || vs.time !== "all";

  const upload = async (files: File[]) => {
    const r = await addFiles(files, toast);
    if (r?.ids.length === 1) showMedia(r.ids[0]);
  };

  // 在這一頁 ⌘V：只加進媒體庫
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const files = filesOf(e.clipboardData);
      if (!files.length || store.readOnly) return;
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
    showMedia(id);
  };

  const menu = (m: Media) => [
    { label: "看大圖", icon: "expand" as IconName, onSelect: () => openLightbox(m.id) },
    { label: "下載", icon: "download" as IconName, onSelect: () => void download([m.id]) },
    ...(store.readOnly ? [] : [{ label: "永久刪除", icon: "trash" as IconName, danger: true, onSelect: () => void confirmDeleteMedia(app, [m.id], uses) }]),
  ];

  const download = async (ids: string[]) => {
    const hub = mediaHub();
    if (!hub) return;
    let bad = 0;
    for (const id of ids) if (!(await hub.download(id))) bad++;
    if (bad) toast(navigator.onLine ? "有圖片下載不到" : "離線，有圖片還沒下載", undefined, { icon: "error" });
  };

  const downloadAll = async () => {
    const hub = mediaHub();
    if (!hub) return;
    toast("正在下載全部圖片…", undefined, { icon: "spin", stay: true });
    const r = await hub.downloadAll((done, total) => toast(`正在下載全部圖片…（${done}/${total}）`, undefined, { icon: "spin", stay: true }));
    toast(r.failed ? `有 ${r.failed} 張下載不到，連上之後再試一次` : "全部圖片都在這台裝置上了", undefined, r.failed ? { icon: "error" } : undefined);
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
      <span className="pick-count">已選 {picked.length} 張</span>
      <span className="grow" />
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
      {searching ? (
        <label className="view-search">
          <Icon name="search" size={16} />
          <input
            autoFocus
            placeholder="搜尋名字"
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
      {mediaHub()?.ws.kind === "remote" && <MoreMenu title="更多" items={[{ label: "下載全部到這台裝置", icon: "download", onSelect: () => void downloadAll() }]} />}
      {!store.readOnly && (
        <button className="btn primary small" onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={16} />
          上傳
        </button>
      )}
    </div>
  );

  const pills = filtering && (
    <div className="pills">
      {vs.use !== "all" && (
        <button className="pill" onClick={() => update({ use: "all" })}>
          用在：{vs.use === "used" ? "有用到" : vs.use === "unused" ? "沒有用到" : snap.boards[vs.use.slice(6)]?.title || "未命名白板"}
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

  const content = !Object.keys(snap.media).length ? (
    <div className="page-empty">
      <Icon name="image" size={28} />
      <p>{store.readOnly ? "媒體庫還沒有圖片" : "媒體庫還沒有圖片，可以上傳或直接拖進來"}</p>
      {!store.readOnly && (
        <button className="btn primary" onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={16} />
          上傳
        </button>
      )}
    </div>
  ) : !list.length ? (
    <div className="page-empty">
      <p>沒有符合的圖片</p>
      <button
        className="btn"
        onClick={() => {
          setQ("");
          update({ use: "all", time: "all" });
        }}
      >
        清除篩選
      </button>
    </div>
  ) : vs.view === "grid" ? (
    <div className="mgrid">
      {list.map((m) => (
        <div key={m.id} className={`mgrid-cell${isOn(m.id) ? " on" : ""}`} onClick={(e) => click(e, m.id)} onDoubleClick={() => openLightbox(m.id)}>
          <div className="mgrid-pic">
            <MediaImage id={m.id} thumb badge />
            {m.mime === "image/gif" && <span className="gif-tag">GIF</span>}
            <MoreMenu className="cell-more" items={menu(m)} />
          </div>
          <div className="mgrid-name">{m.name}</div>
          <div className="mgrid-meta">
            {m.w}×{m.h}・{usedText(m.id)}
          </div>
        </div>
      ))}
    </div>
  ) : (
    <div className="ctable mtable">
      <div className="ctable-head">
        <span />
        <span>名字</span>
        {!open && <span>類型</span>}
        {!open && <span>尺寸</span>}
        <span>大小</span>
        {!open && <span>用在</span>}
        <span>加入時間</span>
        <span />
      </div>
      {list.map((m) => (
        <div key={m.id} className={`ctable-row${isOn(m.id) ? " on" : ""}`} onClick={(e) => click(e, m.id)} onDoubleClick={() => openLightbox(m.id)}>
          <span className="mtable-pic">
            <MediaImage id={m.id} thumb />
          </span>
          <span className="mtable-name">{m.name}</span>
          {!open && <span className="muted">{typeName(m.mime)}</span>}
          {!open && (
            <span className="muted">
              {m.w}×{m.h}
            </span>
          )}
          <span className="muted">{fileSize(m.size)}</span>
          {!open && <UsedChips store={store} uses={uses.get(m.id) ?? []} />}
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
        if (store.readOnly || !draggingFiles(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const files = filesOf(e.dataTransfer);
        if (!files.length || store.readOnly) return;
        e.preventDefault();
        void upload(files);
      }}
    >
      <input
        ref={fileRef}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          void upload(files);
        }}
      />
      <div className="media-main">
        <div className="page-inner">
          <div className="page-head">
            <h1 className="page-title">媒體庫</h1>
          </div>
          {bar}
          {pills}
          {Object.keys(snap.media).length > 0 && <div className="media-count">{list.length} 張</div>}
          {content}
        </div>
      </div>
      {open && <MediaPanel key={open} id={open} uses={uses.get(open) ?? []} allUses={uses} />}
    </div>
  );
}

const typeName = (mime: string) => ({ "image/png": "PNG 圖片", "image/jpeg": "JPEG 圖片", "image/gif": "GIF 圖片", "image/webp": "WebP 圖片" })[mime] ?? "圖片";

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
function MediaPanel({ id, uses, allUses }: { id: string; uses: MediaUse[]; allUses: Map<string, MediaUse[]> }) {
  const app = useApp();
  const { store, showMedia } = app;
  const snap = useSnapshot(store);
  const m = snap.media[id];
  const [naming, setNaming] = useState(false);
  if (!m) return null;
  const who = m.createdBy ? (mediaHub()?.sync?.peers.find((p) => p.user.id === m.createdBy)?.user.name ?? "") : "";
  return (
    <aside className="media-panel">
      <div className="media-panel-tools">
        <Tip label="全螢幕看">
          <button className="icon-btn" onClick={() => openLightbox(id)}>
            <Icon name="expand" size={16} />
          </button>
        </Tip>
        <Tip label="關閉">
          <button className="icon-btn" onClick={() => showMedia(null)}>
            <Icon name="x" size={16} />
          </button>
        </Tip>
      </div>
      <div className="media-panel-pic" onDoubleClick={() => openLightbox(id)}>
        <MediaImage id={id} badge />
      </div>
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
        <dt>類型</dt>
        <dd>{typeName(m.mime)}</dd>
        <dt>尺寸</dt>
        <dd>
          {m.w} × {m.h}
        </dd>
        <dt>大小</dt>
        <dd>{fileSize(m.size)}</dd>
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
        <button className="btn small" onClick={() => void mediaHub()?.download(id)}>
          <Icon name="download" size={16} />
          下載
        </button>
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
