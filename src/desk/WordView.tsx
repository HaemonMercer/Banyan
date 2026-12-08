import { useFlash } from "../ui/useFlash";
import { errorMessage } from "../util/basics";
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarIcon, ChartIcon, DocIcon, ImageIcon, ImportIcon, LinkIcon, ListIcon, PlusIcon, RuleIcon, TableIcon, VideoIcon } from "../editor/icons";
import { importWord, saveImported, withImportedText, WORD_IMPORT } from "./docImport";
import { GAP, PaperEditor } from "./PaperEditor";
import { DocFind } from "./DocFind";
import { BarBtn, BarItem, BarPop, BarSep, DocStyleBar, EmbedTableBar, TextBar, showTextBar, type TablePop } from "./DocStyleBar";
import { usePopup } from "./MindMapStyle";
import { clampZoom, useWheelZoom } from "./wheelZoom";
import { docHistoryKey, useDocCommands, useDocZoom, zoomStep } from "./docOps";
import { countWords, DEFAULT_PAGE, docStats, fontOf, headingsOf, MARGINS, PAPERS, marginOf, paperColorOf, paperOf, tocMarkdown, type PageSetup } from "./pageSetup";
import {
  Field,
  MenuItem,
  Section,
  TBtn,
  PIVOT_PANEL_EVENT,
  TMenu,
  Toolbar,
  ZoomMenu,
  useEditorRun,
  useEditorStatus,
  usePanel,
  CollapseBtn,
  PaperColors,
  type StyleLib,
  ImageMenuItems,
  type ParaStyle,
} from "./DocChrome";

/**
 * Word 文件（外觀參考 Apple Pages）：上方工具列（View、Zoom、Insert、Table、Media），中間是一張張紙（`PaperEditor`），
 * 下方的樣式列（`DocStyleBar`）：編輯文字時是文字（Styles、Layout 面板），選了嵌入的表格是表格，
 * 沒在編輯時是紙張與 Document 面板（邊界、頁首頁尾、頁碼、拼字檢查）。沒有右邊的檢閱器。右下角是字數（點了看詳細統計）。
 * Word 與 Google 文件共有的功能：尋找與取代（Ctrl＋F／H）、大綱、分頁符號、目錄、特殊字元、日期、列印。
 */

const STYLES: ParaStyle[] = [
  { type: "h1", label: "Title", cls: "s-title" },
  { type: "h2", label: "Heading", cls: "s-h2" },
  { type: "h3", label: "Subheading", cls: "s-h3" },
  { type: "paragraph", label: "Body", cls: "s-body" },
  { type: "quote", label: "Quote", cls: "s-quote" },
  { type: "code", label: "Code", cls: "s-code" },
];


/** Insert → Special Characters（常用的符號） */
const SYMBOLS = ["©", "®", "™", "°", "±", "×", "÷", "≠", "≤", "≥", "≈", "∞", "√", "π", "µ", "Ω", "€", "£", "¥", "¢", "§", "¶", "†", "•", "…", "–", "—", "«", "»", "“", "”", "‘", "’", "←", "→", "↑", "↓", "↔", "✓", "✗", "★", "☆", "♥", "½", "¼", "¾", "²", "³"];

const PAGE_BREAK = '<div class="page-break"></div>';

/** 拼字檢查開著嗎（個人偏好，存在 localStorage） */
function useSpell(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem("banyan.word.spell") === "1";
    } catch {
      return false;
    }
  });
  return [
    on,
    (v) => {
      setOn(v);
      try {
        localStorage.setItem("banyan.word.spell", v ? "1" : "0");
      } catch {
        /* 記不住也沒關係 */
      }
    },
  ];
}

export function WordView(props: { docId?: string; value: string; onChange: (md: string) => void; page: PageSetup | undefined; onPage: (p: PageSetup) => void; styles?: StyleLib }) {
  const scope = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const st = useEditorStatus(scope);
  const run = useEditorRun(scope);
  const setup = props.page ?? DEFAULT_PAGE;
  const set = (patch: Partial<PageSetup>) => props.onPage({ ...setup, ...patch });
  // 選了嵌入的表格：樣式列是表格的（`EmbedTableBar`）
  const tablePicked = st.active && !!st.table;
  const [tablePop, setTablePop] = usePopup<TablePop>();
  // 浮動工具列的 Pivot、樞紐分析表的標題：打開樣式列的 Pivot 面板（欄位清單）
  useEffect(() => {
    const open = () => setTablePop("pivot");
    window.addEventListener(PIVOT_PANEL_EVENT, open);
    return () => window.removeEventListener(PIVOT_PANEL_EVENT, open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [outline, setOutline] = usePanel<"on">("word-outline", null);
  // 匯入（`docImport.ts`）：接在文件最後面，原本是空的就換掉；圖片存到 media/
  const importRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useFlash<string>(5000);
  const valueRef = useRef(props.value);
  valueRef.current = props.value;
  const importFile = async (f: File) => {
    setImporting(true);
    try {
      const md = await importWord(f.name, new Uint8Array(await f.arrayBuffer()), saveImported);
      if (!md.trim()) setImportNote(`There was no text in ${f.name}`);
      else {
        props.onChange(withImportedText(valueRef.current, md));
        setImportNote(`Imported ${f.name}`);
      }
    } catch (err) {
      console.error("Import failed", err);
      setImportNote(`Couldn't import ${f.name}: ${errorMessage(err)}`);
    } finally {
      setImporting(false);
    }
  };
  // 縮放：每份文件記住自己的（`docOps.ts`）；沒記過的打開時窄就符合寬度（下面）
  const [zoom, setZoom, zoomStored] = useDocZoom(props.docId);
  const [pages, setPages] = useState(1);
  const [at, setAt] = useState(1);
  const [find, setFind] = useState<{ replace: boolean; n: number } | null>(null);
  const openFind = (replace: boolean) => setFind((f) => ({ replace: replace || !!f?.replace, n: (f?.n ?? 0) + 1 }));
  const [stats, setStats] = useState(false);
  const [spell, setSpell] = useSpell();
  const words = useMemo(() => countWords(props.value), [props.value]);
  const heads = useMemo(() => headingsOf(props.value), [props.value]);
  const paper = paperOf(setup);
  const STEP = paper.h + GAP;
  // Ctrl＋滾輪縮放，游標下的那一點不動
  useWheelZoom(scroller, zoom, setZoom, () => scroller.current?.querySelector<HTMLElement>(".paper-zoom") ?? null);

  // 「第幾頁」：畫面中間是哪一頁
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => setAt(Math.max(1, Math.min(pages, Math.floor((el.scrollTop + el.clientHeight / 2 - 28) / (STEP * zoom)) + 1)));
    onScroll();
    el.addEventListener("scroll", onScroll);
    return () => el.removeEventListener("scroll", onScroll);
  }, [pages, zoom, STEP]);

  const fitZoom = () => {
    const el = scroller.current;
    return el ? clampZoom((el.clientWidth - 48) / paper.w) : zoom;
  };
  const fitWidth = () => setZoom(fitZoom());
  // 打開時視窗比一頁窄（而且沒記過縮放）：縮小到整頁寬度看得到（跟 Pages 的「符合寬度」一樣）
  useEffect(() => {
    const el = scroller.current;
    if (!zoomStored && el && el.clientWidth - 48 < paper.w) fitWidth();
    // 只在打開時做一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 打開、關掉大綱後版面變窄（寬）：紙比畫面寬就縮到符合寬度（只在切換大綱時；打開文件時照記住的縮放）
  const outlineSeen = useRef(outline);
  useEffect(() => {
    if (outlineSeen.current === outline) return;
    outlineSeen.current = outline;
    const raf = requestAnimationFrame(() => {
      const el = scroller.current;
      if (el && el.clientWidth - 48 < paper.w * zoom) fitWidth();
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outline]);

  // 共同操作（`docOps.ts`）：Ctrl＋F 尋找、Ctrl＋H 取代、縮放，由 Dock 統一接、只給焦點所在的文件
  useDocCommands({
    find: () => openFind(false),
    replace: () => openFind(true),
    zoomIn: () => setZoom(zoomStep(zoom, 1)),
    zoomOut: () => setZoom(zoomStep(zoom, -1)),
    zoomReset: () => setZoom(1),
    zoomFit: fitWidth,
  });

  /** 在游標處打字（編輯中）或在後面加一段（沒在編輯） */
  const insertText = (text: string) => {
    if (st.active && st.editing) document.execCommand("insertText", false, text);
    else run((c) => c.insertMarkdown(text));
  };
  const today = () => new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

  /** 大綱：點了捲到第 i 個標題 */
  const jump = (i: number) => {
    const hs = scope.current?.querySelectorAll<HTMLElement>(".paper-flow .content h1, .paper-flow .content h2, .paper-flow .content h3");
    hs?.[i]?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  const s = stats ? docStats(props.value) : null;

  return (
    <div className="office word-office" ref={scope}>
      <Toolbar>
        <TMenu icon={<ListIcon />} label="View" title="Outline, find and replace">
          {(close) => (
            <>
              <MenuItem label="Document Outline" current={outline === "on"} onClick={() => (close(), setOutline(outline ? null : "on"))} />
              <MenuItem label="Find & Replace" hint="Ctrl+F" onClick={() => (close(), openFind(false))} />
            </>
          )}
        </TMenu>
        <ZoomMenu percent={zoom} pick={setZoom} step={(d) => setZoom(zoomStep(zoom, d))} fit={{ label: "Fit Width", on: Math.abs(zoom - fitZoom()) < 0.005, run: fitWidth }} />
        <span className="dc-sep" />
        <TMenu icon={<PlusIcon />} label="Insert" title="Insert a page break, contents, a line, a link or a date">
          {(close) => (
            <>
              <MenuItem label="Page Break" onClick={() => (close(), run((c) => c.insertMarkdown(PAGE_BREAK)))} />
              <MenuItem
                label="Table of Contents"
                onClick={() => {
                  close();
                  const toc = tocMarkdown(props.value);
                  run((c) => c.insertMarkdown(toc || "**Contents**\n\nAdd headings (Title, Heading, Subheading) to build the contents."));
                }}
              />
              <MenuItem icon={<RuleIcon />} label="Horizontal Line" onClick={() => (close(), run((c) => c.insert("hr")))} />
              <div className="popover-sep" />
              <MenuItem icon={<LinkIcon />} label="Link" hint="Ctrl+K" onClick={() => (close(), run((c) => c.mark("link")))} />
              <MenuItem icon={<CalendarIcon />} label="Date" hint={today()} onClick={() => (close(), insertText(today()))} />
            </>
          )}
        </TMenu>
        <TMenu icon={<span className="dc-omega">Ω</span>} label="Symbol" title="Insert a special character">
          {(close) => (
            <div className="dc-symbols">
              {SYMBOLS.map((c) => (
                <button key={c} title={`Insert ${c}`} onClick={() => (close(), insertText(c))}>
                  {c}
                </button>
              ))}
            </div>
          )}
        </TMenu>
        <TMenu icon={<TableIcon />} label="Table" title="Insert a table, or a table or chart from Excel">
          {(close) => (
            <>
              <MenuItem icon={<TableIcon />} label="New Table" onClick={() => (close(), run((c) => c.insert("table")))} />
              <MenuItem icon={<TableIcon />} label="New Advanced Table" onClick={() => (close(), run((c) => c.insert("advtable")))} />
              <MenuItem icon={<ChartIcon />} label="From Excel…" onClick={() => (close(), run((c) => c.insertSheet()))} />
            </>
          )}
        </TMenu>
        <TMenu icon={<ImageIcon />} label="Media" title="Insert a picture or a video">
          {(close) => (
            <>
              <ImageMenuItems close={close} onImage={(tab) => run((c) => c.insertImage(tab))} />
              <div className="popover-sep" />
              <MenuItem icon={<VideoIcon />} label="Video…" onClick={() => (close(), run((c) => c.insert("video")))} />
            </>
          )}
        </TMenu>
        <TBtn
          icon={<ImportIcon />}
          label={importing ? "Importing…" : "Import"}
          title="Add a document's text at the end: Word (.docx, .doc), OpenDocument (.odt), RTF, web page (.html), Markdown or plain text"
          disabled={importing}
          onClick={() => importRef.current?.click()}
        />
        <input
          ref={importRef}
          type="file"
          accept={WORD_IMPORT}
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void importFile(f);
          }}
        />
      </Toolbar>
      {importNote && (
        <div className="dp-note" role="status">
          {importNote}
        </div>
      )}
      <div className="dc-main">
        {outline && (
          <nav className="dc-outline editor-ui" aria-label="Document outline">
            <div className="dc-side-head">
              <h4>Outline</h4>
              <CollapseBtn side="left" title="Hide the outline" onClick={() => setOutline(null)} />
            </div>
            {heads.length ? (
              heads.map((h, i) => (
                <button key={i} className={`l${h.level}`} title={h.text} onClick={() => jump(i)}>
                  {h.text}
                </button>
              ))
            ) : (
              <p className="dc-empty">Headings you add appear here.</p>
            )}
          </nav>
        )}
        <div className="dc-doc">
          <div className="office-scroll" ref={scroller}>
            <PaperEditor
              value={props.value}
              onChange={props.onChange}
              setup={setup}
              zoom={zoom}
              onPages={setPages}
              formatBar={false}
              spellCheck={spell}
              historyKey={props.docId && docHistoryKey(props.docId, "text")}
            />
          </div>
          {find && (
            <DocFind
              focus={find.n}
              root={() => scope.current?.querySelector<HTMLElement>(".paper-flow") ?? null}
              source={props.value}
              onReplace={props.onChange}
              replace={find.replace}
              onClose={() => setFind(null)}
            />
          )}
          {/* 下方的樣式列（像 Sketch）：編輯文字時是文字的樣式，選了表格是表格，沒在編輯時是紙張與 Document */}
          <DocStyleBar label={tablePicked ? "Table style" : showTextBar(st) ? "Text style" : "Page setup"}>
            {tablePicked ? (
              <EmbedTableBar st={st} run={run} open={tablePop} setOpen={setTablePop} />
            ) : showTextBar(st) ? (
              <TextBar st={st} run={run} styles={STYLES} lib={props.styles} checklist code shading baseSize={setup.size} />
            ) : (
              <PageBar setup={setup} set={set} spell={spell} setSpell={setSpell} />
            )}
          </DocStyleBar>
          <div className="dc-count" aria-live="polite">
            <button onClick={() => setStats((v) => !v)} title="Word count details">
              {words.toLocaleString("en-US")} {words === 1 ? "word" : "words"}
            </button>{" "}
            · Page {Math.min(at, pages)} of {pages}
          </div>
          {s && (
            <div className="dc-stats" role="dialog" aria-label="Word count" onClick={() => setStats(false)}>
              <div>
                <span>Words</span>
                <b>{s.words.toLocaleString("en-US")}</b>
              </div>
              <div>
                <span>Characters</span>
                <b>{s.chars.toLocaleString("en-US")}</b>
              </div>
              <div>
                <span>Characters (no spaces)</span>
                <b>{s.charsNoSpace.toLocaleString("en-US")}</b>
              </div>
              <div>
                <span>Paragraphs</span>
                <b>{s.paragraphs.toLocaleString("en-US")}</b>
              </div>
              <div>
                <span>Pages</span>
                <b>{pages}</b>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** 沒在編輯文字時的樣式列：紙張大小、方向、邊界、頁面顏色，最後是 Document 面板（邊界的數字、頁首頁尾、頁碼、內文、拼字檢查） */
function PageBar(props: { setup: PageSetup; set: (p: Partial<PageSetup>) => void; spell: boolean; setSpell: (v: boolean) => void }) {
  const { setup, set, spell, setSpell } = props;
  const [open, setOpen] = usePopup<"paper" | "margin" | "color" | "document">();
  const m = marginOf(setup);
  const close = () => setOpen(null);
  const paper = PAPERS.find((p) => p.id === (setup.paper ?? "a4")) ?? PAPERS[0];
  const margin = MARGINS.find((x) => x.id === setup.margin);
  return (
    <>
      <BarPop id="paper" open={open} setOpen={setOpen} title="Paper size" wide list icon={<span className="mmb-text">{paper.label}</span>}>
        {PAPERS.map((p) => (
          <BarItem key={p.id} label={p.label} hint={p.hint} on={p.id === paper.id} onClick={() => (close(), set({ paper: p.id === "a4" ? undefined : p.id }))} />
        ))}
      </BarPop>
      <div className="mmb-group">
        <BarBtn title="Portrait" on={!setup.landscape} wide onClick={() => set({ landscape: undefined })}>
          <span className="mmb-orient" />
        </BarBtn>
        <BarBtn title="Landscape" on={!!setup.landscape} wide onClick={() => set({ landscape: true })}>
          <span className="mmb-orient land" />
        </BarBtn>
      </div>
      <BarPop id="margin" open={open} setOpen={setOpen} title="Margins" wide list icon={<span className="mmb-text">{margin ? `${margin.label} margins` : "Margins"}</span>}>
        {MARGINS.map((x) => (
          <BarItem key={x.id} label={x.label} hint={x.hint} on={x.id === setup.margin} onClick={() => (close(), set({ margin: x.id }))} />
        ))}
      </BarPop>
      <BarSep />
      <BarPop id="color" open={open} setOpen={setOpen} title="Page color" icon={<span className="mmb-dot" style={{ background: paperColorOf(setup.color) }} />}>
        <PaperColors value={setup.color} onPick={(c) => (close(), set({ color: c === "white" || c === "#ffffff" ? undefined : c }))} />
      </BarPop>
      <BarSep />
      <BarPop id="document" open={open} setOpen={setOpen} panel wide title="Document" icon={<><DocIcon /><span className="mmb-text bar-opt1">Document</span></>}>
        <Section title="Document Margins">
          <div className="dc-margins">
            <span>Top {(m.tb / 96).toFixed(2)} in</span>
            <span>Bottom {(m.tb / 96).toFixed(2)} in</span>
            <span>Left {(m.lr / 96).toFixed(2)} in</span>
            <span>Right {(m.lr / 96).toFixed(2)} in</span>
          </div>
        </Section>
        <Section title="Header & Footer">
          <TextSetting label="Header" value={setup.header ?? ""} onSet={(v) => set({ header: v || undefined })} />
          <TextSetting label="Footer" value={setup.footer ?? ""} onSet={(v) => set({ footer: v || undefined })} />
          <label className="dc-check">
            <input type="checkbox" checked={setup.numbers !== false} onChange={(e) => set({ numbers: e.target.checked ? undefined : false })} /> Page numbers
          </label>
          <p className="dc-note">Type {"{page}"} or {"{pages}"} for the page number and page count.</p>
        </Section>
        {(setup.font !== DEFAULT_PAGE.font || setup.size !== DEFAULT_PAGE.size || setup.spacing !== DEFAULT_PAGE.spacing) && (
          <Section title="Body Text">
            <p className="dc-note">
              This document uses {fontOf(setup).label}, {setup.size} pt, {setup.spacing} line spacing for body text. Change fonts and sizes on the text style bar instead.
            </p>
            <button className="dp-btn" onClick={() => set({ font: DEFAULT_PAGE.font, size: DEFAULT_PAGE.size, spacing: DEFAULT_PAGE.spacing })}>
              Reset Body Text
            </button>
          </Section>
        )}
        <Section title="Proofing">
          <label className="dc-check" style={{ marginTop: 0 }}>
            <input type="checkbox" checked={spell} onChange={(e) => setSpell(e.target.checked)} /> Check spelling while typing
          </label>
        </Section>
      </BarPop>
    </>
  );
}

/** Document 面板裡的一行文字設定：離開或 Enter 才存 */
function TextSetting(props: { label: string; value: string; onSet: (v: string) => void }) {
  return (
    <Field label={props.label}>
      <input
        className="dc-input"
        key={props.value}
        defaultValue={props.value}
        placeholder="None"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => e.target.value.trim() !== props.value && props.onSet(e.target.value.trim())}
      />
    </Field>
  );
}
