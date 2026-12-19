// 「AI 的修改」（spec「伺服器的 MCP 第二批」設計圖 98d、98f）：照「最近刪除」的版面，一次看一個工作區。
// 右邊是批次清單（依日期分組，每列寫是誰的 AI），左邊是選到的那一批改了什麼；可以整批還原，或滑過一項只還原那一項。
// 還原在這台裝置的副本上做（會同步到伺服器），所以「復原」和 ⌘Z 都能退回；伺服器只記下哪些還原過。
import type { JSONContent } from "@tiptap/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { diff } from "../editor/diff";
import type { Card, PropDef } from "../store/model";
import { call, type RemoteWs } from "../sync/server";
import { messageOf } from "../sync/Modal";
import { useApp, useSnapshot } from "../ui/app-state";
import { ValueView } from "../ui/database/props";
import { clock, Content, dayName, groups } from "../ui/HistoryView";
import { Icon, type IconName } from "../ui/Icon";
import { useAiActivity } from "./activity";
import type { Act } from "./acts";
import { actUndone, describe, KEEP, laterEdits, undoBatch, type Batch, type CardChange } from "./batches";

/** 一個表格最多列這麼多張，其他寫「還有 N 張卡片」 */
const ROWS = 50;
const ICONS: Record<string, IconName> = {
  table: "table", card: "card", idea: "idea", ref: "ref", link: "link", pencil: "pencil", section: "section", board: "board", text: "text", mindmap: "mind",
  move: "card", trash: "trash", doc: "doc", media: "image", folder: "folder", template: "template", note: "comment", project: "folder",
};

interface Row {
  id: string;
  at: number;
  undone: number | null;
  user: string;
  userName: string;
  client: string;
  text: string;
  icon: string;
  mine: boolean;
  canUndo: boolean;
}
interface Detail {
  batch: Batch;
  userName: string;
  mine: boolean;
  canUndo: boolean;
}

export function AiChanges({ ws, batch, onClose }: { ws: RemoteWs; batch?: string; onClose(): void }) {
  const app = useApp();
  const { store } = app;
  const base = `/api/workspaces/${ws.id}/ai/batches`;
  const [list, setList] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [sel, setSel] = useState<string | null>(batch ?? null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  // 清單；AI 又改了（提示出現）就重新讀
  const live = useAiActivity();
  useEffect(() => {
    let on = true;
    call<{ batches: Row[] }>(ws.server, "GET", base).then(
      (r) => on && (setList(r.batches), setError("")),
      (e) => on && setError(messageOf(e)),
    );
    return () => void (on = false);
  }, [ws.server, base, tick, live?.at]);
  const row = list?.find((x) => x.id === sel) ?? list?.[0];
  useEffect(() => {
    if (!row) return setDetail(null);
    let on = true;
    call<Detail>(ws.server, "GET", `${base}/${row.id}`).then(
      (d) => on && setDetail(d),
      (e) => on && setError(messageOf(e)),
    );
    return () => void (on = false);
  }, [ws.server, base, row?.id, row?.at, row?.undone, tick]);
  const d = detail && detail.batch.id === row?.id ? detail : null;

  // 按鍵：Esc 返回、↑↓ 換一批、⌘Z 退回剛才的還原
  const cur = useRef({ list, row, onClose });
  cur.current = { list, row, onClose };
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector(".dialog-mask")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) store.undo.redo();
        else store.undo.undo();
        return;
      }
      if (mod || e.altKey) return;
      const { list, row, onClose } = cur.current;
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && list?.length) {
        e.preventDefault();
        e.stopPropagation();
        const i = Math.max(0, list.findIndex((x) => x === row));
        setSel(list[Math.max(0, Math.min(list.length - 1, i + (e.key === "ArrowUp" ? -1 : 1)))].id);
      }
    };
    window.addEventListener("keydown", onKey, true);
    root.current?.focus();
    return () => window.removeEventListener("keydown", onKey, true);
  }, [store]);

  /** 還原整批或一項；之後又有人改過就先問（設計圖 98f-A），已經刪除的略過（98f-B） */
  const restore = async (only?: string) => {
    if (!d || !d.canUndo || store.readOnly) return;
    const b = d.batch;
    const later = laterEdits(store, b, only);
    const act = b.acts?.find((a) => a.key === only);
    const what = act ? (act.gone ? (act.text.includes("「") ? act.text : `「${act.text}」`) : `「${act.text}」這一項`) : only ? `「${b.cards.find((c) => c.id === only)?.name || "未命名卡片"}」` : "這一批";
    if (
      later.length &&
      !(await app.confirm({
        title: `還原${what}？`,
        body: only && !act ? "AI 改完之後，這張卡片又被改過。還原會蓋掉這些修改。" : `AI 改完之後，其中 ${later.length} ${b.acts?.length ? "項" : "張卡片"}又被改過。還原會蓋掉這些修改。`,
        detail: later.map((l) => `${l.name}・${dayName(l.at)} ${clock(l.at)}`).join("\n"),
        confirmLabel: "還原",
      }))
    )
      return;
    const at = Date.now();
    store.undo.stopCapturing();
    const { skipped } = undoBatch(store, b, only, at);
    store.undo.stopCapturing();
    const mark = (undone: boolean) => call(ws.server, "PATCH", `${base}/${b.id}`, { only, undone, at }).then(reload, (e) => app.toast(messageOf(e)));
    await mark(true);
    const n = only ? 1 : b.cards.filter((c) => !c.undone).length + (b.acts ? b.acts.filter((a) => !actUndone(b, a)).length : b.rows.length);
    const msg = skipped.length ? `已還原 ${n - skipped.length} 項；${skipped.map((s) => `「${s}」`).join("、")}已經刪除，略過了。` : only ? `已還原${what}` : `已還原 ${n} 項`;
    app.toast(msg, {
      label: "復原",
      run: () => {
        store.undo.undo();
        void mark(false);
      },
    });
  };

  return (
    <div className="hist ai-changes" role="dialog" aria-label="AI 的修改" tabIndex={-1} ref={root}>
      <div className="hist-top">
        <button className="icon-btn" title="返回（Esc）" onClick={onClose}>
          <Icon name="arrowL" />
        </button>
        <span className="hist-name">
          <Icon name="sparkle" size={16} />
          <span>AI 的修改・{ws.name}</span>
        </span>
        <span className="grow" />
        {d?.canUndo && !store.readOnly && (
          <button className="btn primary hist-restore" disabled={!!d.batch.undone} onClick={() => void restore()}>
            還原這一批
          </button>
        )}
      </div>
      <div className="hist-body">
        <div className="hist-view">
          {error && !list ? (
            <div className="ai-none">{error}</div>
          ) : list && !list.length ? (
            <div className="ai-none">
              <Icon name="sparkle" size={40} />
              還沒有 AI 的修改
            </div>
          ) : (
            d && <BatchView key={d.batch.id} d={d} canUndo={d.canUndo && !store.readOnly} onRestore={(id) => void restore(id)} onClose={onClose} />
          )}
        </div>
        {!!list?.length && (
          <aside className="hist-side wide">
            {groups(list, (x) => x.at).map(([day, bs]) => (
              <section key={day}>
                <h4>{day}</h4>
                {bs.map((x) => (
                  <button
                    key={x.id}
                    className={`hist-row${x === row ? " on" : ""}${x.undone ? " ai-undone" : ""}`}
                    ref={x === row ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                    onClick={() => setSel(x.id)}
                  >
                    <Icon name={ICONS[x.icon] ?? "pencil"} size={16} />
                    <span className="hist-row-name">
                      {x.undone ? "已還原・" : ""}
                      {x.text}
                    </span>
                    <span className="hist-row-time">
                      {x.mine ? "你" : x.userName}・{clock(x.at)}
                    </span>
                  </button>
                ))}
              </section>
            ))}
          </aside>
        )}
      </div>
    </div>
  );
}

const until = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
};

/** 一列：做了什麼、說明、滑過可以還原；文件改了內文就在下面顯示差別 */
function ActRow({ b, a, undo }: { b: Batch; a: Act; undo?: () => void }) {
  const done = actUndone(b, a);
  const body = b.changes?.find((c) => c.p[0] === "docs" && c.p[2] === "body" && a.paths.includes(c.p.join("/")));
  const [now, was] = [body?.a, body?.b].map((v) => (v as { $xml?: JSONContent } | undefined)?.$xml);
  return (
    <div className={`ai-act${done ? " ai-undone" : ""}`}>
      <div className="ai-act-row">
        <Icon name={ICONS[a.icon] ?? "pencil"} size={16} />
        <span className="ai-act-text" title={a.text}>
          {a.text}
        </span>
        <span className="ai-act-note" title={a.note}>
          {done ? "已還原" : a.note}
        </span>
        {undo && !done && <UndoOne onClick={undo} />}
      </div>
      {now && was && <Content doc json={diff(now, was)} />}
    </div>
  );
}

/** 一批改了什麼：刪掉的、資料庫的格子、卡片、照白板分組的動作（設計圖 98d、98j、98k） */
function BatchView({ d, canUndo, onRestore, onClose }: { d: Detail; canUndo: boolean; onRestore(id: string): void; onClose(): void }) {
  const app = useApp();
  const snap = useSnapshot(app.store);
  const b = d.batch;
  const open = (id: string) => {
    if (!snap.cards[id]) return app.toast("這張卡片已經刪除");
    onClose();
    app.setOpenCard(id);
  };
  const tables = Object.entries(b.tables).map(([id, t]) => {
    const db = snap.items[t.boardId]?.[id];
    const props = db?.type === "database" ? t.props.flatMap((p) => db.props.find((x) => x.id === p) ?? []) : [];
    return { id, name: t.name, props, cards: b.cards.filter((c) => c.cells?.some((p) => t.props.includes(p))) };
  });
  const inTables = new Set(tables.flatMap((t) => t.cards.map((c) => c.id)));
  const rest = b.cards.filter((c) => !inTables.has(c.id) || c.body || !c.before);
  const undoOk = canUndo && !b.undone;
  const acts = b.acts ?? [];
  const gone = acts.filter((a) => a.gone);
  const groups = [...new Map(acts.filter((a) => !a.gone).map((a) => [a.group.id, a.group])).values()].map((g) => ({ ...g, acts: acts.filter((a) => !a.gone && a.group.id === g.id) }));
  const openBoard = (id: string) => {
    onClose();
    app.openBoard(id);
  };
  /** 「第二章 › 訪談」 */
  const boardPath = (id: string): string => {
    const names: string[] = [];
    for (let k: string | null | undefined = id, n = 0; k && snap.boards[k] && n < 50; n++) {
      names.unshift(snap.boards[k].title || "未命名白板");
      k = snap.boards[k].parentId;
    }
    return names.join(" › ");
  };
  const row = (a: Act) => <ActRow key={a.key} b={b} a={a} undo={undoOk ? () => onRestore(a.key) : undefined} />;
  const who = d.mine ? `${d.userName}（你）的 ${b.client}` : `${d.userName}的 ${b.client}`;
  return (
    <div className="hist-scroll">
      <div className="hist-card ai-batch">
        <h2>{describe(b)}</h2>
        <div className="ai-meta">
          {dayName(b.at)} {clock(b.at)}・{who}・{!acts.length ? `${b.cards.length} 張卡片` : acts.every((a) => a.gone) && !b.cards.length ? `${until(b.at + KEEP)}以前可以還原` : `${acts.length + b.cards.length} 項修改`}{b.undone ? `・${clock(b.undone)} 已還原` : ""}
        </div>
        {!!gone.length && (
          <section className="ai-acts">
            <div className="ai-act-head">
              <span>刪掉的</span>
              <span>原本在</span>
            </div>
            {gone.map(row)}
          </section>
        )}
        {tables.map((t) => (
          <section key={t.id}>
            {tables.length > 1 && <h3>{t.name}</h3>}
            <table className="ai-table">
              <thead>
                <tr>
                  <th>卡片</th>
                  {t.props.map((p) => (
                    <th key={p.id}>{p.name}</th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {t.cards.slice(0, ROWS).map((c) => (
                  <tr key={c.id} className={c.undone ? "ai-undone" : ""}>
                    <td>
                      <Name c={c} snap={snap} open={open} />
                    </td>
                    {t.props.map((p) => (
                      <td key={p.id}>{c.cells?.includes(p.id) ? <Cell p={p} c={c} /> : <span className="ai-dash">—</span>}</td>
                    ))}
                    <td>{undoOk && !c.undone && <UndoOne onClick={() => onRestore(c.id)} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {t.cards.length > ROWS && <div className="ai-more">還有 {t.cards.length - ROWS} 張卡片</div>}
          </section>
        ))}
        {!!rest.length && (
          <section>
            {(!!tables.length || !!acts.length) && <h3>卡片</h3>}
            {rest.map((c) => (
              <div key={c.id} className={`ai-change${c.undone ? " ai-undone" : ""}`}>
                <div className="ai-change-head">
                  <Name c={c} snap={snap} open={open} />
                  <span className="ai-tag">{c.undone ? "已還原" : !c.before ? "新增" : c.ref ? "補了書目" : "改了內文"}</span>
                  <span className="grow" />
                  {undoOk && !c.undone && <UndoOne onClick={() => onRestore(c.id)} />}
                </div>
                {(c.body || !c.before) && c.after && <Content json={c.before ? diff(c.after.body, c.before.body) /* 第一個是要看的版本：AI 加的是綠色，拿掉的是紅色 */ : c.after.body} />}
              </div>
            ))}
          </section>
        )}
        {groups.map((g) => (
          <section key={g.id} className="ai-acts">
            <div className="ai-act-group">
              <h3>{(g.board && !g.id.startsWith("db:") && boardPath(g.board)) || g.name}</h3>
              {g.board && snap.boards[g.board] && (
                <button className="link-btn" onClick={() => openBoard(g.board!)}>
                  打開白板
                </button>
              )}
            </div>
            {g.acts.map(row)}
          </section>
        ))}
      </div>
    </div>
  );
}

function Name({ c, snap, open }: { c: CardChange; snap: ReturnType<typeof useSnapshot>; open(id: string): void }) {
  const card = snap.cards[c.id];
  const icon: IconName = (c.after ?? c.before)?.ref ? "ref" : (c.after ?? c.before)?.idea ? "idea" : "card";
  return (
    <button className="ai-name" onClick={() => open(c.id)} title={card ? "打開這張卡片" : "這張卡片已經刪除"}>
      <Icon name={icon} size={16} />
      <span>{card?.name || c.name || "未命名卡片"}</span>
    </button>
  );
}

/** AI 填的值（綠底） */
function Cell({ p, c }: { p: PropDef; c: CardChange }) {
  const card = { id: c.id, props: c.after?.props ?? {} } as unknown as Card;
  return (
    <span className="ai-new">
      <ValueView p={p} card={card} />
    </span>
  );
}

function UndoOne({ onClick }: { onClick(): void }) {
  return (
    <button className="icon-btn ai-undo" title="只還原這一項" aria-label="還原" onClick={onClick}>
      <Icon name="undo" size={16} />
    </button>
  );
}
