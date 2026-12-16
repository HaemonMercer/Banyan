// 在最裡面的框執行的程式：準備 p5.js 或 Three.js、執行作品、暫停、拍下畫面。
// 這裡和作品在同一個地方，作品改得到它，所以外面（box.ts）不能相信它送出來的任何東西。
(() => {
  const host = parent.parent;
  const say = (type, data) => host.postMessage({ banyan: 1, type, ...data }, "*");
  const now = performance.now.bind(performance);
  const raf = window.requestAnimationFrame.bind(window);
  const later = window.setTimeout.bind(window);

  // ---------- 停不下來的迴圈 ----------
  const LIMIT = 1000;
  const bell = new MessageChannel();
  let begun = 0;
  let count = 0;
  // 每一格、每次計時器都重新算；其他的（事件、Promise）靠訊息歸零。
  // 只靠訊息不夠：別的作品占住時間時，訊息會晚到，正常的作品就被當成停不下來。
  const fresh = () => (begun = 0);
  bell.port1.onmessage = fresh;
  class TooLong extends Error {}
  window.__banyanTick = () => {
    // 中斷過就每次都中斷：作品用 try 攔下來也沒有用
    if (ended) throw new TooLong("程式跑太久");
    if (++count & 255) return;
    if (!begun) {
      begun = now();
      bell.port2.postMessage(0);
    } else if (now() - begun > LIMIT) {
      stop("slow");
      throw new TooLong("程式跑太久");
    }
  };

  // ---------- 暫停：每一格、計時器都停下來，時間也不走 ----------
  let paused = false;
  let ended = false;
  let off = 0;
  let since = 0;
  let waiting = [];
  const time = () => (paused ? since : now()) - off;
  performance.now = time;
  const stopped = new Set();
  let ids = 0;
  window.requestAnimationFrame = (f) => {
    const id = ++ids;
    const run = () => {
      fresh();
      if (stopped.delete(id) || ended) return;
      if (paused) waiting.push(run);
      else f(time());
    };
    raf(run);
    return id;
  };
  window.cancelAnimationFrame = (id) => stopped.add(id);
  window.setTimeout = (f, ms, ...a) =>
    later(function go() {
      fresh();
      if (ended) return;
      if (paused) waiting.push(go);
      else if (typeof f === "function") f(...a);
    }, ms);
  const every = window.setInterval.bind(window);
  window.setInterval = (f, ms, ...a) => every(() => (fresh(), !paused && !ended && typeof f === "function" && f(...a)), ms);
  const pause = (v) => {
    if (v === paused) return;
    if (v) since = now();
    else off += now() - since;
    paused = v;
    if (!v) {
      const w = waiting;
      waiting = [];
      w.forEach((f) => raf(f));
    }
  };

  // ---------- 出錯 ----------
  function stop(type, data) {
    if (ended) return;
    ended = true;
    say(type, data);
  }
  // 作品前面墊很多空行：WebKit 的錯誤不寫是哪個檔案，行號超過 PAD 的就是作品的
  const PAD = 100000;
  const real = (n) => (n > PAD ? n - PAD : 0);
  const lineOf = (e) => real(Number(/:(\d{6,}):\d+/.exec(e?.stack ?? "")?.[1]) || 0);
  const fail = (e, line) => {
    if (e instanceof TooLong) return;
    stop("error", { name: String(e?.name ?? ""), message: String(e?.message ?? e).slice(0, 500), line: lineOf(e) || line || 0 });
  };
  addEventListener("error", (e) => {
    e.preventDefault();
    fail(e.error ?? e.message, real(e.lineno));
  });
  addEventListener("unhandledrejection", (e) => {
    e.preventDefault();
    fail(e.reason);
  });
  addEventListener("securitypolicyviolation", (e) => {
    if (/^https?:|^wss?:/.test(e.blockedURI)) say("net", { url: String(e.blockedURI).slice(0, 300) });
  });

  // p5.js 自己會去抓錯誤訊息的翻譯：不抓，也不算作品想連線
  const get = window.fetch.bind(window);
  window.fetch = (u, o) => (/^\.\/[\w-]+\.json$|\/p5@[^/]+\/translations\//.test(String(u?.url ?? u)) ? Promise.reject(new Error("offline")) : get(u, o));

  // 作品用不到，也不給：不會被上面的規則擋住的連線方式
  for (const k of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "WebTransport", "open"]) {
    try {
      Object.defineProperty(window, k, { value: undefined, configurable: false });
    } catch {
      /* 這個瀏覽器本來就沒有 */
    }
  }

  // ---------- 拍下畫面 ----------
  const MAX = 1200;
  let wanted = 0;
  let drawn = 0;
  const shoot = (n) => {
    const all = [...document.querySelectorAll("canvas")].filter((c) => c.width && c.height && getComputedStyle(c).display !== "none");
    const k = Math.min(devicePixelRatio || 1, MAX / innerWidth, MAX / innerHeight);
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(innerWidth * k));
    out.height = Math.max(1, Math.round(innerHeight * k));
    const ctx = out.getContext("2d");
    for (const c of all) {
      const r = c.getBoundingClientRect();
      ctx.drawImage(c, r.x * k, r.y * k, r.width * k, r.height * k);
    }
    let url = "";
    try {
      url = out.toDataURL("image/webp", 0.85);
      if (!url.startsWith("data:image/webp")) url = out.toDataURL("image/png");
    } catch {
      /* 畫了別的網站的圖：拍不了 */
    }
    say("shot", { url, n });
  };
  /** 每畫完一格 */
  const after = () => {
    if (++drawn === 1) say("drawn");
    if (wanted) {
      const n = wanted;
      wanted = 0;
      shoot(n);
    }
  };

  // ---------- 開始 ----------
  const put = (text, name) => {
    const s = document.createElement("script");
    s.textContent = `${text}\n//# sourceURL=${name}`;
    document.head.append(s);
    s.remove();
  };
  const call = (name, ...a) => typeof window[name] === "function" && window[name](...a);
  /** 執行作品；用 const setup = () => {} 寫的不在 window 上，也要找得到 */
  const sketch = (code) => {
    put("\n".repeat(PAD) + code, "sketch.js");
    if (!ended) put(`for (const [k, f] of [["setup", () => setup], ["draw", () => draw]]) try { window[k] ??= f(); } catch {}`, "find.js");
    // 沒有 draw，或只畫一次的作品
    later(() => !ended && !drawn && after(), 500);
  };

  const p5 = ({ lib, code }) => {
    put(lib, "p5.js");
    window.p5.disableFriendlyErrors = true;
    window.p5.registerAddon((_p5, _fn, life) => {
      life.postdraw = after;
    });
    sketch(code);
    if (!ended && !window.p5.instance) new window.p5();
  };

  const three = ({ lib, code }) => {
    put(lib, "three.js");
    const T = window.THREE;
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 2000);
    camera.position.set(0, 0, 6);
    let renderer;
    try {
      renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    } catch {
      return stop("nogl");
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(innerWidth, innerHeight);
    document.body.append(renderer.domElement);
    const controls = new T.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    Object.assign(window, { scene, camera, renderer, controls });
    sketch(code);
    if (ended) return;
    Promise.resolve(call("setup")).then(() => {
      const start = time();
      const step = () => {
        call("draw", (time() - start) / 1000);
        if (ended) return;
        controls.update();
        renderer.render(scene, camera);
        after();
        window.requestAnimationFrame(step);
      };
      step();
    }, fail);
  };

  addEventListener("message", (e) => {
    if (e.source !== host || !e.data || e.data.banyan !== 1) return;
    const m = e.data;
    if (m.type === "start") {
      try {
        (m.engine === "three" ? three : p5)(m);
      } catch (err) {
        fail(err);
      }
    } else if (m.type === "pause") pause(!!m.on);
    else if (m.type === "set") put(m.code, "params.js");
    else if (m.type === "focus") window.focus();
    else if (m.type === "shot") {
      // 停著的時候畫面還在，直接拍；動的時候等下一格畫完，才不會拍到畫了一半的
      if (ended || !drawn) return say("shot", { url: "", n: m.n });
      wanted = m.n;
      const now = () => wanted === m.n && ((wanted = 0), shoot(m.n));
      if (paused) now();
      else later(now, 300);
    }
  });
  addEventListener("keydown", (e) => e.key === "Escape" && say("esc"), true);
  addEventListener("contextmenu", (e) => e.preventDefault());
  say("ready");
})();
