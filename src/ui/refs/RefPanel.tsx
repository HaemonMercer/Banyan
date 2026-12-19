// 文獻面板（spec「文獻庫頁的版面」的「文獻面板」，設計圖 76d）：沿用卡片面板，內文（筆記）上面多了書目資料、標籤、收藏集。
import { useEffect, useMemo, useRef, useState } from "react";
import { akaText, byline, dateText, fieldName, fieldText, fullName, isDateKey, isNameKey, kindOf, mainFields, parseDate, parseNames, TYPE_FIELDS, TYPE_NAMES, type Csl, type CslKey, type RefName, type RefType } from "../../refs/csl";
import { detectIdent, lookup, NotFound } from "../../refs/lookup";
import { P, REFS_BOARD } from "../../refs/ids";
import { openUrl } from "../../editor/openUrl";
import * as A from "../../store/actions";
import * as D from "../../store/dbActions";
import { citedIn } from "../../store/media";
import * as R from "../../store/refs";
import { askCite } from "../../office/ui";
import { useApp, useSnapshot } from "../app-state";
import { Pop, Row, Sep, type At } from "../database/Pop";
import { TypeMenu } from "./TypeMenu";
import { ValueEditor, ValueView } from "../database/props";
import { Icon } from "../Icon";
import { freshRef, refsDb, useFetcher } from "./io";
import { RefAttachments, useAttachDrop } from "./Attachments";
import { OtherNamesEditor, OtherNamesValue } from "./OtherNames";

/** 文獻庫的內建屬性：面板自己畫，屬性區不再列 */
export const BUILTIN_PROPS: readonly string[] = Object.values(P);

/** 作者通常是機構的類型：一行一個名字整串存，不拆姓名（例如「Nintendo EPD」） */
const ORG_AUTHOR = new Set<RefType>(["game", "software", "legislation", "dataset"]);

/** 標題、類型、一行灰字，和書目資料、標籤、收藏集 */
export function RefHead({ cardId, props }: { cardId: string; /** 自己加的屬性（卡片面板的屬性區） */ props?: React.ReactNode }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const card = snap.cards[cardId];
  const c = card?.ref;
  const ro = store.readOnly;
  const [typeAt, setTypeAt] = useState<At | null>(null);
  const drop = useAttachDrop(cardId);
  if (!c) return null;
  return (
    <div className={`ref-head${drop.over ? " attach-over" : ""}`} {...drop.handlers}>
      <button className="ref-type" disabled={ro} onClick={(e) => setTypeAt(e.currentTarget.getBoundingClientRect())}>
        {TYPE_NAMES[kindOf(c)]}
        {!ro && <Icon name="chevD" size={12} />}
      </button>
      {typeAt && (
        <Pop at={typeAt} onClose={() => setTypeAt(null)} className="ref-type-pop">
          <TypeMenu current={kindOf(c)} onPick={(t) => (setTypeAt(null), R.setRefType(store, cardId, t))} />
        </Pop>
      )}
      <TitleInput cardId={cardId} value={c.title ?? ""} readOnly={ro} />
      {akaText(c) && <div className="ref-aka">{akaText(c)}</div>}
      {byline(c) && <div className="ref-byline">{byline(c)}</div>}
      <RefFields cardId={cardId} c={c} />
      <RefMeta cardId={cardId} />
      {props}
      <RefAttachments cardId={cardId} />
    </div>
  );
}

function TitleInput({ cardId, value, readOnly }: { cardId: string; value: string; readOnly: boolean }) {
  const { store } = useApp();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  // 剛新增的：游標在標題
  useEffect(() => {
    if (freshRef.id !== cardId) return;
    freshRef.id = "";
    ref.current?.focus();
  }, [cardId]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  const commit = () => R.setRefField(store, cardId, "title", text.replace(/\s+/g, " ").trim());
  return (
    <textarea
      ref={ref}
      className="ref-title"
      rows={1}
      value={text}
      readOnly={readOnly}
      placeholder="未命名文獻"
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          setText(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

// ---------- 書目資料 ----------

function RefFields({ cardId, c }: { cardId: string; c: Csl }) {
  const { store } = useApp();
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<CslKey | null>(null);
  const kind = kindOf(c);
  const main = mainFields(kind);
  const fields = TYPE_FIELDS[kind].filter((k) => k !== "title");
  const shown = all ? fields : fields.filter((k) => fieldText(c, k) || main.includes(k) || k === editing);
  return (
    <section className="ref-fields">
      <button className="ref-sec" onClick={() => setOpen(!open)}>
        <Icon name={open ? "chevD" : "chevR"} size={12} />
        書目資料
      </button>
      {open && (
        <>
          {!store.readOnly && <IdentFill cardId={cardId} />}
          {shown.map((k) => (
            <div key={k} className={`ref-field${k === "titles" && editing === k ? " names" : ""}`}>
              <span className="ref-field-name">{fieldName(kind, k)}</span>
              {k === "titles" ? (
                editing === k ? (
                  <OtherNamesEditor cardId={cardId} c={c} onClose={() => setEditing(null)} />
                ) : (
                  <OtherNamesValue c={c} onEdit={() => !store.readOnly && setEditing(k)} />
                )
              ) : editing === k ? (
                <FieldInput c={c} k={k} org={k === "author" && ORG_AUTHOR.has(kind)} onDone={(v) => (v !== undefined && setField(store, cardId, k, v, k === "author" && ORG_AUTHOR.has(kind)), setEditing(null))} />
              ) : (
                <FieldValue c={c} k={k} onEdit={() => !store.readOnly && setEditing(k)} />
              )}
            </div>
          ))}
          {fields.length > shown.length || all ? (
            <button className="ref-more" onClick={() => setAll(!all)}>
              {all ? "只顯示有填的欄位" : `顯示全部 ${fields.length} 個欄位`}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

/** 打的字存回欄位：人名一行一位（機構整串）、日期照格式 */
function setField(store: ReturnType<typeof useApp>["store"], cardId: string, k: CslKey, text: string, org = false) {
  const t = text.trim();
  if (isNameKey(k)) {
    const list: RefName[] = org ? t.split(/\s*\n\s*/).filter(Boolean).map((literal) => ({ literal })) : parseNames(t);
    return R.setRefField(store, cardId, k, list.length ? list : undefined);
  }
  if (isDateKey(k)) return R.setRefField(store, cardId, k, parseDate(t));
  return R.setRefField(store, cardId, k, (k === "abstract" ? t : t.replace(/\s+/g, " ")) || undefined);
}

const LINKS: Partial<Record<CslKey, (v: string) => string>> = { DOI: (v) => `https://doi.org/${v}`, URL: (v) => v };

function FieldValue({ c, k, onEdit }: { c: Csl; k: CslKey; onEdit(): void }) {
  const text = fieldText(c, k);
  const link = text && LINKS[k]?.(text);
  return (
    <div className={`ref-field-value${text ? "" : " empty"}${k === "abstract" ? " long" : ""}`} onClick={onEdit}>
      {link ? (
        <a
          href={link}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            openUrl(link);
          }}
        >
          {text}
        </a>
      ) : (
        text || "空白"
      )}
    </div>
  );
}

function FieldInput({ c, k, org, onDone }: { c: Csl; k: CslKey; org?: boolean; onDone(v: string | undefined): void }) {
  const multi = isNameKey(k) || k === "abstract";
  const initial = isNameKey(k) ? (c[k] ?? []).map(fullName).join("\n") : isDateKey(k) ? dateText(c[k]) : fieldText(c, k);
  const [v, setV] = useState(initial);
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !multi) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [v, multi]);
  const props = {
    ref,
    autoFocus: true,
    className: "ref-field-input",
    value: v,
    placeholder: org ? "一行一個，例如「Nintendo EPD」" : isNameKey(k) ? "一行一位，例如「王小明」或「Hsu, Kai」" : isDateKey(k) ? "例如 2020 或 2020-03-05" : k === "dimensions" ? "例如 148 分鐘" : "",
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement & HTMLInputElement>) => setV(e.target.value),
    onBlur: () => onDone(v === initial ? undefined : v),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Escape") return onDone(undefined);
      if (e.key === "Enter" && !e.nativeEvent.isComposing && (!multi || e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        (e.currentTarget as HTMLElement).blur();
      }
    },
  };
  return multi ? <textarea rows={2} {...props} /> : <input {...props} />;
}

/** 用識別碼填入：查到就把書目資料換成查到的（spec「邊界情況」：卡片拖進文獻庫，書目資料空白時用識別碼查） */
function IdentFill({ cardId }: { cardId: string }) {
  const app = useApp();
  const get = useFetcher();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [state, setState] = useState<{ busy?: boolean; msg?: string }>({});
  if (!open)
    return (
      <button className="ref-fill" onClick={() => setOpen(true)}>
        <Icon name="search" size={13} />
        用識別碼填入
      </button>
    );
  const run = async () => {
    const id = detectIdent(text);
    if (!id) return setState({ msg: "看不出是 DOI、ISBN、arXiv 編號或網址" });
    setState({ busy: true });
    try {
      const c = await lookup(id, get);
      R.fillRef(app.store, cardId, c);
      setOpen(false);
      setText("");
      setState({});
      app.toast("已填入查到的書目資料", { label: "復原", run: () => app.store.undo.undo() });
    } catch (e) {
      // 查不到：輸入的識別碼留在欄位裡
      setState({ msg: e instanceof NotFound ? "查不到，可以手動填" : e instanceof Error ? e.message : "查不到，可以手動填" });
    }
  };
  return (
    <div className="ref-fill-row">
      <input
        autoFocus
        value={text}
        placeholder="DOI、ISBN、arXiv 編號或網址"
        onChange={(e) => (setText(e.target.value), setState({}))}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) void run();
          if (e.key === "Escape") setOpen(false);
        }}
        onBlur={() => !text && setOpen(false)}
      />
      {state.busy ? <span className="ref-fill-msg">查詢中…</span> : state.msg && <span className="ref-fill-msg err">{state.msg}</span>}
    </div>
  );
}

// ---------- 標籤、收藏集 ----------

function RefMeta({ cardId }: { cardId: string }) {
  const { store, showRefs } = useApp();
  const snap = useSnapshot(store);
  const db = refsDb(snap);
  const card = snap.cards[cardId];
  const [editTags, setEditTags] = useState(false);
  const [collAt, setCollAt] = useState<At | null>(null);
  const tagProp = db?.props.find((p) => p.id === P.tags);
  const colls = R.collsOf(card).filter((id) => snap.collections[id]);
  const ro = store.readOnly;
  if (!db || !tagProp) return null;
  return (
    <section className="ref-meta">
      <div className="ref-field">
        <span className="ref-field-name">標籤</span>
        <div className={`ref-field-value${ro ? "" : " editable"}`} onClick={() => !ro && setEditTags(true)}>
          {editTags ? (
            <ValueEditor boardId={REFS_BOARD} db={db} prop={tagProp} card={card} onSet={(v) => D.setValue(store, [cardId], P.tags, v)} onDone={() => setEditTags(false)} />
          ) : card.props?.[P.tags] && (card.props[P.tags] as string[]).length ? (
            <ValueView p={tagProp} card={card} />
          ) : (
            <span className="empty">空白</span>
          )}
        </div>
      </div>
      <div className="ref-field">
        <span className="ref-field-name">收藏集</span>
        <div className="ref-field-value ref-colls">
          {colls.map((id) => (
            <span key={id} className="ref-coll">
              <button onClick={() => showRefs(id)}>{snap.collections[id].name || "未命名收藏集"}</button>
              {!ro && (
                <button className="ref-coll-x" aria-label="移出收藏集" onClick={() => R.removeFromCollection(store, [cardId], id)}>
                  <Icon name="x" size={11} />
                </button>
              )}
            </span>
          ))}
          {!colls.length && <span className="empty">未分類</span>}
          {!ro && (
            <button className="icon-btn ref-coll-add" aria-label="加到收藏集" onClick={(e) => setCollAt(e.currentTarget.getBoundingClientRect())}>
              <Icon name="plus" size={14} />
            </button>
          )}
        </div>
      </div>
      {collAt && (
        <Pop at={collAt} onClose={() => setCollAt(null)}>
          <CollPicker cardId={cardId} onNew={() => setCollAt(null)} />
        </Pop>
      )}
    </section>
  );
}

function CollPicker({ cardId, onNew }: { cardId: string; onNew(): void }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const has = R.collsOf(snap.cards[cardId]);
  const list = useMemo(() => {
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
  return (
    <div className="ref-coll-pick">
      {list.map((c) => (
        <Row
          key={c.id}
          label={<span style={{ paddingLeft: c.depth * 14 }}>{c.name}</span>}
          on={has.includes(c.id)}
          onClick={() => (has.includes(c.id) ? R.removeFromCollection(store, [cardId], c.id) : R.addToCollection(store, [cardId], c.id))}
        />
      ))}
      {list.length > 0 && <Sep />}
      <Row
        icon="plus"
        label="新增收藏集"
        onClick={() => {
          const id = R.createCollection(store, "新收藏集");
          R.addToCollection(store, [cardId], id);
          onNew();
        }}
      />
    </div>
  );
}

// ---------- 相關想法 ----------

/** 用 @ 連到這篇文獻的想法（反向連結裡有想法標籤的那幾張，spec「想法和文獻」） */
export function RelatedIdeas({ cardId, links }: { cardId: string; links: A.Backlink[] }) {
  const { store, openLink } = useApp();
  const snap = useSnapshot(store);
  const ideas = links.filter((l) => !l.boardId && snap.cards[l.id]?.idea);
  if (!snap.cards[cardId]?.ref || !ideas.length) return null;
  return (
    <section className="backlinks ref-ideas">
      <h4>
        相關想法<span>{ideas.length}</span>
      </h4>
      {ideas.map((l) => (
        <button key={l.id} onClick={() => openLink(l.id)}>
          <Icon name="idea" size={16} />
          <span className="bl-name">{snap.cards[l.id]?.name || "未命名卡片"}</span>
          <span className="bl-text">{l.text}</span>
        </button>
      ))}
    </section>
  );
}

/** 引用這篇文獻的 Word 檔（設計圖 99c）；點了跳到第一個引用 */
export function CitedIn({ cardId }: { cardId: string }) {
  const { store, boardId, openBoard } = useApp();
  const snap = useSnapshot(store);
  const list = useMemo(() => (snap.cards[cardId]?.ref ? citedIn(snap, [cardId]) : []), [snap, cardId]);
  if (!list.length) return null;
  /** 放在哪個白板上；現在這個白板優先 */
  const spot = (media: string) => {
    for (const b of [boardId, ...Object.keys(snap.items).filter((x) => x !== boardId && snap.boards[x])]) {
      const it = Object.values(snap.items[b] ?? {}).find((i) => i.type === "image" && i.media === media);
      if (it) return { board: b, item: it.id };
    }
    return null;
  };
  return (
    <section className="backlinks ref-cited">
      <h4>
        被引用在<span>{list.length}</span>
      </h4>
      {list.map(({ media, n }) => {
        const at = spot(media.id);
        return (
          <button
            key={media.id}
            disabled={!at}
            title={at ? undefined : "這份檔案不在白板上"}
            onClick={() => {
              if (!at) return;
              askCite(at.item, [cardId, ...(snap.cards[cardId]?.merged ?? [])]);
              openBoard(at.board, { focusItem: at.item });
            }}
          >
            <span className="of-mark W">W</span>
            <span className="bl-name">{media.name || "未命名文件"}</span>
            <span className="cited-n">{n} 處</span>
          </button>
        );
      })}
    </section>
  );
}
