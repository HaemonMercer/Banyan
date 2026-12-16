// 註解與修訂的右欄（設計圖 93f）：最上面是追蹤修訂的開關，下面照文件裡的順序；已解決的註解收在最下面。
import { useEffect, useRef, useState } from "react";
import type { Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { formatTime } from "../../ui/app-state";
import { Icon } from "../../ui/Icon";
import { Tip } from "../../ui/Menu";
import { changesOf, setTracking, settle, settleAll, type Change } from "./changes";
import { addNote, setDone, talkKey, threads, type Note, type Range, type Thread } from "./comments";
import type { Styles } from "./styles";

const COLORS = ["#9065b0", "#337ea9", "#d9730d", "#c14c8a", "#cb912f", "#73726e"];
const colorOf = (name: string) => COLORS[[...name].reduce((n, c) => (n * 31 + c.codePointAt(0)!) >>> 0, 7) % COLORS.length];

interface Props {
  view: EditorView;
  /** 自己的名字 */
  me: string;
  canEdit: boolean;
  styles: Styles;
  /** 檔案限制「只能追蹤修訂」 */
  forced: boolean;
  run(tr: Transaction): void;
  /** 畫面移到那段文字 */
  show(r: Range | undefined): void;
  onClose(): void;
}

export function Talk({ view, me, canEdit, styles, forced, run, show, onClose }: Props) {
  const [past, setPast] = useState(false);
  const state = view.state;
  const { draft, active, rev } = talkKey.getState(state)!;
  const all = threads(state.doc);
  const open = all.filter((t) => !t.done);
  const done = all.filter((t) => t.done);
  const root = useRef<HTMLDivElement>(null);
  const changes = changesOf(state.doc, styles);
  const on = !!state.doc.attrs.track;
  const isOn = (c: Change) => !!rev && rev.from < c.to && rev.to > c.from;
  // 一項一項照位置排在一起；沒有位置的註解（例如文字方塊裡的）放最後
  const list: ({ at: number } & ({ t: Thread } | { c: Change }))[] = [...open.map((t) => ({ at: t.ranges[0]?.from ?? Infinity, t })), ...changes.map((c) => ({ at: c.from, c }))].sort((a, b) => (a.at === b.at ? 0 : a.at - b.at));
  useEffect(() => {
    if (active) root.current?.querySelector(`[data-thread="${CSS.escape(active)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  useEffect(() => {
    if (rev) root.current?.querySelector(".tk-change.on")?.scrollIntoView({ block: "nearest" });
  }, [rev]);
  // 點到已解決的：打開那一區
  const inPast = !!active && done.some((t) => t.id === active);
  const pick = (t: Thread) => {
    view.dispatch(view.state.tr.setMeta(talkKey, { active: t.id, rev: null }));
    show(t.ranges[0]);
  };
  const pickChange = (c: Change) => {
    view.dispatch(view.state.tr.setMeta(talkKey, { active: null, rev: { from: c.from, to: c.to } }));
    show(c);
  };
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const row = (t: Thread) => (
    <div key={t.id} data-thread={t.id} className={`tk-thread${t.id === active ? " on" : ""}${t.done ? " done" : ""}`} onClick={(e) => !(e.target as Element).closest("textarea, button") && pick(t)}>
      <One n={t} me={me} />
      {t.replies.map((r) => <One key={r.id} n={r} me={me} reply />)}
      {canEdit &&
        (t.done ? (
          <button className="tk-again" onClick={() => run(setDone(view.state, t.id, false))}>重新打開</button>
        ) : (
          <div className="tk-answer">
            <Write label="回覆" onSend={(text) => run(addNote(view.state, t.ranges, me, text, t.id))} />
            <Tip label="解決">
              <button className="icon-btn" aria-label="解決" onClick={() => run(setDone(view.state, t.id, true))}><Icon name="check" size={16} /></button>
            </Tip>
          </div>
        ))}
    </div>
  );
  const item = (c: Change) => (
    <div key={`c${c.pieces[0].kind}${c.from}`} className={`tk-thread tk-change${isOn(c) ? " on" : ""}`} onClick={(e) => !(e.target as Element).closest("button") && pickChange(c)}>
      <div className="tk-one">
        <Face name={c.by} me={me} />
        <div className="tk-body">
          <div className="tk-who"><b>{c.by || "未知"}</b><span>{formatTime(c.at)}</span></div>
          <div className="tk-turn">
            <div className="tk-text">{say(c)}</div>
            {canEdit && !forced && (
              <>
                <Tip label="接受">
                  <button className="icon-btn yes" aria-label="接受" onClick={() => run(settle(view.state, c, true))}><Icon name="check" size={16} /></button>
                </Tip>
                <Tip label="拒絕">
                  <button className="icon-btn" aria-label="拒絕" onClick={() => run(settle(view.state, c, false))}><Icon name="x" size={16} /></button>
                </Tip>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
  return (
    <div className="of-talk" ref={root} role="complementary" aria-label="註解與修訂" onPointerDown={stop} onPointerMove={stop} onPointerUp={stop} onClick={stop} onDoubleClick={stop} onContextMenu={stop} onWheel={stop} onKeyDown={(e) => (e.target as Element).closest("textarea") && e.stopPropagation()}>
      <div className="tk-head">
        <b>註解與修訂</b>
        <button className="icon-btn" aria-label="關閉註解與修訂" onClick={onClose}><Icon name="x" size={16} /></button>
      </div>
      <div className="tk-track">
        <span>追蹤修訂</span>
        <span className="tk-switch" title={forced ? "這個檔案限制只能追蹤修訂" : undefined}>
          <button role="switch" aria-checked={on} aria-label="追蹤修訂" disabled={forced || !canEdit} className={`switch${on ? " on" : ""}`} onClick={() => run(setTracking(view.state, !on))} />
        </span>
      </div>
      {changes.length > 0 && canEdit && !forced && (
        <div className="tk-all">
          <span>{changes.length} 項修訂</span>
          <button className="yes" onClick={() => run(settleAll(view.state, styles, true))}>全部接受</button>
          <button onClick={() => run(settleAll(view.state, styles, false))}>全部拒絕</button>
        </div>
      )}
      <div className="tk-list">
        {draft && canEdit && (
          <div className="tk-thread on">
            <div className="tk-one">
              <Face name={me} me={me} />
              <div className="tk-body">
                <div className="tk-who"><b>{me}</b></div>
                <Write label="加註解" focus onSend={(text) => run(addNote(view.state, [draft], me, text).setMeta(talkKey, { draft: null }))} onCancel={() => view.dispatch(view.state.tr.setMeta(talkKey, { draft: null }))} />
              </div>
            </div>
          </div>
        )}
        {list.map((x) => ("t" in x ? row(x.t) : item(x.c)))}
        {!all.length && !changes.length && !draft && <div className="tk-none">{canEdit ? "還沒有註解和修訂。編輯時點段落左邊的 ⋮⋮，選「加註解」。" : "沒有註解和修訂"}</div>}
        {done.length > 0 && (
          <button className="tk-past" aria-expanded={past || inPast} onClick={() => setPast(!past)}>
            <Icon name={past || inPast ? "chevD" : "chevR"} size={14} />
            已解決 {done.length}
          </button>
        )}
        {(past || inPast) && done.map(row)}
      </div>
    </div>
  );
}

/** 換段寫成 ¶；太長的只留前面 */
const short = (s: string) => {
  const t = s.replace(/\n/g, "¶").replace(/\s+/g, " ").trim();
  const c = [...t];
  return c.length > 80 ? `${c.slice(0, 80).join("")}…` : t;
};
const only = (s: string) => !s.replace(/\n/g, "");
function say(c: Change) {
  if (c.note) return c.note;
  if (only(c.was) && only(c.now)) return c.now ? "換段" : c.was ? "合併段落" : "空白";
  const old = !!c.was && <del>{short(c.was)}</del>;
  const now = !!c.now && <ins>{short(c.now)}</ins>;
  if (old && now) return <>{old} → {now}</>;
  return old ? <>刪除 {old}</> : <>新增 {now}</>;
}

const Face = ({ name, me }: { name: string; me: string }) => <span className="avatar" style={{ background: name === me ? "var(--accent)" : colorOf(name) }}>{[...name][0] ?? "？"}</span>;

function One({ n, me, reply }: { n: Note; me: string; reply?: boolean }) {
  return (
    <div className={`tk-one${reply ? " reply" : ""}`}>
      <Face name={n.by} me={me} />
      <div className="tk-body">
        <div className="tk-who"><b>{n.by || "未知"}</b><span>{formatTime(n.at)}</span></div>
        <div className="tk-text">{n.text}</div>
      </div>
    </div>
  );
}

/** ↵ 送出，⇧↵ 換行，Esc 取消 */
function Write({ label, focus, onSend, onCancel }: { label: string; focus?: boolean; onSend(t: string): void; onCancel?(): void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const e = ref.current!;
    e.style.height = "auto";
    e.style.height = `${Math.min(200, e.scrollHeight + 2)}px`;
    e.style.overflow = e.scrollHeight > 198 ? "auto" : "hidden";
  };
  useEffect(() => {
    if (focus) ref.current!.focus({ preventScroll: true });
  }, [focus]);
  return (
    <textarea
      ref={ref}
      rows={1}
      placeholder={label}
      aria-label={label}
      onChange={fit}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          const home = e.currentTarget.closest<HTMLElement>(".of-full");
          e.currentTarget.value = "";
          e.currentTarget.blur();
          home?.focus({ preventScroll: true });
          onCancel?.();
        } else if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const text = e.currentTarget.value.trim();
          if (!text) return;
          e.currentTarget.value = "";
          fit();
          onSend(text);
        }
      }}
    />
  );
}
