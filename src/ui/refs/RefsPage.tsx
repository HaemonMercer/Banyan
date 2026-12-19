// 文獻庫頁（spec「文獻庫與想法」的「文獻庫頁的版面」，設計圖 76–76e）：
// 左邊是清單欄（全部文獻、未分類、重複的、收藏集樹、標籤），右邊是文獻庫這個資料庫（表格），點一列在最右邊打開文獻面板。
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { detectFormat, FORMAT_NAMES, parseFile, type Format } from "../../refs/formats";
import type { Parsed } from "../../refs/bibtex";
import { byline, DUP_NAMES, fieldName, fieldText, filledFields, findDup, kindOf, TYPE_FIELDS, TYPE_NAMES, typeFields, type Csl, type CslKey, type DupReason, type RefType } from "../../refs/csl";
import { detectIdent, IDENT_NAMES, lookup, NotFound } from "../../refs/lookup";
import { P, REFS_BOARD, REFS_DB } from "../../refs/ids";
import * as A from "../../store/actions";
import * as D from "../../store/dbActions";
import type { Snapshot } from "../../store/doc";
import type { Card } from "../../store/model";
import * as R from "../../store/refs";
import { AppCtx, loadLocal, REFS_ALL, REFS_DUPS, REFS_UNFILED, saveLocal, useApp, useSnapshot } from "../app-state";
import { confirmDeleteCards } from "../CardPanel";
import { DatabasePane, type Outside } from "../DatabasesPage";
import { currentView } from "../database/local";
import { Pop, Row, Sep, type At } from "../database/Pop";
import { Tag } from "../database/props";
import { Icon } from "../Icon";
import { Tip } from "../Menu";
import { copyBibtex, exportRefs, freshRef, readText, refsDb, useFetcher } from "./io";
import { TypeMenu } from "./TypeMenu";
import { canDropAttach, dropOnRef } from "./Attachments";
import { addFiles } from "../../media/add";
import { rememberFresh } from "../../editor/imageUi";
import { MEDIA_DRAG } from "../Canvas";

/** 導航列上的名字：全部文獻不另外寫 */
export function refsScopeName(snap: Snapshot, scope: string | undefined): string | null {
  if (!scope || scope === REFS_ALL) return null;
  if (scope === REFS_UNFILED) return "未分類";
  if (scope === REFS_DUPS) return "重複的";
  const c = snap.collections[scope];
  return c ? c.name || "未命名收藏集" : null;
}


const FOLDS = "banyan.refs.folds";
const COLL_DRAG = "application/x-banyan-coll";

export function RefsPage() {
  const app = useApp();
  const { store, page, showRefs, setOpenCard } = app;
  const snap = useSnapshot(store);
  const scope = (page.kind === "refs" && page.scope) || REFS_ALL;
  const [over, setOver] = useState<string | null>(null);
  const [importing, setImporting] = useState<{ name: string; format: Format; items: Parsed[] } | null>(null);
  const db = refsDb(snap);

  // 第一次打開工作區的文獻庫時建立（spec「資料」：用固定的 id）
  useEffect(() => R.ensureRefs(store), [store]);
  // 收藏集被刪掉了：回到全部文獻
  useEffect(() => {
    if (![REFS_ALL, REFS_UNFILED, REFS_DUPS].includes(scope) && !snap.collections[scope]) showRefs();
  }, [scope, snap.collections, showRefs]);

  const scopeFn = useMemo(() => {
    if (scope === REFS_UNFILED) return (c: Card | undefined) => !!c?.ref && R.collsOf(c).length === 0;
    if (scope === REFS_ALL || scope === REFS_DUPS) return (c: Card | undefined) => !!c?.ref;
    const ids = R.withDescendants(snap, scope);
    return (c: Card | undefined) => !!c?.ref && R.collsOf(c).some((x) => ids.includes(x));
    // 只有收藏集變了才換，表格才不會一直重算
  }, [scope, snap.collections]); // eslint-disable-line react-hooks/exhaustive-deps

  const inColl = snap.collections[scope] ? scope : null;
  const open = useCallback((id: string) => setOpenCard(id), [setOpenCard]);
  const addManual = (type: RefType) => {
    const [id] = R.addRefs(store, [{ csl: typeFields(type, { type: "document" }) as Csl }], { collection: inColl });
    if (!id) return;
    freshRef.id = id;
    setOpenCard(id);
  };

  const startImport = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const text = await readText(f);
    const format = detectFormat(f.name, text);
    if (!format) return app.toast("看不出檔案的格式：可以匯入 BibTeX、RIS、CSL-JSON", undefined, { icon: "error" });
    let items: Parsed[] = [];
    try {
      items = parseFile(format, text);
    } catch {
      return app.toast(`讀不懂這個 ${FORMAT_NAMES[format]} 檔案`, undefined, { icon: "error" });
    }
    if (!items.length) return app.toast("檔案裡沒有文獻", undefined, { icon: "error" });
    setImporting({ name: f.name, format, items });
  };

  const removeFromLib = async (cardIds: string[]) => {
    const ok = await app.confirm({
      title: cardIds.length === 1 ? `把「${snap.cards[cardIds[0]]?.name || "未命名文獻"}」移出文獻庫？` : `把 ${cardIds.length} 篇移出文獻庫？`,
      body: "書目資料會刪除，卡片和筆記留在卡片庫。",
      note: "可以用 ⌘Z 復原。",
      confirmLabel: "移出",
      danger: true,
    });
    if (ok) R.unmakeRefs(store, cardIds);
  };
  const cardIdsOf = (itemIds: string[]) => itemIds.flatMap((id) => {
    const it = snap.items[REFS_BOARD]?.[id];
    return it?.type === "card" ? [it.cardId] : [];
  });

  const outside: Outside = {
    over(x, y) {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-coll]");
      const id = el?.dataset.coll ?? null;
      setOver((o) => (o === id ? o : id));
      return !!id;
    },
    drop(cardIds, x, y) {
      const id = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-coll]")?.dataset.coll;
      if (!id || !snap.collections[id]) return;
      const n = R.addToCollection(store, cardIds, id);
      app.toast(n ? `已加進「${snap.collections[id].name || "未命名收藏集"}」${n} 篇` : "都已經在這個收藏集裡");
    },
  };

  // 拖檔案、媒體到表格（spec「文獻的附件」）：拖到某一列上附到那一篇（那列藍框）；PDF 拖到空白處建立新文獻
  const rowEl = useRef<HTMLElement | null>(null);
  const markRow = (el: HTMLElement | null) => {
    if (rowEl.current === el) return;
    rowEl.current?.classList.remove("attach-over");
    rowEl.current = el;
    el?.classList.add("attach-over");
  };
  const isBib = (f: File) => /\.(bib|bibtex|ris|json)$/i.test(f.name);
  const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
  const newFromPdfs = async (mediaIds: string[]) => {
    const now = store.getSnapshot();
    const ids = mediaIds.filter((id) => now.media[id]?.kind === "pdf");
    if (!ids.length) return;
    const refs = R.addRefs(store, ids.map((id) => ({ csl: { type: "document", title: now.media[id].name } as Csl })), { collection: inColl });
    refs.forEach((r, i) => R.addAttachments(store, r, [ids[i]]));
    store.undo.stopCapturing();
    if (refs[0]) setOpenCard(refs[0]);
    app.toast(refs.length > 1 ? `已建立 ${refs.length} 篇文獻，附上 PDF` : "已建立一篇文獻，附上這份 PDF", { label: "復原", run: () => store.undo.undo() });
  };
  const onDropMain = async (data: DataTransfer) => {
    const row = rowEl.current?.dataset.card;
    markRow(null);
    if (row && snap.cards[row]?.ref && !store.readOnly) return dropOnRef(app, row, data);
    const files = [...data.files];
    if (files.some(isBib)) return startImport(files.filter(isBib));
    if (store.readOnly) return;
    const media = data.getData(MEDIA_DRAG);
    if (media) return snap.media[media]?.kind === "pdf" ? newFromPdfs([media]) : app.toast("拖到某一篇文獻上就能附上");
    const pdfs = files.filter(isPdf);
    if (!pdfs.length) return files.length && app.toast("拖到某一篇文獻上就能附上；拖到空白處只接受 PDF 和 BibTeX、RIS、CSL-JSON");
    const r = await addFiles(pdfs, app.toast);
    if (!r) return;
    rememberFresh(r.media, r.fresh);
    await newFromPdfs(r.ids);
  };

  const title = refsScopeName(snap, scope) ?? "全部文獻";
  const menuRows = (cardIds: string[], done: () => void): ReactNode => (
    <>
      <Sep />
      <Row icon="copy" label="複製 BibTeX" onClick={() => (done(), void copyBibtex(snap, cardIds).then((n) => app.toast(`已複製 ${n} 篇的 BibTeX`)))} />
      {(["bibtex", "ris", "csl"] as Format[]).map((f) => (
        <Row key={f} icon="download" label={`匯出 ${FORMAT_NAMES[f]}`} onClick={() => (done(), exportRefs(snap, cardIds, f, cardIds.length === 1 ? snap.cards[cardIds[0]]?.ref?.["citation-key"] || "文獻" : title))} />
      ))}
      {inColl && !store.readOnly && (
        <Row icon="out" label={`移出「${snap.collections[inColl].name || "未命名收藏集"}」`} onClick={() => (done(), R.removeFromCollection(store, cardIds, inColl))} />
      )}
    </>
  );

  return (
    <div className="dbs refs">
      <RefsList scope={scope} over={over} onImport={startImport} />
      {scope === REFS_DUPS ? (
        <div className="dbs-body">
          <DupsView />
        </div>
      ) : db ? (
        <div
          className="refs-main"
          onDragOver={(e) => {
            if (!canDropAttach(e.dataTransfer)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            const el = (e.target as Element).closest<HTMLElement>("[data-card]");
            markRow(el && snap.cards[el.dataset.card ?? ""]?.ref && !store.readOnly ? el : null);
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && markRow(null)}
          onDrop={(e) => {
            if (!canDropAttach(e.dataTransfer)) return;
            e.preventDefault();
            void onDropMain(e.dataTransfer);
          }}
        >
          <AppCtx.Provider value={{ ...app, boardId: REFS_BOARD }}>
            <DatabasePane
              key={REFS_DB}
              db={db}
              naming={false}
              setNaming={() => {}}
              onRemove={() => {}}
              outside={outside}
              extra={{
                builtin: true,
                title,
                nameLabel: "標題",
                scope: scopeFn,
                openRow: open,
                addRow: () => addManual("article-journal"),
                tools: <AddRefButton collection={inColl} onManual={addManual} onImport={startImport} />,
                menuRows,
                takeOut: (_, ids) => void removeFromLib(cardIdsOf(ids)),
                removeCards: (ids) => void removeFromLib(cardIdsOf(ids)),
                deleteCards: (ids) => void confirmDeleteCards(app, cardIdsOf(ids)),
                removeDb: () => {},
              }}
            />
          </AppCtx.Provider>
        </div>
      ) : (
        <div className="dbs-body" />
      )}
      {importing && <ImportDialog {...importing} collection={inColl} onClose={() => setImporting(null)} />}
    </div>
  );
}

// ---------- 清單欄 ----------

function RefsList({ scope, over, onImport }: { scope: string; over: string | null; onImport(files: File[]): void }) {
  const app = useApp();
  const { store, showRefs } = app;
  const snap = useSnapshot(store);
  const ro = store.readOnly;
  const ids = useMemo(() => R.refIds(snap), [snap]);
  const dups = useMemo(() => R.duplicates(snap), [snap]);
  const [folds, setFolds] = useState<Record<string, boolean>>(() => loadLocal(FOLDS, {}));
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ at: At; id: string | null } | null>(null);
  const [dragOver, setDragOver] = useState<{ id: string | null; where: "before" | "after" | "in" } | null>(null);
  const db = refsDb(snap);

  const count = useMemo(() => {
    const out: Record<string, number> = {};
    for (const c of Object.values(snap.collections)) {
      const inside = R.withDescendants(snap, c.id);
      out[c.id] = ids.filter((id) => R.collsOf(snap.cards[id]).some((x) => inside.includes(x))).length;
    }
    return out;
  }, [snap, ids]);
  const unfiled = ids.filter((id) => !R.collsOf(snap.cards[id]).length).length;

  const kids = (parent: string | null) => Object.values(snap.collections).filter((c) => c.parentId === parent).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  const toggle = (id: string) => {
    const next = { ...folds, [id]: !folds[id] };
    setFolds(next);
    saveLocal(FOLDS, next);
  };
  const newColl = (parent: string | null = null) => {
    if (ro) return;
    const id = R.createCollection(store, "", parent);
    if (parent && folds[parent]) toggle(parent);
    setRenaming(id);
  };
  const remove = async (id: string) => {
    const c = snap.collections[id];
    const sub = R.withDescendants(snap, id).length - 1;
    const ok = await app.confirm({
      title: `刪除收藏集「${c?.name || "未命名收藏集"}」？`,
      body: `${sub ? `底下的 ${sub} 個收藏集會一起刪除。` : ""}裡面的 ${count[id] ?? 0} 篇文獻還在文獻庫，只是不再屬於這個收藏集。`,
      note: "可以用 ⌘Z 復原。",
      confirmLabel: "刪除",
      danger: true,
    });
    if (ok) R.deleteCollection(store, id);
  };

  // 收藏集拖曳：放在上面四分之一是前面、下面四分之一是後面，中間是放進去
  const whereOf = (e: React.DragEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    return y < 0.25 ? "before" : y > 0.75 ? "after" : "in";
  };
  const dropColl = (e: React.DragEvent, target: string | null) => {
    const id = e.dataTransfer.getData(COLL_DRAG);
    setDragOver(null);
    if (!id) return;
    e.preventDefault();
    if (!target) return R.moveCollection(store, id, null, kids(null).length);
    const where = whereOf(e);
    const t = snap.collections[target];
    if (where === "in") return R.moveCollection(store, id, target, kids(target).length);
    const list = kids(t.parentId).filter((c) => c.id !== id);
    const at = list.findIndex((c) => c.id === target) + (where === "after" ? 1 : 0);
    R.moveCollection(store, id, t.parentId, at);
  };

  const tree = (parent: string | null, depth: number): ReactNode =>
    kids(parent).map((c) => {
      const children = kids(c.id);
      const open = !folds[c.id];
      const hint = dragOver?.id === c.id ? ` drop-${dragOver.where}` : "";
      return (
        <li key={c.id}>
          <div
            className={`refs-row${scope === c.id ? " on" : ""}${over === c.id ? " target" : ""}${menu?.id === c.id ? " menu" : ""}${hint}`}
            style={{ paddingLeft: 6 + depth * 16 }}
            data-coll={c.id}
            draggable={!ro && renaming !== c.id}
            onDragStart={(e) => e.dataTransfer.setData(COLL_DRAG, c.id)}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(COLL_DRAG)) return;
              e.preventDefault();
              const where = whereOf(e);
              setDragOver((d) => (d?.id === c.id && d.where === where ? d : { id: c.id, where }));
            }}
            onDragLeave={() => setDragOver((d) => (d?.id === c.id ? null : d))}
            onDrop={(e) => dropColl(e, c.id)}
            onClick={() => showRefs(c.id)}
            onDoubleClick={() => !ro && setRenaming(c.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ at: { x: e.clientX, y: e.clientY }, id: c.id });
            }}
          >
            <button
              className={`refs-fold${children.length ? "" : " none"}`}
              aria-label={open ? "收合" : "展開"}
              onClick={(e) => {
                e.stopPropagation();
                toggle(c.id);
              }}
            >
              {children.length > 0 && <Icon name={open ? "chevD" : "chevR"} size={12} />}
            </button>
            <Icon name="coll" size={15} />
            {renaming === c.id ? (
              <input
                className="dbs-sec-input"
                autoFocus
                defaultValue={c.name}
                placeholder="未命名收藏集"
                onClick={(e) => e.stopPropagation()}
                onBlur={(e) => {
                  R.renameCollection(store, c.id, e.currentTarget.value.trim());
                  setRenaming(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") setRenaming(null);
                }}
              />
            ) : (
              <span className={`refs-name${c.name ? "" : " empty"}`}>{c.name || "未命名收藏集"}</span>
            )}
            <span className="refs-count">{count[c.id] || ""}</span>
            {!ro && (
              <button
                className="icon-btn refs-more"
                aria-label="收藏集選項"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenu({ at: e.currentTarget.getBoundingClientRect(), id: c.id });
                }}
              >
                <Icon name="more" size={14} />
              </button>
            )}
          </div>
          {open && children.length > 0 && <ul>{tree(c.id, depth + 1)}</ul>}
        </li>
      );
    });

  const tags = (db?.props.find((p) => p.id === P.tags)?.options ?? []).filter((o) => ids.some((id) => (snap.cards[id].props?.[P.tags] as string[] | undefined)?.includes(o.id)));
  const addTagFilter = (tag: string) => {
    if (!db) return;
    if (scope === REFS_DUPS) showRefs();
    const view = currentView(db.id, db.views);
    const has = view.filters.find((f) => f.prop === P.tags && f.op === "any");
    const filters = has
      ? view.filters.map((f) => (f === has ? { ...f, value: [...new Set([...((f.value as string[]) ?? []), tag])] } : f))
      : [...view.filters, { id: A.uid(), prop: P.tags, op: "any" as const, value: [tag] }];
    D.updateView(store, REFS_BOARD, db.id, view.id, { filters });
  };
  const fileInput = useRef<HTMLInputElement>(null);

  const fixed = (id: string, icon: "ref" | "unfiled" | "dups", label: string, n: number, warn = false) => (
    <div className={`refs-row${scope === id ? " on" : ""}`} onClick={() => showRefs(id === REFS_ALL ? undefined : id)}>
      <span className="refs-fold none" />
      <Icon name={icon} size={15} />
      <span className="refs-name">{label}</span>
      <span className={`refs-count${warn ? " warn" : ""}`}>{n}</span>
    </div>
  );

  return (
    <div className="dbs-list refs-list">
      <div className="dbs-head">
        <span>文獻庫</span>
        <span className="refs-head-tools">
          {!ro && (
            <Tip label="新增收藏集">
              <button className="icon-btn" aria-label="新增收藏集" onClick={() => newColl(null)}>
                <Icon name="plus" size={16} />
              </button>
            </Tip>
          )}
          <button className="icon-btn" aria-label="文獻庫選項" onClick={(e) => setMenu({ at: e.currentTarget.getBoundingClientRect(), id: null })}>
            <Icon name="more" size={16} />
          </button>
        </span>
      </div>
      <div className="refs-rows">
        {fixed(REFS_ALL, "ref", "全部文獻", ids.length)}
        {fixed(REFS_UNFILED, "unfiled", "未分類", unfiled)}
        {(dups.length > 0 || scope === REFS_DUPS) && fixed(REFS_DUPS, "dups", "重複的", dups.length, true)}
        <div
          className={`refs-sec${dragOver?.id === null ? " drop-in" : ""}`}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes(COLL_DRAG)) return;
            e.preventDefault();
            setDragOver({ id: null, where: "in" });
          }}
          onDragLeave={() => setDragOver((d) => (d?.id === null ? null : d))}
          onDrop={(e) => dropColl(e, null)}
        >
          收藏集
        </div>
        <ul className="refs-tree">{tree(null, 0)}</ul>
        {!Object.keys(snap.collections).length && (
          <button className="refs-empty" disabled={ro} onClick={() => newColl(null)}>
            {ro ? "還沒有收藏集" : "＋ 新增收藏集"}
          </button>
        )}
        {tags.length > 0 && (
          <>
            <div className="refs-sec">標籤</div>
            <div className="refs-tags">
              {tags.map((o) => (
                <button key={o.id} onClick={() => addTagFilter(o.id)} title="加上篩選">
                  <Tag option={o} />
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <input
        ref={fileInput}
        type="file"
        hidden
        accept=".bib,.bibtex,.ris,.json"
        onChange={(e) => {
          onImport([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      {menu && (
        <Pop at={menu.at} onClose={() => setMenu(null)} alignRight={"width" in menu.at}>
          {menu.id && !ro && (
            <>
              <Row icon="plus" label="新增下層收藏集" onClick={() => (setMenu(null), newColl(menu.id))} />
              <Row icon="pencil" label="改名" onClick={() => (setMenu(null), setRenaming(menu.id))} />
              <Sep />
            </>
          )}
          {!menu.id && !ro && (
            <>
              <Row icon="upload" label="匯入檔案…" note="BibTeX、RIS、CSL-JSON" onClick={() => (setMenu(null), fileInput.current?.click())} />
              <Sep />
            </>
          )}
          {(["bibtex", "ris", "csl"] as Format[]).map((f) => (
            <Row
              key={f}
              icon="download"
              label={`匯出 ${FORMAT_NAMES[f]}`}
              onClick={() => {
                setMenu(null);
                const list = menu.id ? ids.filter((id) => R.collsOf(snap.cards[id]).some((x) => R.withDescendants(snap, menu.id!).includes(x))) : ids;
                const n = exportRefs(snap, list, f, menu.id ? snap.collections[menu.id]?.name || "收藏集" : "文獻庫");
                if (!n) app.toast("沒有文獻可以匯出");
              }}
            />
          ))}
          {menu.id && !ro && (
            <>
              <Sep />
              <Row icon="trash" label="刪除收藏集" danger onClick={() => (setMenu(null), void remove(menu.id!))} />
            </>
          )}
        </Pop>
      )}
    </div>
  );
}

// ---------- 新增文獻 ----------

function AddRefButton({ collection, onManual, onImport }: { collection: string | null; onManual(t: RefType): void; onImport(files: File[]): void }) {
  const { store } = useApp();
  const [at, setAt] = useState<DOMRect | null>(null);
  if (store.readOnly) return null;
  return (
    <>
      <button className="btn primary small refs-add" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => setAt(at ? null : e.currentTarget.getBoundingClientRect())}>
        新增文獻
        <Icon name="chevD" size={14} />
      </button>
      {at && (
        <Pop at={at} alignRight onClose={() => setAt(null)} className="refs-add-pop">
          <AddRefMenu collection={collection} onDone={() => setAt(null)} onManual={(t) => (setAt(null), onManual(t))} onImport={(f) => (setAt(null), onImport(f))} />
        </Pop>
      )}
    </>
  );
}

type Found = { state: "idle" } | { state: "busy" } | { state: "found"; csl: Csl; dup: string | null } | { state: "error"; msg: string; manual: boolean };

function AddRefMenu({ collection, onDone, onManual, onImport }: { collection: string | null; onDone(): void; onManual(t: RefType): void; onImport(files: File[]): void }) {
  const app = useApp();
  const { store, setOpenCard } = app;
  const get = useFetcher();
  const [text, setText] = useState("");
  const [found, setFound] = useState<Found>({ state: "idle" });
  const [types, setTypes] = useState<DOMRect | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const asked = useRef("");
  const ident = detectIdent(text);

  const search = async () => {
    if (!ident) return setFound({ state: "error", msg: text.trim() ? "看不出是 DOI、ISBN、arXiv 編號或網址" : "", manual: false });
    asked.current = text;
    setFound({ state: "busy" });
    try {
      const csl = await lookup(ident, get);
      if (asked.current !== text) return;
      const snap = store.getSnapshot();
      const ids = R.refIds(snap);
      const dup = findDup(csl, ids, (id) => snap.cards[id]?.ref);
      setFound({ state: "found", csl, dup: dup && dup.reason !== "title" ? ids[dup.at] : null });
    } catch (e) {
      if (asked.current !== text) return;
      setFound({ state: "error", msg: e instanceof NotFound ? "查不到，可以手動填" : e instanceof Error ? e.message : "查不到，可以手動填", manual: true });
    }
  };
  const add = () => {
    if (found.state !== "found") return;
    if (found.dup) {
      onDone();
      setOpenCard(found.dup);
      return app.toast("已經在文獻庫");
    }
    const [id] = R.addRefs(store, [{ csl: found.csl }], { collection });
    onDone();
    if (id) setOpenCard(id);
  };
  /** 查不到：改成手動，已經填好查得到的部分（識別碼） */
  const manual = () => {
    const c: Csl = { type: ident?.kind === "isbn" ? "book" : ident?.kind === "url" ? "webpage" : "article-journal" };
    if (ident?.kind === "doi") c.DOI = ident.id;
    if (ident?.kind === "isbn") c.ISBN = ident.id;
    if (ident?.kind === "url") c.URL = ident.id;
    if (ident?.kind === "arxiv") c.URL = `https://arxiv.org/abs/${ident.id}`;
    const [id] = R.addRefs(store, [{ csl: c }], { collection });
    onDone();
    if (!id) return;
    freshRef.id = id;
    setOpenCard(id);
  };

  return (
    <div className="refs-add-menu" ref={menu}>
      <div className="refs-add-label">用識別碼新增</div>
      <label className="refs-ident">
        <input
          autoFocus
          value={text}
          placeholder="貼上 DOI、ISBN、arXiv 編號或網址"
          onChange={(e) => {
            setText(e.target.value);
            if (found.state !== "idle") setFound({ state: "idle" });
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (found.state === "found") add();
            else void search();
          }}
        />
        <span className="refs-ident-hint">{ident ? IDENT_NAMES[ident.kind] : "↵"}</span>
      </label>
      {found.state === "busy" && <div className="refs-found busy">查詢中…</div>}
      {found.state === "found" && (
        <div className="refs-found">
          <small>{found.dup ? "已經在文獻庫" : "查到 1 篇"}</small>
          <b>{found.csl.title || "（沒有標題）"}</b>
          <div className="refs-found-foot">
            <span>{byline(found.csl)}</span>
            <button className="btn primary small" onClick={add}>
              {found.dup ? "打開" : "加入"}
            </button>
          </div>
        </div>
      )}
      {found.state === "error" && found.msg && (
        <div className="refs-found error">
          <span>{found.msg}</span>
          {found.manual && (
            <button className="btn small" onClick={manual}>
              手動填
            </button>
          )}
        </div>
      )}
      <Sep />
      <Row icon="upload" label="匯入檔案…" note="BibTeX、RIS、CSL-JSON" onClick={() => file.current?.click()} />
      <Row icon="pencil" label="手動新增" note="›" active={!!types} onClick={() => setTypes(types ? null : (menu.current?.closest(".db-pop")?.getBoundingClientRect() ?? null))} />
      {types && (
        // 類型子選單放在選單左邊（設計圖 76g）
        <Pop at={types} side="left" onClose={() => setTypes(null)} className="ref-type-pop">
          <TypeMenu onPick={onManual} />
        </Pop>
      )}
      <input
        ref={file}
        type="file"
        hidden
        accept=".bib,.bibtex,.ris,.json"
        onChange={(e) => {
          onImport([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

// ---------- 匯入 ----------

function ImportDialog({ name, format, items, collection, onClose }: { name: string; format: Format; items: Parsed[]; collection: string | null; onClose(): void }) {
  const app = useApp();
  const { store } = app;
  const snap = store.getSnapshot();
  const dups = useMemo(() => {
    const ids = R.refIds(snap);
    return items.flatMap((p, index) => {
      const d = findDup(p.csl, ids, (id) => snap.cards[id]?.ref);
      return d ? [{ index, reason: d.reason }] : [];
    });
  }, [items, snap]);
  // 可能重複的預設略過
  const [adding, setAdding] = useState<Set<number>>(new Set());
  const [coll, setColl] = useState<string>(collection ?? "");
  const n = items.length - dups.length + adding.size;
  const colls = useMemo(() => {
    const out: { id: string; name: string; depth: number }[] = [];
    const walk = (parent: string | null, depth: number) =>
      Object.values(snap.collections)
        .filter((c) => c.parentId === parent)
        .sort((a, b) => a.order - b.order)
        .forEach((c) => {
          out.push({ id: c.id, name: c.name || "未命名收藏集", depth });
          walk(c.id, depth + 1);
        });
    walk(null, 0);
    return out;
  }, [snap.collections]);

  const run = () => {
    const skip = new Set(dups.filter((d) => !adding.has(d.index)).map((d) => d.index));
    const list = items.filter((_, i) => !skip.has(i)).map((p) => ({ csl: p.csl, tags: p.tags }));
    const ids = R.addRefs(store, list, { collection: coll || null });
    onClose();
    app.toast(`已匯入 ${ids.length} 篇`, ids.length ? { label: "復原", run: () => store.undo.undo() } : undefined);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div className="dialog-mask" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog refs-import" role="dialog" aria-modal aria-label="匯入文獻">
        <div className="dialog-title">匯入文獻</div>
        <div className="refs-file">
          <Icon name="upload" size={16} />
          <div>
            <b>{name}</b>
            <small>
              {FORMAT_NAMES[format]}・{items.length} 筆
            </small>
          </div>
        </div>
        <div className="refs-import-sum">會加入 {n} 篇</div>
        {dups.length > 0 && (
          <>
            <div className="refs-import-warn">{dups.length} 篇可能已經在文獻庫</div>
            <div className="refs-import-dups">
              {dups.map((d) => (
                <div key={d.index} className="refs-import-dup">
                  <span className="refs-import-title">{items[d.index].csl.title || "（沒有標題）"}</span>
                  <span className="refs-import-why">{DUP_NAMES[d.reason as DupReason]}</span>
                  <span className="seg">
                    {(["略過", "加入"] as const).map((label, i) => {
                      const on = adding.has(d.index) === (i === 1);
                      return (
                        <button
                          key={label}
                          className={on ? "on" : ""}
                          onClick={() =>
                            setAdding((s) => {
                              const next = new Set(s);
                              if (i === 1) next.add(d.index);
                              else next.delete(d.index);
                              return next;
                            })
                          }
                        >
                          {label}
                        </button>
                      );
                    })}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
        <label className="refs-import-coll">
          <span>加到收藏集</span>
          <select value={coll} onChange={(e) => setColl(e.target.value)}>
            <option value="">不加到收藏集</option>
            {colls.map((c) => (
              <option key={c.id} value={c.id}>
                {"　".repeat(c.depth)}
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="dialog-actions">
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={!n} onClick={run}>
            匯入 {n} 篇
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- 重複合併 ----------

function DupsView() {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const pairs = useMemo(() => R.duplicates(snap), [snap]);
  const [open, setOpen] = useState<string | null>(null);
  const key = (p: R.DupPair) => `${p.a}|${p.b}`;
  const shown = pairs.find((p) => key(p) === open) ? open : pairs[0] ? key(pairs[0]) : null;
  return (
    <div className="refs-dups">
      <h1 className="refs-dups-title">重複的</h1>
      <div className="refs-dups-sub">{pairs.length ? `${pairs.length} 組` : "沒有可能重複的文獻"}</div>
      {pairs.map((p) => (
        <DupPairCard key={key(p)} pair={p} open={shown === key(p)} onOpen={() => setOpen(key(p))} />
      ))}
    </div>
  );
}

function DupPairCard({ pair, open, onOpen }: { pair: R.DupPair; open: boolean; onOpen(): void }) {
  const app = useApp();
  const { store, openBoard } = app;
  const snap = useSnapshot(store);
  const a = snap.cards[pair.a];
  const b = snap.cards[pair.b];
  const ra = a?.ref;
  const rb = b?.ref;
  const fields = useMemo(() => {
    if (!ra || !rb) return [];
    const keys = [...new Set([...TYPE_FIELDS[kindOf(ra)], ...TYPE_FIELDS[kindOf(rb)]])].filter((k) => k !== "citation-key" && k !== "titles");
    return keys.filter((k) => fieldText(ra, k) || fieldText(rb, k));
  }, [ra, rb]);
  // 預設留比較完整的那一邊；那邊沒填的欄用另一邊
  const fuller: "a" | "b" = ra && rb && filledFields(rb) > filledFields(ra) ? "b" : "a";
  const [picks, setPicks] = useState<Partial<Record<CslKey, "a" | "b">>>({});
  if (!a || !b || !ra || !rb) return null;
  const pick = (k: CslKey): "a" | "b" => picks[k] ?? (fieldText(fuller === "a" ? ra : rb, k) ? fuller : fuller === "a" ? "b" : "a");
  const merge = () => {
    R.mergeRefs(store, pair.a, pair.b, fields.filter((k) => pick(k) === "b"));
    app.toast("已合併", { label: "復原", run: () => store.undo.undo() });
  };
  const boardsOf = (id: string) => A.boardsWithCard(store, id).map((x) => snap.boards[x]).filter(Boolean);
  const notes = (c: Card) => c.body.split("\n").filter((l) => l.trim()).length;
  const day = (t: number) => {
    const d = new Date(t);
    const today = new Date();
    return d.toDateString() === today.toDateString() ? "今天" : `${d.getMonth() + 1}/${d.getDate()}`;
  };
  const value = (side: "a" | "b", k: CslKey) => {
    const text = fieldText(side === "a" ? ra : rb, k);
    const on = pick(k) === side;
    return (
      <button className={`refs-pick${on ? " on" : ""}`} disabled={store.readOnly} onClick={() => setPicks((p) => ({ ...p, [k]: side }))}>
        <span className="refs-radio" />
        <span className={text ? "" : "empty"}>{text || "—"}</span>
      </button>
    );
  };
  return (
    <section className={`refs-pair${open ? " open" : ""}`}>
      <div className="refs-pair-head" onClick={onOpen}>
        <div>
          <b>{ra.title || rb.title || "未命名文獻"}</b>
          <small>{DUP_NAMES[pair.reason]}</small>
        </div>
        {!store.readOnly && (
          <span className="refs-pair-tools" onClick={(e) => e.stopPropagation()}>
            <button className="btn small" onClick={() => R.notDuplicate(store, pair.a, pair.b)}>
              不是重複
            </button>
            <button className={`btn small${open ? " primary" : ""}`} onClick={open ? merge : onOpen}>
              合併
            </button>
          </span>
        )}
      </div>
      {open && (
        <div className="refs-grid">
          <span />
          <small>A・{day(a.createdAt)} 加入</small>
          <small>B・{day(b.createdAt)} 加入</small>
          {kindOf(ra) !== kindOf(rb) && (
            <>
              <span className="refs-grid-name">類型</span>
              <span className="refs-plain">{TYPE_NAMES[kindOf(ra)]}</span>
              <span className="refs-plain">{TYPE_NAMES[kindOf(rb)]}</span>
            </>
          )}
          {fields.map((k) => (
            <FieldRow key={k} name={fieldName(kindOf(ra), k)} a={value("a", k)} b={value("b", k)} />
          ))}
          {(ra.titles || rb.titles) && <FieldRow name="其他名字" a={<span className="refs-plain">{fieldText(ra, "titles") || "—"}</span>} b={<span className="refs-plain">{fieldText(rb, "titles") || "—"}</span>} />}
          <FieldRow name="筆記" a={<span className="refs-plain">{notes(a) ? `${notes(a)} 段` : "—"}</span>} b={<span className="refs-plain">{notes(b) ? `${notes(b)} 段` : "—"}</span>} />
          <FieldRow
            name="白板"
            a={<BoardList boards={boardsOf(a.id)} onOpen={(id) => openBoard(id, { focusCard: a.id })} />}
            b={<BoardList boards={boardsOf(b.id)} onOpen={(id) => openBoard(id, { focusCard: b.id })} />}
          />
        </div>
      )}
    </section>
  );
}

const FieldRow = ({ name, a, b }: { name: string; a: ReactNode; b: ReactNode }) => (
  <>
    <span className="refs-grid-name">{name}</span>
    {a}
    {b}
  </>
);

const BoardList = ({ boards, onOpen }: { boards: { id: string; title: string }[]; onOpen(id: string): void }) =>
  boards.length ? (
    <span className="refs-plain">
      {boards.map((x, i) => (
        <button key={x.id} className="link" onClick={() => onOpen(x.id)}>
          {i > 0 && "、"}
          {x.title || "未命名白板"}
        </button>
      ))}
    </span>
  ) : (
    <span className="refs-plain empty">—</span>
  );
