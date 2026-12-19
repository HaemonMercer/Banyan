// 文獻引用的選單（設計圖 99、99b）：打「[@」搜尋插入、點引用改頁碼和前綴、參考文獻的小工具。
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { akaHit, allNames, asciiFold, authorsText, byline, fieldText, findDup, kindOf, leadOf, TYPE_NAMES, yearOf, type Csl } from "../../refs/csl";
import { detectIdent, lookup, NotFound } from "../../refs/lookup";
import * as R from "../../store/refs";
import { useApp, useSnapshot } from "../../ui/app-state";
import { Icon } from "../../ui/Icon";
import { useFetcher } from "../../ui/refs/io";
import type { CiteStyle } from "../../refs/cite/engine";
import { cardOf, cleanPage, cslOf, isOurs, itemOf, keyOf, type Item } from "./cite";

export interface Spot {
  x: number;
  y: number;
  top: number;
}

/** 跟著紙上的位置；下面放不下往上開，右邊放不下往左移 */
function Pop({ at, className, children, onPointerDown }: { at: Spot; className: string; children: ReactNode; onPointerDown?(e: React.PointerEvent): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  const [left, setLeft] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!up && r.bottom > window.innerHeight - 80 && r.top > r.height + 80) setUp(true);
    const z = Number(getComputedStyle(el).getPropertyValue("--z")) || 1;
    // 全螢幕：不能超過捲動的範圍（右邊可能有註解）
    const edge = el.closest(".wd-scroll")?.getBoundingClientRect().right ?? window.innerWidth;
    const over = r.right + left * z - (edge - 12);
    const now = Math.max(0, over / z);
    if (Math.abs(now - left) > 1) setLeft(now);
  });
  return (
    <div ref={ref} className={`menu wd-slash wd-cite-pop ${className}${up ? " up" : ""}`} style={{ left: at.x - left, top: up ? at.top : at.y }} onPointerDown={(e) => (e.stopPropagation(), onPointerDown?.(e))} onMouseDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}

const fold = (s: string) => asciiFold(s).toLowerCase();
const words = (c: Csl) => fold([...allNames(c), ...(["author", "editor", "translator"] as const).map((k) => fieldText(c, k)), yearOf(c), c["container-title"], c.publisher, c["citation-key"]].filter(Boolean).join(" "));

interface Row {
  key: string;
  csl: Csl;
  item: Item;
  cited: boolean;
  /** 靠其他名字對上的，寫「又名 …」 */
  aka?: string;
}
/** 搜尋的結果：先列這份檔案引用過的，再列最近加入的 */
function useRows(q: string, cited: Item[], skip: Set<string>): Row[] {
  const snap = useSnapshot(useApp().store);
  const all = useMemo(() => {
    const refs = R.refIds(snap).map((id) => snap.cards[id]).sort((a, b) => b.createdAt - a.createdAt);
    const seen = new Map<string, Item>();
    for (const x of cited) if (!seen.has(keyOf(x))) seen.set(keyOf(x), { id: x.id, uris: x.uris, itemData: x.itemData });
    const used = [...seen].map(([key, item]): Row & { card: string | null } => ({ key, item, csl: cslOf(item), cited: true, card: cardOf(item, refs) }));
    const had = new Set(used.map((u) => u.card));
    return [...used, ...refs.filter((c) => !had.has(c.id)).map((c): Row => ({ key: itemOf(c.id, c.ref!).uris![0], item: itemOf(c.id, c.ref!), csl: c.ref!, cited: false }))].map((r) => {
      // 檔案裡不存引用鍵、譯名和別名：從文獻庫的卡片補
      const card = snap.cards[(r as { card?: string | null }).card ?? String(r.item.id)]?.ref;
      const full: Csl = { ...r.csl, titles: card?.titles ?? r.csl.titles, "citation-key": r.csl["citation-key"] ?? card?.["citation-key"] };
      return { ...r, full, words: words(full) };
    });
  }, [snap, cited]);
  const parts = fold(q).split(/[\s,，、]+/).filter(Boolean);
  return all.filter((r) => !skip.has(r.key) && parts.every((p) => r.words.includes(p))).slice(0, 30).map((r) => ({ ...r, aka: akaHit(r.full, q) }));
}

type Found = { state: "idle" } | { state: "busy" } | { state: "found"; csl: Csl } | { state: "error"; msg: string };

/** 搜尋文獻、貼識別碼查詢；鍵盤和畫面都在這裡 */
function Finder({ q, cited, chosen, onPick, onTab, onBack, onClose }: { q: string; cited: Item[]; chosen: Row[]; onPick(x: Row | null): void; onTab?(x: Row): void; onBack?(): boolean; onClose(): void }) {
  const { store } = useApp();
  const get = useFetcher();
  const rows = useRows(q, cited, useMemo(() => new Set(chosen.map((c) => c.key)), [chosen]));
  const ident = detectIdent(q);
  const [cur, setCur] = useState(0);
  const [found, setFound] = useState<Found>({ state: "idle" });
  const asked = useRef("");
  useEffect(() => (setCur(0), setFound({ state: "idle" })), [q, chosen.length]);
  const n = rows.length + (ident ? 1 : 0);
  const at = Math.min(cur, n - 1);

  const search = async () => {
    if (!ident) return;
    asked.current = q;
    setFound({ state: "busy" });
    const tell = (f: Found) => asked.current === q && setFound(f);
    try {
      tell({ state: "found", csl: await lookup(ident, get) });
    } catch (e) {
      tell({ state: "error", msg: e instanceof NotFound || !(e instanceof Error) ? "查不到這個編號" : e.message });
    }
  };
  useEffect(() => () => void (asked.current = ""), [q]);
  /** 查到的加入文獻庫；已經有同一篇就用那一篇 */
  const take = () => {
    if (found.state !== "found") return;
    const snap = store.getSnapshot();
    const ids = R.refIds(snap);
    const dup = findDup(found.csl, ids, (id) => snap.cards[id]?.ref);
    const id = dup ? ids[dup.at] : R.addRefs(store, [{ csl: found.csl }])[0];
    if (!id) return;
    const csl = dup ? snap.cards[id].ref! : found.csl;
    const item = itemOf(id, csl);
    onPick({ key: keyOf(item), item, csl, cited: false });
  };
  const enter = (i: number) => (found.state === "found" ? take() : i < rows.length && rows[i] ? onPick(rows[i]) : ident ? void search() : chosen.length && !q ? onPick(null) : undefined);

  const ref = useRef<(e: KeyboardEvent) => boolean>(() => false);
  ref.current = (e) => {
    if (e.key === "Escape") onClose();
    // 選好幾篇、沒有再打字：↵ 直接插入選好的
    else if (e.key === "Enter") chosen.length && !q && found.state === "idle" ? onPick(null) : enter(at);
    else if (e.key === "Tab") found.state !== "found" && rows[at] && onTab?.(rows[at]);
    else if (e.key === "ArrowDown") n && setCur((at + 1) % n);
    else if (e.key === "ArrowUp") n && setCur((at + n - 1) % n);
    else if (e.key === "Backspace" && !q && onBack) return onBack();
    else return false;
    return true;
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || !ref.current(e)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const m = list.current;
    const b = m?.querySelector<HTMLElement>(".active");
    if (m && b) m.scrollTop = Math.min(b.offsetTop - m.offsetTop - 4, Math.max(m.scrollTop, b.offsetTop - m.offsetTop + b.offsetHeight + 4 - m.clientHeight));
  }, [at]);

  if (found.state === "found")
    return (
      <div className="wc-found">
        <small>查到的書目</small>
        <b>{found.csl.title || "（沒有標題）"}</b>
        <span>{[byline(found.csl), [found.csl.volume, found.csl.issue && `（${found.csl.issue}）`].filter(Boolean).join(""), found.csl.page].filter(Boolean).join("・")}</span>
        <small>{TYPE_NAMES[kindOf(found.csl)]}</small>
        <button className="active" onClick={take}>
          <span className="ctx-label">加入文獻庫並插入</span>
          <kbd>↵</kbd>
        </button>
      </div>
    );
  return (
    <>
      <div className="wc-list" ref={list} role="menu">
        {rows.map((r, i) => (
          <div key={r.key}>
            {(i === 0 || r.cited !== rows[i - 1].cited) && <div className="wc-label">{r.cited ? "這份檔案引用過" : "文獻庫"}</div>}
            <RefRow r={r} on={i === at} onEnter={() => setCur(i)} onClick={() => onPick(r)} />
          </div>
        ))}
        {!n && <div className="wc-none">{q ? "找不到" : "文獻庫還沒有文獻"}</div>}
      </div>
      <button className={`wc-row wc-ask${ident && at === rows.length ? " active" : ""}`} disabled={!ident || found.state === "busy"} onPointerEnter={() => ident && setCur(rows.length)} onClick={() => void search()}>
        <Icon name="search" size={16} />
        <span>
          <b>查詢並加入文獻庫</b>
          <small className={found.state === "error" ? "bad" : ""}>{found.state === "busy" ? "查詢中…" : found.state === "error" ? `${found.msg}，可以到文獻庫手動新增` : "貼上 DOI、ISBN、arXiv 編號或網址"}</small>
        </span>
      </button>
    </>
  );
}
const RefRow = ({ r, on, onEnter, onClick }: { r: Row; on: boolean; onEnter(): void; onClick(): void }) => (
  <button role="menuitem" className={`wc-row${on ? " active" : ""}`} onPointerEnter={onEnter} onClick={onClick}>
    <Icon name="ref" size={16} />
    <span>
      <b>{r.csl.title || "（沒有標題）"}</b>
      <small>{[r.aka && `又名 ${r.aka}`, byline(r.csl) || TYPE_NAMES[kindOf(r.csl)]].filter(Boolean).join("・")}</small>
    </span>
  </button>
);

const chip = (c: Csl) => [authorsText(leadOf(c)) || c.title, yearOf(c)].filter(Boolean).join("，");

/** 打「[@」：搜尋、插入 */
export function CitePicker({ at, q, cited, onInsert, onClear, onClose }: { at: Spot; q: string; cited: Item[]; onInsert(l: Item[]): void; onClear(): void; onClose(): void }) {
  const [chosen, setChosen] = useState<Row[]>([]);
  return (
    <Pop at={at} className="wc-pick" onPointerDown={(e) => e.preventDefault()}>
      {chosen.length > 0 && (
        <div className="wc-chips">
          {chosen.map((c) => (
            <button key={c.key} title="拿掉" onClick={() => setChosen(chosen.filter((x) => x !== c))}>{chip(c.csl)}</button>
          ))}
        </div>
      )}
      <Finder
        q={q}
        cited={cited}
        chosen={chosen}
        onPick={(r) => onInsert([...chosen, ...(r ? [r] : [])].map((x) => x.item))}
        onTab={(r) => (setChosen([...chosen, r]), onClear())}
        onBack={() => chosen.length > 0 && (setChosen(chosen.slice(0, -1)), true)}
        onClose={onClose}
      />
      <div className="wc-foot">
        {chosen.length ? (
          <>
            <span>↵ {q ? "插入" : `插入 ${chosen.length} 篇`}</span>
            <span>Tab 再加一篇</span>
            <span>⌫ 拿掉最後一篇</span>
          </>
        ) : (
          <>
            <span>↵ 插入</span>
            <span>Tab 加進去，繼續選</span>
            <span>Esc 關掉</span>
          </>
        )}
      </div>
    </Pop>
  );
}

/** 輸入框：組字中不送出 */
function Field({ label, value, hint, onChange }: { label: string; value: string; hint: string; onChange(v: string): void }) {
  const [text, setText] = useState(value);
  const mine = useRef(value);
  // 復原、或從別的地方改了
  useEffect(() => {
    if (value !== mine.current) setText(value);
    mine.current = value;
  }, [value]);
  const send = (v: string) => onChange((mine.current = v));
  return (
    <label className="wc-field">
      <span>{label}</span>
      <input
        value={text}
        placeholder={hint}
        onChange={(e) => {
          setText(e.target.value);
          if (!(e.nativeEvent as InputEvent).isComposing) send(e.target.value);
        }}
        onCompositionEnd={(e) => send(e.currentTarget.value)}
      />
    </label>
  );
}

/** 點引用：改這一個引用 */
export function CitePopover({ at, items, cited, style, onChange, onOpen, onRestyle, onClose }: { at: Spot; items: Item[]; cited: Item[]; /** null：檔案用的是別的格式，要先重排才能改 */ style: CiteStyle | null; onChange(l: Item[]): void; onOpen(cardId: string, key: string): void; onRestyle(): void; onClose(): void }) {
  const foreign = !style;
  const dated = style !== "ieee" && style !== "mla";
  const { store } = useApp();
  const snap = useSnapshot(store);
  const refs = useMemo(() => R.refIds(snap).map((id) => snap.cards[id]), [snap]);
  const [adding, setAdding] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => !root.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("pointerdown", down, true);
    if (adding === null) window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [onClose, adding === null]);
  const set = (i: number, c: Partial<Item>) => onChange(items.map((x, k) => (k === i ? (Object.fromEntries(Object.entries({ ...x, ...c }).filter(([, v]) => v !== "" && v !== undefined && v !== false)) as unknown as Item) : x)));
  const chosen = useMemo(() => items.map((x): Row => ({ key: keyOf(x), item: x, csl: cslOf(x), cited: true })), [items]);
  return (
    <Pop at={at} className="wc-edit">
      <div ref={root}>
        {foreign && (
          <div className="wc-foreign">
            <span>這份檔案用的是別的引用格式，選一種重排之後才能修改</span>
            <button className="wc-link" onClick={onRestyle}>重排</button>
          </div>
        )}
        {items.map((x, i) => {
          const c = cslOf(x);
          const card = cardOf(x, refs);
          const lack = [!leadOf(c)?.length && "作者", !yearOf(c) && "年份"].filter(Boolean);
          return (
            <section key={`${keyOf(x)}/${i}`}>
              <b className="wc-title">{c.title || "（沒有標題）"}</b>
              <small>{byline(c)}</small>
              {!foreign && (
                <div className="wc-line">
                  <Field label="頁碼" hint="例如 12-15" value={x.locator ?? ""} onChange={(v) => set(i, { locator: cleanPage(v), label: cleanPage(v) ? (x.label ?? "page") : undefined })} />
                  <Field label="前綴" hint="例如 參見" value={x.prefix ?? ""} onChange={(v) => set(i, { prefix: v })} />
                </div>
              )}
              {lack.length > 0 && (
                <div className="wc-line">
                  <small className="bad">
                    少了{lack.join("、")}，紙上{lack.map((l) => (l === "作者" ? "用標題代替" : dated ? "寫「無日期」" : "不會有年份")).join("、")}
                  </small>
                  {card && <button className="wc-link end" onClick={() => onOpen(card, keyOf(x))}>補上</button>}
                </div>
              )}
              <div className="wc-line">
                {/* IEEE 只有號碼；MLA 沒有年份，拿掉作者之後要有頁碼 */}
                {!foreign && style !== "ieee" && (style !== "mla" || !!x.locator) && (
                  <button className="wc-year" role="switch" aria-checked={!!x["suppress-author"]} onClick={() => set(i, { "suppress-author": !x["suppress-author"] })}>
                    {style === "mla" ? "只顯示頁碼" : "只顯示年份"}
                    <span className={`switch${x["suppress-author"] ? " on" : ""}`} />
                  </button>
                )}
                <span className="grow" />
                {card ? (
                  <button className="wc-link" onClick={() => onOpen(card, keyOf(x))}>打開文獻</button>
                ) : (
                  <>
                    <small className="bad">{isOurs(x) ? "已不在文獻庫" : "不在文獻庫，照樣能用"}</small>
                    <button className="wc-link" onClick={() => R.addRefs(store, [{ csl: c, ...(isOurs(x) && { merged: [String(x.id)] }) }])}>{isOurs(x) ? "加回文獻庫" : "加入文獻庫"}</button>
                  </>
                )}
                {!foreign && <button className="wc-cut" onClick={() => (onChange(items.filter((_, k) => k !== i)), items.length === 1 && onClose())}>移除</button>}
              </div>
            </section>
          );
        })}
        {foreign ? null : adding === null ? (
          <button className="wc-more" onClick={() => setAdding("")}>
            <Icon name="plus" size={14} />
            加一篇
          </button>
        ) : (
          <div className="wc-adding">
            <input autoFocus value={adding} placeholder="搜尋標題、作者、年份" onChange={(e) => setAdding(e.target.value)} />
            <Finder q={adding} cited={cited} chosen={chosen} onClose={() => setAdding(null)} onPick={(r) => (r && onChange([...items, r.item]), setAdding(null))} />
          </div>
        )}
      </div>
    </Pop>
  );
}

/** 選了參考文獻：自動產生｜變成一般文字 */
export const BibTools = ({ at, onFree }: { at: { x: number; y: number }; onFree(): void }) => (
  <div className="wd-slash wd-bib-tools" style={{ left: at.x, top: at.y }} onPointerDown={(e) => (e.preventDefault(), e.stopPropagation())} onMouseDown={(e) => e.stopPropagation()}>
    <span>自動產生</span>
    <i />
    <button onClick={onFree}>變成一般文字</button>
  </div>
);

/** 文獻庫的資料改過（設計圖 99c）：先問，不自動改 */
export const StaleNote = ({ n, full, onLater, onUpdate }: { n: number; full: boolean; onLater(): void; onUpdate(): void }) => (
  <div className={`wd-stale${full ? " full" : ""}`} role="status" onPointerDown={(e) => (e.preventDefault(), e.stopPropagation())} onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
    <span>{n} 篇文獻的資料改過，這份檔案還是舊的。</span>
    <button className="btn small" onClick={onLater}>先不要</button>
    <button className="btn small primary" onClick={onUpdate}>更新</button>
  </div>
);
