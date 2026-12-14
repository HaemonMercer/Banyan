// 屬性的顯示與編輯：表格、看板的卡片、卡片面板共用。
import { AttachClip } from "../refs/Attachments";
import { useLayoutEffect, useRef, useState } from "react";
import * as D from "../../store/dbActions";
import { DATE_FORMATS, dateProp, dateValue, dayOf, dayValue, endProp, FORMAT_NAMES, formatDay, isAuto, readOnlyProp, splitDate, timeOf, TYPE_NAMES, valueOf } from "../../store/database";
import { COLORS, type Card, type DatabaseItem, type PropDef, type PropOption, type PropType, type PropValue } from "../../store/model";
import { openUrl } from "../../editor/openUrl";
import { useApp, useSnapshot, type AppState } from "../app-state";
import { Icon, type IconName } from "../Icon";
import { Tip } from "../Menu";
import { move, Pop, Row, Sep, useReorder, type At } from "./Pop";
import { DatePicker } from "./DatePicker";
import { CalcView, describeCalc, FormulaEditor, NumFormatPage, RelationEditor, RelationSetup, RelationTags, RollupSetup } from "./linked";
import { computedCards, dbAt, effType, isComputed } from "../../store/compute";
import { isLoose } from "../../store/doc";

export const TYPE_ICONS: Record<PropType | "name", IconName> = {
  name: "card",
  text: "text",
  number: "hash",
  select: "single",
  multi: "list",
  date: "calendar",
  check: "checkbox",
  url: "link",
  created: "clock",
  updated: "clock",
  relation: "relation",
  rollup: "sigma",
  formula: "formula",
};

const TYPES: PropType[] = ["text", "number", "select", "multi", "date", "check", "url", "created", "updated", "relation", "rollup", "formula"];
/** 換類型可以換成的（關係、彙總要另外新增） */
const CHANGE_TO: PropType[] = ["text", "number", "select", "multi", "date", "check", "url", "created", "updated", "formula"];
/** 不能直接在格子裡改的 */
export const readOnlyType = (t: PropType) => isAuto(t) || t === "rollup";

const isWeb = (v: string) => /^https?:\/\//i.test(v);

export const Tag = ({ option }: { option: PropOption }) => <span className={`db-tag c-${option.color}`}>{option.name || "未命名"}</span>;

/** 一個屬性的值 */
export function ValueView({ p, card, max }: { p: PropDef; card: Card | undefined; max?: number }) {
  if (p.type === "rollup" || p.type === "formula") return <CalcView p={p} card={card} />;
  // 文獻的附件：迴紋針，點了打開主要附件（spec「文獻的附件」）
  if (p.ref === "attach") return <AttachClip card={card} />;
  const v = valueOf(card, p);
  if (p.type === "relation") return v === undefined ? null : <RelationTags p={p} ids={v as string[]} max={max} />;
  if (p.type === "check") return <span className={`db-check${v ? " on" : ""}`}>{v ? <Icon name="check" size={12} /> : null}</span>;
  if (v === undefined) return null;
  if (p.type === "select" || p.type === "multi") {
    const ids = Array.isArray(v) ? v : [v];
    return (
      <span className="db-tags">
        {ids.map((id) => {
          const o = p.options.find((x) => x.id === id);
          return o && <Tag key={o.id} option={o} />;
        })}
      </span>
    );
  }
  if (p.type === "date" || isAuto(p.type)) {
    const text = formatDay(String(v), p);
    return (
      <span className={`db-date${isAuto(p.type) ? " db-auto" : ""}`} title={text}>
        {text}
      </span>
    );
  }
  if (p.type === "url")
    return (
      <span className="db-url">
        <span>{String(v)}</span>
        {isWeb(String(v)) && (
          <Tip label="打開">
            <button className="db-mini" aria-label="打開網址" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => (e.stopPropagation(), openUrl(String(v)))}>
              <Icon name="expand" size={14} />
            </button>
          </Tip>
        )}
      </span>
    );
  return <span className="db-text">{String(v)}</span>;
}

/** 編輯完往哪裡走 */
export type Dir = "down" | "right" | null;

/** 一行輸入框：Enter 存並往下、Tab 往右、Esc 取消、點外面存 */
export function LineInput(p: { type?: "text" | "date"; value: string; placeholder?: string; className?: string; onDone(v: string | null, dir: Dir): void }) {
  const done = useRef(false);
  const finish = (v: string | null, dir: Dir) => {
    if (done.current) return;
    done.current = true;
    p.onDone(v, dir);
  };
  return (
    <input
      className={`db-input${p.className ? ` ${p.className}` : ""}`}
      type={p.type ?? "text"}
      autoFocus
      defaultValue={p.value}
      placeholder={p.placeholder}
      onFocus={(e) => p.type !== "date" && e.currentTarget.select()}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.currentTarget.value, null)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        const dir = e.key === "Enter" ? "down" : e.key === "Tab" ? "right" : null;
        if (e.key === "Escape") finish(null, null);
        else if (dir) {
          e.preventDefault();
          finish(e.currentTarget.value, dir);
        } else return;
        e.stopPropagation();
      }}
    />
  );
}

/** 把打的字變成這個屬性的值；不能用就是 null（維持原本的） */
export function parseValue(p: PropDef, text: string): PropValue | undefined | null {
  const t = text.trim();
  if (!t) return undefined;
  if (p.type === "number") return Number.isFinite(Number(t)) ? Number(t) : null;
  return t;
}

/** 目前格子的編輯畫面；不含核取方塊（點了直接切換） */
export function ValueEditor(p: { boardId: string; db: DatabaseItem; prop: PropDef; card: Card | undefined; onSet(v: PropValue | undefined): void; onDone(dir: Dir): void }) {
  const { prop } = p;
  const v = valueOf(p.card, prop);
  const ref = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<DOMRect | null>(null);
  useLayoutEffect(() => setAt(ref.current?.parentElement?.getBoundingClientRect() ?? null), []);
  if (prop.type === "date") return <DateEditor {...p} at={at} spanRef={ref} />;
  if (prop.type === "relation" || prop.type === "formula" || prop.type === "rollup")
    return (
      <span ref={ref} className="db-editing">
        <ValueView p={prop} card={p.card} />
        {at && prop.type !== "rollup" && (
          <Pop at={at} onClose={() => p.onDone(null)} className={prop.type === "formula" ? "fx-pop" : "db-options rel-pop"}>
            {prop.type === "relation" ? (
              <RelationEditor p={prop} value={(v as string[] | undefined) ?? []} onSet={p.onSet} onDone={p.onDone} />
            ) : (
              <FormulaEditor boardId={p.boardId} db={p.db} prop={prop} onDone={() => p.onDone(null)} />
            )}
          </Pop>
        )}
      </span>
    );
  if (prop.type === "select" || prop.type === "multi")
    return (
      <span ref={ref} className="db-editing">
        <ValueView p={prop} card={p.card} />
        {at && (
          <Pop at={at} onClose={() => p.onDone(null)} className="db-options">
            <OptionPicker {...p} value={v} />
          </Pop>
        )}
      </span>
    );
  if (prop.type === "check")
    return (
      <button
        className="db-check-edit"
        autoFocus
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => p.onSet(!v)}
        onBlur={() => p.onDone(null)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            p.onDone(e.key === "Enter" ? "down" : "right");
          } else if (e.key === "Escape") p.onDone(null);
          e.stopPropagation();
        }}
      >
        <ValueView p={prop} card={p.card} />
      </button>
    );
  return (
    <LineInput
      value={v === undefined ? "" : String(v)}
      onDone={(text, dir) => {
        const next = text === null ? null : parseValue(prop, text);
        if (next !== null) p.onSet(next);
        p.onDone(dir);
      }}
    />
  );
}

/** 日期：在格子下面打開日期選單；點外面時，打的字看得懂就填上 */
function DateEditor(p: { db: DatabaseItem; prop: PropDef; card: Card | undefined; at: DOMRect | null; spanRef: React.RefObject<HTMLSpanElement | null>; onSet(v: PropValue | undefined): void; onDone(dir: Dir): void }) {
  const { prop, db, card } = p;
  const value = dateValue(card, prop);
  const draft = useRef<string | null>(null);
  // 時間軸用到這個屬性時，把開始到結束連起來
  const tl = db.views.find((v) => v.kind === "timeline" && endProp(db, v) && (dateProp(db, v)?.id === prop.id || endProp(db, v)?.id === prop.id));
  const range: [string | undefined, string | undefined] | undefined = tl && [dayValue(card, dateProp(db, tl)), dayValue(card, endProp(db, tl))];
  return (
    <span ref={p.spanRef} className="db-editing">
      <ValueView p={prop} card={card} />
      {p.at && (
        <Pop
          at={p.at}
          className="dp-pop"
          onClose={() => {
            if (draft.current && draft.current !== value) p.onSet(draft.current);
            p.onDone(null);
          }}
        >
          <DatePicker
            value={value}
            fmt={prop}
            range={range}
            end
            time
            onDraft={(v) => (draft.current = v)}
            onCancel={() => p.onDone(null)}
            onPick={(v, dir) => {
              if (v !== value) p.onSet(v);
              p.onDone(dir);
            }}
          />
        </Pop>
      )}
    </span>
  );
}

/** 選選項：打字找，沒有就新增；拖曳排序；⋯ 改名、換顏色、刪除 */
export function OptionPicker(p: { boardId: string; db: DatabaseItem; prop: PropDef; value: PropValue | undefined; onSet(v: PropValue | undefined): void; onDone(dir: Dir): void }) {
  const app = useApp();
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<string | null>(null);
  const { prop, db, boardId } = p;
  const multi = prop.type === "multi";
  const picked = Array.isArray(p.value) ? p.value : typeof p.value === "string" ? [p.value] : [];
  const text = q.trim();
  const list = prop.options.filter((o) => o.name.toLowerCase().includes(text.toLowerCase()));
  const exact = prop.options.some((o) => o.name === text);
  const drag = useReorder("option", (from, to) => D.updateProp(app.store, boardId, db.id, prop.id, { options: move(prop.options, from, to) }));
  const pick = (id: string) => {
    if (multi) {
      p.onSet(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
      setQ("");
    } else {
      p.onSet(picked.includes(id) ? undefined : id);
      p.onDone(null);
    }
  };
  const add = () => pick(D.addOption(app.store, boardId, db.id, prop.id, text));
  const editing = prop.options.find((o) => o.id === edit);
  if (editing) return <OptionEditor boardId={boardId} db={db} prop={prop} option={editing} onBack={() => setEdit(null)} />;
  return (
    <>
      <input
        className="db-field"
        autoFocus
        value={q}
        placeholder="搜尋或新增"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Tab") {
            e.preventDefault();
            p.onDone("right");
          } else if (e.key === "Enter") {
            if (!text) p.onDone("down");
            else if (list.length) pick((list.find((o) => o.name === text) ?? list[0]).id);
            else add();
          }
        }}
      />
      <div className="db-list">
        {list.map((o) => {
          const i = prop.options.indexOf(o);
          return (
            <div key={o.id} className="db-opt" {...(text ? {} : drag(i))}>
              <Icon name="grip" size={14} className="db-grip" />
              <button className="db-opt-pick" onClick={() => pick(o.id)}>
                <Tag option={o} />
                {picked.includes(o.id) && <Icon name="check" size={16} className="db-row-on" />}
              </button>
              <button className="db-mini" aria-label="編輯選項" onClick={() => setEdit(o.id)}>
                <Icon name="more" size={16} />
              </button>
            </div>
          );
        })}
        {text && !exact && <Row icon="plus" label={text} onClick={add} />}
      </div>
    </>
  );
}

export async function confirmRemoveOption(app: AppState, boardId: string, db: DatabaseItem, prop: PropDef, option: PropOption) {
  const n = D.usageOf(app.store, prop.id, option.id);
  const ok = !n || (await app.confirm({ title: `刪除「${option.name || "未命名"}」？`, body: `${n} 張卡片選了它，會變成沒有填。`, confirmLabel: "刪除", danger: true }));
  if (ok) D.removeOption(app.store, boardId, db.id, prop.id, option.id);
}

export function ColorGrid({ value, onPick }: { value: PropOption["color"]; onPick(c: PropOption["color"]): void }) {
  return (
    <div className="color-grid">
      {COLORS.map((c) => (
        <button key={c} aria-label={c} className={`swatch big c-${c}${c === value ? " on" : ""}`} onClick={() => onPick(c)} />
      ))}
    </div>
  );
}

export function OptionEditor({ boardId, db, prop, option, onBack }: { boardId: string; db: DatabaseItem; prop: PropDef; option: PropOption; onBack(): void }) {
  const app = useApp();
  const patch = (v: Partial<PropOption>) => D.updateProp(app.store, boardId, db.id, prop.id, { options: prop.options.map((o) => (o.id === option.id ? { ...o, ...v } : o)) });
  return (
    <>
      <LineInput
        className="db-field"
        value={option.name}
        onDone={(v, dir) => {
          if (v !== null && v.trim() && v.trim() !== option.name) patch({ name: v.trim() });
          if (dir) onBack();
        }}
      />
      <ColorGrid value={option.color} onPick={(color) => patch({ color })} />
      <Sep />
      <Row
        icon="trash"
        label="刪除"
        danger
        onClick={() => {
          onBack();
          void confirmRemoveOption(app, boardId, db, prop, option);
        }}
      />
    </>
  );
}

/** 屬性選單裡的「編輯選項」（設計圖 66）：改名、拖曳排序、⋯ 換色與刪除、新增，右邊是幾張卡片用了它 */
function OptionsPage({ boardId, db, prop, onBack }: { boardId: string; db: DatabaseItem; prop: PropDef; onBack(): void }) {
  const app = useApp();
  const { store } = app;
  const ro = store.readOnly;
  const [rename, setRename] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [more, setMore] = useState<{ id: string; at: DOMRect } | null>(null);
  const drag = useReorder("option", (from, to) => D.updateProp(store, boardId, db.id, prop.id, { options: move(prop.options, from, to) }));
  const patch = (id: string, v: Partial<PropOption>) => D.updateProp(store, boardId, db.id, prop.id, { options: prop.options.map((o) => (o.id === id ? { ...o, ...v } : o)) });
  const target = prop.options.find((o) => o.id === more?.id);
  return (
    <div className="opt-page">
      <Row icon="chevL" label="編輯選項" onClick={onBack} />
      <div className="opt-list">
        {prop.options.map((o, i) => (
          <div key={o.id} className={`opt-item${more?.id === o.id ? " on" : ""}`} {...(ro || rename ? {} : drag(i))}>
            {!ro && <Icon name="grip" size={14} className="db-grip" />}
            {rename === o.id ? (
              <LineInput
                className="opt-name-input"
                value={o.name}
                onDone={(v) => {
                  if (v !== null && v.trim() && v.trim() !== o.name) patch(o.id, { name: v.trim() });
                  setRename(null);
                }}
              />
            ) : (
              <button className="opt-name" disabled={ro} onClick={() => setRename(o.id)}>
                <Tag option={o} />
              </button>
            )}
            <span className="opt-count">{D.usageOf(store, prop.id, o.id)}</span>
            {!ro && (
              <button className="db-mini opt-more" aria-label="顏色與刪除" onClick={(e) => setMore({ id: o.id, at: e.currentTarget.getBoundingClientRect() })}>
                <Icon name="more" size={16} />
              </button>
            )}
          </div>
        ))}
      </div>
      {!ro && (
        <>
          <Sep />
          {adding ? (
            <NewOption
              onAdd={(name) => D.addOption(store, boardId, db.id, prop.id, name)}
              onDone={() => setAdding(false)}
            />
          ) : (
            <Row icon="plus" label="新增選項" onClick={() => setAdding(true)} />
          )}
        </>
      )}
      {more && target && (
        <Pop at={more.at} onClose={() => setMore(null)} className="opt-pop">
          <div className="opt-pop-head">顏色</div>
          <ColorGrid value={target.color} onPick={(color) => patch(target.id, { color })} />
          <Sep />
          <Row
            icon="trash"
            label="刪除選項"
            danger
            onClick={() => {
              setMore(null);
              void confirmRemoveOption(app, boardId, db, prop, target);
            }}
          />
        </Pop>
      )}
    </div>
  );
}

/** 新增選項的輸入框：Enter 新增後清空可以繼續打；Esc 或點外面結束（打了字的先加進去） */
function NewOption({ onAdd, onDone }: { onAdd(name: string): void; onDone(): void }) {
  const [v, setV] = useState("");
  return (
    <input
      className="db-field"
      autoFocus
      value={v}
      placeholder="選項名稱"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        if (v.trim()) onAdd(v.trim());
        onDone();
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") {
          e.preventDefault();
          if (v.trim()) onAdd(v.trim());
          setV("");
        } else if (e.key === "Escape") {
          e.stopPropagation();
          setV("");
          onDone();
        }
      }}
    />
  );
}

/** 新增屬性：打名稱、選類型 */
export function AddProp({ boardId, db, onDone }: { boardId: string; db: DatabaseItem; onDone(): void }) {
  const { store } = useApp();
  const [name, setName] = useState("");
  const [step, setStep] = useState<"relation" | "rollup" | "formula" | null>(null);
  const add = (t: PropType) => {
    if (t === "relation" || t === "rollup" || t === "formula") return setStep(t);
    D.addProp(store, boardId, db.id, name.trim() || TYPE_NAMES[t], t);
    onDone();
  };
  if (step === "relation") return <RelationSetup boardId={boardId} db={db} name={name} onBack={() => setStep(null)} onDone={onDone} />;
  if (step === "rollup") return <RollupSetup boardId={boardId} db={db} name={name} onBack={() => setStep(null)} onDone={onDone} />;
  if (step === "formula") return <FormulaEditor boardId={boardId} db={db} name={name} onDone={onDone} />;
  return (
    <>
      <input
        className="db-field"
        autoFocus
        value={name}
        placeholder="名稱"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229 && add("text")}
      />
      {TYPES.map((t) => (
        <Row key={t} icon={TYPE_ICONS[t]} label={TYPE_NAMES[t]} onClick={() => add(t)} />
      ))}
    </>
  );
}

/** 屬性本身的選單：改名、換類型、刪除；表格多兩項排序 */
export function PropMenu({ boardId, db: opened, prop: openedProp, onSort, onDone }: { boardId: string; db: DatabaseItem; prop: PropDef; onSort?(dir: "asc" | "desc"): void; onDone(): void }) {
  const app = useApp();
  // 選單是打開時畫的，改了格式、名稱要看到新的，所以從最新的資料讀
  useSnapshot(app.store);
  const db = D.getDb(app.store, boardId, opened.id) ?? opened;
  const prop = db.props.find((x) => x.id === openedProp.id) ?? openedProp;
  const [types, setTypes] = useState(false);
  const [formats, setFormats] = useState(false);
  const [options, setOptions] = useState(false);
  const [page, setPage] = useState<"rollup" | "formula" | "numFormat" | null>(null);
  const locked = D.usedByView(app.store, boardId, db.id, prop.id);
  const snap = app.store.getSnapshot();
  const dated = prop.type === "date" || isAuto(prop.type) || (isComputed(prop) && effType(prop) === "date");
  const change = async (t: PropType) => {
    onDone();
    if (t === prop.type) return;
    const n = t === "formula" ? D.usageOf(app.store, prop.id) : D.lossOf(app.store, prop, t);
    const body =
      t === "formula" ? `${n} 張卡片填的值不會留下，改成用公式算。` : isComputed(prop) ? "目前算出來的值會留下來，變成可以直接改的值。" : `${n} 張卡片填的值沒辦法轉換，會被刪掉。`;
    const ok = (!n && !isComputed(prop)) || (await app.confirm({ title: `換成「${TYPE_NAMES[t]}」？`, body, confirmLabel: "換類型", danger: n > 0 }));
    if (!ok) return;
    if (prop.type === "relation" && prop.twin) D.setTwoWay(app.store, boardId, db.id, prop.id, false);
    D.setPropType(app.store, boardId, db.id, prop.id, t);
  };
  const remove = async () => {
    onDone();
    const n = isComputed(prop) ? 0 : D.usageOf(app.store, prop.id);
    const ok = !n || (await app.confirm({ title: `刪除屬性「${prop.name}」？`, body: `${n} 張卡片填的值會一起刪除。`, confirmLabel: "刪除", danger: true }));
    if (!ok) return;
    const twin = D.twinOf(app.store, prop);
    const both = !!twin && (await app.confirm({ title: `也刪掉「${twin.db}」的「${twin.prop}」嗎？`, body: "只刪這邊的話，對面那一欄會留著，變成單向。", confirmLabel: "兩邊都刪", cancelLabel: "只刪這邊", must: true, danger: true }));
    D.removeProp(app.store, boardId, db.id, prop.id, both);
  };
  const toggleTwo = async () => {
    if (prop.twin) {
      const twin = D.twinOf(app.store, prop);
      onDone();
      const ok = await app.confirm({ title: `不在「${twin?.db ?? ""}」顯示？`, body: `「${twin?.db ?? ""}」的「${twin?.prop ?? ""}」那一欄會刪掉。`, confirmLabel: "關掉", danger: true });
      if (ok) D.setTwoWay(app.store, boardId, db.id, prop.id, false);
    } else D.setTwoWay(app.store, boardId, db.id, prop.id, true);
  };
  if (page === "rollup") return <RollupSetup boardId={boardId} db={db} prop={prop} onBack={() => setPage(null)} onDone={onDone} />;
  if (page === "formula") return <FormulaEditor boardId={boardId} db={db} prop={prop} onDone={onDone} />;
  if (page === "numFormat") return <NumFormatPage p={prop} onSet={(numFormat) => D.updateProp(app.store, boardId, db.id, prop.id, { numFormat })} onBack={() => setPage(null)} />;
  if (types)
    return (
      <>
        {CHANGE_TO.map((t) => (
          <Row key={t} icon={TYPE_ICONS[t]} label={TYPE_NAMES[t]} on={t === prop.type} onClick={() => void change(t)} />
        ))}
      </>
    );
  // 文獻庫的類型、收藏集：選項是固定的（類型）或另外管理的（收藏集）
  const choice = (prop.type === "select" || prop.type === "multi") && !prop.ref && prop.id !== "ref-coll";
  const target = prop.type === "relation" ? dbAt(snap, prop.target) : null;
  const self = prop.type === "relation" && prop.target?.dbId === (db.source?.dbId ?? db.id);
  const numeric = isComputed(prop) && effType(prop) === "number" && !(prop.rollup?.fn === "optPct" || prop.rollup?.fn === "checkedPct");
  const broken = prop.type === "rollup" && !!Object.values(computedCards(snap, { boardId: db.source?.boardId ?? boardId, dbId: db.source?.dbId ?? db.id })).find((c) => c.calc?.[prop.id]?.t === "err" && c.calc[prop.id].t === "err" && (c.calc[prop.id] as { v: string }).v === "設定已失效");
  if (options && choice) return <OptionsPage boardId={boardId} db={db} prop={prop} onBack={() => setOptions(false)} />;
  if (formats && dated) {
    // 預覽與例子用這一欄真的值（沒有就今天）；日小於等於 12 時改用 25 日，月/日/年和日/月/年才看得出差別
    const today = dayOf(Date.now());
    // 有時間的時候預覽也帶時間：這一欄有人填了時間就用那個值，沒有就用 14:00 示範
    const values = prop.type === "date" ? Object.values(app.store.getSnapshot().cards).map((c) => dateValue(c, prop)).filter((v): v is string => !!v) : [];
    const timed = values.find((v) => timeOf(splitDate(v)!.start));
    const withTime = prop.type === "date" || !!prop.showTime;
    const value = timed ?? (withTime ? `${values[0]?.slice(0, 10) ?? today}T14:00` : (values[0]?.slice(0, 10) ?? today));
    const day = value.slice(0, 10);
    const tail = withTime ? `T${timeOf(splitDate(value)!.start) ?? "14:00"}` : "";
    const sampleDay = Number(day.slice(8)) <= 12 ? `${day.slice(0, 8)}25` : day;
    const fmt = prop.dateFormat ?? "short";
    const sample = (f: (typeof DATE_FORMATS)[number]) => formatDay((f === "relative" ? day : sampleDay) + tail, { dateFormat: f, hour12: prop.hour12 });
    const set = (patch: Partial<PropDef>) => D.updateProp(app.store, boardId, db.id, prop.id, patch);
    return (
      <div className="fmt-menu">
        <Row icon="chevL" label="日期格式" onClick={() => setFormats(false)} />
        <div key={`${fmt}-${!!prop.weekday}-${!!prop.hour12}-${!!prop.showTime}`} className="fmt-preview">
          <small>預覽</small>
          <b>{formatDay(value, prop)}</b>
        </div>
        {DATE_FORMATS.map((f) => (
          <button key={f} className={`fmt-row${fmt === f ? " on" : ""}`} onClick={() => set({ dateFormat: f })}>
            <span className="fmt-check">{fmt === f && <Icon name="check" size={16} />}</span>
            <span className="db-row-label">{FORMAT_NAMES[f]}</span>
            <span className="db-row-note">{sample(f)}</span>
          </button>
        ))}
        <Sep />
        <button className="fmt-row" onClick={() => set({ weekday: !prop.weekday })}>
          <span className="fmt-check" />
          <span className="db-row-label">顯示星期</span>
          <span className={`db-switch${prop.weekday ? " on" : ""}`} />
        </button>
        {isAuto(prop.type) && (
          <button className="fmt-row" onClick={() => set({ showTime: !prop.showTime })}>
            <span className="fmt-check" />
            <span className="db-row-label">顯示時間</span>
            <span className={`db-switch${prop.showTime ? " on" : ""}`} />
          </button>
        )}
        {withTime && (
          <div className="fmt-row fmt-hour">
            <span className="fmt-check" />
            <span className="db-row-label">時間格式</span>
            <span className="fmt-seg">
              <button className={prop.hour12 ? "" : "on"} onClick={() => prop.hour12 && set({ hour12: false })}>
                24 小時
              </button>
              <button className={prop.hour12 ? "on" : ""} onClick={() => !prop.hour12 && set({ hour12: true })}>
                12 小時
              </button>
            </span>
          </div>
        )}
      </div>
    );
  }
  return (
    <>
      <LineInput
        className="db-field"
        value={prop.name}
        onDone={(v, dir) => {
          if (v?.trim() && v.trim() !== prop.name) D.updateProp(app.store, boardId, db.id, prop.id, { name: v.trim() });
          if (dir) onDone();
        }}
      />
      <Row icon={TYPE_ICONS[prop.type]} label="換類型" note={TYPE_NAMES[prop.type]} disabled={locked || !!prop.locked} onClick={() => setTypes(true)} />
      {choice && <Row icon="list" label="編輯選項" note={`${prop.options.length} 個`} onClick={() => setOptions(true)} />}
      {dated && <Row icon="calendar" label="日期格式" note={FORMAT_NAMES[prop.dateFormat ?? "short"]} onClick={() => setFormats(true)} />}
      {prop.type === "relation" && (
        <>
          <Row
            icon="database"
            label={target ? `連到：${target.title || "未命名資料庫"}` : "資料庫已刪除"}
            disabled={!target}
            onClick={() => {
              onDone();
              if (prop.target) (isLoose(prop.target.boardId) ? app.showDatabase(prop.target.dbId) : app.openDatabase(prop.target));
            }}
          />
          {target && !self && !app.store.readOnly && (
            <button className="fmt-row" onClick={() => void toggleTwo()}>
              <span className="db-row-label">在「{target.title || "未命名資料庫"}」也顯示</span>
              <span className={`db-switch${prop.twin ? " on" : ""}`} />
            </button>
          )}
        </>
      )}
      {prop.type === "rollup" && (
        <button className="db-row" onClick={() => setPage("rollup")}>
          <Icon name="sigma" size={16} />
          <span className="db-row-label">彙總設定</span>
          {broken && <span className="db-reddot" />}
        </button>
      )}
      {prop.type === "formula" && <Row icon="formula" label="編輯公式" onClick={() => setPage("formula")} />}
      {(numeric || prop.type === "formula") && <Row icon="hash" label="顯示格式" onClick={() => setPage("numFormat")} />}
      {onSort && prop.type !== "multi" && !(prop.type === "rollup" && prop.rollup?.fn === "show") && (
        <>
          <Sep />
          <Row icon="sort" label="由小到大" onClick={() => (onSort("asc"), onDone())} />
          <Row icon="sort" label="由大到小" onClick={() => (onSort("desc"), onDone())} />
        </>
      )}
      <Sep />
      {prop.locked ? (
        <div className="db-locked-note">文獻庫的內建屬性，不能刪除</div>
      ) : (
        <Row icon="trash" label="刪除屬性" danger disabled={locked} onClick={() => void remove()} />
      )}
    </>
  );
}

/** 卡片面板裡的屬性（設計圖 35b）：一個資料庫一組 */
export function CardProps({ cardId, onJump, hide }: { cardId: string; onJump(boardId: string, itemId: string): void; /** 不列的屬性（文獻面板自己畫的內建屬性） */ hide?: readonly string[] }) {
  const { store } = useApp();
  const snap = store.getSnapshot();
  const [edit, setEdit] = useState<string | null>(null);
  const [pop, setPop] = useState<{ at: At; db: string; prop?: string } | null>(null);
  const groups = D.databasesOf(store, cardId);
  if (!groups.length) return null;
  return (
    <div className="card-props">
      {groups.map(({ boardId, db, itemId }) => {
        const card = computedCards(snap, { boardId: db.source?.boardId ?? boardId, dbId: db.source?.dbId ?? db.id })[cardId];
        return (
        <section key={db.id}>
          <button className="card-props-name" onClick={() => onJump(boardId, itemId)}>
            {db.title || "未命名資料庫"}
            <Icon name="chevR" size={14} />
          </button>
          {db.props.filter((p) => !hide?.includes(p.id)).map((p) => {
            const set = (v: PropValue | undefined) => D.setValue(store, [cardId], p.id, v);
            return (
              <div key={p.id} className="card-prop">
                <button className="card-prop-name" onClick={(e) => setPop({ at: e.currentTarget.getBoundingClientRect(), db: db.id, prop: p.id })}>
                  <Icon name={TYPE_ICONS[p.type]} size={16} />
                  <span>{p.name}</span>
                </button>
                <div
                  className={`card-prop-value${readOnlyProp(p) ? " auto" : ""}`}
                  title={isComputed(p) ? describeCalc(db, p, snap) : undefined}
                  onClick={() => (p.type === "check" ? set(!valueOf(card, p)) : !readOnlyProp(p) && setEdit(p.id))}
                >
                  {edit === p.id ? <ValueEditor boardId={boardId} db={db} prop={p} card={card} onSet={set} onDone={() => setEdit(null)} /> : <ValueView p={p} card={card} />}
                </div>
              </div>
            );
          })}
          <Tip label="新增屬性">
            <button className="icon-btn" aria-label="新增屬性" onClick={(e) => setPop({ at: e.currentTarget.getBoundingClientRect(), db: db.id })}>
              <Icon name="plus" size={16} />
            </button>
          </Tip>
          {pop?.db === db.id && (
            <Pop at={pop.at} onClose={() => setPop(null)}>
              {pop.prop && db.props.some((p) => p.id === pop.prop) ? (
                <PropMenu boardId={boardId} db={db} prop={db.props.find((p) => p.id === pop.prop)!} onDone={() => setPop(null)} />
              ) : (
                <AddProp boardId={boardId} db={db} onDone={() => setPop(null)} />
              )}
            </Pop>
          )}
        </section>
        );
      })}
    </div>
  );
}
