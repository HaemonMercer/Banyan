// 打開一個工作區：本機副本（IndexedDB）＋和伺服器同步（Hocuspocus）。
import { noteActivity, type AiMessage } from "../ai/activity";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { createBoard, migrateBoardTree, migrateCardTitles, migrateRichText } from "../store/actions";
import { isDemo } from "../demo/mode";
import { seedStore } from "../demo/seed";
import { Store } from "../store/doc";
import { History, openBackend } from "../store/history";
import { addLocal, ApiError, DEFAULT_LOCAL, hasCopy, refresh, SCHEMA, servers, setHasCopy, setUnsynced, tokenOf, type LocalWs, type RemoteWs, type Ws } from "./server";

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
}
export interface Peer extends Presence {
  client: number;
  user: { id: string; name: string; color: string };
}

/** 工作區的情況變了，要由 Root 處理 */
export type SyncEvent = { type: "gone" } | { type: "changed"; ws: RemoteWs };

export class Sync {
  status: SyncStatus = "syncing";
  peers: Peer[] = [];
  readonly provider: HocuspocusProvider;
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

  constructor(
    readonly ws: RemoteWs,
    readonly store: Store,
  ) {
    this.userId = servers().find((s) => s.url === ws.server)?.user.id ?? "";
    this.socket = new HocuspocusProviderWebsocket({ url: `${ws.server.replace(/^http/, "ws")}/sync` });
    this.provider = new HocuspocusProvider({
      websocketProvider: this.socket,
      name: ws.id,
      document: store.doc,
      token: async () => JSON.stringify({ t: await tokenOf(ws.server), v: SCHEMA }),
      onAuthenticated: () => {
        this.authFailed = false;
        this.update();
      },
      onAuthenticationFailed: () => void this.check(true),
      onSynced: () => {
        setHasCopy(ws.db);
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
    this.setPresence({ user: { id: this.userId, name: "", color: "" } });
    this.sendPresence();
    store.doc.on("update", this.onUpdate);
    store.doc.on("afterTransaction", this.onTransaction);
    window.addEventListener("online", this.reconnect);
    this.provider.attach();
    // 伺服器只關了文件、沒有關連線時，不會自己重連
    this.timer = setInterval(() => {
      if (!this.dead && this.socket.status === "connected" && !this.provider.isAuthenticated && !this.authFailed && Date.now() - this.opened > 10_000) this.reconnect();
      this.update();
    }, 5000);
    void this.check();
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  private emit = () => this.listeners.forEach((l) => l());

  private onUpdate = (_: Uint8Array, origin: unknown) => {
    if (origin !== this.provider && !(origin instanceof IndexeddbPersistence)) setUnsynced(this.ws.db, true);
  };

  /** 記下刪掉的卡片和文件：自己刪的告訴別人，別人刪的記住是誰 */
  private onTransaction = (tx: Y.Transaction) => {
    this.noteRemoved(tx, "card");
    this.noteRemoved(tx, "doc");
  };
  private noteRemoved(tx: Y.Transaction, kind: "card" | "doc") {
    const map = kind === "card" ? this.store.cards : this.store.docs;
    const keys = tx.changed.get(map as unknown as Y.AbstractType<Y.YEvent<any>>);
    const gone = keys ? [...keys].filter((k): k is string => !!k && !map.has(k)) : [];
    if (!gone.length) return;
    if (tx.origin === this.provider) gone.forEach((id) => {
        this.removed.set(id, this.deleter(id));
        this.removedListeners.forEach((l) => l(id, kind));
      });
    else this.setPresence({ del: gone.slice(0, 50) });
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
  private sendTimer: ReturnType<typeof setTimeout> | undefined;
  private sendPresence = () => {
    this.sendTimer = undefined;
    if (this.dead) return;
    const a = this.provider.awareness;
    const old = a?.getLocalState() ?? {};
    const next = this.pending;
    this.pending = {};
    if (Object.entries(next).some(([k, v]) => JSON.stringify(v) !== JSON.stringify(old[k]))) a?.setLocalState({ ...old, ...next });
  };

  private updatePeers() {
    const mine = this.provider.document.clientID;
    this.peers = [...(this.provider.awareness?.getStates() ?? [])]
      .filter(([id, s]) => id !== mine && s.user?.name && s.user.id !== this.userId)
      .map(([client, s]) => ({ ...(s as Presence), client }) as Peer)
      .sort((a, b) => a.client - b.client);
    this.emit();
  }

  private update() {
    if (this.dead) return;
    const p = this.provider;
    if (p.isSynced && p.isAuthenticated && !p.hasUnsyncedChanges) setUnsynced(this.ws.db, false);
    const next: SyncStatus = this.authFailed
      ? "auth"
      : this.socket.status !== "connected" || !p.isAuthenticated
        ? this.status === "syncing" && Date.now() - this.opened < 5000
          ? "syncing"
          : "offline"
        : p.hasUnsyncedChanges || !p.isSynced
          ? "syncing"
          : "synced";
    if (next === this.status) return;
    this.status = next;
    this.emit();
  }

  /** 向伺服器確認還是不是成員、角色有沒有變 */
  async check(failed = false) {
    const server = servers().find((s) => s.url === this.ws.server);
    if (!server || this.dead) return;
    try {
      const { list } = await refresh(server);
      if (this.dead) return;
      const now = list.find((w) => w.db === this.ws.db);
      if (!now) this.onEvent({ type: "gone" });
      else if (now.role !== this.ws.role || now.name !== this.ws.name || now.schema !== this.ws.schema || !now.archived !== !this.ws.archived) this.onEvent({ type: "changed", ws: now });
      else if (failed) setTimeout(this.reconnect, 2000);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        this.authFailed = true;
        this.update();
      }
    }
  }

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
    this.store.doc.off("update", this.onUpdate);
    this.store.doc.off("afterTransaction", this.onTransaction);
    this.provider.destroy();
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
  const store = new Store();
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
