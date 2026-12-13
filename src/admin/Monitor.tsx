// 監控頁（設計圖 42、42b）。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Chart } from "./Chart";
import { ago, bytes, clock, uptime, when, type EventPage, type History, type Overview, type Range } from "./types";

const RANGES: [Range, string][] = [["1h", "1 小時"], ["24h", "24 小時"], ["7d", "7 天"]];
const MB = 1024 ** 2;

export function StatusIcon({ level, size = 20 }: { level: "ok" | "warn" | "bad"; size?: number }) {
  return (
    <svg className={`status ${level}`} width={size} height={size} viewBox="0 0 20 20" aria-hidden>
      {level === "warn" ? <path d="M10 0.500L20 19H0Z" /> : <circle cx="10" cy="10" r="10" />}
      <g stroke="#fff" strokeWidth="2" fill="none">
        {level === "ok" ? <path d="M5.500 10.200l3 3 6-6.400" /> : level === "bad" ? <path d="M6.200 6.200l7.600 7.600M13.800 6.200l-7.600 7.600" /> : <path d="M10 6.500V13M10 15v2" />}
      </g>
    </svg>
  );
}

export function Segments<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange(v: T): void; label: string }) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} className={v === value ? "on" : ""} aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function Monitor({ o, at, offline, history, range, onRange, events, problemsOnly, onProblemsOnly, onMore, onBackup, onQuota }: {
  o: Overview;
  at: number;
  offline: boolean;
  history: History | null;
  range: Range;
  onRange(r: Range): void;
  events: EventPage | null;
  problemsOnly: boolean;
  onProblemsOnly(v: boolean): void;
  onMore(): void;
  onBackup(): Promise<void>;
  onQuota(ws: string, gb: number | null): Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const bad = o.problems.some((p) => p.level === "bad");
  const level = offline || bad ? "bad" : o.problems.length ? "warn" : "ok";
  const title = offline ? "連不上伺服器" : bad ? "伺服器有問題" : o.problems.length ? `有 ${o.problems.length} 件事要注意` : "運作正常";
  const backup = async () => {
    setBusy(true);
    await onBackup();
    setBusy(false);
  };
  const diskLevel = !o.disk ? "" : o.disk.free < 1024 * MB ? "bad" : o.disk.free < 10 * 1024 * MB ? "warn" : "";
  const point = (i: number, scale = 1): [number, number][] => history?.points.map((p) => [p[0], p[i] / scale]) ?? [];
  const chart = { span: history?.span ?? 0, step: history?.step ?? 0, now: o.now };
  return (
    <div className={`admin-page${offline ? " offline" : ""}`}>
      <div className="admin-status" role="status">
        <StatusIcon level={level} />
        <h1>{title}</h1>
        <small>{offline ? `最後更新 ${clock(at)}` : `已運作 ${uptime(o.now - o.started)}`}</small>
      </div>
      {!offline && o.problems.length > 0 && (
        <ul className="admin-card problems">
          {o.problems.map((p) => (
            <li key={p.text}>
              <StatusIcon level={p.level} size={18} />
              <span className="grow">{p.text}</span>
              <small>{[p.note, p.at && ago(p.at)].filter(Boolean).join(" ")}</small>
            </li>
          ))}
        </ul>
      )}

      <div className="stats">
        <Stat label="在線人數" value={`${o.online} 人`} note={`${o.windows} 個視窗`} />
        <Stat label="資料" value={bytes(o.dataSize)} note={`${o.workspaces.length} 個工作區`} />
        <Stat label="硬碟剩餘" value={o.disk ? bytes(o.disk.free) : "—"} note={o.disk ? `共 ${bytes(o.disk.total)}` : ""} level={diskLevel} />
        <div className="admin-card stat">
          <span>上次備份</span>
          <b>{o.backup.last ? when(o.backup.last) : "還沒有"}</b>
          <div className="stat-foot">
            <small className={o.backup.failed ? "bad" : ""}>{busy ? "" : o.backup.failed ? "備份失敗" : o.backup.last ? "成功" : ""}</small>
            <button className="btn small" disabled={busy || offline} onClick={() => void backup()}>
              {busy ? "備份中…" : "立即備份"}
            </button>
          </div>
        </div>
      </div>

      <div className="admin-head">
        <h2>使用狀況</h2>
        <Segments label="時間範圍" value={range} options={RANGES} onChange={onRange} />
      </div>
      <div className="charts">
        <Chart {...chart} title="CPU" value={o.cpu === null ? "—" : `${Math.round(o.cpu)}%`} points={point(1)} min={10} format={(v) => `${v < 10 ? +v.toFixed(1) : Math.round(v)}%`} />
        <Chart {...chart} title="記憶體" value={bytes(o.memory)} points={point(2, MB)} min={100} format={(v) => `${Math.round(v)} MB`} tick={(v) => String(v)} />
        <Chart {...chart} title="在線人數" value={`${o.online} 人`} points={point(3)} min={2} format={(v) => `${v} 人`} tick={(v) => String(v)} whole />
        <Chart {...chart} title="每分鐘修改次數" value={o.edits === null ? "—" : `${o.edits} 次`} points={point(4)} min={10} format={(v) => `${v < 10 ? +v.toFixed(1) : Math.round(v)} 次`} tick={(v) => String(v)} />
      </div>

      <div className="admin-head">
        <h2>工作區</h2>
      </div>
      {o.workspaces.length ? (
        <div className="admin-card admin-scroll">
          <table>
            <thead>
              <tr><th>名稱</th><th>成員</th><th>在線</th><th>大小</th><th>圖片</th><th>最後修改</th></tr>
            </thead>
            <tbody>
              {o.workspaces.map((w) => (
                <tr key={w.id}><td>{w.name}</td><td>{w.members}</td><td>{w.online}</td><td>{bytes(w.size)}</td><td><QuotaCell w={w} fallback={o.mediaQuota} disabled={offline} onSave={(gb) => onQuota(w.id, gb)} /></td><td>{ago(w.edited)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="admin-card admin-none">還沒有工作區</div>
      )}

      <div className="admin-head">
        <h2>紀錄</h2>
        <Segments label="顯示哪些紀錄" value={problemsOnly ? "bad" : "all"} options={[["all", "全部"], ["bad", "只看問題"]]} onChange={(v) => onProblemsOnly(v === "bad")} />
      </div>
      {events?.events.length ? (
        <ul className="admin-card events">
          {events.events.map((e) => (
            <li key={e.id}>
              <time>{when(e.t)}</time>
              <i className={`dot ${e.level}`} />
              <span className="grow">{e.text}</span>
              {e.n > 1 && <small>{e.n} 次</small>}
            </li>
          ))}
          {events.more && <li><button className="link-btn" onClick={onMore}>更多</button></li>}
        </ul>
      ) : (
        events && <div className="admin-card admin-none">{problemsOnly ? "沒有問題" : "還沒有紀錄"}</div>
      )}
    </div>
  );
}

function Stat({ label, value, note, level = "" }: { label: string; value: string; note: string; level?: string }) {
  return (
    <div className="admin-card stat">
      <span>{label}</span>
      <b className={level}>{value}</b>
      <small>{note}</small>
    </div>
  );
}

const GB = 1024 ** 3;
/** 上限的數字：最多兩位小數 */
const gbOf = (n: number) => String(+(n / GB).toFixed(2));

/** 工作區的圖片空間（設計圖 42f）：已用 / 上限，點了打開小視窗改上限 */
function QuotaCell({ w, fallback, disabled, onSave }: { w: Overview["workspaces"][number]; fallback: number; disabled: boolean; onSave(gb: number | null): Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const full = w.mediaUsed >= w.mediaQuota * 0.9;
  return (
    <>
      <button ref={ref} className={`quota-cell${full ? " bad" : ""}${open ? " on" : ""}`} disabled={disabled} onClick={() => setOpen(!open)}>
        {bytes(w.mediaUsed)} / {bytes(w.mediaQuota)}
      </button>
      {open && ref.current && <QuotaPop anchor={ref.current} w={w} fallback={fallback} onClose={() => setOpen(false)} onSave={onSave} />}
    </>
  );
}

function QuotaPop({ anchor, w, fallback, onClose, onSave }: { anchor: HTMLElement; w: Overview["workspaces"][number]; fallback: number; onClose(): void; onSave(gb: number | null): Promise<boolean> }) {
  const [value, setValue] = useState(gbOf(w.mediaQuota));
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const gb = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(gb) && gb >= 0.1 && gb <= 10000;

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const width = box.current?.offsetWidth ?? 300;
    setPos({ left: Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8)), top: r.bottom + 4 });
  }, [anchor]);
  useEffect(() => {
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !anchor.contains(e.target as Node) && onClose();
    const scroll = () => onClose();
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("scroll", scroll, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [anchor, onClose]);

  const save = async (v: number | null) => {
    if (busy || (v !== null && !valid)) return;
    setBusy(true);
    const ok = await onSave(v);
    setBusy(false);
    if (ok) onClose();
  };

  return createPortal(
    <div ref={box} className="quota-pop" style={pos ?? { visibility: "hidden" }} role="dialog" aria-label={`${w.name}的圖片空間`}>
      <b>{w.name}的圖片空間</b>
      <small>已用 {bytes(w.mediaUsed)}</small>
      <div className="quota-input">
        <input
          autoFocus
          inputMode="decimal"
          value={value}
          aria-invalid={!valid}
          onChange={(e) => setValue(e.target.value)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") void save(gb);
            if (e.key === "Escape") onClose();
          }}
        />
        <span>GB</span>
      </div>
      {!w.mediaDefault && (
        <button className="quota-default" disabled={busy} onClick={() => void save(null)}>
          用預設（{gbOf(fallback)} GB）
        </button>
      )}
      <div className="quota-foot">
        <button className="btn small" onClick={onClose}>取消</button>
        <button className="btn small primary" disabled={!valid || busy} onClick={() => void save(gb)}>儲存</button>
      </div>
    </div>,
    document.body,
  );
}
