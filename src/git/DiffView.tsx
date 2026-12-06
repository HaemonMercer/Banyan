import { Fragment, useEffect, useRef, useState } from "react";
import { hunkPatch, isChange, type DiffFile, type DiffLine } from "./diff";

export type DiffMode = "unstaged" | "staged" | "untracked" | "commit";

/** 一次最多畫幾行（大檔案先畫一部分） */
const LIMIT = 3000;

/**
 * 差異（unified，參考 Fork）：每一段上方有「Stage hunk／Unstage hunk／Discard hunk」；點行號選行
 * （Shift 選一段），選了行之後按鈕變成只處理選的那幾行（`hunkPatch`）。
 * 提交的差異（mode commit）給了 onQuote 時：一樣點行號選行，每段上方是「Add to note」（選的行或整段，只算這個提交版本裡有的行）；
 * focus 是筆記的程式碼引用指到的行（新檔的行號），標出來並捲到第一行。
 */
export function DiffView(props: {
  files: DiffFile[] | null;
  error?: string | null;
  mode: DiffMode;
  /** 套用 patch：stage（正著套到索引）、unstage（反著套到索引）、discard（反著套到工作目錄） */
  onPatch?: (patch: string, action: "stage" | "unstage" | "discard") => void;
  empty?: string;
  /** 提交的差異：把選的行（或整段）放進筆記；lines 只有這個提交版本裡有的行（前後文與新增） */
  onQuote?: (file: DiffFile, lines: DiffLine[]) => void;
  /** 標出這幾行（新檔的行號，含頭尾） */
  focus?: { start: number; end: number } | null;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Map<number, Set<number>>>(new Map());
  const [anchor, setAnchor] = useState<[number, number] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    setPicked(new Map());
    setAnchor(null);
    setAll(false);
  }, [props.files]);
  // 程式碼引用指到的行：捲到第一行（大檔案先整個畫出來）
  const focusKey = props.focus ? `${props.focus.start}-${props.focus.end}` : "";
  useEffect(() => {
    if (!focusKey) return;
    setAll(true);
    requestAnimationFrame(() => root.current?.querySelector(".gd-line.focus")?.scrollIntoView({ block: "center" }));
  }, [focusKey, props.files]);

  if (props.error) return <div className="gd-empty">{props.error}</div>;
  if (!props.files) return <div className="gd-empty gd-loading">Loading…</div>;
  const files = props.files;
  if (!files.length || files.every((f) => !f.hunks.length && !f.binary)) return <div className="gd-empty">{props.empty ?? "No changes in this file."}</div>;

  const quoting = props.mode === "commit" && !!props.onQuote;
  /** 能選的行：暫存時是改了的行；放進筆記時是這個提交版本裡有的行 */
  const canPick = (l: DiffLine) => (quoting ? l.new !== undefined : isChange(l));
  const toggle = (h: number, i: number, shift: boolean) => {
    setPicked((m) => {
      const next = new Map(m);
      const set = new Set(next.get(h) ?? []);
      const lines = files[0].hunks[h].lines;
      if (shift && anchor && anchor[0] === h) {
        const [a, b] = [Math.min(anchor[1], i), Math.max(anchor[1], i)];
        for (let k = a; k <= b; k++) if (canPick(lines[k])) set.add(k);
      } else if (set.has(i)) set.delete(i);
      else set.add(i);
      if (set.size) next.set(h, set);
      else next.delete(h);
      return next;
    });
    setAnchor([h, i]);
  };

  const quote = (fi: number, h: number) => {
    const f = files[fi];
    const sel = fi === 0 ? picked.get(h) : undefined;
    const lines = f.hunks[h].lines.filter((l, i) => l.new !== undefined && (!sel || sel.has(i)));
    if (!lines.length) return;
    props.onQuote?.(f, lines);
    setPicked(new Map());
  };

  const act = (fi: number, h: number, action: "stage" | "unstage" | "discard") => {
    const sel = fi === 0 ? picked.get(h) : undefined;
    const patch = hunkPatch(files[fi], h, sel, action !== "stage");
    if (patch) props.onPatch?.(patch, action);
  };

  let budget = all ? Infinity : LIMIT;
  const editable = !!props.onPatch && (props.mode === "unstaged" || props.mode === "staged");
  return (
    <div className="gd" ref={root}>
      {files.map((f, fi) => (
        <Fragment key={fi}>
          {files.length > 1 && <div className="gd-file">{f.newPath ?? f.oldPath}</div>}
          {f.binary && <div className="gd-empty">Binary file — no text to compare.</div>}
          {f.hunks.map((h, hi) => {
            if (budget <= 0) return null;
            const sel = fi === 0 ? picked.get(hi) : undefined;
            const n = sel?.size ?? 0;
            const lines = h.lines.slice(0, budget);
            budget -= lines.length;
            return (
              <div className="gd-hunk" key={hi}>
                <div className="gd-hunk-head">
                  <span className="gd-hunk-range">{h.header.replace(/^(@@[^@]*@@).*$/, "$1")}</span>
                  <span className="gd-hunk-ctx">{h.header.replace(/^@@[^@]*@@\s?/, "")}</span>
                  {quoting && (
                    <span className="gd-hunk-acts">
                      <button className="gd-btn" onClick={() => quote(fi, hi)} title="Reference these lines in this commit's note, with the code">
                        {n ? `Add ${n} line${n > 1 ? "s" : ""} to note` : "Add to note"}
                      </button>
                    </span>
                  )}
                  {editable && (
                    <span className="gd-hunk-acts">
                      {props.mode === "unstaged" && (
                        <>
                          <button className="gd-btn" onClick={() => act(fi, hi, "discard")} title="Throw away these changes in the working folder">
                            {n ? `Discard ${n} line${n > 1 ? "s" : ""}` : "Discard hunk"}
                          </button>
                          <button className="gd-btn primary" onClick={() => act(fi, hi, "stage")}>
                            {n ? `Stage ${n} line${n > 1 ? "s" : ""}` : "Stage hunk"}
                          </button>
                        </>
                      )}
                      {props.mode === "staged" && (
                        <button className="gd-btn" onClick={() => act(fi, hi, "unstage")}>
                          {n ? `Unstage ${n} line${n > 1 ? "s" : ""}` : "Unstage hunk"}
                        </button>
                      )}
                    </span>
                  )}
                </div>
                {lines.map((l, i) => {
                  const on = !!sel?.has(i);
                  const pick = (editable || quoting) && canPick(l);
                  const focus = !!props.focus && l.new !== undefined && l.new >= props.focus.start && l.new <= props.focus.end;
                  return (
                    <div
                      key={i}
                      className={`gd-line ${l.kind}${on ? " on" : ""}${pick ? " pickable" : ""}${focus ? " focus" : ""}`}
                      onPointerDown={pick ? (e) => (e.button === 0 ? (e.preventDefault(), toggle(hi, i, e.shiftKey)) : undefined) : undefined}
                      title={pick ? "Click to select this line (Shift for a range)" : undefined}
                    >
                      <span className="gd-no">{l.old ?? ""}</span>
                      <span className="gd-no">{l.new ?? ""}</span>
                      <span className="gd-sign">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</span>
                      <span className="gd-text">{l.text || " "}</span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </Fragment>
      ))}
      {budget <= 0 && !all && (
        <button className="gd-more" onClick={() => setAll(true)}>
          Show the whole diff
        </button>
      )}
    </div>
  );
}
