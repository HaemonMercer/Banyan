import { parseDoc, type ParsedDoc, type Unit } from "./markdown";

/**
 * 清單項目的巢狀（參考 Word、Google 文件、Notion 的清單）：Tab 讓項目成為上一個同層項目的子項目，
 * Shift+Tab 回到上一層，子項目開頭的 Backspace 拿掉編號但留在那一層（`unlistItem`）。只改原始碼裡相關的行（前面的空白與清單標記），其他行不動；
 * 項目的子項目一律跟著走（還是它的子項目）。
 *
 * 任何種類的清單都可以放在任何種類的項目下（編號清單裡放項目符號、待辦，反過來也可以），每一項保留自己的種類。
 * 編號：成為新子清單的第一項時從 1 開始，接在已有的同種子清單後面時接著編（也跟著那份子清單的標記，
 * 否則 CommonMark 會把它當成另一份清單）；回到上一層時和父項目同種就接在它的編號後面、用父清單的標記，不同種保留自己的。
 */

export interface Nested {
  source: string;
  /** 項目第一行的位置（不會變） */
  start: number;
  /** 第一行在標記之後的內容往右移了多少字元（游標跟著移） */
  shift: number;
}

const ITEM = /^( *)([-+*]|(\d{1,9})([.)]))([ \t]*)/;

interface Mark {
  /** 標記前面的空白 */
  lead: number;
  /** 標記本身（`-`、`1.`） */
  marker: string;
  num?: number;
  delim?: string;
  /** 標記後面的空白 */
  gap: string;
}

function markOf(line: string): Mark | null {
  const m = ITEM.exec(line);
  if (!m) return null;
  return { lead: m[1].length, marker: m[2], num: m[3] === undefined ? undefined : Number(m[3]), delim: m[4], gap: m[5] };
}

/** 內容從第幾欄開始（CommonMark：標記後面超過 4 個空白時只算 1 個） */
const contentCol = (m: Mark) => m.lead + m.marker.length + (m.gap.length >= 1 && m.gap.length <= 4 ? m.gap.length : 1);

/** 把一行的標記換掉（前面的空白一起換），標記後面原樣保留；回傳新的一行 */
function remark(line: string, m: Mark, lead: number, marker: string): string {
  return " ".repeat(lead) + marker + line.slice(m.lead + m.marker.length);
}

/** [from, to) 的非空白行往右（delta > 0）或往左移；往左只拿掉行首的空白 */
function shiftLines(lines: string[], from: number, to: number, delta: number) {
  if (!delta) return;
  for (let i = from; i < to; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    if (delta > 0) lines[i] = " ".repeat(delta) + l;
    else {
      const lead = l.length - l.trimStart().length;
      lines[i] = l.slice(Math.min(lead, -delta));
    }
  }
}

const itemAt = (doc: ParsedDoc, start: number) => doc.units.find((u) => u.start === start && u.list);

/**
 * 同一層的上一個區塊（中間更深的跳過；碰到更淺的、縮排區欄位這類標籤就是沒有）。
 * 換了清單種類（編號↔項目符號）在 CommonMark 是另一份清單，所以不能只找同一份清單裡的：
 * 任何清單的項目都可以當父項目（像 Notion，編號清單裡可以放項目符號、待辦，反過來也可以）。
 */
function prevSameLevel(doc: ParsedDoc, u: Unit): Unit | undefined {
  const n = u.nest ?? 0;
  for (let i = doc.units.findIndex((x) => x.start === u.start && !x.tag) - 1; i >= 0; i--) {
    const x = doc.units[i];
    if (x.tag) return undefined;
    const xn = x.nest ?? 0;
    if (xn === n) return x;
    if (xn < n) return undefined;
  }
  return undefined;
}

/** 同一層的上一個項目（哪一種清單都可以）：Tab 時成為它的子項目 */
const prevItem = (doc: ParsedDoc, u: Unit): Unit | undefined => {
  const p = u.list && prevSameLevel(doc, u);
  return p?.list ? p : undefined;
};

/** 同一種清單（都有編號，或都是項目符號）：接上去時改用對方的標記（`1)`、`*`），才會是同一份清單 */
const sameKind = (a: Mark, b: Mark) => (a.num !== undefined) === (b.num !== undefined);

/** 自己開始一份新清單時的標記：有編號從 1 開始，項目符號照舊 */
const fresh = (m: Mark) => (m.num !== undefined ? `1${m.delim}` : m.marker);

/** 包著這個項目的父項目（子清單的項目才有） */
export function parentItem(doc: ParsedDoc, u: Unit): Unit | undefined {
  const l = u.list;
  if (!l || l.depth === 0) return undefined;
  return [...doc.units].reverse().find((x) => x.list && x.start < u.start && x.list.depth === l.depth - 1 && x.list.group > u.start);
}

/** 項目的直接子項目 */
function childrenOf(doc: ParsedDoc, u: Unit): Unit[] {
  const l = u.list!;
  return doc.units.filter((x) => x.list && x.start >= u.end && x.start < l.group && x.list.depth === l.depth + 1);
}

/** 接在 last 後面的下一個標記（有編號就接著編，否則同樣的符號） */
const after = (lines: string[], last: Unit): string => {
  const m = markOf(lines[last.start])!;
  return m.num !== undefined ? `${last.list!.number + 1}${m.delim}` : m.marker;
};

/** 能不能往右縮：同一層上面緊接著項目（哪一種清單都可以） */
export const canNestItem = (doc: ParsedDoc, u: Unit) => !!prevItem(doc, u);
/** 能不能往左縮：在子清單裡 */
export const canUnnestItem = (u: Unit) => !!u.list && u.list.depth > 0;

/**
 * Tab：成為上一個同層項目的最後一個子項目。上一個項目可以是別種清單；
 * 它已有同種的子清單就接上去（接著編號），不同種（或沒有子清單）就自己開始一份子清單，保留自己的種類。
 */
export function nestItem(source: string, start: number): Nested | null {
  const doc = parseDoc(source);
  const u = itemAt(doc, start);
  const prev = u && prevItem(doc, u);
  if (!u || !prev) return null;
  const lines = doc.lines.slice();
  const um = markOf(lines[u.start]);
  const pm = markOf(lines[prev.start]);
  if (!um || !pm) return null;
  const kids = childrenOf(doc, prev);
  const last = kids[kids.length - 1];
  const lm = last && markOf(lines[last.start]);
  const marker = lm && sameKind(lm, um) ? after(lines, last!) : fresh(um);
  const lead = contentCol(pm);
  const shift = lead - um.lead + marker.length - um.marker.length;
  lines[u.start] = remark(lines[u.start], um, lead, marker);
  shiftLines(lines, u.start + 1, u.list!.group, shift);
  return { source: lines.join("\n"), start: u.start, shift };
}

/** Shift+Tab：回到上一層，接在父項目後面；原本在它下面的同層項目變成它的子項目。 */
export function unnestItem(source: string, start: number): Nested | null {
  const doc = parseDoc(source);
  const u = itemAt(doc, start);
  const parent = u && parentItem(doc, u);
  if (!u || !parent) return null;
  const lines = doc.lines.slice();
  const um = markOf(lines[u.start]);
  const pm = markOf(lines[parent.start]);
  if (!um || !pm) return null;
  // 和父項目同種：接在它後面編號；不同種（編號清單裡的項目符號）保留自己的種類，自己一份清單
  const marker = sameKind(pm, um) ? after(lines, parent) : fresh(um);
  const shift = pm.lead - um.lead + marker.length - um.marker.length;
  // 下面的同層項目：移到它的內容欄，成為它的子項目（接在它原有的子項目後面）
  const l = u.list!;
  const sibs = doc.units.filter((x) => x.list && x.list.listStart === l.listStart && x.list.index > l.index);
  if (sibs.length) {
    const first = sibs[0];
    const fm = markOf(lines[first.start]);
    if (fm?.num !== undefined) {
      const kids = childrenOf(doc, u);
      const last = kids[kids.length - 1];
      const lm = last && markOf(lines[last.start]);
      const n = lm?.num !== undefined && lm.delim === fm.delim ? last!.list!.number + 1 : 1;
      lines[first.start] = remark(lines[first.start], fm, fm.lead, `${n}${fm.delim}`);
    }
    const col = pm.lead + marker.length + (contentCol(um) - um.lead - um.marker.length);
    shiftLines(lines, first.start, sibs[sibs.length - 1].list!.group, col - (fm?.lead ?? um.lead));
  }
  lines[u.start] = remark(lines[u.start], um, pm.lead, marker);
  shiftLines(lines, u.start + 1, l.group, shift);
  return { source: lines.join("\n"), start: u.start, shift };
}

/**
 * 項目的原始碼（連同子項目）移到第 0 欄：拿掉第一行前面的空白，其他行拿掉同樣多。
 * 搬到別的地方時再用 `indentLines` 補上目的地的縮排。
 */
export function dedentLines(text: string[]): string[] {
  const lead = /^ */.exec(text[0] ?? "")![0].length;
  if (!lead) return text;
  const out = text.slice();
  shiftLines(out, 0, out.length, -lead);
  return out;
}

export function indentLines(text: string[], lead: number): string[] {
  const out = text.slice();
  shiftLines(out, 0, out.length, lead);
  return out;
}

/**
 * 清單換種類（編號↔項目符號，像 Word、Google 文件的清單按鈕）：start 那一項所在的整份清單（同一層的同一個 <ol>／<ul>）
 * 一起換標記，子清單不動（它們是另一份清單，保留自己的種類）。編號從 1 開始依序寫。
 * 標記變寬變窄時，項目裡的段落與子清單跟著移，才會留在項目裡；待辦、任務項目只換標記，核取方塊、任務符號留著。
 * 已經是那一種（或不是清單項目）回傳 null。
 */
export function relistItems(source: string, start: number, ordered: boolean): string | null {
  const doc = parseDoc(source);
  const u = itemAt(doc, start);
  if (!u?.list || u.list.ordered === ordered) return null;
  const lines = doc.lines.slice();
  const items = doc.units.filter((x) => x.list && x.list.listStart === u.list!.listStart && x.list.depth === u.list!.depth);
  // 從後面改：每一項只動自己的範圍（行數不變）
  for (let i = items.length - 1; i >= 0; i--) {
    const x = items[i];
    const m = markOf(lines[x.start]);
    if (!m) continue;
    const marker = ordered ? `${i + 1}.` : "-";
    lines[x.start] = remark(lines[x.start], m, m.lead, marker);
    shiftLines(lines, x.start + 1, x.list!.group, marker.length - m.marker.length);
  }
  return lines.join("\n");
}

/** 項目第一行標記前面的空白 */
export const itemLead = (line: string) => markOf(line)?.lead ?? 0;

/**
 * 子項目開頭按 Backspace：拿掉編號（或項目符號），變成同一層的段落——還在父項目裡，不會往左移（像 Notion）。
 * 它自己的子項目、下面的同層項目留在同一層；段落前後補空行（不然會被當成上一個項目的延續），
 * 下面的有編號項目成為新的一份清單，從 1 開始。
 */
export function unlistItem(source: string, start: number): Nested | null {
  const doc = parseDoc(source);
  const u = itemAt(doc, start);
  if (!u?.list || u.list.depth === 0) return null;
  const lines = doc.lines.slice();
  const um = markOf(lines[u.start]);
  if (!um) return null;
  const l = u.list;
  const lead = um.lead;
  const shift = lead - contentCol(um);
  const sibs = doc.units.filter((x) => x.list && x.list.listStart === l.listStart && x.list.index > l.index);
  const fm = sibs.length ? markOf(lines[sibs[0].start]) : null;
  if (fm?.num !== undefined) lines[sibs[0].start] = remark(lines[sibs[0].start], fm, fm.lead, `1${fm.delim}`);
  lines[u.start] = " ".repeat(lead) + lines[u.start].slice(contentCol(um)).trimStart();
  shiftLines(lines, u.start + 1, l.group, shift);
  // 由下往上補空行，上面的行號才不會變
  const filled = (i: number) => i < lines.length && !!lines[i].trim();
  if (filled(l.group)) lines.splice(l.group, 0, "");
  if (u.end < l.group && filled(u.end)) lines.splice(u.end, 0, "");
  let at = u.start;
  if (at > 0 && lines[at - 1].trim()) {
    lines.splice(at, 0, "");
    at++;
  }
  return { source: lines.join("\n"), start: at, shift };
}

// ─── 項目裡的段落（拿掉編號的子項目、項目的第二段…） ───────────────────

/** 包著這個段落的項目（段落在它的內容欄） */
function ownerItem(doc: ParsedDoc, u: Unit): Unit | undefined {
  const n = u.nest ?? 0;
  return [...doc.units].reverse().find((x) => x.list && x.start < u.start && x.list.depth === n - 1 && x.list.group > u.start);
}

const blockAt = (doc: ParsedDoc, start: number) => doc.blocks.find((b) => b.start === start && b.inList !== undefined);

/** 能不能往右縮：同一層的上一個區塊是項目（段落成為它裡面的一段） */
export function canNestBlock(doc: ParsedDoc, u: Unit): boolean {
  return u.inList !== undefined && !!prevSameLevel(doc, u)?.list;
}

/** 能不能往左縮：一定在某個項目裡 */
export const canUnnestBlock = (u: Unit) => u.inList !== undefined;

/** Tab：項目裡的段落成為同一層上一個項目裡的一段（往右一層）。 */
export function nestBlock(source: string, start: number): Nested | null {
  const doc = parseDoc(source);
  const u = blockAt(doc, start);
  const prev = u && prevSameLevel(doc, u);
  if (!u || !prev?.list) return null;
  const pm = markOf(doc.lines[prev.start]);
  if (!pm) return null;
  const lines = doc.lines.slice();
  const lead = /^ */.exec(lines[u.start])![0].length;
  const shift = contentCol(pm) - lead;
  shiftLines(lines, u.start, u.end, shift);
  return { source: lines.join("\n"), start: u.start, shift };
}

/**
 * Shift+Tab：項目裡的段落移到包著它的項目那一層（往左一層）。
 * 它後面還在同一個項目裡的東西一起移（段落不能有子項目，留在原地的話會跑到段落上面去）；
 * 頂層項目裡的段落移出來就離開清單。前後補空行。
 */
export function unnestBlock(source: string, start: number): Nested | null {
  const doc = parseDoc(source);
  const u = blockAt(doc, start);
  const owner = u && ownerItem(doc, u);
  if (!u || !owner?.list) return null;
  const om = markOf(doc.lines[owner.start]);
  if (!om) return null;
  const lines = doc.lines.slice();
  const lead = /^ */.exec(lines[u.start])![0].length;
  const shift = om.lead - lead;
  const end = owner.list.group;
  shiftLines(lines, u.start, end, shift);
  // 移出來的段落不能接著下一個項目（會變成項目的延續）：後面補空行
  if (end < lines.length && lines[end].trim()) lines.splice(end, 0, "");
  return { source: lines.join("\n"), start: u.start, shift };
}

// ─── 空項目按 Enter：成為上一個項目裡的一段 ───────────────────

/**
 * 空的頂層項目按 Enter（使用者：「希望父物件和子物件是一個整體」）：不直接離開清單，
 * 先變成同一層上一個項目裡的一段（內容欄對齊項目的文字，像 Notion 的子區塊）；那一段空著再按 Enter 才離開（`ops.ts` 的 `outOfItem`）。
 * 回傳的那一行只有縮排（編輯中的空白區塊，離開編輯時 `deactivate` 補上 `&nbsp;`）；它有子項目、或上面沒有同層項目時是 null。
 * 後面的同層項目照樣是同一份清單（隔一行空行），有編號的往前補一號（位數不變時）。
 */
export function itemIntoPrev(source: string, start: number): { source: string; start: number; lead: number } | null {
  const doc = parseDoc(source);
  const u = itemAt(doc, start);
  const prev = u && prevItem(doc, u);
  if (!u?.list || !prev || u.list.group > u.end) return null;
  const pm = markOf(doc.lines[prev.start]);
  if (!pm) return null;
  const lines = doc.lines.slice();
  const l = u.list;
  for (const s of doc.units.filter((x) => x.list && x.list.listStart === l.listStart && x.list.index > l.index)) {
    const m = markOf(lines[s.start]);
    if (m?.num !== undefined && m.num > 1 && String(m.num - 1).length === String(m.num).length)
      lines[s.start] = remark(lines[s.start], m, m.lead, `${m.num - 1}${m.delim}`);
  }
  const lead = contentCol(pm);
  lines.splice(u.start, u.end - u.start, " ".repeat(lead));
  let at = u.start;
  // 跟上一個項目隔一行空行，不然是它那一段的延續
  if (at > 0 && lines[at - 1].trim()) {
    lines.splice(at, 0, "");
    at++;
  }
  if (at + 1 < lines.length && lines[at + 1].trim()) lines.splice(at + 1, 0, "");
  return { source: lines.join("\n"), start: at, lead };
}

/** 只有清單標記的一行（空的項目） */
const EMPTY_ITEM = /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]*$/;

/**
 * 空的項目接在一段文字後面、開始一份子清單時（Enter 再 Tab、把第一個子項目的字刪光），
 * CommonMark 不讓空的項目打斷段落，它會變成上一段的文字（畫面上「FDF 1.」）。
 * 這種行補上 `&nbsp;`（跟空白段落一樣；編輯時 `wysiwyg.ts` 的 `decompose` 當成空的），其他行不動。
 * Editor 的 `commit` 每次都經過它。
 */
export function keepEmptyItems(source: string): string {
  if (!/^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]*$/m.test(source)) return source;
  const doc = parseDoc(source);
  const lines = doc.lines.slice();
  let changed = false;
  for (const u of doc.units) {
    // 被吃進段落、項目的文字或 Setext 標題底線的那幾行
    if (u.kind !== "paragraph" && u.kind !== "item" && u.kind !== "heading") continue;
    for (let i = u.start + 1; i < u.end; i++) {
      if (!EMPTY_ITEM.test(lines[i])) continue;
      lines[i] = lines[i].replace(/[ \t]*$/, " ") + "&nbsp;";
      changed = true;
    }
  }
  return changed ? lines.join("\n") : source;
}
