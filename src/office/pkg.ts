// Office 檔的套件：每個部分之間的關聯（.rels）、內容類型，改過的部分記在 changes，存檔時一次寫出去。
import { attr, child, el, els, parseXml, withKids, writeXml, type El, type Xml } from "./xml";
import { BadFile, Zip } from "./zip";

export interface Rel {
  id: string;
  /** 類型的最後一段：image、hyperlink、slide… */
  type: string;
  target: string;
  /** 連到外面的（網址） */
  external: boolean;
  /** 完整的類型 */
  full: string;
}

export const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const IMAGE_MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp" };

/** ppt/slides/slide1.xml 的關聯檔在 ppt/slides/_rels/slide1.xml.rels */
const relsName = (part: string) => part.replace(/([^/]*)$/, "_rels/$1.rels");

/** 從 part 的位置解開相對路徑 */
export function resolve(part: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const out = part.split("/").slice(0, -1);
  for (const s of target.split("/")) {
    if (s === "..") out.pop();
    else if (s !== ".") out.push(s);
  }
  return out.join("/");
}

export class Package {
  readonly zip: Zip;
  readonly main: string;
  private changes = new Map<string, string | Uint8Array<ArrayBuffer> | null>();
  private relCache = new Map<string, Rel[]>();
  private urls = new Map<string, string>();

  private constructor(zip: Zip, main: string) {
    this.zip = zip;
    this.main = main;
  }

  static async open(buf: ArrayBuffer): Promise<Package> {
    const zip = Zip.read(buf);
    const p = new Package(zip, "");
    const main = (await p.rels("")).find((r) => r.type === "officeDocument");
    if (!main || !zip.has(main.target)) throw new BadFile("broken");
    return Object.assign(p, { main: main.target });
  }

  async text(name: string): Promise<string | null> {
    const c = this.changes.get(name);
    if (c === null) return null;
    if (c !== undefined) return typeof c === "string" ? c : new TextDecoder().decode(c);
    return this.zip.text(name);
  }
  async xml(name: string | undefined): Promise<Xml | null> {
    const t = name ? await this.text(name) : null;
    return t === null ? null : parseXml(t);
  }
  has = (name: string) => (this.changes.has(name) ? this.changes.get(name) !== null : this.zip.has(name));
  set = (name: string, v: string | Uint8Array<ArrayBuffer> | null) => void this.changes.set(name, v);

  async rels(part: string): Promise<Rel[]> {
    const had = this.relCache.get(part);
    if (had) return had;
    const x = await this.xml(part ? relsName(part) : "_rels/.rels");
    const list = els(x?.root).map((r): Rel => {
      const external = attr(r, "TargetMode") === "External";
      const target = attr(r, "Target") ?? "";
      return { id: attr(r, "Id") ?? "", type: (attr(r, "Type") ?? "").split("/").pop()!, target: external ? target : resolve(part, target), external, full: attr(r, "Type") ?? "" };
    });
    this.relCache.set(part, list);
    return list;
  }
  /** 已經讀過的關聯 */
  relOf = (part: string, id: string | undefined) => (id ? this.relCache.get(part)?.find((r) => r.id === id) : undefined);

  /** 加一個關聯，回傳 id；同一個目標已經有就用原本的 */
  async addRel(part: string, type: string, target: string, external = false): Promise<string> {
    const list = await this.rels(part);
    const had = list.find((r) => r.type === type && r.target === target && r.external === external);
    if (had) return had.id;
    let n = list.length + 1;
    while (list.some((r) => r.id === `rId${n}`)) n++;
    const id = `rId${n}`;
    const file = relsName(part);
    const x = (await this.xml(file)) ?? { head: "", root: el("Relationships", { xmlns: "http://schemas.openxmlformats.org/package/2006/relationships" }) };
    const full = type === "commentsExtended" ? "http://schemas.microsoft.com/office/2011/relationships/commentsExtended" : `${REL_NS}/${type}`;
    const rel = el("Relationship", { Id: id, Type: full, Target: external ? target : `/${target}`, TargetMode: external ? "External" : undefined });
    this.set(file, writeXml({ head: x.head, root: withKids(x.root, [...x.root.kids, rel]) }));
    list.push({ id, type, target, external, full });
    return id;
  }

  /** 整份關聯檔的內容（新的投影片用） */
  static relsFile(part: string, list: Rel[]): [string, string] {
    const root = el(
      "Relationships",
      { xmlns: "http://schemas.openxmlformats.org/package/2006/relationships" },
      list.map((r) => el("Relationship", { Id: r.id, Type: r.full, Target: r.external ? r.target : `/${r.target}`, TargetMode: r.external ? "External" : undefined })),
    );
    return [relsName(part), writeXml({ head: "", root })];
  }

  /** 新的部分要在 [Content_Types].xml 裡登記 */
  async addType(name: string, type: string) {
    const x = (await this.xml("[Content_Types].xml"))!;
    const ext = name.split(".").pop()!.toLowerCase();
    const byExt = type.startsWith("image/");
    if (els(x.root).some((k) => (byExt ? attr(k, "Extension")?.toLowerCase() === ext : attr(k, "PartName") === `/${name}`))) return;
    const k: El = byExt ? el("Default", { Extension: ext, ContentType: type }) : el("Override", { PartName: `/${name}`, ContentType: type });
    this.set("[Content_Types].xml", writeXml({ head: x.head, root: withKids(x.root, byExt ? [k, ...x.root.kids] : [...x.root.kids, k]) }));
  }

  /** 加一張圖片，回傳部分的名字 */
  async addImage(dir: string, blob: Blob): Promise<string> {
    const ext = Object.entries(IMAGE_MIME).find(([, m]) => m === blob.type)?.[0] ?? "png";
    let n = 1;
    while (this.has(`${dir}/media/banyan${n}.${ext}`)) n++;
    const name = `${dir}/media/banyan${n}.${ext}`;
    this.set(name, new Uint8Array(await blob.arrayBuffer()));
    await this.addType(name, blob.type || "image/png");
    return name;
  }

  names = () => [...new Set([...this.zip.names(), ...this.changes.keys()])].filter(this.has);

  /** 把另一份檔案的圖片抄過來，格式照舊；沒有這張或不是圖片是 null */
  async take(from: Package, name: string): Promise<string | null> {
    if (from === this) return name;
    const c = from.changes.get(name);
    const data = !from.has(name) ? null : c && typeof c !== "string" ? c : await from.zip.bytes(name);
    const ext = name.split(".").pop()!.toLowerCase();
    const type = IMAGE_MIME[ext] ?? attr(els((await from.xml("[Content_Types].xml"))?.root).find((k) => attr(k, "Extension")?.toLowerCase() === ext || attr(k, "PartName") === `/${name}`), "ContentType");
    if (!data || !type?.startsWith("image/")) return null;
    const dir = this.main.split("/")[0];
    let n = 1;
    while (this.has(`${dir}/media/banyan${n}.${ext}`)) n++;
    const to = `${dir}/media/banyan${n}.${ext}`;
    this.set(to, data);
    await this.addType(to, type);
    return to;
  }

  /** 圖片的內容（貼到別份簡報用） */
  async imageBlob(name: string): Promise<Blob | null> {
    const mime = IMAGE_MIME[name.split(".").pop()!.toLowerCase()];
    const c = this.changes.get(name);
    const data = mime && this.has(name) ? (c && typeof c !== "string" ? c : await this.zip.bytes(name)) : null;
    return data ? new Blob([data], { type: mime }) : null;
  }

  /** 圖片的網址；瀏覽器畫不出來的（EMF、WMF）是 null */
  async image(name: string): Promise<string | null> {
    const had = this.urls.get(name);
    if (had) return had;
    const mime = IMAGE_MIME[name.split(".").pop()!.toLowerCase()];
    if (!mime || !this.has(name)) return null;
    const c = this.changes.get(name);
    const data = c && typeof c !== "string" ? c : await this.zip.bytes(name);
    if (!data) return null;
    const url = URL.createObjectURL(new Blob([data], { type: mime }));
    this.urls.set(name, url);
    return url;
  }

  save = (type: string, extra: Map<string, string | Uint8Array<ArrayBuffer> | null> = new Map()) => this.zip.write(new Map([...this.changes, ...extra]), type);

  close() {
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls.clear();
  }
}

/** 佈景主題的顏色與字型（Word、PowerPoint 共用） */
export interface Theme {
  colors: Record<string, string>;
  fonts: Record<"major" | "minor", { latin: string; ea: string }>;
  /** 檔案裡沒有主題，這些是預設的 */
  none?: true;
}

export function readTheme(x: Xml | null): Theme {
  const colors: Record<string, string> = { dk1: "000000", lt1: "FFFFFF", dk2: "44546A", lt2: "E7E6E6", accent1: "4472C4", accent2: "ED7D31", accent3: "A5A5A5", accent4: "FFC000", accent5: "5B9BD5", accent6: "70AD47", hlink: "0563C1", folHlink: "954F72" };
  const parts = child(x?.root, "a:themeElements");
  for (const c of els(child(parts, "a:clrScheme"))) {
    const v = els(c)[0];
    const hex = attr(v, "lastClr") ?? attr(v, "val");
    if (hex && /^[0-9a-f]{6}$/i.test(hex)) colors[c.name.slice(2)] = hex.toUpperCase();
  }
  const font = (kind: "major" | "minor") => {
    const f = child(child(parts, "a:fontScheme"), `a:${kind}Font`);
    const hant = els(f, "a:font").find((k) => attr(k, "script") === "Hant");
    return { latin: attr(child(f, "a:latin"), "typeface") ?? "", ea: attr(child(f, "a:ea"), "typeface") || attr(hant, "typeface") || "" };
  };
  return { colors, fonts: { major: font("major"), minor: font("minor") }, ...(!parts && { none: true }) };
}

const SERIF = /ming|song|宋|明體|times|garamond|georgia|cambria|serif|palatino|book|roman/i;
const KAI = /楷|kai/i;
/** 字型名字變成 CSS 的 font-family；沒有這個字型時用風格接近的代替 */
export function fontStack(...names: (string | undefined)[]): string {
  const list = [...new Set(names.filter((n): n is string => !!n))];
  if (!list.length) return "";
  const key = list[list.length - 1] + list[0];
  const back = KAI.test(key) ? '"Kaiti TC", "BiauKai", "Noto Serif TC", serif' : SERIF.test(key) ? '"Songti TC", "Noto Serif TC", serif' : '"PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif';
  return `${list.map((n) => `"${n.replace(/["\\\n]/g, "")}"`).join(", ")}, ${back}`;
}
