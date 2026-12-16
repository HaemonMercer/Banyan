// 做成簡報：卡片、區塊 → 投影片（Design/office-spec.md 第 7 節「A. 把卡片做成簡報」）。
import type { JSONContent } from "@tiptap/core";
import type { Picture } from "../use";
import { el } from "../xml";
import type { CardEnv } from "../word/cards";
import { layOut, linesOf, type Line } from "./cards";
import type { Slide, SlideFile } from "./file";
import type { Part } from "./parts";

export type Mode = "card" | "section";
/** 還沒排版的一張投影片 */
export interface Draft {
  key: string;
  cover: boolean;
  title: string;
  lines: Line[];
  /** 媒體 id */
  images: string[];
  notes: string;
  /** 縮圖下面的小字 */
  tag?: string;
}
export interface MakeEnv extends CardEnv {
  /** 卡片的名字（沒有是空的）與內容 */
  card(id: string): { name: string; blocks: JSONContent[] };
  isPicture(mediaId: string): boolean;
}
export const MAX_SLIDES = 100;
const MAX_POINTS = 6;

interface Content {
  title: string;
  points: Line[];
  images: string[];
  notes: string[];
}
function contentOf(cardId: string, env: MakeEnv): Content {
  const { name, blocks } = env.card(cardId);
  const media: string[] = [];
  const lines = linesOf(blocks, env, media);
  const title = name.trim() || lines[0]?.text.trim() || "";
  // 名字那一行不用再寫一次
  const at = lines.findIndex((l) => l.from === "head" && l.text.trim() === title);
  if (at >= 0 || lines[0]?.text.trim() === title) lines.splice(Math.max(0, at), 1);
  // 有清單：清單是重點，段落放講稿；沒有清單：段落就是重點
  const listed = lines.some((l) => l.from === "list");
  const said = (l: Line) => listed && l.from === "text";
  return {
    title,
    points: lines.filter((l) => !said(l)),
    images: media.filter(env.isPicture),
    notes: [...lines.filter(said).map((l) => l.text.trim()), ...media.filter((id) => !env.isPicture(id)).map(env.mediaName).filter(Boolean)],
  };
}
/** 一張最多 6 個重點；盡量不要從下一層的項目開始新的一張 */
function chunks(lines: Line[]): Line[][] {
  const out: Line[][] = [];
  let a = 0;
  while (lines.length - a > MAX_POINTS) {
    let z = a + MAX_POINTS;
    while (z > a + 1 && lines[z].lvl > 0) z--;
    if (lines[z].lvl > 0) z = a + MAX_POINTS;
    // 小標題跟著下面的重點走
    else if (z > a + 1 && lines[z - 1].from === "head") z--;
    out.push(lines.slice(a, z));
    a = z;
  }
  return [...out, lines.slice(a)];
}

export function plan(parts: Part[], mode: Mode, env: MakeEnv): Draft[] {
  const out: Draft[] = [];
  const add = (c: Content) => {
    const list = chunks(c.points);
    list.forEach((lines, i) =>
      out.push({
        key: `${mode}${out.length}`,
        cover: false,
        title: i && c.title ? `${c.title}（續）` : c.title,
        lines,
        images: i ? [] : c.images,
        notes: i ? "" : c.notes.join("\n"),
        tag: list.length === 1 ? undefined : i ? `分成${"兩三四五六七八九"[list.length - 2] ?? ` ${list.length} `}張` : `${lines.length} 個重點`,
      }),
    );
  };
  const cover = (title: string) => void (title && out.push({ key: `${mode}${out.length}`, cover: true, title, lines: [], images: [], notes: "" }));
  const cards = (p: Part): number => (p.kind === "card" ? 1 : p.parts.reduce((n, k) => n + cards(k), 0));
  const go = (p: Part) => {
    if (p.kind === "card") return add(contentOf(p.cardId, env));
    if (!cards(p)) return;
    const own = p.parts.flatMap((k) => (k.kind === "card" ? [contentOf(k.cardId, env)] : []));
    if (mode === "card" || !own.length) {
      cover(p.title);
      return p.parts.forEach(go);
    }
    // 一個區塊一張：卡片名字是重點，內容放講稿
    const point = (text: string): Line => ({ lvl: 0, from: "list", text, runs: [el("a:r", {}, [el("a:rPr", { lang: "zh-TW" }), el("a:t", {}, [text])])] });
    add({
      title: p.title,
      points: own.filter((c) => c.title).map((c) => point(c.title)),
      images: [],
      notes: own.map((c) => [c.title, ...c.points.map((l) => l.text.trim()), ...c.notes].filter(Boolean).join("\n")).flatMap((t, i) => (i ? ["", t] : [t])),
    });
    p.parts.forEach((k) => k.kind === "section" && go(k));
  };
  parts.forEach(go);
  return out;
}

/** 排成投影片；missed 是拿不到的圖片（還沒下載） */
export async function build(f: SlideFile, d: Draft, env: MakeEnv): Promise<{ slide: Slide; missed: number }> {
  const pics = await Promise.all(d.images.map((id) => env.picture(id)));
  const got = pics.filter((p): p is Picture => !!p);
  const slide = await layOut(f, undefined, d.title, d.lines, got, d.cover);
  return { slide: d.notes ? { ...slide, notes: d.notes } : slide, missed: pics.length - got.length };
}
