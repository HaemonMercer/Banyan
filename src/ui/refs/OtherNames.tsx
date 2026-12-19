// 文獻面板的「其他名字」（spec「文獻的多個名字」，設計圖 76m、76n）：平常一行一個，點了打開編輯框。
import { useEffect, useRef, useState } from "react";
import { sameName, TITLE_KINDS, titleTag, type AltTitle, type Csl, type TitleKind } from "../../refs/csl";
import { uid } from "../../store/actions";
import * as R from "../../store/refs";
import { useApp } from "../app-state";
import { move, Pop, Row, Sep, useReorder, type At } from "../database/Pop";
import { Icon } from "../Icon";

const KINDS = Object.keys(TITLE_KINDS) as TitleKind[];
const KIND_NOTES: Partial<Record<TitleKind, string>> = { original: "作品最初的名字", translated: "其他語言或地區" };

export function OtherNamesValue({ c, onEdit }: { c: Csl; onEdit(): void }) {
  const list = c.titles ?? [];
  return (
    <div className={`ref-field-value${list.length ? "" : " empty"}`} onClick={onEdit}>
      {list.length
        ? list.map((t) => (
            <div key={t.text}>
              {t.text}
              {titleTag(t) && <small className="ref-name-tag">{titleTag(t)}</small>}
            </div>
          ))
        : "空白"}
    </div>
  );
}

interface Draft extends AltTitle {
  id: string;
}
const draft = (t: AltTitle = { text: "" }): Draft => ({ ...t, id: uid() });
const plain = (rows: Draft[]): AltTitle[] => rows.map(({ id: _, ...t }) => t);

export function OtherNamesEditor({ cardId, c, onClose }: { cardId: string; c: Csl; onClose(): void }) {
  const { store, toast } = useApp();
  const [rows, setRows] = useState<Draft[]>(() => (c.titles?.length ? c.titles.map(draft) : [draft()]));
  const [focus, setFocus] = useState<string | null>(() => rows[rows.length - 1].id);
  const [menu, setMenu] = useState<{ at: At; id: string; kind: "kind" | "more" } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const saved = useRef(JSON.stringify(c.titles ?? []));
  const now = useRef(rows);
  now.current = rows;

  const save = (next: Draft[]) => {
    setRows(next);
    store.undo.stopCapturing();
    saved.current = JSON.stringify(R.setRefTitles(store, cardId, plain(next)));
  };
  const patch = (id: string, p: Partial<AltTitle>) => now.current.map((r) => (r.id === id ? { ...r, ...p } : r));

  // 別的地方改了（復原、別人改的、設為主要名稱）：換成新的
  const cur = JSON.stringify(c.titles ?? []);
  useEffect(() => {
    if (cur === saved.current) return;
    saved.current = cur;
    setRows((JSON.parse(cur) as AltTitle[]).map(draft));
  }, [cur]);

  // 點外面：存起來並關掉
  const close = useRef(onClose);
  close.current = onClose;
  const saveNow = useRef(save);
  saveNow.current = save;
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const el = e.target as Element;
      if (box.current?.contains(el) || el.closest?.(".db-pop")) return;
      saveNow.current(now.current);
      close.current();
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, []);

  const add = () => {
    const d = draft();
    setRows([...now.current, d]);
    setFocus(d.id);
  };
  const remove = (id: string) => save(now.current.filter((r) => r.id !== id));
  const reorder = useReorder("ref-names", (from, to) => save(move(now.current, from, to)));

  const onKey = (e: React.KeyboardEvent, i: number) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (!rows[i].text.trim()) {
      save(now.current);
      return onClose();
    }
    save(now.current);
    if (rows[i + 1]) setFocus(rows[i + 1].id);
    else add();
  };
  const hint = (r: Draft, i: number) =>
    !r.text.trim() ? "" : sameName(r.text, c.title) ? "和標題一樣，不會加上" : rows.slice(0, i).some((x) => sameName(x.text, r.text)) ? "已經有這個名字，只會留一個" : "";
  const picked = menu && rows.find((r) => r.id === menu.id);

  return (
    <div className="ref-names" ref={box}>
      {rows.map((r, i) => {
        const { draggable, onDragStart, onDragEnd, ...target } = reorder(i);
        return (
          <div key={r.id} className="ref-name-row" {...target}>
            <span className="ref-name-grip" draggable={draggable} onDragStart={onDragStart} onDragEnd={onDragEnd}>
              <Icon name="grip" size={14} />
            </span>
            <button className={`ref-name-kind${r.kind ? "" : " empty"}`} aria-label="標記" onClick={(e) => setMenu({ at: e.currentTarget.getBoundingClientRect(), id: r.id, kind: "kind" })}>
              {r.kind ? TITLE_KINDS[r.kind] : "標記"}
              <Icon name="chevD" size={12} />
            </button>
            <NameInput value={r.text} label="名字" focus={focus === r.id} onFocused={() => setFocus(null)} onChange={(text) => setRows(patch(r.id, { text }))} onBlur={() => save(now.current)} onKeyDown={(e) => onKey(e, i)} />
            {r.kind === "translated" && <NameInput className="note" value={r.note ?? ""} label="地區" onChange={(note) => setRows(patch(r.id, { note }))} onBlur={() => save(now.current)} onKeyDown={(e) => onKey(e, i)} />}
            <button className="icon-btn" aria-label="名字選項" onClick={(e) => setMenu({ at: e.currentTarget.getBoundingClientRect(), id: r.id, kind: "more" })}>
              <Icon name="more" size={14} />
            </button>
            <button className="icon-btn" aria-label="刪除名字" onClick={() => remove(r.id)}>
              <Icon name="x" size={14} />
            </button>
            {hint(r, i) && <small className="ref-name-hint">{hint(r, i)}</small>}
          </div>
        );
      })}
      <button className="ref-name-add" onClick={add}>
        <Icon name="plus" size={13} />
        加名字
      </button>
      {menu && picked && (
        <Pop key={menu.kind} at={menu.at} alignRight={menu.kind === "more"} onClose={() => setMenu(null)}>
          {menu.kind === "kind" ? (
            [undefined, ...KINDS].map((k) => (
              <Row key={k ?? "none"} label={k ? TITLE_KINDS[k] : "無"} note={k && KIND_NOTES[k]} on={picked.kind === k} onClick={() => (setMenu(null), save(patch(picked.id, { kind: k })))} />
            ))
          ) : (
            <>
              <Row
                label="設為主要名稱"
                disabled={!picked.text.trim() || sameName(picked.text, c.title)}
                onClick={() => {
                  setMenu(null);
                  save(now.current);
                  R.swapTitle(store, cardId, picked.text);
                  toast("已設為主要名稱", { label: "復原", run: () => store.undo.undo() });
                }}
              />
              <Row label="改標記" onClick={() => setMenu({ ...menu, kind: "kind" })} />
              <Sep />
              <Row label="刪除" danger onClick={() => (setMenu(null), remove(picked.id))} />
            </>
          )}
        </Pop>
      )}
    </div>
  );
}

function NameInput({ value, label, className, focus, onFocused, onChange, onBlur, onKeyDown }: { value: string; label: string; className?: string; focus?: boolean; onFocused?(): void; onChange(v: string): void; onBlur(): void; onKeyDown(e: React.KeyboardEvent): void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focus) return;
    ref.current?.focus();
    onFocused?.();
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  return <input ref={ref} className={className} value={value} placeholder={label} aria-label={label} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} onKeyDown={onKeyDown} />;
}
