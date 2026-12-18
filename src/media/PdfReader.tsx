// PDF 閱讀器（設計圖 81d）：全螢幕、上方工具列（頁碼、縮放、搜尋、下載、關閉）、左邊頁面縮圖。
// 只畫看得到的頁；文字可以選取、複製；⌘F 搜尋，結果標黃；記得每份 PDF 上次看到第幾頁（存在這台裝置）。
// 標註（spec「標註（Annotation）」，設計圖 104～104c）：選字後的標註工具列、附註、框選區域、右欄的標註清單、記成想法。
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Icon } from "../ui/Icon";
import type { MenuItem } from "../ui/Menu";
import { CardBody } from "../ui/CardPanel";
import {
  ANNO_COLORS,
  COLOR_NAME,
  addAnnotation,
  annoRights,
  annotationToIdea,
  annotationsMarkdown,
  canEditAnno,
  deleteAnnotation,
  privacyOf,
  setAnnotationPrivate,
  updateAnnotation,
  type AnnoColor,
  type AnnoFields,
  type Annotation,
  type PdfAnchor,
  type PdfRect,
} from "../store/annotations";
import { AnnoLayer, AnnoPanel, AnnoToolbar, NotePop, ShotThumb, cropPage, hitAnno, lastColor, me, placeOf, rememberColor, selectionAnchor, useAnnotations, type ToolbarActions } from "./Annotate";
import { mediaHub } from "./hub";
import { onReader, openPdfReader, readerTarget } from "./readerNav";
import { isPasswordError, openPdf, pdfjs } from "./pdf";

// ---------- 打開、關閉 ----------

export { openAnnoLink, openPdfReader } from "./readerNav";

const PAGE_KEY = (id: string) => `banyan.pdfPage.${id}`;
const lastPage = (id: string) => Number(localStorage.getItem(PAGE_KEY(id))) || 1;
const PANEL_KEY = "banyan.annoPanel";

export function PdfReader() {
  const t = useSyncExternalStore(onReader, readerTarget);
  // 開發時熱更新會有一下子還沒有 mediaHub
  if (!t || !mediaHub()) return null;
  return createPortal(<Reader key={t.id} id={t.id} jump={t.anno ? { id: t.anno, n: t.n } : null} onClose={() => openPdfReader(null)} />, document.body);
}

// ---------- 閱讀器 ----------

interface Size {
  w: number;
  h: number;
}
interface Hit {
  page: number;
  /** 這一頁的第幾個 */
  nth: number;
}
interface Pt {
  x: number;
  y: number;
}
/** 選了字、還沒標註 */
interface Pending {
  anchor: PdfAnchor;
  quote: string;
  at: Pt;
}

const GAP = 16;
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA");

function Reader({ id, jump, onClose }: { id: string; jump: { id: string; n: number } | null; onClose(): void }) {
  const hub = mediaHub();
  const store = hub!.store;
  const m = store.getSnapshot().media[id];
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState<{ blob: Blob; wrong: boolean } | null>(null);
  const [sizes, setSizes] = useState<Size[]>([]);
  const [scale, setScale] = useState<number | "fit">("fit");
  const [page, setPage] = useState(1);
  const [pageText, setPageText] = useState("1");
  const [thumbs, setThumbs] = useState(true);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [hit, setHit] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [boxW, setBoxW] = useState(800);
  const scroller = useRef<HTMLDivElement>(null);
  const pagesEl = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const texts = useRef<string[] | null>(null);

  // 標註
  const annos = useAnnotations(store, id);
  const [panel, setPanel] = useState(() => !!jump || localStorage.getItem(PANEL_KEY) === "1");
  const [selected, setSelected] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [toolAt, setToolAt] = useState<Pt | null>(null);
  const [notePop, setNotePop] = useState<{ id: string; at: Pt } | null>(null);
  const [areaMode, setAreaMode] = useState(false);
  const [ctx, setCtx] = useState<{ at: Pt; page: number; x: number; y: number } | null>(null);
  const [cardView, setCardView] = useState<string | null>(null);
  const rights = annoRights(store, id);
  const canAnno = rights.public || rights.private;
  const privacy = privacyOf(store, id);
  const sel = annos.find((a) => a.id === selected) ?? null;

  const say = (msg: string) => {
    setNote(msg);
    setTimeout(() => setNote((n) => (n === msg ? null : n)), 3000);
  };
  const togglePanel = (v = !panel) => {
    setPanel(v);
    localStorage.setItem(PANEL_KEY, v ? "1" : "0");
  };

  // 讀檔、打開
  useEffect(() => {
    let live = true;
    let opened: PDFDocumentProxy | null = null;
    void (async () => {
      const blob = await mediaHub()?.blobOf(id);
      if (!live) return;
      if (!blob) return setError(navigator.onLine ? "找不到這份 PDF" : "離線，還沒下載這份 PDF");
      try {
        opened = await openPdf(blob);
        if (live) setDoc(opened);
      } catch (e) {
        if (!live) return;
        if (isPasswordError(e)) setLocked({ blob, wrong: false });
        else setError("這份 PDF 打不開");
      }
    })();
    return () => {
      live = false;
      void opened?.loadingTask.destroy();
    };
  }, [id]);

  const unlock = async (pw: string) => {
    if (!locked) return;
    try {
      setDoc(await openPdf(locked.blob, pw));
      setLocked(null);
    } catch {
      setLocked({ ...locked, wrong: true });
    }
  };

  // 每頁的大小：先用第一頁的猜，讀到再換
  useEffect(() => {
    if (!doc) return;
    let live = true;
    void (async () => {
      const first = (await doc.getPage(1)).getViewport({ scale: 1 });
      const list = Array.from({ length: doc.numPages }, () => ({ w: first.width, h: first.height }));
      if (live) setSizes([...list]);
      for (let i = 2; i <= doc.numPages && live; i++) {
        const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
        if (vp.width !== list[i - 1].w || vp.height !== list[i - 1].h) {
          list[i - 1] = { w: vp.width, h: vp.height };
          if (i % 20 === 0 || i === doc.numPages) setSizes([...list]);
        }
      }
      if (live) setSizes([...list]);
    })();
    return () => void (live = false);
  }, [doc]);

  // 寬度變了（符合寬度）
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]);

  const s = scale === "fit" ? Math.max(0.25, (boxW - 64) / (sizes[0]?.w || 600)) : scale;
  const tops = useMemo(() => {
    const out: number[] = [];
    let y = GAP;
    for (const z of sizes) {
      out.push(y);
      y += z.h * s + GAP;
    }
    out.push(y);
    return out;
  }, [sizes, s]);

  const goto = (n: number, smooth = false) => {
    const el = scroller.current;
    if (!el || !tops.length) return;
    const p = Math.min(Math.max(1, n), sizes.length);
    el.scrollTo({ top: tops[p - 1] - GAP, behavior: smooth ? "smooth" : "auto" });
  };

  /** 跳到一則標註：那一頁、那一段在畫面上方三分之一，閃一下 */
  const show = (a: Annotation) => {
    const el = scroller.current;
    const r = a.anchor.rects[0];
    if (!el || !tops.length || !r) return;
    const p = Math.min(Math.max(1, r.p), sizes.length);
    el.scrollTo({ top: Math.max(0, tops[p - 1] + r.y * s - el.clientHeight / 3) });
    setSelected(a.id);
    setFlash(a.id);
    setTimeout(() => setFlash((f) => (f === a.id ? null : f)), 1300);
  };

  // 回到上次看到的頁；從標註連結打開時跳到那則標註
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !sizes.length) return;
    restored.current = true;
    if (jump) return;
    const p = lastPage(id);
    if (p > 1 && p <= sizes.length) {
      requestAnimationFrame(() => goto(p));
      say(`回到上次看到的第 ${p} 頁`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizes.length]);
  const jumped = useRef(0);
  useEffect(() => {
    if (!jump || !sizes.length || jumped.current === jump.n) return;
    jumped.current = jump.n;
    const a = annos.find((x) => x.id === jump.id);
    setCardView(null);
    if (!a) return say("這則標註已刪除");
    togglePanel(true);
    requestAnimationFrame(() => show(a));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump, sizes.length]);

  // 捲動時更新頁碼
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const mid = el.scrollTop + el.clientHeight / 3;
    let p = 1;
    while (p < sizes.length && tops[p] <= mid) p++;
    if (p !== page) {
      setPage(p);
      setPageText(String(p));
      localStorage.setItem(PAGE_KEY(id), String(p));
    }
  };

  // 縮放時保持在同一頁；跟著位置的工具列、附註框先收起來
  const zoom = (next: number | "fit") => {
    const p = page;
    setScale(next);
    setToolAt(null);
    setPending(null);
    setNotePop(null);
    requestAnimationFrame(() => goto(p));
  };

  // 搜尋：每頁的文字讀一次
  useEffect(() => {
    if (!doc || !query.trim()) {
      setHits([]);
      return;
    }
    let live = true;
    const t = setTimeout(async () => {
      if (!texts.current) {
        const all: string[] = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const c = await (await doc.getPage(i)).getTextContent();
          all.push(c.items.map((it) => ("str" in it ? it.str : "")).join("\n"));
          if (!live) return;
        }
        texts.current = all;
      }
      const q = query.trim().toLowerCase();
      const out: Hit[] = [];
      texts.current.forEach((text, i) => {
        // 一段文字裡的才算（和標黃的方式一致）
        for (const line of text.toLowerCase().split("\n")) {
          let at = line.indexOf(q);
          while (at >= 0) {
            out.push({ page: i + 1, nth: out.filter((h) => h.page === i + 1).length });
            at = line.indexOf(q, at + q.length);
          }
        }
      });
      if (!live) return;
      setHits(out);
      setHit(0);
      if (out.length) goto(out[0].page);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, query]);

  const step = (d: number) => {
    if (!hits.length) return;
    const n = (hit + d + hits.length) % hits.length;
    setHit(n);
    goto(hits[n].page);
  };

  // ---------- 標註 ----------

  /** 一則標註在頁面容器裡的位置（上緣中間、下緣）；那一頁還沒畫就是 null */
  const boxOf = (a: Annotation): { x: number; top: number; bottom: number } | null => {
    const root = pagesEl.current;
    const els = root ? [...root.querySelectorAll<HTMLElement>(`[data-anno="${a.id}"]`)] : [];
    if (!root || !els.length) return null;
    const rb = root.getBoundingClientRect();
    const bs = els.map((e) => e.getBoundingClientRect());
    const top = Math.min(...bs.map((b) => b.top));
    const first = bs.find((b) => b.top === top)!;
    return { x: first.left + first.width / 2 - rb.left, top: top - rb.top, bottom: Math.max(...bs.map((b) => b.bottom)) - rb.top };
  };

  const pick = (a: Annotation) => {
    setPending(null);
    setCtx(null);
    setSelected(a.id);
    const b = boxOf(a);
    setToolAt(b ? { x: b.x, y: b.top - 8 } : null);
  };

  const openNote = (a: Annotation) => {
    const b = boxOf(a);
    const root = pagesEl.current;
    if (!b || !root) return;
    setToolAt(null);
    setSelected(a.id);
    setNotePop({ id: a.id, at: { x: Math.max(8, Math.min(b.x - 160, root.clientWidth - 328)), y: b.bottom + 10 } });
  };

  const add = (f: Omit<AnnoFields, "author">): string | null => {
    store.undo.stopCapturing();
    const aid = addAnnotation(store, id, { ...f, author: me() });
    store.undo.stopCapturing();
    if (!aid) say("這份檔案不能加標註");
    return aid;
  };

  /** 把選的字標起來 */
  const mark = (kind: "highlight" | "underline", color: AnnoColor, withNote = false) => {
    if (!pending) return;
    rememberColor(color);
    const aid = add({ kind, color, anchor: pending.anchor, quote: pending.quote, note: "" });
    window.getSelection()?.removeAllRanges();
    setPending(null);
    if (!aid) return;
    setSelected(aid);
    // 畫出來之後才量得到位置
    requestAnimationFrame(() => {
      const a = { id: aid } as Annotation;
      if (withNote) openNote(a);
      else {
        const b = boxOf(a);
        setToolAt(b ? { x: b.x, y: b.top - 8 } : null);
      }
    });
  };

  const toIdea = (a: Annotation) => {
    store.undo.stopCapturing();
    const card = annotationToIdea(store, id, a.id, m?.name ? `${m.name}.pdf`.replace(/\.pdf\.pdf$/i, ".pdf") : "PDF", canEditAnno(store, a, me()));
    store.undo.stopCapturing();
    if (!card) return say("沒辦法新增想法");
    setToolAt(null);
    setCardView(card);
  };

  /** 選字之後：記成想法、複製也可以不先標註 */
  const pendingIdea = () => {
    if (!pending) return;
    const aid = add({ kind: "highlight", color: lastColor(), anchor: pending.anchor, quote: pending.quote, note: "" });
    window.getSelection()?.removeAllRanges();
    setPending(null);
    if (!aid) return;
    setSelected(aid);
    toIdea({ id: aid } as Annotation);
  };

  const remove = (a: Annotation) => {
    store.undo.stopCapturing();
    deleteAnnotation(store, id, a.id);
    store.undo.stopCapturing();
    setSelected(null);
    setToolAt(null);
    setNotePop(null);
    say("已刪除標註（⌘Z 復原）");
  };

  const lockOf = (a: Annotation) =>
    privacy && canEditAnno(store, a, me())
      ? {
          on: a.private,
          toggle: () => {
            store.undo.stopCapturing();
            setAnnotationPrivate(store, id, a.id, !a.private);
            say(a.private ? "改成公開：看得到這份檔案的人都看得到" : "改成只有我看得到");
          },
        }
      : undefined;

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(() => say("已複製"));
  };

  const actsFor = (a: Annotation): ToolbarActions => {
    const edit = canEditAnno(store, a, me());
    return {
      color: edit
        ? (c) => {
            rememberColor(c);
            store.undo.stopCapturing();
            updateAnnotation(store, id, a.id, { color: c });
          }
        : undefined,
      underline: edit && (a.kind === "highlight" || a.kind === "underline") ? () => updateAnnotation(store, id, a.id, { kind: a.kind === "underline" ? "highlight" : "underline" }) : undefined,
      note: () => openNote(a),
      idea: () => toIdea(a),
      copy: a.quote || a.note ? () => copy(a.quote || a.note) : undefined,
      lock: lockOf(a),
      remove: edit ? () => remove(a) : undefined,
    };
  };

  // 放開滑鼠：選了字就出現工具列；點在標註上就選它
  const onUp = (e: React.PointerEvent) => {
    if (areaMode || e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest(".anno-tools, .anno-note-pop, .anno-ctx, .anno-pin, .anno-bubble")) return;
    setCtx(null);
    const root = pagesEl.current;
    if (!root) return;
    const got = selectionAnchor(root, s);
    if (got) {
      const rb = root.getBoundingClientRect();
      setSelected(null);
      setNotePop(null);
      setPending({ anchor: got.anchor, quote: got.quote, at: { x: got.box.left + got.box.width / 2 - rb.left, y: got.box.top - rb.top - 8 } });
      setToolAt(null);
      return;
    }
    setPending(null);
    const pg = t.closest<HTMLElement>(".pdf-pg");
    if (!pg) {
      setSelected(null);
      setToolAt(null);
      return;
    }
    const b = pg.getBoundingClientRect();
    const p = Number(pg.dataset.page);
    const x = (e.clientX - b.left) / s;
    const y = (e.clientY - b.top) / s;
    const found = [...annos].reverse().find((a) => hitAnno(a, p, x, y));
    if (found) pick(found);
    else {
      setSelected(null);
      setToolAt(null);
    }
  };

  const onContext = (e: React.MouseEvent) => {
    const pg = (e.target as HTMLElement).closest<HTMLElement>(".pdf-pg");
    const root = pagesEl.current;
    if (!pg || !root || !canAnno || window.getSelection()?.toString()) return;
    e.preventDefault();
    const b = pg.getBoundingClientRect();
    const rb = root.getBoundingClientRect();
    setPending(null);
    setToolAt(null);
    setCtx({ at: { x: e.clientX - rb.left, y: e.clientY - rb.top }, page: Number(pg.dataset.page), x: (e.clientX - b.left) / s, y: (e.clientY - b.top) / s });
  };

  const addPin = () => {
    if (!ctx) return;
    const aid = add({ kind: "note", color: lastColor(), anchor: { page: ctx.page, rects: [{ p: ctx.page, x: ctx.x, y: ctx.y, w: 0, h: 0 }] }, quote: "", note: "" });
    setCtx(null);
    if (aid) requestAnimationFrame(() => openNote({ id: aid } as Annotation));
  };

  /** 框選完成：裁下截圖放進媒體庫，存成一則區域 */
  const addArea = async (page: number, r: PdfRect, canvas: HTMLCanvasElement | null, cssW: number) => {
    setAreaMode(false);
    let shot: string | undefined;
    if (canvas && hub && !store.readOnly) {
      const blob = await cropPage(canvas, cssW, r, s);
      if (blob) shot = (await hub.add([{ blob, name: `${m?.name ?? "PDF"} 第 ${page} 頁 區域.png` }])).ids[0];
    }
    const aid = add({ kind: "area", color: lastColor(), anchor: { page, rects: [r] }, quote: "", note: "", ...(shot ? { shot } : {}) } as Omit<AnnoFields, "author">);
    if (!aid) return;
    setSelected(aid);
    requestAnimationFrame(() => {
      const b = boxOf({ id: aid } as Annotation);
      setToolAt(b ? { x: b.x, y: b.top - 8 } : null);
    });
  };

  const exportMd = () => {
    const text = annotationsMarkdown(`${m?.name ?? "PDF"}.pdf`, annos);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
    a.download = `${m?.name ?? "PDF"} 的標註.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const ideaAll = () => {
    store.undo.stopCapturing();
    let n = 0;
    for (const a of annos) if (!a.idea && annotationToIdea(store, id, a.id, `${m?.name ?? "PDF"}.pdf`, canEditAnno(store, a, me()))) n++;
    store.undo.stopCapturing();
    say(n ? `已記成 ${n} 則想法` : "都已經記成想法了");
  };

  const menuOf = (a: Annotation): MenuItem[] => {
    const lock = lockOf(a);
    return [
      { label: "編輯附註", icon: "comment", onSelect: () => (show(a), requestAnimationFrame(() => openNote(a))) },
      ...ANNO_COLORS.filter((c) => c !== a.color).map((c) => ({ label: `換成${COLOR_NAME[c]}色`, icon: "circle" as const, onSelect: () => updateAnnotation(store, id, a.id, { color: c }) })),
      ...(lock ? [{ label: a.private ? "改成公開" : "改成只有我", icon: "lock" as const, onSelect: lock.toggle }] : []),
      { label: a.idea && store.cards.has(a.idea) ? "打開想法" : "記成想法", icon: "idea", sep: true, onSelect: () => toIdea(a) },
      ...(a.quote ? [{ label: "複製原文", icon: "copy" as const, onSelect: () => copy(a.quote) }] : []),
      { label: "刪除", icon: "trash", danger: true, sep: true, onSelect: () => remove(a) },
    ];
  };

  // 鍵盤
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const inField = typing(e.target);
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        // 一次收一層看得到的東西；已經不在的標註（例如剛復原）不算
        if (ctx) setCtx(null);
        else if (notePop && noteAnno) setNotePop(null);
        else if (pending || (toolAt && sel)) {
          setPending(null);
          setToolAt(null);
          setSelected(null);
          window.getSelection()?.removeAllRanges();
        } else if (areaMode) setAreaMode(false);
        else if (sel) setSelected(null);
        else if (document.activeElement === search.current && query) setQuery("");
        else onClose();
      } else if (mod && e.key.toLowerCase() === "f") {
        e.preventDefault();
        e.stopPropagation();
        search.current?.focus();
        search.current?.select();
      } else if (mod && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        zoom(Math.min(4, Math.round((s + 0.25) * 4) / 4));
      } else if (mod && e.key === "-") {
        e.preventDefault();
        zoom(Math.max(0.25, Math.round((s - 0.25) * 4) / 4));
      } else if (mod && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y") && !inField) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key.toLowerCase() === "y" || e.shiftKey) store.undo.redo();
        else store.undo.undo();
      } else if (!mod && !e.altKey && !inField) {
        const k = e.key.toLowerCase();
        if (pending && canAnno && (k === "h" || k === "n")) {
          e.preventDefault();
          mark("highlight", lastColor(), k === "n");
        } else if (k === "r" && canAnno && doc) {
          e.preventDefault();
          setAreaMode(!areaMode);
          setPending(null);
          setToolAt(null);
        } else if ((e.key === "Backspace" || e.key === "Delete") && sel && canEditAnno(store, sel, me()) && !notePop) {
          e.preventDefault();
          remove(sel);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const cur = hits[hit];
  const q = query.trim();
  const annoPages = useMemo(() => new Set(annos.flatMap((a) => a.anchor.rects.map((r) => r.p))), [annos]);
  const noteAnno = notePop ? annos.find((a) => a.id === notePop.id) : null;
  const fileName = `${m?.name ?? "PDF"}.pdf`.replace(/\.pdf\.pdf$/i, ".pdf");

  return (
    <div className={`pdf-reader${areaMode ? " area-mode" : ""}`} role="dialog" aria-label={m?.name ?? "PDF"}>
      <div className="pdf-bar">
        <div className="pdf-bar-l">
          <button className="icon-btn" title={thumbs ? "收起頁面縮圖" : "顯示頁面縮圖"} aria-label="頁面縮圖" onClick={() => setThumbs(!thumbs)}>
            <Icon name="sidebar" size={17} />
          </button>
          <span className="pdf-tag">PDF</span>
          <span className="pdf-bar-name">{m?.name}</span>
        </div>
        {doc && (
          <div className="pdf-bar-c">
            <input
              className="pdf-pagebox"
              value={pageText}
              aria-label="頁碼"
              onChange={(e) => setPageText(e.target.value.replace(/\D/g, ""))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  goto(Number(pageText) || 1);
                  e.currentTarget.blur();
                }
              }}
              onBlur={() => setPageText(String(page))}
            />
            <span className="pdf-dim">/ {doc.numPages}</span>
            <span className="pdf-sep" />
            <button className="icon-btn" aria-label="縮小" title="縮小（⌘−）" onClick={() => zoom(Math.max(0.25, Math.round((s - 0.25) * 4) / 4))}>
              <Icon name="minus" size={16} />
            </button>
            <span className="pdf-zoom">{Math.round(s * 100)}%</span>
            <button className="icon-btn" aria-label="放大" title="放大（⌘+）" onClick={() => zoom(Math.min(4, Math.round((s + 0.25) * 4) / 4))}>
              <Icon name="plus" size={16} />
            </button>
            <button className={`pdf-fit ${scale === "fit" ? "on" : ""}`} onClick={() => zoom("fit")}>
              符合寬度
            </button>
          </div>
        )}
        <div className="pdf-bar-r">
          {doc && canAnno && (
            <button className={`pdf-btn${areaMode ? " on" : ""}`} title="框選一塊區域（R）" aria-pressed={areaMode} onClick={() => (setAreaMode(!areaMode), setPending(null), setToolAt(null))}>
              <Icon name="section" size={15} />
              <span className="pdf-btn-lbl">框選</span>
              <kbd>R</kbd>
            </button>
          )}
          {doc && (
            <div className={`pdf-search ${q ? "has" : ""}`}>
              <Icon name="search" size={14} />
              <input
                ref={search}
                value={query}
                placeholder="搜尋"
                aria-label="搜尋"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    step(e.shiftKey ? -1 : 1);
                  }
                }}
              />
              {q && <span className="pdf-dim">{hits.length ? `${hit + 1} / ${hits.length}` : "0"}</span>}
              {q && (
                <>
                  <button className="icon-btn" aria-label="上一個" onClick={() => step(-1)}>
                    <Icon name="chevD" size={14} className="flip" />
                  </button>
                  <button className="icon-btn" aria-label="下一個" onClick={() => step(1)}>
                    <Icon name="chevD" size={14} />
                  </button>
                </>
              )}
            </div>
          )}
          {doc && (
            <button className={`pdf-btn${panel ? " on" : ""}`} title="標註清單" aria-pressed={panel} onClick={() => togglePanel()}>
              <Icon name="pencil" size={14} />
              <span className="pdf-btn-lbl">標註</span>
              {annos.length || ""}
            </button>
          )}
          <button className="icon-btn" title="下載" aria-label="下載" onClick={() => void mediaHub()?.download(id)}>
            <Icon name="download" size={17} />
          </button>
          <button className="icon-btn" title="關閉（Esc）" aria-label="關閉" onClick={onClose}>
            <Icon name="x" size={18} />
          </button>
        </div>
      </div>
      <div className="pdf-body">
        {doc && thumbs && <Thumbs doc={doc} sizes={sizes} page={page} marked={annoPages} onPick={(n) => goto(n)} />}
        <div className="pdf-scroll" ref={scroller} onScroll={onScroll} onPointerUp={onUp} onContextMenu={onContext}>
          {error && <div className="pdf-msg">{error}</div>}
          {locked && <Password wrong={locked.wrong} onSubmit={unlock} />}
          {!doc && !error && !locked && (
            <div className="pdf-msg">
              <span className="media-spin light" />
            </div>
          )}
          {doc && (
            <div className="pdf-pages" ref={pagesEl} style={{ height: tops[tops.length - 1] ?? 0 }}>
              {sizes.map((z, i) => (
                <PdfPage
                  key={i}
                  doc={doc}
                  n={i + 1}
                  top={tops[i]}
                  w={z.w * s}
                  h={z.h * s}
                  scale={s}
                  query={q}
                  current={cur?.page === i + 1 ? cur.nth : -1}
                  annos={annos}
                  selected={selected}
                  flash={flash}
                  area={areaMode}
                  onPick={(a) => (a.kind === "note" || (a.note && a.kind !== "area") ? openNote(a) : pick(a))}
                  onArea={addArea}
                />
              ))}
              {pending && canAnno && (
                <AnnoToolbar
                  at={pending.at}
                  acts={{
                    color: (c) => mark("highlight", c),
                    underline: () => mark("underline", lastColor()),
                    note: () => mark("highlight", lastColor(), true),
                    idea: pendingIdea,
                    copy: () => copy(pending.quote),
                  }}
                />
              )}
              {sel && toolAt && !pending && !notePop && <AnnoToolbar at={toolAt} current={sel.color} kind={sel.kind} acts={actsFor(sel)} />}
              {noteAnno && notePop && (
                <NotePop
                  key={noteAnno.id}
                  at={notePop.at}
                  anno={noteAnno}
                  editable={canEditAnno(store, noteAnno, me())}
                  lock={lockOf(noteAnno)}
                  onSave={(text) => {
                    const a = annos.find((x) => x.id === noteAnno.id) ?? noteAnno;
                    if (!canEditAnno(store, a, me())) return;
                    // 空的附註不存
                    if (a.kind === "note" && !text) deleteAnnotation(store, id, a.id);
                    else if (text !== a.note) {
                      store.undo.stopCapturing();
                      updateAnnotation(store, id, a.id, { note: text });
                    }
                  }}
                  onClose={() => setNotePop(null)}
                />
              )}
              {ctx && (
                <div className="anno-ctx" style={{ left: ctx.at.x, top: ctx.at.y }} onPointerDown={(e) => e.stopPropagation()}>
                  <button onClick={addPin}>
                    <Icon name="pencil" size={14} />
                    在這裡加附註
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        {doc && panel && cardView && (
          <aside className="anno-card" aria-label="想法">
            <div className="anno-card-head">
              <button className="icon-btn" title="回到標註清單" aria-label="回到標註清單" onClick={() => setCardView(null)}>
                <Icon name="chevL" size={16} />
              </button>
              標註清單
            </div>
            <div className="anno-card-body">
              <CardBody cardId={cardView} />
            </div>
          </aside>
        )}
        {doc && panel && !cardView && (
          <AnnoPanel
            list={annos}
            selected={selected}
            place={placeOf}
            thumbOf={(a) => <ShotThumb id={a.shot} />}
            canEdit={(a) => canEditAnno(store, a, me())}
            onJump={(a) => {
              setNotePop(null);
              setPending(null);
              show(a);
              requestAnimationFrame(() => requestAnimationFrame(() => pick(a)));
            }}
            menuOf={menuOf}
            onIdea={(a) => (a.idea && store.cards.has(a.idea) ? setCardView(a.idea) : toIdea(a))}
            extraMenu={[
              { label: "匯出 Markdown", icon: "download", onSelect: exportMd },
              { label: "全部複製", icon: "copy", onSelect: () => copy(annotationsMarkdown(fileName, annos)) },
              { label: "全部記成想法", icon: "idea", onSelect: ideaAll },
            ]}
          />
        )}
      </div>
      {note && <div className="pdf-note">{note}</div>}
    </div>
  );
}

function Password({ wrong, onSubmit }: { wrong: boolean; onSubmit(pw: string): void }) {
  const [pw, setPw] = useState("");
  return (
    <form
      className="pdf-msg pdf-pw"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(pw);
      }}
    >
      <Icon name="lock" size={24} />
      <div>這份 PDF 有密碼</div>
      <input type="password" value={pw} autoFocus placeholder="密碼" onChange={(e) => setPw(e.target.value)} />
      {wrong && <div className="pdf-wrong">密碼不對</div>}
      <button className="btn primary" type="submit">
        打開
      </button>
    </form>
  );
}

/** 看得到（或快看到）才畫 */
function useNear(ref: React.RefObject<HTMLElement | null>, margin = "800px") {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, margin]);
  return near;
}

interface PageProps {
  doc: PDFDocumentProxy;
  n: number;
  top: number;
  w: number;
  h: number;
  scale: number;
  query: string;
  current: number;
  annos: Annotation[];
  selected: string | null;
  flash: string | null;
  area: boolean;
  onPick(a: Annotation): void;
  onArea(page: number, r: PdfRect, canvas: HTMLCanvasElement | null, cssW: number): void;
}

function PdfPage({ doc, n, top, w, h, scale, query, current, annos, selected, flash, area, onPick, onArea }: PageProps) {
  const ref = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const near = useNear(ref);
  const [textReady, setTextReady] = useState(0);
  const divs = useRef<{ el: HTMLElement; str: string }[]>([]);
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  useEffect(() => {
    if (!near) return;
    let live = true;
    let task: { cancel(): void } | null = null;
    let tl: { cancel(): void } | null = null;
    void (async () => {
      const p = await doc.getPage(n);
      if (!live || !canvas.current || !layer.current) return;
      const vp = p.getViewport({ scale });
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const c = canvas.current;
      c.width = Math.floor(vp.width * dpr);
      c.height = Math.floor(vp.height * dpr);
      const ctx = c.getContext("2d");
      if (!ctx) return;
      const r = p.render({ canvasContext: ctx, canvas: c, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      task = r;
      await r.promise.catch(() => {});
      if (!live) return;
      const { TextLayer } = await pdfjs();
      layer.current.replaceChildren();
      const t = new TextLayer({ textContentSource: p.streamTextContent(), container: layer.current, viewport: vp });
      tl = t;
      await t.render().catch(() => {});
      if (!live) return;
      divs.current = t.textDivs.map((el, i) => ({ el, str: t.textContentItemsStr[i] ?? "" }));
      setTextReady((x) => x + 1);
    })();
    return () => {
      live = false;
      task?.cancel();
      tl?.cancel();
    };
  }, [doc, n, scale, near]);

  // 標黃搜尋結果
  useEffect(() => {
    const q = query.toLowerCase();
    let nth = 0;
    for (const { el, str } of divs.current) {
      if (!q || !str.toLowerCase().includes(q)) {
        if (el.querySelector("mark")) el.textContent = str;
        continue;
      }
      const low = str.toLowerCase();
      el.replaceChildren();
      let at = 0;
      for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, i + q.length)) {
        if (i > at) el.append(str.slice(at, i));
        const mark = document.createElement("mark");
        mark.className = `pdf-hit${nth === current ? " current" : ""}`;
        mark.textContent = str.slice(i, i + q.length);
        el.append(mark);
        if (nth === current) mark.scrollIntoView({ block: "center" });
        nth++;
        at = i + q.length;
      }
      if (at < str.length) el.append(str.slice(at));
    }
  }, [query, current, textReady]);

  // 框選：在這一頁上拖出長方形
  const local = (e: React.PointerEvent) => {
    const b = ref.current!.getBoundingClientRect();
    return { x: Math.min(Math.max(0, e.clientX - b.left), w), y: Math.min(Math.max(0, e.clientY - b.top), h) };
  };

  return (
    <div ref={ref} className="pdf-pg" style={{ top, width: w, height: h, ["--total-scale-factor" as string]: scale, ["--scale-round-x" as string]: "1px", ["--scale-round-y" as string]: "1px" }} data-page={n}>
      <canvas ref={canvas} style={{ width: w, height: h }} />
      <AnnoLayer list={annos} page={n} scale={scale} selected={selected} flash={flash} onPick={onPick} />
      <div ref={layer} className="textLayer" />
      {area && (
        <div
          className="anno-area-catch"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const p = local(e);
            setDraft({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
          }}
          onPointerMove={(e) => draft && setDraft({ ...draft, ...((p) => ({ x1: p.x, y1: p.y }))(local(e)) })}
          onPointerUp={(e) => {
            e.stopPropagation();
            if (!draft) return;
            const x = Math.min(draft.x0, draft.x1);
            const y = Math.min(draft.y0, draft.y1);
            const rw = Math.abs(draft.x1 - draft.x0);
            const rh = Math.abs(draft.y1 - draft.y0);
            setDraft(null);
            if (rw < 8 || rh < 8) return;
            onArea(n, { p: n, x: x / scale, y: y / scale, w: rw / scale, h: rh / scale }, canvas.current, w);
          }}
        >
          {draft && <div className="anno-area-draft" style={{ left: Math.min(draft.x0, draft.x1), top: Math.min(draft.y0, draft.y1), width: Math.abs(draft.x1 - draft.x0), height: Math.abs(draft.y1 - draft.y0) }} />}
        </div>
      )}
    </div>
  );
}

function Thumbs({ doc, sizes, page, marked, onPick }: { doc: PDFDocumentProxy; sizes: Size[]; page: number; marked: Set<number>; onPick(n: number): void }) {
  const box = useRef<HTMLDivElement>(null);
  // 目前的頁在看得到的地方
  useEffect(() => {
    box.current?.querySelector(`[data-thumb="${page}"]`)?.scrollIntoView({ block: "nearest" });
  }, [page]);
  return (
    <div className="pdf-thumbs" ref={box}>
      {sizes.map((z, i) => (
        <Thumb key={i} doc={doc} n={i + 1} ratio={z.h / z.w} on={page === i + 1} dot={marked.has(i + 1)} onPick={onPick} />
      ))}
    </div>
  );
}

function Thumb({ doc, n, ratio, on, dot, onPick }: { doc: PDFDocumentProxy; n: number; ratio: number; on: boolean; dot: boolean; onPick(n: number): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useNear(ref, "400px");
  const W = 100;
  useEffect(() => {
    if (!near) return;
    let live = true;
    let task: { cancel(): void } | null = null;
    void (async () => {
      const p = await doc.getPage(n);
      const c = canvas.current;
      if (!live || !c) return;
      const vp = p.getViewport({ scale: (W * 2) / p.getViewport({ scale: 1 }).width });
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      const ctx = c.getContext("2d");
      if (!ctx) return;
      const r = p.render({ canvasContext: ctx, canvas: c, viewport: vp });
      task = r;
      await r.promise.catch(() => {});
    })();
    return () => {
      live = false;
      task?.cancel();
    };
  }, [doc, n, near]);
  return (
    <button ref={ref} className={`pdf-thumb ${on ? "on" : ""}`} data-thumb={n} onClick={() => onPick(n)}>
      <canvas ref={canvas} style={{ width: W, height: W * ratio }} />
      {dot && <span className="pdf-thumb-dot" aria-label="有標註" />}
      <span>{n}</span>
    </button>
  );
}
