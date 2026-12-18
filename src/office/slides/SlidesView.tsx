// 白板上的 PowerPoint（設計圖 93、93c）：淡灰色的框，投影片由左到右、由上到下。
// 點一張選那一張；投影片裡的東西可以選、搬、縮放、雙擊打字。Esc 一層一層退出。
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { baseKeymap, chainCommands, splitBlock } from "@tiptap/pm/commands";
import { history, redo, undo } from "@tiptap/pm/history";
import { keymap } from "@tiptap/pm/keymap";
import { EditorState, TextSelection, type Command } from "@tiptap/pm/state";
import { Decoration, DecorationSet, EditorView } from "@tiptap/pm/view";
import { Plugin } from "@tiptap/pm/state";
import { mediaHub } from "../../media/hub";
import type { SlideTheme } from "../../store/model";
import { freshName, saveSlideTheme } from "../../store/slideThemes";
import { useApp, useSnapshot } from "../../ui/app-state";
import { ALIGNS, ContextMenu, type CtxItem } from "../../ui/ContextMenu";
import { Icon } from "../../ui/Icon";
import { snapMove, type Guide } from "../../ui/snap";
import { askPlan, offer, setActive, takePlan, type FrameTools, type TextChange, type TextState, type Things } from "../ui";
import { asPicture, mediaPicture, pickImage, type Doc, type Picture } from "../use";
import { attr, child, el, els, parseBit as parse, path as down, setChild, textOf, walk, withKids, type El } from "../xml";
import { align, angleAt, bounds, canGroup, distribute, editAt, group, localPoint, movable, nudge, parentOf, place as placeAt, placed, pulled, removeAt, scaled, touched, ungroup, union, type Align } from "./arrange";
import "./arrange.css";
import { copyShapes, hasClip, prepare, takeOf } from "./clip";
import { addRelTo, addShape, boxOf, editShape, figure, isHidden, moveLayer, picture, placeholder, setBox, setHidden, shapeAt, shapesOf, textBox, titleOnly, type Box, type Deck, type Layout, type Plan, type Slide, type SlideFile } from "./file";
import { addPictureTo, layOut, toSlide } from "./cards";
import { contentArea, putDbTable, type Choice, type DbAt } from "./dbTable";
import { descrOf, editsFrames, frameGrid, ptOf, rebuildFrame, setDescr, syncedFrames } from "./syncTable";
import { staleSync } from "../staleSync";
import { liveSync } from "../refreshSync";
import { gridOf as dbGrid, resolveSync, sigOf, syncHere, syncLabel, type SyncSrc } from "../syncTable";
import type { SyncTag } from "../word/WordTable";
import { dbClipIn, dbClipNow, dropDbClip, type ClipPart, type DbTable, type DbThing } from "../dbTable";
import { endsOf, inside, isLine, line as lineShape, lineAt, setEnds, sizeAt, sizeOf, squared, table, type Pt, type Rect, type Tool } from "./insert";
import InsertBar, { PLAN_TOOLS, TOOLS, type MenuKind } from "./InsertBar";
import { anchored, changeFrame, changeTop, copyPlan, emptyPic, filled, follow, frame, frameKind, frameText, freshPlan, hasTitle, isNum, lookers, named, numbered, numOn, planNumbered, prompted, relayout, restore, sameLooks, setNumbers, setShared, settle, sharedOn, usedBy } from "./plan";
import PlanList from "./PlanList";
import { cellsOf, clearCells, copyLines, countOf, cuts, hasMerged, mergeCells, moveLines, nextCell, sizesOf, spare, splitCells, tableOf, wholeArea, type Axis } from "./table";
import { addLinesTo, changeTableStyle, dropLinesFrom, keeping, markOf, rowSpot } from "./tableStyle";
import TableMarks from "./TableMarks";
import { tableMenu, type FrameActs, type MenuActs } from "../TableFrame";
import { fitOf, gridOf, highOf } from "../measure";
import { axisOf, lineArea, one, sizing, type Area, type Sizes } from "../tables";
import { inner, SlideArt } from "./SlideArt";
import { bgNow, bgToAll, gradients, paletteOf, restyle, setBg, setBgImage, styleNow } from "./paint";
import { animsOf, canSplit, clearAnims, entriesOf, moveAnim, nameOf, noteOf, placesOf, setAnim, setTurn, spOf, tidy, turnOf } from "./anim";
import type { Crowd } from "./crowd";
import { Demo, Player } from "./Show";
import { asTheme, isEdited, themeId, THEMES, type Look } from "./theme";
import { LayoutPop } from "./LayoutMenu";
import { SaveTheme } from "./ThemeEditor";
import type { AnimTools } from "./PlayMenus";
import { myLook, type ThemeNow } from "./StyleMenus";
import { openSheet } from "./SheetArt";
import { dress, drifted, driftOf, MAX_SHEET, pack, pictures } from "./sheet";
import { ctxOf } from "./style";
import { bullets, changeSlidePara, changeSlideRun, readText, TextStyle, textSchema, writeText } from "./text";

export const PAD = 20;
export const GAP = 24;
export const CARD = 360;

/** 全螢幕：左邊縮圖、中間一張、下面講稿（設計圖 93f2） */
export interface SlidesFull {
  at?: number;
  thumbs: boolean;
  onAt(i: number, n: number): void;
  /** 編輯主題和版面：正在改哪一種；null 是離開 */
  onPlan(on: "theme" | "layout" | null): void;
}

export interface Play {
  start?: boolean;
  crowd?: Crowd;
}
const Talk = lazy(() => import("./Talk"));

interface Props {
  itemId: string;
  doc: Doc<unknown>;
  file: SlideFile;
  editing: boolean;
  at: { x: number; y: number } | null;
  width: number;
  onExit(): void;
  onEdit(): void;
  onSize(w: number, h: number): void;
  /** 播放；start：從頭，crowd：觀眾另外看一個視窗，這裡是講者畫面 */
  play: Play | null;
  onPlay(): void;
  onPlayed(): void;
  /** 可以改（不是唯讀、沒有別人在改）：東西可以拖進來 */
  free: boolean;
  /** 沒在編輯時，同步的表格比資料庫舊（白板上的「資料庫有更新」） */
  onStale?(stale: boolean): void;
  full?: SlidesFull;
}
type Typing = { id: string; cell?: string; at: { x: number; y: number } | null };
/** 拖曳中：root 是現在的樣子，放開就用這個 */
interface Drag {
  root: El;
  guides?: Guide[];
  /** 新增列：要放的東西 */
  make?: (id: number) => El;
  box?: Rect;
  /** 框選 */
  band?: Rect;
  angle?: number;
}
/** 上次用的圖形、線條 */
const last: { shape: Tool; line: Tool } = { shape: { kind: "shape", prst: "rect" }, line: { kind: "line", arrows: 0 } };

export default function SlidesView({ itemId, doc, file, editing, at, width, onExit, onEdit, onSize, play, onPlay, onPlayed, free, full, onStale }: Props) {
  const { store, toast, openOffice, confirm, openDatabase } = useApp();
  const snap = useSnapshot(store);
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const isFull = !!full;
  const [deck, setDeck] = useState<Deck>(file.deck);
  const past = useRef<{ undo: Deck[]; redo: Deck[] }>({ undo: [], redo: [] });
  const deckRef = useRef(deck);
  const syncAllow = useRef(false);
  const syncWarnRef = useRef<(src: SyncSrc) => void>(() => {});
  const [pick, setPick] = useState<string | null>(() => (full ? (file.deck.slides[full.at ?? 0] ?? file.deck.slides[0])?.key ?? null : null));
  const [sel, setSel] = useState<string[]>([]);
  /** 編輯主題和版面：離開後回到哪一張。這時 pick 是版面或母片（「主題」那一格）的部分名字，畫布把它當成一張投影片 */
  const [plan, setPlan] = useState<{ back: string | null } | null>(null);
  const planRef = useRef(plan);
  planRef.current = plan;
  /** 內文框正在設第幾層 */
  const [level_, setLevel] = useState(0);
  useEffect(() => setLevel(0), [pick, sel.join()]);
  const [naming, setNaming] = useState<string | null>(null);
  const [typing, setTyping_] = useState<Typing | null>(null);
  /** 同步的表格：格子不能打字（Design/office-spec.md「同步的表格」） */
  const setTyping = (t: Typing | null) => {
    const e = t?.cell !== undefined && t ? shapeAt(now()?.root ?? deckRef.current.slides[0]?.root, t.id) : undefined;
    const src = e && syncHere(store, descrOf(e));
    if (src) return syncWarnRef.current(src);
    setTyping_(t);
  };
  const [drag, setDrag] = useState<Drag | null>(null);
  /** 拖投影片：會放到第幾張前面 */
  const [over, setOver] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: CtxItem[] } | null>(null);
  /** 新增列：選著的工具、打開的選單 */
  const [tool, setTool] = useState<Tool | null>(null);
  const [tools, setTools] = useState<MenuKind | null>(null);
  const shut = useRef(0);
  /** 選了表格的一欄、一列 */
  const tableLook = useRef<ReturnType<typeof markOf>>(null);
  /** 表格裡選了哪幾格 */
  const [part_, setPart] = useState<{ area: Area; key: string; id: string } | null>(null);
  const part = part_ && part_.key === pick && sel.length === 1 && sel[0] === part_.id ? part_ : null;
  /** 「出現」的選單開著：顯示號碼 */
  const [nums, setNums] = useState(false);
  const [demo, setDemo] = useState<{ key: string; kind: "anim" | "turn" } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const live = useRef({ doc, editing });
  live.current = { doc, editing };
  const dirty = useRef(false);

  const cols = isFull ? 1 : Math.max(1, Math.floor((width - 2 * PAD + GAP) / (CARD + GAP)));
  const sw = (width - 2 * PAD - GAP * (cols - 1)) / cols;
  const scale = sw / file.w;
  const sh = file.h * scale;
  const readOnly = store.readOnly;
  const count = deck.slides.length + (readOnly ? 0 : 1);
  const height = 2 * PAD + Math.ceil(count / cols) * (sh + GAP) - GAP;
  useLayoutEffect(() => onSize(width, height), [width, height, onSize]);

  const { look } = deck;
  /** 「存成我的主題」的視窗 */
  const [saving, setSaving] = useState(false);
  const put = useCallback(
    (change: Partial<Deck>, merge = false) => {
      // 同步的表格：格子的字、欄列不能直接改；同步自己的更新不擋
      const hit = change.slides && !syncAllow.current && editsFrames(store, deckRef.current.slides, change.slides);
      if (hit) return syncWarnRef.current(hit.src);
      const next = { ...deckRef.current, ...change };
      if (!merge) {
        past.current.undo.push(deckRef.current);
        past.current.redo = [];
      }
      deckRef.current = next;
      file.show(next);
      setDeck(next);
      dirty.current = true;
      live.current.doc.touch(() => file.save(deckRef.current));
    },
    [file],
  );
  const travel = (from: "undo" | "redo") => {
    const to = from === "undo" ? "redo" : "undo";
    const d = past.current[from].pop();
    if (!d) return;
    past.current[to].push(deckRef.current);
    const was = deckRef.current;
    const before = file.allPlans(was);
    deckRef.current = d;
    file.show(d);
    setDeck(d);
    setSel([]);
    setTyping(null);
    if (plan) {
      // 跳到變了的那一個，才看得到復原了什麼
      const changed = file.allPlans(d).find((p) => before.find((x) => x.part === p.part)?.root !== p.root);
      if (was.look !== d.look || was.tops !== d.tops) setPick(topOf());
      else if (changed) setPick(changed.part);
      else if (!file.layouts.has(pick ?? "")) setPick([...file.layouts.keys()][0] ?? null);
    } else if (!d.slides.some((s) => s.key === pick)) setPick(d.slides[0]?.key ?? null);
    live.current.doc.touch(() => file.save(deckRef.current));
  };

  const save = useCallback(() => {
    if (!dirty.current) return;
    dirty.current = false;
    const d = deckRef.current;
    live.current.doc.commit(() => file.save(d));
  }, [file]);
  useEffect(() => () => save(), [save]);

  useEffect(() => {
    if (editing) {
      if (at) enter(at.x, at.y, true);
      else setPick((p) => p ?? deckRef.current.slides[0]?.key ?? null);
      if (!typingRef.current) root.current?.focus({ preventScroll: true });
      return;
    }
    if (!isFull) setPick(null);
    if (planRef.current) {
      setPick(planRef.current.back ?? deckRef.current.slides[0]?.key ?? null);
      setPlan(null);
    }
    setSel([]);
    setTyping(null);
    setTool(null);
    setTools(null);
    setActive(null, itemId);
    past.current = { undo: [], redo: [] };
    save();
    // at 只在開始編輯時用
  }, [editing, itemId, save, isFull]);
  /** 正在寫哪一張的講稿：一次打字算一步復原 */
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const noting = useRef<string | null>(null);
  const typingRef = useRef(typing);
  typingRef.current = typing;

  /** 這個 key 的投影片；編輯版面時是版面 */
  const find = (key: string | null | undefined): Slide | undefined => deckRef.current.slides.find((s) => s.key === key) ?? file.asSlide(key ?? null);
  /** 正在改「主題」那一格 */
  const top = plan ? file.masterAt(pick) : undefined;
  const slide = plan ? file.asSlide(pick) : deck.slides.find((s) => s.key === pick);
  const index = deck.slides.findIndex((s) => s.key === pick);
  const edit = (s: Slide, merge = false) => {
    const old = file.layouts.get(s.key);
    if (old) return put({ plans: plans().map((p) => (p.part === s.key ? { ...p, root: s.root, rels: s.rels } : p)), slides: follow(deckRef.current.slides, old, { ...old, root: s.root, rels: s.rels }) }, merge);
    if (file.masterAt(s.key)) return put({ tops: file.withTop(deckRef.current, { part: s.key, root: s.root, rels: s.rels }) }, merge);
    editSlide(s, merge);
  };
  const plans = () => file.allPlans(deckRef.current);
  const editSlide = (s: Slide, merge: boolean) => put({ slides: deckRef.current.slides.map((x) => (x.key === s.key ? { ...s, root: tidy(x.root, s.root) } : x)) }, merge);
  const now = () => find(pick)!;

  /** 螢幕上的位置在哪一張、哪個圖形上 */
  const hit = (x: number, y: number) => {
    const els = document.elementsFromPoint(x, y).filter((e) => root.current?.contains(e));
    const card = els.map((e) => e.closest<HTMLElement>("[data-slide]")).find((e) => e);
    const thumb = !!card?.closest(".sl-thumbs");
    const shape = thumb ? undefined : els.map((e) => e.closest<HTMLElement>(".sl-own [data-shape]")).find((e) => e);
    const cell = els.map((e) => e.closest<HTMLElement>("[data-cell]")).find((e) => e);
    return { key: card?.dataset.slide ?? null, shape: shape?.dataset.shape, cell: cell && shape?.contains(cell) ? cell.dataset.cell : undefined, card, thumb };
  };
  /** 點到的那一個 → 現在這一層的：平常是最外面的群組，進到群組裡就是裡面的 */
  const level = (leaf: string) => {
    const up = sel.length ? parentOf(sel[0]) : "";
    return up && leaf.startsWith(`${up}.`) ? leaf.split(".").slice(0, up.split(".").length + 1).join(".") : leaf.split(".")[0];
  };
  const canType = (s: Slide | undefined, id: string, cell?: string) => {
    const e = s && shapeAt(s.root, id);
    // 頁碼自己會變；「主題」的框只改樣子
    if (planRef.current && e && placeholder(e) && (isNum(e) || file.masterAt(s!.key))) return false;
    return e?.name === "p:sp" || (!!cell && e?.name === "p:graphicFrame");
  };
  /** 點下去：選那一張；雙擊（type）再進到圖形的文字裡 */
  const enter = (x: number, y: number, type: boolean) => {
    const h = hit(x, y);
    if (!h.key) return setPick((p) => p ?? deckRef.current.slides[0]?.key ?? null);
    setPick(h.key);
    const s = find(h.key);
    const own = h.shape && h.key === pickRef.current ? level(h.shape) : h.shape?.split(".")[0];
    if (type && own && own !== h.shape) setSel([h.shape!.split(".").slice(0, own.split(".").length + 1).join(".")]);
    else if (type && h.shape && !plan && emptyPic(s && shapeAt(s.root, h.shape))) {
      setSel([h.shape]);
      void fillPic(h.key, h.shape);
    } else if (type && h.shape && canType(s, h.shape, h.cell)) {
      setSel([h.shape]);
      setTyping({ id: h.shape, cell: h.cell, at: { x, y } });
    } else if (type && h.shape) setSel([h.shape]);
  };

  /** 選一張圖片放進圖片框 */
  const fillPic = async (key: string, id: string) => {
    const blob = await pickImage();
    const pic = blob && (await asPicture(blob));
    if (!blob) return;
    if (!pic) return toast("這張圖片打不開", undefined, { icon: "error" });
    const name = await file.pkg.addImage("ppt", pic.blob);
    const s = deckRef.current.slides.find((x) => x.key === key);
    const e = s && shapeAt(s.root, id);
    if (!s || !emptyPic(e) || !live.current.editing) return;
    const r = addRelTo(s, "image", name);
    edit({ ...r.slide, root: editShape(s.root, id, (x) => filled(x, r.id, pic, boxOf(x, file.layoutOf(s)))) });
  };

  // ---------- 編輯主題和版面（設計圖 97b、98） ----------
  /** 這一張的母片 */
  const topOf = () => (slide && file.layoutOf(slide)?.master.part) ?? [...file.layouts.values()][0]?.master.part ?? null;
  /** part 沒寫是「主題」那一格 */
  const enterPlan = (part?: string, add = false) => {
    const at = part ?? topOf();
    if (!isFull || !editing || plan || !file.asSlide(at)) return;
    setPlan({ back: pick });
    setSel([]);
    setTyping(null);
    setWhich(null);
    rest();
    if (add) duplicatePlan(at);
    else setPick(at);
    root.current?.focus({ preventScroll: true });
  };
  const leavePlan = () => {
    if (!plan) return;
    setPlan(null);
    setSel([]);
    setTyping(null);
    rest();
    setPick((deckRef.current.slides.find((s) => s.key === plan.back) ?? deckRef.current.slides[0])?.key ?? null);
    root.current?.focus({ preventScroll: true });
  };
  const putPlan = (p: Plan, after: string | null) => {
    const list = plans();
    const i = after ? list.findIndex((x) => x.part === after) + 1 : list.length;
    put({ plans: [...list.slice(0, i), p, ...list.slice(i)] });
    setSel([]);
    setTyping(null);
    setPick(p.part);
  };
  const duplicatePlan = (part: string) => putPlan(copyPlan(file, plans().find((p) => p.part === part)!, plans()), part);
  /** 只有標題的版面，放在這一組的最後 */
  const addPlan = () => {
    const list = plans();
    const was = list.find((p) => p.part === pick || p.master === pick) ?? list[0];
    const mates = list.filter((p) => p.master === was.master);
    const fresh = { part: file.planName(), master: was.master, rels: was.rels.filter((r) => r.type === "slideMaster"), root: titleOnly(freshPlan(list, was.master, "新版面")) };
    const base = file.masterAt(was.master)!.root;
    putPlan(numOn(base) ? planNumbered(fresh) : fresh, mates[mates.length - 1].part);
  };
  const users = (part: string) => usedBy(deckRef.current.slides).get(part) ?? 0;
  const removePlan = (part: string) => {
    const list = plans();
    const n = users(part);
    const p = list.find((x) => x.part === part);
    if (!p) return;
    if (n) return toast(`有 ${n} 張投影片在用這個版面，不能刪除`);
    const mates = list.filter((x) => x.master === p.master);
    if (mates.length < 2) return toast("至少要有一個版面");
    const i = mates.indexOf(p);
    put({ plans: list.filter((x) => x !== p) });
    setSel([]);
    setPick((mates[i + 1] ?? mates[i - 1]).part);
  };
  const namePlan = (part: string, name: string) => {
    const l = file.layouts.get(part);
    if (l && name && name !== l.name) put({ plans: plans().map((p) => (p.part === part ? named(p, name) : p)) });
  };
  const movePlan = (part: string, before: string | null) => {
    const list = plans();
    const p = list.find((x) => x.part === part)!;
    const rest = list.filter((x) => x !== p);
    const last = rest.map((x) => x.master).lastIndexOf(p.master) + 1;
    const at = before ? rest.findIndex((x) => x.part === before) : last;
    put({ plans: [...rest.slice(0, at), p, ...rest.slice(at)] });
  };
  const planItems = (part: string): CtxItem[] => {
    const n = users(part);
    const only = plans().filter((p) => p.master === plans().find((x) => x.part === part)?.master).length < 2;
    return [
      { label: "再製", icon: "copy", shortcut: "⌘D", onSelect: () => duplicatePlan(part) },
      { label: "改名", icon: "pencil", onSelect: () => setNaming(part) },
      { label: n ? `刪除（${n} 張投影片在用）` : only ? "刪除（至少要有一個）" : "刪除", icon: "trash", danger: true, sep: true, disabled: !!n || only, onSelect: () => removePlan(part) },
    ];
  };
  const planApi = useRef({ enterPlan, leavePlan });
  planApi.current = { enterPlan, leavePlan };
  useEffect(() => {
    if (!isFull || !editing) return;
    const id = itemId.replace(/:full$/, "");
    const a = takePlan(id);
    if (a) planApi.current.enterPlan(a.part, a.add);
    return offer(itemId, { plan: (on) => (on ? planApi.current.enterPlan() : planApi.current.leavePlan()) });
  }, [isFull, editing, itemId]);
  const onPlan = useRef(full?.onPlan);
  onPlan.current = full?.onPlan;
  const planning = !plan ? null : top ? "theme" : "layout";
  useEffect(() => onPlan.current?.(planning), [planning]);

  // ---------- 投影片 ----------
  const addSlide = (after: number, part?: string) => {
    const prev = deckRef.current.slides[after];
    const list = [...file.layouts.values()];
    const was = prev && file.layoutOf(prev);
    // 標題投影片後面接「標題及內容」
    const layout = part ? file.layouts.get(part) : !was || attr(was.root, "type") === "title" ? (list.find((l) => attr(l.root, "type") === "obj") ?? list[1] ?? list[0]) : was;
    if (!layout) return;
    const s = numbered(file.blank(layout.part), layout.root, numOn(layout.root));
    const slides = [...deckRef.current.slides];
    slides.splice(after + 1, 0, s);
    put({ slides });
    setSel([]);
    setTyping(null);
    setPick(s.key);
    onEdit();
  };
  const removeSlide = () => {
    const { slides } = deckRef.current;
    if (slides.length < 2) return toast("簡報至少要有一張投影片");
    put({ slides: slides.filter((s) => s.key !== pick) });
    setSel([]);
    setPick((slides[index + 1] ?? slides[index - 1]).key);
  };
  const copySlide = () => {
    const s = file.copy(now());
    const slides = [...deckRef.current.slides];
    slides.splice(index + 1, 0, s);
    put({ slides });
    setPick(s.key);
  };

  // ---------- 圖形 ----------
  const removeShapes = () => {
    const s = now();
    const ph = (id: string) => placeholder(shapeAt(s.root, id) ?? el("x"));
    if (top && sel.some(ph)) toast("標題、內文和頁碼在「主題」裡不能刪除");
    // 版面上的頁碼：刪掉就是關掉
    else if (plan && sel.length === 1 && isNum(shapeAt(s.root, sel[0]))) return setNumber(false);
    const ids = top ? sel.filter((id) => !ph(id)) : sel;
    if (!ids.length) return;
    setSel(ids[0] && parentOf(ids[0]) && shapeAt(removeAt(s.root, ids), parentOf(ids[0]))?.name === "p:grpSp" ? [parentOf(ids[0])] : []);
    setTyping(null);
    edit({ ...s, root: removeAt(s.root, ids) });
  };
  /** 頁碼的開關：在「主題」是全部的版面，在版面只有它 */
  const setNumber = (on: boolean) => {
    if (!pickRef.current) return;
    put(setNumbers(file, deckRef.current, pickRef.current, on));
    setSel([]);
  };
  /** 換成這個版面，頁碼照它的開關 */
  const switched = (s: Slide, l: Layout) => {
    const next = relayout(s, file.layoutOf(s), l);
    return child(l.root, "p:hf") ? numbered(next, l.root, numOn(l.root)) : next;
  };
  const usersOf = (part: string) => deckRef.current.slides.filter((s) => (file.masterAt(part) ? file.layoutOf(s)?.master.part : file.layoutOf(s)?.part) === part);
  const move = (dx: number, dy: number, merge = false) => {
    const s = now();
    edit({ ...s, root: nudge(s.root, sel, dx, dy, file.layoutOf(s)) }, merge);
  };

  // ---------- 排版（設計圖 96b） ----------
  const page = { x: 0, y: 0, w: file.w, h: file.h };
  const arrange = (f: (root: El, l: ReturnType<typeof file.layoutOf>) => El) => {
    const s = now();
    edit({ ...s, root: f(s.root, file.layoutOf(s)) });
  };
  const groupUp = () => {
    const s = now();
    if (!canGroup(s.root, sel)) return;
    const g = group(s.root, sel);
    edit({ ...s, root: g.root });
    setSel([g.id]);
  };
  const isGroup = (id: string) => !!slide && shapeAt(slide.root, id)?.name === "p:grpSp";
  const groupOff = () => {
    const s = now();
    // 從上面的開始：下面的位置才不會跑掉
    const list = sel.filter(isGroup).sort((a, b) => Number(b.split(".").pop()) - Number(a.split(".").pop()));
    if (!list.length) return;
    let root = s.root;
    let ids: string[] = [];
    for (const id of list) {
      const g = ungroup(root, id);
      const up = parentOf(id);
      ids = [...g.ids, ...ids.map((x) => `${up && `${up}.`}${Number(x.split(".").pop()) + g.ids.length - 1}`)];
      root = g.root;
    }
    edit({ ...s, root });
    setSel(ids);
  };
  const paste = async (dup = false) => {
    const s0 = now();
    const ready = await prepare(file, dup ? takeOf(file, s0, sel) : undefined);
    const s = find(pickRef.current);
    if (!ready || !s || !live.current.editing) return;
    if (ready.lost) toast("圖表這類的內容不能貼到別份簡報", undefined, { icon: "error" });
    const r = ready.put(s);
    // 「主題」只有固定的框，頁碼每個版面一個：貼上的不要
    const extra = planRef.current ? r.ids.filter((id) => (file.masterAt(s.key) ? placeholder(shapeAt(r.slide.root, id)!) : isNum(shapeAt(r.slide.root, id)))) : [];
    if (extra.length) {
      if (extra.length === r.ids.length) return toast("這個框不能再放一個");
      r.slide = { ...r.slide, root: removeAt(r.slide.root, extra) };
      const n = r.ids.length - extra.length;
      r.ids = shapesOf(r.slide.root).slice(-n).map((x) => x.id);
    }
    if (!r.ids.length) return;
    edit(planRef.current ? { ...r.slide, root: settle(r.slide.root, r.ids) } : r.slide);
    setTyping(null);
    setSel(r.ids);
  };

  // ---------- 表格的欄、列、格子（設計圖 101） ----------
  const tableEl = (id: string) => root.current?.querySelector(".sl-marks")?.closest("[data-slide]")?.querySelector<HTMLElement>(`.sl-own [data-shape="${id}"] table`) ?? null;
  /** 表格最寬：到投影片右邊 */
  const room = (id: string) => {
    const b = boxOf(shapeAt(now().root, id)!, undefined);
    return parentOf(id) ? Infinity : Math.max(b.w, file.w - Math.max(0, b.x));
  };
  const pickCells = (id: string, area: Area | null) => {
    setTyping(null);
    setPart(area && { area, id, key: pickRef.current! });
    root.current?.focus({ preventScroll: true });
  };
  const inTable = (id: string, f: (e: El) => El | null, next: ((e: El) => Area) | null = null) => {
    const s = now();
    const was = shapeAt(s.root, id)!;
    const made = f(was);
    if (made !== was) edit({ ...s, root: editAt(s.root, id, () => made) });
    setSel(made ? [id] : []);
    pickCells(id, made && next && next(made));
  };
  const linesOf = (axis: Axis, a: number, b: number) => (e: El) => lineArea(axis, a, b, countOf(e, "row"), countOf(e, "col"));
  const tableActs = (id: string): MenuActs & Pick<FrameActs, "move"> => ({
    add: (axis, spot, n) => {
      const at = rowSpot(shapeAt(now().root, id)!, axis, spot);
      inTable(id, (e) => addLinesTo(e, axis, at, n, undefined, room(id)), linesOf(axis, at, at + n));
    },
    copy: (axis, a, b) => inTable(id, (e) => keeping(e, (x) => copyLines(x, axis, a, b, room(id))), linesOf(axis, b, 2 * b - a)),
    drop: (axis, a, b) => inTable(id, (e) => dropLinesFrom(e, axis, a, b)),
    move: (axis, a, b, at) => inTable(id, (e) => keeping(e, (x) => moveLines(x, axis, a, b, at)), linesOf(axis, at > a ? at - (b - a) : at, at > a ? at : at + b - a)),
    clear: () => {},
  });
  const frameActs = (id: string): FrameActs => {
    const put_ = (sizes: Sizes) => (e: El) => changeTableStyle(e, { sizes }, null);
    return {
      ...tableActs(id),
      pick: (area) => pickCells(id, area),
      menu: (area, axis, x, y) => (pickCells(id, area), setMenu({ x, y, items: cellMenu(id, area, axis) })),
      size: (sizes, done) => {
        const s = now();
        if (!sizes) return setDrag(null);
        const root = editAt(s.root, id, put_(sizes));
        if (!done) return setDrag({ root });
        setDrag(null);
        edit({ ...s, root });
      },
      fit: (axis, at) => {
        const t = tableEl(id);
        const e = shapeAt(now().root, id)!;
        const ch = t && sizing({ fit: true }, { col: sizesOf(e, "col"), row: highOf(t) }, lineArea(axis, at[0], at[at.length - 1] + 1, countOf(e, "row"), countOf(e, "col")), null, room(id), (a, i) => fitOf(t, a, i));
        if (ch) inTable(id, put_({ [axis]: ch[axis] }), part && (() => part.area));
      },
      grab: (e) => {
        if (e.button) return;
        e.preventDefault();
        e.stopPropagation();
        pickCells(id, null);
        carry([id], { x: e.clientX, y: e.clientY }, (e.currentTarget.closest("[data-slide]") as HTMLElement).getBoundingClientRect().width / file.w);
      },
      cuts: (axis, at) => cuts(shapeAt(now().root, id)!, axis, at),
      spare: (axis) => spare(shapeAt(now().root, id)!, axis),
      max: () => room(id),
      texts: () => gridOf(tableEl(id)!),
    };
  };
  const cellMenu = (id: string, area: Area, axis: Axis | null): CtxItem[] => {
    const sync = syncTag(id);
    const all = cellMenu_(id, area, axis);
    return sync ? [...all.map((i) => ({ ...i, disabled: true })), ...sync.items.map((i, n) => (n ? i : { ...i, sep: true }))] : all;
  };
  const cellMenu_ = (id: string, area: Area, axis: Axis | null): CtxItem[] => {
    const e = shapeAt(now().root, id)!;
    const a = wholeArea(e, area);
    const keep = () => a;
    return tableMenu(axis ? area : a, axis, {
      ...tableActs(id),
      ...(cellsOf(e).filter((c) => c.y < a.b && c.y + c.rs > a.t && c.x < a.r && c.x + c.cs > a.l).length > 1 && { merge: () => inTable(id, (x) => keeping(x, (y) => mergeCells(y, a)), keep) }),
      ...(hasMerged(e, a) && { split: () => inTable(id, (x) => keeping(x, (y) => splitCells(y, a)), keep) }),
      clear: () => inTable(id, (x) => clearCells(x, a), keep),
    });
  };
  /** 在表格裡拖曳：選幾格。typing：從正在打字的那一格開始，離開那一格才算 */
  const pullCells = (e: React.PointerEvent, id: string, cell: string, typing_: boolean) => {
    const [y, x] = cell.split(",").map(Number);
    const at = { x: e.clientX, y: e.clientY };
    let on = false;
    const mv = (m: PointerEvent) => {
      if (!on && Math.hypot(m.clientX - at.x, m.clientY - at.y) < 4) return;
      const h = hit(m.clientX, m.clientY);
      const to = h.shape === id && h.cell ? h.cell.split(",").map(Number) : null;
      if (!to || (!on && typing_ && h.cell === cell)) return;
      on = true;
      getSelection()?.removeAllRanges();
      const t = shapeAt(now().root, id);
      if (t) pickCells(id, wholeArea(t, { t: Math.min(y, to[0]), l: Math.min(x, to[1]), b: Math.max(y, to[0]) + 1, r: Math.max(x, to[1]) + 1 }));
    };
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };
  const tab = (by: 1 | -1) => {
    const t = typingRef.current;
    const s = now();
    const e = t && shapeAt(s.root, t.id);
    if (!t?.cell || !e) return;
    const cell = nextCell(e, t.cell, by);
    if (cell) return setTyping({ id: t.id, cell, at: null });
    if (by < 0) return;
    const n = rowSpot(e, "row", countOf(e, "row"));
    edit({ ...s, root: editAt(s.root, t.id, (x) => addLinesTo(x, "row", n, 1, n - 1)) });
    setTyping({ id: t.id, cell: `${n},0`, at: null });
  };

  /** type：放好就開始打字；字串是表格的哪一格 */
  const add = (make: (id: number) => El, type: boolean | string = false) => {
    const s = now();
    const r = addShape(s.root, make);
    edit({ ...s, root: r.root });
    setSel([r.id]);
    setTyping(type ? { id: r.id, cell: type === true ? undefined : type, at: null } : null);
    if (!type) root.current?.focus({ preventScroll: true });
  };
  const addPicture = async (p: { x: number; y: number }) => {
    const blob = await pickImage();
    const size = blob && (await asPicture(blob));
    if (!blob) return;
    if (!size) return toast("這張圖片打不開", undefined, { icon: "error" });
    await placePicture(size, sizeAt({ kind: "image", pic: size }, p, file.w, file.h));
  };
  const placePicture = async (pic: Picture, b: Rect) => {
    const name = await file.pkg.addImage("ppt", pic.blob);
    const { slide: s, id } = addRelTo(now(), "image", name);
    const r = addShape(s.root, picture(b, id));
    edit({ ...s, root: r.root });
    setSel([r.id]);
  };

  // ---------- 新增列（設計圖 93m、93m2） ----------
  const rest = () => {
    setTool(null);
    setTools(null);
  };
  const press = (kind: (typeof PLAN_TOOLS)[number]["kind"]) => {
    // 「主題」的框是固定的
    if (top && (kind === "title" || kind === "body" || kind === "pic")) return;
    setSel([]);
    setTyping(null);
    root.current?.focus({ preventScroll: true });
    if (kind === "select" || tools === kind) return rest();
    if (kind === "title" || kind === "body" || kind === "pic") {
      setTools(null);
      if (kind !== "title" || !hasTitle(now().root)) setTool({ kind: "frame", frame: kind });
      return;
    }
    setTools(kind === "text" ? null : kind);
    setTool(kind === "text" ? { kind } : kind === "shape" || kind === "line" ? last[kind] : null);
  };
  const choose = (t: Tool) => {
    if (t.kind === "shape" || t.kind === "line") last[t.kind] = t;
    setTool(t);
    setTools(null);
    root.current?.focus({ preventScroll: true });
  };
  const chooseImage = async (id: string | null) => {
    setTools(null);
    root.current?.focus({ preventScroll: true });
    const blob = id ? null : await pickImage();
    if (!id && !blob) return;
    const pic = id ? await mediaPicture(id) : await asPicture(blob!);
    if (!live.current.editing) return;
    if (pic) choose({ kind: "image", pic });
    else toast("這張圖片打不開", undefined, { icon: "error" });
  };
  /** 新的表格照這份簡報最後一次選的樣式；還沒選過就照最後面的表格 */
  const lastTable = () => {
    if (tableLook.current) return tableLook.current;
    for (const s of [...deckRef.current.slides].reverse()) for (const x of shapesOf(s.root).reverse()) if (tableOf(x.e) && markOf(x.e)) return markOf(x.e);
    return null;
  };
  /** 按下去到放開：點一下用預設的大小，拖曳畫出大小 */
  const place = (t: Tool, card: HTMLElement, e: React.PointerEvent) => {
    const r = card.getBoundingClientRect();
    const k = r.width / file.w;
    const at = (m: { clientX: number; clientY: number }): Pt => ({ x: (m.clientX - r.left) / k, y: (m.clientY - r.top) / k });
    const s = now();
    const l = file.layoutOf(s);
    const others = [{ x: 0, y: 0, w: file.w, h: file.h }, ...shapesOf(s.root).map((x) => bounds(boxOf(inner(x.e), l)))];
    const a = at(e);
    const make = (b: Rect) => (t.kind === "text" ? textBox(b) : t.kind === "shape" ? figure(b, t.prst) : t.kind === "table" ? table(b, t.cols, t.rows, lastTable()) : t.kind === "frame" ? frame(t.frame, b, s.root) : undefined);
    const done = (d: { make?: (id: number) => El; box?: Rect }) => {
      rest();
      if (t.kind === "image") void placePicture(t.pic, d.box!);
      else add(d.make!, t.kind === "text" || (t.kind === "table" && "0,0"));
    };
    track(
      (m) => {
        if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4) return null;
        let b = at(m);
        let guides: Guide[] = [];
        if (m.shiftKey && (t.kind === "shape" || t.kind === "line")) b = squared(a, b, t.kind === "line");
        else if (!(m.metaKey || m.ctrlKey)) {
          const p = snapMove({ ...b, w: 0, h: 0 }, others, { zoom: k, gaps: false });
          b = { x: b.x + p.dx, y: b.y + p.dy };
          guides = p.guides;
        }
        b = inside(a, b, file.w, file.h);
        const show = (f: ((id: number) => El) | undefined, box?: Rect) => ({ guides, box, make: f, root: f ? addShape(s.root, f).root : s.root });
        if (t.kind === "line") return show(lineShape(a, b, t.arrows));
        const box = sizeOf(t, a, b, file.w, file.h);
        return show(make(box), box);
      },
      done,
      (up) => {
        if (up.type !== "pointerup") return rest();
        if (t.kind === "line") return done({ make: lineShape(...lineAt(a, file.w, file.h), t.arrows) });
        const box = sizeAt(t, a, file.w, file.h);
        done({ box, make: make(box) });
      },
    );
  };

  // ---------- 滑鼠 ----------
  const down_ = (e: React.PointerEvent) => {
    if (e.button !== 0 || (readOnly && !isFull) || (e.target as Element).closest("button, .menu, .ins-bar, .pl-list, textarea")) return;
    const start = { x: e.clientX, y: e.clientY };
    const multi = e.shiftKey;
    if (!editing && isFull) {
      const h = hit(start.x, start.y);
      if (h.key) setPick(h.key);
      return;
    }
    if (!editing) {
      // 還沒進來：白板負責選取和拖曳；只是點一下的話就選那一張
      const up = (u: PointerEvent) => {
        window.removeEventListener("pointerup", up, true);
        if (multi || Math.hypot(u.clientX - start.x, u.clientY - start.y) > 4) return;
        const h = hit(start.x, start.y);
        if (h.key) {
          onEdit();
          setPick(h.key);
        }
      };
      window.addEventListener("pointerup", up, true);
      return;
    }
    setTools(null);
    if (tool) {
      const h = hit(e.clientX, e.clientY);
      e.stopPropagation();
      e.preventDefault();
      root.current?.focus({ preventScroll: true });
      if (!h.key || !h.card) return rest();
      return h.thumb ? setPick(h.key) : place(tool, h.card, e);
    }
    if ((e.target as Element).closest(".ProseMirror")) {
      const t = typingRef.current;
      if (t?.cell) pullCells(e, t.id, t.cell, true);
      return e.stopPropagation();
    }
    const h = hit(e.clientX, e.clientY);
    if (!h.key || !h.card) {
      if (!isFull) return; // 框的空白處：移動整份
      const stageCard = root.current?.querySelector<HTMLElement>(".sl-stage > .sl-card");
      if ((e.target as Element).closest(".sl-notes, .sl-thumbs") || !stageCard) return setSel([]), setTyping(null);
      e.preventDefault();
      root.current?.focus({ preventScroll: true });
      setTyping(null);
      return band(stageCard, e, multi);
    }
    e.stopPropagation();
    e.preventDefault();
    root.current?.focus({ preventScroll: true });
    setTyping(null);
    const same = h.key === pick;
    const k = h.card.getBoundingClientRect().width / file.w;
    setPick(h.key);
    if (!h.shape) {
      // 正在改的那一張：框選；其他張、頁碼：拖曳換順序
      if (!h.thumb && same && !(e.target as Element).closest(".sl-no")) return band(h.card, e, multi);
      setSel([]);
      return isFull && !h.thumb ? undefined : dragSlide(h.key, start);
    }
    const id = same ? level(h.shape) : h.shape.split(".")[0];
    let ids = same && sel.includes(id) ? sel : [id];
    if (multi && same && parentOf(id) === parentOf(sel[0] ?? id)) ids = sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id];
    setSel(ids);
    setPart(null);
    // 已經選取的表格：在裡面拖曳是選格子，搬動用左上角的圓圈
    if (h.cell && same && !multi && id === h.shape && sel.length === 1 && sel[0] === id) return pullCells(e, id, h.cell, false);
    // 只是點一下：好幾個裡面改選這一個
    carry(ids, start, k, (u) => u.type === "pointerup" && !multi && setSel([id]));
  };
  /** 拖曳搬動 */
  const carry = (ids: string[], start: Pt, k: number, none?: (u: Event) => void) => {
    const s = find(pickRef.current)!;
    const l = file.layoutOf(s);
    const go = ids.filter((x) => movable(shapeAt(s.root, x)));
    if (!go.length) return;
    const base = union(go.map((x) => bounds(placed(s.root, x, l))));
    // 對齊的對象：投影片、外面的其他東西、同一個群組裡的其他東西
    const up = parentOf(go[0]);
    const near = up ? (shapeAt(s.root, up)?.kids ?? []).flatMap((x, i) => (typeof x !== "string" && boxed(x) ? [`${up}.${i}`] : [])) : [];
    const others = [page, ...[...shapesOf(s.root).map((x) => x.id), ...near].filter((x) => !ids.includes(x) && !go[0].startsWith(`${x}.`)).map((x) => bounds(placed(s.root, x, l)))];
    track(
      (m) => {
        let dx = (m.clientX - start.x) / k;
        let dy = (m.clientY - start.y) / k;
        if (Math.hypot(dx, dy) * k < 3) return null;
        let guides: Guide[] = [];
        if (!(m.metaKey || m.ctrlKey)) {
          const p = snapMove({ ...base, x: base.x + dx, y: base.y + dy }, others, { zoom: k });
          dx += p.dx;
          dy += p.dy;
          guides = p.guides;
        }
        return { root: nudge(s.root, go, dx, dy, l), guides };
      },
      (d) => edit({ ...s, root: d.root }),
      none,
    );
  };
  /** 從空白處拖曳：碰到的都選；⇧ 加到原本的 */
  const band = (card: HTMLElement, e: React.PointerEvent, more: boolean) => {
    const r = card.getBoundingClientRect();
    const k = r.width / file.w;
    const s = now();
    const l = file.layoutOf(s);
    const was = more ? sel.filter((x) => !parentOf(x)) : [];
    const at = (m: { clientX: number; clientY: number }): Pt => ({ x: (m.clientX - r.left) / k, y: (m.clientY - r.top) / k });
    const a = at(e);
    setSel(was);
    setPart(null);
    track(
      (m) => {
        if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4) return null;
        const b = at(m);
        const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
        setSel([...new Set([...was, ...touched(s.root, box, l)])]);
        return { root: s.root, band: box };
      },
      () => {},
      (u) => u.type === "keydown" && setSel(was),
    );
  };
  /** none：沒有拖動就放開，或按 Esc 取消 */
  const track = (step: (e: PointerEvent) => Drag | null, done: (d: Drag) => void, none?: (e: Event) => void) => {
    let last: Drag | null = null;
    const mv = (e: PointerEvent) => setDrag((last = step(e) ?? last));
    const end = (e: Event) => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("keydown", esc, true);
      setDrag(null);
      if (last && e.type === "pointerup") done(last);
      else none?.(e);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      end(e);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", end);
    window.addEventListener("keydown", esc, true);
  };
  /** 這個位置在第幾張前面 */
  const gapAt = (x: number, y: number) => {
    const cards = [...root.current!.querySelectorAll<HTMLElement>(isFull ? ".sl-thumbs [data-slide]" : "[data-slide]")].map((c) => c.getBoundingClientRect());
    const i = cards.findIndex((r) => (isFull ? y < r.top + r.height / 2 : y < r.top - 4 || (y <= r.bottom + 4 && x < r.left + r.width / 2)));
    return i < 0 ? cards.length : i;
  };
  const dragSlide = (key: string, start: { x: number; y: number }) => {
    let to: number | null = null;
    const mv = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return;
      setOver((to = gapAt(e.clientX, e.clientY)));
    };
    const end = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", end);
      setOver(null);
      if (to === null) return;
      const list = deckRef.current.slides;
      const from = list.findIndex((s) => s.key === key);
      if (to === from || to === from + 1) return;
      const next = list.filter((_, i) => i !== from);
      next.splice(to > from ? to - 1 : to, 0, list[from]);
      put({ slides: next });
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", end);
  };
  const resize = (e: React.PointerEvent, id: string, corner: string) => {
    e.stopPropagation();
    e.preventDefault();
    const s = now();
    const l = file.layoutOf(s);
    const k = (e.currentTarget.closest("[data-slide]") as HTMLElement).getBoundingClientRect().width / file.w;
    const start = { x: e.clientX, y: e.clientY };
    const many = sel.length > 1;
    const b: Box = many ? { ...union(sel.map((x) => bounds(placed(s.root, x, l)))), rot: 0, flipH: false, flipV: false } : placed(s.root, id, l);
    let pic = false;
    for (const x of sel) walk(shapeAt(s.root, x)!, (n) => void (n.name === "p:pic" && (pic = true)));
    if (!many && isLine(shapeAt(s.root, id), b)) return pull(s, id, b, corner === "a" ? 0 : 1, start, k);
    track(
      (m) => {
        const a = (-b.rot * Math.PI) / 180;
        const x = (m.clientX - start.x) / k;
        const y = (m.clientY - start.y) / k;
        let dx = x * Math.cos(a) - y * Math.sin(a);
        let dy = x * Math.sin(a) + y * Math.cos(a);
        // 圖片固定比例，⇧ 可以變形；其他相反
        if (pic !== m.shiftKey && b.h && b.w) {
          const g = Math.max((corner.includes("w") ? -dx : dx) / b.w, (corner.includes("n") ? -dy : dy) / b.h);
          dx = g * b.w * (corner.includes("w") ? -1 : 1);
          dy = g * b.h * (corner.includes("n") ? -1 : 1);
        }
        const to = pulled(b, corner, dx, dy);
        return { root: many ? scaled(s.root, sel, b, to, l) : placeAt(s.root, id, to, l) };
      },
      (d) => edit({ ...s, root: d.root }),
    );
  };
  /** 拉線的一端 */
  const pull = (s: Slide, id: string, b: Box, n: 0 | 1, start: Pt, k: number) =>
    track(
      (m) => {
        const ends = endsOf(b);
        const p = { x: ends[n].x + (m.clientX - start.x) / k, y: ends[n].y + (m.clientY - start.y) / k };
        ends[n] = m.shiftKey ? squared(ends[1 - n], p, true) : p;
        const [p0, p1] = ends.map((q) => localPoint(s.root, id, q));
        return { root: editAt(s.root, id, (x) => setEnds(x, p0, p1)) };
      },
      (d) => edit({ ...s, root: d.root }),
    );
  const rotate = (e: React.PointerEvent, id: string) => {
    e.stopPropagation();
    e.preventDefault();
    const s = now();
    const l = file.layoutOf(s);
    const r = (e.currentTarget.closest("[data-slide]") as HTMLElement).getBoundingClientRect();
    const k = r.width / file.w;
    const b = placed(s.root, id, l);
    track(
      (m) => {
        const angle = angleAt(b, { x: (m.clientX - r.left) / k, y: (m.clientY - r.top) / k }, m.shiftKey);
        return { root: placeAt(s.root, id, { ...b, rot: angle }, l), angle };
      },
      (d) => edit({ ...s, root: d.root }),
    );
  };

  // ---------- 右鍵 ----------
  const onMenu = (e: React.MouseEvent) => {
    const h = hit(e.clientX, e.clientY);
    // 打字中是系統的選單；表格裡例外，要能加減欄列
    if (readOnly || (typingRef.current && !(h.cell && h.shape === typingRef.current.id))) return typingRef.current ? e.stopPropagation() : undefined;
    if (!h.key || !h.card || (isFull && !editing)) return;
    rest();
    e.preventDefault();
    e.stopPropagation();
    const r = h.card.getBoundingClientRect();
    const p = { x: ((e.clientX - r.left) / r.width) * file.w, y: ((e.clientY - r.top) / r.height) * file.h };
    const s = find(h.key)!;
    if (!editing) onEdit();
    setPick(h.key);
    // 空的版面框（「標題」「內容」的提示）當成空白處，不然整張都點不到新增
    const e0 = h.shape && shapeAt(s.root, h.shape);
    const blank = !plan && e0 && e0.name === "p:sp" && placeholder(e0) && !textOf(child(e0, "p:txBody") ?? "").trim() && !sel.includes(h.shape!);
    const id = h.shape && (h.key === pick ? level(h.shape) : h.shape.split(".")[0]);
    const shapes = id && !blank ? (h.key === pick && sel.includes(id) ? sel : [id]) : [];
    setSel(shapes);
    setTyping(null);
    root.current?.focus({ preventScroll: true });
    setTarget({ key: h.key, thumb: h.thumb, shapes, cell: id === h.shape ? h.cell : undefined, p, hidden: isHidden(s), pic: blank && emptyPic(e0) ? h.shape : undefined, x: e.clientX, y: e.clientY });
  };
  const [target, setTarget] = useState<{ key: string; thumb: boolean; shapes: string[]; cell?: string; p: { x: number; y: number }; hidden: boolean; /** 點在空的圖片框上 */ pic?: string; x: number; y: number } | null>(null);
  // 等選取換好再做選單：裡面的動作才會用到對的那一張
  useEffect(() => {
    if (!target || pick !== target.key) return;
    const box = (w: number, h: number) => ({ x: target.p.x - w / 2, y: target.p.y - h / 2, w, h });
    const layer = (by: 1 | -1) => {
      const s = now();
      const r = moveLayer(s.root, sel[0], by);
      edit({ ...s, root: r.root });
      setSel([r.id]);
    };
    const [ty, tx] = (target.cell ?? "").split(",").map(Number);
    const table_ = target.cell && target.shapes.length === 1 ? target.shapes[0] : null;
    const inside = part && ty >= part.area.t && ty < part.area.b && tx >= part.area.l && tx < part.area.r;
    if (!inside) setPart(null);
    const cellItems = table_ ? cellMenu(table_, inside ? part.area : { t: ty, l: tx, b: ty + 1, r: tx + 1 }, inside ? axisOf(part.area, countOf(shapeAt(now().root, table_)!, "row"), countOf(shapeAt(now().root, table_)!, "col")) : null) : [];
    const l = file.layoutOf(now());
    const n = target.shapes.length;
    const restored = plan ? null : restore(now(), sel, l);
    const alignTo = (how: Align) => () => arrange((r) => align(r, sel, how, page, l));
    const shapeItems = (): CtxItem[] => [
      { label: "對齊", icon: "alignLeft", sep: !!cellItems.length, sub: ALIGNS.map((a, i) => ({ label: a.label.replace("對齊", ""), icon: a.icon, sep: i === 3, onSelect: alignTo(a.how) })) },
      ...(n > 2
        ? [{ label: "平均分布", icon: "distH" as const, sub: [{ label: "水平", icon: "distH" as const, onSelect: () => arrange((r) => distribute(r, sel, "x", l)) }, { label: "垂直", icon: "distV" as const, onSelect: () => arrange((r) => distribute(r, sel, "y", l)) }] }]
        : []),
      ...(n > 1 ? [{ label: "群組", icon: GROUP, shortcut: "⌘G", disabled: !canGroup(now().root, sel), onSelect: groupUp }] : []),
      ...(sel.some(isGroup) ? [{ label: "取消群組", icon: GROUP, shortcut: "⇧⌘G", onSelect: groupOff }] : []),
      ...(n === 1 ? [{ label: "上移一層", icon: "insU" as const, onSelect: () => layer(1) }, { label: "下移一層", icon: "insD" as const, onSelect: () => layer(-1) }] : []),
      ...(restored ? [{ label: "換回版面的樣子", icon: "undo" as const, sep: true, onSelect: () => edit(restored) }] : []),
      { label: "再製", icon: "copy", shortcut: "⌘D", sep: true, onSelect: () => void paste(true) },
      { label: cellItems.length ? "刪除表格" : "刪除", icon: "trash", shortcut: "⌫", danger: true, onSelect: removeShapes },
    ];
    const items: CtxItem[] = n
      ? inside ? cellItems : [...cellItems, ...shapeItems()]
      : [
          ...(target.pic ? [{ label: "選圖片放進這裡", icon: "image" as const, onSelect: () => void fillPic(target.key, target.pic!) }] : []),
          ...(plan && !top ? (["title", "body", "pic"] as const).filter((k) => k !== "title" || !hasTitle(now().root)).map((k): CtxItem => {
            const b = k === "title" ? box(file.w * 0.8, 120) : box(file.w * 0.4, file.h * 0.5);
            return { label: { title: "新增標題框", body: "新增內文框", pic: "新增圖片框" }[k], icon: k === "pic" ? "image" : k === "title" ? "text" : "textLeft", onSelect: () => add(frame(k, b, now().root)) };
          }) : []),
          ...(target.thumb ? [] : ([
          { label: "新增文字", icon: "text", sep: !!target.pic || !!plan, onSelect: () => add(textBox(box(400, 48)), true) },
          { label: "新增方形", icon: "section", onSelect: () => add(figure(box(240, 140), "rect")) },
          { label: "新增圓角方形", icon: "card", onSelect: () => add(figure(box(240, 140), "roundRect")) },
          { label: "新增圓形", icon: "circle", onSelect: () => add(figure(box(160, 160), "ellipse")) },
          { label: "新增箭頭", icon: "arrowR", onSelect: () => add(figure(box(200, 100), "rightArrow")) },
          { label: "新增圖片", icon: "image", onSelect: () => void addPicture(target.p) },
          ] as CtxItem[])),
          ...(plan ? [] : ([
          { label: "從這張播放", icon: "play", sep: !target.thumb, onSelect: onPlay },
          { label: "在後面新增投影片", icon: "plus", onSelect: () => addSlide(index) },
          { label: "再製", icon: "copy", shortcut: "⌘D", onSelect: copySlide },
          { label: target.hidden ? "取消隱藏" : "隱藏", icon: "eye", onSelect: () => edit(setHidden(now(), !target.hidden)) },
          { label: "刪除投影片", icon: "trash", shortcut: "⌫", danger: true, sep: true, onSelect: removeSlide },
          ] as CtxItem[])),
        ];
    setMenu({ x: target.x, y: target.y, items });
    setTarget(null);
  }, [target, pick]);

  // 在文字框裡打字時貼上資料庫：不放進文字框，放在這張投影片上
  const onPasteDb = (e: React.ClipboardEvent) => {
    const d = editing && dbClipIn(e.clipboardData);
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    void pasteDb(d);
  };

  // ---------- 鍵盤 ----------
  const onKey = (e: React.KeyboardEvent) => {
    // 新增列的搜尋框：只有 Esc 往外
    if ((e.target as Element).closest(".ins-bar input")) {
      if (e.key === "Escape" && !e.nativeEvent.isComposing) (rest(), root.current?.focus({ preventScroll: true }));
      return e.stopPropagation();
    }
    if ((e.target as Element).closest(".ProseMirror, textarea")) {
      // 講稿：Esc 先離開打字
      if (e.key === "Escape" && (e.target as Element).tagName === "TEXTAREA" && !e.nativeEvent.isComposing) root.current?.focus({ preventScroll: true });
      return e.stopPropagation();
    }
    if (isFull && !editing) {
      const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key];
      if (by) (e.stopPropagation(), setPick(deck.slides[Math.max(0, Math.min(deck.slides.length - 1, index + by))].key));
      return;
    }
    if (!editing) return;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    const step = e.shiftKey ? 10 : 1;
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (mod && key === "z") travel(e.shiftKey ? "redo" : "undo");
    else if (mod && key === "y") travel("redo");
    else if (mod && key === "d") sel.length ? void paste(true) : top ? void 0 : plan ? duplicatePlan(pick!) : copySlide();
    else if (mod && key === "g") e.shiftKey ? groupOff() : groupUp();
    else if (mod && (key === "c" || key === "x") && !e.shiftKey && sel.length) {
      if (copyShapes(file, now(), sel)) {
        dropDbClip();
        if (key === "x") removeShapes();
      }
    } else if (mod && key === "v" && !e.shiftKey && dbClipNow()) void pasteDb(dbClipNow()!);
    else if (mod && key === "v" && !e.shiftKey && hasClip()) void paste();
    else if (mod && key === "a") setSel(slide ? shapesOf(slide.root).map((s) => s.id) : []);
    else if (mod && key === "s") void 0;
    else if (mod) return;
    else if (isFull && !e.altKey && !e.nativeEvent.isComposing && (plan ? PLAN_TOOLS : TOOLS).some((t) => t.code === e.code)) press((plan ? PLAN_TOOLS : TOOLS).find((t) => t.code === e.code)!.kind);
    else if (e.key === "Escape") {
      if (performance.now() - shut.current < 100) void 0; // 這一下是關選單
      else if (tool || tools) rest();
      else if (part) setPart(null);
      else if (sel.length) setSel(parentOf(sel[0]) ? [parentOf(sel[0])] : []);
      else if (plan) leavePlan();
      else onExit();
    } else if (e.key === "Backspace" || e.key === "Delete") part ? inTable(part.id, (x) => clearCells(x, part.area), () => part.area) : sel.length ? removeShapes() : top ? void 0 : plan ? removePlan(pick!) : removeSlide();
    else if (e.key === "Enter" && sel.length === 1 && !plan && emptyPic(slide && shapeAt(slide.root, sel[0]))) void fillPic(pick!, sel[0]);
    else if (e.key === "Enter" && sel.length === 1 && canType(slide, sel[0])) setTyping({ id: sel[0], at: null });
    else if (dir && sel.length) move(dir[0] * step, dir[1] * step, e.repeat);
    else if (dir && plan) {
      const list = [...file.layouts.values()].flatMap((l, i, all) => (all[i - 1]?.master === l.master ? [l.part] : [l.master.part, l.part]));
      setPick(list[Math.max(0, Math.min(list.length - 1, list.indexOf(pick ?? "") + (dir[0] || dir[1])))] ?? pick);
    } else if (dir) setPick(deck.slides[Math.max(0, Math.min(deck.slides.length - 1, index + (dir[0] || dir[1] * cols)))]?.key ?? pick);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // ---------- 外觀（設計圖 96d） ----------
  const colors = (l: ReturnType<typeof file.layoutOf>) => ctxOf(l?.master, { colors: {}, fonts: { major: { latin: "", ea: "" }, minor: { latin: "", ea: "" } } });
  const theme = (): ThemeNow => {
    const s = find(pickRef.current) ?? deckRef.current.slides[0];
    const l = s && file.layoutOf(s);
    const m = l?.master;
    const { look } = deckRef.current;
    const was = m ? file.original(m) : {};
    const t = m?.theme ?? { colors: {}, fonts: { major: { latin: "", ea: "" }, minor: { latin: "", ea: "" } } };
    const id = look?.id || (m ? themeId(t.colors, m.map) : "");
    const name = look?.custom ? snapRef.current.slideThemes[id]?.name || look.custom.name : THEMES.find((x) => x.id === id)?.name ?? "原本的主題";
    const { sheet, layouts } = look?.custom ?? {};
    const data = { ...asTheme(t.colors, m?.map ?? {}, t.fonts, name), ...(sheet && { sheet, layouts }) };
    const drift = driftOf(file, deckRef.current);
    const set = (next: Look | null, more?: boolean) => {
      put({ look: next }, more);
      // 只選了整份：馬上存，白板的 ⌘Z 就能復原
      if (!live.current.editing) (save(), (past.current = { undo: [], redo: [] }));
    };
    return {
      id,
      name,
      edited: isEdited(look) || drifted(drift),
      drift,
      look: look ?? null,
      original: { bg: was[m?.map.bg1 ?? "lt1"], text: was[m?.map.tx1 ?? "dk1"], accent: was.accent1 },
      data,
      set,
      change: (c, more) => set({ id, custom: { ...data, ...c }, edited: true }, more),
      edit: readOnly || !m ? undefined : () => {
        if (isFull) return enterPlan(m.part);
        openPlan(m.part);
      },
      save: () => setSaving(true),
      pick: wear,
      update: async () => {
        const { look, plans, tops } = deckRef.current;
        if (await keepTheme(name, id))
          toast(`已更新主題「${name}」`, {
            label: "復原",
            run: () => {
              store.undo.undo();
              if (live.current.editing && root.current) put({ look, plans, tops });
            },
          });
      },
    };
  };
  /** 現在的顏色、字型和版面存成「我的主題」；id 有給是更新那一個 */
  const keepTheme = async (name: string, id?: string): Promise<boolean> => {
    const was = deckRef.current;
    const part = topOf();
    const hub = mediaHub();
    if (!part || !hub) return false;
    try {
      const { sheet: _, layouts: _n, ...colors } = theme().data;
      const p = await pack(file, was, part, { ...colors, name });
      if (p.blob.size > MAX_SHEET) return toast("主題太大（上限 20 MB），請換小一點的背景或標誌圖片", undefined, { icon: "error" }), false;
      const custom = { ...colors, name, sheet: await hub.saveSheet(p.blob), layouts: p.layouts };
      const at = saveSlideTheme(store, custom, id);
      hub.push();
      // 存的時候又改了顏色：這份簡報的照新的
      if (root.current && live.current.editing && deckRef.current.look === was.look) put({ look: { id: at, custom }, ...p.mark(deckRef.current) });
      return true;
    } catch (e) {
      console.error(e);
      toast("主題沒有存成，請再試一次", undefined, { icon: "error" });
      return false;
    }
  };
  const back = useRef(travel);
  back.current = travel;
  /** 換成「我的主題」，舊的投影片照規則對到新的版面 */
  const wear = async (t: SlideTheme, whole: boolean, update = false) => {
    const look = myLook(t);
    const { sheet: _, layouts: _n, ...colors } = look.custom!;
    const keep = () => {
      // 只選了整份：馬上存，白板的 ⌘Z 就能復原
      if (!live.current.editing) (save(), (past.current = { undo: [], redo: [] }));
    };
    const plain = () => (put({ look: { ...look, custom: colors } }), keep());
    if (!t.sheet || !whole) return plain();
    let use: Awaited<ReturnType<typeof dress>> | null = null;
    try {
      const sheet = await openSheet(t.sheet);
      use = sheet && (await dress(file, sheet));
    } catch (e) {
      console.error(e);
    }
    // 等的時候關掉了
    if (!root.current) return;
    if (!use) {
      if (!update) plain();
      return toast(update ? "新的版面還沒下載到這台裝置，連上網路後再更新" : "版面還沒下載到這台裝置，先只換了顏色和字型", undefined, { icon: "error" });
    }
    const part = topOf();
    if (!part) return;
    const was = deckRef.current;
    const r = use(was, look, part);
    setSel([]);
    setTyping(null);
    put(r.change);
    const now = deckRef.current;
    if (planRef.current) setPick(part);
    keep();
    const n = now.slides.length;
    if (!n) return;
    toast(r.kept ? `${n} 張投影片裡，${r.moved} 張換了版面，${r.kept} 張留著原本的版面` : `${n} 張投影片都換了版面`, {
      label: "復原",
      run: () => {
        if (!root.current) return;
        if (deckRef.current !== now) return toast("之後又改過了，請用 ⌘Z 一步一步復原");
        if (live.current.editing) return back.current("undo");
        put({ slides: was.slides, look: was.look, plans: was.plans, tops: was.tops });
        keep();
      },
    });
  };
  /** 在白板上：打開全螢幕，那邊接著進入編輯主題和版面 */
  const openPlan = (part: string, add = false) => {
    askPlan({ itemId, part, add });
    // 先結束編輯、存好，全螢幕才讀得到最後的內容
    if (live.current.editing) flushSync(onExit);
    openOffice(itemId, { ch: 0, page: Math.max(0, index) });
  };
  const bgImage = async (id: string | null) => {
    const blob = id ? null : await pickImage();
    if (!id && !blob) return;
    const pic = id ? await mediaPicture(id) : await asPicture(blob!);
    if (!pic) return toast("這張圖片打不開", undefined, { icon: "error" });
    const name = await file.pkg.addImage("ppt", pic.blob);
    const s = find(pickRef.current);
    if (s && live.current.editing) edit(setBgImage(s, name, pic, file.w, file.h));
  };
  const themeRef = useRef(theme);
  themeRef.current = theme;
  useEffect(() => (free && !isFull ? offer(itemId, { theme: () => themeRef.current() }) : undefined), [free, isFull, itemId]);

  // ---------- 出現（設計圖 96e） ----------
  const animTools = (s: Slide): AnimTools | null => {
    // 群組裡面的不能單獨有動畫，和 PowerPoint 一樣
    const e = sel.length === 1 && !parentOf(sel[0]) ? shapeAt(s.root, sel[0]) : undefined;
    const sp = e && spOf(e);
    if (!sp) return null;
    const list = animsOf(s.root);
    const all = list && entriesOf(list);
    const mine = all?.find((x) => x.sp === sp);
    const a = mine?.parts[0];
    const change = (f: (root: El) => El, more?: boolean) => edit({ ...now(), root: f(now().root) }, more);
    return {
      now: a ? { effect: a.effect, dir: a.dir, when: a.when, ms: a.ms, by: mine!.by } : null,
      list: all && all.map((x) => ({ sp: x.sp, name: nameOf(s.root, x.sp), note: noteOf(x), on: x.sp === sp })),
      canSplit: !!mine?.by || canSplit(e),
      set: (c, more) => change((r) => setAnim(r, sp, c), more),
      move: (from, to) => change((r) => moveAnim(r, from, to)),
      pick: (x) => {
        const id = placesOf(now().root).get(x);
        if (id) setSel([id]);
      },
      clear: () => change(clearAnims),
      play: () => setDemo({ key: s.key, kind: "anim" }),
      show: setNums,
    };
  };
  /** 有動畫的物件角落的號碼 */
  const animNums = (s: Slide) => {
    const l = file.layoutOf(s);
    const places = placesOf(s.root);
    return entriesOf(animsOf(s.root) ?? []).map((x, i) => {
      const id = places.get(x.sp);
      if (!id) return null;
      const b = bounds(placed(s.root, id, l));
      const on = sel.includes(id);
      return (
        <Fragment key={i}>
          {!on && <div className="sl-moves" style={{ left: b.x, top: b.y, width: b.w, height: b.h }} />}
          <span className={`sl-num${on ? " on" : ""}`} style={{ left: b.x, top: b.y }}>{i + 1}</span>
        </Fragment>
      );
    });
  };

  // ---------- 版面（設計圖 97） ----------
  const layoutsOf = (s: Slide | undefined) => {
    const all = [...file.layouts.values()];
    const m = s && file.layoutOf(s)?.master;
    return { file, look, list: m ? all.filter((x) => x.master === m) : all };
  };
  /** 選版面再新增：按鈕的位置、放在第幾張後面 */
  const [which, setWhich] = useState<{ at: DOMRect; after: number } | null>(null);
  const shutWhich = useCallback(() => setWhich(null), []);
  const addTile = (style: React.CSSProperties) => {
    const last = deck.slides.length - 1;
    return (
      <div className="sl-addwrap" style={style}>
        <button className="sl-add" aria-label="新增投影片" onClick={() => addSlide(last)}>
          <Icon name="plus" size={isFull ? 18 : 22} />
        </button>
        <button className="sl-which" aria-label="選版面新增投影片" title="選版面新增" onClick={(e) => setWhich({ at: e.currentTarget.getBoundingClientRect(), after: last })}>
          <Icon name="chevD" size={14} />
        </button>
      </div>
    );
  };

  // ---------- Floating Bar ----------
  /** 正在改框的提示文字：Floating Bar 還是改整個框 */
  const prompting = !!plan && !!typing && !!slide && !!placeholder(shapeAt(slide.root, typing.id) ?? el("x"));
  const frameTools = (s: Slide, l: ReturnType<typeof file.layoutOf>, c: ReturnType<typeof colors>): { frame: FrameTools; text: TextState | null; set(c: TextChange): void } | null => {
    const e = plan && sel.length === 1 ? shapeAt(s.root, sel[0]) : undefined;
    const kind = isNum(e) ? "num" : frameKind(e);
    if (!e || !kind) return null;
    const level = kind === "body" ? level_ : 0;
    const t = frameText(e, level, l, c);
    const apply = (f: (root: El) => El) => {
      // 打字中：先收起來，不然會用舊的內容蓋掉
      setTyping(null);
      const s = now();
      edit({ ...s, root: f(s.root) });
      root.current?.focus({ preventScroll: true });
    };
    const change = (f: (e: El) => El) => apply((r) => editShape(r, sel[0], f));
    return {
      text: kind === "pic" ? null : t.text,
      set: (x) => (top ? apply((r) => changeTop(r, sel[0], level, x)) : change((e) => changeFrame(e, level, x))),
      frame: { kind, level, setLevel, anchor: t.anchor, setAnchor: (a) => change((e) => anchored(e, a)), prompt: top || kind === "num" ? undefined : () => setTyping({ id: sel[0], at: null }), remove: top ? undefined : removeShapes },
    };
  };
  useEffect(() => {
    if (!editing || (typing && !prompting) || !slide) return;
    const l = file.layoutOf(slide);
    const c = colors(l);
    const picked = sel.flatMap((id) => shapeAt(slide.root, id) ?? []);
    const at = part?.area ?? null;
    const style = picked.length ? styleNow(picked, c, at) : null;
    const box = style?.table && tableEl(sel[0]);
    // 列高照畫面：字多的時候會比檔案裡寫的高
    if (box) style.table!.box.h = one(at ? highOf(box).slice(at.t, at.b) : highOf(box));
    setActive({
      kind: "slides",
      itemId,
      text: null,
      set: () => {},
      ...frameTools(slide, l, c),
      palette: paletteOf(c),
      style,
      paint: (p, more) => {
        const s = now();
        const tb = p.table && tableEl(sel[0]);
        const sizes = tb && sizing(p.table!, { col: sizesOf(shapeAt(s.root, sel[0])!, "col"), row: highOf(tb) }, at, null, room(sel[0]), (a, i) => fitOf(tb, a, i, true));
        if (sizes) p = { table: { sizes } };
        edit({ ...s, root: sel.reduce((r, id) => editShape(r, id, (e) => restyle(e, p, c, at)), s.root) }, more);
        const t = (p.table?.style || p.table?.color) && shapeAt(now().root, sel[0]);
        if (t) tableLook.current = markOf(t);
      },
      bg: picked.length ? null : { now: bgNow(slide, l, c), gradients: gradients(c), set: (ch, more) => edit(setBg(now(), ch), more), image: (id) => void bgImage(id), base: !!top, all: plan ? undefined : () => put({ slides: bgToAll(deckRef.current.slides, now()) }) },
      shared: plan && !top && !picked.length ? { on: sharedOn(slide.root), set: (on) => edit({ ...now(), root: setShared(now().root, on) }) } : null,
      num: plan && !picked.length ? { on: numOn(slide.root, usersOf(slide.key)), set: setNumber } : null,
      theme: picked.length || (plan && !top) ? null : theme(),
      top: !!top,
      turn: picked.length || plan ? null : {
        now: turnOf(slide.root),
        set: (t, more) => edit({ ...now(), root: setTurn(now().root, t) }, more),
        all: () => {
          const t = turnOf(now().root);
          const { kind } = t;
          if (kind === "other") return toast("這個換頁效果不能套用到全部");
          put({ slides: deckRef.current.slides.map((s) => (s.key === pickRef.current ? s : { ...s, root: setTurn(s.root, { kind, ms: t.ms }) })) });
        },
        play: () => setDemo({ key: slide.key, kind: "turn" }),
      },
      anim: plan ? null : animTools(slide),
      layouts: picked.length || plan ? null : {
        ...layoutsOf(slide),
        now: l,
        pick: (part) => {
          const s = now();
          const to = file.layouts.get(part);
          if (to && part !== file.layoutOf(s)?.part) edit(switched(s, to));
        },
        edit: (add) => {
          if (!l) return;
          if (isFull) enterPlan(l.part, add);
          else openPlan(l.part, add);
        },
      },
      focus: () => root.current?.focus({ preventScroll: true }),
    });
  }, [editing, typing, slide, look, sel.join(), part?.area, itemId, file, plan, level_, snap.slideThemes]);
  // 沒有東西可以改的時候才收掉；換內容時不收，打開的選單才不會關掉
  const barOn = editing && (!typing || prompting) && !!slide;
  useEffect(() => (barOn ? () => setActive(null, itemId) : undefined), [barOn, itemId]);

  // ---------- 拖進來（設計圖 93e） ----------
  // ---------- 資料庫放進來（Design/office-spec.md「資料庫放進 Word 和 PowerPoint」，設計圖 102b、102c） ----------
  /** 一張放不下：分成好幾張、只放前幾列，或取消 */
  const askSplit = (t: DbTable, pages: number, per: number) =>
    new Promise<Choice | null>((done) => {
      let first = false;
      void confirm({
        title: "一張投影片放不下",
        body: `「${t.title}」有 ${t.rows.filter((r) => r.kind === "row").length} 列，一張投影片放不下。分成好幾張時，每張都有標題列。`,
        confirmLabel: `分成 ${pages} 張`,
        alt: { label: `只放前 ${per} 列`, run: () => void (first = true) },
      }).then((ok) => done(ok ? "split" : first ? "first" : null));
    });
  /** 表格（或圖表的圖片）放進簡報；at 是數字時新增一張。回傳 null 是沒有放 */
  const placeDb = async (slides: Slide[], at: DbAt, d: DbThing): Promise<Slide[] | null> => {
    if (d.kind === "table")
      return putDbTable(file, slides, at, d.table, lastTable(), (pages, per) => askSplit(d.table, pages, per), d.src && { src: { ws: store.workspace, board: d.src.board, db: d.src.db, view: d.src.view }, viewName: d.src.viewName });
    const blob = await d.blob;
    const pic = blob && (await asPicture(blob));
    if (!pic) {
      toast("圖表沒辦法變成圖片", undefined, { icon: "error" });
      return null;
    }
    if (typeof at === "number") {
      const i = Math.min(at, slides.length);
      const s = await layOut(file, slides[i - 1] ?? slides[0], d.title, [], [pic]);
      return [...slides.slice(0, i), s, ...slides.slice(i)];
    }
    const s = slides.find((x) => x.key === at.key);
    if (!s) return null;
    const c = contentArea(file, s);
    const next = await addPictureTo(file, c.slide, pic, c.area);
    return slides.map((x) => (x.key === s.key ? next : x));
  };
  // ---------- 同步的表格（Design/office-spec.md「同步的表格」，設計圖 103b） ----------
  const sameSrc = (a: SyncSrc, b: SyncSrc) => a.board === b.board && a.db === b.db && a.view === b.view && a.sig === b.sig;
  const openSrc = (src: SyncSrc) => openDatabase({ boardId: src.board, dbId: src.db });
  const findFrame = (src: SyncSrc) => {
    for (const sl of deckRef.current.slides) for (const f of syncedFrames(store, sl.root)) if (sameSrc(f.src, src)) return { slide: sl, ...f };
    return null;
  };
  /** 同步自己的修改：不被擋。merge：不算一步 ⌘Z */
  const putSync = (slides: Slide[], merge: boolean) => {
    syncAllow.current = true;
    try {
      put({ slides }, merge);
    } finally {
      syncAllow.current = false;
    }
  };
  const unsync = (src: SyncSrc) => {
    const f = findFrame(src);
    if (!f) return;
    putSync(deckRef.current.slides.map((x) => (x.key === f.slide.key ? { ...x, root: editShape(x.root, f.id, (e) => setDescr(e, null)) } : x)), false);
    toast("已取消同步，現在是一般的表格");
  };
  const dropFrame = (src: SyncSrc) => {
    const f = findFrame(src);
    if (!f) return;
    putSync(deckRef.current.slides.map((x) => (x.key === f.slide.key ? { ...x, root: editShape(x.root, f.id, () => null) } : x)), false);
    setSel([]);
  };
  const warned = useRef(0);
  syncWarnRef.current = (src: SyncSrc) => {
    if (Date.now() - warned.current < 1500) return;
    warned.current = Date.now();
    toast("這是同步的表格，請在資料庫裡改", { label: "打開資料庫", run: () => openSrc(src) }, { also: { label: "取消同步", run: () => unsync(src) } });
  };
  /** 在別的軟體改過字的表格：問過的答案 */
  const decided = useRef(new Map<string, "asking" | "update" | "keep">());
  /** 照資料庫更新；force：字一樣也重做；view：換檢視；pt：縮小字 */
  const syncNow = (o: { force?: boolean; only?: SyncSrc; view?: string; pt?: number } = {}) => {
    if (!live.current.editing || store.readOnly || plan) return;
    let changed = false;
    const next = deckRef.current.slides.map((sl) => {
      let root = sl.root;
      for (const f of syncedFrames(store, sl.root)) {
        if (o.only && !sameSrc(f.src, o.only)) continue;
        const src = { ...f.src, ...(o.view && { view: o.view }), ...(o.pt && { pt: o.pt }) };
        const st = resolveSync(store, src);
        if (st.kind !== "ok") continue;
        if (sigOf(dbGrid(st.table)) === f.src.sig && !o.force && !o.view && !o.pt) continue;
        const cur = sigOf(frameGrid(f.e));
        // 在別的軟體改過字：先問
        if (cur !== f.src.sig) {
          const key = `${descrOf(f.e)}\u0000${cur}`;
          const d = decided.current.get(key);
          if (!d) {
            decided.current.set(key, "asking");
            let off = false;
            void confirm({ title: "這個表格在別的地方改過字", body: "更新會蓋掉在別的軟體裡改的字。要保留的話，取消同步。", confirmLabel: "更新", alt: { label: "取消同步", run: () => void (off = true) } }).then((ok) => {
              decided.current.set(key, ok ? "update" : "keep");
              if (off) unsync(f.src);
              else if (ok) syncNow();
            });
          }
          if (d !== "update") continue;
        }
        const box = boxOf(f.e, file.layoutOf(sl));
        root = editShape(root, f.id, () => rebuildFrame(f.e, f.id, box, st.table, { ws: f.src.ws || store.workspace, board: src.board, db: src.db, view: src.view, pt: src.pt }, st.view.name));
        changed = true;
      }
      return root === sl.root ? sl : { ...sl, root };
    });
    // 自動更新不算一步 ⌘Z；換檢視、縮小字是自己的修改
    if (changed) putSync(next, !o.view && !o.pt);
  };
  const syncNowRef = useRef(syncNow);
  syncNowRef.current = syncNow;
  const syncStarted = useRef(false);
  useEffect(() => {
    if (!editing) {
      syncStarted.current = false;
      return;
    }
    const first = !syncStarted.current;
    syncStarted.current = true;
    const t = setTimeout(() => syncNowRef.current(), first ? 0 : 1000);
    return () => clearTimeout(t);
  }, [snap, editing]);
  // 下載之前：正在編輯的檔案由這裡更新再存（refreshSync.ts）
  useEffect(() => {
    if (!editing || store.readOnly) return;
    const id = doc.id;
    const run = async () => {
      await syncNowRef.current();
      await live.current.doc.flush();
    };
    liveSync.set(id, run);
    return () => void (liveSync.get(id) === run && liveSync.delete(id));
  }, [editing, doc.id, store]);
  const staleRef = useRef(onStale);
  staleRef.current = onStale;
  useEffect(() => {
    const now = deckRef.current.slides;
    staleRef.current?.(!editing && !!now && staleSync(store, now));
  });
  /** 超出投影片：分成好幾張，不再同步 */
  const splitSynced = async (src: SyncSrc) => {
    const f = findFrame(src);
    const st = f && resolveSync(store, f.src);
    if (!f || st?.kind !== "ok") return;
    const slides = deckRef.current.slides.map((x) => (x.key === f.slide.key ? { ...x, root: editShape(x.root, f.id, () => null) } : x));
    const out = await putDbTable(file, slides, { key: f.slide.key }, st.table, markOf(f.e), async () => "split");
    if (out) putSync(out, false);
  };
  /** 選了同步的表格：左上角的標籤和選單；超出投影片的提示 */
  const syncTag = (id: string): (SyncTag & { over?: CtxItem[] }) | null => {
    const sl = now();
    const e = sl && shapeAt(sl.root, id);
    const src = e && syncHere(store, descrOf(e));
    if (!e || !src) return null;
    const st = resolveSync(store, src);
    const { text, tone } = syncLabel(st);
    const db = st.kind === "ok" || st.kind === "view" ? st.db : null;
    const items: CtxItem[] = [];
    if (st.kind === "ok") items.push({ label: "現在更新", icon: "reload", onSelect: () => syncNow({ force: true, only: src }) }, { label: "打開資料庫", icon: "external", onSelect: () => openSrc(src) });
    if (db) items.push({ label: "換檢視", icon: "table", sub: db.views.filter((x) => x.kind !== "chart").map((x) => ({ label: x.name, icon: x.id === src.view ? "check" : undefined, disabled: x.id === src.view, onSelect: () => syncNow({ only: src, view: x.id }) })) });
    items.push({ label: "取消同步", icon: "x", sep: items.length > 0, onSelect: () => unsync(src) });
    items.push({ label: "刪除表格", icon: "trash", danger: true, onSelect: () => dropFrame(src) });
    const title = st.kind === "ok" ? `從「${st.table.title}」的「${st.view.name}」檢視同步` : st.kind === "deleted" ? "資料庫已刪除：表格保留最後的樣子" : st.kind === "view" ? "用的檢視已刪除：選另一個檢視，或取消同步" : "你看不到這個資料庫所在的白板：有權限的人打開時才會更新";
    const pt = ptOf(e) ?? 18;
    const over: CtxItem[] = [
      { label: pt > 10 ? `縮小字（${pt - 1} pt）` : "縮小字（已經是最小的 10 pt）", disabled: pt <= 10 || st.kind !== "ok", onSelect: () => syncNow({ only: src, pt: pt - 1 }) },
      { label: "分成好幾張（不再同步）", disabled: st.kind !== "ok", onSelect: () => void splitSynced(src) },
    ];
    return { text, tone, title, items, warn: () => syncWarnRef.current(src), over };
  };

  /** ⌘V：放進正在看的那一張；一起複製的卡片不放，只放第一個資料庫 */
  const pasteDb = async (parts: ClipPart[]) => {
    const first = parts.find((x) => x.kind === "db");
    if (!first || first.kind !== "db") return;
    if (parts.length > 1) toast("一次放一個資料庫");
    const d = first.thing;
    const before = deckRef.current;
    const key = pickRef.current;
    if (!key || !live.current.editing || store.readOnly) return;
    const next = await placeDb(before.slides, { key }, d);
    // 等圖片、等回答時內容改了：放棄
    if (!next || deckRef.current !== before || !live.current.editing) return;
    put({ slides: next });
    setSel([]);
    setTyping(null);
  };
  const api = useRef({ gapAt, hit, put, placeDb });
  api.current = { gapAt, hit, put, placeDb };
  useEffect(() => {
    if (!free || isFull) return;
    const env = {
      picture: mediaPicture,
      cardName: (id: string) => snapRef.current.cards[id]?.name || "未命名卡片",
      mediaName: (id: string) => snapRef.current.media[id]?.name ?? "",
    };
    const z = () => {
      const c = root.current!.getBoundingClientRect();
      return { c, k: c.width / root.current!.offsetWidth || 1 };
    };
    return offer(itemId, {
      where: () => ({ ch: 0, page: Math.max(0, deckRef.current.slides.findIndex((s) => s.key === pickRef.current)) }),
      spot: (x, y, what) => {
        if (!root.current) return null;
        const { c, k } = z();
        if (x < c.left || x > c.right || y < c.top || y > c.bottom) return null;
        const cards = [...root.current.querySelectorAll<HTMLElement>("[data-slide]")];
        // 圖片放進那一張；資料庫在投影片上放進那一張，在兩張之間是新的一張
        if (what === "image" || what === "database") {
          const card = cards.find((e) => {
            const r = e.getBoundingClientRect();
            return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
          });
          if (card) {
            const r = card.getBoundingClientRect();
            return { box: { x: r.left, y: r.top, w: r.width, h: r.height }, at: { key: card.dataset.slide, x: ((x - r.left) / r.width) * file.w, y: ((y - r.top) / r.height) * file.h } };
          }
          if (what === "image") return null;
        }
        const i = api.current.gapAt(x, y);
        // 一列的最後：線畫在那一張的右邊，不跳到下一列
        const prev = cards[i - 1]?.getBoundingClientRect();
        const next = cards[i]?.getBoundingClientRect();
        const r = next && (!prev || y >= next.top - 4) ? next : prev;
        if (!r) return null;
        const w = Math.max(3, 3 * k);
        return { line: { x: (r === next ? r.left - (GAP / 2) * k : r.right + (GAP / 2) * k) - w / 2, y: r.top, w, h: r.height }, at: i };
      },
      put: async (at: unknown, t: Things) => {
        let slides = [...deckRef.current.slides];
        const before = deckRef.current;
        if (t.cards?.length) {
          const i = Math.min(at as number, slides.length);
          const made: Slide[] = [];
          for (const c of t.cards) made.push(await toSlide(file, slides[i - 1] ?? slides[0], c.name, c.blocks(0), env));
          slides.splice(i, 0, ...made);
        }
        if (t.db) {
          const next = await api.current.placeDb(slides, at as DbAt, t.db);
          if (!next) return;
          slides = next;
        }
        const p = at as { key?: string; x: number; y: number };
        for (const id of t.images ?? []) {
          const pic = await mediaPicture(id);
          if (!pic) {
            toast("這張圖片還沒下載到這台裝置", undefined, { icon: "error" });
            continue;
          }
          const s = slides.find((x) => x.key === p.key);
          if (!s) return;
          const w = file.w * 0.5;
          const h = file.h * 0.5;
          const next = await addPictureTo(file, s, pic, { x: p.x - w / 2, y: p.y - h / 2, w, h });
          slides = slides.map((x) => (x.key === s.key ? next : x));
        }
        // 等圖片時內容改了：放棄
        if (deckRef.current !== before || !slides.some((s, i) => s !== before.slides[i])) return;
        api.current.put({ slides });
        if (!live.current.editing) {
          past.current = { undo: [], redo: [] };
          save();
        }
      },
    });
  }, [free, isFull, file, itemId, toast, save]);

  // ---------- 全螢幕 ----------
  const [area, setArea] = useState({ w: 0, h: 0 });
  const stage = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const s = stage.current;
    if (!s) return;
    const ro = new ResizeObserver(() => setArea({ w: s.clientWidth, h: s.clientHeight }));
    ro.observe(s);
    return () => ro.disconnect();
  }, [isFull]);
  const onAt = useRef(full?.onAt);
  onAt.current = full?.onAt;
  useEffect(() => {
    if (index < 0) return;
    onAt.current?.(Math.max(0, index), deck.slides.length);
    if (isFull) root.current?.querySelector(".sl-thumbs .picked")?.scrollIntoView({ block: "nearest" });
  }, [index, deck.slides.length, isFull]);
  useEffect(() => {
    if (isFull) root.current?.focus({ preventScroll: true });
  }, [isFull]);

  /** 選了「主題」的標題或內文：哪些版面會跟著變（設計圖 98c） */
  const looksNote = (master: string, kind: ReturnType<typeof frameKind>) => {
    if (kind !== "title" && kind !== "body") return null;
    const { all, own } = lookers(plans(), master, kind);
    const what = kind === "title" ? "標題" : "內文";
    const names = own.map((p) => `「${file.layouts.get(p.part)?.name || "未命名版面"}」`);
    return (
      <div className="pl-note" style={{ width: file.w * Math.max(0.1, Math.min((area.w - 144) / file.w, (area.h - 252) / file.h)) }}>
        <b>{!all.length ? `沒有版面用到${what}` : own.length ? `有${what}的 ${all.length} 個版面裡，${all.length - own.length} 個會跟著變` : `有${what}的 ${all.length} 個版面都會跟著變`}</b>
        {own.length > 0 && (
          <>
            <span>{names.slice(0, 3).join("")}{names.length > 3 && `等 ${names.length} 個`}的{what}自己設定過，所以不變。</span>
            <button onPointerDown={(e) => e.preventDefault()} onClick={() => put({ plans: sameLooks(plans(), master, kind), tops: [...(deckRef.current.tops ?? [])] })}>全部改成一樣</button>
          </>
        )}
      </div>
    );
  };
  /** 選取框、縮放與旋轉的把手、表格的把手 */
  const marks = (s: Slide) => {
    const l = file.layoutOf(s);
    const ids = sel.filter((id) => shapeAt(s.root, id));
    if (!ids.length) return null;
    const many = ids.length > 1;
    const css = (b: Box | Rect): React.CSSProperties => ({ left: b.x, top: b.y, width: b.w, height: b.h, transform: "rot" in b && b.rot ? `rotate(${b.rot}deg)` : undefined });
    const corners = (id: string) => ["nw", "ne", "sw", "se"].map((c) => <i key={c} className={`sl-h ${c}`} onPointerDown={(ev) => resize(ev, id, c)} />);
    const up = parentOf(ids[0]);
    const e = shapeAt(s.root, ids[0])!;
    const b = placed(s.root, ids[0], l);
    const tbl = !many && tableOf(e) ? e : null;
    const a = (b.rot * Math.PI) / 180;
    return (
      <>
        {up && <div className="sl-sel group" style={css(placed(s.root, up, l))} />}
        {many && ids.map((id) => <div key={id} className="sl-sel many" style={css(placed(s.root, id, l))} />)}
        {many && !drag?.band && <div className="sl-sel" style={css(union(ids.map((id) => bounds(placed(s.root, id, l)))))}>{ids.every((id) => movable(shapeAt(s.root, id))) && corners(ids[0])}</div>}
        {!many && (
          <div className={`sl-sel${typing ? " typing" : ""}${isLine(e, b) ? " line" : ""}`} style={css(b)}>
            {!typing && movable(e) && !drag?.band && (isLine(e, b) ? endsOf(b).map((p, n) => <i key={n} className="sl-h" style={{ left: p.x - b.x, top: p.y - b.y, cursor: "move" }} onPointerDown={(ev) => resize(ev, ids[0], n ? "b" : "a")} />) : !tbl && corners(ids[0]))}
            {!typing && movable(e) && e.name !== "p:graphicFrame" && !isLine(e, b) && !drag?.band && <i className="sl-turn" title="旋轉" onPointerDown={(ev) => rotate(ev, ids[0])} />}
          </div>
        )}
        {drag?.angle !== undefined && <span className="sl-angle" style={{ left: b.x + b.w / 2 + (b.h / 2) * Math.sin(a), top: `calc(${b.y + b.h / 2 - (b.h / 2) * Math.cos(a)}px - 20 * var(--u))` }}>{Math.round(drag.angle)}°</span>}
        {tbl && (!drag || drag.root !== slide?.root) && (
          <TableMarks
            id={ids[0]}
            e={tbl}
            b={b}
            area={part?.area ?? null}
            acts={frameActs(ids[0])}
            sync={syncTag(ids[0])}
            slideH={file.h}
            onMenu={(x, y, items) => setMenu({ x, y, items })}
          />
        )}
      </>
    );
  };
  const card = (s: Slide, i: number, style: React.CSSProperties, scale: number, mode: "board" | "thumb" | "big") => {
    const mine = (editing || isFull) && s.key === pick;
    const on = mine && editing && mode !== "thumb";
    const shown = on && drag ? { ...s, root: drag.root } : s;
    const cls = mode === "thumb" ? (mine ? " picked" : "") : on && mode === "board" ? (sel.length ? " inside" : " picked") : "";
    return (
      <div key={s.key} data-slide={s.key} data-at={`0/${i}`} className={`sl-card${cls}${isHidden(s) ? " off" : ""}`} style={{ ...style, width: file.w * scale, height: file.h * scale, "--s": scale } as React.CSSProperties}>
        <div className="sl-clip">
          <div className="sl-scale" style={{ transform: `scale(${scale})` }}>
            <SlideArt
              file={file}
              look={look}
              slide={shown}
              layout={file.layoutOf(s)}
              no={plan ? 1 : i + 1}
              hints
              dim={!!plan && mine && !numOn(s.root, usersOf(s.key))}
              typing={on && typing ? { id: typing.id, cell: typing.cell, node: <Typist key={`${s.key}/${typing.id}/${typing.cell}`} file={file} slide={s} typing={typing} itemId={itemId} quiet={prompting} onText={(next, first) => edit(prompting ? { ...next, root: editShape(next.root, typing.id, prompted) } : next, !first)} current={now} onTab={tab} onExit={() => (setTyping(null), root.current?.focus({ preventScroll: true }))} /> } : undefined}
            />
          </div>
        </div>
        {on && (
          <div className="sl-scale sl-marks" style={{ transform: `scale(${scale})` }}>
            {plan && shapesOf(shown.root).map(({ id, e }) => {
              if (!placeholder(e) || sel.includes(id)) return null;
              const b = placed(shown.root, id, file.layoutOf(shown));
              return <div key={id} className="sl-frame" style={{ left: b.x, top: b.y, width: b.w, height: b.h, transform: b.rot ? `rotate(${b.rot}deg)` : undefined }}>{isNum(e) && <span>頁碼</span>}</div>;
            })}
            {marks(shown)}
            {nums && !typing && !drag && animNums(shown)}
            {drag?.band && <div className="sl-band" style={{ left: drag.band.x, top: drag.band.y, width: drag.band.w, height: drag.band.h }} />}
            {drag?.box && <div className="sl-ghost" style={{ left: drag.box.x, top: drag.box.y, width: drag.box.w, height: drag.box.h }} />}
            {drag?.guides?.map((g, n) => {
              const at = { left: Math.min(g.a.x, g.b.x), top: Math.min(g.a.y, g.b.y), width: Math.abs(g.a.x - g.b.x) || undefined, height: Math.abs(g.a.y - g.b.y) || undefined };
              return g.kind === "measure" ? <div key={n} className={`sl-gap ${at.width ? "x" : "y"}`} style={at}><span>{g.label}</span></div> : <b key={n} className="sl-guide" style={at} />;
            })}
          </div>
        )}
        {on && demo?.key === s.key && <Demo key={demo.kind} file={file} deck={deck} i={i} kind={demo.kind} k={scale} onDone={() => setDemo(null)} />}
        {mode !== "big" && <span className="sl-no">{i + 1}</span>}
        {mode !== "big" && over === i && <span className="sl-drop" />}
        {mode !== "big" && over === deck.slides.length && i === deck.slides.length - 1 && <span className="sl-drop end" />}
      </div>
    );
  };
  // 從頭：第一張沒隱藏的
  const from = play?.start ? Math.max(0, deck.slides.findIndex((s) => !isHidden(s))) : Math.max(0, index);
  const over_ = (
    <>
      {menu && createPortal(<ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => ((shut.current = performance.now()), setMenu(null))} />, document.body)}
      {which && <LayoutPop at={which.at} tools={{ ...layoutsOf(deck.slides[which.after]), pick: (part) => addSlide(which.after, part) }} onClose={shutWhich} />}
      {saving && (
        <SaveTheme
          t={theme().data}
          file={file}
          look={look}
          layouts={[...file.layouts.values()].filter((l) => l.master.part === topOf())}
          images={pictures(file, topOf() ?? "")}
          name={freshName(snap, look?.custom && snap.slideThemes[look.id] ? theme().name : undefined)}
          onClose={() => (setSaving(false), root.current?.focus({ preventScroll: true }))}
          onSave={async (name) => {
            if (!(await keepTheme(name))) return false;
            setSaving(false);
            root.current?.focus({ preventScroll: true });
            toast(`已存成我的主題「${name}」`);
            return true;
          }}
        />
      )}
      {play &&
        createPortal(
          play.crowd ? (
            <Suspense fallback={null}>
              <Talk file={file} deck={deck} from={from} crowd={play.crowd} onClose={onPlayed} />
            </Suspense>
          ) : (
            <Player file={file} deck={deck} from={from} onClose={onPlayed} />
          ),
          document.body,
        )}
    </>
  );
  if (full) {
    const thumb = 180 / file.w;
    const k = Math.max(0.1, Math.min((area.w - 144) / file.w, (area.h - 28 - 20 - 120 - 84) / file.h));
    return (
      <div
        ref={root}
        className={`sl-view sl-full${editing ? " on" : ""}${tool ? " placing" : ""}`}
        data-office={itemId}
        tabIndex={-1}
        onPointerDown={down_}
        onContextMenu={onMenu}
        onKeyDown={onKey}
        onPasteCapture={onPasteDb}
        onDoubleClick={(e) => {
          if (!editing || (e.target as Element).closest(".ProseMirror, .sl-thumbs, .pl-list, .ins-bar, textarea")) return;
          enter(e.clientX, e.clientY, true);
        }}
      >
        {plan && (
          <PlanList
            file={file}
            look={look}
            list={[...file.layouts.values()]}
            theme={theme().name}
            used={usedBy(deck.slides)}
            pick={pick}
            onPick={(part) => {
              rest();
              setTyping(null);
              if (part !== pick) setSel([]);
              setPick(part);
              root.current?.focus({ preventScroll: true });
            }}
            naming={naming}
            setNaming={(p) => (setNaming(p), !p && root.current?.focus({ preventScroll: true }))}
            onName={namePlan}
            onMove={movePlan}
            onMenu={(part, x, y) => setMenu({ x, y, items: planItems(part) })}
            onAdd={addPlan}
          />
        )}
        {full.thumbs && !plan && (
          <nav className="sl-thumbs" aria-label="投影片">
            {deck.slides.map((s, i) => card(s, i, {}, thumb, "thumb"))}
            {editing && addTile({ width: 180, height: file.h * thumb })}
          </nav>
        )}
        <div className="sl-stage" ref={stage}>
          {plan && slide && area.w > 0 && <div className="pl-name" style={{ width: file.w * k }}>{top ? <>主題<small>每個版面都有的東西</small></> : file.layouts.get(slide.key)?.name || "未命名版面"}</div>}
          {slide && area.w > 0 && card(slide, index, {}, k, "big")}
          {slide && !plan && (
            <label className="sl-notes" style={{ width: file.w * k }}>
              <span>講稿</span>
              <textarea
                key={slide.key}
                readOnly={!editing}
                value={(slide.notes ?? "").replace(/\v/g, "\n")}
                onFocus={() => (setSel([]), setTyping(null))}
                onChange={(e) => {
                  const s = now();
                  if (noting.current !== s.key) {
                    past.current.undo.push(deckRef.current);
                    past.current.redo = [];
                  }
                  noting.current = s.key;
                  edit({ ...s, notes: e.target.value }, true);
                }}
                onBlur={() => (noting.current = null)}
              />
            </label>
          )}
          {top && slide && sel.length === 1 && looksNote(top.part, frameKind(shapeAt(slide.root, sel[0])))}
          {editing && slide && <InsertBar tool={tool} menu={tools} close={() => setTools(null)} press={press} choose={choose} image={(id) => void chooseImage(id)} addSlide={() => (rest(), addSlide(index))} addWith={(at) => (rest(), setWhich({ at, after: index }))} plan={plan ? { title: hasTitle(slide.root), top: !!top } : undefined} />}
        </div>
        {over_}
      </div>
    );
  }
  return (
    <div
      ref={root}
      className={`sl-view${editing ? " on" : ""}`}
      data-office={itemId}
      tabIndex={-1}
      style={{ width, height }}
      onPointerDown={down_}
      onContextMenu={onMenu}
      onKeyDown={onKey}
      onPasteCapture={onPasteDb}
      onDoubleClick={(e) => {
        if (!editing) return;
        e.stopPropagation();
        if (!(e.target as Element).closest(".ProseMirror")) enter(e.clientX, e.clientY, true);
      }}
    >
      {deck.slides.map((s, i) => card(s, i, { left: PAD + (i % cols) * (sw + GAP), top: PAD + Math.floor(i / cols) * (sh + GAP) }, scale, "board"))}
      {!readOnly && (
        <div onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          {addTile({ left: PAD + (deck.slides.length % cols) * (sw + GAP), top: PAD + Math.floor(deck.slides.length / cols) * (sh + GAP), width: sw, height: sh })}
        </div>
      )}
      {over_}
    </div>
  );
}

/** 群組裡有位置的東西 */
const boxed = (e: El) => !["p:nvGrpSpPr", "p:grpSpPr", "p:extLst"].includes(e.name);
const GROUP = <svg className="icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" /><rect x="7.5" y="7.5" width="5.5" height="5.5" rx="1" /><rect x="11" y="11" width="5.5" height="5.5" rx="1" /></svg>;

/** 在圖形或表格的一格裡打字 */
function Typist({ file, slide, typing, itemId, quiet, current, onText, onTab, onExit }: { file: SlideFile; slide: Slide; typing: Typing; itemId: string; /** 改版面的提示文字：只改字，樣子由 Floating Bar 改整個框 */ quiet: boolean; current(): Slide; onText(s: Slide, first: boolean): void; onTab(by: 1 | -1): void; onExit(): void }) {
  const host = useRef<HTMLDivElement>(null);
  const cb = useRef({ onText, onTab, onExit, current });
  cb.current = { onText, onTab, onExit, current };
  const start = useMemo(() => {
    const e = shapeAt(slide.root, typing.id)!;
    const [r, c] = (typing.cell ?? "").split(",").map(Number);
    const tc = typing.cell ? els(els(down(e, "a:graphic", "a:graphicData", "a:tbl"), "a:tr")[r], "a:tc")[c] : undefined;
    const tx = tc ? child(tc, "a:txBody") : child(e, "p:txBody");
    const l = file.layoutOf(slide);
    const style = new TextStyle(ctxOf(l?.master, { colors: {}, fonts: { major: { latin: "", ea: "" }, minor: { latin: "", ea: "" } } }), tc ? undefined : e, tx, l);
    return { tx: tx ?? el("p:txBody", {}, [el("a:bodyPr"), el("a:lstStyle"), el("a:p")]), style };
    // 只在開始打字時讀一次
  }, []);

  useLayoutEffect(() => {
    const { tx, style } = start;
    const schema = textSchema(style);
    const { doc, from } = readText(tx, schema);
    let first = true;
    const runs = (c: Parameters<typeof changeSlideRun>[1]): Command => (state, dispatch) => {
      const { r } = schema.marks;
      const tr = state.tr;
      const { from: a, to: b, empty } = state.selection;
      const of = (m: readonly { type: unknown; attrs: Record<string, unknown> }[]) => (m.find((x) => x.type === r)?.attrs.rpr as string | undefined) ?? null;
      if (empty) tr.setStoredMarks([r.create({ rpr: changeSlideRun(of(state.storedMarks ?? state.selection.$from.marks()) ?? (state.selection.$from.parent.attrs.end as string | null), c) })]);
      else state.doc.nodesBetween(a, b, (n, pos) => void (n.isInline && n.type.name !== "raw" && tr.addMark(Math.max(a, pos), Math.min(b, pos + n.nodeSize), r.create({ rpr: changeSlideRun(of(n.marks), c) }))));
      // 整段都空的也記住，之後打的字才跟著
      dispatch?.(tr);
      return true;
    };
    const paras = (c: Parameters<typeof changeSlidePara>[1]): Command => (state, dispatch) => {
      const tr = state.tr;
      state.doc.nodesBetween(state.selection.from, state.selection.to, (n, pos) => void (n.type.name === "paragraph" && tr.setNodeMarkup(pos, undefined, { ...n.attrs, ppr: changeSlidePara(n.attrs.ppr, c) })));
      dispatch?.(tr.setStoredMarks(state.storedMarks));
      return true;
    };
    const level = (by: number): Command => (s, d) => {
      const raw = s.selection.$from.parent.attrs.ppr as string | null;
      const lvl = Math.max(0, Math.min(8, Number(/ lvl="(\d)"/.exec(raw ?? "")?.[1] ?? 0) + by));
      return paras({ lvl })(s, d);
    };
    const text = (s: EditorState): TextState => {
      const p = s.selection.$from.parent;
      const { p: pp, r } = style.paraOf(bitOf(p.attrs.ppr));
      let marks = s.storedMarks ?? s.selection.$from.marks();
      if (!s.selection.empty) s.doc.nodesBetween(s.selection.from, s.selection.to, (n) => void (n.isText && marks !== n.marks && (marks = n.marks)));
      const own = { ...r, ...style.run(bitOf(marks[0]?.attrs.rpr ?? (p.childCount ? null : p.attrs.end))) };
      return { b: !!own.b, i: !!own.i, u: !!own.u, size: own.size ?? 18, font: own.ea || own.latin || "", color: own.color ?? "#000", align: { ctr: "center", r: "right", just: "justify" }[pp.algn ?? ""] ?? "left", list: pp.bu?.auto ? "number" : pp.bu ? "bullet" : null };
    };
    const toggle = (k: "b" | "i" | "u"): Command => (s, d) => runs({ [k]: !text(s)[k] })(s, d);
    const marks = new Plugin({
      // 空的段落：打的第一個字用段落記住的格式（圖形、表格標題列的白字）
      appendTransaction: (_, __, s) => {
        const { $from, empty } = s.selection;
        const end = $from.parent.attrs.end as string | null;
        return empty && end && !$from.parent.childCount && !s.storedMarks ? s.tr.setStoredMarks([schema.marks.r.create({ rpr: end })]) : null;
      },
      props: {
        decorations: (s) => {
          const list: { node: typeof s.doc; pos: number }[] = [];
          s.doc.forEach((node, pos) => void list.push({ node, pos }));
          const bu = bullets(list.map(({ node }) => ({ ...style.paraOf(bitOf(node.attrs.ppr)), empty: !node.childCount })));
          return DecorationSet.create(s.doc, list.flatMap(({ node, pos }, i) => (bu[i] ? [Decoration.node(pos, pos + node.nodeSize, { "data-bu": bu[i] })] : [])));
        },
      },
    });
    const v = new EditorView(host.current!, {
      state: EditorState.create({
        doc,
        plugins: [
          keymap({
            "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo, "Mod-b": quiet ? () => true : toggle("b"), "Mod-i": quiet ? () => true : toggle("i"), "Mod-u": quiet ? () => true : toggle("u"), "Mod-s": () => true,
            "Shift-Enter": (s, d) => (d?.(s.tr.replaceSelectionWith(schema.nodes.br.create(), true)), true),
            Enter: chainCommands((s, d) => {
              const m = s.storedMarks ?? s.selection.$from.marks();
              return splitBlock(s, d && ((tr) => d(tr.ensureMarks(m))));
            }),
            Tab: typing.cell ? () => (cb.current.onTab(1), true) : level(1),
            "Shift-Tab": typing.cell ? () => (cb.current.onTab(-1), true) : level(-1),
            Escape: () => (cb.current.onExit(), true),
          }),
          keymap(baseKeymap),
          history(),
          marks,
        ],
      }),
      attributes: { class: "sl-type", spellcheck: "false" },
      handleScrollToSelection: () => true,
      dispatchTransaction: (tr) => {
        v.updateState(v.state.apply(tr));
        if (tr.docChanged) {
          const s = cb.current.current();
          const next = writeText(tx, v.state.doc, from);
          cb.current.onText({ ...s, root: editAt(s.root, typing.id, (e) => grown(putText(e, typing.cell, next), s)) }, first);
          first = false;
        }
        report();
      },
    });
    /** 「配合文字調整大小」的文字方塊：高度跟著字 */
    const grown = (e: El, s: Slide): El => {
      const body = down(e, "p:txBody", "a:bodyPr");
      const pad = v.dom.closest(".sl-text");
      if (typing.cell || !child(body, "a:spAutoFit") || attr(body, "vert") || !pad) return e;
      const css = getComputedStyle(pad);
      const b = boxOf(e, file.layoutOf(s));
      const h = Math.ceil(v.dom.offsetHeight + parseFloat(css.paddingTop) + parseFloat(css.paddingBottom));
      return Math.abs(h - b.h) < 2 ? e : setBox(e, { ...b, h });
    };
    const report = () =>
      !quiet && setActive({
        kind: "slides",
        itemId,
        text: text(v.state),
        palette: paletteOf(style.c),
        style: null,
        bg: null,
        theme: null,
        turn: null,
        anim: null,
        layouts: null,
        focus: () => v.focus(),
        paint: () => {},
        set: ({ align, list, ...r }: TextChange) => {
          if (Object.keys(r).length) runs(r)(v.state, v.dispatch);
          if (align) paras({ algn: { center: "ctr", right: "r", justify: "just" }[align] ?? "l" })(v.state, v.dispatch);
          if (list !== undefined) paras({ list: list ?? "none" })(v.state, v.dispatch);
          v.focus();
        },
      });
    const hit = typing.at && v.posAtCoords({ left: typing.at.x, top: typing.at.y });
    v.dispatch(v.state.tr.setSelection(hit ? TextSelection.near(v.state.doc.resolve(hit.pos)) : TextSelection.atEnd(v.state.doc)));
    v.focus();
    return () => {
      v.destroy();
      if (!quiet) setActive(null, itemId);
    };
  }, [start, itemId, typing]);
  return <div ref={host} className="sl-typist" />;
}

const bitOf = (raw: unknown) => (typeof raw === "string" && raw ? parse(raw) : undefined);

function putText(e: El, cell: string | undefined, tx: El): El {
  if (!cell) return setChild(e, "p:txBody", tx);
  const [r, c] = cell.split(",").map(Number);
  const nth = (x: El, name: string, n: number, f: (k: El) => El): El => {
    let i = -1;
    return withKids(x, x.kids.map((k) => (typeof k !== "string" && k.name === name && ++i === n ? f(k) : k)));
  };
  return nth(e, "a:graphic", 0, (g) => nth(g, "a:graphicData", 0, (d) => nth(d, "a:tbl", 0, (t) => nth(t, "a:tr", r, (row) => nth(row, "a:tc", c, (x) => setChild(x, "a:txBody", tx))))));
}
