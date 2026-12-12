// 白板上的文件（spec「文件在白板上的樣貌：頁面按章節」，設計圖 55、55b）：固定大小的紙，每章一列，內容在 store.docs。
// 分頁用 CSS 多欄：一章是一個固定高度的多欄容器，寫滿一欄就往右接下一欄，一欄就是一頁的內容；紙畫在後面。
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { RichEditor, RichView, type CaretAt } from "../editor/RichEditor";
import { sourceAt } from "../editor/sourceUi";
import type { ChapterAt } from "../editor/chapters";
import { addChapter, addPage, docBody, ensureChapters, renameChapter, renameDoc, touchDoc } from "../store/docs";
import type { DocItem } from "../store/model";
import { docSize, PAGE_GAP, pageBox, ROW_GAP, type Row } from "../store/paper";
import { useApp, useSnapshot } from "./app-state";
import { Icon } from "./Icon";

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

export function DocView({ item, editing, watched, caretAt, onMeasure, picked, doomed, startAt, onStartAt, onPage }: Props) {
  const { store, canvas, setOpenCard, toast } = useApp();
  const doc = useSnapshot(store).docs[item.docId];
  const body = docBody(store, item.docId);
  const ref = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<Chapter[]>([{ pages: 1, subs: [], name: "", subNames: [] }]);
  /** 滑鼠在哪一章 */
  const [hover, setHover] = useState<number | null>(null);
  const page = doc?.page;
  const box = page && pageBox(page);

  useEffect(() => ensureChapters(store, item.docId), [store, item.docId, body]);

  // 內容一變就重數每章的頁數，趕在畫面更新前
  const key = page && `${page.size}/${page.landscape}/${page.margin}`;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !box || !page) return;
    const gap = 2 * box.m + PAGE_GAP;
    const measure = () => {
      const now = [...el.querySelectorAll<HTMLElement>(".doc-body > section")].map((s): Chapter => {
        const h2 = [...s.children].filter((c): c is HTMLElement => c.tagName === "H2");
        const h1 = s.firstElementChild?.tagName === "H1" ? s.firstElementChild : undefined;
        return {
          pages: Math.max(1, Math.round((s.scrollWidth + gap) / (box.cw + gap))),
          subs: h2.map((h) => Math.max(0, Math.round((h.offsetLeft - s.offsetLeft) / (box.cw + gap)))),
          name: headingText(h1),
          subNames: h2.map(headingText),
        };
      });
      if (!now.length) return; // 編輯器正在換
      setRows((prev) => (JSON.stringify(prev) === JSON.stringify(now) ? prev : now));
      const size = docSize(page, now.map((r) => r.pages));
      onMeasure(item.id, size.h, size.w);
    };
    measure();
    const mo = new MutationObserver(measure);
    mo.observe(el, { childList: true, characterData: true, subtree: true });
    let alive = true;
    void document.fonts?.ready.then(() => alive && measure());
    return () => {
      alive = false;
      mo.disconnect();
    };
  }, [key, item.id, onMeasure, !!body]);

  // 打字的時候，藍框跟著游標所在的那一頁
  useEffect(() => {
    const el = ref.current;
    if (!editing || !el || !box) return;
    const onMove = () => {
      const sel = getSelection();
      const at = sel?.focusNode;
      if (!sel?.rangeCount || !at || !el.querySelector(".ProseMirror")?.contains(at)) return;
      const range = document.createRange();
      range.setStart(at, sel.focusOffset);
      // 空的段落量不到游標，用段落自己的位置
      const r = [...range.getClientRects()].pop() ?? (at instanceof Element ? (at.childNodes[sel.focusOffset] instanceof Element ? (at.childNodes[sel.focusOffset] as Element) : at) : at.parentElement!).getBoundingClientRect();
      const all = el.getBoundingClientRect();
      const z = all.width / el.offsetWidth || 1;
      onPage(item.id, Math.floor(((r.top - all.top) / z + ROW_GAP / 2) / (box.h + ROW_GAP)), Math.floor(((r.left - all.left) / z + PAGE_GAP / 2) / (box.w + PAGE_GAP)));
    };
    document.addEventListener("selectionchange", onMove);
    // 換頁不一定會動到游標
    onMove();
    return () => document.removeEventListener("selectionchange", onMove);
  }, [editing, key, rows, item.id, onPage]);

  if (!doc || !body || !box) return <div className="card-missing">文件已刪除</div>;
  const starts = rows.map((_, i) => rows.slice(0, i).reduce((a, r) => a + r.pages, 0));
  const left = (n: number) => n * (box.w + PAGE_GAP);
  const top = (n: number) => n * (box.h + ROW_GAP);
  /** 新增之後直接開始打字 */
  const add = (run: () => ChapterAt | null) => {
    store.undo.stopCapturing();
    const at = run();
    store.undo.stopCapturing();
    if (at) onStartAt(item.id, at);
  };
  return (
    <>
      <DocName item={item} name={doc.name} />
      <div
        ref={ref}
        className="doc-view"
        data-doc={item.id}
        data-layout={JSON.stringify(rows.map(({ pages, subs }) => ({ pages, subs })))}
        style={{ "--pw": `${box.w}px`, "--ph": `${box.h}px`, "--m": `${box.m}px`, "--cw": `${box.cw}px`, "--ch": `${box.ch}px`, "--gap": `${PAGE_GAP}px`, "--rgap": `${ROW_GAP}px` } as CSSProperties}
        onPointerDownCapture={(e) => {
          const src = e.button === 0 ? sourceAt(e) : null;
          if (!src) return;
          e.stopPropagation();
          e.preventDefault();
          if (store.cards.has(src)) setOpenCard(src);
          else toast("已刪除的卡片");
        }}
        onPointerDown={(e) => {
          // 編輯中也可以拖名稱
          if (editing && !(e.target as Element).closest(".doc-chapter-name")) e.stopPropagation();
        }}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const scale = r.width / e.currentTarget.offsetWidth || 1;
          setHover(Math.max(0, Math.min(rows.length - 1, Math.floor(((e.clientY - r.top) / scale + ROW_GAP / 2) / (box.h + ROW_GAP)))));
        }}
        onPointerLeave={() => setHover(null)}
      >
        {rows.map(({ pages }, chapter) =>
          Array.from({ length: pages }, (_, i) => (
            <div key={`${chapter}/${i}`} className={`doc-paper${picked === `${chapter}/${i}` ? " picked" : ""}${doomed?.split(",").includes(`${chapter}/${i}`) ? " doomed" : ""}`} data-chapter-index={chapter} style={{ left: left(i), top: top(chapter) }}>
              <span className="doc-no">{starts[chapter] + i + 1}</span>
            </div>
          )),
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
        {rows.map((r, ch) => (
          <Fragment key={ch}>
            <ChapterName name={r.name} empty="未命名章節" x={left(0)} y={top(ch)} onRename={(v) => renameChapter(store, item.docId, ch, -1, v)} />
            {r.subs.map((n, sub) => (
              // 和章名在同一頁的（第一章沒有內文就是子章節）：只顯示章名
              n > 0 && <ChapterName key={sub} sub name={r.subNames[sub]} empty="未命名子章節" x={left(n)} y={top(ch)} onRename={(v) => renameChapter(store, item.docId, ch, sub, v)} />
            ))}
            {!store.readOnly && (
              <button
                className={`doc-add-sub${hover === ch ? " on" : ""}`}
                aria-label="新增頁面"
                style={{ left: left(r.pages), top: top(ch), height: box.h }}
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
        ))}
      </div>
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

/** 章、子章節第一頁上面的名稱（設計圖 56、56c）：拖它和拖頁面一樣 */
function ChapterName({ name, empty, sub, x, y, onRename }: { name: string; empty: string; sub?: boolean; x: number; y: number; onRename(v: string): void }) {
  const { store } = useApp();
  const [edit, setEdit] = useState(false);
  return (
    <div
      className={`doc-chapter-name${sub ? " sub" : ""}${name ? "" : " empty"}${edit ? " edit" : ""}`}
      style={{ left: x, top: y }}
      onPointerDown={(e) => edit && e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!store.readOnly) setEdit(true);
      }}
    >
      <NameText name={name} empty={empty} edit={edit} setEdit={setEdit} onRename={onRename} />
    </div>
  );
}

/** 左上角頁面外面的名稱：拖它移動整份，雙擊改名。縮放時字一樣大 */
function DocName({ item, name }: { item: DocItem; name: string }) {
  const { store } = useApp();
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
    </div>
  );
}
