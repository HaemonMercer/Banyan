// 白板上的文件（spec「文件在白板上的樣貌：頁面按章節」，設計圖 55、55b）：固定大小的紙，每章一列，內容在 store.docs。
// 分頁用 CSS 多欄：一章是一個固定高度的多欄容器，寫滿一欄就往右接下一欄，一欄就是一頁的內容；紙畫在後面。
import { isPartial } from "../store/parts";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { RichEditor, RichView, type CaretAt } from "../editor/RichEditor";
import { sourceAt } from "../editor/sourceUi";
import type { ChapterAt } from "../editor/chapters";
import { addChapter, addPage, chapterKeys, docBody, ensureChapters, renameChapter, renameDoc, setFolds, touchDoc } from "../store/docs";
import { docGeo, foldableSub, pageAtX, rowAtY, slotX, type Fold } from "../store/docGeo";
import type { DocItem } from "../store/model";
import { PAGE_GAP, pageBox, ROW_GAP, type Row } from "../store/paper";
import { useApp, useSnapshot } from "./app-state";
import { Icon } from "./Icon";
import { Tip } from "./Menu";

interface Chapter extends Row {
  name: string;
  subNames: string[];
}

/** 標題的字；別人的游標不算 */
function headingText(h: Element | undefined) {
  if (!h?.querySelector(".caret")) return h?.textContent?.trim() ?? "";
  const copy = h.cloneNode(true) as Element;
  copy.querySelectorAll(".caret").forEach((c) => c.remove());
  return copy.textContent?.trim() ?? "";
}

interface Props {
  item: DocItem;
  editing: boolean;
  watched?: boolean;
  caretAt: CaretAt | null;
  onMeasure(id: string, h: number, w?: number): void;
  /** 只選了這一頁：第幾章/第幾頁 */
  picked?: string;
  /** 滑過刪除時會被刪掉的頁 */
  doomed?: string;
  startAt: ChapterAt | null;
  onStartAt(id: string, at: ChapterAt): void;
  onPage(id: string, chapter: number, page: number): void;
}

/** 量一份文件每章的頁數、子章節從第幾頁開始、章名 */
function measureRows(el: HTMLElement, box: ReturnType<typeof pageBox>): Chapter[] {
  const gap = 2 * box.m + PAGE_GAP;
  return [...el.querySelectorAll<HTMLElement>(".doc-body > section")].map((s): Chapter => {
    const h2 = [...s.children].filter((c): c is HTMLElement => c.tagName === "H2");
    const h1 = s.firstElementChild?.tagName === "H1" ? s.firstElementChild : undefined;
    return {
      pages: Math.max(1, Math.round((s.scrollWidth + gap) / (box.cw + gap))),
      subs: h2.map((h) => Math.max(0, Math.round((h.offsetLeft - s.offsetLeft) / (box.cw + gap)))),
      name: headingText(h1),
      subNames: h2.map(headingText),
    };
  });
}

export function DocView({ item, editing, watched, caretAt, onMeasure, picked, doomed, startAt, onStartAt, onPage }: Props) {
  const { store, canvas, setOpenCard, toast } = useApp();
  const doc = useSnapshot(store).docs[item.docId];
  const body = docBody(store, item.docId);
  const ref = useRef<HTMLDivElement>(null);
  /** 有收起來的部分時，在看不到的地方排一份完整的來量頁數 */
  const full = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<Chapter[]>([{ pages: 1, subs: [], name: "", subNames: [] }]);
  /** 滑鼠在哪一章 */
  const [hover, setHover] = useState<number | null>(null);
  const page = doc?.page;
  const box = page && pageBox(page);

  useEffect(() => ensureChapters(store, item.docId), [store, item.docId, body]);

  // 摺疊：每章、每個子章節的 key 對到收起來的清單
  const keys = useMemo(() => chapterKeys(store, item.docId), [store, item.docId, doc?.updatedAt, rows]);
  const folded = new Set(doc?.folds ?? []);
  const folds: Fold[] = keys.map((k) => ({ ch: folded.has(k.key), subs: k.subs.map((s) => folded.has(s)) }));
  const anyFold = folds.some((f) => f.ch || f.subs.some(Boolean));
  const geo = page ? docGeo(page, rows, folds) : null;

  // 內容一變就重數每章的頁數，趕在畫面更新前
  const key = page && `${page.size}/${page.landscape}/${page.margin}`;
  useLayoutEffect(() => {
    const el = anyFold ? full.current : ref.current;
    if (!el || !box || !page) return;
    const measure = () => {
      const now = measureRows(el, box);
      if (!now.length) return; // 編輯器正在換
      setRows((prev) => (JSON.stringify(prev) === JSON.stringify(now) ? prev : now));
    };
    measure();
    const mo = new MutationObserver(measure);
    mo.observe(ref.current!, { childList: true, characterData: true, subtree: true });
    if (el !== ref.current) mo.observe(el, { childList: true, characterData: true, subtree: true });
    let alive = true;
    void document.fonts?.ready.then(() => alive && measure());
    return () => {
      alive = false;
      mo.disconnect();
    };
  }, [key, item.id, !!body, anyFold]);

  // 白板上的大小跟著摺疊變
  const size = geo && `${geo.w}x${geo.h}`;
  useLayoutEffect(() => {
    if (geo) onMeasure(item.id, geo.h, geo.w);
  }, [size, item.id, onMeasure]);

  // 打字的時候，藍框跟著游標所在的那一頁
  const geoRef = useRef(geo);
  geoRef.current = geo;
  useEffect(() => {
    const el = ref.current;
    if (!editing || !el || !box || !page) return;
    const onMove = () => {
      const sel = getSelection();
      const at = sel?.focusNode;
      const g = geoRef.current;
      if (!g || !sel?.rangeCount || !at || !el.querySelector(".ProseMirror")?.contains(at)) return;
      const range = document.createRange();
      range.setStart(at, sel.focusOffset);
      // 空的段落量不到游標，用段落自己的位置
      const r = [...range.getClientRects()].pop() ?? (at instanceof Element ? (at.childNodes[sel.focusOffset] instanceof Element ? (at.childNodes[sel.focusOffset] as Element) : at) : at.parentElement!).getBoundingClientRect();
      const all = el.getBoundingClientRect();
      const z = all.width / el.offsetWidth || 1;
      const ch = rowAtY(g, page, (r.top - all.top) / z);
      if (g.rows[ch]) onPage(item.id, ch, pageAtX(g.rows[ch], page, (r.left - all.left) / z + PAGE_GAP / 2));
    };
    document.addEventListener("selectionchange", onMove);
    // 換頁不一定會動到游標
    onMove();
    return () => document.removeEventListener("selectionchange", onMove);
  }, [editing, key, rows, item.id, onPage]);

  if (!doc || !body || !box || !page || !geo) return <div className="card-missing">文件已刪除</div>;
  const starts = rows.map((_, i) => rows.slice(0, i).reduce((a, r) => a + r.pages, 0));
  const left = (slot: number) => slotX(page, slot);
  /** 新增之後直接開始打字 */
  const add = (run: () => ChapterAt | null) => {
    store.undo.stopCapturing();
    const at = run();
    store.undo.stopCapturing();
    if (at) onStartAt(item.id, at);
  };
  const fold = (k: string[], on: boolean) => {
    if (!k.length || store.readOnly) return;
    // 正在打字的地方會被收起來：先結束輸入
    if (on) (document.activeElement as HTMLElement | null)?.closest?.(`[data-doc="${item.id}"]`) && (document.activeElement as HTMLElement).blur();
    store.undo.stopCapturing();
    setFolds(store, item.docId, k, on);
    store.undo.stopCapturing();
  };
  const canFold = rows.length > 1;
  return (
    <>
      <DocName item={item} name={doc.name} />
      <style>{foldCss(item.id, geo.rows, folds, box.h)}</style>
      <div
        ref={ref}
        className="doc-view"
        data-doc={item.id}
        data-layout={JSON.stringify(rows.map(({ pages, subs }) => ({ pages, subs })))}
        data-geo={JSON.stringify(geo)}
        style={{ "--pw": `${box.w}px`, "--ph": `${box.h}px`, "--m": `${box.m}px`, "--cw": `${box.cw}px`, "--ch": `${box.ch}px`, "--gap": `${PAGE_GAP}px`, "--rgap": `${ROW_GAP}px` } as CSSProperties}
        onPointerDownCapture={(e) => {
          const src = e.button === 0 ? sourceAt(e) : null;
          if (!src) return;
          e.stopPropagation();
          e.preventDefault();
          if (store.cards.has(src)) setOpenCard(src);
          else toast(isPartial(store.doc) ? "這張卡片沒有分享給你" : "已刪除的卡片");
        }}
        onPointerDown={(e) => {
          // 編輯中也可以拖名稱
          if (editing && !(e.target as Element).closest(".doc-chapter-name")) e.stopPropagation();
        }}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const scale = r.width / e.currentTarget.offsetWidth || 1;
          setHover(rowAtY(geo, page, (e.clientY - r.top) / scale));
        }}
        onPointerLeave={() => setHover(null)}
      >
        {geo.rows.map((g, chapter) =>
          g.folded
            ? null
            : g.slotOf.map((slot, i) => {
                const f = g.folds.find((x) => x.slot === slot);
                if (f) return f.sub >= 0 && g.slotOf.indexOf(slot) === i ? <FoldSlot key={`${chapter}/${i}`} chapter={chapter} sub={f.sub} pages={f.pages} x={left(slot)} y={g.top} onOpen={store.readOnly ? undefined : () => fold([keys[chapter]?.subs[f.sub]].filter(Boolean), false)} /> : null;
                return (
                  <div key={`${chapter}/${i}`} className={`doc-paper${picked === `${chapter}/${i}` ? " picked" : ""}${doomed?.split(",").includes(`${chapter}/${i}`) ? " doomed" : ""}`} data-chapter-index={chapter} style={{ left: left(slot), top: g.top }}>
                    <span className="doc-no">{starts[chapter] + i + 1}</span>
                  </div>
                );
              }),
        )}
        {editing ? (
          <RichEditor
            doc
            fragment={body}
            docId={item.docId}
            className="doc-body"
            autoFocus={!startAt}
            caretAt={startAt ? null : caretAt}
            startAt={startAt}
            onChange={() => touchDoc(store, item.docId)}
            dragOut={{
              inside: (x, y) => !!document.elementFromPoint(x, y)?.closest(`[data-doc="${item.id}"]`),
              drop: (content, x, y) => canvas.current?.dropBlock(content, x, y) ?? null,
            }}
          />
        ) : watched ? (
          <RichEditor key="watch" watch doc fragment={body} className="doc-body" handles={false} />
        ) : (
          <RichView doc fragment={body} className="doc-body" />
        )}
        {rows.map((r, ch) => {
          const g = geo.rows[ch];
          if (!g) return null;
          const k = keys[ch];
          return (
            <Fragment key={ch}>
              <ChapterName
                name={r.name}
                empty="未命名章節"
                x={0}
                y={g.top}
                chapter={ch}
                folded={g.folded}
                pages={g.folded ? r.pages : undefined}
                onFold={canFold && k && !store.readOnly ? () => fold([k.key], !g.folded) : undefined}
                onRename={(v) => renameChapter(store, item.docId, ch, -1, v)}
              />
              {!g.folded &&
                r.subs.map((n, sub) => {
                  // 和章名在同一頁的（第一章沒有內文就是子章節）：只顯示章名
                  if (n <= 0) return null;
                  const on = !!folds[ch]?.subs[sub] && foldableSub(r, sub);
                  return (
                    <ChapterName
                      key={sub}
                      sub
                      subIndex={sub}
                      name={r.subNames[sub]}
                      empty="未命名子章節"
                      x={left(g.slotOf[n] ?? n)}
                      y={g.top}
                      chapter={ch}
                      folded={on}
                      onFold={k?.subs[sub] && !store.readOnly ? () => fold([k.subs[sub]], !on) : undefined}
                      onRename={(v) => renameChapter(store, item.docId, ch, sub, v)}
                    />
                  );
                })}
              {!store.readOnly && !g.folded && (
                <button
                  className={`doc-add-sub${hover === ch ? " on" : ""}`}
                  aria-label="新增頁面"
                  style={{ left: left(g.slots), top: g.top, height: box.h }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onClick={() =>
                    add(() => {
                      const block = addPage(store, item.docId, ch, r, r.pages - 1, []);
                      return block === null ? null : { chapter: ch, sub: -1, block };
                    })
                  }
                >
                  <Icon name="plus" size={18} />
                </button>
              )}
            </Fragment>
          );
        })}
      </div>
      {anyFold &&
        createPortal(
          <div ref={full} className="doc-view doc-measure" style={{ "--pw": `${box.w}px`, "--ph": `${box.h}px`, "--m": `${box.m}px`, "--cw": `${box.cw}px`, "--ch": `${box.ch}px`, "--gap": `${PAGE_GAP}px`, "--rgap": `${ROW_GAP}px`, width: box.w } as CSSProperties}>
            <RichView doc fragment={body} className="doc-body" />
          </div>,
          document.body,
        )}
      {!store.readOnly && (
        <button
          className="doc-add"
          aria-label="新增章節"
          style={{ width: box.w }}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={() => add(() => (addChapter(store, item.docId), { chapter: rows.length, sub: -1 }))}
        >
          <Icon name="plus" size={18} />
        </button>
      )}
    </>
  );
}

/**
 * 收起來的部分用 CSS 藏起來：收起的章整個不顯示，後面的章往上補（用 margin 對到 docGeo 算的位置）；
 * 收起的子章節只留它的標題（看不見，佔一頁），內容不顯示。
 */
function foldCss(id: string, rows: { top: number; folded: boolean }[], folds: Fold[], h: number): string {
  const at = (ch: number) => `[data-doc="${id}"] .doc-body > section:nth-child(${ch + 1})`;
  const out: string[] = [];
  let prev: number | null = null;
  rows.forEach((r, ch) => {
    if (r.folded) return void out.push(`${at(ch)}{display:none}`);
    // 前面收起來的章各留一行名稱的空間
    const want = prev === null ? r.top : r.top - prev - (h + ROW_GAP);
    if (want) out.push(`${at(ch)}{margin-top:${want}px}`);
    prev = r.top;
    folds[ch]?.subs.forEach((on, k) => {
      if (!on) return;
      const h2 = `${at(ch)} > h2:nth-of-type(${k + 1})`;
      const next = `${at(ch)} > h2:nth-of-type(${k + 2})`;
      out.push(`${h2}{visibility:hidden}`, `${h2} ~ :not(${next}):not(${next} ~ *){display:none}`);
    });
  });
  return out.join("\n");
}

/** 收起來的子章節：一頁大的灰底格子，寫有幾頁 */
function FoldSlot({ chapter, sub, pages, x, y, onOpen }: { chapter: number; sub: number; pages: number; x: number; y: number; onOpen?(): void }) {
  return (
    <div className="doc-fold-slot" data-chapter-index={chapter} data-sub={sub} data-fold="" style={{ left: x, top: y }} onDoubleClick={(e) => (e.stopPropagation(), onOpen?.())}>
      <span>{pages} 頁</span>
    </div>
  );
}

/** 雙擊改名的文字 */
function NameText({ name, empty, edit, setEdit, onRename }: { name: string; empty: string; edit: boolean; setEdit(v: boolean): void; onRename(v: string): void }) {
  const { store } = useApp();
  if (!edit) return <span>{name || empty}</span>;
  return (
    <input
      autoFocus
      defaultValue={name}
      placeholder={empty}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => {
        const v = e.currentTarget.value;
        if (v.trim() !== name) {
          store.undo.stopCapturing();
          onRename(v);
          store.undo.stopCapturing();
        }
        setEdit(false);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        // 注音選字的 Enter 不算；WebKit 選完字才送出的那個 Enter 是 229
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") e.currentTarget.value = name;
        if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
      }}
    />
  );
}

/** 章、子章節第一頁上面的名稱（設計圖 56、56c）：拖它和拖頁面一樣；左邊是摺疊箭頭（設計圖 59） */
function ChapterName(p: { name: string; empty: string; sub?: boolean; subIndex?: number; x: number; y: number; chapter: number; folded?: boolean; pages?: number; onFold?(): void; onRename(v: string): void }) {
  const { store } = useApp();
  const [edit, setEdit] = useState(false);
  const { name, empty, sub, folded } = p;
  return (
    <div
      className={`doc-chapter-name${sub ? " sub" : ""}${name ? "" : " empty"}${edit ? " edit" : ""}${folded ? " folded" : ""}`}
      style={{ left: p.x, top: p.y }}
      data-chapter-index={p.chapter}
      data-sub={p.subIndex}
      data-fold={folded && !sub ? "" : undefined}
      onPointerDown={(e) => edit && e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!store.readOnly) setEdit(true);
      }}
    >
      {(p.onFold || folded) && (
        <button
          className="doc-fold"
          aria-label={folded ? "展開" : "摺疊"}
          title={folded ? "展開" : "摺疊"}
          disabled={!p.onFold}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => (e.stopPropagation(), p.onFold?.())}
        >
          <Icon name={folded ? "chevR" : "chevD"} size={14} />
        </button>
      )}
      <NameText name={name} empty={empty} edit={edit} setEdit={setEdit} onRename={p.onRename} />
      {p.pages !== undefined && <span className="doc-fold-pages">{p.pages} 頁</span>}
    </div>
  );
}

/** 左上角頁面外面的名稱：拖它移動整份，雙擊改名。縮放時字一樣大 */
function DocName({ item, name }: { item: DocItem; name: string }) {
  const { store, openDocFocus } = useApp();
  const [edit, setEdit] = useState(false);
  return (
    <div
      className={`doc-name${name ? "" : " empty"}`}
      data-item-name={item.id}
      onPointerDown={(e) => edit && e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!store.readOnly) setEdit(true);
      }}
    >
      <Icon name="doc" size={16} />
      <NameText name={name} empty="未命名文件" edit={edit} setEdit={setEdit} onRename={(v) => renameDoc(store, item.docId, v)} />
      {!edit && (
        <Tip label="全螢幕" shortcut="⌘↵">
          <button
            className="doc-full"
            aria-label="全螢幕"
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              openDocFocus(item.id);
            }}
          >
            <Icon name="expand" size={14} />
          </button>
        </Tip>
      )}
    </div>
  );
}
