// PowerPoint 的顏色、填滿、外框、圖形的輪廓，變成 CSS 和 SVG。
import type { Theme } from "../pkg";
import { attr, child, els, path as down, type El } from "../xml";
import { PX, type Layout, type Master, type Slide } from "./file";

export interface Ctx {
  theme: Theme;
  map: Record<string, string>;
}
export const ctxOf = (m: Master | undefined, theme: Theme): Ctx => ({ theme: m?.theme ?? theme, map: m?.map ?? {} });

const PRESET: Record<string, string> = { black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", blue: "0000FF", yellow: "FFFF00", gray: "808080", orange: "FFA500", purple: "800080" };
const clamp = (n: number) => Math.min(1, Math.max(0, n));

function toHsl([r, g, b]: number[]) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function toRgb([h, s, l]: number[]) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r + m, g + m, b + m];
}

/** 顏色；e 是裝著顏色的節點（solidFill、gs…）。phClr 用 ph 代替 */
export function colorOf(e: El | undefined, c: Ctx, ph?: string): string | undefined {
  const k = els(e).find((x) => /^a:(srgb|scheme|sys|prst|hsl|scrgb)Clr$/.test(x.name));
  if (!k) return undefined;
  const v = attr(k, "val") ?? "";
  let hex = k.name === "a:srgbClr" ? v : k.name === "a:sysClr" ? attr(k, "lastClr") : k.name === "a:prstClr" ? PRESET[v] : undefined;
  if (k.name === "a:schemeClr") {
    if (v === "phClr") {
      if (!ph) return undefined;
      const m = /^rgba?\((\d+),(\d+),(\d+)/.exec(ph);
      hex = m ? m.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, "0")).join("") : ph.replace("#", "");
    } else hex = c.theme.colors[c.map[v] ?? { tx1: "dk1", bg1: "lt1", tx2: "dk2", bg2: "lt2" }[v] ?? v];
  }
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return undefined;
  let rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  let alpha = 1;
  for (const t of els(k)) {
    const n = Number(attr(t, "val") ?? 0) / 100000;
    if (t.name === "a:alpha") alpha = n;
    else if (t.name === "a:tint") rgb = rgb.map((x) => x * n + (1 - n));
    else if (t.name === "a:shade") rgb = rgb.map((x) => x * n);
    else if (/^a:(lum|sat)(Mod|Off)$/.test(t.name)) {
      const h = toHsl(rgb);
      const i = t.name.startsWith("a:lum") ? 2 : 1;
      h[i] = clamp(t.name.endsWith("Mod") ? h[i] * n : h[i] + n);
      rgb = toRgb(h);
    }
  }
  return `rgba(${rgb.map((x) => Math.round(clamp(x) * 255)).join(",")},${alpha})`;
}

export interface Paint {
  /** 純色或 CSS 漸層；沒有填滿是 "none" */
  css: string;
  /** 漸層的顏色與角度（SVG 用） */
  stops?: { at: number; color: string }[];
  angle?: number;
  /** 圖片的關聯 id */
  image?: string;
  /** 圖片變淡：0–1 */
  alpha?: number;
}

/** 填滿；沒有寫是 undefined（要往上找） */
export function fillOf(e: El | undefined, c: Ctx, ph?: string): Paint | undefined {
  if (!e) return undefined;
  if (child(e, "a:noFill")) return { css: "none" };
  const solid = child(e, "a:solidFill");
  if (solid) return { css: colorOf(solid, c, ph) ?? "none" };
  const g = child(e, "a:gradFill");
  if (g) {
    const stops = els(child(g, "a:gsLst"), "a:gs").map((s) => ({ at: Number(attr(s, "pos") ?? 0) / 1000, color: colorOf(s, c, ph) ?? "transparent" })).sort((a, b) => a.at - b.at);
    const angle = Number(attr(child(g, "a:lin"), "ang") ?? 5400000) / 60000;
    const list = stops.map((s) => `${s.color} ${s.at}%`).join(", ");
    return { css: child(g, "a:path") ? `radial-gradient(circle, ${list})` : `linear-gradient(${angle + 90}deg, ${list})`, stops, angle };
  }
  const blip = child(child(e, "a:blipFill") ?? child(e, "p:blipFill"), "a:blip");
  if (blip) return { css: "none", image: attr(blip, "r:embed"), alpha: Number(attr(child(blip, "a:alphaModFix"), "amt") ?? 100000) / 100000 };
  const pat = child(e, "a:pattFill");
  if (pat) return { css: colorOf(child(pat, "a:fgClr"), c, ph) ?? "none" };
  return undefined;
}

/** 圖形的填滿：自己的 → 樣式（p:style）的 */
export function shapeFill(e: El, c: Ctx): Paint {
  const own = fillOf(child(e, "p:spPr"), c);
  if (own) return own;
  const ref = down(e, "p:style", "a:fillRef");
  return ref && attr(ref, "idx") !== "0" ? { css: colorOf(ref, c) ?? "none" } : { css: "none" };
}

export interface Line {
  color: string;
  width: number;
  dash?: string;
  head?: boolean;
  tail?: boolean;
}
export function lineOf(ln: El | undefined, c: Ctx, ref?: El): Line | null {
  if (child(ln, "a:noFill")) return null;
  const used = ref && attr(ref, "idx") !== "0" ? colorOf(ref, c) : undefined;
  const color = fillOf(ln, c)?.stops?.[0]?.color ?? fillOf(ln, c)?.css ?? used;
  if (!color || color === "none") return null;
  const width = Number(attr(ln, "w") ?? 9525) / PX;
  const d = attr(child(ln, "a:prstDash"), "val");
  const dash = !d || d === "solid" ? undefined : (/dot/i.test(d) && !/dash/i.test(d) ? [1, 2] : /lg/i.test(d) ? [8, 3] : [4, 3]).map((n) => n * Math.max(1, width)).join(" ");
  const arrow = (k: string) => !["none", undefined].includes(attr(child(ln, k), "type"));
  return { color, width: Math.max(0.75, width), dash, head: arrow("a:headEnd"), tail: arrow("a:tailEnd") };
}

/** 背景：投影片 → 版面配置 → 母片 */
export function background(s: Slide, l: Layout | undefined, c: Ctx): Paint & { part?: string } {
  for (const [root, part] of [[s.root, "slide"], [l?.root, l?.part], [l?.master.root, l?.master.part]] as const) {
    const bg = down(root, "p:cSld", "p:bg");
    if (!bg) continue;
    const ref = child(bg, "p:bgRef");
    const f = fillOf(child(bg, "p:bgPr"), c) ?? (ref && { css: colorOf(ref, c) ?? "#fff" });
    if (f) return { ...f, part };
  }
  return { css: "#fff" };
}

const poly = (w: number, h: number, pts: number[]) => `M${pts.reduce<string[]>((a, v, i) => (i % 2 ? a : [...a, `${v * w} ${pts[i + 1] * h}`]), []).join("L")}Z`;
const oval = (x: number, y: number, rx: number, ry: number) => `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;

/** 圖形的輪廓（SVG 路徑）；不認得的當成方形 */
export function outline(spPr: El | undefined, w: number, h: number): string {
  const cust = child(spPr, "a:custGeom");
  if (cust) return custom(cust, w, h);
  const g = child(spPr, "a:prstGeom");
  const p = attr(g, "prst") ?? "rect";
  const s = Math.min(w, h);
  const adj = (name: string, d: number) => {
    const v = els(child(g, "a:avLst"), "a:gd").find((x) => attr(x, "name") === name || (name === "adj" && attr(x, "name") === "adj1"));
    return Number((attr(v, "fmla") ?? "").replace("val ", "") || d) / 100000;
  };
  switch (p) {
    case "ellipse":
      return oval(w / 2, h / 2, w / 2, h / 2);
    case "roundRect":
    case "flowChartAlternateProcess": {
      const r = Math.min(0.5, adj("adj", 16667)) * s;
      return `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${w} ${r}V${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}H${r}A${r} ${r} 0 0 1 0 ${h - r}V${r}A${r} ${r} 0 0 1 ${r} 0Z`;
    }
    case "round2SameRect": {
      const r = Math.min(0.5, adj("adj1", 16667)) * s;
      return `M0 ${h}V${r}A${r} ${r} 0 0 1 ${r} 0H${w - r}A${r} ${r} 0 0 1 ${w} ${r}V${h}Z`;
    }
    case "flowChartTerminator": {
      const r = s / 2;
      return `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${w - r} ${h}H${r}A${r} ${r} 0 0 1 ${r} 0Z`;
    }
    case "triangle":
      return poly(w, h, [adj("adj", 50000), 0, 1, 1, 0, 1]);
    case "rtTriangle":
      return poly(w, h, [0, 0, 1, 1, 0, 1]);
    case "diamond":
    case "flowChartDecision":
      return poly(w, h, [0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5]);
    case "parallelogram":
    case "flowChartInputOutput": {
      const a = (adj("adj", 25000) * s) / w;
      return poly(w, h, [a, 0, 1, 0, 1 - a, 1, 0, 1]);
    }
    case "trapezoid": {
      const a = (adj("adj", 25000) * s) / w;
      return poly(w, h, [a, 0, 1 - a, 0, 1, 1, 0, 1]);
    }
    case "pentagon":
      return poly(w, h, [0.5, 0, 1, 0.38, 0.81, 1, 0.19, 1, 0, 0.38]);
    case "hexagon": {
      const a = (adj("adj", 25000) * s) / w;
      return poly(w, h, [a, 0, 1 - a, 0, 1, 0.5, 1 - a, 1, a, 1, 0, 0.5]);
    }
    case "octagon": {
      const a = adj("adj", 29289) * s;
      return poly(1, 1, [a, 0, w - a, 0, w, a, w, h - a, w - a, h, a, h, 0, h - a, 0, a]);
    }
    case "homePlate": {
      const a = (adj("adj", 50000) * s) / w;
      return poly(w, h, [0, 0, 1 - a, 0, 1, 0.5, 1 - a, 1, 0, 1]);
    }
    case "chevron": {
      const a = (adj("adj", 50000) * s) / w;
      return poly(w, h, [0, 0, 1 - a, 0, 1, 0.5, 1 - a, 1, 0, 1, a, 0.5]);
    }
    case "rightArrow":
    case "leftArrow": {
      const t = (1 - adj("adj1", 50000)) / 2;
      const a = 1 - (adj("adj2", 50000) * s) / w;
      const pts = [0, t, a, t, a, 0, 1, 0.5, a, 1, a, 1 - t, 0, 1 - t];
      return poly(w, h, p === "rightArrow" ? pts : pts.map((v, i) => (i % 2 ? v : 1 - v)));
    }
    case "upArrow":
    case "downArrow": {
      const t = (1 - adj("adj1", 50000)) / 2;
      const a = 1 - (adj("adj2", 50000) * s) / h;
      const pts = [t, 0, t, a, 0, a, 0.5, 1, 1, a, 1 - t, a, 1 - t, 0];
      return poly(w, h, p === "downArrow" ? pts : pts.map((v, i) => (i % 2 ? 1 - v : v)));
    }
    case "star5":
      return poly(w, h, Array.from({ length: 10 }, (_, i) => [0.5 + (i % 2 ? 0.19 : 0.5) * Math.sin((i * Math.PI) / 5), 0.5 - (i % 2 ? 0.19 : 0.5) * Math.cos((i * Math.PI) / 5)]).flat());
    case "plus":
    case "mathPlus":
      return poly(w, h, [0.35, 0, 0.65, 0, 0.65, 0.35, 1, 0.35, 1, 0.65, 0.65, 0.65, 0.65, 1, 0.35, 1, 0.35, 0.65, 0, 0.65, 0, 0.35, 0.35, 0.35]);
    case "donut": {
      const r = adj("adj", 25000) * s;
      return oval(w / 2, h / 2, w / 2, h / 2) + oval(w / 2, h / 2, w / 2 - r, h / 2 - r);
    }
    case "line":
    case "straightConnector1":
      return `M0 0L${w} ${h}`;
    case "bentConnector3": {
      const x = adj("adj1", 50000) * w;
      return `M0 0H${x}V${h}H${w}`;
    }
    case "curvedConnector3":
      return `M0 0C${w / 2} 0 ${w / 2} ${h} ${w} ${h}`;
    case "wedgeRectCallout":
    case "wedgeRoundRectCallout": {
      const x = (0.5 + adj("adj1", -20833)) * w;
      const y = (0.5 + adj("adj2", 62500)) * h;
      return `M0 0H${w}V${h}H${w * 0.42}L${x} ${y}L${w * 0.17} ${h}H0Z`;
    }
    default:
      return `M0 0H${w}V${h}H0Z`;
  }
}
/** 只有線、沒有面的圖形 */
export const isOpen = (spPr: El | undefined) => /line|connector/i.test(attr(child(spPr, "a:prstGeom"), "prst") ?? "");

function custom(g: El, w: number, h: number): string {
  return els(child(g, "a:pathLst"), "a:path")
    .map((p) => {
      const sx = w / (Number(attr(p, "w")) || w * PX);
      const sy = h / (Number(attr(p, "h")) || h * PX);
      let last = [0, 0];
      const pts = (e: El) => els(e, "a:pt").map((q) => (last = [(Number(attr(q, "x")) || 0) * sx, (Number(attr(q, "y")) || 0) * sy]).join(" "));
      return els(p)
        .map((c) => {
          if (c.name === "a:moveTo") return `M${pts(c)}`;
          if (c.name === "a:lnTo") return `L${pts(c)}`;
          if (c.name === "a:cubicBezTo") return `C${pts(c).join(" ")}`;
          if (c.name === "a:quadBezTo") return `Q${pts(c).join(" ")}`;
          if (c.name === "a:close") return "Z";
          if (c.name !== "a:arcTo") return "";
          const n = (k: string) => Number(attr(c, k)) || 0;
          const [rx, ry, st, sw] = [n("wR") * sx, n("hR") * sy, (n("stAng") / 60000) * (Math.PI / 180), (n("swAng") / 60000) * (Math.PI / 180)];
          const to = [last[0] + rx * (Math.cos(st + sw) - Math.cos(st)), last[1] + ry * (Math.sin(st + sw) - Math.sin(st))];
          last = to;
          return `A${rx} ${ry} 0 ${Math.abs(sw) > Math.PI ? 1 : 0} ${sw > 0 ? 1 : 0} ${to.join(" ")}`;
        })
        .join("");
    })
    .join("");
}
