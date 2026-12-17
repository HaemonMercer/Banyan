// 歷史與最近刪除（spec「本地歷史」，設計圖 91b–91f）：蓋住整個視窗，左邊是唯讀的舊版本，右邊是清單。
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { JSONContent } from "@tiptap/core";
import * as Y from "yjs";
import { linkSerializer } from "../editor/cardLinkUi";
import { toChapters } from "../editor/chapters";
import { diff, diffSchema, docDiffSchema } from "../editor/diff";
import { hydrateImages } from "../editor/imageUi";
import { markSources } from "../editor/sourceUi";
import { byline, type Csl } from "../refs/csl";
import { Store } from "../store/doc";
import type { Version } from "../store/history";
import type { Card, PropDef } from "../store/model";
import { pageBox } from "../store/paper";
import { capture, nameOf, restoreBoard, restoreCard, restoreDoc, type BoardData, type CardData, type Data, type DocData, type Kind } from "../store/versions";
import { SyncCtx, useSync } from "../sync/ctx";
import { AppCtx, useApp, useSnapshot, type AppState } from "./app-state";
import { Canvas } from "./Canvas";
import { valueOf } from "../store/database";
import { ValueView } from "./database/props";
import { Icon, type IconName } from "./Icon";

export type HistoryAt = { kind: Kind; id: string } | "deleted";

export const KIND_ICON: Record<Kind, IconName> = { card: "card", doc: "doc", board: "board" };
const KIND_NAME: Record<Kind, string> = { card: "卡片", doc: "文件", board: "白板" };
const UNNAMED: Record<Kind, string> = { card: "未命名卡片", doc: "未命名文件", board: "未命名白板" };

const DAY = 86400000;
export function dayName(t: number): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const d = new Date(t);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const back = Math.round((today.getTime() - day) / DAY);
  if (back === 0) return "今天";
  if (back === 1) return "昨天";
  return `${d.getFullYear() === today.getFullYear() ? "" : `${d.getFullYear()}年`}${d.getMonth() + 1}月${d.getDate()}日`;
}
export const clock = (t: number) => new Date(t).toTimeString().slice(0, 5);

/** 依日期分組，順序不變 */
export function groups<T>(list: T[], at: (x: T) => number): [string, T[]][] {
  const out: [string, T[]][] = [];
  for (const x of list) {
    const name = dayName(at(x));
    if (out[out.length - 1]?.[0] === name) out[out.length - 1][1].push(x);
    else out.push([name, [x]]);
  }
  return out;
}

/** 上方列、左邊的預覽、右邊的清單；按鍵都在這裡攔下，不讓底下的頁面收到 */
function Frame(p: { icon: IconName; title: string; onBack(): void; onMove(step: number): void; onRestore?: () => void; actions?: ReactNode; side: ReactNode; wideSide?: boolean; children: ReactNode }) {
  const { store } = useApp();
  const cur = useRef(p);
  cur.current = p;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 詢問視窗開著：交給它
      if (document.querySelector(".dialog-mask")) return;
      const mod = e.metaKey || e.ctrlKey;
      // 白板預覽的移動與縮放
      if ((e.key === " " && !mod) || (mod && e.key === "0") || (e.shiftKey && e.code === "Digit1")) return;
      e.stopPropagation();
      if (mod || e.altKey) {
        // ⌘Z 在剛還原之後可以用
        if (mod && e.key.toLowerCase() === "z") {
          e.preventDefault();
          if (e.shiftKey) store.undo.redo();
          else store.undo.undo();
        }
        return;
      }
      if (e.key === "Escape") cur.current.onBack();
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        cur.current.onMove(e.key === "ArrowUp" ? -1 : 1);
      } else if (e.key === "Enter" && !(e.target instanceof Element && e.target.closest(".hist-top button"))) {
        e.preventDefault();
        cur.current.onRestore?.();
      }
    };
    window.addEventListener("keydown", onKey, true);
    root.current?.focus();
    return () => window.removeEventListener("keydown", onKey, true);
  }, [store]);
  return (
    <div className="hist" role="dialog" aria-label={p.title} tabIndex={-1} ref={root}>
      <div className="hist-top">
        <button className="icon-btn" title="返回（Esc）" onClick={p.onBack}>
          <Icon name="arrowL" />
        </button>
        <span className="hist-name">
          <Icon name={p.icon} size={16} />
          <span>{p.title}</span>
        </span>
        <span className="grow" />
        {p.actions}
        {!store.readOnly && (
          <button className="btn primary hist-restore" disabled={!p.onRestore} onClick={p.onRestore}>
            還原
          </button>
        )}
      </div>
      <div className="hist-body">
        <div className="hist-view">{p.children}</div>
        <aside className={`hist-side${p.wideSide ? " wide" : ""}`}>{p.side}</aside>
      </div>
    </div>
  );
}

/** 選到的那一列要看得到 */
const inView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/** 一張卡片、一份文件、一個白板的歷史 */
export function HistoryView({ kind, id, onClose }: { kind: Kind; id: string; onClose(): void }) {
  const app = useApp();
  const { store } = app;
  const sync = useSync();
  const [list, setList] = useState<Version[] | null>(null);
  /** 選到的版本；null 是目前 */
  const [sel, setSel] = useState<string | null>(null);
  const [marks, setMarks] = useState(false);
  const [data, setData] = useState<{ id: string | null; data: Data } | null>(null);
  const now = useMemo(() => capture(store, kind, id), [store, kind, id]);

  useEffect(() => {
    let on = true;
    void (store.history?.list(kind, id) ?? Promise.resolve([])).then((l) => {
      if (!on) return;
      setList(l);
      setSel(l[0]?.id ?? null);
    });
    return () => void (on = false);
  }, [store, kind, id]);
  useEffect(() => {
    if (!list) return;
    if (!sel) return void (now && setData({ id: null, data: now }));
    let on = true;
    void store.history?.read(sel).then((d) => on && d && setData({ id: sel, data: d }));
    return () => void (on = false);
  }, [store, list, sel, now]);

  const title = nameOf(store, kind, id) || UNNAMED[kind];
  const v = list?.find((x) => x.id === sel);
  const ready = v && data?.id === v.id ? data.data : null;
  const restore = async () => {
    if (!v || !ready || store.readOnly) return;
    const who = sync?.peers.find((p) => p.edit === id)?.user.name;
    if (who && !(await app.confirm({ title: `還原「${title}」？`, body: `${who}正在編輯，還是要還原嗎？`, confirmLabel: "還原" }))) return;
    await store.history?.cut(kind, id);
    store.undo.stopCapturing();
    let lost = 0;
    if (kind === "card") restoreCard(store, id, ready as CardData);
    else if (kind === "doc") restoreDoc(store, id, ready as DocData);
    else lost = restoreBoard(store, id, ready as BoardData).lost;
    store.undo.stopCapturing();
    onClose();
    app.toast(lost ? `已還原，${lost} 張卡片已經刪除，沒有放回去` : `已還原到 ${dayName(v.at)} ${clock(v.at)}`, { label: "復原", run: () => store.undo.undo() });
  };
  const order = [null, ...(list ?? []).map((x) => x.id)];
  return (
    <Frame
      icon={KIND_ICON[kind]}
      title={title}
      onBack={onClose}
      onMove={(d) => setSel(order[Math.max(0, Math.min(order.length - 1, order.indexOf(sel) + d))])}
      onRestore={ready ? () => void restore() : undefined}
      actions={
        kind !== "board" && !!list?.length && (
          // 按下時不拿走焦點，↵ 才會一直是還原
          <label className="hist-marks" onMouseDown={(e) => e.preventDefault()}>
            顯示修改
            <button role="switch" aria-checked={marks} aria-label="顯示修改" className={`switch${marks ? " on" : ""}`} onClick={() => setMarks(!marks)} />
          </label>
        )
      }
      side={
        list && (
          <>
            <button className={`hist-row now${sel ? "" : " on"}`} ref={sel ? undefined : inView} onClick={() => setSel(null)}>
              目前
            </button>
            {groups(list, (x) => x.at).map(([day, vs]) => (
              <section key={day}>
                <h4>{day}</h4>
                {vs.map((x) => (
                  <button key={x.id} className={`hist-row${x.id === sel ? " on" : ""}`} ref={x.id === sel ? inView : undefined} onClick={() => setSel(x.id)}>
                    {clock(x.at)}
                  </button>
                ))}
              </section>
            ))}
          </>
        )
      }
    >
      {data && <Preview key={data.id ?? "now"} kind={kind} id={id} data={data.data} now={marks && data.id ? now : null} />}
    </Frame>
  );
}

/** 最近刪除 */
export function DeletedView({ onClose }: { onClose(): void }) {
  const app = useApp();
  const { store } = app;
  const snap = useSnapshot(store);
  const [all, setAll] = useState<Version[] | null>(null);
  const [only, setOnly] = useState<Kind | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [data, setData] = useState<{ id: string; data: Data; docs?: Record<string, DocData> } | null>(null);

  // 還原、復原之後清單跟著變
  useEffect(() => {
    let on = true;
    void (store.history?.deleted() ?? Promise.resolve([])).then((l) => on && setAll(l));
    return () => void (on = false);
  }, [store, snap.cards, snap.docs, snap.boards]);
  const list = useMemo(() => (all ?? []).filter((v) => !only || v.kind === only), [all, only]);
  const at = list.findIndex((v) => v.id === sel);
  const v = list[Math.max(0, at)] as Version | undefined;
  // 還原的從清單消失：選原本位置的下一個
  const last = useRef(0);
  useEffect(() => {
    if (at >= 0) last.current = at;
    else if (list.length) setSel(list[Math.min(last.current, list.length - 1)].id);
  }, [list, at]);
  useEffect(() => {
    if (!v) return;
    let on = true;
    void (async () => {
      const d = await store.history?.read(v.id);
      const ids = v.kind === "board" && d ? Object.values((d as BoardData).items).flatMap((i) => (i.type === "doc" ? [i.docId as string] : [])) : [];
      const docs = ids.length ? await store.history?.docs(ids) : undefined;
      if (on && d) setData({ id: v.id, data: d, docs });
    })();
    return () => void (on = false);
  }, [store, v?.id]);

  const ready = v && data?.id === v.id ? data : null;
  const restore = () => {
    if (!v || !ready || store.readOnly) return;
    store.undo.stopCapturing();
    let lost = 0;
    let home: string | null = null;
    if (v.kind === "card") restoreCard(store, v.target, ready.data as CardData);
    else if (v.kind === "doc") home = restoreDoc(store, v.target, ready.data as DocData, v.from);
    else lost = restoreBoard(store, v.target, ready.data as BoardData, { from: v.from, docs: ready.docs }).lost;
    store.undo.stopCapturing();
    const open = () => {
      onClose();
      if (v.kind === "card") return app.setOpenCard(v.target);
      if (v.kind === "board") return app.openBoard(v.target);
      const item = home && Object.values(store.getSnapshot().items[home] ?? {}).find((i) => i.type === "doc" && i.docId === v.target);
      if (home) app.openBoard(home, item ? { focusItem: item.id } : undefined);
    };
    app.toast(`已還原「${v.name || UNNAMED[v.kind]}」${lost ? `，${lost} 張卡片已經刪除，沒有放回去` : ""}`, { label: "打開", run: open }, { also: { label: "復原", run: () => store.undo.undo() } });
  };
  return (
    <Frame
      icon="trash"
      title="最近刪除"
      onBack={onClose}
      onMove={(d) => list.length && setSel(list[Math.max(0, Math.min(list.length - 1, Math.max(0, at) + d))].id)}
      onRestore={ready ? restore : undefined}
      wideSide
      side={
        <>
          <div className="hist-kinds">
            {([null, "card", "doc", "board"] as const).map((k) => (
              <button key={k ?? "all"} className={only === k ? "on" : ""} aria-pressed={only === k} onClick={() => setOnly(k)}>
                {k ? KIND_NAME[k] : "全部"}
              </button>
            ))}
          </div>
          {groups(list, (x) => x.deleted!).map(([day, vs]) => (
            <section key={day}>
              <h4>{day}</h4>
              {vs.map((x) => (
                <button key={x.id} className={`hist-row${x === v ? " on" : ""}`} ref={x === v ? inView : undefined} onClick={() => setSel(x.id)}>
                  <Icon name={KIND_ICON[x.kind]} size={16} />
                  <span className="hist-row-name">{x.name || UNNAMED[x.kind]}</span>
                  <span className="hist-row-time">{clock(x.deleted!)}</span>
                </button>
              ))}
            </section>
          ))}
          {all && !list.length && <div className="hist-none">沒有刪除的東西</div>}
        </>
      }
    >
      {v && data && <Preview key={data.id} kind={kindOf(data.data)} id={v.target} data={data.data} docs={data.docs} now={null} />}
    </Frame>
  );
}

const kindOf = (d: Data): Kind => ("items" in d ? "board" : "page" in d ? "doc" : "card");

/** 唯讀的樣子；now 有給就標出和目前不同的地方 */
function Preview({ kind, id, data, docs, now }: { kind: Kind; id: string; data: Data; docs?: Record<string, DocData>; now: Data | null }) {
  if (kind === "board") return <BoardPreview id={id} data={data as BoardData} docs={docs} />;
  if (kind === "doc") {
    const d = data as DocData;
    const box = pageBox(d.page);
    return (
      <div className="hist-scroll">
        <div className="hist-paper" style={{ width: box.w, minHeight: box.h, padding: box.m }}>
          <Content json={now ? diff(d.body, (now as DocData).body) : d.body} doc />
        </div>
      </div>
    );
  }
  const c = data as CardData;
  return (
    <div className="hist-scroll">
      <div className="hist-card">
        {c.ref && (
          <div className="hist-ref">
            <div className="hist-ref-title">{c.ref.title || "未命名文獻"}</div>
            <div className="ref-byline">{byline(c.ref as Csl)}</div>
          </div>
        )}
        {c.idea && (
          <div className="appears">
            <span className="chip idea-chip">
              <Icon name="idea" size={14} />
              想法
            </span>
          </div>
        )}
        <Values id={id} data={c} />
        <Content json={now ? diff(c.body, (now as CardData).body) : c.body} />
      </div>
    </div>
  );
}

/** 屬性的值：只列填過、屬性還在的 */
function Values({ id, data }: { id: string; data: CardData }) {
  const { store } = useApp();
  const snap = store.getSnapshot();
  const defs = new Map<string, PropDef>();
  for (const items of Object.values(snap.items)) for (const i of Object.values(items)) if (i.type === "database" && !i.source) i.props.forEach((p) => defs.set(p.id, p));
  const card = { id, name: "", rest: "", createdAt: data.createdAt, updatedAt: data.createdAt, props: data.props } as unknown as Card;
  const rows = Object.keys(data.props).flatMap((k) => defs.get(k) ?? []).filter((p) => valueOf(card, p) !== undefined);
  if (!rows.length) return null;
  return (
    <div className="hist-props">
      {rows.map((p) => (
        <div key={p.id}>
          <span>{p.name}</span>
          <ValueView p={p} card={card} />
        </div>
      ))}
    </div>
  );
}

export function Content({ json, doc }: { json: JSONContent; doc?: boolean }) {
  const { store } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const as = doc ? docDiffSchema : diffSchema;
    let stop = () => {};
    try {
      const node = as.nodeFromJSON(doc ? { type: "doc", content: toChapters(json.content) } : json);
      el.replaceChildren(linkSerializer(as, store.doc, "view").serializeFragment(node.content));
      if (doc) markSources(el, store);
      stop = hydrateImages(el);
    } catch {
      el.textContent = "";
    }
    return () => stop();
  }, [json, doc, store]);
  return <div ref={ref} className={`md view ${doc ? "doc-body doc-flow" : "panel-text"}`} />;
}

/** 白板：複製一份工作區，把這個版本放進去，用唯讀的畫布畫出來 */
function BoardPreview({ id, data, docs }: { id: string; data: BoardData; docs?: Record<string, DocData> }) {
  const app = useApp();
  const store = useMemo(() => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(app.store.whole()));
    const s = new Store(doc);
    restoreBoard(s, id, data, { docs });
    s.readOnly = true;
    return s;
  }, [app.store, id, data, docs]);
  useEffect(() => () => store.doc.destroy(), [store]);
  const canvas = useRef<AppState["canvas"]["current"]>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const none = useCallback(() => {}, []);
  const state = useMemo<AppState>(
    () => ({
      ...app, store, canvas, selection, setSelection, boardId: id, page: { kind: "board", id }, preview: true, tool: "select", openCard: null, focusCard: null, focusDoc: null,
      openBoard: none, openDatabase: none, openPage: none, showDatabase: none, showRefs: none, showMedia: none, jumpTo: none, setOpenCard: none, setTool: none, openFocus: none,
      openDocFocus: none, openLink: none, touchRecent: none, openHistory: none, openDeleted: none, openTemplates: none, saveTemplate: none, editTemplate: none,
    }),
    [app, store, id, selection, none],
  );
  return (
    <SyncCtx.Provider value={null}>
      <AppCtx.Provider value={state}>
        <Canvas />
      </AppCtx.Provider>
    </SyncCtx.Provider>
  );
}
