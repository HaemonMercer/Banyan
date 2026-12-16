// 一份打開的 Word 檔：讀進來、給編輯器用的文件、寫回檔案。
import { DOMSerializer, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { DOCX, Package, readTheme } from "../pkg";
import { attr, child, el, els, parseBit, setChild, textOf, withKids, writeXml, xmlText, type El, type Xml } from "../xml";
import { BadFile, Zip } from "../zip";
import { pageOf, Reader } from "./read";
import { Comments, notesOf, rangesOf } from "./comments";
import { blobCites } from "../../store/media";
import { countCites, prefsOf, withPrefs } from "./cite";
import { leafText, NEW_LINK, pageOfSection, wordSchema, type Look, type PageSetup } from "./schema";
import { Numbering, Styles } from "./styles";
import { usedStyles } from "./tableStyle";
import { paperSect, Writer } from "./write";

export class WordFile {
  readonly schema: Schema;
  readonly doc: PMNode;
  /** 唯讀的檔案（限制編輯） */
  readonly locked: boolean;
  /** 頁首、頁尾：關聯 id → 內容 */
  readonly parts = new Map<string, PMNode[]>();

  private constructor(
    readonly pkg: Package,
    readonly look: Look,
    readonly numbering: Numbering,
    private xml: Xml,
    private reader: Reader,
    private comments: Comments,
    private settings: { name: string; xml: Xml | null },
    locked: boolean,
    /** 檔案限制「只能追蹤修訂」：不能關掉追蹤，也不能接受、拒絕 */
    readonly forced: boolean,
    /** 檔案的自訂屬性：引用格式寫在裡面 */
    private custom: { name: string; xml: Xml | null },
  ) {
    this.schema = reader.schema;
    const doc = reader.document(child(xml.root, "w:body")!);
    this.doc = doc.type.create({ notes: JSON.stringify(comments.list), track: forced || onOff(settings.xml, "w:trackRevisions"), tail: this.tail, cite: prefsOf(custom.xml, doc) }, doc.content);
    this.locked = locked;
  }

  /** 最後一節的設定（原檔的） */
  private get tail() {
    const last = els(child(this.xml.root, "w:body")).pop();
    return last?.name === "w:sectPr" ? xmlText(last) : "";
  }

  static async open(data: Blob | ArrayBuffer): Promise<WordFile> {
    const pkg = await Package.open(data instanceof Blob ? await data.arrayBuffer() : data);
    const xml = await pkg.xml(pkg.main);
    const body = child(xml?.root, "w:body");
    if (!xml || !body) throw new BadFile("broken");
    const rels = await pkg.rels(pkg.main);
    const part = (type: string) => rels.find((r) => r.type === type)?.target;
    const theme = readTheme(await pkg.xml(part("theme")));
    const styles = new Styles(await pkg.xml(part("styles")), theme);
    const numbering = new Numbering(await pkg.xml(part("numbering")), styles);
    const settings = await pkg.xml(part("settings"));
    const props = (await pkg.rels("")).find((r) => r.type === "custom-properties")?.target;
    const guard = child(settings?.root, "w:documentProtection");
    const sect = els(body, "w:sectPr")[0];
    const dg = child(sect, "w:docGrid");
    const type = attr(dg, "w:type");
    const grid = type === "lines" || type === "linesAndChars" ? Number(attr(dg, "w:linePitch") ?? 0) / 20 : 0;
    const look: Look = { styles, urls: new Map(), grid };
    for (const r of rels) if (r.type === "image" && !r.external) {
      const u = await pkg.image(r.target);
      if (u) look.urls.set(r.id, u);
    }
    const schema = wordSchema(look);
    const guarded = ["1", "true", "on"].includes(attr(guard, "w:enforcement") ?? "") && attr(guard, "w:edit") !== "none";
    const forced = guarded && attr(guard, "w:edit") === "trackedChanges";
    const f = new WordFile(pkg, look, numbering, xml, new Reader(schema, styles, pkg, pkg.main), await Comments.read(pkg), { name: part("settings") ?? pkg.main.replace(/[^/]*$/, "settings.xml"), xml: settings }, guarded && !forced, forced, { name: props ?? "docProps/custom.xml", xml: await pkg.xml(props) });
    for (const r of rels) {
      if (r.type !== "header" && r.type !== "footer") continue;
      const x = await pkg.xml(r.target).catch(() => null);
      if (!x) continue;
      await pkg.rels(r.target);
      const own = new Map<string, string>();
      for (const i of await pkg.rels(r.target)) if (i.type === "image" && !i.external) {
        const u = await pkg.image(i.target);
        if (u) own.set(i.id, u);
      }
      const s = own.size ? wordSchema({ ...look, urls: own }) : schema;
      f.parts.set(r.id, new Reader(s, styles, pkg, r.target).blocks(x.root));
    }
    return f;
  }

  /** 頁首、頁尾畫出來；頁碼換成這一頁的 */
  partDom(rid: string | undefined, page: number, pages: number): DocumentFragment | null {
    const nodes = rid ? this.parts.get(rid) : undefined;
    if (!nodes?.length) return null;
    const out = document.createDocumentFragment();
    for (const n of nodes) out.append(DOMSerializer.fromSchema(n.type.schema).serializeNode(n));
    out.querySelectorAll(".wd-raw.page").forEach((e) => {
      if (!e.classList.contains("instr")) return void (e.textContent = String(page));
      fill(e, String(page));
    });
    out.querySelectorAll(".wd-raw.pages").forEach((e) => fill(e, String(pages)));
    return out;
  }

  /** 加一張圖片，回傳編輯器的節點 */
  async image(blob: Blob, w: number, h: number): Promise<PMNode> {
    const name = await this.pkg.addImage("word", blob);
    const rid = await this.pkg.addRel(this.pkg.main, "image", name);
    this.look.urls.set(rid, (await this.pkg.image(name))!);
    return this.schema.nodes.image.create({ xml: pictureXml(rid, w, h), rid, w, h });
  }

  async save(doc: PMNode): Promise<Blob> {
    const { root, head } = this.xml;
    const body = child(root, "w:body")!;
    const old = els(body).pop();
    const kept = old?.name === "w:sectPr";
    const changed = doc.attrs.tail !== this.tail && !!doc.attrs.tail;
    const tail = changed ? parseBit(doc.attrs.tail as string) : kept ? old : undefined;
    // 自己加的連結：網址寫進關聯檔
    const hrefs = new Set<string>();
    doc.descendants((n) => n.marks.forEach((m) => m.type.name === "link" && m.attrs.open === NEW_LINK && hrefs.add(m.attrs.href as string)));
    const links = new Map<string, string>();
    for (const h of hrefs) links.set(h, await this.pkg.addRel(this.pkg.main, "hyperlink", h, true));
    const raw: El = { name: "w:x", attrs: {}, kids: [], raw: new Writer(this.reader.origins, this.doc, links, this.look.styles).body(doc) };
    const last = pageOfSection(doc.lastChild);
    const next = setChild(root, "w:body", withKids(body, tail ? [raw, paperSect(tail, last)] : last.own ? [raw, paperSect(el("w:sectPr"), last)] : [raw]));
    const extra = new Map<string, string>([[this.pkg.main, writeXml({ head, root: next })]]);
    // 框到的字都刪掉的註解，一起刪掉
    const [before, now] = [rangesOf(this.doc), rangesOf(doc)];
    const notes = doc.attrs.notes ? notesOf(doc) : this.comments.list;
    const gone = new Set(notes.filter((n) => !now.has(n.id) && (before.has(n.id) || !this.comments.list.some((x) => x.id === n.id))).map((n) => n.id));
    (await this.comments.write(notes, gone)).forEach((v, k) => extra.set(k, v));
    // 追蹤修訂的開關；改過一次之後每次都寫
    if (doc.attrs.track !== this.doc.attrs.track || this.flipped) {
      this.flipped = true;
      const { name, xml } = this.settings;
      const root = xml?.root ?? el("w:settings", { "xmlns:w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main" });
      extra.set(name, writeXml({ head: xml?.head ?? "", root: setChild(root, "w:trackRevisions", doc.attrs.track ? el("w:trackRevisions") : null, SETTINGS) }));
      await this.pkg.addRel(this.pkg.main, "settings", name);
      await this.pkg.addType(name, "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml");
    }
    // 引用格式；改過一次之後每次都寫
    if (doc.attrs.cite !== this.doc.attrs.cite || this.styled) {
      this.styled = true;
      const { name, xml } = this.custom;
      extra.set(name, writeXml(withPrefs(xml, doc.attrs.cite as string)));
      await this.pkg.addRel("", "custom-properties", name);
      await this.pkg.addType(name, "application/vnd.openxmlformats-officedocument.custom-properties+xml");
    }
    if (this.numbering.dirty) {
      const had = (await this.pkg.rels(this.pkg.main)).find((r) => r.type === "numbering")?.target ?? "word/numbering.xml";
      await this.pkg.addRel(this.pkg.main, "numbering", had);
      if (!this.pkg.has(had)) await this.pkg.addType(had, "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml");
      extra.set(had, writeXml(this.numbering.file!));
    }
    const styles = this.look.styles.with(usedStyles(this, doc));
    if (styles) {
      const had = (await this.pkg.rels(this.pkg.main)).find((r) => r.type === "styles")?.target ?? "word/styles.xml";
      await this.pkg.addRel(this.pkg.main, "styles", had);
      if (!this.pkg.has(had)) await this.pkg.addType(had, "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml");
      extra.set(had, writeXml(styles));
    }
    const blob = await this.pkg.save(DOCX, extra);
    // 存檔前再讀一次：打得開、區塊的數量對，才算數
    const again = await Package.open(await blob.arrayBuffer());
    const x = await again.xml(again.main);
    const count = (b: El | undefined) => els(b).length;
    const made = child(x?.root, "w:body");
    if (!made || (doc.childCount && !count(made))) throw new Error("存檔後打不開");
    blobCites.set(blob, countCites(doc));
    return blob;
  }

  private flipped = false;
  private styled = false;

  close() {
    this.pkg.close();
  }
}

const onOff = (x: Xml | null, name: string) => {
  const e = child(x?.root, name);
  return !!e && !["0", "false", "off"].includes(attr(e, "w:val") ?? "");
};
/** 設定檔裡，追蹤修訂和它後面的項目 */
const SETTINGS =
  "w:trackRevisions w:doNotTrackMoves w:doNotTrackFormatting w:documentProtection w:autoFormatOverride w:styleLockTheme w:styleLockQFSet w:defaultTabStop w:autoHyphenation w:consecutiveHyphenLimit w:hyphenationZone w:doNotHyphenateCaps w:showEnvelope w:summaryLength w:clickAndTypeStyle w:defaultTableStyle w:evenAndOddHeaders w:bookFoldRevPrinting w:bookFoldPrinting w:bookFoldPrintingSheets w:drawingGridHorizontalSpacing w:drawingGridVerticalSpacing w:displayHorizontalDrawingGridEvery w:displayVerticalDrawingGridEvery w:doNotUseMarginsForDrawingGridOrigin w:drawingGridHorizontalOrigin w:drawingGridVerticalOrigin w:doNotShadeFormData w:noPunctuationKerning w:characterSpacingControl w:printTwoOnOne w:strictFirstAndLastChars w:noLineBreaksAfter w:noLineBreaksBefore w:savePreviewPicture w:doNotValidateAgainstSchema w:saveInvalidXml w:ignoreMixedContent w:alwaysShowPlaceholderText w:doNotDemarcateInvalidXml w:saveXmlDataOnly w:useXSLTWhenSaving w:saveThroughXslt w:showXMLTags w:alwaysMergeEmptyNamespace w:updateFields w:hdrShapeDefaults w:footnotePr w:endnotePr w:compat w:docVars w:rsids m:mathPr w:attachedSchema w:themeFontLang w:clrSchemeMapping w:doNotIncludeSubdocsInStats w:doNotAutoCompressPictures w:forceUpgrade w:captions w:readModeInkLockDown w:smartTagType sl:schemaLibrary w:shapeDefaults w:doNotEmbedSmartTags w:decimalSymbol w:listSeparator".split(" ");

function fill(e: Element, text: string) {
  // 功能變數的結果：separate 到 end 中間的字
  let n: Element | null = e;
  let on = false;
  let done = false;
  while ((n = n.nextElementSibling)) {
    const k = n.querySelector(".wd-raw") ?? n;
    if (k.classList.contains("fld-separate")) on = true;
    else if (k.classList.contains("fld-end")) break;
    else if (on) {
      const at = n.querySelector("span") ?? n;
      at.textContent = done ? "" : text;
      done = true;
    }
  }
}

const pictureXml = (rid: string, w: number, h: number) => {
  const cx = Math.round(w * 9525);
  const cy = Math.round(h * 9525);
  const id = Math.floor(Math.random() * 1e8) + 1;
  return (
    `<w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="圖片 ${id}"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="圖片 ${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`
  );
};

/** 一份空白的 Word：A4、邊界 2.54 公分、內文 12 點 */
export async function blankWord(): Promise<Blob> {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const top = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const heading = (n: number, size: number) =>
    `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${n === 1 ? 360 : 240}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  const styles =
    `${top}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="新細明體" w:cs="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-TW"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading(1, 40)}${heading(2, 32)}${heading(3, 28)}` +
    `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="480" w:right="480"/></w:pPr><w:rPr><w:color w:val="595959"/></w:rPr></w:style></w:styles>`;
  const parts = new Map<string, string>([
    ["[Content_Types].xml", `${top}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${DOCX}.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ["_rels/.rels", `${top}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
    ["docProps/core.xml", coreXml()],
    ["word/document.xml", `${top}<w:document ${W}><w:body><w:p/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>`],
    ["word/styles.xml", styles],
    ["word/_rels/document.xml.rels", `${top}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
  ]);
  return Zip.empty().write(parts, DOCX);
}

/** 檔案屬性裡放一個隨機的識別碼：兩份空白檔不會變成媒體庫裡的同一份 */
export const coreXml = () =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:identifier>${crypto.randomUUID()}</dc:identifier><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`;

/** 段落的純文字（大綱、字數、測試用），不含修訂裡刪掉的字 */
export function plain(n: PMNode): string {
  let out = "";
  let first = true;
  n.nodesBetween(0, n.content.size, (k) => {
    // 參考文獻是自動產生的，不算在整份的字裡
    if (k.type.name === "paragraph" && k.attrs.bib !== null) return false;
    if (k.isTextblock) first ? (first = false) : (out += "\n");
    if (k.marks.some((m) => m.type.name === "del")) return false;
    out += k.isText ? k.text : leafText(k);
    return true;
  });
  return out;
}
export { pageOf, el, textOf, type PageSetup };
