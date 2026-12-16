// 讀寫 ZIP（docx、pptx 都是 ZIP）。解壓縮用瀏覽器內建的 DecompressionStream，不用套件。
// 沒改到的部分直接沿用原本壓縮好的位元組，存檔後和原檔一樣（spec「原則：檔案是真相，只改動到的地方」）。

const MB = 1024 * 1024;
/** 防止小檔案解開變得極大：部分的數量、單一部分、全部解開的大小 */
const MAX_PARTS = 20_000;
const MAX_PART = 400 * MB;
const MAX_TOTAL = 1200 * MB;

interface Entry {
  name: string;
  /** 0 是沒壓縮、8 是 deflate */
  method: number;
  crc: number;
  size: number;
  /** 壓縮好的內容 */
  data: Uint8Array<ArrayBuffer>;
  time: number;
  date: number;
}

export class BadFile extends Error {
  readonly reason: "broken" | "password";
  constructor(reason: "broken" | "password") {
    super(reason);
    this.reason = reason;
  }
}

const bytesOf = (b: BlobPart) => new Response(new Blob([b])).body!;

async function pipe(data: Uint8Array<ArrayBuffer>, through: DecompressionStream | CompressionStream, max = Infinity): Promise<Uint8Array<ArrayBuffer>> {
  const reader = bytesOf(data).pipeThrough(through as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) {
      void reader.cancel().catch(() => {});
      throw new BadFile("broken");
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

let table: Uint32Array | null = null;
export function crc32(data: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export class Zip {
  private entries: Map<string, Entry>;
  private cache = new Map<string, Uint8Array<ArrayBuffer>>();
  private total = 0;

  private constructor(entries: Map<string, Entry>) {
    this.entries = entries;
  }

  static empty() {
    return new Zip(new Map());
  }

  static read(buf: ArrayBuffer): Zip {
    const b = new Uint8Array(buf);
    // 有密碼的 Office 檔是另一種格式（OLE），開頭是 D0 CF 11 E0
    if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) throw new BadFile("password");
    const v = new DataView(buf);
    let end = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--)
      if (v.getUint32(i, true) === 0x06054b50) {
        end = i;
        break;
      }
    if (end < 0) throw new BadFile("broken");
    const count = v.getUint16(end + 10, true);
    let at = v.getUint32(end + 16, true);
    if (count > MAX_PARTS) throw new BadFile("broken");
    const entries = new Map<string, Entry>();
    const dec = new TextDecoder();
    try {
      for (let i = 0; i < count; i++) {
        if (v.getUint32(at, true) !== 0x02014b50) throw new BadFile("broken");
        const flags = v.getUint16(at + 8, true);
        if (flags & 1) throw new BadFile("password");
        const packed = v.getUint32(at + 20, true);
        const nameLen = v.getUint16(at + 28, true);
        const name = dec.decode(b.subarray(at + 46, at + 46 + nameLen));
        const local = v.getUint32(at + 42, true);
        const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
        if (start + packed > b.length) throw new BadFile("broken");
        if (!name.endsWith("/"))
          entries.set(name, {
            name,
            method: v.getUint16(at + 10, true),
            crc: v.getUint32(at + 16, true),
            size: v.getUint32(at + 24, true),
            data: b.subarray(start, start + packed),
            time: v.getUint16(at + 12, true),
            date: v.getUint16(at + 14, true),
          });
        at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
      }
    } catch (e) {
      throw e instanceof BadFile ? e : new BadFile("broken");
    }
    return new Zip(entries);
  }

  names = () => [...this.entries.keys()];
  has = (name: string) => this.entries.has(name);
  /** 壓縮後的內容（測試用：看有沒有原樣留著） */
  packed = (name: string) => this.entries.get(name)?.data;

  async bytes(name: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const had = this.cache.get(name);
    if (had) return had;
    const e = this.entries.get(name);
    if (!e) return null;
    let out: Uint8Array<ArrayBuffer>;
    if (e.method === 0) out = e.data;
    else if (e.method === 8) out = await pipe(e.data, new DecompressionStream("deflate-raw"), Math.min(MAX_PART, MAX_TOTAL - this.total)).catch(() => Promise.reject(new BadFile("broken")));
    else throw new BadFile("broken");
    this.total += out.length;
    this.cache.set(name, out);
    return out;
  }

  async text(name: string): Promise<string | null> {
    const b = await this.bytes(name);
    if (!b) return null;
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
    return new TextDecoder().decode(b);
  }

  /** 換掉或新增幾個部分，產生新的檔案；null 是拿掉 */
  async write(changes: Map<string, string | Uint8Array<ArrayBuffer> | null>, type: string): Promise<Blob> {
    const list: Entry[] = [];
    const left = new Map(changes);
    const enc = new TextEncoder();
    const pack = async (name: string, v: string | Uint8Array<ArrayBuffer>): Promise<Entry> => {
      const raw = typeof v === "string" ? enc.encode(v) : v;
      const small = await pipe(raw, new CompressionStream("deflate-raw"));
      const keep = small.length >= raw.length;
      return { name, method: keep ? 0 : 8, crc: crc32(raw), size: raw.length, data: keep ? raw : small, time: 0, date: 0x21 };
    };
    for (const e of this.entries.values()) {
      const v = left.get(e.name);
      if (v === undefined) list.push(e);
      else if (v !== null) list.push(await pack(e.name, v));
      left.delete(e.name);
    }
    for (const [name, v] of left) if (v !== null) list.push(await pack(name, v));
    // [Content_Types].xml 要排第一個
    list.sort((a, b) => Number(b.name === "[Content_Types].xml") - Number(a.name === "[Content_Types].xml"));

    const parts: BlobPart[] = [];
    const central: Uint8Array<ArrayBuffer>[] = [];
    let at = 0;
    for (const e of list) {
      const name = enc.encode(e.name);
      const head = (sig: number, extra: number) => {
        const h = new Uint8Array(extra + name.length);
        const v = new DataView(h.buffer);
        v.setUint32(0, sig, true);
        const o = sig === 0x04034b50 ? 4 : 6;
        if (o === 6) v.setUint16(4, 20, true);
        v.setUint16(o, 20, true);
        v.setUint16(o + 2, 0x800, true); // 檔名是 UTF-8
        v.setUint16(o + 4, e.method, true);
        v.setUint16(o + 6, e.time, true);
        v.setUint16(o + 8, e.date, true);
        v.setUint32(o + 10, e.crc, true);
        v.setUint32(o + 14, e.data.length, true);
        v.setUint32(o + 18, e.size, true);
        v.setUint16(o + 22, name.length, true);
        if (o === 6) v.setUint32(42, at, true);
        h.set(name, extra);
        return h;
      };
      const local = head(0x04034b50, 30);
      central.push(head(0x02014b50, 46));
      parts.push(local, e.data);
      at += local.length + e.data.length;
    }
    const size = central.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22);
    const v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, list.length, true);
    v.setUint16(10, list.length, true);
    v.setUint32(12, size, true);
    v.setUint32(16, at, true);
    return new Blob([...parts, ...central, end], { type });
  }
}
