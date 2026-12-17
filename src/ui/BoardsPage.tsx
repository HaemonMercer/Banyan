// 白板頁（設計圖 09、10、10b、13）：樹狀清單，可以展開收合、拖曳換位置與換上層。
import { aiMenu, useRemote } from "../ai/activity";
import { Fragment, useMemo, useState } from "react";
import * as A from "../store/actions";
import type { Board } from "../store/model";
import { confirmDeleteBoard, formatTime, loadLocal, saveLocal, useApp, useSnapshot } from "./app-state";
import { Icon } from "./Icon";
import { MoreMenu, Tip } from "./Menu";
import { FromTemplateButton, fromTemplate } from "./Templates";
import { applyBoard } from "../store/templates";
import { fitOnOpen } from "./Canvas";
import { useSync, useSyncApi } from "../sync/ctx";
import { ShareDialog, shareSummary, useAccessMap } from "../sync/ShareDialog";

const COLLAPSED = "banyan.collapsed";
const TREE_DRAG = "application/x-banyan-tree";

interface Row {
  board: Board;
  depth: number;
  hasKids: boolean;
}

type Zone = "before" | "inside" | "after";
interface Over {
  id: string | null; // null：清單下方的空白處＝最上層最後
  zone: Zone;
  forbid: boolean;
}

export function BoardsPage() {
  const app = useApp();
  const remote = useRemote();
  const { store, openBoard, toast } = app;
  const snap = useSnapshot(store);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(loadLocal<string[]>(COLLAPSED, [])));
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<Over | null>(null);
  const sync = useSync();
  const { ws } = useSyncApi();
  // 拆開的工作區（spec「權限」）：分「我的白板」「分享給我的」兩段，寫明分享給誰
  const access = useAccessMap(sync);
  const [sharing, setSharing] = useState<string | null>(null);
  const mine = (id: string) => !access || (access.get(id)?.role ?? "owner") === "owner";

  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsed(next);
    saveLocal(COLLAPSED, [...next]);
  };
  const expand = (id: string) => {
    if (!collapsed.has(id)) return;
    toggle(id);
  };

  /** 依層級排好的列。搜尋時只留符合的白板和它們的上層，全部展開。拆開的工作區：別人建立的最上層白板放後面一段 */
  const { rows, sharedAt } = useMemo(() => {
    const kids: Record<string, Board[]> = {};
    for (const b of Object.values(snap.boards)) {
      const p = b.parentId && snap.boards[b.parentId] ? b.parentId : "";
      (kids[p] ??= []).push(b);
    }
    for (const list of Object.values(kids)) list.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
    const q = query.trim().toLowerCase();
    let keep: Set<string> | null = null;
    if (q) {
      keep = new Set();
      for (const b of Object.values(snap.boards)) {
        if (!(b.title || "未命名白板").toLowerCase().includes(q)) continue;
        keep.add(b.id);
        A.ancestorsOf(store, b.id).forEach((a) => keep!.add(a));
      }
    }
    const out: Row[] = [];
    const walk = (list: Board[], depth: number) => {
      for (const b of list) {
        if (keep && !keep.has(b.id)) continue;
        const hasKids = !!kids[b.id]?.length;
        out.push({ board: b, depth, hasKids });
        if (hasKids && (keep || !collapsed.has(b.id))) walk(kids[b.id], depth + 1);
      }
    };
    const top = kids[""] ?? [];
    const isMine = (id: string) => !access || (access.get(id)?.role ?? "owner") === "owner";
    walk(top.filter((b) => isMine(b.id)), 0);
    const at = access ? out.length : -1;
    if (access) walk(top.filter((b) => !isMine(b.id)), 0);
    return { rows: out, sharedAt: at };
  }, [snap.boards, collapsed, query, store, access]);

  const cardCount = (id: string) => Object.values(snap.items[id] ?? {}).filter((i) => i.type === "card").length;

  const newBoard = (parent: string | null) => {
    store.undo.stopCapturing();
    if (store.readOnly) return;
    const { id } = A.createBoardIn(store, "", { parent });
    if (parent) expand(parent);
    setRenaming(id);
  };

  const newFromTemplate = (parent: string | null) =>
    fromTemplate(app, ["board"], (t) => {
      const id = applyBoard(store, t, { parent });
      if (parent) expand(parent);
      fitOnOpen.add(id);
      return () => openBoard(id);
    });

  const remove = async (id: string) => {
    if (await confirmDeleteBoard(app, id, A.descendantsOf(store, id))) {
      store.undo.stopCapturing();
      A.deleteBoard(store, id);
    }
  };

  // ---------- 拖曳 ----------
  /** 放在 over 的位置時，新的上層與順序 */
  const target = (o: Over): { parent: string | null; index?: number } | null => {
    if (o.id === null) return { parent: null };
    const t = snap.boards[o.id];
    if (!t) return null;
    if (o.zone === "inside") return { parent: t.id };
    const sibs = A.childrenOf(store, t.parentId).filter((x) => x !== dragging);
    const i = sibs.indexOf(t.id);
    return { parent: t.parentId, index: o.zone === "before" ? i : i + 1 };
  };

  const onRowOver = (e: React.DragEvent, id: string) => {
    if (!dragging) return;
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    const zone: Zone = y < 0.25 ? "before" : y > 0.75 ? "after" : "inside";
    const o: Over = { id, zone, forbid: false };
    const t = target(o);
    o.forbid = !!t && id !== dragging && A.isSelfOrDescendant(store, dragging, t.parent);
    if (id === dragging) o.forbid = false;
    e.dataTransfer.dropEffect = o.forbid ? "none" : "move";
    if (over?.id !== o.id || over.zone !== o.zone || over.forbid !== o.forbid) setOver(o);
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const id = dragging;
    const o = over;
    setDragging(null);
    setOver(null);
    if (!id || !o || o.id === id) return;
    const t = target(o);
    if (!t) return;
    store.undo.stopCapturing();
    const r = A.moveBoard(store, id, t.parent, { index: t.index });
    if (!r.ok) toast("不能把白板搬到它自己的下層");
    else if (t.parent) expand(t.parent);
  };

  const L = rows.length;
  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <h1 className="page-title">白板</h1>
          {!store.readOnly && (
            <div className="page-tools">
              <span className="new-group">
                <Tip label="新白板">
                  <button className="btn primary icon-only" onClick={() => newBoard(null)}>
                    <Icon name="plus" />
                  </button>
                </Tip>
                <FromTemplateButton onClick={() => newFromTemplate(null)} />
              </span>
              <MoreMenu title="更多" items={[{ label: "最近刪除", icon: "trash", onSelect: app.openDeleted }, ...aiMenu(remote)]} />
            </div>
          )}
        </div>
        <label className="page-search">
          <Icon name="search" />
          <input placeholder="搜尋" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {Object.keys(snap.boards).length === 0 ? (
          <div className="page-empty">
            <div>還沒有白板</div>
            <Tip label="新白板">
              <button className="btn primary icon-only" onClick={() => newBoard(null)}>
                <Icon name="plus" />
              </button>
            </Tip>
          </div>
        ) : (
          <div
            className={`tree${access ? " split" : ""}`}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              if (over?.id !== null) setOver({ id: null, zone: "after", forbid: false });
            }}
            onDrop={onDrop}
          >
            <div className="tree-head">
              <span className="col-name">名稱</span>
              {access && <span className="col-share">分享</span>}
              <span className="col-num">卡片</span>
              <span className="col-time">最後修改</span>
            </div>
            {rows.map(({ board: b, depth, hasKids }, i) => {
              const o = over?.id === b.id ? over : null;
              const cls = [
                "tree-row",
                dragging === b.id && "dragging",
                o && !o.forbid && o.zone === "inside" && dragging !== b.id && "drop-inside",
                o?.forbid && "drop-forbid",
                o && !o.forbid && o.zone === "before" && "drop-before",
                o && !o.forbid && o.zone === "after" && "drop-after",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <Fragment key={b.id}>
                {access && i === 0 && sharedAt > 0 && <div className="tree-section">我的白板<small>{sharedAt}</small></div>}
                {access && i === sharedAt && <div className="tree-section">分享給我的<small>{rows.length - sharedAt}</small></div>}
                <div
                  className={cls}
                  draggable={renaming !== b.id && mine(b.id)}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(TREE_DRAG, b.id);
                    e.dataTransfer.effectAllowed = "move";
                    setDragging(b.id);
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(null);
                  }}
                  onDragOver={(e) => onRowOver(e, b.id)}
                  onDrop={(e) => {
                    e.stopPropagation();
                    onDrop(e);
                  }}
                  onClick={() => renaming !== b.id && openBoard(b.id)}
                >
                  <span className="grip">
                    <Icon name="grip" size={16} />
                  </span>
                  <span className="col-name" style={{ paddingLeft: depth * 24 }}>
                    {hasKids ? (
                      <button
                        className="twisty"
                        title={collapsed.has(b.id) && !query ? "展開" : "收合"}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggle(b.id);
                        }}
                      >
                        <Icon name={collapsed.has(b.id) && !query ? "chevR" : "chevD"} size={14} />
                      </button>
                    ) : (
                      <span className="twisty" />
                    )}
                    <Icon name="board" />
                    {renaming === b.id ? (
                      <input
                        autoFocus
                        defaultValue={b.title}
                        placeholder="未命名白板"
                        onClick={(e) => e.stopPropagation()}
                        onBlur={(e) => {
                          A.renameBoard(store, b.id, e.currentTarget.value);
                          setRenaming(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.currentTarget.blur();
                          if (e.key === "Escape") setRenaming(null);
                        }}
                      />
                    ) : (
                      <span
                        className={`name${depth === 0 ? " top" : ""}${b.title ? "" : " empty"}`}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (!store.readOnly) setRenaming(b.id);
                        }}
                      >
                        {b.title || "未命名白板"}
                      </span>
                    )}
                    <span className="row-actions" onClick={(e) => e.stopPropagation()}>
                      <Tip label="新增子白板">
                        <button className="icon-btn" onClick={() => newBoard(b.id)}>
                          <Icon name="plus" />
                        </button>
                      </Tip>
                      <MoreMenu
                        title="白板選項"
                        items={
                          store.readOnly
                            ? [{ label: "歷史", icon: "clock", onSelect: () => app.openHistory("board", b.id) }]
                            : [
                                { label: "重新命名", icon: "pencil", onSelect: () => setRenaming(b.id) },
                                { label: "新增子白板", icon: "plus", onSelect: () => newBoard(b.id) },
                                { label: "從模板新增子白板", icon: "template", onSelect: () => newFromTemplate(b.id) },
                                { label: "歷史", icon: "clock", onSelect: () => app.openHistory("board", b.id) },
                                { label: "存成模板", icon: "template", onSelect: () => app.saveTemplate("board", b.id) },
                                ...(access?.get(b.id) ? [{ label: "分享", icon: "people" as const, onSelect: () => setSharing(b.id) }] : []),
                                // 只有建立者能刪除白板
                                ...(mine(b.id) ? [{ label: "刪除白板", icon: "trash" as const, danger: true, sep: true, onSelect: () => remove(b.id) }] : []),
                              ]
                        }
                      />
                    </span>
                  </span>
                  {access && sync && (
                    <span className="col-share">
                      {(() => {
                        const a = access.get(b.id);
                        if (!a) return null;
                        const t = shareSummary(sync, a, !!(b.parentId && snap.boards[b.parentId]));
                        return (
                          <>
                            <Icon name={t.icon} size={14} />
                            <span>{t.text}</span>
                          </>
                        );
                      })()}
                    </span>
                  )}
                  <span className="col-num">{cardCount(b.id)}</span>
                  <span className="col-time">{formatTime(b.updatedAt)}</span>
                </div>
                </Fragment>
              );
            })}
            {!L && <div className="page-none">沒有符合的白板</div>}
          </div>
        )}
        {sharing && sync && ws.kind === "remote" && <ShareDialog ws={ws} sync={sync} boardId={sharing} onClose={() => setSharing(null)} />}
      </div>
    </div>
  );
}
