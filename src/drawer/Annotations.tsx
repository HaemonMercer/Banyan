import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BrushIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DeskIcon,
  DocIcon,
  LinkIcon,
  OpenIcon,
  PanelRightIcon,
  PlusIcon,
  QuoteIcon,
  SlidesIcon,
  TrashIcon,
  WhiteboardIcon,
} from "../editor/icons";
import { annotationAt, clearAnnotations, paintAnnotations, selectionIn } from "./annotate";
import { previewKind } from "./preview";
import { ANNO_COLORS, notePage, remarkRef, type AnnoColor, type Annotation, type AnnotationInit, type Attachment, type Item } from "./model";
import { AttachmentViewer } from "./ui";

/**
 * Drawer 的標註（參考 Zotero 的閱讀器）：附件檢視右邊的標註面板、選取文字後的劃記按鈕，
 * 條目 Annotations 分頁也用同一張 `AnnotationCard`。標註存在條目上（`model.ts`），
 * 放到 Desk 是 App 的 `addAnnotsToDesk`（文件寫 `![[@引用鍵#a1]]`、白板放 `annot` 卡片）。
 */

export type AnnoPatch = Partial<Pick<Annotation, "quote" | "text" | "page" | "color">>;

export interface AnnoActions {
  /** 新增一個標註，回傳它的 id */
  onAdd: (init: Omit<AnnotationInit, "att">) => string;
  onEdit: (id: string, patch: AnnoPatch) => void;
  onRemove: (id: string) => void;
  onCopy: (a: Annotation, embed: boolean) => void;
  /** 打開「放到 Desk」的選單（選單的位置） */
  onToDesk: (ids: string[], x: number, y: number) => void;
}

const COLOR_LABEL: Record<AnnoColor, string> = {
  yellow: "Yellow",
  red: "Red",
  green: "Green",
  blue: "Blue",
  purple: "Purple",
  orange: "Orange",
  gray: "Gray",
};

/** 顏色圓點一排 */
export function AnnoColors(props: { value?: AnnoColor; onPick: (c: AnnoColor) => void; small?: boolean }) {
  return (
    <span className={`dr-anno-colors${props.small ? " small" : ""}`}>
      {ANNO_COLORS.map((c) => (
        <button
          key={c}
          className={`dr-anno-dot anno-${c}${props.value === c ? " on" : ""}`}
          title={COLOR_LABEL[c]}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => props.onPick(c)}
        />
      ))}
    </span>
  );
}

/** 跟著內容長高的文字框 */
function Grow(props: { className: string; value: string; placeholder: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [props.value]);
  useEffect(() => {
    if (props.autoFocus) ref.current?.focus();
  }, [props.autoFocus]);
  return (
    <textarea
      ref={ref}
      className={props.className}
      rows={1}
      value={props.value}
      placeholder={props.placeholder}
      onChange={(e) => props.onChange(e.target.value)}
    />
  );
}

/** 一個標註：劃記的原文（顏色條）、評論、頁碼、工具。 */
export function AnnotationCard(props: {
  item: Item;
  a: Annotation;
  lit: boolean;
  actions: AnnoActions;
  /** 打開附件、跳到這段原文（工具列的 Show in file） */
  onJump?: () => void;
  /** 點原文就跳（附件檢視裡：只是捲動，不會離開正在編輯的地方） */
  jumpOnClick?: boolean;
  /** 剛新增：把游標放進評論（或原文，手動新增的） */
  focus?: "quote" | "text" | null;
  onFocus?: () => void;
}) {
  const { a, actions } = props;
  return (
    <div className={`dr-anno anno-${a.color}${props.lit ? " lit" : ""}`} data-anno={a.id} onFocus={props.onFocus}>
      <div className="dr-anno-quote" onClick={props.jumpOnClick ? props.onJump : undefined} title={props.jumpOnClick ? "Click to show it in the file" : undefined}>
        <Grow
          className="dr-anno-quote-text"
          value={a.quote}
          placeholder="Paste or type the quoted text…"
          onChange={(quote) => actions.onEdit(a.id, { quote })}
          autoFocus={props.focus === "quote"}
        />
      </div>
      <Grow
        className="dr-anno-comment"
        value={a.text}
        placeholder="Add a comment…"
        onChange={(text) => actions.onEdit(a.id, { text })}
        autoFocus={props.focus === "text"}
      />
      <div className="dr-anno-foot">
        <AnnoColors small value={a.color} onPick={(color) => actions.onEdit(a.id, { color })} />
        <label className="dr-remark-page" title="Page or location, added to the in-text citation">
          Page
          <input value={a.page} placeholder="—" onChange={(e) => actions.onEdit(a.id, { page: e.target.value })} />
        </label>
        <span className="dr-remark-tools">
          {props.onJump && !props.jumpOnClick && (
            <button className="icon-btn" title="Show in the file" onClick={props.onJump}>
              <OpenIcon />
            </button>
          )}
          <button className="icon-btn" title={`Copy link — [[${remarkRef(props.item, a)}]]`} disabled={!props.item.key} onClick={() => actions.onCopy(a, false)}>
            <LinkIcon />
          </button>
          <button className="icon-btn" title="Copy embed (shows the quote and comment)" disabled={!props.item.key} onClick={() => actions.onCopy(a, true)}>
            <QuoteIcon />
          </button>
          <button
            className="icon-btn"
            title="Add to a Desk document or whiteboard"
            disabled={!props.item.key}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              actions.onToDesk([a.id], r.left, r.bottom + 4);
            }}
          >
            <DeskIcon />
          </button>
          <button className="icon-btn" title="Delete annotation (citations to it will cite the item)" onClick={() => actions.onRemove(a.id)}>
            <TrashIcon />
          </button>
        </span>
      </div>
    </div>
  );
}

/** 條目的 Annotations 分頁：依附件分組。 */
export function AnnotationsTab(props: {
  item: Item;
  lit: string | null;
  onLit: (id: string) => void;
  actions: AnnoActions;
  /** 打開附件（跳到某個標註） */
  onOpen: (att: Attachment, anno?: string) => void;
}) {
  const it = props.item;
  const boxRef = useRef<HTMLDivElement>(null);
  // 從引用點過來（或剛選取）的標註捲進畫面
  useEffect(() => {
    if (props.lit) boxRef.current?.querySelector(`[data-anno="${props.lit}"]`)?.scrollIntoView({ block: "nearest" });
  }, [props.lit]);
  const files = it.attachments.filter((a) => a.kind === "file");
  const groups = [
    ...files.map((att) => ({ att, list: it.annotations.filter((a) => a.att === att.id) })),
    // 附件拿掉了，標註還在
    { att: null, list: it.annotations.filter((a) => !files.some((f) => f.id === a.att)) },
  ].filter((g) => g.list.length || g.att);
  if (!it.annotations.length) {
    return (
      <div className="dr-section dr-remarks">
        <p className="dr-hint">
          Open an attachment and select text to highlight it — each annotation keeps the quote, a color, your comment and the page. Cite one with{" "}
          <code>[[{notePage(it)}#a1]]</code>, put <code>![[{notePage(it)}#a1]]</code> on its own line to show it, or add it to a Desk document or whiteboard.
        </p>
        {files.length > 0 && (
          <div className="dr-actions">
            {files.map((f) => (
              <button key={f.id} className="dr-btn" onClick={() => props.onOpen(f)}>
                <BrushIcon /> Annotate {f.name}
              </button>
            ))}
          </div>
        )}
        {!files.length && <p className="dr-hint">Attach a file to this item to annotate it.</p>}
      </div>
    );
  }
  return (
    <div className="dr-section dr-remarks" ref={boxRef}>
      {groups.map((g) => (
        <div key={g.att?.id ?? "-"} className="dr-anno-group">
          <div className="dr-anno-group-head">
            <span>{g.att ? g.att.name : "From removed attachments"}</span>
            {g.att && (
              <button className="dr-btn" onClick={() => props.onOpen(g.att!)}>
                <BrushIcon /> Annotate
              </button>
            )}
          </div>
          {g.list.map((a) => (
            <AnnotationCard
              key={a.id}
              item={it}
              a={a}
              lit={props.lit === a.id}
              actions={props.actions}
              onFocus={() => props.onLit(a.id)}
              onJump={g.att ? () => props.onOpen(g.att!, a.id) : undefined}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** 能不能在畫面上選字劃記（PDF、圖片、影片在 iframe 或媒體元素裡，選不到） */
const selectable = (name: string, src: string) => !["pdf", "image", "video", "audio", "html"].includes(previewKind(name, src));

/**
 * 附件檢視＋標註：選取文字後出現顏色按鈕（劃記）與 Comment；劃記用 Highlight API 畫在預覽上，
 * 點劃記選取右邊的標註，點標註的原文捲回那裡。target 是 null（檔案庫的檔案沒有條目）時只能看，
 * 面板提示先建條目。
 */
export function AnnotationViewer(props: {
  att: { name: string; src: string };
  target: { item: Item; att: Attachment } | null;
  actions: AnnoActions;
  /** 打開時跳到這個標註 */
  focus?: string;
  /** 檔案庫的檔案沒連到條目：建一個條目 */
  onCreateItem?: () => void;
  onClose: () => void;
}) {
  const { att, target, actions } = props;
  const bodyRef = useRef<HTMLDivElement>(null);
  const sideRef = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState(true);
  const [lit, setLit] = useState<string | null>(props.focus ?? null);
  const [focusField, setFocusField] = useState<{ id: string; field: "quote" | "text" } | null>(null);
  const [pop, setPop] = useState<{ x: number; y: number; below: boolean; quote: string; page: string; ch?: number } | null>(null);
  const [jump, setJump] = useState<{ ch: number; quote: string; stamp: number } | null>(null);
  /** 畫面上找到的標註範圍（依文件順序排標註、點劃記用） */
  const found = useRef(new Map<string, Range>());
  const [order, setOrder] = useState<string[]>([]);
  const canSelect = selectable(att.name, att.src);

  const list = useMemo(() => (target ? target.item.annotations.filter((a) => a.att === target.att.id) : []), [target]);
  const listRef = useRef(list);
  listRef.current = list;
  const litRef = useRef(lit);
  litRef.current = lit;

  // 劃記：內容讀進來、換章、改標註時重畫（預覽是非同步畫的，用 MutationObserver 等它）
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    let raf = 0;
    const paint = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        found.current = paintAnnotations(body, listRef.current, litRef.current);
        const pos = [...found.current.entries()].sort(([, a], [, b]) => a.compareBoundaryPoints(Range.START_TO_START, b));
        const ids = [...pos.map(([id]) => id), ...listRef.current.filter((a) => !found.current.has(a.id)).map((a) => a.id)];
        setOrder((o) => (o.join() === ids.join() ? o : ids));
      });
    };
    paint();
    const mo = new MutationObserver(paint);
    mo.observe(body, { childList: true, subtree: true, characterData: true });
    return () => {
      mo.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [list, lit]);
  useEffect(() => () => clearAnnotations(), []);

  // 打開時跳到指定的標註（等內容畫好）
  const jumped = useRef(false);
  useEffect(() => {
    if (jumped.current || !props.focus) return;
    const a = list.find((x) => x.id === props.focus);
    if (!a) return;
    if (a.ch !== undefined) {
      jumped.current = true;
      setJump({ ch: a.ch, quote: a.quote, stamp: Date.now() });
      return;
    }
    const r = found.current.get(a.id);
    if (r) {
      jumped.current = true;
      r.startContainer.parentElement?.scrollIntoView({ block: "center" });
    }
  }, [order, list, props.focus]);

  // 選取的標註捲進面板裡
  useEffect(() => {
    if (lit) sideRef.current?.querySelector(`[data-anno="${lit}"]`)?.scrollIntoView({ block: "nearest" });
  }, [lit]);

  const showIn = (a: Annotation) => {
    setLit(a.id);
    if (a.ch !== undefined) setJump({ ch: a.ch, quote: a.quote, stamp: Date.now() });
    else found.current.get(a.id)?.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const readSelection = () => {
    const body = bodyRef.current;
    if (!body || !target) return;
    const s = selectionIn(body);
    if (!s) return setPop(null);
    const host = body.getBoundingClientRect();
    const below = s.rect.top < host.top + 48;
    setPop({
      x: Math.min(Math.max(host.left + 8, s.rect.left + s.rect.width / 2), host.right - 8),
      y: below ? s.rect.bottom + 8 : s.rect.top - 8,
      below,
      quote: s.quote,
      page: s.page,
      ...(s.ch !== undefined ? { ch: s.ch } : {}),
    });
  };

  const highlight = (color: AnnoColor, comment: boolean) => {
    if (!pop) return;
    const id = actions.onAdd({ quote: pop.quote, page: pop.page, color, ...(pop.ch !== undefined ? { ch: pop.ch } : {}) });
    document.getSelection()?.removeAllRanges();
    setPop(null);
    setSide(true);
    setLit(id);
    if (comment) setFocusField({ id, field: "text" });
  };

  // 選取消失、按 Esc 就收起劃記按鈕
  useEffect(() => {
    if (!pop) return;
    const change = () => {
      const sel = document.getSelection();
      if (!sel || sel.isCollapsed) setPop(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setPop(null);
      }
    };
    document.addEventListener("selectionchange", change);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("selectionchange", change);
      window.removeEventListener("keydown", key, true);
    };
  }, [pop]);

  const shown = order.length ? order.map((id) => list.find((a) => a.id === id)).filter((a): a is Annotation => !!a) : list;
  // 還沒排進 order 的（剛新增的）放最後
  const rest = list.filter((a) => !shown.includes(a));

  const panel = side && (
    <aside className="dr-anno-side" ref={sideRef}>
      <div className="dr-anno-side-head">
        <span>Annotations</span>
        {list.length > 0 && <span className="dr-count">{list.length}</span>}
        {target && list.length > 0 && target.item.key && (
          <button
            className="icon-btn"
            title="Add all annotations to Desk"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              actions.onToDesk(
                [...shown, ...rest].map((a) => a.id),
                r.left,
                r.bottom + 4,
              );
            }}
          >
            <DeskIcon />
          </button>
        )}
      </div>
      {target ? (
        <>
          {[...shown, ...rest].map((a) => (
            <AnnotationCard
              key={a.id}
              item={target.item}
              a={a}
              lit={lit === a.id}
              actions={actions}
              onFocus={() => setLit(a.id)}
              onJump={() => showIn(a)}
              jumpOnClick
              focus={focusField?.id === a.id ? focusField.field : null}
            />
          ))}
          {!list.length && (
            <p className="dr-hint">
              {canSelect
                ? "Select text in the file, then pick a color to highlight it."
                : "Text in this file can't be selected here. Add an annotation and paste the quote, with its page."}
            </p>
          )}
          <div className="dr-actions">
            <button
              className="dr-btn"
              onClick={() => {
                const id = actions.onAdd({});
                setLit(id);
                setFocusField({ id, field: "quote" });
              }}
            >
              <PlusIcon /> Add annotation
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="dr-hint">Annotations belong to a library item, so they can be cited. Create an item for this file to annotate it.</p>
          {props.onCreateItem && (
            <div className="dr-actions">
              <button className="dr-btn" onClick={props.onCreateItem}>
                <DocIcon /> Create item
              </button>
            </div>
          )}
        </>
      )}
    </aside>
  );

  return (
    <>
      <AttachmentViewer
        att={att}
        onClose={props.onClose}
        jump={jump}
        bodyRef={bodyRef}
        bodyProps={{
          onPointerUp: () => setTimeout(readSelection, 0),
          onKeyUp: (e) => e.shiftKey && readSelection(),
          onClick: (e) => {
            // 點劃記：選取那個標註
            const sel = document.getSelection();
            if (sel && !sel.isCollapsed) return;
            const id = annotationAt(found.current, e.clientX, e.clientY);
            if (id) {
              setSide(true);
              setLit(id);
            }
          },
        }}
        tools={
          <button className={`icon-btn${side ? " on" : ""}`} title={side ? "Hide annotations" : "Show annotations"} onClick={() => setSide((s) => !s)}>
            <PanelRightIcon />
          </button>
        }
        side={panel}
      />
      {pop && (
        <div className={`dr-anno-pop${pop.below ? " below" : ""}`} style={{ left: pop.x, top: pop.y }} onMouseDown={(e) => e.preventDefault()}>
          <BrushIcon />
          <AnnoColors onPick={(c) => highlight(c, false)} />
          <button className="dr-anno-pop-btn" onClick={() => highlight("yellow", true)}>
            Comment
          </button>
        </div>
      )}
    </>
  );
}

/* ─── 放到 Desk ─── */

export interface DeskPlace {
  name: string;
  /** Markdown 的 Dock 文件（筆記、Word、簡報） */
  docs: { id: string; title: string; kind: "note" | "word" | "slides" }[];
}

/**
 * 標註放到哪裡：先選 Desk 檔案，再選它的白板或 Dock 裡的一份文件；也可以新增一個 Desk 檔案（放在白板上）。
 * doc 是 null 表示白板。
 */
export function DeskPlaceMenu(props: {
  x: number;
  y: number;
  places: DeskPlace[];
  onPick: (file: string | null, doc: string | null) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [file, setFile] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState({ left: props.x, top: props.y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(props.x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(props.y, window.innerHeight - r.height - 8)),
    });
  }, [props.x, props.y, file]);
  useEffect(() => {
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && props.onClose();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (file) setFile(null);
      else props.onClose();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  });
  const q = query.trim().toLowerCase();
  const files = props.places.filter((f) => !q || f.name.toLowerCase().includes(q));
  const open = file !== null ? props.places.find((f) => f.name === file) : undefined;
  return (
    <div className="popover block-menu desk-menu dr-place-menu" ref={ref} style={pos} onPointerDown={(e) => e.stopPropagation()}>
      {open ? (
        <>
          <button className="dr-place-back" onClick={() => setFile(null)}>
            <span className="glyph">
              <ChevronLeftIcon />
            </span>
            <span className="label">{open.name}</span>
          </button>
          <div className="popover-sep" />
          <div className="desk-menu-list">
            <button onClick={() => props.onPick(open.name, null)}>
              <span className="glyph">
                <WhiteboardIcon />
              </span>
              <span className="label">Whiteboard</span>
            </button>
            {open.docs.map((d) => (
              <button key={d.id} onClick={() => props.onPick(open.name, d.id)}>
                <span className="glyph">{d.kind === "slides" ? <SlidesIcon /> : <DocIcon />}</span>
                <span className="label">{d.title || "Untitled"}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="popover-title">Add to Desk</div>
          {props.places.length > 6 && (
            <input
              className="desk-menu-search"
              value={query}
              placeholder="Find a file"
              spellCheck={false}
              autoFocus
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter" && files[0]) setFile(files[0].name);
              }}
            />
          )}
          <div className="desk-menu-list">
            {files.map((f) => (
              <button key={f.name} onClick={() => setFile(f.name)}>
                <span className="glyph">
                  <DeskIcon />
                </span>
                <span className="label">{f.name}</span>
                <span className="hint">
                  <ChevronRightIcon />
                </span>
              </button>
            ))}
          </div>
          {props.places.length > 0 && <div className="popover-sep" />}
          <button onClick={() => props.onPick(null, null)}>
            <span className="glyph">
              <PlusIcon />
            </span>
            <span className="label">New Desk file</span>
          </button>
        </>
      )}
    </div>
  );
}
