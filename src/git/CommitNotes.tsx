import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { Editor, editorBus } from "../editor/Editor";
import { CodeIcon, CopyIcon, NoteIcon, PlusIcon, TrashIcon } from "../editor/icons";
import { toast } from "../ui/dialogs";
import { Menu, MenuRow, MenuSep } from "../ui/Menu";
import { CODE_SCHEME, parseCodeHref, type CodeRef } from "./codeRef";
import { CodeCard, CodePicker } from "./CodeRefUi";
import type { CommitFile, Remote } from "./model";
import { addNote, appendMarkdown, editNote, insertNote, moveNote, notesOf, noteTitle, removeNote, type NoteDoc, type RepoNotes } from "./notes";
import { changeNotes } from "./useNotes";

/**
 * 一個提交的筆記（History 右邊的 Note 分頁），參考 Desk 的 Dock：上面一排分頁是這個提交的每份筆記
 * （+ 新增、連按兩下改名、拖曳排順序、右鍵 Rename／Duplicate／Delete），下面是 Desk 筆記同一個 `Editor`。
 * 筆記可以引用程式碼（`codeRef.ts`，介面在 `CodeRefUi.tsx`）：分頁列右邊的 Code 挑檔案、在預覽上選行，
 * 差異與整個檔案上選行按「Add to note」；滑過引用是預覽卡，點了由 `onOpenCode` 在 Changes 打開那個檔案、標出那幾行。
 */

/** 每個提交上次看的是哪一份筆記（這次開著 App 時記得） */
const lastActive = new Map<string, string>();
const activeKey = (repo: string, sha: string) => `${repo}\n${sha.toLowerCase()}`;

/** 下次打開這個提交的筆記時先看哪一份（Notes 頁點了筆記、再到 History 看） */
export function showNote(repo: string, sha: string, id: string) {
  lastActive.set(activeKey(repo, sha), id);
}

/** 現在要放東西進去的筆記：上次看的、第一份；都沒有就新增一份 */
function targetNote(repo: string, sha: string, list: NoteDoc[]): { list: NoteDoc[]; id: string } {
  const id = lastActive.get(activeKey(repo, sha));
  if (id && list.some((n) => n.id === id)) return { list, id };
  if (list.length) return { list, id: list[0].id };
  const [next, doc] = addNote(list, Date.now());
  return { list: next, id: doc.id };
}

/** 在提交現在的筆記最後接一段 Markdown（差異的「Add to note」）；回傳筆記的標題 */
export function addToNote(repo: string, sha: string, md: string): string {
  let title = "Note";
  changeNotes(repo, sha, (before) => {
    const { list, id } = targetNote(repo, sha, before);
    lastActive.set(activeKey(repo, sha), id);
    const doc = list.find((n) => n.id === id)!;
    title = noteTitle(doc);
    return editNote(list, id, { text: appendMarkdown(doc.text, md) }, Date.now());
  });
  return title;
}

export function CommitNotes(props: {
  repo: string;
  sha: string;
  /** 這個儲存庫的筆記（讀好了才畫這個元件） */
  notes: RepoNotes;
  /** 這個提交改了的檔案（挑檔案時排前面） */
  files: CommitFile[] | null;
  /** 點了筆記裡的程式碼引用 */
  onOpenCode: (ref: CodeRef) => void;
  /** 遠端（預覽卡複製網頁連結） */
  remotes: Remote[];
  /** 要看的那份（Notes 頁選的；換了才切過去） */
  show?: string;
  /** 換到另一份筆記時（Notes 頁的清單跟著選） */
  onActive?: (id: string) => void;
}) {
  const { repo, sha } = props;
  const list = notesOf(props.notes, sha);
  const key = activeKey(repo, sha);
  const [active, setActiveRaw] = useState(() => lastActive.get(key) ?? "");
  const setActive = (id: string) => {
    lastActive.set(key, id);
    setActiveRaw(id);
    props.onActive?.(id);
  };
  useEffect(() => {
    if (props.show && props.show !== active) {
      lastActive.set(key, props.show);
      setActiveRaw(props.show);
    }
  }, [props.show]); // eslint-disable-line react-hooks/exhaustive-deps
  // 一份都沒有時是草稿：打字才新增（id 和新增的那份一樣，編輯器不會重建）
  const current = list.find((n) => n.id === active) ?? list[0] ?? null;
  const draftId = "n1";
  const shownId = current?.id ?? draftId;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [picker, setPicker] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const codeBtn = useRef<HTMLButtonElement>(null);

  const change = (fn: (l: NoteDoc[]) => NoteDoc[]) => changeNotes(repo, sha, fn);
  const onText = (md: string) => {
    if (current) return void change((l) => editNote(l, current.id, { text: md }, Date.now()));
    if (!md.trim()) return;
    change((l) => {
      const [next, doc] = addNote(l, Date.now(), { text: md });
      setActive(doc.id);
      return next;
    });
  };
  const add = () => {
    change((l) => {
      const [next, doc] = addNote(l, Date.now(), { after: current?.id });
      setActive(doc.id);
      setRenaming(doc.id);
      return next;
    });
  };
  const duplicate = (id: string) => {
    change((l) => {
      const src = l.find((n) => n.id === id);
      if (!src) return l;
      const [next, doc] = addNote(l, Date.now(), { title: `${noteTitle(src)} copy`, text: src.text, after: id });
      setActive(doc.id);
      return next;
    });
  };
  const remove = (id: string) => {
    let gone: NoteDoc | null = null;
    let at = -1;
    change((l) => {
      const [next, doc, i] = removeNote(l, id);
      gone = doc;
      at = i;
      return next;
    });
    const doc = gone as NoteDoc | null;
    if (!doc) return;
    toast({
      text: `Deleted “${noteTitle(doc)}”`,
      action: { label: "Undo", run: () => (change((l) => insertNote(l, doc, at)), setActive(doc.id)) },
    });
  };
  const rename = (id: string, title: string) => {
    setRenaming(null);
    change((l) => editNote(l, id, { title: title.trim() }, Date.now()));
  };

  /* ─── 拖曳分頁排順序（指標事件，`data-note-tab`） ─── */
  const [drag, setDrag] = useState<{ id: string; at: number } | null>(null);
  const startDrag = (e: PointerEvent, id: string) => {
    if (e.button !== 0 || renaming) return;
    const x0 = e.clientX;
    let moving = false;
    const indexAt = (x: number) => {
      const tabs = [...(body.current?.parentElement?.querySelectorAll<HTMLElement>("[data-note-tab]") ?? [])];
      const i = tabs.findIndex((t) => {
        const r = t.getBoundingClientRect();
        return x < r.left + r.width / 2;
      });
      return i < 0 ? tabs.length : i;
    };
    const move = (ev: globalThis.PointerEvent) => {
      if (!moving && Math.abs(ev.clientX - x0) < 5) return;
      moving = true;
      setDrag({ id, at: indexAt(ev.clientX) });
    };
    const up = (ev: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDrag(null);
      if (moving && ev.type === "pointerup") change((l) => moveNote(l, id, indexAt(ev.clientX)));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  /* ─── 筆記裡的程式碼引用：在捕捉階段攔下來（編輯器在 mousedown 開始編輯）。
   * 沒在編輯的區塊點一下就打開；編輯中的區塊要 Ctrl／⌘＋點（一般點是放游標） ─── */
  const codeAt = (e: MouseEvent | PointerEvent) => {
    const a = (e.target as HTMLElement).closest?.(`a[href^="${CODE_SCHEME}"]`);
    if (!a) return null;
    if (a.closest('[contenteditable="true"]') && !(e.ctrlKey || e.metaKey)) return null;
    return parseCodeHref(a.getAttribute("href"));
  };
  const onCodeDown = (e: MouseEvent | PointerEvent) => {
    if (e.button !== 0 || !codeAt(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onCodeClick = (e: MouseEvent) => {
    const ref = codeAt(e);
    if (!ref) return;
    e.preventDefault();
    e.stopPropagation();
    clear(showT);
    setCard(null);
    props.onOpenCode(ref);
  };

  /* ─── 滑過引用：稍等一下出現預覽卡；離開引用和卡片一下子才收起來（可以移到卡片上按按鈕） ─── */
  const [card, setCard] = useState<{ code: CodeRef; href: string; at: { x: number; y: number; bottom: number } } | null>(null);
  const showT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = (t: typeof showT) => {
    if (t.current) clearTimeout(t.current);
    t.current = null;
  };
  const hideLater = () => {
    clear(hideT);
    hideT.current = setTimeout(() => setCard(null), 250);
  };
  useEffect(() => () => (clear(showT), clear(hideT)), []);
  const codeLink = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLAnchorElement>(`a[href^="${CODE_SCHEME}"]`) : null);
  const onOver = (e: PointerEvent) => {
    const a = codeLink(e.target);
    if (!a || e.pointerType === "touch") return;
    clear(hideT);
    const href = a.getAttribute("href") ?? "";
    if (card?.href === href) return;
    clear(showT);
    showT.current = setTimeout(() => {
      const code = parseCodeHref(href);
      if (!code || !a.isConnected) return;
      const r = a.getBoundingClientRect();
      setCard({ code, href, at: { x: r.left, y: r.top, bottom: r.bottom } });
    }, 350);
  };
  const onOut = (e: PointerEvent) => {
    const a = codeLink(e.target);
    if (!a || (e.relatedTarget instanceof Node && a.contains(e.relatedTarget))) return;
    clear(showT);
    hideLater();
  };

  /** 挑好的程式碼引用：編輯中就放在編輯的區塊後面，否則接在最後 */
  const insert = (md: string) => {
    setPicker(false);
    if (current && body.current && editorBus.run(body.current, (c) => c.insertMarkdown(md))) return;
    onText(appendMarkdown(current?.text ?? "", md));
  };

  return (
    <div className="gn">
      <div className="gn-bar">
        <div className="gn-tabs" role="tablist" aria-label="Notes on this commit">
          {(list.length ? list : [null]).map((n, i) => {
            const id = n?.id ?? draftId;
            const on = id === shownId;
            return (
              <div
                key={id}
                data-note-tab={id}
                role="tab"
                aria-selected={on}
                className={`gn-tab${on ? " on" : ""}${drag?.id === id ? " moving" : ""}${drag && drag.at === i && drag.id !== id ? " drop-before" : ""}`}
                title={n ? `${noteTitle(n)} — double-click to rename` : "Start typing to add a note"}
                onPointerDown={(e) => n && (setActive(id), startDrag(e, id))}
                onDoubleClick={() => n && setRenaming(id)}
                onContextMenu={(e) => {
                  if (!n) return;
                  e.preventDefault();
                  setActive(id);
                  setMenu({ x: e.clientX, y: e.clientY, id });
                }}
              >
                <NoteIcon />
                {renaming === id && n ? (
                  <input
                    className="gn-rename"
                    autoFocus
                    defaultValue={n.title}
                    placeholder="Untitled"
                    onFocus={(e) => e.currentTarget.select()}
                    onPointerDown={(e) => e.stopPropagation()}
                    onBlur={(e) => rename(id, e.currentTarget.value)}
                    onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                      else if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        setRenaming(null);
                      }
                    }}
                  />
                ) : (
                  <span className="gn-title">{n ? noteTitle(n) : "Note"}</span>
                )}
              </div>
            );
          })}
          {drag && drag.at === list.length && <span className="gn-drop-end" />}
          <button className="icon-btn gn-add" onClick={add} title="New note on this commit" aria-label="New note on this commit">
            <PlusIcon />
          </button>
        </div>
        <button
          ref={codeBtn}
          className={`gd-btn gn-code editor-ui${picker ? " on" : ""}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setPicker((v) => !v)}
          title="Reference a file or lines of code in this commit"
        >
          <CodeIcon />
          Code
        </button>
      </div>
      <div
        className="gh-note"
        ref={body}
        onMouseDownCapture={onCodeDown}
        onPointerDownCapture={onCodeDown}
        onClickCapture={onCodeClick}
        onPointerOver={onOver}
        onPointerOut={onOut}
        onScroll={() => setCard(null)}
      >
        <div className="gh-note-write">
          <Editor
            key={`${sha}:${shownId}`}
            value={current?.text ?? ""}
            onChange={onText}
            placeholder="Write anything about this commit — why, what's left, links, to-dos… Use Code to reference files and lines."
          />
        </div>
      </div>
      {card && (
        <CodeCard
          key={card.href}
          repo={repo}
          sha={sha}
          code={card.code}
          at={card.at}
          remotes={props.remotes}
          onOpen={() => (setCard(null), props.onOpenCode(card.code))}
          onEnter={() => clear(hideT)}
          onLeave={hideLater}
        />
      )}
      {picker && <CodePicker repo={repo} sha={sha} files={props.files} anchor={codeBtn} onClose={() => setPicker(false)} onInsert={insert} />}
      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <MenuRow label="Rename" onClick={() => (setMenu(null), setRenaming(menu.id))} />
          <MenuRow icon={<CopyIcon />} label="Duplicate" onClick={() => (setMenu(null), duplicate(menu.id))} />
          <MenuRow icon={<PlusIcon />} label="New note" onClick={() => (setMenu(null), add())} />
          <MenuSep />
          <MenuRow icon={<TrashIcon />} label="Delete" danger onClick={() => (setMenu(null), remove(menu.id))} />
        </Menu>
      )}
    </div>
  );
}
