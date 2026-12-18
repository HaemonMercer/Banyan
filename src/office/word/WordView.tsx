// 白板上的 Word（設計圖 93、93b）：固定大小的紙，一章一列。看和編輯是同一個編輯器，沒有在編輯時是唯讀。
// 分頁和「文件」一樣用 CSS 多欄：一列是一個固定高度的多欄容器，一欄就是一頁。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { closeHistory, redo, undo } from "@tiptap/pm/history";
import { EditorState, NodeSelection, Selection as PMSelection, TextSelection, type Command, type Transaction } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { keepBlocks } from "../../editor/keepBlocks";
import { openUrl } from "../../editor/openUrl";
import { useLinkTip } from "../../editor/RichEditor";
import { countWords } from "../../store/docs";
import { useApp, useSnapshot, type DocPageAt } from "../../ui/app-state";
import { Outline, type Heading } from "../../ui/DocFocus";
import { Icon, type IconName } from "../../ui/Icon";
import { servers } from "../../sync/server";
import { useSyncApi } from "../../sync/ctx";
import { offer, openSide, setActive, useSide, type Things, onAskCite, takeCite } from "../ui";
import { asPicture, mediaPicture, pickImage, type Doc } from "../use";
import { pictureParagraph, toWord } from "./cards";
import { wordTable } from "./dbTable";
import { descOf, editsSynced, nodeGrid, rebuild, syncedIn, withDesc } from "./syncTable";
import { staleSync } from "../staleSync";
import { liveSync } from "../refreshSync";
import { gridOf, resolveSync, sigOf, syncHere, syncLabel, type SyncSrc } from "../syncTable";
import type { CtxItem } from "../../ui/ContextMenu";
import type { Node as PMNode } from "@tiptap/pm/model";
import { dbClipIn, type ClipPart, type DbThing } from "../dbTable";
import { bibAt, citeOf, citesIn, editCite, findCite, freeBib, inBib, insertBib, insertCite, refreshAll, refreshItem, staleIn, type Item } from "./cite";
import { BibTools, CitePicker, CitePopover, StaleNote, type Spot } from "./CiteMenus";
import { isStyle, loadCiter, STYLES, type CiteStyle } from "../../refs/cite/engine";
import { refIds } from "../../store/refs";
import { changePlugin, changesOf, track } from "./changes";
import { talkKey, talkPlugin, type Range } from "./comments";
import { boxOf, isCode, quoteId, tick, turn } from "./blocks";
import type { TableTools } from "../TableMenus";
import { baseOf, changeTable, dressSlice, tableAt, tableColors, tableNow } from "./tableStyle";
import { insertTable, pageBreak, plugins, putTable, tableTails, setList, setPara, setRun, textState, wordAt } from "./editor";
import { copyText, makeRule, pasteText } from "./markdown";
import { plain, type WordFile } from "./file";
import { dropSpot, Grip, nearText } from "./Grip";
import { tableDom, withSizes, WordTable } from "./WordTable";
import { highOf } from "../measure";
import { changePaper, paperNow, sameSection } from "./paper";
import { Talk } from "./Talk";
import { changeCols, colsNow, keepSect, manyCols, pageAt, regionsOf, sectAt, sectStarts, type Where } from "./cols";
import { fitGaps, gapPlugin, mapFlows, Mirror, movePlugin, pageIn, placeGaps, placeMoves, type Flow, type Plan } from "./pages";
import { bodyH, bodyW, PAGE_GAP, pageOfSection, type PageSetup } from "./schema";
import { withoutSect, type RunChange } from "./styles";
import { hasSect } from "./write";

/** 從引用打開、正在改的文獻：關掉之後把新的資料放進檔案。全螢幕時這個畫面會先關掉，所以放外面 */
let watching: { itemId: string; cardId: string; key: string } | null = null;

/** 按過「先不要」的：哪一份檔案、那時候差在哪裡。文獻再改過才會再問 */
const later = new Map<string, string>();

/** 兩列之間的距離 */
const ROW_GAP = 72;

interface Row {
  page: PageSetup;
  pages: number;
  top: number;
  name: string;
  /** 多欄的分隔線 */
  lines?: Plan["lines"];
  boxes?: Plan["boxes"];
}

/** 全螢幕：紙往下排，左邊是大綱（設計圖 93f） */
export interface WordFull {
  at?: DocPageAt;
  outline: boolean;
  onWords(n: number): void;
  onPage(at: { ch: number; page: number }): void;
}

interface Props {
  itemId: string;
  doc: Doc<WordFile>;
  file: WordFile;
  editing: boolean;
  /** 雙擊的位置 */
  at: { x: number; y: number } | null;
  onExit(): void;
  onEdit(): void;
  onSize(w: number, h: number): void;
  /** 可以改（不是唯讀、沒有別人在改）：東西可以拖進來 */
  free: boolean;
  /** 沒在編輯時，同步的表格比資料庫舊（白板上的「資料庫有更新」） */
  onStale?(stale: boolean): void;
  full?: WordFull;
}

/** 同步表格自己的修改（更新、取消同步）：不擋 */
const SYNC_META = "dbSync";
const sameSrc = (a: SyncSrc, b: SyncSrc) => a.board === b.board && a.db === b.db && a.view === b.view && a.sig === b.sig;

export default function WordView({ itemId, doc, file, editing, at, onExit, onEdit, onSize, free, full, onStale }: Props) {
  const { store, canvas, toast, selection, confirm, openCard, setOpenCard, openFocus, openDatabase } = useApp();
  const snap = useSnapshot(store);
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  /** 游標在第幾列的第幾頁 */
  const [cursor, setCursor] = useState("");
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  const [slash, setSlash] = useState<{ x: number; y: number; top: number; q: string; from: number } | null>(null);
  /** 打了「[@」：從哪裡開始、打了什麼 */
  const [pick, setPick] = useState<(Spot & { from: number; q: string }) | null>(null);
  const pickRef = useRef(pick);
  pickRef.current = pick;
  /** 按 Esc 關掉的「[@」，同一個不再跳出來 */
  const shutPick = useRef(-1);
  /** 點開的引用（citationID） */
  const [cited, setCited] = useState<(Spot & { id: string }) | null>(null);
  /** 選到參考文獻：工具放哪裡 */
  const [bib, setBib] = useState<Box[] | null>(null);
  const isFull = !!full;
  /** 文獻庫改過、檔案裡還是舊的 */
  const [stale, setStale] = useState<{ n: number; sign: string } | null>(null);
  /** 白板上選了整份，沒有在打字 */
  const picked = !isFull && !editing && free && selection.size === 1 && selection.has(itemId);
  // 右欄的註解與修訂
  const side = useSide();
  const talking = side.id === itemId;
  const [beat, setTick] = useState(0);
  /** 白板上和全螢幕是同一份 */
  const fileKey = itemId.replace(/:full$/, "");
  const ws = useSyncApi()?.ws;
  const me = (ws?.kind === "remote" && servers().find((s) => s.url === ws.server)?.user.name) || "我";
  const meRef = useRef(me);
  meRef.current = me;
  /** 全螢幕現在看到第幾列 */
  const seen = useRef(0);
  /** 全螢幕現在看到第幾節 */
  const seenSect = useRef(0);
  const live = useRef({ editing, onExit, doc, full, picked, talking });
  live.current = { editing, onExit, doc, full, picked, talking };
  const scroller = useRef<HTMLDivElement>(null);
  const flows = useRef<Flow[]>([]);
  /** 內容改了：重新分頁 */
  const reflow = useRef<(now?: boolean) => void>(() => {});
  const zoom = useRef(1);
  /** 表格的標頭跟著內容和選取變 */
  const tableTick = useRef<() => void>(() => {});
  const [ready, setReady] = useState(false);
  const changed = useRef(false);

  const addImage = useCallback(
    async (blob: Blob | null) => {
      const v = view.current;
      const p = blob && (await asPicture(blob));
      if (!v || !blob) return;
      if (!p) return toast("這張圖片打不開", undefined, { icon: "error" });
      const page = pageAt(v.state.doc, v.state.selection.from);
      const s = Math.min(1, bodyW(page) / p.w, bodyH(page) / p.h);
      const node = await file.image(p.blob, Math.round(p.w * s), Math.round(p.h * s));
      if (v.isDestroyed) return;
      v.dispatch(v.state.tr.replaceSelectionWith(node, false).scrollIntoView());
      v.focus();
    },
    [file, toast],
  );

  /** 不是打字的修改：自己一步復原；沒有在編輯時馬上存起來 */
  const doIt = useCallback(
    (tr: Transaction) => {
      const v = view.current;
      if (!v) return;
      v.dispatch(closeHistory(tr));
      if (live.current.editing) return;
      changed.current = false;
      const last = v.state.doc;
      live.current.doc.commit(() => file.save(last));
    },
    [file],
  );

  /** 游標在表格裡：Floating Bar 的表格樣式、底色、框線 */
  const tools = useCallback(
    (v: EditorView, typing: boolean): TableTools | null => {
      const t = typing ? tableAt(v.state) : null;
      const dom = t && tableDom(v, t.pos);
      const now = t && tableNow(v.state, file, dom ? highOf(dom) : undefined);
      if (!now) return null;
      const colors = tableColors(file);
      return {
        now,
        colors,
        base: baseOf(file),
        palette: [{ key: "#ffffff", css: "#ffffff" }, ...colors.slice(0, 5)],
        set: (c, more) => {
          const tr = changeTable(v.state, file, withSizes(v, c));
          if (!tr) return;
          // 接著上一步：⌘Z 一起復原
          v.dispatch(more ? tr.setMeta("appendedTransaction", tr) : closeHistory(tr));
        },
        focus: () => v.focus(),
      };
    },
    [file],
  );

  /** 告訴 Floating Bar 現在的格式 */
  const report = useCallback(() => {
    const v = view.current;
    if (!v || !(live.current.editing || live.current.picked)) return;
    const s = textState(v.state, file);
    const { doc } = v.state;
    // 全螢幕改正在看的那一節；白板上選了整份就全部改
    const [a, z] = live.current.full ? sameSection(doc, Math.min(seen.current, doc.childCount - 1)) : [0, doc.childCount - 1];
    const which = Array.from({ length: z - a + 1 }, (_, k) => a + k);
    const typing = live.current.editing && (!live.current.full || document.activeElement === v.dom || !!document.activeElement?.closest(".st-panel"));
    const { from, to, empty } = v.state.selection;
    const where: Where = !typing ? (live.current.full ? { sect: Math.min(seenSect.current, sectStarts(doc).length - 1) } : "all") : empty ? { sect: sectAt(doc, from) } : { from, to };
    const run = (c: Parameters<typeof setPara>[1] | null, r: RunChange | null, list?: "bullet" | "number" | null) => {
      if (r) setRun(file, r)(v.state, v.dispatch, v);
      if (c) setPara(file, c)(v.state, v.dispatch, v);
      if (list !== undefined) setList(file, list)(v.state, v.dispatch, v);
      v.focus();
    };
    setActive({
      kind: "word",
      itemId,
      typing,
      paper: paperNow(which.map((i) => pageOfSection(doc.child(i)))),
      setPaper: (c) => {
        const tr = v.state.tr;
        v.state.doc.forEach((n, pos, i) => void (i >= a && i <= z && tr.setNodeAttribute(pos, "page", JSON.stringify(changePaper(pageOfSection(n), c)))));
        doIt(tr);
      },
      cols: colsNow(doc, where),
      setCols: (c) => {
        doIt(changeCols(v.state, where, c));
        if (typing) v.focus();
      },
      text: s,
      style: s.style,
      line: s.line,
      styles: file.look.styles.choices(),
      set: ({ style, line, align, list, b, i, u, size, font, color }) => {
        const r: RunChange = {};
        for (const [k, x] of Object.entries({ b, i, u, size, font, color })) if (x !== undefined) (r as Record<string, unknown>)[k] = x;
        const p = { ...(style !== undefined && { style }), ...(line !== undefined && { line }), ...(align !== undefined && { align: align === "justify" ? "both" : align }) };
        run(Object.keys(p).length ? p : null, Object.keys(r).length ? r : null, list);
      },
      table: tools(v, typing),
      cite: doc.attrs.cite as string,
      setCite: (id) => void loadCiter(id).then(() => !v.isDestroyed && doIt(v.state.tr.setDocAttribute("cite", id)), () => toast("引用格式載入失敗，請再試一次", undefined, { icon: "error" })),
      insert: (what) => {
        if (what === "table") insertTable(file)(v.state, v.dispatch);
        else if (what === "break") pageBreak(file)(v.state, v.dispatch, v);
        else void pickImage().then(addImage);
        if (what !== "image") v.focus();
      },
    });
  }, [file, itemId, addImage, doIt, toast, tools]);

  useLayoutEffect(() => {
    const root = host.current!;
    const v = new EditorView(root, {
      state: EditorState.create({ doc: file.doc, plugins: [...plugins(file, () => live.current.onExit()), talkPlugin(), changePlugin(() => meRef.current), movePlugin(), ...(isFull ? [gapPlugin()] : [])] }),
      editable: () => live.current.editing,
      attributes: { class: "wd-body", spellcheck: "false" },
      dispatchTransaction: (raw) => {
        // 同步的表格：格子的字不能直接改（Design/office-spec.md「同步的表格」）
        const hit = raw.docChanged && !raw.getMeta(SYNC_META) && editsSynced(store, v.state.doc, raw.doc);
        if (hit) {
          syncWarnRef.current(hit.src);
          // 打字已經進了畫面：照原本的內容重畫
          v.updateState(v.state);
          return;
        }
        const tr = track(v.state, keepBlocks(v.state, raw), meRef.current);
        v.updateState(v.state.apply(tr));
        if (tr.docChanged) {
          changed.current = true;
          live.current.doc.touch(() => file.save(v.state.doc));
          flows.current = mapFlows(flows.current, tr.mapping);
          if (isFull) fitGaps(v, flows.current, zoom.current);
          // 多欄的段落多了、少了：馬上重排，不然新的段落會先跑到別的地方
          const shape = (d: typeof tr.doc) => JSON.stringify([regionsOf(d), d.content.content.map((s) => s.childCount)]);
          reflow.current((regionsOf(tr.doc).some(Boolean) || regionsOf(tr.before).some(Boolean)) && shape(tr.before) !== shape(tr.doc));
        }
        report();
        tableTick.current();
        if (live.current.talking) setTick((n) => n + 1);
        const { $from, empty } = v.state.selection;
        const m = empty && !isCode(file.look.styles, $from.parent) && /^\/([^\s/]*)$/.exec($from.parent.textContent);
        if (m && $from.parentOffset === $from.parent.content.size && $from.depth === 2) {
          const r = v.coordsAtPos($from.start());
          const box = root.getBoundingClientRect();
          const z = box.width / root.offsetWidth || 1;
          setSlash({ x: (r.left - box.left) / z, y: (r.bottom - box.top) / z, top: (r.top - box.top) / z, q: m[1], from: $from.start() });
        } else setSlash(null);
        // 打「[@」：搜尋文獻
        if (tr.docChanged) shutPick.current = shutPick.current < 0 ? -1 : tr.mapping.map(shutPick.current, -1);
        const spot = (pos: number, side = 1): Spot => {
          const r = v.coordsAtPos(pos, side);
          const box = root.getBoundingClientRect();
          const z = box.width / root.offsetWidth || 1;
          return { x: (r.left - box.left) / z, y: (r.bottom - box.top) / z, top: (r.top - box.top) / z };
        };
        const ask = empty && live.current.editing && $from.parent.isTextblock && !isCode(file.look.styles, $from.parent) && (raw.docChanged || pickRef.current) && /[[［][@＠]([^\]］\ufffc]{0,200})$/.exec($from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc"));
        const from = ask ? $from.pos - ask[0].length : -1;
        if (ask && from !== shutPick.current) setPick({ ...spot(from), from, q: ask[1] });
        else {
          if (!ask) shutPick.current = -1;
          setPick(null);
        }
        const b = live.current.editing && inBib(v.state) ? bibAt(v.state.doc) : null;
        setBib(b ? bibBoxes(v, root, b) : null);
      },
      // 全螢幕：離開打字就換成紙張設定
      handleDOMEvents: {
        focus: () => void setTimeout(report),
        blur: () => void setTimeout(report),
        // 在同步的表格裡打字：先擋，不讓字進畫面
        beforeinput: (v, e) => {
          const t = tableAt(v.state);
          const src = t && !e.inputType.startsWith("format") && !e.inputType.startsWith("history") && syncHere(store, descOf(t.t.attrs.pr as string));
          if (!src) return false;
          e.preventDefault();
          syncWarnRef.current(src);
          return true;
        },
      },
      // 游標跑到畫面外就移動白板
      handleScrollToSelection: () => {
        // 多欄的新段落要等重排才在對的位置，排好再捲
        queueMicrotask(() => {
          if (v.isDestroyed) return;
          if (isFull) showCursor(v);
          else canvas.current?.reveal(v.coordsAtPos(v.state.selection.head));
        });
        return true;
      },
      handlePaste: (_, e) => {
        // 白板上複製的資料庫：變成表格（Design/office-spec.md「資料庫放進 Word 和 PowerPoint」）
        const parts = dbClipIn(e.clipboardData);
        if (parts) {
          void pasteDbRef.current(parts);
          return true;
        }
        const img = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
        // ⇧⌘V 只貼文字，不轉換
        const bare = (v as unknown as { input: { shiftKey: boolean } }).input.shiftKey;
        if (!img) return !bare && !!e.clipboardData && pasteText(v, file, e.clipboardData);
        void addImage(img);
        return true;
      },
      clipboardTextSerializer: (slice) => copyText(file, slice),
      transformPasted: (slice, v) => dressSlice(file, v.state.doc, slice),
    });
    view.current = v;
    changed.current = false;
    // 編輯器重建時，分頁要重新放上去
    reflow.current();
    return () => {
      // 換白板、關掉時還在編輯：先存起來
      if (changed.current) {
        const last = v.state.doc;
        live.current.doc.commit(() => file.save(last));
      }
      v.destroy();
      view.current = null;
    };
  }, [file, report, canvas, addImage, isFull]);

  /** 游標跑到畫面外就捲過去 */
  const showCursor = (v: EditorView) => {
    const el = scroller.current;
    if (!el) return;
    const r = v.coordsAtPos(v.state.selection.head);
    const b = el.getBoundingClientRect();
    if (r.top < b.top + 20 || r.bottom > b.bottom - 100) el.scrollTo({ top: el.scrollTop + r.top - b.top - el.clientHeight / 3 });
  };

  // ---------- 全螢幕 ----------
  const [heads, setHeads] = useState<Heading[]>([]);
  const [here, setHere] = useState(-1);
  const [shut, setShut] = useState<Set<string>>(() => new Set());
  useLayoutEffect(() => {
    if (!isFull) return;
    const mirror = new Mirror(file, true);
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const run = () => {
      const v = view.current;
      if (!v || !alive) return;
      // 輸入法還在選字：等它選完
      if (v.composing) return reflow.current();
      const doc = v.state.doc;
      flows.current = mirror.measure(doc);
      placeMoves(v, flows.current);
      placeGaps(v, flows.current);
      fitGaps(v, flows.current, zoom.current);
      setRows((old) => {
        const now = flows.current.map((f): Row => ({ page: f.page, pages: f.pages, top: f.top, name: "", lines: f.plan?.lines, boxes: f.plan?.boxes }));
        return JSON.stringify(old) === JSON.stringify(now) ? old : now;
      });
      // 大綱：檔案裡最大的標題當第一層
      const found: { level: number; text: string; pos: number; page: number }[] = [];
      let before = 0;
      flows.current.forEach((f, i) => {
        doc.child(i).forEach((n, o) => {
          const level = n.type.name === "paragraph" ? file.look.styles.heading(n.attrs.ppr) : 0;
          if (level) found.push({ level, text: plain(n).trim(), pos: f.start + o, page: before + 1 + pageIn(f, f.start + o) });
        });
        before += f.pages;
      });
      const min = Math.min(...found.map((h) => h.level));
      const no = [0, 0, 0];
      setHeads(
        found.flatMap((h) => {
          const level = h.level - min + 1;
          if (level > 3) return [];
          no[level - 1]++;
          no.fill(0, level);
          return [{ ...h, level, key: no.slice(0, level).join(".") }];
        }),
      );
      live.current.full?.onWords(countWords(plain(doc)));
      setReady(true);
      tableTick.current();
    };
    reflow.current = (now) => {
      clearTimeout(timer);
      if (now) run();
      else timer = setTimeout(run, 150);
    };
    run();
    void document.fonts?.ready.then(() => reflow.current());
    return () => {
      alive = false;
      clearTimeout(timer);
      reflow.current = () => {};
      mirror.destroy();
    };
  }, [isFull, file]);

  // 視窗窄的時候紙跟著縮小
  const [scale, setScale] = useState(1);
  zoom.current = scale;
  const paperW = Math.max(0, ...rows.map((r) => r.page.w));
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !paperW) return;
    const fit = () => setScale(Math.min(1, Math.max(0.2, (el.clientWidth - 48) / paperW)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isFull, paperW]);

  /** 第 ch 列第 page 頁的紙 */
  const paperAt = (ch: number, page: number) => host.current?.parentElement?.querySelector<HTMLElement>(`.wd-paper[data-at="${ch}/${page}"]`);
  // 打開時停在那一頁，游標放在雙擊的地方或那一頁的開頭
  const opened = useRef(false);
  useLayoutEffect(() => {
    const v = view.current;
    const el = scroller.current;
    if (!ready || opened.current || !v || !el) return;
    opened.current = true;
    const to = full?.at;
    const paper = to && paperAt(to.ch, to.page)?.getBoundingClientRect();
    let pos = 2;
    if (to && paper) {
      const f = flows.current[to.ch];
      pos = ([...(f?.cuts ?? []), ...(f?.plan?.turns ?? [])].find((c) => c.page === to.page)?.pos ?? f?.start ?? 1) + 1;
      el.scrollTo({ top: el.scrollTop + paper.top - el.getBoundingClientRect().top - 20 });
      if (to.x !== undefined && to.y !== undefined) {
        const r = paperAt(to.ch, to.page)!.getBoundingClientRect();
        const [x, y] = [r.left + to.x * zoom.current, r.top + to.y * zoom.current];
        pos = nearText(host.current!.parentElement!, v, x, y) ?? v.posAtCoords({ left: x, top: y })?.pos ?? pos;
      }
    }
    v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(Math.min(pos, v.state.doc.content.size)))));
    if (editing) v.focus();
  }, [ready, rows]);

  const onScroll = () => {
    const el = scroller.current;
    const v = view.current;
    if (!el || !v) return;
    const line = el.getBoundingClientRect().top + el.clientHeight / 3;
    let at = { ch: 0, page: 0 };
    for (const p of el.querySelectorAll<HTMLElement>(".wd-paper")) {
      if (p.getBoundingClientRect().top > line) break;
      const [ch, page] = p.dataset.at!.split("/").map(Number);
      at = { ch, page };
    }
    full?.onPage(at);
    let sect = 0;
    sectStarts(v.state.doc).forEach((pos, i) => {
      const d = v.nodeDOM(pos);
      if (i && d instanceof HTMLElement && d.getBoundingClientRect().top <= line) sect = i;
    });
    if (seen.current !== at.ch || seenSect.current !== sect) {
      seen.current = at.ch;
      seenSect.current = sect;
      report();
    }
    let n = -1;
    heads.forEach((h, i) => {
      const d = v.nodeDOM(h.pos);
      if (d instanceof HTMLElement && d.getBoundingClientRect().top <= line) n = i;
    });
    setHere(n);
  };
  useEffect(() => void (isFull && onScroll()), [heads, rows]);
  const jump = (h: Heading) => {
    const v = view.current;
    const el = scroller.current;
    const d = v?.nodeDOM(h.pos);
    if (!v || !el || !(d instanceof HTMLElement)) return;
    el.scrollTo({ top: el.scrollTop + d.getBoundingClientRect().top - el.getBoundingClientRect().top - 40 });
    v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(h.pos + v.state.doc.nodeAt(h.pos)!.nodeSize - 1), -1)));
    v.dom.focus({ preventScroll: true });
  };

  // ---------- 同步的表格（Design/office-spec.md「同步的表格」，設計圖 103） ----------
  /** 找同一個表格：替代文字一樣的第一個 */
  const findSynced = (src: SyncSrc) => {
    const v = view.current;
    return v ? syncedIn(store, v.state.doc).find((s) => sameSrc(s.src, src)) : undefined;
  };
  const unsync = (src: SyncSrc) => {
    const v = view.current;
    const s = findSynced(src);
    if (!v || !s) return;
    v.dispatch(v.state.tr.setNodeAttribute(s.pos, "pr", withDesc(s.node.attrs.pr as string, null)).setMeta(SYNC_META, true));
    toast("已取消同步，現在是一般的表格");
  };
  const dropSynced = (src: SyncSrc) => {
    const v = view.current;
    const s = findSynced(src);
    if (!v || !s) return;
    const $p = v.state.doc.resolve(s.pos);
    const tr = $p.parent.childCount > 1 ? v.state.tr.delete(s.pos, s.pos + s.node.nodeSize) : v.state.tr.replaceWith(s.pos, s.pos + s.node.nodeSize, v.state.schema.nodes.paragraph.create());
    v.dispatch(tr.setSelection(PMSelection.near(tr.doc.resolve(Math.min(s.pos, tr.doc.content.size)))).scrollIntoView());
    v.focus();
  };
  const openSrc = (src: SyncSrc) => openDatabase({ boardId: src.board, dbId: src.db });
  const warned = useRef(0);
  const syncWarn = (src: SyncSrc) => {
    if (Date.now() - warned.current < 1500) return;
    warned.current = Date.now();
    toast("這是同步的表格，請在資料庫裡改", { label: "打開資料庫", run: () => openSrc(src) }, { also: { label: "取消同步", run: () => unsync(src) } });
  };
  const syncWarnRef = useRef(syncWarn);
  syncWarnRef.current = syncWarn;
  /** 在別的軟體改過字的表格：問過的答案（替代文字＋現在的字） */
  const decided = useRef(new Map<string, "asking" | "update" | "keep">());
  const syncing = useRef(false);
  /** 照資料庫更新同步的表格；force：字一樣也重做（現在更新）；view：換檢視 */
  const syncNow = async (o: { force?: boolean; only?: SyncSrc; view?: string } = {}) => {
    const v = view.current;
    if (!v || !live.current.editing || store.readOnly || syncing.current) return;
    const before = v.state.doc;
    const list = syncedIn(store, before).filter((s) => !o.only || sameSrc(s.src, o.only));
    if (!list.length) return;
    syncing.current = true;
    try {
      const jobs: { pos: number; size: number; node: PMNode }[] = [];
      for (const s of list) {
        const src = o.view ? { ...s.src, view: o.view } : s.src;
        const st = resolveSync(store, src);
        if (st.kind !== "ok") continue;
        const want = sigOf(gridOf(st.table));
        if (want === s.src.sig && !o.force && !o.view) continue;
        const now = sigOf(nodeGrid(s.node));
        // 在別的軟體改過字：先問
        if (now !== s.src.sig) {
          const key = `${descOf(s.node.attrs.pr as string)}\u0000${now}`;
          const d = decided.current.get(key);
          if (!d) {
            decided.current.set(key, "asking");
            let off = false;
            void confirm({ title: "這個表格在別的地方改過字", body: "更新會蓋掉在別的軟體裡改的字。要保留的話，取消同步。", confirmLabel: "更新", alt: { label: "取消同步", run: () => void (off = true) } }).then((ok) => {
              decided.current.set(key, ok ? "update" : "keep");
              if (off) unsync(s.src);
              else if (ok) void syncNow();
            });
          }
          if (d !== "update") continue;
        }
        const node = await rebuild(file, before, s.node, st.table, { ws: s.src.ws || store.workspace, board: src.board, db: src.db, view: src.view }, st.view.name, pageAt(before, s.pos));
        jobs.push({ pos: s.pos, size: s.node.nodeSize, node });
      }
      // 等的時候內容改了：下次再更新
      if (!jobs.length || view.current !== v || v.state.doc !== before) return;
      const tr = v.state.tr;
      for (const j of jobs.reverse()) tr.replaceWith(j.pos, j.pos + j.size, j.node);
      tr.setMeta(SYNC_META, true);
      // 自動更新不算一步 ⌘Z；換檢視是自己的修改
      if (!o.view) tr.setMeta("addToHistory", false);
      v.dispatch(tr);
    } finally {
      syncing.current = false;
    }
  };
  const syncNowRef = useRef(syncNow);
  syncNowRef.current = syncNow;
  // 編輯時：資料庫一改，停 1 秒後更新；剛開始編輯馬上更新
  const syncStarted = useRef(false);
  useEffect(() => {
    if (!editing) {
      syncStarted.current = false;
      return;
    }
    const first = !syncStarted.current;
    syncStarted.current = true;
    const t = setTimeout(() => void syncNowRef.current(), first ? 0 : 1000);
    return () => clearTimeout(t);
  }, [snap, editing]);
  // 開始編輯時：以前存的檔案最後是表格的話，補一個段落（editor.ts tableTails）
  useEffect(() => {
    const v = view.current;
    const fix = editing && !store.readOnly && v && tableTails(v.state);
    if (fix) v.dispatch(fix);
  }, [editing, store]);
  // 下載之前：正在編輯的檔案由這裡更新再存（refreshSync.ts）
  useEffect(() => {
    if (!editing || store.readOnly) return;
    const id = doc.id;
    const run = async () => {
      await syncNowRef.current();
      await live.current.doc.flush();
    };
    liveSync.set(id, run);
    return () => void (liveSync.get(id) === run && liveSync.delete(id));
  }, [editing, doc.id, store]);
  const staleRef = useRef(onStale);
  staleRef.current = onStale;
  useEffect(() => {
    const now = view.current?.state.doc;
    staleRef.current?.(!editing && !!now && staleSync(store, now));
  });
  /** 表格左上角的標籤和選單（設計圖 103） */
  const syncTag = (t: PMNode) => {
    const src = syncHere(store, descOf(t.attrs.pr as string));
    if (!src) return null;
    const st = resolveSync(store, src);
    const { text, tone } = syncLabel(st);
    const db = st.kind === "ok" || st.kind === "view" ? st.db : null;
    const items: CtxItem[] = [];
    if (st.kind === "ok") items.push({ label: "現在更新", icon: "reload", onSelect: () => void syncNow({ force: true, only: src }) }, { label: "打開資料庫", icon: "external", onSelect: () => openSrc(src) });
    if (db) {
      const views = db.views.filter((x) => x.kind !== "chart");
      items.push({ label: "換檢視", icon: "table", sub: views.map((x) => ({ label: x.name, icon: x.id === src.view ? "check" : undefined, disabled: x.id === src.view, onSelect: () => void syncNow({ only: src, view: x.id }) })) });
    }
    items.push({ label: "取消同步", icon: "x", sep: items.length > 0, onSelect: () => unsync(src) });
    items.push({ label: "刪除表格", icon: "trash", danger: true, onSelect: () => dropSynced(src) });
    const title = st.kind === "ok" ? `從「${st.table.title}」的「${st.view.name}」檢視同步` : st.kind === "deleted" ? "資料庫已刪除：表格保留最後的樣子" : st.kind === "view" ? "用的檢視已刪除：選另一個檢視，或取消同步" : "你看不到這個資料庫所在的白板：有權限的人打開時才會更新";
    return { text, tone, title, items, warn: () => syncWarn(src) };
  };

  // ---------- 卡片、資料庫放進來 ----------
  const cardEnv = () => ({
    picture: mediaPicture,
    cardName: (id: string) => snapRef.current.cards[id]?.name || "未命名卡片",
    mediaName: (id: string) => snapRef.current.media[id]?.name ?? "",
  });
  /** 放進來的卡片標題從幾開始：空白的檔案照卡片原本的（0）；不然最高到標題 3（和「文件」一樣） */
  const levelAt = (doc: EditorState["doc"], pos: number) => {
    const s = doc.resolve(pos).node(1);
    const from = doc.resolve(pos).start(1);
    let above = 0;
    s.forEach((n, o) => void (from + o < pos && n.type.name === "paragraph" && n.content.size && (above = file.look.styles.heading(n.attrs.ppr) || above)));
    const empty = doc.childCount === 1 && s.childCount === 1 && !s.firstChild!.content.size && s.firstChild!.type.name === "paragraph";
    return { empty, level: empty ? 0 : Math.max(2, above) };
  };
  const levelRef = useRef(levelAt);
  levelRef.current = levelAt;
  const envRef = useRef(cardEnv);
  envRef.current = cardEnv;

  // ---------- 資料庫放進來（Design/office-spec.md「資料庫放進 Word 和 PowerPoint」） ----------
  /** 表格；圖表檢視是一段圖片 */
  const dbNode = async (d: DbThing, doc: EditorState["doc"], page: PageSetup) => {
    if (d.kind === "table")
      return d.src ? rebuild(file, doc, null, d.table, { ws: store.workspace, board: d.src.board, db: d.src.db, view: d.src.view }, d.src.viewName, page) : wordTable(file, doc, d.table, page);
    const blob = await d.blob;
    const p = blob && (await asPicture(blob));
    if (!p) toast("圖表沒辦法變成圖片", undefined, { icon: "error" });
    return p ? pictureParagraph(file, p, page) : null;
  };
  /** 一起複製的資料庫和卡片照白板上的順序放進去；超過 1,000 列先問 */
  const pasteDb = async (parts: ClipPart[]) => {
    const v = view.current;
    if (!v) return;
    const before = v.state.doc;
    const pos = v.state.selection.from;
    const page = pageAt(before, pos);
    const rows = parts.reduce((n, x) => n + (x.kind === "db" && x.thing.kind === "table" ? x.thing.table.rows.length : 0), 0);
    if (rows > 1000 && !(await confirm({ title: "放進很多列", body: `有 ${rows.toLocaleString()} 列，要全部放進去嗎？`, confirmLabel: "全部放進去" }))) return;
    const { level } = levelAt(before, pos);
    const nodes: EditorState["doc"][] = [];
    for (const x of parts) {
      if (x.kind === "card") nodes.push(...(await toWord(file, x.blocks(level), page, cardEnv())));
      else {
        const n = await dbNode(x.thing, before, page);
        if (n) nodes.push(n);
      }
    }
    // 等圖片時內容改了：放棄
    if (!nodes.length || view.current !== v || v.state.doc !== before) return;
    v.dispatch(putTable(file, v.state, nodes, true).scrollIntoView());
  };
  const pasteDbRef = useRef(pasteDb);
  pasteDbRef.current = pasteDb;

  // ---------- 拖進來（設計圖 93e） ----------
  useEffect(() => {
    if (!free || isFull) return;
    const put = async (at: unknown, t: Things) => {
      const v = view.current;
      if (!v) return;
      let pos = at as number;
      const before = v.state.doc;
      const s = before.resolve(pos).node(1);
      const page = pageAt(before, pos);
      const { empty, level } = levelRef.current(before, pos);
      const env = envRef.current();
      const nodes = [];
      for (const c of t.cards ?? []) nodes.push(...(await toWord(file, c.blocks(level), page, env)));
      if (t.db) {
        const n = await dbNode(t.db, before, page);
        if (n) nodes.push(n);
      }
      for (const id of t.images ?? []) {
        const p = await mediaPicture(id);
        if (p) nodes.push(await pictureParagraph(file, p, page));
        else toast("這張圖片還沒下載到這台裝置", undefined, { icon: "error" });
      }
      // 等圖片時換了一份、內容改了：放棄
      if (!nodes.length || view.current !== v || v.state.doc !== before) return;
      if (empty) pos = 1;
      // 最後是表格、後面沒有段落：補一個空的段落，游標才離得開表格（分節的記號跟著移過去）
      const { paragraph } = v.state.schema.nodes;
      const next = empty ? null : v.state.doc.resolve(pos).nodeAfter;
      if (nodes[nodes.length - 1].type.name === "table" && next?.type !== paragraph) nodes.push(paragraph.create({ ppr: empty ? keepSect(s.firstChild!) : null }));
      v.dispatch(empty ? v.state.tr.replaceWith(1, 1 + s.firstChild!.nodeSize, nodes) : v.state.tr.insert(pos, nodes));
      if (live.current.editing) return;
      changed.current = false;
      const last = v.state.doc;
      live.current.doc.commit(() => file.save(last));
    };
    return offer(itemId, {
      where: () => {
        const [ch, page] = (cursorRef.current || "0/0").split("/").map(Number);
        return { ch, page };
      },
      spot: (x, y) => {
        const v = view.current;
        const d = v && host.current && dropSpot(host.current.parentElement!, v, file, x, y);
        return d ? { line: d.line, at: d.pos } : null;
      },
      put,
    });
  }, [free, isFull, file, itemId, toast]);

  // 數每一列有幾頁
  useLayoutEffect(() => {
    if (isFull) return;
    const el = host.current!;
    let mirror: Mirror | null = null;
    let timer: ReturnType<typeof setTimeout>;
    /** 有多欄的列：先排好 */
    const run = () => {
      const v = view.current;
      if (!v) return;
      if (v.composing) return reflow.current();
      if (regionsOf(v.state.doc).some(Boolean)) flows.current = (mirror ??= new Mirror(file, false)).measure(v.state.doc);
      else {
        flows.current = [];
        mirror?.destroy();
        mirror = null;
      }
      placeMoves(v, flows.current);
      measure();
    };
    reflow.current = (now) => {
      clearTimeout(timer);
      if (now) run();
      else if (mirror || regionsOf(view.current!.state.doc).some(Boolean)) timer = setTimeout(run, 60);
    };
    const measure = () => {
      let top = 0;
      const now = [...el.querySelectorAll<HTMLElement>(":scope > .wd-body > section")].map((s, i): Row => {
        const n = view.current!.state.doc.maybeChild(i);
        const page = JSON.parse((n?.attrs.page as string) || "{}") as PageSetup;
        const step = page.w + PAGE_GAP;
        const first = n?.firstChild;
        const flow = flows.current[i];
        const row = { page, top, lines: flow?.plan?.lines, boxes: flow?.plan?.boxes, pages: flow?.plan ? flow.pages : Math.max(1, Math.round((s.scrollWidth + step - bodyW(page)) / step)), name: first?.type.name === "paragraph" && file.look.styles.heading(first.attrs.ppr) === 1 ? plain(first).trim() : "" };
        top += page.h + ROW_GAP;
        return row;
      });
      setRows((old) => (JSON.stringify(old) === JSON.stringify(now) ? old : now));
    };
    run();
    const mo = new MutationObserver(measure);
    mo.observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    let alive = true;
    void document.fonts?.ready.then(() => alive && run());
    // 圖片有寫死大小，不用等它載入
    return () => {
      alive = false;
      clearTimeout(timer);
      reflow.current = () => {};
      mo.disconnect();
      mirror?.destroy();
    };
  }, [file, isFull]);

  const end = rows[rows.length - 1];
  const w = isFull ? paperW : Math.max(0, ...rows.map((r) => r.pages * (r.page.w + PAGE_GAP) - PAGE_GAP));
  const h = !end ? 0 : isFull ? end.top + end.pages * (end.page.h + PAGE_GAP) - PAGE_GAP : end.top + end.page.h;
  useLayoutEffect(() => {
    if (w && h) onSize(w, h);
  }, [w, h, onSize]);
  // 縮放換了：空白重新量
  useLayoutEffect(() => {
    if (isFull && view.current) fitGaps(view.current, flows.current, scale);
  }, [isFull, scale, h]);

  // 開始、離開編輯
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.setProps({});
    if (!editing) {
      setSlash(null);
      setPick(null);
      setCited(null);
      setBib(null);
      setCursor("");
      setActive(null, itemId);
      if (changed.current) {
        changed.current = false;
        const last = v.state.doc;
        doc.commit(() => file.save(last));
      }
      v.dom.blur();
      return;
    }
    if (isFull) {
      if (opened.current) v.focus();
      report();
      return () => setActive(null, itemId);
    }
    const hit = at && (nearText(host.current!.parentElement!, v, at.x, at.y) ?? v.posAtCoords({ left: at.x, top: at.y })?.pos);
    const sel = typeof hit === "number" ? TextSelection.near(v.state.doc.resolve(hit)) : TextSelection.atEnd(v.state.doc);
    v.dispatch(v.state.tr.setSelection(sel));
    v.focus();
    return () => setActive(null, itemId);
    // at 只在開始編輯時用
  }, [editing, file, itemId, isFull]);

  // 白板上選了整份：紙張設定
  useEffect(() => {
    if (!picked) return;
    report();
    return () => setActive(null, itemId);
  }, [picked, rows, report, itemId]);

  // ---------- 註解 ----------
  useEffect(() => {
    if (!talking) return;
    return () => {
      const v = view.current;
      if (v) v.dispatch(v.state.tr.setMeta(talkKey, { draft: null, active: null, rev: null }));
    };
  }, [talking]);
  useEffect(() => {
    if (!isFull) return;
    const off = offer(itemId, { undo: (re) => void (view.current && (re ? redo : undo)(view.current.state, view.current.dispatch)) });
    return () => (off(), openSide(null));
  }, [isFull, itemId]);
  const addNoteAt = (from: number, to: number) => {
    const v = view.current!;
    openSide(itemId);
    v.dispatch(v.state.tr.setMeta(talkKey, { draft: { from, to }, active: null, rev: null }));
  };
  /** 點有註解的字：打開右欄。右欄開著時，點修訂就選到那一項 */
  const pressNote = (e: React.PointerEvent) => {
    const id = e.button === 0 ? (e.target as Element).closest?.<HTMLElement>("[data-cmt]")?.dataset.cmt : undefined;
    const rev = !id && e.button === 0 && talking && !!(e.target as Element).closest?.(".wd-ins, .wd-del, .wd-end-ins, .wd-end-del");
    if (!id && !rev) return;
    const { clientX: x, clientY: y } = e;
    window.addEventListener(
      "pointerup",
      (u) => {
        const v = view.current;
        if (!v || Math.hypot(u.clientX - x, u.clientY - y) > 4) return;
        if (id) {
          openSide(itemId);
          return v.dispatch(v.state.tr.setMeta(talkKey, { active: id, rev: null }));
        }
        const pos = nearText(host.current!.parentElement!, v, x, y) ?? v.posAtCoords({ left: x, top: y })?.pos ?? -1;
        const c = changesOf(v.state.doc, file.look.styles).find((k) => k.from <= pos && pos <= k.to);
        if (c) v.dispatch(v.state.tr.setMeta(talkKey, { active: null, rev: { from: c.from, to: c.to } }));
      },
      { once: true, capture: true },
    );
  };
  /** 引用的小選單放哪裡：開頭的下面，折成兩行就放第二行下面 */
  const chipSpot = (chip: HTMLElement): Spot => {
    const box = host.current!.getBoundingClientRect();
    const z = box.width / host.current!.offsetWidth || 1;
    const rects = [...chip.getClientRects()];
    return { x: (rects[0].left - box.left) / z, y: (Math.max(...rects.map((r) => r.bottom)) - box.top) / z, top: (rects[0].top - box.top) / z };
  };
  /** 編輯中點多欄的列：游標放到那一欄最近的字 */
  const pressBlank = (e: React.MouseEvent) => {
    const v = view.current;
    const t = e.target as Element;
    if (!editing || !v || e.button !== 0 || !t.closest(".wd-paper, .wd-host")) return;
    // 點待辦的方框：打勾、取消
    const box = t.closest(".wd-todo");
    if (box) {
      e.preventDefault();
      const $p = v.state.doc.resolve(v.posAtDOM(box, 0));
      const at = boxOf($p.parent);
      if (at) v.dispatch(closeHistory(tick(v.state.tr, file, $p.before(), !at.done)));
      return v.focus();
    }
    // 點引用：選起來、打開小選單
    const chip = t.closest<HTMLElement>(".wd-cite");
    if (chip && !chip.closest(".wd-del")) {
      e.preventDefault();
      const at = v.posAtDOM(chip, 0) - (v.state.doc.resolve(v.posAtDOM(chip, 0)).nodeAfter?.type.name === "cite" ? 0 : 1);
      const n = v.state.doc.nodeAt(at);
      if (n?.type.name !== "cite") return;
      v.dispatch(v.state.tr.setSelection(NodeSelection.create(v.state.doc, at)));
      v.focus();
      return setCited({ id: citeOf(n).citationID, ...chipSpot(chip) });
    }
    // 點參考文獻：選整份
    if (t.closest(".wd-bib")) {
      const b = bibAt(v.state.doc);
      if (!b) return;
      e.preventDefault();
      v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, b.from + 1, b.to - 1)));
      return v.focus();
    }
    const pos = nearText(host.current!.parentElement!, v, e.clientX, e.clientY);
    if (pos === null) return;
    e.preventDefault();
    const { doc, selection } = v.state;
    const sel = TextSelection.near(doc.resolve(pos));
    // 雙擊選詞、連點三下選整段
    if (e.detail > 1) {
      // 點在字的右半邊時，最近的位置在它後面：退一格才是點到的字
      const on = sel.head > sel.$head.start() && v.coordsAtPos(sel.head, -1).left > e.clientX ? sel.head - 1 : sel.head;
      const [from, to] = e.detail === 2 ? wordAt(doc.resolve(on)) : [sel.$head.start(), sel.$head.end()];
      v.dispatch(v.state.tr.setSelection(TextSelection.create(doc, from, to)));
      return v.focus();
    }
    const anchor = e.shiftKey ? selection.anchor : sel.head;
    const to = (head: number) => v.dispatch(v.state.tr.setSelection(TextSelection.between(doc.resolve(anchor), doc.resolve(head))));
    to(sel.head);
    v.focus();
    // 擋掉了瀏覽器的選字：按著拖的時候自己選
    const stop = () => {
      window.removeEventListener("mousemove", drag);
      window.removeEventListener("mouseup", stop);
    };
    const drag = (m: MouseEvent) => {
      if (!(m.buttons & 1) || v.isDestroyed || v.state.doc !== doc || !host.current) return stop();
      const at = nearText(host.current.parentElement!, v, m.clientX, m.clientY) ?? v.posAtCoords({ left: m.clientX, top: m.clientY })?.pos;
      if (at !== undefined) to(at);
    };
    window.addEventListener("mousemove", drag);
    window.addEventListener("mouseup", stop);
  };
  const showNote = (to: Range | undefined) => {
    const v = view.current;
    if (!v || !to) return;
    const r = v.coordsAtPos(to.from, 1);
    const el = scroller.current;
    if (!isFull) return canvas.current?.reveal(r);
    if (!el) return;
    const b = el.getBoundingClientRect();
    if (r.top < b.top + 20 || r.bottom > b.bottom - 100) el.scrollTo({ top: el.scrollTop + r.top - b.top - el.clientHeight / 3 });
  };
  const talk = talking && alive(view.current) && (
    <Talk
      view={view.current!}
      me={me}
      canEdit={free}
      styles={file.look.styles}
      forced={file.forced}
      run={(tr) => {
        doIt(tr);
        // 送出後回到文件，不要留在輸入框
        const home = host.current?.closest<HTMLElement>(".of-full");
        if (home) home.focus({ preventScroll: true });
        // 在白板上編輯：焦點回到紙上，⌘Z 才復原得到
        else if (editing) view.current?.focus();
        else (document.activeElement as HTMLElement | null)?.blur();
      }}
      show={showNote}
      onClose={() => openSide(null)}
    />
  );

  // 綠框跟著游標所在的那一頁
  useEffect(() => {
    if (!editing || isFull) return;
    const move = () => {
      const v = view.current;
      const el = host.current;
      if (!v || !el || !v.hasFocus()) return;
      const c = v.coordsAtPos(v.state.selection.head);
      const box = el.getBoundingClientRect();
      const z = box.width / el.offsetWidth || 1;
      const x = (c.left - box.left) / z;
      const y = (c.top - box.top) / z;
      const i = rows.findIndex((r) => y < r.top + r.page.h + ROW_GAP / 2);
      const r = rows[i];
      if (r) setCursor(`${i}/${Math.min(r.pages - 1, Math.max(0, Math.floor(x / (r.page.w + PAGE_GAP))))}`);
    };
    move();
    document.addEventListener("selectionchange", move);
    return () => document.removeEventListener("selectionchange", move);
  }, [editing, rows, isFull]);

  const addPage = (i: number) => {
    const v = view.current!;
    let end = 0;
    for (let k = 0; k <= i; k++) end += v.state.doc.child(k).nodeSize;
    const { paragraph, br } = v.state.schema.nodes;
    const last = v.state.doc.child(i).lastChild!;
    // 分節的記號在最後一段上：移到新的最後一段，新的一頁才屬於這一節
    const tr = v.state.tr.insert(end - 1, [paragraph.create(null, br.create({ kind: "page" })), paragraph.create({ ppr: keepSect(last) })]);
    if (hasSect(last)) tr.setNodeAttribute(end - 1 - last.nodeSize, "ppr", withoutSect(file.look.styles, last.attrs.ppr));
    v.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(end + 3), 1)));
    at = null;
    onEdit();
  };

  // ---------- 文獻引用 ----------
  const docCite = (alive(view.current) ? (view.current!.state.doc.attrs.cite as string) : "") || "";
  /** 檔案用的是別的格式：要改之前先問，換成我們的 */
  const restyle = async () => {
    const v = view.current;
    if (!v || !(v.state.doc.attrs.cite as string).startsWith("x:")) return true;
    let to: CiteStyle = "apa";
    if (!(await confirm({ title: "這份檔案用的是別的引用格式", body: "選一種格式後，全部引用和參考文獻會重新排。", choice: { label: "引用格式", value: to, options: STYLES, set: (id) => isStyle(id) && (to = id) }, confirmLabel: "重排" }))) return false;
    await loadCiter(to);
    if (v.isDestroyed) return false;
    doIt(v.state.tr.setDocAttribute("cite", to));
    return true;
  };
  const putCite = async (items: Item[]) => {
    const p = pickRef.current;
    const v = view.current;
    if (!p || !v) return;
    const to = p.from + 2 + p.q.length;
    const doc = v.state.doc;
    setPick(null);
    shutPick.current = p.from;
    try {
      if (!(await restyle())) return v.focus();
      await loadCiter(styleNow(v));
    } catch {
      return toast("引用格式載入失敗，請再試一次", undefined, { icon: "error" });
    }
    // 等的時候又改了字：位置不對就不插
    if (v.isDestroyed || (v.state.doc !== doc && !/^[[［][@＠]/.test(v.state.doc.textBetween(p.from, Math.min(to, v.state.doc.content.size))))) return;
    shutPick.current = -1;
    doIt(insertCite(v.state, p.from, to, items));
    v.focus();
  };
  const openRef = (cardId: string, key: string) => {
    watching = { itemId, cardId, key };
    setCited(null);
    if (isFull) openFocus(cardId);
    else setOpenCard(cardId);
  };
  // 從這裡打開的文獻關掉了：改過的資料直接放進檔案
  useEffect(() => {
    const w = watching;
    if (!w || w.itemId !== itemId || !free || (!isFull && openCard === w.cardId)) return;
    void loadCiter(styleNow(view.current)).then(() => {
      const v = view.current;
      if (!v || watching !== w) return;
      watching = null;
      setTick((n) => n + 1);
      const c = snapRef.current.cards[w.cardId]?.ref;
      const tr = c && refreshItem(v.state, w.key, c);
      if (tr) doIt(tr);
    }, () => {});
  }, [openCard, isFull, itemId, free, doIt]);
  // 打開來編輯時，和文獻庫現在的資料比一比。用別的格式的檔案不問：更新了字也不會變
  const libRefs = () => refIds(snapRef.current).map((id) => snapRef.current.cards[id]);
  useEffect(() => {
    const v = view.current;
    if (!editing || !free || !v || watching?.itemId === itemId || !isStyle(v.state.doc.attrs.cite as string)) return setStale(null);
    const now = staleIn(v.state.doc, libRefs());
    const sign = JSON.stringify([...now].map(([key, c]) => [key, c.ref]));
    setStale(now.size && later.get(fileKey) !== sign ? { n: new Set([...now.values()].map((c) => c.id)).size, sign } : null);
  }, [editing, free, snap, file, openCard, beat]);
  const update = () =>
    void loadCiter(styleNow(view.current)).then(
      () => {
        const v = view.current;
        const tr = v && refreshAll(v.state, libRefs());
        if (tr) doIt(tr);
        setStale(null);
        v?.focus();
      },
      () => toast("引用格式載入失敗，請再試一次", undefined, { icon: "error" }),
    );
  const note = stale && editing && <StaleNote n={stale.n} full={isFull} onLater={() => (later.set(fileKey, stale.sign), setStale(null))} onUpdate={update} />;

  // 從文獻的「被引用在」過來：移到第一個引用
  const drawn = rows.length > 0;
  useEffect(() => {
    if (isFull || !drawn) return;
    let timer: ReturnType<typeof setTimeout>;
    const go = () => {
      const ids = takeCite(itemId);
      if (!ids) return;
      // 等白板先移到這份檔案
      timer = setTimeout(() => {
        const v = view.current;
        const at = v && citesIn(v.state.doc).find((c) => citeOf(c.node).citationItems.some((x) => ids.includes(String(x.id))));
        const chip = at && v.nodeDOM(at.pos);
        if (!(chip instanceof HTMLElement)) return;
        canvas.current?.reveal(chip.getBoundingClientRect());
        chip.animate([{ background: "rgba(68, 131, 97, 0.45)" }, { background: "transparent" }], { duration: 1600, easing: "ease-in" });
      }, 300);
    };
    go();
    const off = onAskCite(go);
    return () => (off(), clearTimeout(timer));
  }, [isFull, drawn, itemId, canvas]);
  const closeCited = useCallback(() => setCited(null), []);
  const allItems = () => citesIn(view.current!.state.doc).flatMap((c) => citeOf(c.node).citationItems);
  const now = cited && alive(view.current) ? findCite(view.current!.state.doc, cited.id) : null;
  const menus = editing && alive(view.current) && (
    <>
      {pick && (
        <CitePicker
          key={pick.from}
          at={pick}
          q={pick.q}
          cited={allItems()}
          onInsert={(l) => void putCite(l)}
          onClear={() => {
            const v = view.current!;
            v.dispatch(v.state.tr.delete(pick.from + 2, pick.from + 2 + pick.q.length));
          }}
          onClose={() => ((shutPick.current = pick.from), setPick(null))}
        />
      )}
      {cited && now && (
        <CitePopover
          key={cited.id}
          at={cited}
          items={citeOf(now.node).citationItems}
          cited={allItems()}
          style={docCite.startsWith("x:") ? null : isStyle(docCite) ? docCite : "apa"}
          onChange={(l) => {
            const v = view.current!;
            const tr = editCite(v.state, cited.id, l);
            if (tr) v.dispatch(tr);
            const at = findCite(v.state.doc, cited.id);
            const chip = at && v.nodeDOM(at.pos);
            if (chip instanceof HTMLElement) setCited({ id: cited.id, ...chipSpot(chip) });
            else v.focus();
          }}
          onOpen={openRef}
          onRestyle={() => void restyle()}
          onClose={closeCited}
        />
      )}
      {bib?.map((b, i) => <div key={i} className="wd-bib-box" style={{ left: b.x - 8, top: b.y - 4, width: b.w + 16, height: b.h + 8 }} />)}
      {bib?.[0] && <BibTools at={{ x: bib[0].x + bib[0].w + 8, y: bib[0].y - 4 }} onFree={() => (doIt(freeBib(view.current!.state)), view.current!.focus())} />}
    </>
  );

  const { over, tip } = useLinkTip();
  /** ⌘＋點連結：用瀏覽器打開 */
  const pressLink = (e: React.MouseEvent) => {
    const href = (e.metaKey || e.ctrlKey) && (e.target as Element).closest<HTMLElement>(".wd-link")?.dataset.href;
    if (href && /^(https?|mailto):/i.test(href)) openUrl(href);
  };

  let no = 0;
  const total = rows.reduce((a, x) => a + x.pages, 0);
  const pages = (
    <div className={`${isFull ? "wd-full" : "doc-view"} wd-view${editing ? " on" : ""}`} data-office={itemId} {...over} onClick={pressLink} onMouseDownCapture={pressBlank} style={isFull ? ({ width: w, height: h, transform: scale < 1 ? `scale(${scale})` : undefined, "--z": scale } as React.CSSProperties) : undefined}>
      {rows.map((r, i) =>
        Array.from({ length: r.pages }, (_, k) => {
          no++;
          return (
            <div key={`${i}/${k}`} data-at={`${i}/${k}`} className={`wd-paper${cursor === `${i}/${k}` ? " picked" : ""}`} style={{ left: isFull ? (w - r.page.w) / 2 : k * (r.page.w + PAGE_GAP), top: isFull ? r.top + k * (r.page.h + PAGE_GAP) : r.top, width: r.page.w, height: r.page.h }}>
              <Part file={file} rid={r.page.head} page={no} pages={total} style={{ top: r.page.header, left: r.page.left, right: r.page.right }} />
              {r.boxes?.map((b, n) => b.page === k && <div key={`b${n}`} className="wd-skin" style={{ left: b.x, top: b.y, width: b.w, height: b.h, ...b.css }} />)}
              {r.lines?.map((l, n) => l.page === k && <div key={n} className="wd-col-line" style={{ left: l.x, top: l.y, height: l.h }} />)}
              <Part file={file} rid={r.page.foot} page={no} pages={total} style={{ bottom: r.page.footer, left: r.page.left, right: r.page.right }} />
            </div>
          );
        }),
      )}
      {!isFull && rows.length > 1 && rows.map((r, i) => r.name && <div key={i} className="doc-chapter-name" style={{ left: 0, top: r.top, maxWidth: r.page.w }}><span>{r.name}</span></div>)}
      <div
        ref={host}
        className="wd-host"
        style={{ width: w || undefined, height: h || undefined }}
        onPointerDown={(e) => {
          pressNote(e);
          if (editing) e.stopPropagation();
        }}
        onKeyDown={(e) => {
          if (!editing) return;
          // 打字時白板的快捷鍵不作用
          e.stopPropagation();
        }}
      />
      {!store.readOnly &&
        !isFull &&
        !file.locked &&
        rows.map((r, i) => (
          <button
            key={i}
            className="doc-add-sub wd-add"
            aria-label="新增頁面"
            style={{ left: r.pages * (r.page.w + PAGE_GAP), top: r.top, height: r.page.h }}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={() => addPage(i)}
          >
            <Icon name="plus" size={18} />
          </button>
        ))}
      {tip}
      {!isFull && note}
      {menus}
      {slash && editing && <Slash key={slash.from} at={slash} view={view.current!} file={file} addImage={addImage} onClose={() => setSlash(null)} />}
      {editing && alive(view.current) && <Grip root={host.current!.parentElement!} view={view.current!} file={file} onNote={addNoteAt} onOut={isFull ? undefined : (blocks, x, y) => void canvas.current?.dropBlock(blocks, x, y)} />}
      {editing && alive(view.current) && <WordTable root={host.current!.parentElement!} host={host.current!} view={view.current!} file={file} tick={tableTick} syncOf={syncTag} onOut={isFull ? undefined : (blocks, x, y) => void canvas.current?.dropBlock(blocks, x, y)} />}
      {!isFull && talk && side.slot && createPortal(talk, side.slot)}
    </div>
  );
  if (!full) return pages;
  return (
    <>
      {full.outline && <Outline heads={heads} here={here} shut={shut} setShut={setShut} onJump={jump} />}
      <div className="focus-scroll wd-scroll" ref={scroller} onScroll={onScroll}>
        {note}
        <div style={{ position: "relative", width: w * scale, height: h * scale, margin: "0 auto" }}>{pages}</div>
      </div>
      {talk}
    </>
  );
}
type Box = { x: number; y: number; w: number; h: number };
/** 參考文獻的外框：同一頁、同一欄的合成一塊 */
function bibBoxes(v: EditorView, root: HTMLElement, at: { from: number; to: number }): Box[] {
  const box = root.getBoundingClientRect();
  const z = box.width / root.offsetWidth || 1;
  const out: Box[] = [];
  v.state.doc.nodesBetween(at.from, at.to, (n, pos) => {
    if (n.type.name !== "paragraph") return;
    const d = v.nodeDOM(pos);
    if (!(d instanceof HTMLElement)) return false;
    // 首行凸出去的部分也框進去
    const hang = Math.max(0, -parseFloat(getComputedStyle(d).textIndent) || 0);
    for (const r of d.getClientRects()) {
      const b = { x: (r.left - box.left) / z - hang, y: (r.top - box.top) / z, w: r.width / z + hang, h: r.height / z };
      const last = out[out.length - 1];
      if (last && Math.abs(last.x - b.x) < 1 && b.y >= last.y && b.y - last.y - last.h < 60) last.h = b.y + b.h - last.y;
      else out.push(b);
    }
    return false;
  });
  return out;
}
/** 這份檔案用的格式；還沒用過、別的格式都當成 APA */
const styleNow = (v: EditorView | null): CiteStyle => {
  const s = (alive(v) ? (v!.state.doc.attrs.cite as string) : "") || "apa";
  return isStyle(s) ? s : "apa";
};
const alive = (v: EditorView | null) => !!v && !v.isDestroyed;

/** 頁首、頁尾 */
function Part({ file, rid, page, pages, style }: { file: WordFile; rid?: string; page: number; pages: number; style: React.CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dom = file.partDom(rid, page, pages);
    ref.current!.replaceChildren(...(dom ? [dom] : []));
  }, [file, rid, page, pages]);
  return <div ref={ref} className="wd-part" style={style} />;
}

/** 打「/」：插入與轉換（設計圖 93b） */
function Slash({ at, view, file, addImage, onClose }: { at: { x: number; y: number; top: number; q: string; from: number }; view: EditorView; file: WordFile; addImage(b: Blob | null): Promise<void>; onClose(): void }) {
  const { styles } = file.look;
  const run = (c: Command) => () => void c(view.state, view.dispatch, view);
  const all: { label: string; keys: string; icon: IconName; md?: string; run(): void }[] = [
    { label: "文字", keys: "text wz", icon: "text" as const, run: run(turn(file, "text")) },
    ...([1, 2, 3] as const).flatMap((n) => (styles.headingId(n) ? [{ label: `標題 ${n}`, keys: `h${n} heading`, icon: `h${n}` as const, md: "#".repeat(n), run: run(turn(file, `h${n}`)) }] : [])),
    { label: "項目清單", keys: "bullet list ul", icon: "listUl", md: "-", run: run(turn(file, "bullet")) },
    { label: "編號清單", keys: "number list ol", icon: "listOl", md: "1.", run: run(turn(file, "number")) },
    { label: "待辦清單", keys: "todo task check", icon: "checkbox", md: "[]", run: run(turn(file, "todo")) },
    ...(quoteId(styles) ? [{ label: "引用", keys: "quote", icon: "quote" as const, md: ">", run: run(turn(file, "quote")) }] : []),
    { label: "文獻引用", keys: "cite citation reference [@", icon: "ref", md: "[@", run: () => view.dispatch(view.state.tr.insertText("[@").scrollIntoView()) },
    { label: "參考文獻", keys: "bibliography references", icon: "list", run: run(insertBib(file)) },
    { label: "程式碼", keys: "code", icon: "code", md: "```", run: run(turn(file, "code")) },
    { label: "分隔線", keys: "hr divider line", icon: "minus", md: "---", run: run(makeRule(file)) },
    { label: "表格", keys: "table", icon: "tableGrid" as const, run: run(insertTable(file)) },
    { label: "圖片", keys: "image", icon: "image" as const, run: () => void pickImage().then(addImage) },
    { label: "換頁", keys: "page break", icon: "pageBreak", md: "⌘↵", run: run(pageBreak(file)) },
    ...(manyCols(view.state.doc, view.state.selection.from) ? [{ label: "換欄", keys: "column break", icon: "cols2" as const, run: run(pageBreak(file, "column")) }] : []),
  ];
  const list = all.filter((x) => `${x.label} ${x.keys}`.toLowerCase().includes(at.q.toLowerCase()));
  const [cur, setCur] = useState(0);
  const pick = (i: number) => {
    const x = list[i];
    if (!x) return;
    view.dispatch(view.state.tr.delete(at.from, view.state.selection.$from.end()));
    x.run();
    onClose();
    view.focus();
  };
  const ref = useRef({ pick, cur, n: list.length });
  ref.current = { pick, cur: Math.min(cur, list.length - 1), n: list.length };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const { pick, cur, n } = ref.current;
      if (e.key === "Escape") onClose();
      else if (!n) return;
      else if (e.key === "Enter" || e.key === "Tab") pick(cur);
      else if (e.key === "ArrowDown") setCur((cur + 1) % n);
      else if (e.key === "ArrowUp") setCur((cur + n - 1) % n);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);
  // 下面放不下就往上開
  const menu = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    const r = menu.current?.getBoundingClientRect();
    if (r && !up && r.bottom > window.innerHeight - 80 && r.top > r.height + 80) setUp(true);
  }, [up]);
  // 選到看不見的就捲過去
  useLayoutEffect(() => {
    const m = menu.current;
    const b = m?.children[cur] as HTMLElement | undefined;
    if (m && b) m.scrollTop = Math.min(b.offsetTop - 4, Math.max(m.scrollTop, b.offsetTop + b.offsetHeight + 4 - m.clientHeight));
  }, [cur]);
  if (!list.length) return null;
  return (
    <div ref={menu} className={`menu wd-slash${up ? " up" : ""}`} role="menu" style={{ left: at.x, top: up ? at.top : at.y }} onPointerDown={(e) => (e.stopPropagation(), e.preventDefault())}>
      {list.map((x, i) => (
        <button key={x.label} role="menuitem" className={i === ref.current.cur ? "active" : ""} onPointerEnter={() => setCur(i)} onClick={() => pick(i)}>
          <Icon name={x.icon} size={16} />
          <span className="ctx-label">{x.label}</span>
          {x.md && <kbd>{x.md}</kbd>}
        </button>
      ))}
    </div>
  );
}
