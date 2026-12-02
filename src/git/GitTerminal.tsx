import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { CloseIcon, TerminalIcon, TrashIcon } from "../editor/icons";
import type { GitAccount } from "./accounts";
import { errText, onCliOutput, runCli, stopCli } from "./api";
import { appendOutput, changesRepo, cliHint, parseCommand, pushHistory } from "./cli";
import { repoName } from "./model";

/**
 * 儲存庫右邊可摺疊的命令列（使用者選的「只有 git 指令」）：打的指令在這個儲存庫裡用 git.exe 執行、帶這個儲存庫的帳號，
 * 輸出一段一段顯示（git 的進度會原地更新），跑完會改儲存庫的指令就重讀狀態。不能互動（編輯器、問帳密），失敗時說明。
 * ↑↓ 歷史、Ctrl+C 停止、Ctrl+L 或 `clear` 清掉。每個儲存庫的紀錄留在記憶體（換分頁、收起來再打開都還在）。
 */

interface Entry {
  id: string;
  line: string;
  out: string;
  /** 結束碼；null 是還在跑 */
  code: number | null;
}

const logs = new Map<string, Entry[]>();
const HISTORY_KEY = "banyan.gitTermHistory";
const WIDTH_KEY = "banyan.gitTermWidth";
const SUGGEST = ["status", "log --oneline -20", "branch -a", "remote -v", "fetch --prune"];

const loadHistory = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const saveLocal = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* 記不住也沒關係 */
  }
};
export const loadTermWidth = () => {
  try {
    return Math.min(900, Math.max(280, Number(localStorage.getItem(WIDTH_KEY)) || 420));
  } catch {
    return 420;
  }
};

let seq = 0;

export function GitTerminal(props: { repo: string; branch: string | null; account: GitAccount | null; reload: () => Promise<void>; onClose: () => void; focusKey: number }) {
  const { repo } = props;
  const [entries, setEntriesRaw] = useState<Entry[]>(() => logs.get(repo) ?? []);
  const setEntries = (fn: (e: Entry[]) => Entry[]) =>
    setEntriesRaw((cur) => {
      const next = fn(cur);
      logs.set(repo, next);
      return next;
    });
  const [text, setText] = useState("");
  const [history, setHistory] = useState(loadHistory);
  const [hi, setHi] = useState<number | null>(null);
  const [width, setWidth] = useState(loadTermWidth);
  const running = entries.find((e) => e.code === null) ?? null;
  const input = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    setEntriesRaw(logs.get(repo) ?? []);
  }, [repo]);

  // 打開、按 Ctrl+` 時把焦點放進輸入框
  useEffect(() => {
    input.current?.focus();
  }, [props.focusKey]);

  // 輸出（所有執行中的指令都從同一個事件來，依 id 分）
  useEffect(
    () =>
      onCliOutput((c) => {
        setEntries((list) => list.map((e) => (e.id === c.id ? { ...e, out: appendOutput(e.out, c.text) } : e)));
      }),
    [repo], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // 在最下面時跟著捲
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [entries]);

  const run = async (line: string) => {
    const p = parseCommand(line);
    setText("");
    setHi(null);
    if (p.kind === "empty") return;
    const h = pushHistory(history, line);
    setHistory(h);
    saveLocal(HISTORY_KEY, JSON.stringify(h));
    if (p.kind === "clear") return setEntries(() => []);
    const id = `cli-${Date.now().toString(36)}-${++seq}`;
    stick.current = true;
    if (p.kind === "error") return setEntries((l) => [...l, { id, line, out: p.message + "\n", code: 2 }]);
    setEntries((l) => [...l, { id, line, out: "", code: null }]);
    let code: number;
    try {
      code = await runCli(repo, id, p.args, props.account);
    } catch (e) {
      setEntries((l) => l.map((x) => (x.id === id ? { ...x, out: appendOutput(x.out, errText(e) + "\n") } : x)));
      code = -1;
    }
    setEntries((l) => l.map((x) => (x.id === id ? { ...x, code } : x)));
    if (changesRepo(p.args)) void props.reload();
  };

  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (!running) void run(text);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (!history.length) return;
      e.preventDefault();
      const up = e.key === "ArrowUp";
      const at = hi === null ? (up ? history.length - 1 : null) : Math.max(0, Math.min(history.length, hi + (up ? -1 : 1)));
      if (at === null || at >= history.length) {
        setHi(null);
        setText("");
      } else {
        setHi(at);
        setText(history[at]);
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && running && !window.getSelection()?.toString()) {
      e.preventDefault();
      void stopCli(running.id);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
      e.preventDefault();
      if (!running) setEntries(() => []);
    } else if (e.key === "Escape") {
      e.preventDefault();
      input.current?.blur();
    }
  };

  const startResize = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const sx = e.clientX;
    const sw = width;
    let w = sw;
    const move = (ev: PointerEvent) => {
      w = Math.min(900, Math.max(280, sw + (sx - ev.clientX)));
      setWidth(w);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      saveLocal(WIDTH_KEY, String(w));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <aside className="gt-term" style={{ width }} aria-label="Command line">
      <div className="gt-term-grip" onPointerDown={startResize} title="Drag to resize" />
      <div className="gt-term-head">
        <TerminalIcon />
        <span className="gt-term-title">Terminal</span>
        <span className="gt-term-cwd" title={repo}>
          {repoName(repo)}
        </span>
        <span className="gt-spacer" />
        <button className="icon-btn" title="Clear (Ctrl+L)" aria-label="Clear" disabled={!entries.length || !!running} onClick={() => setEntries(() => [])}>
          <TrashIcon />
        </button>
        <button className="icon-btn" title="Hide (Ctrl+`)" aria-label="Hide the command line" onClick={props.onClose}>
          <CloseIcon />
        </button>
      </div>
      <div
        className="gt-term-out"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        onClick={() => !window.getSelection()?.toString() && input.current?.focus()}
      >
        {!entries.length && (
          <div className="gt-term-empty">
            <p>Run git commands in this repository{props.account ? " with its account" : ""}. You can leave out “git”.</p>
            <div className="gt-term-sugg">
              {SUGGEST.map((s) => (
                <button key={s} className="gt-term-chip" onClick={() => void run(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {entries.map((e) => {
          const hint = e.code ? cliHint(e.out) : null;
          return (
            <div key={e.id} className={`gt-term-entry${e.code ? " failed" : ""}`}>
              <button className="gt-term-cmd" title="Put this command back in the input" onClick={() => (setText(e.line), input.current?.focus())}>
                <span className="gt-term-prompt">❯</span> {e.line}
              </button>
              {e.out && <pre className="gt-term-text">{e.out}</pre>}
              {e.code === null ? (
                <div className="gt-term-run">
                  <span className="gt-term-dot" /> Running…
                  <button className="tk-link" onClick={() => void stopCli(e.id)}>
                    Stop (Ctrl+C)
                  </button>
                </div>
              ) : e.code !== 0 ? (
                <div className="gt-term-code">
                  Exited with code {e.code}
                  {hint && <div className="gt-term-hint">{hint}</div>}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <label className="gt-term-in">
        <span className="gt-term-ps" title={props.branch ? `On ${props.branch}` : "Detached HEAD"}>
          {props.branch ? `(${props.branch})` : "(detached)"} git
        </span>
        <input
          ref={input}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setHi(null);
          }}
          onKeyDown={onKey}
          placeholder={running ? "Running… Ctrl+C to stop" : "status"}
          aria-label="git command"
          spellCheck={false}
          autoComplete="off"
          data-no-assist
          data-no-predict
        />
      </label>
    </aside>
  );
}
