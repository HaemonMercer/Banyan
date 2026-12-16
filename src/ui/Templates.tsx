// 模板的畫面（spec「模板」，設計圖 92–92d）：選模板的視窗、存成模板、編輯模板、新增鈕旁的小箭頭。
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { JSONContent } from "@tiptap/core";
import { plain, builtins, boardShape, deleteTemplate, filled, isBuiltin, leftOut, readTemplate, renameTemplate, sameName, saveTemplate, templateBody, templateOf, type TemplateData } from "../store/templates";
import { buildMind, layoutMind } from "../store/mind";
import { isBox, type BoxItem } from "../store/model";
import { UNTRACKED } from "../store/doc";
import { nameOf, type Kind } from "../store/versions";
import { RichEditor } from "../editor/RichEditor";
import { NameDialog } from "../sync/dialogs";
import { Modal } from "../sync/Modal";
import { useApp, useSnapshot, type AppState } from "./app-state";
import { bounds, center } from "./geometry";
import { Icon, type IconName } from "./Icon";
import { MoreMenu, Popover, Tip, type MenuItem } from "./Menu";
import { useFocusKeys } from "./focusKeys";

const KIND_ICON: Record<Kind, IconName> = { card: "card", doc: "doc", board: "board" };
const KIND_NAME: Record<Kind, string> = { card: "卡片", doc: "文件", board: "白板" };
const ALL: Kind[] = ["card", "doc", "board"];

/** 打開選模板的視窗時要的東西 */
export interface TemplateWant {
  kinds: Kind[];
  pick(t: TemplateData): void;
}

/** 從模板新增：make 建立並回傳「打開它」；一步復原 */
export function fromTemplate(app: AppState, kinds: Kind[], make: (t: TemplateData) => () => void) {
  const { store } = app;
  if (store.readOnly) return;
  app.openTemplates({
    kinds,
    pick: (t) => {
      store.undo.stopCapturing();
      const open = make(t);
      store.undo.stopCapturing();
      open();
      app.toast(`已從模板「${t.name}」新增${KIND_NAME[t.kind]}`, { label: "復原", run: () => store.undo.undo() });
    },
  });
}

/** 新增鈕旁邊的小箭頭（設計圖 92b） */
export function FromTemplateButton({ small, onClick }: { small?: boolean; onClick(): void }) {
  return (
    <Popover
      align="right"
      button={(_, toggle) => (
        <button className={`btn primary icon-only new-more${small ? " small" : ""}`} title="更多新增方式" aria-label="更多新增方式" onClick={toggle}>
          <Icon name="chevD" size={14} />
        </button>
      )}
    >
      {(close) => (
        <div className="menu-list">
          <button
            className="from-tmpl"
            onClick={() => {
              close();
              onClick();
            }}
          >
            <Icon name="template" size={16} />
            <span className="grow">從模板新增</span>
          </button>
        </div>
      )}
    </Popover>
  );
}

// ---------- 選模板 ----------

interface Tile {
  id: string;
  kind: Kind;
  name: string;
  updatedAt: number;
}

export function TemplatePicker({ want, onClose }: { want: TemplateWant; onClose(): void }) {
  const app = useApp();
  const { store } = app;
  const snap = useSnapshot(store);
  const [q, setQ] = useState("");
  const [only, setOnly] = useState<Kind | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const match = (t: { kind: Kind; name: string }) => want.kinds.includes(t.kind) && (!only || t.kind === only) && t.name.toLowerCase().includes(q.trim().toLowerCase());
  const mine: Tile[] = Object.values(snap.templates).filter(match).sort((a, b) => b.updatedAt - a.updatedAt);
  const built: Tile[] = builtins().filter(match).map((t) => ({ id: t.id, kind: t.kind, name: t.name, updatedAt: 0 }));
  const all = [...mine, ...built];
  const at = all.some((t) => t.id === sel) ? sel : (all[0]?.id ?? null);

  const pick = (id: string) => {
    const t = readTemplate(store, id);
    if (!t || (t.kind === "board" ? !t.data : !t.body)) return;
    onClose();
    want.pick(t);
  };
  const move = (key: string) => {
    const list = [...(grid.current?.querySelectorAll<HTMLElement>("[data-tmpl]") ?? [])].map((el) => ({ id: el.dataset.tmpl!, r: el.getBoundingClientRect() }));
    const i = list.findIndex((x) => x.id === at);
    if (i < 0) return;
    let to = i + (key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0);
    if (key === "ArrowUp" || key === "ArrowDown") {
      // 上下一列裡最靠近的那一格
      const me = list[i].r;
      const down = key === "ArrowDown";
      const rows = list.map((x) => x.r.top).filter((t) => (down ? t > me.top + 4 : t < me.top - 4));
      if (!rows.length) return;
      const row = down ? Math.min(...rows) : Math.max(...rows);
      let best = Infinity;
      list.forEach((x, n) => {
        const d = Math.abs(x.r.left - me.left);
        if (Math.abs(x.r.top - row) < 4 && d < best) [best, to] = [d, n];
      });
    }
    if (!list[to]) return;
    setSel(list[to].id);
    grid.current?.querySelector(`[data-tmpl="${list[to].id}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const cur = useRef({ move, pick, at, onClose });
  cur.current = { move, pick, at, onClose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 刪除的確認開著、正在改名：交給它們
      if (e.isComposing || document.querySelector(".dialog-title") || (e.target instanceof Element && e.target.closest(".tmpl-rename"))) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") return;
      e.stopPropagation();
      const c = cur.current;
      if (e.key === "Escape") {
        // 開著「⋯」選單時只關選單（選單自己會收到）
        if (!document.querySelector(".tmpl-picker .menu")) c.onClose();
      } else if (!mod && e.key.startsWith("Arrow")) {
        e.preventDefault();
        c.move(e.key);
      } else if (e.key === "Enter" && !(e.target instanceof Element && e.target.closest("button"))) {
        e.preventDefault();
        if (c.at) c.pick(c.at);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const menu = (t: Tile): MenuItem[] => [
    ...(t.kind === "board"
      ? []
      : [
          {
            label: "編輯",
            icon: "pencil" as const,
            onSelect: () => {
              onClose();
              app.editTemplate(t.id);
            },
          },
        ]),
    { label: "重新命名", icon: "pencil", onSelect: () => setRenaming(t.id) },
    { label: "刪除", icon: "trash", danger: true, sep: true, onSelect: () => void removeTemplate(app, t) },
  ];
  const tile = (t: Tile) => (
    <div key={t.id} data-tmpl={t.id} className={`tmpl${t.id === at ? " on" : ""}`} onPointerMove={() => setSel(t.id)}>
      <button className="tmpl-pic" aria-label={t.name} onClick={() => pick(t.id)}>
        <Thumb id={t.id} stamp={t.updatedAt} />
      </button>
      {!isBuiltin(t.id) && !store.readOnly && <MoreMenu title="模板選項" items={menu(t)} />}
      <div className="tmpl-name">
        <Icon name={KIND_ICON[t.kind]} size={14} />
        {renaming === t.id ? (
          <input
            className="tmpl-rename"
            autoFocus
            defaultValue={t.name}
            maxLength={300}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => {
              if (renaming) renameTemplate(store, t.id, e.currentTarget.value);
              setRenaming(null);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") e.currentTarget.value = t.name;
              if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
            }}
          />
        ) : (
          <span>{t.name}</span>
        )}
      </div>
    </div>
  );
  return (
    <div className="dialog-mask" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog tmpl-picker" role="dialog" aria-modal aria-label="選模板">
        <div className="tmpl-top">
          <label className="tmpl-search">
            <Icon name="search" size={16} />
            <input autoFocus placeholder="搜尋模板" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <span className="grow" />
          <button className="icon-btn" title="關閉" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        {want.kinds.length > 1 && (
          <div className="hist-kinds">
            {[null, ...ALL.filter((k) => want.kinds.includes(k))].map((k) => (
              <button key={k ?? "all"} className={only === k ? "on" : ""} aria-pressed={only === k} onClick={() => setOnly(k)}>
                {k ? KIND_NAME[k] : "全部"}
              </button>
            ))}
          </div>
        )}
        <div className="tmpl-scroll" ref={grid}>
          {mine.length > 0 && (
            <>
              <h4>我的</h4>
              <div className="tmpl-grid">{mine.map(tile)}</div>
            </>
          )}
          {built.length > 0 && (
            <>
              <h4>內建</h4>
              <div className="tmpl-grid">{built.map(tile)}</div>
            </>
          )}
          {!all.length && <div className="hist-none">沒有符合的模板</div>}
        </div>
      </div>
    </div>
  );
}

// ---------- 縮圖 ----------

const textOf = (n: JSONContent): string => n.text ?? (n.content ?? []).map(textOf).join("");
/** 前幾行字：清單一項一行，待辦前面有框 */
function linesOf(content: JSONContent[]): string[] {
  return content.flatMap((n) => {
    if (n.type?.endsWith("List")) return (n.content ?? []).map((i) => `${n.type === "taskList" ? "☐" : "•"} ${textOf(i)}`);
    return [textOf(n)];
  }).filter((x) => x.trim() && x !== "•");
}

/** stamp：改了就重畫 */
function Thumb({ id, stamp }: { id: string; stamp: number }) {
  const { store } = useApp();
  return useMemo(() => {
    const t = readTemplate(store, id);
    if (!t) return null;
    if (t.kind === "board") return t.data ? <BoardThumb t={t} /> : null;
    const blocks = plain(filled(t));
    // 文件：名稱下面列章節
    const lines = t.kind === "doc" ? [t.name, ...blocks.filter((b) => b.type === "heading").map(textOf)] : linesOf(blocks);
    return (
      <span className={`tmpl-sheet ${t.kind}`}>
        {lines.slice(0, 6).map((l, i) => (
          <span key={i} className={i ? "" : "head"}>
            {l}
          </span>
        ))}
      </span>
    );
  }, [store, id, stamp]);
}

function BoardThumb({ t }: { t: TemplateData }) {
  const items = boardShape(t);
  const size = (i: BoxItem) => ({ w: i.w, h: i.h ?? (i.type === "node" ? 40 : i.type === "database" ? 320 : i.type === "doc" ? 440 : 110) });
  const spots = layoutMind(items, buildMind(items), size);
  const boxes = Object.values(items)
    .filter((i): i is BoxItem => isBox(i) && !(i.type === "card" && !!i.dbId))
    .map((i) => ({ i, r: spots.get(i.id)?.rect ?? { x: i.x, y: i.y, ...size(i) } }))
    .sort((a, b) => a.i.z - b.i.z);
  const b = bounds(boxes.map((x) => x.r));
  if (!b) return null;
  const pad = Math.max(b.w, b.h) * 0.06;
  const rect = new Map(boxes.map((x) => [x.i.id, x.r]));
  const lines = [
    ...Object.values(items).flatMap((e) => (e.type === "edge" ? [[e.id, e.from, e.to]] : [])),
    ...boxes.flatMap(({ i }) => (i.mindParent && spots.has(i.id) ? [[`m${i.id}`, i.mindParent, i.id]] : [])),
  ];
  return (
    <svg className="tmpl-board" viewBox={`${b.x - pad} ${b.y - pad} ${b.w + pad * 2} ${b.h + pad * 2}`} aria-hidden>
      {lines.map(([k, from, to]) => {
        const a = rect.get(from);
        const z = rect.get(to);
        if (!a || !z) return null;
        const p = center(a);
        const o = center(z);
        return <line key={k} x1={p.x} y1={p.y} x2={o.x} y2={o.y} />;
      })}
      {boxes.map(({ i, r }) => (i.type === "text" ? <rect key={i.id} className="txt" x={r.x} y={r.y} width={r.w * 0.5} height={14} rx={7} /> : <rect key={i.id} className={`c-${i.color}${i.type === "section" ? " sec" : ""}`} x={r.x} y={r.y} width={r.w} height={r.h} rx={12} />))}
    </svg>
  );
}

// ---------- 存成模板 ----------

export function SaveTemplate({ kind, id, onClose }: { kind: Kind; id: string; onClose(): void }) {
  const app = useApp();
  const { store } = app;
  useSnapshot(store);
  const [name, setName] = useState(() => nameOf(store, kind, id));
  const t = useMemo(() => templateOf(store, kind, id), [store, kind, id]);
  const out = kind === "board" ? leftOut(store, id) : null;
  const had = sameName(store, kind, name);
  const ok = !!t && !!name.trim();
  const save = (replace?: string) => {
    if (!t || !ok) return;
    store.undo.stopCapturing();
    saveTemplate(store, t, name, replace);
    store.undo.stopCapturing();
    onClose();
    app.toast(`已存成模板「${name.trim()}」`);
  };
  const missing = [out?.boards && "子白板", out?.links && "連到別處的資料庫"].filter(Boolean).join("、");
  return (
    <Modal onClose={onClose}>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save(had?.id);
        }}
      >
        <div className="dialog-title">存成模板</div>
        <label className="field">
          <input autoFocus aria-label="模板名稱" maxLength={300} value={name} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setName(e.target.value)} />
        </label>
        {had && <div className="dialog-note">已經有「{had.name}」這個{KIND_NAME[kind]}模板。</div>}
        {missing && <div className="dialog-note">{missing}不會存進模板。</div>}
        {!t && <div className="dialog-note">還沒有內容可以存。</div>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          {had && (
            <button type="button" className="btn" disabled={!ok} onClick={() => save()}>
              另存一個
            </button>
          )}
          <button type="submit" className="btn primary" disabled={!ok}>
            {had ? "取代" : "儲存"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- 編輯模板 ----------

/** 名稱和「模板」標記（卡片的專注畫面、文件的全螢幕共用） */
export function TemplateName({ id }: { id: string }) {
  const { store } = useApp();
  const t = useSnapshot(store).templates[id];
  return (
    <span className="hist-name">
      <Icon name="template" size={16} />
      <span>{t?.name}</span>
      <span className="tmpl-badge">模板</span>
    </span>
  );
}

/** 編輯模板時右上的「⋯」 */
export function TemplateMenu({ id, after }: { id: string; after(): void }) {
  const app = useApp();
  const { store } = app;
  const t = useSnapshot(store).templates[id];
  const [naming, setNaming] = useState(false);
  if (!t || store.readOnly) return null;
  const remove = async () => {
    if (await removeTemplate(app, t)) after();
  };
  return (
    <>
      <MoreMenu
        title="模板選項"
        items={[
          { label: "重新命名", icon: "pencil", onSelect: () => setNaming(true) },
          { label: "刪除", icon: "trash", danger: true, sep: true, onSelect: () => void remove() },
        ]}
      />
      {naming && (
        <NameDialog
          title="重新命名模板"
          label="名稱"
          initial={t.name}
          confirm="儲存"
          onClose={() => setNaming(false)}
          onSubmit={async (v) => {
            renameTemplate(store, id, v);
            setNaming(false);
          }}
        />
      )}
    </>
  );
}

/** 先確認再刪除；刪了回傳 true */
async function removeTemplate(app: AppState, t: { id: string; kind: Kind; name: string }): Promise<boolean> {
  const { undo } = app.store;
  if (!(await app.confirm({ title: `刪除模板「${t.name}」？`, body: `用它建立的${KIND_NAME[t.kind]}不受影響。`, confirmLabel: "刪除", danger: true }))) return false;
  undo.stopCapturing();
  deleteTemplate(app.store, t.id);
  undo.stopCapturing();
  app.toast(`已刪除模板「${t.name}」`, { label: "復原", run: () => undo.undo() });
  return true;
}

/** 改了就更新修改時間；不進復原紀錄 */
export function touchTemplate(store: AppState["store"], id: string) {
  if (!store.readOnly) store.doc.transact(() => store.templates.get(id)?.set("updatedAt", Date.now()), UNTRACKED);
}

/** 卡片模板：和卡片的專注編輯一樣的畫面 */
export function TemplateFocus({ id, onClose }: { id: string; onClose(): void }) {
  const app = useApp();
  const { store } = app;
  const body = templateBody(store, id);
  useFocusKeys(onClose);
  if (!body) return null;
  return (
    <div className="focus" role="dialog" aria-label="編輯模板">
      <div className="focus-top">
        <Tip label="返回" shortcut="Esc">
          <button className="icon-btn" onClick={onClose}>
            <Icon name="arrowL" size={16} />
          </button>
        </Tip>
        <TemplateName id={id} />
        <span className="grow" />
        <TemplateMenu id={id} after={onClose} />
      </div>
      <div className="focus-scroll">
        <div className="focus-col">
          <div className="card-doc">
            <RichEditor docId={id} fragment={body} className="panel-text" autoFocus onChange={() => touchTemplate(store, id)} />
          </div>
        </div>
      </div>
    </div>
  );
}
