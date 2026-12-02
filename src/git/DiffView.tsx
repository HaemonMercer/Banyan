import { Fragment, useEffect, useState } from "react";
import { hunkPatch, isChange, type DiffFile } from "./diff";

export type DiffMode = "unstaged" | "staged" | "untracked" | "commit";

/** 一次最多畫幾行（大檔案先畫一部分） */
const LIMIT = 3000;

/**
 * 差異（unified，參考 Fork）：每一段上方有「Stage hunk／Unstage hunk／Discard hunk」；點行號選行
 * （Shift 選一段），選了行之後按鈕變成只處理選的那幾行（`hunkPatch`）。
 */
export function DiffView(props: {
  files: DiffFile[] | null;
  error?: string | null;
  mode: DiffMode;
  /** 套用 patch：stage（正著套到索引）、unstage（反著套到索引）、discard（反著套到工作目錄） */
  onPatch?: (patch: string, action: "stage" | "unstage" | "discard") => void;
  empty?: string;
}) {
  const [picked, setPicked] = useState<Map<number, Set<number>>>(new Map());
  const [anchor, setAnchor] = useState<[number, number] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    setPicked(new Map());
    setAnchor(null);
    setAll(false);
  }, [props.files]);

  if (props.error) return <div className="gd-empty">{props.error}</div>;
  if (!props.files) return <div className="gd-empty gd-loading">Loading…</div>;
  const files = props.files;
  if (!files.length || files.every((f) => !f.hunks.length && !f.binary)) return <div className="gd-empty">{props.empty ?? "No changes in this file."}</div>;

  const toggle = (h: number, i: number, shift: boolean) => {
    setPicked((m) => {
      const next = new Map(m);
      const set = new Set(next.get(h) ?? []);
      const lines = files[0].hunks[h].lines;
      if (shift && anchor && anchor[0] === h) {
        const [a, b] = [Math.min(anchor[1], i), Math.max(anchor[1], i)];
        for (let k = a; k <= b; k++) if (isChange(lines[k])) set.add(k);
      } else if (set.has(i)) set.delete(i);
      else set.add(i);
      if (set.size) next.set(h, set);
      else next.delete(h);
      return next;
    });
    setAnchor([h, i]);
  };

  const act = (fi: number, h: number, action: "stage" | "unstage" | "discard") => {
    const sel = fi === 0 ? picked.get(h) : undefined;
    const patch = hunkPatch(files[fi], h, sel, action !== "stage");
    if (patch) props.onPatch?.(patch, action);
  };

  let budget = all ? Infinity : LIMIT;
  const editable = !!props.onPatch && (props.mode === "unstaged" || props.mode === "staged");
  return (
    <div className="gd">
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
                  const pick = editable && isChange(l);
                  return (
                    <div
                      key={i}
                      className={`gd-line ${l.kind}${on ? " on" : ""}${pick ? " pickable" : ""}`}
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
