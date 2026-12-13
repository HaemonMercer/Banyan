// PDF 閱讀器（設計圖 81d）：全螢幕、上方工具列（頁碼、縮放、搜尋、下載、關閉）、左邊頁面縮圖。
// 只畫看得到的頁；文字可以選取、複製；⌘F 搜尋，結果標黃；記得每份 PDF 上次看到第幾頁（存在這台裝置）。
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Icon } from "../ui/Icon";
import { mediaHub } from "./hub";
import { isPasswordError, openPdf, pdfjs } from "./pdf";

// ---------- 打開、關閉 ----------

let shown: string | null = null;
const listeners = new Set<() => void>();
export function openPdfReader(id: string | null) {
  shown = id;
  listeners.forEach((l) => l());
}

const PAGE_KEY = (id: string) => `banyan.pdfPage.${id}`;
const lastPage = (id: string) => Number(localStorage.getItem(PAGE_KEY(id))) || 1;

export function PdfReader() {
  const id = useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => shown,
  );
  if (!id) return null;
  return createPortal(<Reader key={id} id={id} onClose={() => openPdfReader(null)} />, document.body);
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

const GAP = 16;

function Reader({ id, onClose }: { id: string; onClose(): void }) {
  const m = mediaHub()?.store.getSnapshot().media[id];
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
  const search = useRef<HTMLInputElement>(null);
  const texts = useRef<string[] | null>(null);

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

  // 回到上次看到的頁
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !sizes.length) return;
    restored.current = true;
    const p = lastPage(id);
    if (p > 1 && p <= sizes.length) {
      requestAnimationFrame(() => goto(p));
      setNote(`回到上次看到的第 ${p} 頁`);
      setTimeout(() => setNote(null), 3000);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizes.length]);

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

  // 縮放時保持在同一頁
  const zoom = (next: number | "fit") => {
    const p = page;
    setScale(next);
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

  // 鍵盤
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (document.activeElement === search.current && query) setQuery("");
        else onClose();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        e.stopPropagation();
        search.current?.focus();
        search.current?.select();
      } else if ((e.metaKey || e.ctrlKey) && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        zoom(Math.min(4, Math.round((s + 0.25) * 4) / 4));
      } else if ((e.metaKey || e.ctrlKey) && e.key === "-") {
        e.preventDefault();
        zoom(Math.max(0.25, Math.round((s - 0.25) * 4) / 4));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const cur = hits[hit];
  const q = query.trim();

  return (
    <div className="pdf-reader" role="dialog" aria-label={m?.name ?? "PDF"}>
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
          <button className="icon-btn" title="下載" aria-label="下載" onClick={() => void mediaHub()?.download(id)}>
            <Icon name="download" size={17} />
          </button>
          <button className="icon-btn" title="關閉（Esc）" aria-label="關閉" onClick={onClose}>
            <Icon name="x" size={18} />
          </button>
        </div>
      </div>
      <div className="pdf-body">
        {doc && thumbs && <Thumbs doc={doc} sizes={sizes} page={page} onPick={(n) => goto(n)} />}
        <div className="pdf-scroll" ref={scroller} onScroll={onScroll}>
          {error && <div className="pdf-msg">{error}</div>}
          {locked && <Password wrong={locked.wrong} onSubmit={unlock} />}
          {!doc && !error && !locked && (
            <div className="pdf-msg">
              <span className="media-spin light" />
            </div>
          )}
          {doc && (
            <div className="pdf-pages" style={{ height: tops[tops.length - 1] ?? 0 }}>
              {sizes.map((z, i) => (
                <PdfPage key={i} doc={doc} n={i + 1} top={tops[i]} w={z.w * s} h={z.h * s} scale={s} query={q} current={cur?.page === i + 1 ? cur.nth : -1} />
              ))}
            </div>
          )}
        </div>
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

function PdfPage({ doc, n, top, w, h, scale, query, current }: { doc: PDFDocumentProxy; n: number; top: number; w: number; h: number; scale: number; query: string; current: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const near = useNear(ref);
  const [textReady, setTextReady] = useState(0);
  const divs = useRef<{ el: HTMLElement; str: string }[]>([]);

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

  return (
    <div ref={ref} className="pdf-pg" style={{ top, width: w, height: h, ["--total-scale-factor" as string]: scale, ["--scale-round-x" as string]: "1px", ["--scale-round-y" as string]: "1px" }} data-page={n}>
      <canvas ref={canvas} style={{ width: w, height: h }} />
      <div ref={layer} className="textLayer" />
    </div>
  );
}

function Thumbs({ doc, sizes, page, onPick }: { doc: PDFDocumentProxy; sizes: Size[]; page: number; onPick(n: number): void }) {
  const box = useRef<HTMLDivElement>(null);
  // 目前的頁在看得到的地方
  useEffect(() => {
    box.current?.querySelector(`[data-thumb="${page}"]`)?.scrollIntoView({ block: "nearest" });
  }, [page]);
  return (
    <div className="pdf-thumbs" ref={box}>
      {sizes.map((z, i) => (
        <Thumb key={i} doc={doc} n={i + 1} ratio={z.h / z.w} on={page === i + 1} onPick={onPick} />
      ))}
    </div>
  );
}

function Thumb({ doc, n, ratio, on, onPick }: { doc: PDFDocumentProxy; n: number; ratio: number; on: boolean; onPick(n: number): void }) {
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
      <span>{n}</span>
    </button>
  );
}
