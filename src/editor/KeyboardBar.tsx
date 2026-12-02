import { useSyncExternalStore, type ReactNode } from "react";
import { TaskIcon } from "../bujo/TaskGlyph";
import { editorBus, type EditorCommands } from "./Editor";
import { ArrowDownIcon, CheckboxIcon, ImageIcon, IndentIcon, LinkIcon, OutdentIcon, RedoIcon, UndoIcon } from "./icons";

/**
 * 手機的鍵盤工具列（`Design/Mobile.md` 5.3 第 3 項）：編輯中時貼在螢幕鍵盤上方（App 放在主欄最下面，
 * viewport 的 `interactive-widget=resizes-content` 讓鍵盤開著時主欄變矮），只在 560px 以下的觸控裝置顯示（shell.css）。
 * 指令一律經過 `editorBus` 交給最後操作的編輯器；按鈕在 pointerdown／mousedown 時 preventDefault，焦點留在編輯中的區塊。
 */

/** 在編輯中的區塊游標處打字（和真的打字一樣經過 beforeinput／input，斜線選單、`[[` 的頁面建議照常出現） */
function typeText(text: string) {
  document.execCommand("insertText", false, text);
}

/** 游標前一個字：斜線選單要在行首或空白後才會開 */
function charBeforeCaret(): string {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return "";
  const r = sel.getRangeAt(0).cloneRange();
  const host = (r.startContainer instanceof Element ? r.startContainer : r.startContainer.parentElement)?.closest("[contenteditable]");
  if (!host) return "";
  r.setStart(host, 0);
  return r.toString().slice(-1);
}

export function KeyboardBar() {
  const status = useSyncExternalStore(editorBus.subscribe, editorBus.status);
  if (!status.editing) return null;
  const run = (fn: (c: EditorCommands) => void) => editorBus.run(null, fn);
  const keep = (e: { preventDefault: () => void }) => e.preventDefault();
  const btn = (label: string, icon: ReactNode, act: () => void, on = false) => (
    <button key={label} className={`kb-btn${on ? " on" : ""}`} aria-label={label} title={label} onPointerDown={keep} onMouseDown={keep} onClick={act}>
      {icon}
    </button>
  );
  const toggle = (t: "task" | "todo") => run((c) => c.turnInto(status.type === t ? "paragraph" : t));
  return (
    <div className="kb-bar editor-ui" role="toolbar" aria-label="Editing">
      <div className="kb-scroll">
        {btn("Outdent", <OutdentIcon />, () => run((c) => c.indent(true)))}
        {btn("Indent", <IndentIcon />, () => run((c) => c.indent(false)))}
        {btn("Task", <TaskIcon state="open" size={18} />, () => toggle("task"), status.type === "task")}
        {btn("Checkbox", <CheckboxIcon />, () => toggle("todo"), status.type === "todo")}
        {btn("Link to a page", <LinkIcon />, () => typeText("[["))}
        {btn("Blocks", <span className="kb-text">/</span>, () => typeText(/^$|\s/.test(charBeforeCaret()) ? "/" : " /"))}
        {btn("Image", <ImageIcon />, () => run((c) => c.insertImage("upload")))}
        {btn("Undo", <UndoIcon />, () => run((c) => c.undo()))}
        {btn("Redo", <RedoIcon />, () => run((c) => c.redo()))}
      </div>
      {btn("Done", <ArrowDownIcon />, () => run((c) => c.release()))}
    </div>
  );
}
