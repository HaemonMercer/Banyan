// 隔離的框：作品當作不可信任的程式，在兩層 sandbox iframe 裡執行（spec「互動畫布」的「安全」）。
// - sandbox 沒有 allow-same-origin：拿不到 Banyan 的資料、儲存空間、登入狀態。
// - 裡面那一層的 CSP 不准連網；外面那一層的 CSP 不准裡面跳到別的網址。
// - 兩邊只用 postMessage 說話，收到的東西都先檢查。
import p5Url from "../../node_modules/p5/lib/p5.min.js?url";
import threeUrl from "./lib/three.min.js?url";
import inner from "./inner.js?raw";

export type Engine = "p5" | "three";

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const CSP = "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src data: blob:; worker-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";
const INNER = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;font-family:system-ui,sans-serif}body{display:flex;align-items:center;justify-content:center}main{display:contents}canvas{display:block;outline:none;flex:none}</style></head><body><script>${inner.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
// 裡面的框一定要跟著外層的規則，所以外層也要准許行內的程式
const OUTER = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block;overflow:hidden;background:transparent}</style></head><body><iframe sandbox="allow-scripts" srcdoc="${attr(INNER)}"></iframe></body></html>`;

const libs: Partial<Record<Engine, Promise<string>>> = {};
/** 程式庫的內容；用到才載入，整個 Banyan 共用一份 */
export const loadLib = (engine: Engine): Promise<string> =>
  (libs[engine] ??= fetch(engine === "three" ? threeUrl : p5Url)
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
    .catch((e) => {
      delete libs[engine];
      throw e;
    }));

export interface SketchError {
  name: string;
  message: string;
  line: number;
}
export interface Events {
  drawn?(): void;
  error?(e: SketchError): void;
  /** 迴圈停不下來，已經中斷 */
  slow?(): void;
  /** 裝置不支援 3D */
  nogl?(): void;
  esc?(): void;
  /** 想連線，被擋住了 */
  net?(url: string): void;
}

/** 一個正在執行的作品 */
export class Box {
  readonly el = document.createElement("iframe");
  private shots = new Map<number, (url: string) => void>();
  private n = 0;
  private gone = false;
  private paused = false;

  constructor(where: HTMLElement, opts: { engine: Engine; code: string; on: Events }) {
    const { engine, code, on } = opts;
    this.el.className = "sk-frame";
    this.el.setAttribute("sandbox", "allow-scripts");
    this.el.setAttribute("allow", "");
    this.el.tabIndex = -1;
    this.el.srcdoc = OUTER;
    this.hear = (e) => {
      if (this.gone || !e.data || e.data.banyan !== 1 || e.source !== this.inside) return;
      const m = e.data as Record<string, unknown>;
      if (m.type === "ready")
        loadLib(engine).then(
          (lib) => this.tell({ type: "start", engine, lib, code }),
          () => on.error?.({ name: "Load", message: "", line: 0 }),
        );
      else if (m.type === "drawn") on.drawn?.();
      else if (m.type === "error") on.error?.({ name: text(m.name, 100), message: text(m.message, 500), line: Number.isInteger(m.line) ? (m.line as number) : 0 });
      else if (m.type === "slow") on.slow?.();
      else if (m.type === "nogl") on.nogl?.();
      else if (m.type === "esc") on.esc?.();
      else if (m.type === "net") on.net?.(text(m.url, 300));
      else if (m.type === "shot") {
        const url = text(m.url, 8_000_000);
        this.shots.get(m.n as number)?.(/^data:image\/(webp|png);base64,[A-Za-z0-9+/=]+$/.test(url) ? url : "");
        this.shots.delete(m.n as number);
      }
    };
    addEventListener("message", this.hear);
    where.append(this.el);
  }

  private hear: (e: MessageEvent) => void;
  private get inside(): Window | null {
    const w = this.el.contentWindow;
    return w?.length ? (w[0] as Window) : null;
  }
  private tell(m: object) {
    if (!this.gone) this.inside?.postMessage({ banyan: 1, ...m }, "*");
  }

  pause(on: boolean) {
    if (on === this.paused) return;
    this.paused = on;
    this.tell({ type: "pause", on });
  }
  /** 參數變了：直接換掉變數的值，不重新開始 */
  set(code: string) {
    this.tell({ type: "set", code });
  }
  focus() {
    this.el.focus({ preventScroll: true });
    this.inside?.focus();
    this.tell({ type: "focus" });
  }
  /** 現在這一格；拍不到是空字串 */
  shot(): Promise<string> {
    const n = ++this.n;
    return new Promise((ok) => {
      this.shots.set(n, ok);
      this.tell({ type: "shot", n });
      setTimeout(() => this.shots.delete(n) && ok(""), 2000);
    });
  }
  destroy() {
    this.gone = true;
    removeEventListener("message", this.hear);
    this.el.remove();
    this.shots.forEach((ok) => ok(""));
    this.shots.clear();
  }
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
