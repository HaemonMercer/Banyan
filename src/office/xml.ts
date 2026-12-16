// 讀寫 XML。節點是不可變的：改一個節點就換一個新的，沒改到的照原檔的文字寫回（raw）。
// 不用瀏覽器的 DOMParser：它寫回時會改掉空白、引號和命名空間的寫法。
import { BadFile } from "./zip";

export interface El {
  /** 含前綴，例如 w:p */
  name: string;
  attrs: Record<string, string>;
  kids: Kid[];
  /** 原檔裡這一段的文字；改過的沒有 */
  raw?: string;
}
export type Kid = El | string;

export interface Xml {
  /** 根元素前面的東西（<?xml …?>） */
  head: string;
  root: El;
}

const ENT: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.includes("&")
    ? s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
        if (e[0] !== "#") return ENT[e] ?? all;
        const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
      })
    : s;
export const esc = (s: string) =>
  s
    // XML 不能放的控制字元
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
const escAttr = (s: string) => esc(s).replace(/"/g, "&quot;").replace(/\n/g, "&#10;").replace(/\t/g, "&#9;");

const MAX_DEPTH = 400;

export function parseXml(src: string): Xml {
  let at = 0;
  const bad = () => new BadFile("broken");
  /** 跳過註解、處理指令、DOCTYPE；CDATA 回傳文字 */
  const skip = (): string | null => {
    const close = (end: string) => {
      const i = src.indexOf(end, at);
      if (i < 0) throw bad();
      at = i + end.length;
    };
    if (src.startsWith("<!--", at)) return close("-->"), "";
    if (src.startsWith("<?", at)) return close("?>"), "";
    if (src.startsWith("<![CDATA[", at)) {
      const from = at + 9;
      close("]]>");
      return src.slice(from, at - 3);
    }
    // 不處理 DOCTYPE：Office 檔不會有，有的話可能是用來攻擊的
    if (src.startsWith("<!", at)) throw bad();
    return null;
  };
  const NAME = /[^\s/>=]+/y;
  const ATTR = /\s*([^\s/>=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  const element = (depth: number): El => {
    if (depth > MAX_DEPTH) throw bad();
    const start = at;
    NAME.lastIndex = at + 1;
    const m = NAME.exec(src);
    if (!m) throw bad();
    at = NAME.lastIndex;
    const attrs: Record<string, string> = {};
    for (;;) {
      ATTR.lastIndex = at;
      const a = ATTR.exec(src);
      if (!a) break;
      attrs[a[1]] = decode(a[2] ?? a[3]);
      at = ATTR.lastIndex;
    }
    while (/\s/.test(src[at] ?? "")) at++;
    const el: El = { name: m[0], attrs, kids: [] };
    if (src.startsWith("/>", at)) {
      at += 2;
      el.raw = src.slice(start, at);
      return el;
    }
    if (src[at] !== ">") throw bad();
    at++;
    for (;;) {
      const lt = src.indexOf("<", at);
      if (lt < 0) throw bad();
      if (lt > at) el.kids.push(decode(src.slice(at, lt)));
      at = lt;
      if (src.startsWith("</", at)) {
        const gt = src.indexOf(">", at);
        if (gt < 0 || src.slice(at + 2, gt).trim() !== el.name) throw bad();
        at = gt + 1;
        el.raw = src.slice(start, at);
        return el;
      }
      const t = skip();
      if (t === null) el.kids.push(element(depth + 1));
      else if (t) el.kids.push(t);
    }
  };
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  for (;;) {
    const lt = src.indexOf("<", at);
    if (lt < 0) throw bad();
    at = lt;
    if (skip() === null) break;
  }
  const head = src.slice(0, at);
  return { head, root: element(0) };
}

/** 寫回文字；沒改到的直接用原文 */
export function xmlText(k: Kid): string {
  if (typeof k === "string") return esc(k);
  if (k.raw !== undefined) return k.raw;
  const a = Object.entries(k.attrs)
    .map(([n, v]) => ` ${n}="${escAttr(v)}"`)
    .join("");
  return k.kids.length ? `<${k.name}${a}>${k.kids.map(xmlText).join("")}</${k.name}>` : `<${k.name}${a}/>`;
}
export const writeXml = (x: Xml) => (x.head || '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n') + xmlText(x.root);

/** 做一個新的節點 */
export const el = (name: string, attrs: Record<string, string | number | undefined | null> = {}, kids: (Kid | null | undefined | false)[] = []): El => ({
  name,
  attrs: Object.fromEntries(Object.entries(attrs).flatMap(([k, v]) => (v === undefined || v === null ? [] : [[k, String(v)]]))),
  kids: kids.filter((k): k is Kid => k !== null && k !== undefined && k !== false),
});

export const isEl = (k: Kid): k is El => typeof k !== "string";
export const els = (e: El | undefined | null, name?: string): El[] => (e ? e.kids.filter((k): k is El => isEl(k) && (!name || k.name === name)) : []);
export const child = (e: El | undefined | null, name: string): El | undefined => e?.kids.find((k): k is El => isEl(k) && k.name === name);
/** 一層一層往下找 */
export const path = (e: El | undefined | null, ...names: string[]): El | undefined => names.reduce<El | undefined>((x, n) => child(x, n), e ?? undefined);
export const attr = (e: El | undefined | null, name: string): string | undefined => e?.attrs[name];
/** 裡面所有的文字 */
export const textOf = (k: Kid): string => (typeof k === "string" ? k : k.kids.map(textOf).join(""));

/** 換掉內容（變成新的節點，原文作廢） */
export const withKids = (e: El, kids: Kid[]): El => ({ name: e.name, attrs: e.attrs, kids });
export const withAttrs = (e: El, attrs: Record<string, string | number | null | undefined>): El => {
  const next = { ...e.attrs };
  for (const [k, v] of Object.entries(attrs))
    if (v === null || v === undefined) delete next[k];
    else next[k] = String(v);
  return { name: e.name, attrs: next, kids: e.kids };
};

/**
 * 設定一個子節點（null 是拿掉）。order 是格式規定的順序，新的放在對的位置；
 * Office 對順序很嚴格，放錯會說檔案要修復。
 */
export function setChild(e: El, name: string, next: El | null, order: readonly string[] = []): El {
  const i = e.kids.findIndex((k) => isEl(k) && k.name === name);
  if (i >= 0) return withKids(e, next ? e.kids.map((k, n) => (n === i ? next : k)) : e.kids.filter((_, n) => n !== i));
  if (!next) return e;
  const rank = order.indexOf(name);
  let at = e.kids.length;
  if (rank >= 0)
    for (let n = 0; n < e.kids.length; n++) {
      const k = e.kids[n];
      if (isEl(k) && order.indexOf(k.name) > rank) {
        at = n;
        break;
      }
    }
  return withKids(e, [...e.kids.slice(0, at), next, ...e.kids.slice(at)]);
}

/** 走訪每個節點 */
export function walk(e: El, fn: (e: El) => void) {
  fn(e);
  for (const k of e.kids) if (isEl(k)) walk(k, fn);
}

/** 單獨的一段原文（例如存在屬性裡的 w:rPr）讀回節點 */
export const parseBit = (raw: string): El => parseXml(raw).root;
