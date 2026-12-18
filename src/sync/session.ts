// 打開一個工作區：本機副本（IndexedDB）＋和伺服器同步（Hocuspocus）。
import { noteActivity, type AiMessage } from "../ai/activity";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { createBoard, migrateBoardTree, migrateCardTitles, migrateRichText } from "../store/actions";
import { mediaIds } from "../editor/markdown";
import { markPartial, type RootName } from "../store/parts";
import { FROM_DEVICE, PartsDb } from "./partsDb";
import { isDemo } from "../demo/mode";
import { seedStore } from "../demo/seed";
import { isLoose, Store, UNTRACKED } from "../store/doc";
import { History, openBackend } from "../store/history";
import { addLocal, ApiError, call, DEFAULT_LOCAL, hasCopy, refresh, SCHEMA, servers, setHasCopy, setUnsynced, tokenOf, type LocalWs, type RemoteWs, type Ws } from "./server";

export type SyncStatus = "synced" | "syncing" | "offline" | "auth";

/** 自己給別人看的狀態；user 的名字與顏色由伺服器填 */
export interface Presence {
  user?: { id: string; name: string; color: string };
  /** 在哪一頁 */
  page?: { kind: string; id?: string };
  /** 滑鼠在白板上的位置 */
  ptr?: { x: number; y: number } | null;
  /** 選取的物件 */
  sel?: string[];
  /** 正在編輯的卡片或文字物件 */
  edit?: string | null;
  /** 正在拖的物件：x、y（和寬、高） */
  drag?: Record<string, number[]> | null;
  /** 剛刪掉的卡片 */
  del?: string[];
  /** 哪個視窗（拆開的工作區裡同一個人在好幾份文件都有狀態） */
  win?: string;
}
export interface Peer extends Presence {
  client: number;
  user: { id: string; name: string; color: string };
}

/** 工作區的情況變了，要由 Root 處理 */
export type SyncEvent = { type: "gone" } | { type: "changed"; ws: RemoteWs };

/** 一個白板的分享設定與我的權限（spec「權限：個人的卡片庫與媒體庫、白板分享」） */
export interface BoardAccess {
  id: string;
  owner: string;
  /** owner 是建立者 */
  role: "owner" | "editor" | "viewer";
  /** 除了建立者還有別人看得到 */
  shared: boolean;
  parent: string | null;
  follow: boolean;
  everyone: "none" | "editor" | "viewer";
  members: { id: string; role: "editor" | "viewer" }[];
}
export interface PartsInfo {
  split: boolean;
  boards: BoardAccess[];
  shared: { id: string; role: "editor" | "viewer"; owner: string }[];
}

/** 這個視窗的代號：同一個人在好幾份文件的在線狀態合成一個 */
const WINDOW = Math.random().toString(36).slice(2);

export class Sync {
  status: SyncStatus = "syncing";
  peers: Peer[] = [];
  /** 拆開的工作區：好幾份文件，各自連線 */
  readonly split: boolean;
  /** 看得到的白板與分享設定（拆開的工作區才有） */
  boards = new Map<string, BoardAccess>();
  /** 分享的東西的主人（卡片、文件組件、媒體 id → 成員 id） */
  owners = new Map<string, string>();
  /** 工作區的成員（顯示建立者、分享給誰用） */
  members = new Map<string, { name: string; color: string; role: string }>();
  private providers = new Map<string, HocuspocusProvider>();
  /** 伺服器上次列出來的文件；不在新清單上的是沒有權限了 */
  private listed = new Set<string>();
  /** 別人刪掉的卡片 → 誰刪的 */
  readonly removed = new Map<string, string | null>();
  private removedListeners = new Set<(id: string, kind: "card" | "doc") => void>();
  /** 卡片或文件被別人刪掉 */
  onRemoved = (l: (id: string, kind: "card" | "doc") => void) => {
    this.removedListeners.add(l);
    return () => void this.removedListeners.delete(l);
  };
  onEvent: (e: SyncEvent) => void = () => {};
  readonly userId: string;
  private socket: HocuspocusProviderWebsocket;
  private listeners = new Set<() => void>();
  private authFailed = false;
  private opened = Date.now();
  private timer: ReturnType<typeof setInterval>;
  private dead = false;
  private offParts: () => void;
  private offTx: () => void;

  constructor(
    readonly ws: RemoteWs,
    readonly store: Store,
    private readonly db: PartsDb | null = null,
  ) {
    this.userId = servers().find((s) => s.url === ws.server)?.user.id ?? "";
    this.split = !!ws.split;
    this.socket = new HocuspocusProviderWebsocket({ url: `${ws.server.replace(/^http/, "ws")}/sync` });
    if (this.split) {
      markPartial(store.doc);
      store.isSharedBoard = (id) => !!this.boards.get(id)?.shared;
    }
    if (this.split)
      store.ownerName = (id) => {
        const o = this.owners.get(id);
        return o && o !== this.userId ? (this.members.get(o)?.name ?? "以前的成員") : null;
      };
    for (const key of store.partList()) this.attach(key, store.part(key)!);
    this.offParts = store.onParts((key, doc, added) => (added ? this.attach(key, doc) : this.detach(key)));
    this.offTx = store.onTransaction(this.onTransaction);
    this.setPresence({ user: { id: this.userId, name: "", color: "" }, win: WINDOW });
    this.sendPresence();
    window.addEventListener("online", this.reconnect);
    // 伺服器只關了文件、沒有關連線時，不會自己重連
    this.timer = setInterval(() => {
      if (!this.dead && this.socket.status === "connected" && !this.provider.isAuthenticated && !this.authFailed && Date.now() - this.opened > 10_000) this.reconnect();
      this.update();
    }, 5000);
    void this.check();
  }

  /** 個人空間（沒拆開的是整份）的連線 */
  get provider(): HocuspocusProvider {
    return this.providers.get("")!;
  }

  /** 這份文件的連線（編輯器顯示別人的文字游標用） */
  providerOf(doc: Y.Doc | null | undefined): HocuspocusProvider {
    const key = this.store.partOf(doc);
    return (key !== null && this.providers.get(key)) || this.provider;
  }

  /** 伺服器上的文件名字 */
  private nameOf(key: string) {
    if (!this.split) return this.ws.id;
    return key === "" ? `${this.ws.id}/u/${this.userId}` : `${this.ws.id}/${key}`;
  }

  /** 在線狀態放在哪些文件：沒拆開的是整份，拆開的是每個白板（只有同一個白板的人看得到） */
  private presenceParts() {
    return [...this.providers.keys()].filter((k) => (this.split ? k.startsWith("b/") : k === ""));
  }

  private attach(key: string, doc: Y.Doc) {
    if (this.providers.has(key) || this.dead) return;
    if (this.db && key !== "") void this.db.bind(key, doc).catch(() => {});
    const p = new HocuspocusProvider({
      websocketProvider: this.socket,
      name: this.nameOf(key),
      document: doc,
      token: async () => JSON.stringify({ t: await tokenOf(this.ws.server), v: SCHEMA }),
      onAuthenticated: () => {
        this.authFailed = false;
        this.update();
      },
      onAuthenticationFailed: () => void this.denied(key),
      onSynced: () => {
        if (key === "") setHasCopy(this.ws.db);
        this.update();
      },
      onUnsyncedChanges: () => this.update(),
      onStatus: () => this.update(),
      onClose: () => this.update(),
      onStateless: ({ payload }) => {
        const m = JSON.parse(payload) as { type?: string } & AiMessage;
        if (m.type === "access") void this.check();
        // AI 改了這個工作區（spec「伺服器的 MCP 第二批」設計圖 98e）
        else if (m.type === "ai") noteActivity(m, this.userId);
      },
      onAwarenessChange: () => this.updatePeers(),
    });
    this.providers.set(key, p);
    doc.on("update", this.onUpdate);
    if (this.presenceParts().includes(key)) p.awareness?.setLocalState({ ...(this.provider?.awareness?.getLocalState() ?? {}), ...this.pending, ...this.mine });
    p.attach();
    this.update();
  }

  private detach(key: string) {
    const p = this.providers.get(key);
    if (!p || key === "") return;
    p.document.off("update", this.onUpdate);
    p.destroy();
    this.providers.delete(key);
    void this.db?.drop(key);
    this.updatePeers();
    this.update();
  }

  /** 伺服器不讓連：個人空間是登入的問題；其他的是沒有權限了 */
  private async denied(key: string) {
    if (key === "" || !this.split) return void this.check(true);
    await this.check();
    if (this.dead || this.authFailed) return;
    this.store.removePart(key);
    this.listed.delete(key);
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  private emit = () => this.listeners.forEach((l) => l());

  private onUpdate = (_: Uint8Array, origin: unknown) => {
    if (![...this.providers.values()].includes(origin as HocuspocusProvider) && !(origin instanceof IndexeddbPersistence) && origin !== FROM_DEVICE) setUnsynced(this.ws.db, true);
  };

  /** 記下刪掉的卡片和文件：自己刪的告訴別人，別人刪的記住是誰；自己的東西放上分享的白板就搬去分享 */
  private onTransaction = (tx: Y.Transaction, part: string) => {
    this.noteRemoved(tx, "card");
    this.noteRemoved(tx, "doc");
    if (this.split && !this.fromServer(tx) && (part === "" || part.startsWith("b/"))) queueMicrotask(this.sweep);
  };
  private fromServer = (tx: Y.Transaction) => [...this.providers.values()].includes(tx.origin as HocuspocusProvider);
  private noteRemoved(tx: Y.Transaction, kind: "card" | "doc") {
    const roots = kind === "card" ? this.store.cards : this.store.docs;
    let gone: string[] = [];
    tx.changed.forEach((keys, type) => {
      if (roots.owns(type)) gone = [...keys].filter((k): k is string => !!k && !roots.has(k));
    });
    if (!gone.length) return;
    if (this.fromServer(tx))
      gone.forEach((id) => {
        this.removed.set(id, this.deleter(id));
        this.removedListeners.forEach((l) => l(id, kind));
      });
    else if (tx.origin !== UNTRACKED) this.setPresence({ del: gone.slice(0, 50) });
  }
  private deleter = (id: string) => this.peers.find((p) => p.del?.includes(id))?.user.name ?? null;
  /** 誰刪了這張卡片；不知道是 null */
  deletedBy = (id: string) => this.removed.get(id) ?? this.deleter(id);

  /** 最多每 50 毫秒送一次 */
  setPresence(patch: Partial<Presence>) {
    this.pending = { ...this.pending, ...patch };
    this.sendTimer ??= setTimeout(this.sendPresence, 50);
  }
  private pending: Partial<Presence> = {};
  private mine: Partial<Presence> = {};
  private sendTimer: ReturnType<typeof setTimeout> | undefined;
  private sendPresence = () => {
    this.sendTimer = undefined;
    if (this.dead) return;
    const next = this.pending;
    this.pending = {};
    this.mine = { ...this.mine, ...next };
    for (const k of this.presenceParts()) {
      const a = this.providers.get(k)?.awareness;
      const old = a?.getLocalState() ?? {};
      if (Object.entries(this.mine).some(([k, v]) => JSON.stringify(v) !== JSON.stringify(old[k]))) a?.setLocalState({ ...old, ...this.mine });
    }
  };

  private updatePeers() {
    const mine = new Set([...this.providers.values()].map((p) => p.document.clientID));
    const seen = new Map<string, Peer>();
    for (const k of this.presenceParts())
      for (const [client, s] of this.providers.get(k)?.awareness?.getStates() ?? []) {
        if (mine.has(client) || !s.user?.name || s.user.id === this.userId) continue;
        const key = `${s.user.id}:${s.win ?? client}`;
        if (!seen.has(key)) seen.set(key, { ...(s as Presence), client } as Peer);
      }
    this.peers = [...seen.values()].sort((a, b) => a.client - b.client);
    this.emit();
  }

  private update() {
    if (this.dead) return;
    const ps = [...this.providers.values()];
    const p = this.provider;
    const synced = ps.every((x) => x.isSynced && !x.hasUnsyncedChanges);
    if (p.isAuthenticated && synced) setUnsynced(this.ws.db, false);
    const next: SyncStatus = this.authFailed
      ? "auth"
      : this.socket.status !== "connected" || !p.isAuthenticated
        ? this.status === "syncing" && Date.now() - this.opened < 5000
          ? "syncing"
          : "offline"
        : !synced
          ? "syncing"
          : "synced";
    if (next === this.status) return;
    this.status = next;
    this.emit();
  }

  /** 向伺服器確認還是不是成員、角色有沒有變；拆開的工作區順便重新讀看得到哪些文件 */
  async check(failed = false) {
    const server = servers().find((s) => s.url === this.ws.server);
    if (!server || this.dead) return;
    try {
      const { list } = await refresh(server);
      if (this.dead) return;
      const now = list.find((w) => w.db === this.ws.db);
      if (!now) this.onEvent({ type: "gone" });
      else if (now.role !== this.ws.role || now.name !== this.ws.name || now.schema !== this.ws.schema || !now.archived !== !this.ws.archived || !now.split !== !this.ws.split) this.onEvent({ type: "changed", ws: now });
      else {
        if (this.split) await this.refreshParts();
        if (failed) setTimeout(this.reconnect, 2000);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        this.authFailed = true;
        this.update();
      }
    }
  }

  /** 照伺服器的清單：新分享給我的接上，沒有權限的拿掉，可檢視的變唯讀 */
  async refreshParts() {
    const [info, m] = await Promise.all([
      call<PartsInfo>(this.ws.server, "GET", `/api/workspaces/${this.ws.id}/parts`),
      call<{ members: { id: string; name: string; color: string; role: string }[] }>(this.ws.server, "GET", `/api/workspaces/${this.ws.id}/members`).catch(() => null),
    ]);
    if (this.dead) return;
    if (m) this.members = new Map(m.members.map((x) => [x.id, { name: x.name, color: x.color, role: x.role }]));
    this.apply(info);
  }

  /** 伺服器給過清單了（之前打不開的白板才能說是沒有權限） */
  listedOnce = false;

  /** 套用伺服器給的清單（分享設定改完也用） */
  apply(info: PartsInfo) {
    this.listedOnce = true;
    this.boards = new Map(info.boards.map((b) => [b.id, b]));
    this.owners = new Map(info.shared.map((x) => [x.id, x.owner]));
    const want = new Map<string, boolean>();
    for (const b of info.boards) want.set(`b/${b.id}`, b.role === "viewer");
    for (const x of info.shared) want.set(`s/${x.id}`, x.role === "viewer");
    for (const [key, ro] of want) {
      if (!this.store.part(key)) this.store.addPart(key, new Y.Doc());
      this.store.setPartReadOnly(key, ro);
    }
    for (const key of this.listed) if (!want.has(key)) this.store.removePart(key);
    this.listed = new Set(want.keys());
    this.emit();
    // 卡片的主人、白板能不能改會影響卡片庫和畫布
    this.store.touch();
    this.sweep();
  }

  /** 改白板的分享設定 */
  async share(board: string, change: { everyone?: BoardAccess["everyone"]; follow?: boolean; members?: Record<string, "editor" | "viewer" | null>; owner?: string }) {
    const info = await call<PartsInfo>(this.ws.server, "PUT", `/api/workspaces/${this.ws.id}/boards/${board}/share`, change);
    if (!this.dead) this.apply(info);
  }

  /** 自己的卡片、文件組件、媒體放上分享的白板：從個人空間搬到自己的一份，看得到白板的人才拿得到 */
  private sweep = () => {
    if (this.dead || !this.split || !this.store.canEditPart("")) return;
    const s = this.store;
    const personal = s.doc;
    const want: [RootName, string][] = [];
    const seen = new Set<string>();
    const add = (root: RootName, id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      if (personal.getMap(root).has(id)) want.push([root, id]);
      // 卡片、文件組件裡的圖片也一起
      const v = s[root].get(id);
      const body = v instanceof Y.Map ? v.get("body") : null;
      if (body instanceof Y.XmlFragment) for (const m of mediaIds(body)) add("media", m);
    };
    for (const [id, b] of this.boards) {
      if (!b.shared || !s.canEditBoard(id)) continue;
      const items = s.boards.get(id)?.get("items");
      if (!(items instanceof Y.Map)) continue;
      items.forEach((im) => {
        if (!(im instanceof Y.Map)) return;
        const card = im.get("cardId"), doc = im.get("docId"), media = im.get("media");
        if (typeof card === "string") add("cards", card);
        if (typeof doc === "string") add("docs", doc);
        if (typeof media === "string") add("media", media);
      });
    }
    if (!want.length) return;
    for (const [, id] of want) if (!s.part(`s/${id}`)) s.addPart(`s/${id}`, new Y.Doc());
    s.run(() => {
      for (const [root, id] of want) {
        const v = personal.getMap(root).get(id);
        if (v === undefined) continue;
        s.part(`s/${id}`)!.getMap(root).set(id, v instanceof Y.AbstractType ? v.clone() : v);
        personal.getMap(root).delete(id);
        this.owners.set(id, this.userId);
      }
    }, UNTRACKED);
  };

  reconnect = () => {
    if (this.dead) return;
    this.authFailed = false;
    this.opened = Date.now();
    this.socket.disconnect();
    setTimeout(() => !this.dead && void this.socket.connect(), 100);
  };

  /** 等第一次同步完成；連不上時一直等到連上 */
  firstSync(): Promise<void> {
    if (this.provider.isSynced) return Promise.resolve();
    return new Promise((done) => this.provider.on("synced", () => done()));
  }

  close() {
    this.dead = true;
    clearInterval(this.timer);
    clearTimeout(this.sendTimer);
    window.removeEventListener("online", this.reconnect);
    this.offParts();
    this.offTx();
    for (const p of this.providers.values()) {
      p.document.off("update", this.onUpdate);
      p.destroy();
    }
    this.socket.destroy();
  }
}

export interface Opened {
  ws: Ws;
  store: Store;
  sync: Sync | null;
  /** 這台裝置存不了副本 */
  noCopy: boolean;
  /** 還沒有副本，要等第一次同步 */
  ready: Promise<void>;
  /** 試用版剛放好示範內容：放圖片、PDF 的白板 id（媒體要等 MediaHub 建好再放） */
  seeded: string | null;
  close(): Promise<void>;
}

/** 檢視者，或工作區已歸檔 */
export const viewOnly = (ws: RemoteWs) => ws.role === "viewer" || !!ws.archived;

export async function openWorkspace(ws: Ws): Promise<Opened> {
  if (ws.kind === "remote" && ws.split) return openSplit(ws);
  const store = new Store();
  store.workspace = ws.kind === "remote" ? ws.id : `local:${ws.db}`;
  const persistence = new IndexeddbPersistence(ws.db, store.doc);
  let noCopy = false;
  try {
    await Promise.race([persistence.whenSynced, (persistence as unknown as { _db: Promise<unknown> })._db.then(() => persistence.whenSynced)]);
  } catch {
    noCopy = true;
    if (ws.kind === "local") throw new Error("這台裝置沒辦法存資料");
  }
  let sync: Sync | null = null;
  let ready = Promise.resolve();
  let seeded: string | null = null;
  if (ws.kind === "local") {
    // 試用版第一次打開（或重設後）：放示範內容
    if (isDemo && ws.db === DEFAULT_LOCAL.db && store.boards.size === 0) seeded = seedStore(store);
    prepare(store);
    store.readOnly = !!ws.archived;
  } else {
    store.readOnly = viewOnly(ws) || ws.schema > SCHEMA;
    sync = new Sync(ws, store);
    if (noCopy || !hasCopy(ws.db)) ready = sync.firstSync();
  }
  // 本地歷史：第一次同步完成才開始記；存不了就不記，不影響編輯
  let closed = false;
  if (!noCopy) void ready.then(() => !closed && new History(store, openBackend(`${ws.db}:history`)));
  return {
    ws,
    store,
    sync,
    noCopy,
    ready,
    seeded,
    close: async () => {
      closed = true;
      sync?.close();
      // 連不上時第一次同步不會完成，不能一直等
      await store.history?.close();
      await persistence.destroy().catch(() => {});
    },
  };
}

/** 拆開的工作區（spec「權限：個人的卡片庫與媒體庫、白板分享」）：個人空間、看得到的白板、分享的東西各一份 */
async function openSplit(ws: RemoteWs): Promise<Opened> {
  const store = new Store();
  store.workspace = ws.id;
  // 新的白板放進自己的一份；不屬於白板的資料庫、文獻庫留在個人空間
  // 在分享的白板上新增的卡片、文件組件、媒體直接放進自己的一份，不用等搬（正在打的字不會斷掉）
  let sync: Sync | null = null;
  store.route = (root, id) => {
    if (root === "boards") return isLoose(id) ? "" : `b/${id}`;
    const v = store.viewing ? sync?.boards.get(store.viewing) : undefined;
    if (v?.shared && (root === "cards" || root === "docs" || root === "media") && store.canEditBoard(v.id)) {
      sync!.owners.set(id, sync!.userId);
      return `s/${id}`;
    }
    return "";
  };
  store.makePart = () => new Y.Doc();
  const db = new PartsDb(`${ws.db}:parts`);
  let noCopy = false;
  try {
    await db.bind("", store.doc);
    for (const key of await db.parts()) {
      if (key === "" || store.part(key)) continue;
      const doc = new Y.Doc();
      await db.bind(key, doc);
      store.addPart(key, doc);
    }
  } catch {
    noCopy = true;
  }
  // 檢視者只是白板最多只能檢視，自己的個人空間照常可以改
  store.readOnly = !!ws.archived || ws.schema > SCHEMA;
  sync = new Sync(ws, store, noCopy ? null : db);
  const ready = noCopy || !hasCopy(ws.db) ? sync.firstSync() : Promise.resolve();
  let closed = false;
  if (!noCopy) void ready.then(() => !closed && new History(store, openBackend(`${ws.db}:history`)));
  const s = sync;
  return {
    ws,
    store,
    sync: s,
    noCopy,
    ready,
    seeded: null,
    close: async () => {
      closed = true;
      s.close();
      await store.history?.close();
      await db.close().catch(() => {});
    },
  };
}

/** 本機工作區：舊資料搬移、第一個白板。伺服器的工作區不做，避免每台裝置各做一次 */
function prepare(store: Store) {
  migrateBoardTree(store);
  migrateRichText(store);
  migrateCardTitles(store);
  if (store.boards.size === 0) {
    createBoard(store, "我的白板");
    store.undo.clear();
  }
}

/** 新工作區一開始的內容 */
export function emptyState(): Uint8Array {
  const store = new Store();
  prepare(store);
  return Y.encodeStateAsUpdate(store.doc);
}

/** 整個工作區（拆開的話是看得到的每一份）合成一份 */
export const wholeDoc = (store: Store): Y.Doc => store.whole();

/** 把內容存成這台裝置上新的本機工作區 */
export async function saveAsLocal(name: string, doc: Y.Doc): Promise<LocalWs> {
  const ws = addLocal(name);
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
  const p = new IndexeddbPersistence(ws.db, copy);
  await p.whenSynced;
  await p.destroy();
  return ws;
}

/** 讀出沒有打開的工作區在這台裝置上的副本 */
export async function readCopy(ws: Ws): Promise<Y.Doc> {
  const doc = new Y.Doc();
  const p = new IndexeddbPersistence(ws.db, doc);
  await p.whenSynced;
  await p.destroy();
  return doc;
}
