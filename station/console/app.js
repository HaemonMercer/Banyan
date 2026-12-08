/* Banyan Station 控制台（純 JS，不用建置）。
 * 每一頁是 PAGES 裡的一個函式：拿到內容區的元素，畫好就好；回傳的函式在離開這一頁時呼叫（停計時器）。
 * 從伺服器來的文字一律用 textContent（h() 的子節點是字串就建文字節點），不用 innerHTML 拼字串。 */
"use strict";

const TOKEN_KEY = "station.token";
const state = { token: localStorage.getItem(TOKEN_KEY) || "", me: null, hello: null, leave: null, overview: null };

/* ─── 小工具 ─── */

function h(tag, props, ...kids) {
  const el = tag.includes(":") ? document.createElementNS("http://www.w3.org/2000/svg", tag.split(":")[1]) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.setAttribute("class", v);
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "value" || k === "checked" || k === "selected" || k === "disabled") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}
const svgNS = "http://www.w3.org/2000/svg";
function icon(name) {
  const paths = {
    overview: "M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z",
    monitor: "M3 13h4l3-8 4 14 3-6h4",
    logs: "M5 4h14v16H5zM8 8h8M8 12h8M8 16h5",
    storage: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
    share: "M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z",
    files: "M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9zM14 3v6h6",
    users: "M16 19v-1a4 4 0 00-4-4H6a4 4 0 00-4 4v1M9 10a3 3 0 100-6 3 3 0 000 6zM22 19v-1a4 4 0 00-3-3.9M16 4.1a3 3 0 010 5.8",
    devices: "M4 5h16v10H4zM2 19h20M9 15v4M15 15v4",
    data: "M4 4h16v4H4zM4 10h16v4H4zM4 16h16v4H4z",
    snapshot: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 100-8 4 4 0 000 8z",
    backup: "M12 3v12M7 10l5 5 5-5M4 17v3h16v-3",
    tasks: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
    settings: "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-2.7 1.1V21a2 2 0 01-4 0v-.1a1.6 1.6 0 00-2.7-1.1l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.6 1.6 0 00-1.1-2.7H3a2 2 0 010-4h.1A1.6 1.6 0 004.6 9a1.6 1.6 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.6 1.6 0 002.7-1.1V3a2 2 0 014 0v.1a1.6 1.6 0 002.7 1.1l.1-.1a2 2 0 112.8 2.8l-.1.1a1.6 1.6 0 001.1 2.7H21a2 2 0 010 4h-.1a1.6 1.6 0 00-1.5 1.3z",
    account: "M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z",
    folder: "M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z",
    file: "M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9zM14 3v6h6",
    home: "M3 11l9-8 9 8M5 10v10h14V10",
    info: "M12 22a10 10 0 100-20 10 10 0 000 20zM12 16v-4M12 8h.01",
    warn: "M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0zM12 9v4M12 17h.01",
    error: "M12 22a10 10 0 100-20 10 10 0 000 20zM15 9l-6 6M9 9l6 6",
    menu: "M3 6h18M3 12h18M3 18h18",
    plus: "M12 5v14M5 12h14",
    up: "M12 19V5M5 12l7-7 7 7",
    down: "M12 5v14M19 12l-7 7-7-7",
    trash: "M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14",
    play: "M6 4l14 8-14 8z",
    refresh: "M21 12a9 9 0 11-3-6.7L21 8M21 3v5h-5",
    close: "M18 6L6 18M6 6l12 12",
    lock: "M5 11h14v10H5zM8 11V7a4 4 0 018 0v4",
    signout: "M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9",
  };
  const s = document.createElementNS(svgNS, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("fill", "none");
  s.setAttribute("stroke", "currentColor");
  s.setAttribute("stroke-width", "1.8");
  s.setAttribute("stroke-linecap", "round");
  s.setAttribute("stroke-linejoin", "round");
  s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(svgNS, "path");
  p.setAttribute("d", paths[name] || paths.info);
  s.append(p);
  return s;
}
function mark() {
  const s = document.createElementNS(svgNS, "svg");
  s.setAttribute("viewBox", "0 0 32 32");
  s.innerHTML = '<rect width="32" height="32" rx="8" fill="#1f5a40"/><path d="M16 6c-5 0-8 3.5-8 7.5 0 2.5 1.5 4.4 3.6 5.3L11 26h3l.7-6h2.6l.7 6h3l-.6-7.2c2.1-.9 3.6-2.8 3.6-5.3C24 9.5 21 6 16 6z" fill="#fff"/>';
  return s;
}

function bytes(n) {
  if (n === null || n === undefined) return "—";
  const u = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0;
  let v = Number(n);
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return i === 0 ? `${v} B` : `${v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`;
}
const num = (n) => Number(n || 0).toLocaleString("en-US");
function when(ms) {
  if (!ms) return "—";
  const d = Date.now() - ms;
  const f = Math.abs(d);
  const future = d < 0;
  let s;
  if (f < 45e3) s = "just now";
  else if (f < 90 * 60e3) s = `${Math.round(f / 60e3)} min`;
  else if (f < 36 * 3600e3) s = `${Math.round(f / 3600e3)} h`;
  else if (f < 30 * 86400e3) s = `${Math.round(f / 86400e3)} d`;
  else return new Date(ms).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
  return s === "just now" ? s : future ? `in ${s}` : `${s} ago`;
}
const stamp = (ms) => (ms ? new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "—");
function duration(sec) {
  const d = Math.floor(sec / 86400), hh = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${hh}h` : hh ? `${hh}h ${m}m` : `${m}m`;
}

let toastTimer = 0;
function toast(msg, err) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.className = "show" + (err ? " err" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ""), err ? 5000 : 2600);
}

class ApiError extends Error {
  constructor(msg, status) { super(msg); this.status = status; }
}
async function api(path, opts = {}) {
  const headers = {};
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  let body = opts.body;
  if (body !== undefined && !(body instanceof Blob) && typeof body !== "string") {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }
  const res = await fetch(`/api/v1${path}`, { method: opts.method || (body !== undefined ? "POST" : "GET"), headers, body });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.token && !opts.noLogout) {
    signedOut();
    throw new ApiError("Signed out", 401);
  }
  if (!res.ok) throw new ApiError(data.error || `Error ${res.status}`, res.status);
  return data;
}
/** 按鈕的動作：失敗顯示訊息 */
async function act(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    return r;
  } catch (e) {
    if (e.status !== 401) toast(e.message, true);
    return undefined;
  }
}

/* ─── 對話框 ─── */

function dialog({ title, body, ok = "Save", danger = false, wide = false, cancel = "Cancel", onOk }) {
  return new Promise((resolve) => {
    const err = h("span", { class: "dialog-err" });
    const okBtn = h("button", { class: `btn primary${danger ? " danger" : ""}`, type: "submit" }, ok);
    const prev = document.activeElement;
    const close = (v) => {
      scrim.remove();
      window.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); close(undefined); }
    };
    const form = h("form", {
      class: `dialog${wide ? " wide" : ""}`,
      role: "dialog",
      "aria-modal": "true",
      onsubmit: async (e) => {
        e.preventDefault();
        err.textContent = "";
        okBtn.disabled = true;
        try {
          const v = onOk ? await onOk() : true;
          if (v !== false) close(v === undefined ? true : v);
        } catch (x) {
          err.textContent = x.message;
        } finally {
          okBtn.disabled = false;
        }
      },
    },
      h("div", { class: "dialog-head" }, h("h2", {}, title)),
      h("div", { class: "dialog-body" }, body),
      h("div", { class: "dialog-foot" }, err, cancel ? h("button", { class: "btn", type: "button", onclick: () => close(undefined) }, cancel) : null, ok ? okBtn : null));
    const scrim = h("div", { class: "scrim", onmousedown: (e) => { if (e.target === scrim) close(undefined); } }, form);
    document.body.append(scrim);
    window.addEventListener("keydown", onKey, true);
    (form.querySelector("input:not([type=checkbox]), select, textarea") || okBtn).focus();
  });
}
const confirmBox = (title, text, ok = "Delete", danger = true) => dialog({ title, body: h("p", { style: { margin: 0 } }, text), ok, danger });

function field(label, input, hint) {
  return h("label", { class: "field" }, h("span", {}, label), input, hint ? h("span", { class: "hint" }, hint) : null);
}
const input = (props = {}) => h("input", { class: "input", ...props });
function select(options, value, props = {}) {
  return h("select", { class: "input", ...props }, options.map(([v, label]) => h("option", { value: v, selected: v === value }, label)));
}
function toggle(checked, onchange) {
  const i = h("input", { type: "checkbox", checked, onchange: () => onchange(i.checked) });
  return h("label", { class: "toggle", title: checked ? "On" : "Off" }, i, h("i"));
}
function table(cols, rows, { empty = "Nothing here yet", onRow } = {}) {
  if (!rows.length) return h("div", { class: "empty" }, empty);
  return h("div", { class: "tbl-wrap" },
    h("table", { class: "tbl" },
      h("thead", {}, h("tr", {}, cols.map((c) => h("th", { class: c.cls }, c.label)))),
      h("tbody", {}, rows.map((r) => h("tr", { class: onRow ? "click" : null, onclick: onRow ? (e) => { if (!e.target.closest("button, a, input, select, label")) onRow(r); } : null },
        cols.map((c) => h("td", { class: c.cls }, c.render(r))))))));
}
const pill = (text, kind) => h("span", { class: `pill ${kind || ""}` }, text);
const statusPill = (s) => ({ ok: pill("OK", "ok"), failed: pill("Failed", "err"), partial: pill("Partly failed", "warn"), running: pill("Running", "info"), interrupted: pill("Interrupted", "warn") })[s] || pill(s || "Never run");
function usageBar(used, total) {
  const pct = total ? Math.min(100, (used / total) * 100) : 0;
  return h("div", { class: `bar ${pct >= 95 ? "err" : pct >= 85 ? "warn" : ""}`, role: "progressbar", "aria-valuenow": Math.round(pct), "aria-valuemin": 0, "aria-valuemax": 100 }, h("i", { style: { width: `${pct}%` } }));
}
function card(title, actions, ...body) {
  return h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, title), h("div", { class: "row right" }, actions)), ...body);
}

/* ─── 圖表（單一數列的折線，十字線＋提示） ─── */

function lineChart(points, { max, fmt, label }) {
  const W = 600, H = 140, P = { l: 40, r: 6, t: 8, b: 18 };
  const wrap = h("div", { class: "chart" });
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  wrap.append(svg);
  if (points.length < 2) {
    wrap.append(h("div", { class: "empty" }, "Collecting data…"));
    svg.style.display = "none";
    return wrap;
  }
  const t0 = points[0].at, t1 = points[points.length - 1].at;
  const top = max || Math.max(1, ...points.map((p) => p.v)) * 1.15;
  const x = (t) => P.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - P.l - P.r);
  const y = (v) => P.t + (1 - v / top) * (H - P.t - P.b);
  const el = (tag, attrs) => {
    const e = document.createElementNS(svgNS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    svg.append(e);
    return e;
  };
  for (const f of [0, 0.5, 1]) {
    el("line", { class: "gridline", x1: P.l, x2: W - P.r, y1: y(top * f), y2: y(top * f), "vector-effect": "non-scaling-stroke" });
    const t = el("text", { class: "axis", x: P.l - 6, y: y(top * f) + 3, "text-anchor": "end" });
    t.textContent = fmt(top * f, true);
  }
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  el("path", { class: "area", d: `${line}L${x(t1)},${y(0)}L${x(t0)},${y(0)}Z` });
  el("path", { class: "line", d: line, "vector-effect": "non-scaling-stroke" });
  const ago = el("text", { class: "axis", x: P.l, y: H - 4 });
  ago.textContent = `${Math.round((t1 - t0) / 60000)} min ago`;
  const nowT = el("text", { class: "axis", x: W - P.r, y: H - 4, "text-anchor": "end" });
  nowT.textContent = "now";
  const hair = el("line", { class: "hair", y1: P.t, y2: H - P.b, visibility: "hidden", "vector-effect": "non-scaling-stroke" });
  const tip = h("div", { class: "tip hidden" });
  wrap.append(tip);
  const show = (clientX) => {
    const r = svg.getBoundingClientRect();
    const sx = ((clientX - r.left) / r.width) * W;
    const t = t0 + ((sx - P.l) / (W - P.l - P.r)) * (t1 - t0);
    let best = points[0];
    for (const p of points) if (Math.abs(p.at - t) < Math.abs(best.at - t)) best = p;
    const px = x(best.at);
    hair.setAttribute("x1", px);
    hair.setAttribute("x2", px);
    hair.setAttribute("visibility", "visible");
    tip.replaceChildren(h("b", {}, fmt(best.v)), h("span", { class: "muted" }, new Date(best.at).toLocaleTimeString("en-US", { hour12: false })));
    tip.classList.remove("hidden");
    const left = (px / W) * r.width;
    tip.style.left = `${Math.min(Math.max(0, left - tip.offsetWidth / 2), r.width - tip.offsetWidth)}px`;
    tip.style.top = `-6px`;
  };
  svg.addEventListener("pointermove", (e) => show(e.clientX));
  svg.addEventListener("pointerleave", () => { hair.setAttribute("visibility", "hidden"); tip.classList.add("hidden"); });
  return wrap;
}

/* ─── 登入、設定精靈 ─── */

function saveToken(t) {
  state.token = t;
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
}
function signedOut() {
  saveToken("");
  state.me = null;
  toast("You were signed out. Sign in again.", true);
  boot();
}

function authScreen(title, sub, fields, submit, foot) {
  const err = h("p", { class: "small", style: { color: "var(--err)", minHeight: "18px", margin: 0 } });
  const btn = h("button", { class: "btn primary", type: "submit", style: { justifyContent: "center", height: "34px" } }, submit.label);
  const form = h("form", {
    class: "form",
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = "";
      btn.disabled = true;
      try { await submit.run(); } catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
    },
  }, fields, err, btn);
  const app = document.getElementById("app");
  app.replaceChildren(h("div", { class: "auth" }, h("div", { class: "card" },
    h("div", { class: "brand" }, mark(), h("div", {}, h("b", {}, title), h("span", {}, sub))), form, foot)));
  form.querySelector("input")?.focus();
}

function loginScreen() {
  const user = input({ autocomplete: "username", name: "username" });
  const pw = input({ type: "password", autocomplete: "current-password", name: "password" });
  const notice = state.hello?.notice;
  authScreen(state.hello?.name || "Banyan Station", "Sign in to the console", [field("Username", user), field("Password", pw)], {
    label: "Sign in",
    run: async () => {
      const r = await api("/login", { body: { user: user.value, password: pw.value, device: "console", label: "Console" }, noLogout: true });
      saveToken(r.token);
      await boot();
    },
  }, notice ? h("p", { class: "small muted", style: { marginBottom: 0 } }, notice) : null);
}

function setupScreen() {
  const name = input({ placeholder: state.hello?.name || "" });
  const user = input({ value: "admin", autocomplete: "username" });
  const pw = input({ type: "password", autocomplete: "new-password" });
  const pw2 = input({ type: "password", autocomplete: "new-password" });
  authScreen("Welcome to Banyan Station", "Create the first administrator", [
    h("p", { class: "muted", style: { margin: 0 } }, "This is a new Station. Name it and create the administrator account. You can add more users and disks afterwards."),
    field("Station name", name, "Shown in Banyan and on this console"),
    field("Administrator username", user),
    field("Password", pw, "At least 8 characters"),
    field("Repeat the password", pw2),
  ], {
    label: "Create and sign in",
    run: async () => {
      if (pw.value !== pw2.value) throw new Error("The passwords don't match");
      const r = await api("/setup", { body: { user: user.value.trim(), password: pw.value, server_name: name.value }, noLogout: true });
      saveToken(r.token);
      location.hash = "#/overview";
      await boot();
    },
  });
}

/* ─── 外框 ─── */

const NAV = [
  { group: "System", admin: true, items: [["overview", "Overview", "overview"], ["monitor", "Resource Monitor", "monitor"], ["logs", "Log Center", "logs"]] },
  { group: "Storage", items: [["storage", "Storage Manager", "storage", true], ["shares", "Shared Folders", "share", true], ["files", "File Station", "files"]] },
  { group: "People", admin: true, items: [["users", "Users & Groups", "users"], ["devices", "Devices & Sessions", "devices"]] },
  { group: "Banyan data", admin: true, items: [["data", "Sync Data", "data"], ["snapshots", "Snapshots", "snapshot"], ["backup", "Backup & Restore", "backup"], ["tasks", "Task Scheduler", "tasks"]] },
  { group: "", items: [["settings", "Settings", "settings", true], ["account", "My Account", "account"]] },
];
const TITLES = Object.fromEntries(NAV.flatMap((g) => g.items.map(([id, label]) => [id, label])));

function currentPage() {
  const id = (location.hash.match(/^#\/([a-z]+)/) || [])[1];
  // 一般使用者只有 File Station 與自己的帳號
  const allowed = (p) => state.me?.admin || p === "files" || p === "account";
  if (id && PAGES[id] && allowed(id)) return id;
  return state.me?.admin ? "overview" : "files";
}

let shellEls = null;
function shell() {
  const navEl = h("nav", { class: "nav", "aria-label": "Console" });
  const title = h("h1", { style: { fontSize: "16px" } });
  const content = h("main", { class: "content", id: "content" });
  const root = h("div", { class: "shell" },
    h("aside", { class: "side" },
      h("div", { class: "brand" }, mark(), h("div", {}, h("b", {}, "Banyan Station"), h("span", { title: state.me.server }, state.me.server))),
      navEl,
      h("div", { class: "side-foot" }, `Signed in as ${state.me.user}`)),
    h("div", { class: "main" },
      h("header", { class: "top" },
        h("button", { class: "btn ghost icon-btn menu-btn", "aria-label": "Menu", onclick: () => root.classList.toggle("nav-open") }, icon("menu")),
        title,
        h("div", { class: "row right" },
          h("a", { class: "btn ghost small", href: "/", target: "_blank", title: "The address Banyan apps use" }, location.host),
          h("button", { class: "btn ghost small", onclick: signOut }, icon("signout"), "Sign out"))),
      content));
  document.getElementById("app").replaceChildren(root);
  shellEls = { root, navEl, title, content };
}

function drawNav(page) {
  const alerts = state.overview?.notifications?.filter((n) => n.level !== "info").length || 0;
  shellEls.navEl.replaceChildren(...NAV.filter((g) => !g.admin || state.me.admin).flatMap((g) => [
    g.group ? h("div", { class: "nav-group" }, g.group) : null,
    ...g.items.filter((i) => !i[3] || state.me.admin).map(([id, label, ic]) =>
      h("a", { href: `#/${id}`, class: id === page ? "on" : null, "aria-current": id === page ? "page" : null, onclick: () => shellEls.root.classList.remove("nav-open") },
        icon(ic), label, id === "overview" && alerts ? h("span", { class: "count" }, alerts) : null)),
  ].filter(Boolean)));
}

async function route() {
  if (!state.me) return;
  if (!shellEls || !document.body.contains(shellEls.root)) shell();
  const page = currentPage();
  if (state.leave) { try { state.leave(); } catch { /* 略過 */ } state.leave = null; }
  // 換頁時關掉上一頁開的抽屜
  document.querySelectorAll(".drawer").forEach((d) => d.dispatchEvent(new Event("close")));
  drawNav(page);
  shellEls.title.textContent = TITLES[page] || "";
  document.title = `${TITLES[page]} · ${state.me.server}`;
  const el = h("div", { class: "page" });
  shellEls.content.replaceChildren(el);
  shellEls.content.scrollTop = 0;
  try {
    const leave = await PAGES[page](el);
    if (typeof leave === "function") state.leave = leave;
  } catch (e) {
    if (e.status !== 401) el.replaceChildren(h("div", { class: "note error" }, icon("error"), h("div", {}, h("b", {}, "This page couldn't load. "), e.message)));
  }
}

async function signOut() {
  await api("/login", { method: "DELETE" }).catch(() => {});
  saveToken("");
  state.me = null;
  shellEls = null;
  boot();
}

async function boot() {
  try {
    state.hello = await fetch("/api/v1/hello").then((r) => r.json());
  } catch {
    document.getElementById("app").replaceChildren(h("div", { class: "auth" }, h("div", { class: "card" }, h("h2", {}, "Can't reach the Station"), h("p", { class: "muted" }, "Check that it's running, then reload."))));
    return;
  }
  if (state.hello.setup) return setupScreen();
  if (!state.token) return loginScreen();
  try {
    state.me = await api("/me", { noLogout: true });
  } catch {
    saveToken("");
    return loginScreen();
  }
  if (state.me.admin) state.overview = await api("/admin/overview").catch(() => null);
  shellEls = null;
  route();
}

window.addEventListener("hashchange", route);

/* ─── 頁面 ─── */

const PAGES = {};
let userCache = null;
async function userNames() {
  userCache = userCache || (await api("/admin/users")).users.map((u) => u.name);
  return userCache;
}

/* Overview */
PAGES.overview = async (el) => {
  const o = await api("/admin/overview");
  state.overview = o;
  drawNav("overview");
  const sys = o.system || {};
  const now = o.now || {};
  const memPct = now.mem_total ? (now.mem_used / now.mem_total) * 100 : 0;
  const levelIcon = { error: "error", warn: "warn", info: "info" };
  const failed = o.tasks.filter((t) => ["failed", "partial"].includes(t.last_status)).length;
  append(el, [
    h("div", { class: "page-head" },
      h("div", {}, h("h1", {}, o.name), h("p", {}, `Banyan Station ${o.version} · ${sys.os || ""} · up ${duration(sys.uptime || 0)}`))),
    o.notifications.length
      ? h("section", { class: "card" }, h("h2", {}, "Needs attention"), h("div", {}, o.notifications.map((n) =>
        h("div", { class: `note ${n.level}` }, icon(levelIcon[n.level]), h("div", { class: "grow" }, n.text), n.page ? h("a", { href: `#/${n.page}`, class: "small" }, "Open") : null))))
      : h("div", { class: "note info" }, icon("info"), h("div", {}, "Everything looks healthy.")),
    h("div", { class: "grid c4" },
      [["Users", o.counts.users, "users"], ["Signed-in devices", o.counts.devices, "devices"], ["Notes & records", o.counts.records, "data"], ["Snapshots", o.counts.snapshots, "snapshots"]].map(([l, v, p]) =>
        h("a", { class: "card tile", href: `#/${p}`, style: { textDecoration: "none", color: "inherit" } }, h("span", { class: "v" }, num(v)), h("span", { class: "l" }, l)))),
    h("div", { class: "grid c2" },
      card("System health", h("a", { href: "#/monitor", class: "small" }, "Resource Monitor"),
        h("div", { class: "form" },
          meter("CPU", now.cpu, 100, `${(now.cpu ?? 0).toFixed(0)}% · ${sys.cpus} cores`),
          meter("Memory", memPct, 100, `${bytes(now.mem_used)} of ${bytes(now.mem_total)}`),
          h("dl", { class: "kv small", style: { margin: 0 } },
            h("dt", {}, "Host"), h("dd", {}, sys.hostname || "—"),
            h("dt", {}, "Processor"), h("dd", {}, sys.cpu_brand || sys.arch || "—"),
            h("dt", {}, "Station started"), h("dd", {}, when(o.started)),
            h("dt", {}, "Data folder"), h("dd", { class: "mono" }, o.data_dir)))),
      card("Storage", h("a", { href: "#/storage", class: "small" }, "Storage Manager"),
        h("div", { class: "form" }, o.volumes.map((v) => volumeRow(v))))),
    h("div", { class: "grid c2" },
      card("Tasks", h("a", { href: "#/tasks", class: "small" }, "Task Scheduler"),
        failed ? h("p", { class: "small", style: { color: "var(--err)", margin: 0 } }, `${failed} task(s) failed last time`) : null,
        table([
          { label: "Task", render: (t) => t.name },
          { label: "Last run", render: (t) => h("span", { class: "row" }, statusPill(t.last_status), h("span", { class: "muted small" }, when(t.last_run))) },
          { label: "Next", cls: "hide-narrow", render: (t) => h("span", { class: "muted small" }, t.enabled ? (t.next_run ? when(t.next_run) : t.trigger.type === "change" ? "On change" : "Manual") : "Off") },
        ], o.tasks)),
      card("Online now", h("a", { href: "#/devices", class: "small" }, "Devices"),
        table([
          { label: "Device", render: (p) => h("span", { class: "row" }, h("span", { class: "dot ok" }), p.name || p.device) },
          { label: "User", render: (p) => p.user },
          { label: "Since", render: (p) => when(p.since) },
        ], o.online, { empty: "No Banyan apps are connected right now" }))),
    card("Recent activity", h("a", { href: "#/logs", class: "small" }, "Log Center"), logTable(o.recent)),
  ]);
};
function meter(label, value, max, text) {
  return h("div", {}, h("div", { class: "row small", style: { marginBottom: "4px" } }, h("b", {}, label), h("span", { class: "muted right" }, text)), usageBar(value || 0, max));
}
function volumeRow(v) {
  if (!v.online) return h("div", { class: "note error" }, icon("error"), h("div", {}, h("b", {}, v.name), ` is offline — ${v.path}`));
  const used = (v.total || 0) - (v.free || 0);
  return h("div", {}, h("div", { class: "row small", style: { marginBottom: "4px" } }, h("b", {}, v.name), h("span", { class: "muted ellipsis grow", title: v.path }, v.path), h("span", { class: "muted", style: { flex: "none" } }, `${bytes(v.free)} free of ${bytes(v.total)}`)), usageBar(used, v.total));
}
function logTable(rows) {
  const lv = { info: "", warn: "warn", error: "err" };
  return table([
    { label: "Time", render: (l) => h("span", { class: "muted small", title: new Date(l.at).toLocaleString() }, stamp(l.at)) },
    { label: "Level", render: (l) => pill(l.level, lv[l.level]) },
    { label: "Area", cls: "hide-narrow", render: (l) => l.category },
    { label: "User", cls: "hide-narrow", render: (l) => l.user || "—" },
    { label: "Message", render: (l) => l.message },
  ], rows, { empty: "No log entries" });
}

/* Resource Monitor */
PAGES.monitor = async (el) => {
  const box = h("div", { class: "grid c2" });
  const info = h("div");
  append(el, [h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Resource Monitor"), h("p", {}, "Live, sampled every 5 seconds. The last hour is kept in memory."))), info, box]);
  const draw = async () => {
    const m = await api("/admin/monitor");
    const s = m.samples;
    const last = s[s.length - 1] || {};
    const pts = (k, f = (x) => x) => s.map((x) => ({ at: x.at, v: f(x[k] || 0) }));
    const rate = (v, axis) => (axis ? bytes(v) : `${bytes(v)}/s`);
    const charts = [
      ["CPU", `${(last.cpu ?? 0).toFixed(0)}%`, pts("cpu"), { max: 100, fmt: (v) => `${v.toFixed(0)}%` }],
      ["Memory", bytes(last.mem_used), pts("mem_used"), { max: last.mem_total, fmt: (v) => bytes(v) }],
      ["Network in", rate(last.rx || 0), pts("rx"), { fmt: rate }],
      ["Network out", rate(last.tx || 0), pts("tx"), { fmt: rate }],
      ["Requests per 5 s", num(last.requests), pts("requests"), { fmt: (v) => v.toFixed(0) }],
      ["Station memory", bytes(last.rss), pts("rss"), { fmt: (v) => bytes(v) }],
    ];
    box.replaceChildren(...charts.map(([t, now, p, o]) => h("section", { class: "card" }, h("div", { class: "chart-head" }, h("h2", {}, t), h("span", { class: "now" }, now)), lineChart(p, { ...o, label: `${t} over the last hour` }))));
    info.replaceChildren(h("div", { class: "grid c4" },
      [["Load (1 min)", (last.load ?? 0).toFixed(2)], ["Live connections", num(m.online)], ["Processor cores", m.system.cpus], ["Uptime", duration(m.system.uptime)]].map(([l, v]) =>
        h("div", { class: "card tile" }, h("span", { class: "v" }, v), h("span", { class: "l" }, l)))));
  };
  await draw();
  const t = setInterval(() => draw().catch(() => {}), 5000);
  return () => clearInterval(t);
};

/* Log Center */
PAGES.logs = async (el) => {
  const level = select([["", "All levels"], ["info", "Info"], ["warn", "Warnings"], ["error", "Errors"]], "");
  const cat = select([["", "All areas"], ["auth", "Sign-in"], ["admin", "Administration"], ["task", "Tasks"], ["files", "Files"], ["system", "System"]], "");
  const q = input({ placeholder: "Search", type: "search" });
  const list = h("div");
  let rows = [];
  const more = h("button", { class: "btn", onclick: () => load(true) }, "Load more");
  const load = async (next) => {
    const before = next && rows.length ? rows[rows.length - 1].id : "";
    const r = await api(`/admin/logs?level=${level.value}&category=${cat.value}&q=${encodeURIComponent(q.value)}&limit=100${before ? `&before=${before}` : ""}`);
    rows = next ? rows.concat(r.logs) : r.logs;
    list.replaceChildren(logTable(rows));
    more.classList.toggle("hidden", r.logs.length < 100);
  };
  for (const c of [level, cat]) c.addEventListener("change", () => load());
  let qt = 0;
  q.addEventListener("input", () => { clearTimeout(qt); qt = setTimeout(() => load(), 250); });
  append(el, [
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Log Center"), h("p", {}, "Sign-ins, administration, tasks and file changes."))),
    h("div", { class: "row wrap" }, level, cat, q),
    h("section", { class: "card flush" }, list),
    h("div", { class: "row" }, more),
  ]);
  await load();
};

/* Storage Manager */
PAGES.storage = async (el) => {
  const { volumes } = await api("/admin/volumes");
  const add = () => {
    const name = input({ placeholder: "volume2" });
    const path = input({ placeholder: "/Volumes/Disk2/station" });
    const desc = input();
    return dialog({
      title: "Add a volume",
      body: h("div", { class: "form" },
        h("p", { class: "muted", style: { margin: 0 } }, "A volume is a folder on a disk. Shared folders live on volumes; their free space is the disk's free space."),
        field("Name", name), field("Folder", path, "Full path on this computer. It's created if missing."), field("Description", desc)),
      ok: "Add",
      onOk: () => api("/admin/volumes", { body: { name: name.value.trim(), path: path.value.trim(), description: desc.value } }),
    }).then((ok) => ok && route());
  };
  append(el, [
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Storage Manager"), h("p", {}, "Disks and folders that hold shared folders, home folders and backups.")),
      h("button", { class: "btn primary right", onclick: add }, icon("plus"), "Add volume")),
    h("div", { class: "grid c2" }, volumes.map((v) => {
      const used = (v.total || 0) - (v.free || 0);
      return h("section", { class: "card" },
        h("div", { class: "card-head" }, h("span", { class: `dot ${v.online ? "ok" : "err"}` }), h("h2", {}, v.name), pill(v.online ? "Healthy" : "Offline", v.online ? "ok" : "err"),
          h("button", { class: "btn ghost small right danger", onclick: async () => {
            if (await confirmBox(`Remove ${v.name}?`, "Only the volume entry is removed; no files are deleted. Shared folders must be moved or removed first.", "Remove")) await act(() => api(`/admin/volumes/${encodeURIComponent(v.name)}`, { method: "DELETE" }), "Volume removed").then(route);
          } }, "Remove")),
        h("p", { class: "mono muted", style: { margin: "8px 0" } }, v.path),
        v.online ? h("div", {}, usageBar(used, v.total), h("div", { class: "row small muted", style: { marginTop: "6px" } }, `${bytes(used)} used`, h("span", { class: "right" }, `${bytes(v.free)} free of ${bytes(v.total)}`))) : h("p", { class: "small", style: { color: "var(--err)" } }, "The folder isn't there. Is the disk connected?"),
        h("dl", { class: "kv small", style: { margin: "12px 0 0" } }, h("dt", {}, "File system"), h("dd", { class: "mono" }, v.mount || "—"), h("dt", {}, "Description"), h("dd", {}, v.description || "—"), h("dt", {}, "Added"), h("dd", {}, stamp(v.created_at))));
    })),
  ]);
};

/* Shared Folders */
PAGES.shares = async (el) => {
  const [{ shares }, { volumes }, { users }, { groups }] = await Promise.all([api("/admin/shares"), api("/admin/volumes"), api("/admin/users"), api("/admin/groups")]);
  const sizes = h("button", { class: "btn", onclick: async () => {
    sizes.disabled = true;
    sizes.textContent = "Measuring…";
    const r = await act(() => api("/admin/shares?size=1"));
    if (r) draw(r.shares);
    sizes.textContent = "Measure sizes";
    sizes.disabled = false;
  } }, "Measure sizes");
  const box = h("section", { class: "card flush" });
  const draw = (list) => box.replaceChildren(table([
    { label: "Name", render: (s) => h("div", {}, h("b", {}, s.name), h("div", { class: "small muted" }, s.description)) },
    { label: "Volume", render: (s) => s.volume },
    { label: "Type", cls: "hide-narrow", render: (s) => pill({ homes: "Home folders", backup: "Backups", files: "Files" }[s.kind] || s.kind) },
    { label: "Size", cls: "num", render: (s) => (s.size === null || s.size === undefined ? "—" : `${bytes(s.size)}${s.complete === false ? "+" : ""}`) },
    { label: "Access", cls: "hide-narrow", render: (s) => (s.kind === "homes" ? h("span", { class: "muted small" }, "Each user: own folder") : aclSummary(s.acl)) },
    { label: "", cls: "actions", render: (s) => [
      h("button", { class: "btn small", onclick: () => edit(s) }, "Edit"),
      s.kind !== "homes" ? h("button", { class: "btn small ghost danger", onclick: async () => {
        if (await confirmBox(`Remove ${s.name}?`, "The shared folder is removed from Station, but its files stay on the disk.", "Remove")) await act(() => api(`/admin/shares/${encodeURIComponent(s.name)}`, { method: "DELETE" }), "Shared folder removed").then(route);
      } }, "Remove") : null,
    ] },
  ], list, { onRow: (s) => edit(s) }));
  const permEditor = (acl) => {
    const rows = [...users.map((u) => [`u:${u.name}`, u.name, "User"]), ...groups.map((g) => [`g:${g.name}`, g.name, "Group"])];
    const sel = {};
    const t = table([
      { label: "Name", render: ([, n]) => n },
      { label: "Type", render: ([, , t]) => h("span", { class: "muted" }, t) },
      { label: "Permission", render: ([k]) => (sel[k] = select([["", "—"], ["rw", "Read & write"], ["ro", "Read only"], ["na", "No access"]], acl[k] || "")) },
    ], rows, { empty: "No users or groups" });
    t.classList.add("perm-tbl");
    return { el: t, value: () => Object.fromEntries(Object.entries(sel).filter(([, s]) => s.value).map(([k, s]) => [k, s.value])) };
  };
  const edit = (s) => {
    const desc = input({ value: s.description });
    const recycle = h("input", { type: "checkbox", checked: s.recycle });
    const perms = s.kind === "homes" ? null : permEditor(s.acl || {});
    return dialog({
      title: `Edit ${s.name}`,
      wide: true,
      body: h("div", { class: "form" }, field("Description", desc), h("label", { class: "check" }, recycle, "Recycle bin: deleted files go to #recycle first"),
        h("p", { class: "small muted", style: { margin: 0 } }, "Location: ", h("span", { class: "mono" }, s.path)),
        perms ? h("div", {}, h("h3", { style: { marginBottom: "6px" } }, "Permissions"), h("p", { class: "small muted", style: { marginTop: 0 } }, "Administrators can always open every shared folder. “No access” wins over any group permission."), perms.el) : null),
      onOk: () => api(`/admin/shares/${encodeURIComponent(s.name)}`, { method: "PATCH", body: { description: desc.value, recycle: recycle.checked, ...(perms ? { acl: perms.value() } : {}) } }),
    }).then((ok) => ok && (toast("Saved"), route()));
  };
  const add = () => {
    const name = input();
    const vol = select(volumes.map((v) => [v.name, `${v.name} — ${bytes(v.free)} free`]), volumes[0]?.name);
    const desc = input();
    const recycle = h("input", { type: "checkbox", checked: true });
    const perms = permEditor({});
    return dialog({
      title: "Create a shared folder",
      wide: true,
      body: h("div", { class: "form" }, h("div", { class: "form-2" }, field("Name", name), field("Volume", vol)), field("Description", desc), h("label", { class: "check" }, recycle, "Recycle bin"), h("h3", {}, "Permissions"), perms.el),
      ok: "Create",
      onOk: () => api("/admin/shares", { body: { name: name.value.trim(), volume: vol.value, description: desc.value, recycle: recycle.checked, acl: perms.value() } }),
    }).then((ok) => ok && (toast("Shared folder created"), route()));
  };
  append(el, [
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Shared Folders"), h("p", {}, "Folders people can open in File Station. “homes” holds each user's Banyan data.")),
      h("div", { class: "row right" }, sizes, h("button", { class: "btn primary", onclick: add }, icon("plus"), "Create"))),
    box,
  ]);
  draw(shares);
};
function aclSummary(acl) {
  const e = Object.entries(acl || {});
  if (!e.length) return h("span", { class: "muted small" }, "Administrators only");
  const label = { rw: "RW", ro: "RO", na: "No" };
  return h("span", { class: "row wrap" }, e.map(([k, v]) => pill(`${k.slice(2)}${k.startsWith("g:") ? " (group)" : ""}: ${label[v]}`, v === "na" ? "err" : v === "rw" ? "ok" : "")));
}

/* File Station */
PAGES.files = async (el) => {
  const { shares } = await api("/fs/shares");
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  let share = shares.find((s) => s.name === params.get("share"))?.name || shares[0]?.name;
  let path = params.get("path") || "";
  let sel = new Set();
  const side = h("nav", { class: "card fs-shares", style: { padding: "8px" } });
  const crumbs = h("div", { class: "crumbs" });
  const listBox = h("div");
  const fileInput = h("input", { type: "file", multiple: true, class: "hidden", onchange: () => upload([...fileInput.files]) });
  const delBtn = h("button", { class: "btn danger", disabled: true, onclick: () => remove([...sel]) }, icon("trash"), "Delete");
  const progress = h("div", { class: "small muted" });
  const info = () => shares.find((s) => s.name === share);
  const writable = () => info()?.perm === "rw";
  const go = (s, p) => {
    share = s;
    path = p;
    history.replaceState(null, "", `#/files?share=${encodeURIComponent(s)}&path=${encodeURIComponent(p)}`);
    load();
  };
  const join = (a, b) => (a ? `${a}/${b}` : b);
  const load = async () => {
    sel = new Set();
    delBtn.disabled = true;
    side.replaceChildren(...shares.map((s) => h("a", { class: s.name === share ? "on" : null, onclick: () => go(s.name, ""), title: s.description || "" }, icon(s.kind === "home" ? "home" : "folder"), h("span", { class: "grow ellipsis" }, s.title), s.perm === "ro" ? pill("RO") : null)));
    const parts = path ? path.split("/") : [];
    crumbs.replaceChildren(h("button", { onclick: () => go(share, "") }, info()?.title || share), ...parts.flatMap((p, i) => [h("span", { class: "muted" }, "/"), h("button", { onclick: () => go(share, parts.slice(0, i + 1).join("/")) }, p)]));
    for (const b of [newBtn, upBtn]) b.disabled = !writable();
    let r;
    try {
      r = await api(`/fs/list?share=${encodeURIComponent(share)}&path=${encodeURIComponent(path)}`);
    } catch (e) {
      listBox.replaceChildren(h("div", { class: "empty" }, e.message));
      return;
    }
    const check = (e) => h("input", { type: "checkbox", "aria-label": `Select ${e.name}`, onchange: (ev) => { ev.target.checked ? sel.add(e.name) : sel.delete(e.name); delBtn.disabled = !sel.size || !writable(); } });
    listBox.replaceChildren(table([
      { label: "", render: check },
      { label: "Name", render: (e) => h("span", { class: "fname" }, h("span", { class: e.dir ? "folder" : "muted" }, icon(e.dir ? "folder" : "file")), e.name) },
      { label: "Size", cls: "num hide-narrow", render: (e) => (e.dir ? "" : bytes(e.size)) },
      { label: "Modified", cls: "hide-narrow", render: (e) => h("span", { class: "muted small" }, stamp(e.mtime)) },
      { label: "", cls: "actions", render: (e) => [
        !e.dir ? h("button", { class: "btn small ghost", onclick: () => download(e) }, "Download") : null,
        writable() ? h("button", { class: "btn small ghost", onclick: () => renameItem(e) }, "Rename") : null,
      ] },
    ], r.entries, { empty: path ? "This folder is empty" : "Nothing here yet. Upload files or create a folder.", onRow: (e) => (e.dir ? go(share, join(path, e.name)) : download(e)) }));
  };
  const download = async (e) => {
    const r = await act(() => api("/fs/link", { body: { share, path: join(path, e.name) } }));
    if (r) location.href = r.url;
  };
  const renameItem = async (e) => {
    const name = input({ value: e.name });
    const ok = await dialog({ title: `Rename ${e.name}`, body: field("New name, or a path to move it", name), ok: "Rename", onOk: () => {
      const to = name.value.trim();
      return api("/fs/move", { body: { share, from: join(path, e.name), to: to.includes("/") ? to.replace(/^\/+/, "") : join(path, to) } });
    } });
    if (ok) load();
  };
  const remove = async (names) => {
    const toRecycle = info()?.kind === "home" || path.split("/")[0] !== "#recycle";
    if (!(await confirmBox(`Delete ${names.length} item(s)?`, toRecycle ? "They'll go to this shared folder's #recycle bin, if it has one." : "They'll be deleted for good."))) return;
    await act(() => api("/fs/delete", { body: { share, paths: names.map((n) => join(path, n)) } }), "Deleted");
    load();
  };
  const upload = async (list) => {
    if (!writable() || !list.length) return;
    for (const [i, f] of list.entries()) {
      await new Promise((resolve) => {
        const x = new XMLHttpRequest();
        x.open("PUT", `/api/v1/fs/upload?share=${encodeURIComponent(share)}&path=${encodeURIComponent(path)}&name=${encodeURIComponent(f.name)}`);
        x.setRequestHeader("Authorization", `Bearer ${state.token}`);
        x.setRequestHeader("Content-Type", "application/octet-stream");
        x.upload.onprogress = (e) => (progress.textContent = `Uploading ${f.name} (${i + 1}/${list.length}) — ${Math.round((e.loaded / Math.max(1, e.total)) * 100)}%`);
        x.onloadend = () => {
          if (x.status >= 400) toast(`${f.name}: ${JSON.parse(x.responseText || "{}").error || x.status}`, true);
          resolve();
        };
        x.send(f);
      });
    }
    progress.textContent = "";
    fileInput.value = "";
    toast("Upload finished");
    load();
  };
  const newBtn = h("button", { class: "btn", onclick: async () => {
    const name = input();
    if (await dialog({ title: "New folder", body: field("Name", name), ok: "Create", onOk: () => api("/fs/mkdir", { body: { share, path, name: name.value.trim() } }) })) load();
  } }, icon("plus"), "New folder");
  const upBtn = h("button", { class: "btn primary", onclick: () => fileInput.click() }, icon("up"), "Upload");
  const main = h("section", { class: "card flush dropzone" },
    h("div", { class: "card-head wrap" }, crumbs, h("div", { class: "row right" }, progress, delBtn, newBtn, upBtn, fileInput)), listBox);
  main.addEventListener("dragover", (e) => { if (writable()) { e.preventDefault(); main.classList.add("over"); } });
  main.addEventListener("dragleave", () => main.classList.remove("over"));
  main.addEventListener("drop", (e) => { e.preventDefault(); main.classList.remove("over"); upload([...e.dataTransfer.files]); });
  append(el, [h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "File Station"), h("p", {}, "Browse shared folders. Drop files here to upload."))), h("div", { class: "fs" }, side, main)]);
  if (share) await load();
  else listBox.replaceChildren(h("div", { class: "empty" }, "You don't have any shared folders"));
};

/* Users & Groups */
PAGES.users = async (el) => {
  userCache = null;
  const [{ users }, { groups }] = await Promise.all([api("/admin/users"), api("/admin/groups")]);
  const groupChecks = (have) => {
    const boxes = groups.map((g) => h("input", { type: "checkbox", value: g.name, checked: have.includes(g.name) }));
    return { el: groups.length ? h("div", { class: "row wrap" }, groups.map((g, i) => h("label", { class: "check" }, boxes[i], g.name))) : h("span", { class: "muted small" }, "No groups yet"), value: () => boxes.filter((b) => b.checked).map((b) => b.value) };
  };
  const userDialog = (u) => {
    const name = input({ value: u?.name || "", disabled: !!u });
    const email = input({ value: u?.email || "", type: "email" });
    const desc = input({ value: u?.description || "" });
    const pw = input({ type: "password", autocomplete: "new-password", placeholder: u ? "Leave empty to keep it" : "" });
    const admin = h("input", { type: "checkbox", checked: !!u?.admin });
    const disabled = h("input", { type: "checkbox", checked: !!u?.disabled });
    const gs = groupChecks(u?.groups || []);
    return dialog({
      title: u ? `Edit ${u.name}` : "Create a user",
      body: h("div", { class: "form" },
        h("div", { class: "form-2" }, field("Username", name, u ? null : "Letters, digits, . _ @ -"), field(u ? "New password" : "Password", pw, u ? "Changing it signs out all their devices" : "At least 8 characters")),
        h("div", { class: "form-2" }, field("Email", email), field("Description", desc)),
        h("div", { class: "field" }, h("span", {}, "Groups"), gs.el),
        h("label", { class: "check" }, admin, "Administrator (can use this console)"),
        u ? h("label", { class: "check" }, disabled, "Disabled (can't sign in; devices are signed out)") : null,
        u ? h("p", { class: "small muted", style: { margin: 0 } }, "Home folder: ", h("span", { class: "mono" }, u.home)) : null),
      ok: u ? "Save" : "Create",
      onOk: () => u
        ? api(`/admin/users/${encodeURIComponent(u.name)}`, { method: "PATCH", body: { email: email.value, description: desc.value, admin: admin.checked, disabled: disabled.checked, password: pw.value, groups: gs.value() } })
        : api("/admin/users", { body: { name: name.value.trim(), password: pw.value, email: email.value, description: desc.value, admin: admin.checked, groups: gs.value() } }),
    }).then((ok) => ok && (toast("Saved"), route()));
  };
  const groupDialog = (g) => {
    const name = input({ value: g?.name || "", disabled: !!g });
    const desc = input({ value: g?.description || "" });
    const boxes = users.map((u) => h("input", { type: "checkbox", value: u.name, checked: g?.members.includes(u.name) }));
    return dialog({
      title: g ? `Edit ${g.name}` : "Create a group",
      body: h("div", { class: "form" }, field("Name", name), field("Description", desc), h("div", { class: "field" }, h("span", {}, "Members"), h("div", { class: "row wrap" }, users.map((u, i) => h("label", { class: "check" }, boxes[i], u.name))))),
      ok: g ? "Save" : "Create",
      onOk: () => {
        const members = boxes.filter((b) => b.checked).map((b) => b.value);
        return g ? api(`/admin/groups/${encodeURIComponent(g.name)}`, { method: "PATCH", body: { description: desc.value, members } }) : api("/admin/groups", { body: { name: name.value.trim(), description: desc.value, members } });
      },
    }).then((ok) => ok && (toast("Saved"), route()));
  };
  append(el, [
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Users & Groups"), h("p", {}, "Everyone who can sign in to Banyan apps and this console. Each user's notes are private to them.")),
      h("div", { class: "row right" }, h("button", { class: "btn", onclick: () => groupDialog() }, icon("plus"), "Group"), h("button", { class: "btn primary", onclick: () => userDialog() }, icon("plus"), "User"))),
    h("section", { class: "card flush" }, h("div", { class: "card-head" }, h("h2", {}, "Users"), h("span", { class: "muted small" }, `${users.length}`)),
      table([
        { label: "User", render: (u) => h("div", {}, h("div", { class: "row" }, h("b", {}, u.name), u.admin ? pill("Administrator", "info") : null, u.disabled ? pill("Disabled", "err") : null), h("div", { class: "small muted" }, u.email || u.description)) },
        { label: "Groups", cls: "hide-narrow", render: (u) => u.groups.join(", ") || h("span", { class: "muted" }, "—") },
        { label: "Records", cls: "num", render: (u) => num(u.records) },
        { label: "Devices", cls: "num", render: (u) => num(u.devices) },
        { label: "Last seen", cls: "hide-narrow", render: (u) => h("span", { class: "muted small" }, when(u.last_seen)) },
        { label: "", cls: "actions", render: (u) => [
          h("button", { class: "btn small", onclick: () => userDialog(u) }, "Edit"),
          u.name !== state.me.user ? h("button", { class: "btn small ghost danger", onclick: async () => {
            if (await confirmBox(`Remove ${u.name}?`, "Their synced notes, versions and devices are removed from Station. Their home folder stays on the disk.")) await act(() => api(`/admin/users/${encodeURIComponent(u.name)}`, { method: "DELETE" }), "User removed").then(route);
          } }, "Remove") : null,
        ] },
      ], users, { onRow: userDialog })),
    h("section", { class: "card flush" }, h("div", { class: "card-head" }, h("h2", {}, "Groups"), h("span", { class: "muted small" }, "Give a whole group access to a shared folder")),
      table([
        { label: "Group", render: (g) => h("div", {}, h("b", {}, g.name), h("div", { class: "small muted" }, g.description)) },
        { label: "Members", render: (g) => g.members.join(", ") || h("span", { class: "muted" }, "No members") },
        { label: "", cls: "actions", render: (g) => [
          h("button", { class: "btn small", onclick: () => groupDialog(g) }, "Edit"),
          h("button", { class: "btn small ghost danger", onclick: async () => {
            if (await confirmBox(`Remove the group ${g.name}?`, "Its members stay; they lose the group's folder permissions.", "Remove")) await act(() => api(`/admin/groups/${encodeURIComponent(g.name)}`, { method: "DELETE" }), "Group removed").then(route);
          } }, "Remove"),
        ] },
      ], groups, { empty: "No groups", onRow: groupDialog })),
  ]);
};

/* Devices & Sessions */
PAGES.devices = async (el) => {
  const [{ devices, online }, { sessions }, { blocked }] = await Promise.all([api("/admin/devices"), api("/admin/sessions"), api("/admin/blocked")]);
  append(el, [
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Devices & Sessions"), h("p", {}, "Which devices sync, how far behind they are, and who is signed in."))),
    card("Online now", null, table([
      { label: "Device", render: (p) => h("span", { class: "row" }, h("span", { class: "dot ok" }), p.name || p.device) },
      { label: "User", render: (p) => p.user },
      { label: "Looking at", cls: "hide-narrow", render: (p) => p.doc || h("span", { class: "muted" }, "—") },
      { label: "Connected", render: (p) => when(p.since) },
    ], online, { empty: "No Banyan apps are connected right now" })),
    h("section", { class: "card flush" }, h("div", { class: "card-head" }, h("h2", {}, "Sync status")),
      table([
        { label: "Device", render: (d) => h("div", {}, h("b", {}, d.name || "Unnamed device"), h("div", { class: "small muted mono" }, d.device)) },
        { label: "User", render: (d) => d.user },
        { label: "Last seen", render: (d) => when(d.last_seen) },
        { label: "Status", render: (d) => (d.behind ? pill(`${num(d.behind)} changes behind`, "warn") : pill("Up to date", "ok")) },
      ], devices, { empty: "No device has synced yet" })),
    h("section", { class: "card flush" }, h("div", { class: "card-head" }, h("h2", {}, "Signed-in sessions"), h("span", { class: "muted small" }, "Signing out a session makes that device sign in again")),
      table([
        { label: "Session", render: (s) => h("div", {}, h("b", {}, s.label || s.device), h("div", { class: "small muted" }, `${s.device}${s.ip ? ` · ${s.ip}` : ""}`)) },
        { label: "User", render: (s) => s.user },
        { label: "Signed in", cls: "hide-narrow", render: (s) => stamp(s.created_at) },
        { label: "Last used", render: (s) => when(s.last_used) },
        { label: "", cls: "actions", render: (s) => h("button", { class: "btn small ghost danger", onclick: async () => {
          if (await confirmBox("Sign out this session?", `${s.label || s.device} (${s.user}) will need to sign in again.`, "Sign out")) await act(() => api(`/admin/sessions/${s.id}`, { method: "DELETE" }), "Signed out").then(route);
        } }, "Sign out") },
      ], sessions)),
    blocked.length ? card("Blocked addresses", null, h("p", { class: "small muted" }, "Too many wrong passwords; they're blocked for 10 minutes."), table([
      { label: "Address", render: (b) => h("span", { class: "mono" }, b.ip) },
      { label: "Failed tries", cls: "num", render: (b) => b.fails },
      { label: "Until", render: (b) => when(b.until) },
      { label: "", cls: "actions", render: (b) => h("button", { class: "btn small", onclick: () => act(() => api(`/admin/blocked/${encodeURIComponent(b.ip)}`, { method: "DELETE" }), "Unblocked").then(route) }, "Unblock") },
    ], blocked)) : null,
  ]);
};

/* Sync Data */
const KINDS = [["", "All kinds"], ["journals", "Journals"], ["pages", "Pages"], ["dayboards", "Day boards"], ["desk", "Desk files"], ["templates", "Templates"], ["styles", "Styles"], ["gitnotes", "Git notes"], ["itemboards", "Item boards"], ["catalogboards", "Catalogs"], ["items", "Drawer items"], ["collections", "Collections"], ["folders", "Folders"], ["files", "Drawer files"]];
PAGES.data = async (el) => {
  const names = await userNames();
  if (!names.length) return append(el, h("div", { class: "empty" }, "No users yet"));
  let tab = "records";
  // 預設看自己的紀錄（第一個名字常是還沒同步過的人，頁面一打開就是空的）
  const user = select(names.map((n) => [n, n]), names.includes(state.me.user) ? state.me.user : names[0]);
  const kind = select(KINDS, "");
  const q = input({ type: "search", placeholder: "Search titles and text" });
  const deleted = h("input", { type: "checkbox" });
  const body = h("div");
  const tabs = h("div", { class: "tabs" });
  let offset = 0;
  const drawTabs = () => tabs.replaceChildren(...[["records", "Records"], ["conflicts", "Conflicts"], ["stats", "Usage"]].map(([id, l]) => h("button", { class: tab === id ? "on" : null, onclick: () => { tab = id; offset = 0; drawTabs(); load(); } }, l)));
  const filters = h("div", { class: "row wrap" }, user, kind, q, h("label", { class: "check" }, deleted, "Deleted"));
  const load = async () => {
    filters.classList.toggle("hidden", tab === "stats");
    for (const c of [kind, q, deleted.parentElement]) c.classList.toggle("hidden", tab !== "records");
    if (tab === "records") {
      const r = await api(`/admin/records?user=${encodeURIComponent(user.value)}&kind=${kind.value}&q=${encodeURIComponent(q.value)}&deleted=${deleted.checked ? 1 : 0}&offset=${offset}&limit=50`);
      body.replaceChildren(h("section", { class: "card flush" },
        table([
          { label: "Kind", render: (x) => pill(KINDS.find((k) => k[0] === x.kind)?.[1] || x.kind) },
          { label: "Name", render: (x) => h("div", {}, h("b", {}, x.id), h("div", { class: "small muted ellipsis", style: { maxWidth: "460px" } }, x.preview)) },
          { label: "Size", cls: "num hide-narrow", render: (x) => bytes(x.size) },
          { label: "Changed", render: (x) => h("div", { class: "small" }, when(x.updated_at), h("div", { class: "muted" }, x.updated_by)) },
        ], r.records, { empty: "No records match", onRow: (x) => openRecord(user.value, x.kind, x.id, load) }),
        h("div", { class: "card-head", style: { borderTop: "1px solid var(--border)", borderBottom: "none" } },
          h("span", { class: "small muted" }, r.total ? `${offset + 1}–${offset + r.records.length} of ${num(r.total)}` : ""),
          h("div", { class: "row right" },
            h("button", { class: "btn small", disabled: offset === 0, onclick: () => { offset = Math.max(0, offset - 50); load(); } }, "Previous"),
            h("button", { class: "btn small", disabled: offset + 50 >= r.total, onclick: () => { offset += 50; load(); } }, "Next")))));
    } else if (tab === "conflicts") {
      const r = await api(`/admin/conflicts?user=${encodeURIComponent(user.value)}`);
      body.replaceChildren(h("p", { class: "small muted" }, "When two devices change the same field, the latest push wins and the other value is kept here. People choose Keep or Restore in Banyan; you can dismiss them here."),
        h("section", { class: "card flush" }, table([
          { label: "Record", render: (c) => h("div", {}, h("b", {}, `${c.kind}/${c.id}`), h("div", { class: "small muted" }, `field ${c.field}`)) },
          { label: "Lost value", render: (c) => h("code", { class: "ellipsis", style: { display: "block", maxWidth: "360px" } }, JSON.stringify(c.lost)) },
          { label: "When", render: (c) => h("div", { class: "small" }, when(c.at), h("div", { class: "muted" }, c.device)) },
          { label: "", cls: "actions", render: (c) => h("button", { class: "btn small ghost", onclick: () => act(() => api(`/admin/conflicts/${c.cid}`, { method: "DELETE" }), "Dismissed").then(load) }, "Dismiss") },
        ], r.conflicts, { empty: "No conflicts" })));
    } else {
      const r = await api("/admin/stats");
      body.replaceChildren(h("div", { class: "grid c3" }, [["Change number", num(r.seq)], ["Stored versions", num(r.versions)], ["Open conflicts", num(r.conflicts)]].map(([l, v]) => h("div", { class: "card tile" }, h("span", { class: "v" }, v), h("span", { class: "l" }, l)))),
        h("section", { class: "card flush", style: { marginTop: "16px" } }, table([
          { label: "User", render: (k) => k.user },
          { label: "Kind", render: (k) => KINDS.find((x) => x[0] === k.kind)?.[1] || k.kind },
          { label: "Records", cls: "num", render: (k) => num(k.live) },
          { label: "Deleted", cls: "num", render: (k) => num(k.deleted) },
          { label: "Size", cls: "num", render: (k) => bytes(k.bytes) },
        ], r.kinds)));
    }
  };
  for (const c of [user, kind, deleted]) c.addEventListener("change", () => { offset = 0; load(); });
  let qt = 0;
  q.addEventListener("input", () => { clearTimeout(qt); qt = setTimeout(() => { offset = 0; load(); }, 250); });
  append(el, [h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Sync Data"), h("p", {}, "Everything Banyan apps have synced: journals, pages, Desk files and the Drawer library. Every change is kept as a version."))), tabs, filters, body]);
  drawTabs();
  await load();
};

async function openRecord(user, kind, id, refresh) {
  document.querySelector(".drawer")?.remove();
  const r = await act(() => api(`/admin/record?user=${encodeURIComponent(user)}&kind=${kind}&id=${encodeURIComponent(id)}`));
  if (!r) return;
  const view = h("pre", { class: "log" });
  const showData = (d) => (view.textContent = typeof d?.text === "string" ? d.text : JSON.stringify(d, null, 2));
  showData(r.data);
  const close = () => { drawer.remove(); window.removeEventListener("keydown", onKey, true); };
  queueMicrotask(() => drawer.addEventListener("close", close));
  const onKey = (e) => { if (e.key === "Escape" && !document.querySelector(".scrim")) close(); };
  const drawer = h("aside", { class: "drawer", role: "dialog", "aria-label": `${kind}/${id}` },
    h("div", { class: "drawer-head" }, h("div", { class: "grow" }, h("h2", { class: "ellipsis" }, id), h("div", { class: "small muted" }, `${kind} · ${user} · change #${r.rev}`)),
      r.deleted ? pill("Deleted", "err") : h("button", { class: "btn small ghost danger", onclick: async () => {
        if (await confirmBox(`Delete ${id}?`, "It's deleted on every device at their next sync. Its versions stay here, so you can restore it.")) {
          if (await act(() => api("/admin/records/delete", { body: { user, kind, id } }), "Deleted")) { close(); refresh(); }
        }
      } }, "Delete"),
      h("button", { class: "btn ghost icon-btn", "aria-label": "Close", onclick: close }, icon("close"))),
    h("div", { class: "drawer-body" },
      h("h3", {}, "Content"), view,
      h("h3", {}, `Versions (${r.versions.length})`),
      table([
        { label: "Change", render: (v) => h("span", { class: "mono" }, `#${v.rev}`) },
        { label: "When", render: (v) => h("div", { class: "small" }, stamp(v.at), h("div", { class: "muted" }, v.by)) },
        { label: "Size", cls: "num", render: (v) => (v.deleted ? pill("Deleted", "err") : bytes(v.size)) },
        { label: "", cls: "actions", render: (v) => [
          h("button", { class: "btn small ghost", onclick: async () => { const x = await act(() => api(`/admin/versions/${v.vid}`)); if (x) showData(x.data); } }, "View"),
          v.rev !== r.rev ? h("button", { class: "btn small", onclick: async () => {
            if (await confirmBox("Restore this version?", "It becomes the newest version; nothing is thrown away. Devices pick it up at their next sync.", "Restore", false)) {
              if (await act(() => api(`/admin/versions/${v.vid}/restore`, { method: "POST" }), "Restored")) { close(); refresh(); openRecord(user, kind, id, refresh); }
            }
          } }, "Restore") : pill("Current", "ok"),
        ] },
      ], r.versions)));
  document.body.append(drawer);
  window.addEventListener("keydown", onKey, true);
}

/* Snapshots */
PAGES.snapshots = async (el) => {
  const { snapshots } = await api("/admin/snapshots");
  const names = await userNames();
  const take = async () => {
    const label = input({ placeholder: "Before cleaning up" });
    const user = select([["", "Everyone"], ...names.map((n) => [n, n])], "");
    if (await dialog({ title: "Take a snapshot", body: h("div", { class: "form" }, h("p", { class: "muted", style: { margin: 0 } }, "A snapshot marks this moment. It's instant and takes no space until data changes."), field("Label", label), field("Whose data", user)), ok: "Take snapshot", onOk: () => api("/admin/snapshots", { body: { label: label.value, user: user.value } }) })) {
      toast("Snapshot taken");
      route();
    }
  };
  append(el, [
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Snapshots"), h("p", {}, "Points in time you can roll Banyan data back to. Locked snapshots are never removed automatically.")),
      h("button", { class: "btn primary right", onclick: take }, icon("snapshot"), "Take snapshot")),
    h("section", { class: "card flush" }, table([
      { label: "Snapshot", render: (s) => h("div", {}, h("div", { class: "row" }, h("b", {}, s.label || `#${s.sid}`), s.locked ? pill("Locked", "info") : null), h("div", { class: "small muted" }, `#${s.sid} · change ${num(s.rev)}`)) },
      { label: "Whose", render: (s) => s.user || h("span", { class: "muted" }, "Everyone") },
      { label: "Taken", render: (s) => h("div", { class: "small" }, stamp(s.created_at), h("div", { class: "muted" }, s.created_by)) },
      { label: "", cls: "actions", render: (s) => [
        h("button", { class: "btn small", onclick: async () => {
          const user = select([["", s.user || "Everyone in the snapshot"], ...(s.user ? [] : names.map((n) => [n, `Only ${n}`]))], "");
          if (await dialog({ title: `Restore “${s.label || `#${s.sid}`}”?`, danger: true, ok: "Restore", body: h("div", { class: "form" },
            h("p", { style: { margin: 0 } }, "Everything changed after this snapshot goes back to how it was; things created since are deleted. A snapshot of the current state is taken first, so you can undo this."),
            s.user ? null : field("Whose data", user)),
            onOk: () => api(`/admin/snapshots/${s.sid}/restore`, { body: { user: user.value } }).then((r) => toast(`Restored ${r.changed} records`)) })) route();
        } }, "Restore"),
        h("button", { class: "btn small ghost", onclick: () => act(() => api(`/admin/snapshots/${s.sid}`, { method: "PATCH", body: { locked: !s.locked } })).then(route) }, s.locked ? "Unlock" : "Lock"),
        h("button", { class: "btn small ghost danger", onclick: async () => {
          if (await confirmBox("Remove this snapshot?", "Versions it was keeping can then be cleaned up by Housekeeping.", "Remove")) await act(() => api(`/admin/snapshots/${s.sid}`, { method: "DELETE" }), "Removed").then(route);
        } }, "Remove"),
      ] },
    ], snapshots, { empty: "No snapshots yet. The Nightly snapshot task takes one every night." })),
  ]);
};

/* Backup & Restore */
PAGES.backup = async (el) => {
  const [{ backups, pending }, { tasks }] = await Promise.all([api("/admin/backups"), api("/admin/tasks")]);
  const backupTasks = tasks.filter((t) => t.steps.some((s) => s.action === "backup"));
  append(el, [
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Backup & Restore"), h("p", {}, "Each backup has the database and the files of the chosen shared folders. Unchanged files are hard-linked, so every backup is complete but only new data takes space."))),
    pending ? h("div", { class: "note warn" }, icon("warn"), h("div", { class: "grow" }, h("b", {}, "A restore is scheduled. "), `Restart Station to restore from ${pending.path}.`),
      h("button", { class: "btn small", onclick: () => act(() => api("/admin/backups/restore", { method: "DELETE" }), "Restore cancelled").then(route) }, "Cancel")) : null,
    card("Backup tasks", h("a", { href: "#/tasks", class: "small" }, "Task Scheduler"),
      table([
        { label: "Task", render: (t) => h("div", {}, h("b", {}, t.name), h("div", { class: "small muted" }, triggerText(t.trigger))) },
        { label: "Last run", render: (t) => h("span", { class: "row" }, statusPill(t.last_status), h("span", { class: "small muted" }, when(t.last_run))) },
        { label: "", cls: "actions", render: (t) => h("button", { class: "btn small primary", onclick: () => act(() => api(`/admin/tasks/${t.id}/run`, { method: "POST" }), "Backup started — it shows up here when it's done") }, icon("play"), "Back up now") },
      ], backupTasks, { empty: "No task has a Back up step. Add one in Task Scheduler." })),
    h("section", { class: "card flush" }, h("div", { class: "card-head" }, h("h2", {}, "Backups"), h("button", { class: "btn small ghost right", onclick: route }, icon("refresh"), "Refresh")),
      table([
        { label: "Backup", render: (b) => h("div", {}, h("b", {}, b.name), h("div", { class: "small muted" }, `${b.share} · ${(b.manifest?.shares || []).join(", ")}`)) },
        { label: "Records", cls: "num hide-narrow", render: (b) => num(b.manifest?.records) },
        { label: "Files", cls: "num hide-narrow", render: (b) => num(b.manifest?.files) },
        { label: "Size", cls: "num", render: (b) => h("div", {}, bytes(b.manifest?.bytes), h("div", { class: "small muted" }, `${bytes(b.manifest?.new_bytes)} new`)) },
        { label: "", cls: "actions", render: (b) => h("button", { class: "btn small", onclick: async () => {
          const shares = h("input", { type: "checkbox", checked: true });
          if (await dialog({ title: `Restore ${b.name}?`, danger: true, ok: "Schedule restore", body: h("div", { class: "form" },
            h("p", { style: { margin: 0 } }, "The database is replaced when Station next starts (the current one is kept beside it as station.db.before-restore-…). Restart Station after this."),
            h("label", { class: "check" }, shares, `Also copy back the files (${(b.manifest?.shares || []).join(", ")}). Newer files that aren't in the backup are kept.`)),
            onOk: () => api("/admin/backups/restore", { body: { path: b.path, shares: shares.checked } }) })) { toast("Restore scheduled"); route(); }
        } }, "Restore…") },
      ], backups, { empty: "No backups yet" })),
  ]);
};

/* Task Scheduler */
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function triggerText(t) {
  if (!t) return "";
  if (t.type === "manual") return "Run by hand";
  if (t.type === "interval") return `Every ${t.minutes >= 60 && t.minutes % 60 === 0 ? `${t.minutes / 60} h` : `${t.minutes} min`}`;
  if (t.type === "daily") return `${t.days?.length && t.days.length < 7 ? t.days.map((d) => DAYS[d]).join(", ") : "Every day"} at ${t.at}`;
  if (t.type === "change") return `When ${t.kinds?.length ? t.kinds.join(", ") : "anything"} changes${t.user ? ` (${t.user})` : ""}, after ${t.delay || 60} s`;
  return t.type;
}
PAGES.tasks = async (el) => {
  const [{ tasks, running }, catalog, { runs }] = await Promise.all([api("/admin/tasks"), api("/admin/tasks/catalog"), api("/admin/runs?limit=30")]);
  const stepTitle = (a) => catalog.find((c) => c.action === a)?.title || a;
  const save = (t, body) => (t ? api(`/admin/tasks/${t.id}`, { method: "PUT", body }) : api("/admin/tasks", { body }));
  const editor = async (t) => {
    const [names, shareList] = await Promise.all([userNames(), api("/admin/shares").then((r) => r.shares.map((s) => s.name))]);
    const tr = t?.trigger || { type: "daily", at: "03:00" };
    const name = input({ value: t?.name || "" });
    const type = select([["daily", "On a schedule"], ["interval", "Repeatedly"], ["change", "When Banyan data changes"], ["manual", "Only by hand"]], tr.type);
    const at = input({ type: "time", value: tr.at || "03:00" });
    const dayBoxes = DAYS.map((d, i) => h("input", { type: "checkbox", checked: tr.type === "daily" && (!tr.days?.length || tr.days.includes(i)) }));
    const minutes = input({ type: "number", min: 1, value: tr.minutes || 60 });
    const delay = input({ type: "number", min: 5, value: tr.delay || 60 });
    const kinds = KINDS.slice(1).map(([k, l]) => [k, l, h("input", { type: "checkbox", checked: tr.kinds?.includes(k) })]);
    const tuser = select([["", "Anyone"], ...names.map((n) => [n, n])], tr.user || "");
    const onError = select([["stop", "Stop at the first failed step"], ["continue", "Keep going and report it"]], t?.on_error || "stop");
    const enabled = h("input", { type: "checkbox", checked: t ? t.enabled : true });
    const trigBox = h("div", { class: "form" });
    const drawTrig = () => trigBox.replaceChildren(...({
      daily: [h("div", { class: "row wrap" }, field("Time", at), h("div", { class: "field" }, h("span", {}, "Days"), h("div", { class: "days" }, DAYS.map((d, i) => h("label", {}, dayBoxes[i], h("span", {}, d[0] + d[1])))))) ],
      interval: [field("Every (minutes)", minutes)],
      change: [h("div", { class: "form-2" }, field("Wait after the last change (seconds)", delay, "Keeps waiting while people are typing"), field("Whose data", tuser)), h("div", { class: "field" }, h("span", {}, "Kinds (none = any)"), h("div", { class: "row wrap" }, kinds.map(([, l, b]) => h("label", { class: "check" }, b, l))))],
      manual: [h("p", { class: "muted small", style: { margin: 0 } }, "Runs only when you press Run.")],
    })[type.value]);
    type.addEventListener("change", drawTrig);
    drawTrig();
    let steps = (t?.steps || []).map((s) => ({ ...s }));
    const stepsBox = h("div", { class: "steps" });
    const paramInput = (p, s) => {
      const v = s[p.key] ?? p.default;
      const set = (x) => (s[p.key] = x);
      if (p.type === "number") { const i = input({ type: "number", value: v ?? "" }); i.addEventListener("input", () => set(i.value === "" ? undefined : Number(i.value))); return i; }
      if (p.type === "bool") { const i = h("input", { type: "checkbox", checked: !!v }); i.addEventListener("change", () => set(i.checked)); return h("label", { class: "check" }, i, "Yes"); }
      if (p.type === "user") { const i = select([["", p.label.includes("empty") ? "Everyone" : "Choose…"], ...names.map((n) => [n, n])], v || ""); i.addEventListener("change", () => set(i.value)); return i; }
      if (p.type === "share") { const i = select([["", "Choose…"], ...shareList.map((n) => [n, n])], v || ""); i.addEventListener("change", () => set(i.value)); return i; }
      if (p.type === "shares") {
        const have = Array.isArray(v) ? v : [];
        const boxes = shareList.map((n) => h("input", { type: "checkbox", checked: have.includes(n), onchange: () => set(shareList.filter((_, i) => boxes[i].checked)) }));
        set(have);
        return h("div", { class: "row wrap" }, shareList.map((n, i) => h("label", { class: "check" }, boxes[i], n)));
      }
      const i = input({ value: v || "" });
      i.addEventListener("input", () => set(i.value));
      return i;
    };
    const drawSteps = () => stepsBox.replaceChildren(...steps.map((s, i) => {
      const def = catalog.find((c) => c.action === s.action) || { params: [] };
      for (const p of def.params) if (s[p.key] === undefined && p.default !== undefined) s[p.key] = p.default;
      return h("div", { class: "step" },
        h("div", { class: "step-head" }, h("span", { class: "step-num" }, i + 1), h("b", { class: "grow" }, def.title || s.action),
          h("button", { type: "button", class: "btn small ghost icon-btn", "aria-label": "Move up", disabled: i === 0, onclick: () => { [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]]; drawSteps(); } }, icon("up")),
          h("button", { type: "button", class: "btn small ghost icon-btn", "aria-label": "Move down", disabled: i === steps.length - 1, onclick: () => { [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]]; drawSteps(); } }, icon("down")),
          h("button", { type: "button", class: "btn small ghost icon-btn danger", "aria-label": "Remove step", onclick: () => { steps.splice(i, 1); drawSteps(); } }, icon("trash"))),
        def.hint ? h("div", { class: "small muted", style: { marginTop: "4px" } }, def.hint) : null,
        def.params.length ? h("div", { class: "step-params" }, def.params.map((p) => field(p.label, paramInput(p, s)))) : null);
    }), steps.length ? "" : h("div", { class: "muted small" }, "No steps yet."));
    drawSteps();
    const addStep = select([["", "Add a step…"], ...catalog.map((c) => [c.action, c.title])], "");
    addStep.addEventListener("change", () => { if (addStep.value) { steps.push({ action: addStep.value }); addStep.value = ""; drawSteps(); } });
    const ok = await dialog({
      title: t ? `Edit “${t.name}”` : "Create a task",
      wide: true,
      body: h("div", { class: "form" },
        h("div", { class: "form-2" }, field("Name", name), field("Run", type)), trigBox,
        h("h3", { style: { marginTop: "8px" } }, "Steps"), h("p", { class: "small muted", style: { margin: 0 } }, "Steps run one after another."), stepsBox, addStep,
        h("div", { class: "form-2" }, field("If a step fails", onError), h("label", { class: "check", style: { alignSelf: "end", paddingBottom: "6px" } }, enabled, "Enabled"))),
      onOk: () => {
        const trigger = { type: type.value };
        if (type.value === "daily") { trigger.at = at.value; const d = dayBoxes.map((b, i) => (b.checked ? i : -1)).filter((i) => i >= 0); if (d.length < 7) trigger.days = d; if (!d.length) throw new Error("Choose at least one day"); }
        if (type.value === "interval") trigger.minutes = Number(minutes.value);
        if (type.value === "change") { trigger.delay = Number(delay.value); trigger.kinds = kinds.filter(([, , b]) => b.checked).map(([k]) => k); if (tuser.value) trigger.user = tuser.value; }
        if (!steps.length) throw new Error("Add at least one step");
        return save(t, { name: name.value.trim(), trigger, steps, on_error: onError.value, enabled: enabled.checked });
      },
    });
    if (ok) { toast("Saved"); route(); }
  };
  const showRun = (r) => dialog({ title: `${r.task} — ${stamp(r.started_at)}`, wide: true, ok: null, cancel: "Close", body: h("div", {}, h("div", { class: "row", style: { marginBottom: "8px" } }, statusPill(r.status), h("span", { class: "small muted" }, `${r.cause}${r.finished_at ? ` · took ${((r.finished_at - r.started_at) / 1000).toFixed(1)} s` : ""}`)), h("pre", { class: "log" }, r.log || "Still running…")) });
  const refresh = setTimeout(() => { if (running.length) route(); }, 3000);
  append(el, [
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Task Scheduler"), h("p", {}, "Workflows that run on a schedule, when data changes, or by hand: snapshots, backups, writing Banyan folders, cleanup.")),
      h("button", { class: "btn primary right", onclick: () => editor() }, icon("plus"), "Create task")),
    h("section", { class: "card flush" }, table([
      { label: "", render: (t) => toggle(t.enabled, (on) => act(() => save(t, { ...t, enabled: on }), on ? "Enabled" : "Disabled").then(route)) },
      { label: "Task", render: (t) => h("div", {}, h("b", {}, t.name), h("div", { class: "small muted" }, `${triggerText(t.trigger)} · ${t.steps.map((s) => stepTitle(s.action)).join(" → ")}`)) },
      { label: "Last run", render: (t) => h("span", { class: "row" }, running.includes(t.id) ? statusPill("running") : statusPill(t.last_status), h("span", { class: "small muted" }, when(t.last_run))) },
      { label: "Next run", cls: "hide-narrow", render: (t) => h("span", { class: "small muted" }, t.enabled && t.next_run ? stamp(t.next_run) : "—") },
      { label: "", cls: "actions", render: (t) => [
        h("button", { class: "btn small", disabled: running.includes(t.id), onclick: () => act(() => api(`/admin/tasks/${t.id}/run`, { method: "POST" }), "Started").then(() => setTimeout(route, 800)) }, icon("play"), "Run"),
        h("button", { class: "btn small ghost", onclick: () => editor(t) }, "Edit"),
        h("button", { class: "btn small ghost danger", onclick: async () => { if (await confirmBox(`Delete “${t.name}”?`, "Its run history is deleted too.")) await act(() => api(`/admin/tasks/${t.id}`, { method: "DELETE" }), "Deleted").then(route); } }, "Delete"),
      ] },
    ], tasks, { onRow: editor })),
    h("section", { class: "card flush" }, h("div", { class: "card-head" }, h("h2", {}, "Recent runs"), h("button", { class: "btn small ghost right", onclick: route }, icon("refresh"), "Refresh")),
      table([
        { label: "Task", render: (r) => r.task },
        { label: "Status", render: (r) => statusPill(r.status) },
        { label: "Started", render: (r) => h("div", { class: "small" }, stamp(r.started_at), h("div", { class: "muted" }, r.cause)) },
        { label: "Took", cls: "num hide-narrow", render: (r) => (r.finished_at ? `${((r.finished_at - r.started_at) / 1000).toFixed(1)} s` : "—") },
      ], runs, { empty: "No runs yet", onRow: showRun })),
  ]);
  return () => clearTimeout(refresh);
};

/* Settings */
PAGES.settings = async (el) => {
  const s = await api("/admin/settings");
  const name = input({ value: s.server_name, placeholder: s.default_name });
  const notice = h("textarea", { class: "input", rows: 3 }, s.login_notice);
  append(el, [
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Settings"))),
    card("General", null, h("form", { class: "form", onsubmit: (e) => { e.preventDefault(); act(() => api("/admin/settings", { method: "PATCH", body: { server_name: name.value, login_notice: notice.value } }), "Saved").then(boot); } },
      field("Station name", name, "Shown in Banyan apps and here. Empty = this computer's name."),
      field("Sign-in notice", notice, "Shown under the console's sign-in form, e.g. who to ask for an account."),
      h("div", {}, h("button", { class: "btn primary", type: "submit" }, "Save")))),
    card("Connecting Banyan apps", null,
      h("p", { style: { marginTop: 0 } }, "In any Banyan app open Settings → Vault and sign in. Apps on this computer and on your home network find the Station by themselves; elsewhere enter:"),
      h("p", {}, h("code", {}, location.origin)),
      h("p", { class: "small muted", style: { marginBottom: 0 } }, "For access from outside your home, put Station behind Tailscale or an HTTPS reverse proxy rather than opening the port to the internet.")),
    card("About", null, h("dl", { class: "kv", style: { margin: 0 } },
      h("dt", {}, "Version"), h("dd", {}, `Banyan Station ${s.version}`),
      h("dt", {}, "Data folder"), h("dd", { class: "mono" }, s.data_dir),
      h("dt", {}, "Largest upload"), h("dd", {}, bytes(s.max_upload)),
      h("dt", {}, "Database"), h("dd", {}, "SQLite (station.db) — built in, no separate server"))),
  ]);
};

/* My Account */
PAGES.account = async (el) => {
  const { sessions } = await api("/me/devices");
  const old = input({ type: "password", autocomplete: "current-password" });
  const pw = input({ type: "password", autocomplete: "new-password" });
  const pw2 = input({ type: "password", autocomplete: "new-password" });
  append(el, [
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, state.me.user), h("p", {}, state.me.admin ? "Administrator" : `Member of ${state.me.groups.join(", ") || "no groups"}`))),
    card("Change password", null, h("form", { class: "form", style: { maxWidth: "420px" }, onsubmit: async (e) => {
      e.preventDefault();
      if (pw.value !== pw2.value) return toast("The new passwords don't match", true);
      if (await act(() => api("/me/password", { body: { old: old.value, new: pw.value } }))) {
        toast("Password changed. Sign in again.");
        saveToken("");
        state.me = null;
        boot();
      }
    } }, field("Current password", old), field("New password", pw, "At least 8 characters. All your devices will be signed out."), field("Repeat the new password", pw2), h("div", {}, h("button", { class: "btn primary", type: "submit" }, "Change password")))),
    h("section", { class: "card flush" }, h("div", { class: "card-head" }, h("h2", {}, "My devices")),
      table([
        { label: "Device", render: (s) => h("div", {}, h("b", {}, s.label || s.device), h("div", { class: "small muted" }, s.ip)) },
        { label: "Signed in", render: (s) => stamp(s.created_at) },
        { label: "Last used", render: (s) => when(s.last_used) },
        { label: "", cls: "actions", render: (s) => h("button", { class: "btn small ghost danger", onclick: async () => {
          if (await confirmBox("Sign out this device?", s.label || s.device, "Sign out")) await act(() => api(`/me/devices/${s.id}`, { method: "DELETE" }), "Signed out").then(route);
        } }, "Sign out") },
      ], sessions)),
  ]);
};

boot();
