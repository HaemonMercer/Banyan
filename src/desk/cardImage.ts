/**
 * 白板卡片複製成圖片：把畫面上的卡片 DOM 拍下來（每個元素寫上算好的樣式），
 * 包進 SVG 的 foreignObject 畫成 PNG。和 Draw、心智圖一樣用淺色主題，貼到哪裡都一樣。
 *
 * 分兩段：`snapCard` 要在使用者操作當下同步執行（暫時換成淺色、拿掉選取的樣子，讀完樣式立刻還原，
 * 畫面不會閃）；圖片讀成 data URL、畫成 PNG 是之後非同步做的（`copyPng` 的 make）。
 */
import { svgToPng } from "./imageClip";

/** 不拍進圖裡的東西：連線點、拉大小、浮動按鈕、影片的遮罩、心智圖的選取框、連線的點擊範圍、對齊線 */
const DROP = ".bc-dot, .bc-resize, .board-ui, .bm-shield, .bm-grip, .mm-frame, .edge-hit, .edge-line.pending, .mm-ghost, .al-overlay";
/** 拍照時暫時拿掉的狀態 class（選取的連線、標籤是 `on`） */
const STATES = ["selected", "link-target", "playable", "ghosting"];
const STATE_SEL = ".selected, .link-target, .playable, .ghosting, .board-edge.on, .board-edge-label.on";

export type CardSnap = { node: HTMLElement; css: string; w: number; h: number };

/**
 * 同步拍下 `el`：暫時換成淺色主題、拿掉選取的樣子，複製 DOM 並寫上算好的樣式，`drop` 的元素不拍。
 * `at` 是複製出來的根元素要改的樣式（位置）。
 */
function snapElement(el: HTMLElement, w: number, h: number, at: Record<string, string>, drop?: (e: Element) => boolean): CardSnap {
  const root = document.documentElement;
  const theme = root.getAttribute("data-theme");
  const cleared: [Element, string[]][] = [el, ...Array.from(el.querySelectorAll(STATE_SEL))].map((x) => [x, [...STATES, "on"].filter((c) => x.classList.contains(c))]);
  // 換主題時不要有轉場，否則讀到的是轉場開頭的顏色
  const still = document.createElement("style");
  still.textContent = "*, *::before, *::after { transition: none !important; animation: none !important; }";
  document.head.appendChild(still);
  root.setAttribute("data-theme", "light");
  for (const [x, cls] of cleared) if (cls.length) x.classList.remove(...cls);
  try {
    const copy = el.cloneNode(true) as HTMLElement;
    const rules: string[] = [];
    walk(el, copy, rules, (e) => e.matches(DROP) || !!drop?.(e));
    // 接在 style 文字最後（不用 copy.style.setProperty）：算好的樣式裡有 inset-inline／inset-block 這些邏輯屬性，
    // 經過 CSSOM 重新序列化時會排在 left／top 後面蓋掉它們，群選的圖就整個跑到範圍外、變成空白
    const tail = Object.entries(at).map(([p, v]) => `${p}:${v} !important;`).join("");
    copy.setAttribute("style", `${copy.getAttribute("style") ?? ""}${tail}`);
    // 選取的連線箭頭是另一個 marker（強調色），換回一般的
    copy.querySelectorAll<SVGElement>(".edge-line").forEach((x) => {
      const st = x.getAttribute("style");
      if (st) x.setAttribute("style", st.replace(/-s"\)/g, '-a")'));
      const m = x.getAttribute("marker-end");
      if (m) x.setAttribute("marker-end", m.replace(/-s\)$/, "-a)"));
    });
    return { node: copy, css: rules.join("\n"), w, h };
  } finally {
    for (const [x, cls] of cleared) if (cls.length) x.classList.add(...cls);
    if (theme === null) root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    // 還原後先算一次樣式再拿掉「不要轉場」，畫面才不會從淺色轉場回來
    void getComputedStyle(el).color;
    still.remove();
  }
}

/** 同步拍下一張卡片（`el` 是 `.board-card`），卡片放在圖的左上角，不要白板上的位置、陰影（會被裁掉） */
export function snapCard(el: HTMLElement): CardSnap {
  return snapElement(el, el.offsetWidth, el.offsetHeight, {
    position: "relative", left: "0", top: "0", right: "auto", bottom: "auto", margin: "0",
    transform: "none", translate: "none", scale: "none", "box-shadow": "none",
  });
}

/**
 * 同步拍下白板上好幾個東西（群選）：拍整個 `.board-world`，`keep` 說哪些直接放在白板上的元素要留
 * （卡片、區段、心智圖、連線與標籤），範圍是 `rect`（白板座標）外加 `pad`。
 */
export function snapItems(world: HTMLElement, keep: (e: Element) => boolean, rect: { x: number; y: number; w: number; h: number }, pad = 16): CardSnap {
  const w = Math.ceil(rect.w + pad * 2);
  const h = Math.ceil(rect.h + pad * 2);
  return snapElement(
    world,
    w,
    h,
    { position: "absolute", left: `${pad - rect.x}px`, top: `${pad - rect.y}px`, right: "auto", bottom: "auto", transform: "none", translate: "none", scale: "none", margin: "0" },
    (e) => (e.parentElement === world || e.classList.contains("board-edge")) && !keep(e),
  );
}

let seq = 0;

/** 原本的元素與複製的元素一起走：寫上樣式、處理偽元素、表單、畫布、影片 */
function walk(src: Element, dst: Element, rules: string[], drop: (e: Element) => boolean) {
  const kids = Array.from(src.children);
  const copies = Array.from(dst.children);
  kids.forEach((k, i) => {
    const c = copies[i];
    if (!c) return;
    if (drop(k)) c.remove();
    else walk(k, c, rules, drop);
  });
  if (!(src instanceof HTMLElement || src instanceof SVGElement)) return;
  const cs = getComputedStyle(src);
  const parent = src.parentElement ? getComputedStyle(src.parentElement) : null;
  (dst as HTMLElement).setAttribute("style", styleText(cs, defaults(src), parent));
  for (const pseudo of ["::before", "::after"] as const) {
    const ps = getComputedStyle(src, pseudo);
    if (ps.content && ps.content !== "none" && ps.content !== "normal") {
      const cls = `snap-${++seq}`;
      dst.classList.add(cls);
      rules.push(`.${cls}${pseudo} { ${styleText(ps)} }`);
    }
  }
  if (src.scrollTop && dst instanceof HTMLElement) {
    // 捲動過的內容：整塊往上移，顯示和畫面上一樣的部分
    const inner = dst.ownerDocument.createElement("div");
    inner.style.cssText = `margin-top: ${-src.scrollTop}px;`;
    while (dst.firstChild) inner.appendChild(dst.firstChild);
    dst.appendChild(inner);
  }
  if (src instanceof HTMLTextAreaElement) dst.textContent = src.value;
  else if (src instanceof HTMLInputElement) dst.setAttribute("value", src.value);
  else if (src instanceof HTMLCanvasElement || src instanceof HTMLVideoElement) {
    const img = document.createElement("img");
    img.setAttribute("style", styleText(cs));
    const url = frame(src);
    if (url) img.src = url;
    dst.replaceWith(img);
  } else if (src instanceof HTMLIFrameElement) {
    const box = document.createElement("div");
    box.setAttribute("style", styleText(cs));
    dst.replaceWith(box);
  }
}

/**
 * 算好的樣式 → style 文字。給了 `base`（同一種元素沒有任何作者樣式時的值）時，
 * 和預設值一樣、也和父元素一樣的不寫（不管會不會繼承都安全），每個元素只剩幾十個屬性；
 * 不然一個元素就有一萬多字，長一點的卡片會變成幾十 MB 的圖。
 */
function styleText(cs: CSSStyleDeclaration, base?: CSSStyleDeclaration | null, parent?: CSSStyleDeclaration | null): string {
  let s = "";
  for (let i = 0; i < cs.length; i++) {
    const p = cs[i];
    const v = cs.getPropertyValue(p);
    // 背景圖、遮罩的外部網址在 SVG 圖片裡讀不到，留著也沒用
    if (v.includes("url(") && !v.includes("data:") && !/url\("?#/.test(v)) continue;
    if (base && v === base.getPropertyValue(p) && (!parent || v === parent.getPropertyValue(p))) continue;
    s += `${p}:${v};`;
  }
  return s;
}

/** 沒有作者樣式的空白文件（about:blank 的 iframe），量各種元素的預設樣式 */
let blank: HTMLIFrameElement | null = null;
const baseCache = new Map<string, CSSStyleDeclaration>();

function defaults(el: Element): CSSStyleDeclaration | null {
  const key = `${el.namespaceURI} ${el.localName}`;
  try {
    if (!blank || !blank.isConnected || !blank.contentDocument?.body) {
      blank = document.createElement("iframe");
      blank.setAttribute("aria-hidden", "true");
      blank.tabIndex = -1;
      blank.style.cssText = "position:fixed;left:-10000px;top:0;width:10px;height:10px;border:0;visibility:hidden;";
      document.body.appendChild(blank);
      baseCache.clear();
    }
    const hit = baseCache.get(key);
    if (hit) return hit;
    const doc = blank.contentDocument!;
    const svg = el.namespaceURI === "http://www.w3.org/2000/svg";
    const probe = doc.createElementNS(el.namespaceURI, el.localName);
    if (svg && el.localName !== "svg") {
      const host = doc.createElementNS(el.namespaceURI, "svg");
      host.appendChild(probe);
      doc.body.appendChild(host);
    } else doc.body.appendChild(probe);
    const cs = blank.contentWindow!.getComputedStyle(probe);
    baseCache.set(key, cs);
    return cs;
  } catch {
    return null;
  }
}

/** CSS 放進 XML 的 <style>：& 與 < 要寫成實體，否則整張 SVG 讀不出來 */
function xmlText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** 畫布、影片目前的畫面 → data URL（跨來源的影片讀不到就算了） */
function frame(el: HTMLCanvasElement | HTMLVideoElement): string | null {
  try {
    if (el instanceof HTMLCanvasElement) return el.toDataURL("image/png");
    if (!el.videoWidth) return null;
    const c = document.createElement("canvas");
    c.width = el.videoWidth;
    c.height = el.videoHeight;
    c.getContext("2d")?.drawImage(el, 0, 0);
    return c.toDataURL("image/png");
  } catch {
    return null;
  }
}

async function dataUrl(src: string): Promise<string | null> {
  if (src.startsWith("data:")) return src;
  try {
    const blob = await (await fetch(src)).blob();
    return await new Promise<string>((ok, bad) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result));
      r.onerror = () => bad(r.error);
      r.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** 拍好的卡片 → SVG 字串（圖片都換成 data URL） */
export async function snapSvg(snap: CardSnap): Promise<string> {
  const { node, css, w, h } = snap;
  await Promise.all(
    Array.from(node.querySelectorAll("img")).map(async (img) => {
      const src = img.getAttribute("src");
      const url = src ? await dataUrl(img.src || src) : null;
      if (url) img.setAttribute("src", url);
      else img.removeAttribute("src");
      img.removeAttribute("srcset");
    }),
  );
  const body = new XMLSerializer().serializeToString(node);
  const style = css ? `<style>${xmlText(css)}</style>` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<foreignObject x="0" y="0" width="100%" height="100%">` +
    `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${w}px;height:${h}px;">${style}${body}</div>` +
    `</foreignObject></svg>`
  );
}

/** 拍好的卡片 → PNG */
export async function snapPng(snap: CardSnap, scale = 2): Promise<Blob> {
  return svgToPng(await snapSvg(snap), snap.w, snap.h, scale, true);
}
