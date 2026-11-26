import { defaultShapeStyle, type Shape, type ShapeKind, type ShapeStyle } from "../desk/draw";

/**
 * Sketch 內建的介面模組（參考 Figma 的 UI kit）：每個模組是幾個圖形，座標相對於模組的左上角。
 * 插入後是一般的群組（`sketch.ts` 的 `insertModule`），圖層名稱是「模組 / 部分」，可以再做成元件。
 * 顏色用固定的色碼：模組通常放在畫板裡，畫板一律是淺色（像一張紙）。
 */

export type ModuleGroup = "Controls" | "Content" | "Navigation" | "Sections";
export const MODULE_GROUPS: ModuleGroup[] = ["Controls", "Content", "Navigation", "Sections"];

interface Part {
  kind: ShapeKind;
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  /** 圖層名稱（模組名稱後面的部分；沒有就是模組名稱） */
  part?: string;
  style?: Partial<ShapeStyle>;
}

export interface UiModule {
  id: string;
  label: string;
  group: ModuleGroup;
  parts: Part[];
}

const INK = "#1f2328";
const MUTED = "#6b7280";
const LINE = "#d0d7de";
const SURFACE = "#ffffff";
const SOFT = "#f3f4f6";
const ACCENT = "#2f7d5b";

const box = (x: number, y: number, w: number, h: number, style: Partial<ShapeStyle>, part?: string): Part => ({ kind: "rect", x, y, w, h, part, style: { width: 1, ...style } });
const label = (x: number, y: number, w: number, h: number, text: string, style: Partial<ShapeStyle> = {}, part = "Label"): Part => ({
  kind: "text",
  x,
  y,
  w,
  h,
  text,
  part,
  style: { color: INK, size: 14, align: "left", ...style },
});

export const MODULES: UiModule[] = [
  /* 控制項 */
  {
    id: "button",
    label: "Button",
    group: "Controls",
    parts: [box(0, 0, 140, 44, { fill: ACCENT, stroke: "none", radius: 8 }), label(0, 0, 140, 44, "Button", { color: "#ffffff", weight: 600, align: "center" })],
  },
  {
    id: "button-secondary",
    label: "Secondary button",
    group: "Controls",
    parts: [box(0, 0, 140, 44, { fill: SURFACE, stroke: LINE, radius: 8 }), label(0, 0, 140, 44, "Cancel", { weight: 600, align: "center" })],
  },
  {
    id: "input",
    label: "Text field",
    group: "Controls",
    parts: [
      label(0, 0, 280, 20, "Email", { size: 13, weight: 600 }, "Title"),
      box(0, 26, 280, 44, { fill: SURFACE, stroke: LINE, radius: 8 }, "Field"),
      label(14, 26, 252, 44, "you@example.com", { color: MUTED }, "Placeholder"),
    ],
  },
  {
    id: "search",
    label: "Search bar",
    group: "Controls",
    parts: [
      box(0, 0, 320, 40, { fill: SOFT, stroke: "none", radius: 20 }),
      { kind: "ellipse", x: 16, y: 13, w: 13, h: 13, part: "Icon", style: { fill: "none", stroke: MUTED, width: 2 } },
      label(40, 0, 264, 40, "Search", { color: MUTED }, "Placeholder"),
    ],
  },
  {
    id: "checkbox",
    label: "Checkbox",
    group: "Controls",
    parts: [
      box(0, 2, 20, 20, { fill: ACCENT, stroke: "none", radius: 5 }, "Box"),
      label(0, 2, 20, 20, "✓", { color: "#ffffff", size: 13, weight: 700, align: "center" }, "Check"),
      label(30, 0, 160, 24, "Remember me"),
    ],
  },
  {
    id: "toggle",
    label: "Toggle",
    group: "Controls",
    parts: [
      label(0, 0, 150, 28, "Notifications"),
      box(160, 0, 48, 28, { fill: ACCENT, stroke: "none", radius: 14 }, "Track"),
      { kind: "ellipse", x: 183, y: 3, w: 22, h: 22, part: "Knob", style: { fill: "#ffffff", stroke: "none", shadow: "sm" } },
    ],
  },
  {
    id: "badge",
    label: "Badge",
    group: "Controls",
    parts: [box(0, 0, 64, 24, { fill: "#e6f4ec", stroke: "none", radius: 12 }), label(0, 0, 64, 24, "New", { color: ACCENT, size: 12, weight: 600, align: "center" })],
  },
  /* 內容 */
  {
    id: "heading",
    label: "Heading and text",
    group: "Content",
    parts: [
      label(0, 0, 350, 40, "Welcome back", { size: 28, weight: 700 }, "Title"),
      label(0, 46, 350, 44, "Here's what's new since your last visit.", { color: MUTED, size: 15, valign: "top" }, "Body"),
    ],
  },
  {
    id: "card",
    label: "Card",
    group: "Content",
    parts: [
      box(0, 0, 350, 250, { fill: SURFACE, stroke: LINE, radius: 12, shadow: "sm" }),
      box(0, 0, 350, 150, { fill: "#e5e7eb", stroke: "none", radius: 12 }, "Image"),
      label(16, 162, 318, 26, "Card title", { size: 17, weight: 600 }, "Title"),
      label(16, 192, 318, 44, "A short description of what this card is about.", { color: MUTED, size: 13, valign: "top" }, "Body"),
    ],
  },
  {
    id: "list-item",
    label: "List item",
    group: "Content",
    parts: [
      box(0, 0, 350, 64, { fill: SURFACE, stroke: "none" }),
      { kind: "ellipse", x: 16, y: 12, w: 40, h: 40, part: "Avatar", style: { fill: "#e6f4ec", stroke: "none" } },
      label(16, 12, 40, 40, "AB", { color: ACCENT, size: 13, weight: 600, align: "center" }, "Initials"),
      label(68, 12, 260, 20, "Alex Brown", { weight: 600 }, "Title"),
      label(68, 33, 260, 20, "Sent you a message", { color: MUTED, size: 13 }, "Subtitle"),
      box(68, 63, 282, 1, { fill: LINE, stroke: "none" }, "Divider"),
    ],
  },
  {
    id: "avatar",
    label: "Avatar",
    group: "Content",
    parts: [
      { kind: "ellipse", x: 0, y: 0, w: 48, h: 48, style: { fill: "#e6f4ec", stroke: "none" } },
      label(0, 0, 48, 48, "AB", { color: ACCENT, size: 16, weight: 600, align: "center" }, "Initials"),
    ],
  },
  {
    id: "image",
    label: "Image placeholder",
    group: "Content",
    parts: [box(0, 0, 320, 200, { fill: "#e5e7eb", stroke: "none", radius: 8 }), label(0, 0, 320, 200, "Image", { color: MUTED, align: "center" })],
  },
  /* 導覽 */
  {
    id: "navbar-mobile",
    label: "Top bar",
    group: "Navigation",
    parts: [
      box(0, 0, 390, 56, { fill: SURFACE, stroke: "none" }),
      label(16, 0, 200, 56, "Home", { size: 18, weight: 700 }, "Title"),
      { kind: "ellipse", x: 342, y: 12, w: 32, h: 32, part: "Avatar", style: { fill: "#e6f4ec", stroke: "none" } },
      box(0, 55, 390, 1, { fill: LINE, stroke: "none" }, "Divider"),
    ],
  },
  {
    id: "navbar-web",
    label: "Website header",
    group: "Navigation",
    parts: [
      box(0, 0, 1440, 72, { fill: SURFACE, stroke: "none" }),
      label(40, 0, 200, 72, "Brand", { size: 20, weight: 700 }, "Logo"),
      label(900, 0, 80, 72, "Product", { color: MUTED, align: "center" }, "Link 1"),
      label(990, 0, 80, 72, "Pricing", { color: MUTED, align: "center" }, "Link 2"),
      label(1080, 0, 80, 72, "About", { color: MUTED, align: "center" }, "Link 3"),
      box(1260, 16, 140, 40, { fill: ACCENT, stroke: "none", radius: 8 }, "Button"),
      label(1260, 16, 140, 40, "Sign up", { color: "#ffffff", weight: 600, align: "center" }, "Button label"),
      box(0, 71, 1440, 1, { fill: LINE, stroke: "none" }, "Divider"),
    ],
  },
  {
    id: "tabbar",
    label: "Tab bar",
    group: "Navigation",
    parts: [
      box(0, 0, 390, 64, { fill: SURFACE, stroke: "none" }),
      box(0, 0, 390, 1, { fill: LINE, stroke: "none" }, "Divider"),
      label(0, 8, 97, 48, "Home", { color: ACCENT, size: 12, weight: 600, align: "center" }, "Tab 1"),
      label(97, 8, 98, 48, "Search", { color: MUTED, size: 12, align: "center" }, "Tab 2"),
      label(195, 8, 98, 48, "Inbox", { color: MUTED, size: 12, align: "center" }, "Tab 3"),
      label(293, 8, 97, 48, "Profile", { color: MUTED, size: 12, align: "center" }, "Tab 4"),
    ],
  },
  {
    id: "tabs",
    label: "Tabs",
    group: "Navigation",
    parts: [
      label(0, 0, 90, 40, "Overview", { weight: 600, align: "center" }, "Tab 1"),
      box(0, 38, 90, 2, { fill: ACCENT, stroke: "none" }, "Indicator"),
      label(100, 0, 90, 40, "Activity", { color: MUTED, align: "center" }, "Tab 2"),
      label(200, 0, 90, 40, "Settings", { color: MUTED, align: "center" }, "Tab 3"),
      box(0, 40, 350, 1, { fill: LINE, stroke: "none" }, "Divider"),
    ],
  },
  /* 區塊 */
  {
    id: "hero",
    label: "Hero",
    group: "Sections",
    parts: [
      box(0, 0, 1440, 520, { fill: "#f6f8f7", stroke: "none" }),
      label(160, 140, 720, 120, "Build something people love", { size: 52, weight: 700, lineHeight: 1.15, valign: "top" }, "Title"),
      label(160, 276, 640, 60, "A short sentence that explains what you offer and why it matters.", { color: MUTED, size: 20, valign: "top" }, "Body"),
      box(160, 360, 160, 52, { fill: ACCENT, stroke: "none", radius: 8 }, "Button"),
      label(160, 360, 160, 52, "Get started", { color: "#ffffff", weight: 600, size: 16, align: "center" }, "Button label"),
    ],
  },
  {
    id: "dialog",
    label: "Dialog",
    group: "Sections",
    parts: [
      box(0, 0, 360, 200, { fill: SURFACE, stroke: "none", radius: 14, shadow: "lg" }),
      label(24, 22, 312, 28, "Delete this file?", { size: 18, weight: 700 }, "Title"),
      label(24, 56, 312, 44, "This can't be undone.", { color: MUTED, valign: "top" }, "Body"),
      box(132, 132, 96, 40, { fill: SURFACE, stroke: LINE, radius: 8 }, "Cancel"),
      label(132, 132, 96, 40, "Cancel", { weight: 600, align: "center" }, "Cancel label"),
      box(240, 132, 96, 40, { fill: "#c0392b", stroke: "none", radius: 8 }, "Confirm"),
      label(240, 132, 96, 40, "Delete", { color: "#ffffff", weight: 600, align: "center" }, "Confirm label"),
    ],
  },
  {
    id: "footer",
    label: "Footer",
    group: "Sections",
    parts: [
      box(0, 0, 1440, 160, { fill: "#1f2328", stroke: "none" }),
      label(160, 40, 300, 30, "Brand", { color: "#ffffff", size: 20, weight: 700 }, "Logo"),
      label(160, 80, 500, 24, "© 2026 Brand. All rights reserved.", { color: "#9ca3af", size: 13 }, "Copyright"),
      label(1000, 40, 280, 24, "Privacy · Terms · Contact", { color: "#d1d5db", size: 14, align: "right" }, "Links"),
    ],
  },
];

/** 模組的大小（全部圖形的範圍）。 */
export function moduleSize(m: UiModule): { w: number; h: number } {
  let w = 0;
  let h = 0;
  for (const p of m.parts) {
    w = Math.max(w, p.x + p.w);
    h = Math.max(h, p.y + p.h);
  }
  return { w, h };
}

/** 模組的圖形（還沒有 id），座標相對於模組的左上角。 */
export function moduleShapes(m: UiModule): Omit<Shape, "id">[] {
  return m.parts.map((p) => ({
    kind: p.kind,
    x: p.x,
    y: p.y,
    w: p.w,
    h: p.h,
    text: p.text ?? "",
    name: p.part ? `${m.label} / ${p.part}` : m.label,
    style: { ...defaultShapeStyle(p.kind), ...p.style },
  }));
}
