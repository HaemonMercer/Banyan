// 把白板上選取的物件畫成 PNG（spec「複製成圖片」）。
// 做法：複製畫面上的元素，只留選到的，套上 App 的樣式包進 SVG 的 foreignObject，再畫到 canvas 上。
// 不靠套件：WebKit（桌面版）和 Chromium 都支援這條路。

export interface ShotParts {
  /** .world 元素（白板的世界座標原點） */
  world: HTMLElement;
  /** 白板目前的縮放，用來把螢幕上的大小換回白板上的大小 */
  zoom: number;
  /** 要畫的物件（.item） */
  items: Set<string>;
  /** 要畫的連線與心智圖的線 */
  lines: Set<string>;
  /** 只要這個範圍（文件裡選的那一頁） */
  clip?: HTMLElement;
}

/** 單獨畫一個元素（例如資料庫裡的一張卡片） */
export interface ShotElement {
  el: HTMLElement;
  zoom: number;
}

const PAD = 24;
const SCALE = 2;
const MAX_SIDE = 8000;

/** 圖片裡不要的東西：把手、連接點、滑過才出現的按鈕、別人的游標 */
const STRIP = [
  ".connect",
  ".handle",
  ".mind-plus",
  ".mind-fold:not(.folded)",
  ".card-row .card-btn",
  ".edge-hit",
  ".caret",
  ".collaboration-carets__caret",
  ".ProseMirror-gapcursor",
  ".block-handle",
  ".sk-host",
  ".sk-play",
  ".sk-hint",
].join(",");
const STATE_CLASSES = ["selected", "editing", "flash", "into", "anchoring", "dragging", "one-page", "picked", "doomed", "live"];

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const union = (a: Box | null, b: Box): Box => {
  if (!a) return b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** 畫出選取的物件；沒有東西可以畫時回傳 null */
export async function shootParts(p: ShotParts): Promise<Blob | null> {
  const { world, zoom, items, lines } = p;
  const origin = world.getBoundingClientRect();
  const toWorld = (r: DOMRect): Box => ({ x: (r.left - origin.left) / zoom, y: (r.top - origin.top) / zoom, w: r.width / zoom, h: r.height / zoom });

  const svgs: SVGSVGElement[] = [];
  const els: HTMLElement[] = [];
  let box: Box | null = null;
  for (const node of world.children) {
    if (node instanceof SVGSVGElement) {
      const svg = node.cloneNode(false) as SVGSVGElement;
      for (const g of node.children) {
        const id = (g as SVGElement).dataset.id;
        if (g.tagName === "defs") svg.appendChild(g.cloneNode(true));
        else if (id && lines.has(id)) {
          svg.appendChild(g.cloneNode(true));
          const b = (g as SVGGraphicsElement).getBBox();
          if (b.width || b.height) box = union(box, { x: b.x, y: b.y, w: b.width, h: b.height });
        }
      }
      if (svg.querySelector("[data-id]")) svgs.push(svg);
      continue;
    }
    const el = node as HTMLElement;
    const id = el.dataset.id;
    if (!id || !(items.has(id) || lines.has(id))) continue;
    box = union(box, toWorld(el.getBoundingClientRect()));
    // 長在框外面的東西：文件的名稱、收合的圓鈕
    for (const out of el.querySelectorAll<HTMLElement>(".doc-name, .mind-fold.folded")) box = union(box, toWorld(out.getBoundingClientRect()));
    els.push(cleanClone(el));
  }
  if (!box) return null;
  const c = p.clip ? toWorld(p.clip.getBoundingClientRect()) : null;
  const area = c ?? box;
  const w = area.w + PAD * 2;
  const h = area.h + PAD * 2;
  // 每個東西各自移到圖片的座標，不移動整層：WebKit 不畫落在 .world 原點左邊、上面的陰影和框線
  const dx = (c ? 0 : PAD) - area.x;
  const dy = (c ? 0 : PAD) - area.y;
  const shell = world.cloneNode(false) as HTMLElement;
  shell.style.transform = "none";
  // 自成一層：區塊的 z-index 是負的，不然會跑到白色背景後面
  shell.style.zIndex = "0";
  for (const svg of svgs) {
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("transform", `translate(${dx} ${dy})`);
    for (const k of [...svg.childNodes]) if (!(k instanceof SVGDefsElement)) g.appendChild(k);
    svg.appendChild(g);
    svg.setAttribute("width", String(w));
    svg.setAttribute("height", String(h));
    svg.style.width = `${w}px`;
    svg.style.height = `${h}px`;
    shell.appendChild(svg);
  }
  for (const el of els) {
    el.style.left = `${parseFloat(el.style.left || "0") + dx}px`;
    el.style.top = `${parseFloat(el.style.top || "0") + dy}px`;
    shell.appendChild(el);
  }
  if (!c) return rasterize(shell, w, h);
  // 只畫那一頁：旁邊的頁不能露出來
  const frame = document.createElement("div");
  frame.setAttribute("style", `position:absolute;left:${PAD}px;top:${PAD}px;width:${c.w}px;height:${c.h}px;overflow:hidden;`);
  frame.appendChild(shell);
  return rasterize(frame, w, h);
}

/** 單獨畫一個元素 */
export async function shootElement({ el, zoom }: ShotElement): Promise<Blob | null> {
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const w = r.width / zoom;
  const h = r.height / zoom;
  const copy = cleanClone(el);
  Object.assign(copy.style, { position: "absolute", left: `${PAD}px`, top: `${PAD}px`, width: `${w}px`, height: `${h}px`, margin: "0", transform: "none" });
  const shell = document.createElement("div");
  shell.className = el.closest(".world") ? "world" : "";
  Object.assign(shell.style, { position: "absolute", left: "0", top: "0", transform: "none", zIndex: "0" });
  shell.appendChild(copy);
  return rasterize(shell, w + PAD * 2, h + PAD * 2);
}

/** 複製元素，保留捲動位置與輸入框的內容，拿掉選取的樣子 */
function cleanClone(el: HTMLElement): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement;
  const from = [el, ...el.querySelectorAll<HTMLElement>("*")];
  const to = [copy, ...copy.querySelectorAll<HTMLElement>("*")];
  from.forEach((o, i) => {
    const c = to[i];
    if (!c) return;
    if (o.scrollTop || o.scrollLeft) {
      // 圖片沒辦法捲動：把裡面的東西往回移
      c.style.overflow = "hidden";
      for (const k of c.children) (k as HTMLElement).style.translate = `${-o.scrollLeft}px ${-o.scrollTop}px`;
    }
    if (o instanceof HTMLInputElement || o instanceof HTMLTextAreaElement) c.setAttribute("value", o.value);
    // 媒體庫的圖片是 blob: 網址，包進 SVG 之後讀不到：換成 data: 網址（縮圖就夠清楚的用縮圖）
    if (o instanceof HTMLImageElement && o.src.startsWith("blob:") && o.complete && o.naturalWidth) {
      try {
        const k = document.createElement("canvas");
        k.width = o.naturalWidth;
        k.height = o.naturalHeight;
        k.getContext("2d")!.drawImage(o, 0, 0);
        (c as HTMLImageElement).src = k.toDataURL(o.naturalWidth * o.naturalHeight > 4_000_000 ? "image/jpeg" : "image/png", 0.92);
      } catch {
        // 讀不到就照灰框畫
      }
    }
    if (o instanceof HTMLCanvasElement) {
      const img = document.createElement("img");
      img.src = o.toDataURL();
      img.className = o.className;
      img.style.cssText = o.style.cssText;
      c.replaceWith(img);
    }
  });
  for (const x of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
    x.classList?.remove(...STATE_CLASSES);
    x.removeAttribute("contenteditable");
  }
  copy.querySelectorAll(STRIP).forEach((x) => x.remove());
  // 卡片頂端的按鈕列：位置留著，按鈕不畫
  copy.querySelectorAll<HTMLElement>(".card-head").forEach((x) => (x.style.visibility = "hidden"));
  // 大小照畫面上的，不讓拿掉的東西改變高度
  // （用算好的小數大小：offsetWidth 會捨去小數，字就可能多換一行）
  const cs = getComputedStyle(el);
  copy.style.width = cs.width;
  copy.style.height = cs.height;
  return copy;
}

/** 所有讀得到的樣式表，加上 :root 的變數 */
function pageCss(): string {
  let css = "";
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) css += rule.cssText + "\n";
    } catch {
      // 別的網域的樣式表讀不到，跳過
    }
  }
  return css;
}

function rootVars(): string {
  const cs = getComputedStyle(document.documentElement);
  let out = "";
  for (let i = 0; i < cs.length; i++) {
    const k = cs[i];
    if (k.startsWith("--")) out += `${k}:${cs.getPropertyValue(k)};`;
  }
  const body = getComputedStyle(document.body);
  return `${out}font-family:${body.fontFamily};font-size:${body.fontSize};line-height:${body.lineHeight};color:${body.color};`;
}

/** 包成 SVG 畫到 canvas 上；白色背景、2 倍，最長邊不超過 8000px */
async function rasterize(shell: HTMLElement, w: number, h: number): Promise<Blob> {
  w = Math.ceil(w);
  h = Math.ceil(h);
  const scale = Math.min(SCALE, MAX_SIDE / Math.max(w, h));
  const page = document.createElement("div");
  page.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  page.className = "shot";
  // 放大用 zoom：WebKit 把 foreignObject 畫到 canvas 時，用 transform 或 viewBox 放大都會少畫陰影和框線
  page.setAttribute("style", `${rootVars()}position:relative;width:${w}px;height:${h}px;overflow:hidden;background:#fff;zoom:${scale};`);
  const style = document.createElement("style");
  style.textContent = pageCss();
  page.append(style, shell);
  const xhtml = new XMLSerializer().serializeToString(page);
  const W = Math.round(w * scale);
  const H = Math.round(h * scale);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject x="0" y="0" width="${W}" height="${H}">${xhtml}</foreignObject></svg>`;
  const img = new Image();
  img.decoding = "sync";
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await img.decode().catch(() => new Promise((ok, fail) => ((img.onload = ok), (img.onerror = () => fail(new Error("圖片產生失敗"))))));
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const draw = () => {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
  };
  draw();
  // WebKit 第一次畫 foreignObject 有時字還沒準備好：等一下再畫一次
  await new Promise((r) => setTimeout(r, 30));
  draw();
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("圖片產生失敗"))), "image/png"));
}

/** 寫進剪貼簿。要在按鍵或點選的當下呼叫（Safari／WebKit 的規定），圖片可以之後才產生 */
export function copyPng(blob: Promise<Blob | null>): Promise<void> {
  const png = blob.then((b) => {
    if (!b) throw new Error("沒有東西可以畫");
    return b;
  });
  return navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}
