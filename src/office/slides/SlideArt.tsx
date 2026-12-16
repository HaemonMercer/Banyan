// 畫一張投影片（真正的大小，外面用 transform 縮放）：背景 → 母片 → 版面配置 → 投影片自己的圖形。
import { memo, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { attr, child, el, els, path as down, textOf, walk, type El } from "../xml";
import { boxOf, isShape, parents, placeholder, shapesOf, type Box, type Deck, type Layout, type Slide, type SlideFile } from "./file";
import { background, colorOf, ctxOf, fillOf, isOpen, lineOf, outline, shapeFill, type Ctx, type Paint } from "./style";
import { bullets, TextStyle } from "./text";
import { emptyPic, isNum } from "./plan";
import { Icon } from "../../ui/Icon";
import "./plan.css";

/** 關聯 id → 圖片的網址 */
export function useImage(file: SlideFile, target: string | undefined): string | null | undefined {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!target) return setUrl(null);
    let alive = true;
    void file.pkg.image(target).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [file, target]);
  return url;
}

interface Env {
  file: SlideFile;
  slide: Slide;
  layout?: Layout;
  c: Ctx;
  /** 這一層的關聯 */
  target(rid: string | undefined): string | undefined;
  /** 第幾張（頁碼） */
  no: number;
  /** 空的文字框顯示提示 */
  hints: boolean;
  /** 正在打字的圖形（與格子）：內容換成這個 */
  typing?: { id: string; cell?: string; node: ReactNode };
}

export const SlideArt = memo(function SlideArt({ file, slide, no, hints = false, typing, dim }: { file: SlideFile; slide: Slide; no: number; hints?: boolean; typing?: Env["typing"]; /** 頁碼關著：畫淡一點（編輯主題和版面時） */ dim?: boolean; /** 換了主題、改了版面要重畫 */ look?: Deck["look"]; layout?: Layout }) {
  const layout = file.layoutOf(slide);
  const c = useMemo(() => {
    const base = ctxOf(layout?.master, { colors: {}, fonts: { major: { latin: "", ea: "" }, minor: { latin: "", ea: "" } } });
    // 投影片可以換掉顏色的對應（例如深色的投影片）
    const over = down(slide.root, "p:clrMapOvr", "a:overrideClrMapping") ?? down(layout?.root, "p:clrMapOvr", "a:overrideClrMapping");
    return over ? { ...base, map: over.attrs } : base;
  }, [layout, slide.root]);
  const rel = (list: { id: string; target: string }[] | undefined) => (rid: string | undefined) => list?.find((r) => r.id === rid)?.target;
  const bg = background(slide, layout, c);
  const own: Env = { file, slide, layout, c, no, hints, typing, target: rel(slide.rels) };
  const show = attr(slide.root, "showMasterSp") !== "0";
  const bgRels = bg.part === "slide" ? slide.rels : bg.part === layout?.part ? layout?.rels : layout?.master.rels;
  return (
    <div className="sl-art" style={{ width: file.w, height: file.h, background: bg.css === "none" ? "#fff" : bg.css }}>
      {bg.image && <Fill env={own} paint={bg} target={rel(bgRels)(bg.image)} style={{ inset: 0 }} />}
      {show && layout && attr(layout.root, "showMasterSp") !== "0" && <Layer root={layout.master.root} env={{ ...own, typing: undefined, target: rel(layout.master.rels) }} />}
      {show && layout && <Layer root={layout.root} env={{ ...own, typing: undefined, target: rel(layout.rels) }} />}
      <div className="sl-own">
        {shapesOf(slide.root).map(({ id, e }) => (
          dim && isNum(e) ? <div key={id} style={{ opacity: 0.35 }}><Shape id={id} e={e} env={own} /></div> : <Shape key={id} id={id} e={e} env={own} />
        ))}
      </div>
    </div>
  );
});

/** 母片、版面配置上的裝飾；文字框不畫 */
const Layer = ({ root, env }: { root: El; env: Env }) => (
  <>
    {shapesOf(root).map(({ id, e }) => (placeholder(e) ? null : <Shape key={id} id="" e={e} env={env} />))}
  </>
);

const boxCss = (b: Box): CSSProperties => ({ left: b.x, top: b.y, width: b.w, height: b.h, transform: b.rot ? `rotate(${b.rot}deg)` : undefined });

/** 新舊兩種寫法包在一起的：拿看得懂的那一份 */
export function inner(e: El): El {
  if (e.name !== "mc:AlternateContent") return e;
  const pick = (n: string) => els(child(e, n)).find(isShape);
  return pick("mc:Fallback") ?? pick("mc:Choice") ?? e;
}

function Shape({ id, e: outer, env }: { id: string; e: El; env: Env }) {
  const e = inner(outer);
  const b = boxOf(e, env.layout);
  const data = id ? { "data-shape": id } : {};
  if (e.name === "p:grpSp") {
    const x = down(e, "p:grpSpPr", "a:xfrm");
    const off = child(x, "a:chOff");
    const ext = child(x, "a:chExt");
    const n = (k: El | undefined, a: string) => Number(attr(k, a) ?? 0) / 9525;
    const sx = n(ext, "cx") ? b.w / n(ext, "cx") : 1;
    const sy = n(ext, "cy") ? b.h / n(ext, "cy") : 1;
    return (
      <div className="sl-shape" style={boxCss(b)} {...data}>
        <div className="sl-group" style={{ transform: `${b.flipH || b.flipV ? `translate(${b.flipH ? b.w : 0}px,${b.flipV ? b.h : 0}px) scale(${b.flipH ? -1 : 1},${b.flipV ? -1 : 1}) ` : ""}scale(${sx},${sy}) translate(${-n(off, "x")}px,${-n(off, "y")}px)` }}>
          {e.kids.map((k, i) => (isShape(k) ? <Shape key={i} id={id && e === outer ? `${id}.${i}` : ""} e={k} env={env} /> : null))}
        </div>
      </div>
    );
  }
  if (e.name === "p:graphicFrame") {
    const tbl = down(e, "a:graphic", "a:graphicData", "a:tbl");
    if (tbl) return <div className="sl-shape" style={boxCss(b)} {...data}><Table id={id} tbl={tbl} env={env} /></div>;
    let pic: El | undefined;
    walk(e, (k) => void (k.name === "p:pic" && (pic ??= k)));
    const uri = attr(down(e, "a:graphic", "a:graphicData"), "uri") ?? "";
    return (
      <div className="sl-shape" style={boxCss(b)} {...data}>
        {pic ? <Picture e={pic} b={b} env={env} /> : <div className="sl-only">{uri.includes("chart") ? "圖表" : uri.includes("diagram") ? "SmartArt" : "這個內容只能看"}</div>}
      </div>
    );
  }
  if (e.name === "p:pic") return <div className="sl-shape" style={boxCss(b)} {...data}><Picture e={e} b={b} env={env} /></div>;
  const pr = child(e, "p:spPr");
  const geo = child(pr, "a:prstGeom") || child(pr, "a:custGeom") ? pr : parents(e, env.layout).map((p) => child(p, "p:spPr")).find((p) => child(p, "a:prstGeom"));
  const d = outline(geo, b.w, b.h);
  const up = parents(e, env.layout).map((p) => fillOf(child(p, "p:spPr"), env.c)).find((f) => f);
  const own = fillOf(pr, env.c);
  const paint: Paint = isOpen(geo) ? { css: "none" } : own || !up ? shapeFill(e, env.c) : up;
  const line = lineOf(child(pr, "a:ln") ?? parents(e, env.layout).map((p) => down(p, "p:spPr", "a:ln")).find((l) => l), env.c, down(e, "p:style", "a:lnRef"));
  const flip = b.flipH || b.flipV ? `scale(${b.flipH ? -1 : 1},${b.flipV ? -1 : 1})` : undefined;
  return (
    <div className="sl-shape" style={{ ...boxCss(b), filter: shadow(pr, env.c) }} {...data}>
      <div className="sl-geo" style={{ transform: flip }}>
        {(paint.css !== "none" || paint.image) && <Fill env={env} paint={paint} target={env.target(paint.image)} style={{ inset: 0, clipPath: `path(evenodd, "${d}")` }} />}
        {line && <Stroke d={d} w={b.w} h={b.h} line={line} wide={isOpen(geo)} />}
      </div>
      {env.hints && emptyPic(e) && env.typing?.id !== id ? <PicFrame e={e} env={env} /> : <Text id={id} e={e} tx={child(e, "p:txBody")} env={env} />}
    </div>
  );
}

/** 還沒放圖片的圖片框 */
const PicFrame = ({ e, env }: { e: El; env: Env }) => {
  const words = [e, ...parents(e, env.layout)].map((x) => textOf(child(x, "p:txBody") ?? "").trim()).find((t) => t);
  return (
    <div className="sl-pic">
      <Icon name="image" size={40} />
      <span>{words || "圖片"}</span>
    </div>
  );
};

/** wide：細線旁邊也點得到 */
const Stroke = ({ d, w, h, line, wide }: { d: string; w: number; h: number; wide?: boolean; line: NonNullable<ReturnType<typeof lineOf>> }) => {
  const s = Math.max(3, line.width * 3);
  // 箭頭：照路徑頭尾的方向
  const nums = d.match(/-?[\d.]+(?:e-?\d+)?/g)?.map(Number) ?? [];
  const straight = /^M0 0L/.test(d);
  const a = straight ? (Math.atan2(nums[3], nums[2]) * 180) / Math.PI : 0;
  const tip = `M0 0L${-s} ${-s / 2}V${s / 2}Z`;
  return (
    <svg className="sl-line" width={Math.max(1, w)} height={Math.max(1, h)}>
      {wide && <path d={d} fill="none" stroke="transparent" strokeWidth={Math.max(16, line.width)} />}
      <path d={d} fill="none" stroke={line.color} strokeWidth={line.width} strokeDasharray={line.dash} />
      {line.tail && <path d={tip} fill={line.color} transform={`translate(${w},${h}) rotate(${a})`} />}
      {line.head && <path d={tip} fill={line.color} transform={`rotate(${a + 180})`} />}
    </svg>
  );
};

function shadow(pr: El | undefined, c: Ctx): string | undefined {
  const s = down(pr, "a:effectLst", "a:outerShdw");
  if (!s) return undefined;
  const r = (Number(attr(s, "dir") ?? 0) / 60000) * (Math.PI / 180);
  const dist = Number(attr(s, "dist") ?? 0) / 9525;
  return `drop-shadow(${dist * Math.cos(r)}px ${dist * Math.sin(r)}px ${Number(attr(s, "blurRad") ?? 0) / 19050}px ${colorOf(s, c) ?? "rgba(0,0,0,.4)"})`;
}

function Fill({ env, paint, target, style }: { env: Env; paint: Paint; target?: string; style: CSSProperties }) {
  const url = useImage(env.file, target);
  return <div className="sl-fill" style={{ ...style, opacity: paint.image ? paint.alpha : undefined, background: paint.image ? (url ? `center / cover no-repeat url("${url}")` : undefined) : paint.css }} />;
}

function Picture({ e, b, env }: { e: El; b: Box; env: Env }) {
  const fill = child(e, "p:blipFill");
  const url = useImage(env.file, env.target(attr(child(fill, "a:blip"), "r:embed")));
  const src = child(fill, "a:srcRect");
  const [l, t, r, bt] = ["l", "t", "r", "b"].map((k) => Number(attr(src, k) ?? 0) / 100000);
  const pr = child(e, "p:spPr");
  const d = outline(pr, b.w, b.h);
  const line = lineOf(child(pr, "a:ln"), env.c);
  if (url === null) return <div className="sl-only">不支援的圖片</div>;
  const w = b.w / Math.max(0.01, 1 - l - r);
  const h = b.h / Math.max(0.01, 1 - t - bt);
  return (
    <div className="sl-geo" style={{ transform: b.flipH || b.flipV ? `scale(${b.flipH ? -1 : 1},${b.flipV ? -1 : 1})` : undefined, filter: shadow(pr, env.c) }}>
      <div className="sl-fill" style={{ inset: 0, overflow: "hidden", clipPath: `path("${d}")` }}>{url && <img src={url} alt="" draggable={false} style={{ position: "absolute", left: -l * w, top: -t * h, width: w, height: h, maxWidth: "none" }} />}</div>
      {line && <Stroke d={d} w={b.w} h={b.h} line={line} />}
    </div>
  );
}

const px = (v: string | undefined, d: number) => (v === undefined ? d : Number(v) / 9525);

/** 文字框的版面：內距、垂直對齊、直排 */
export function bodyCss(body: El | undefined): CSSProperties {
  const a = body?.attrs ?? {};
  const vert = a.vert && a.vert !== "horz";
  return {
    padding: `${px(a.tIns, 4.8)}px ${px(a.rIns, 9.6)}px ${px(a.bIns, 4.8)}px ${px(a.lIns, 9.6)}px`,
    justifyContent: a.anchor === "ctr" ? "center" : a.anchor === "b" ? "flex-end" : "flex-start",
    whiteSpace: a.wrap === "none" ? "pre" : "pre-wrap",
    writingMode: vert ? (a.vert === "vert270" ? "sideways-lr" : "vertical-rl") as CSSProperties["writingMode"] : undefined,
  };
}

const SAMPLES = ["第二層", "第三層"].map((t, i) => el("a:p", {}, [el("a:pPr", { lvl: i + 1 }), el("a:r", {}, [el("a:t", {}, [t])])]));
function Text({ id, e, tx, env, cell, style: given }: { id: string; e?: El; tx: El | undefined; env: Env; cell?: string; style?: TextStyle }) {
  const s = useMemo(() => given ?? new TextStyle(env.c, e, tx, env.layout), [given, env.c, e, tx, env.layout]);
  if (!tx) return null;
  const on = env.typing && env.typing.id === id && env.typing.cell === cell && id;
  const ps = els(tx, "a:p");
  const empty = !ps.some((p) => els(p).some((k) => k.name === "a:r" || k.name === "a:fld" || k.name === "a:br"));
  const hint = empty && !on && env.hints && e && placeholder(e) ? parents(e, env.layout)[0] : undefined;
  const own = hint ? els(child(hint, "p:txBody"), "a:p").slice(0, 1) : ps;
  // 編輯版面：內文框沒寫到的層也畫出來，才看得到那一層的樣子
  const more = ["p:sldLayout", "p:sldMaster"].includes(env.slide.root.name) && id && e && !on && env.hints && ["body", "obj"].includes(attr(placeholder(e), "type") ?? "body") && placeholder(e) ? SAMPLES.filter((_, i) => !own.some((p) => Number(attr(child(p, "a:pPr"), "lvl") ?? 0) === i + 1)) : [];
  const list = more.length ? [...own, ...more] : own;
  const marks = bullets(list.map((p) => ({ ...s.paraOf(child(p, "a:pPr")), empty: !els(p, "a:r").length && !els(p, "a:fld").length })));
  return (
    <div className={`sl-text${hint ? " hint" : ""}`} style={cell ? undefined : bodyCss(s.body)}>
      {on
        ? env.typing!.node
        : list.map((p, i) => {
            const end = child(p, "a:endParaRPr");
            const kids = els(p).filter((k) => ["a:r", "a:fld", "a:br"].includes(k.name));
            return (
              <p key={i} className={i >= own.length ? "sl-sample" : undefined} data-bu={marks[i] || undefined} ref={(d) => void (d && (d.style.cssText = s.paraCss(child(p, "a:pPr"), kids.length || !end ? undefined : s.run(end).size)))}>
                {kids.map((k, j) =>
                  k.name === "a:br" ? (
                    <br key={j} />
                  ) : (
                    <span key={j} ref={(d) => void (d && (d.style.cssText = s.runCss(s.run(child(k, "a:rPr")))))}>
                      {k.name === "a:fld" && attr(k, "type") === "slidenum" ? env.no : textOf(child(k, "a:t") ?? "")}
                    </span>
                  ),
                )}
                {!kids.length && "​"}
              </p>
            );
          })}
    </div>
  );
}

/** 表格。樣式沒有寫在檔案裡的（內建樣式），照最常見的「中等深淺 2」畫 */
function Table({ id, tbl, env }: { id: string; tbl: El; env: Env }) {
  const pr = child(tbl, "a:tblPr");
  const cols = els(child(tbl, "a:tblGrid"), "a:gridCol").map((c) => Number(attr(c, "w")) / 9525);
  const styled = !!child(pr, "a:tableStyleId") && textOf(child(pr, "a:tableStyleId")!) !== "{5940675A-B579-460E-94D1-54222C63F5DA}" && textOf(child(pr, "a:tableStyleId")!) !== "{2D5ABB26-0587-4C30-8999-92F81FD0307C}";
  const grid = textOf(child(pr, "a:tableStyleId") ?? "") === "{5940675A-B579-460E-94D1-54222C63F5DA}";
  const head = attr(pr, "firstRow") === "1";
  const band = attr(pr, "bandRow") === "1";
  const accent = `#${env.c.theme.colors.accent1 ?? "4472C4"}`;
  return (
    <table className="sl-table" style={{ width: cols.reduce((a, b) => a + b, 0) }}>
      <colgroup>{cols.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
      <tbody>
        {els(tbl, "a:tr").map((r, y) => (
          <tr key={y} style={{ height: Number(attr(r, "h")) / 9525 }}>
            {els(r, "a:tc").map((t, x) => {
              if (attr(t, "hMerge") === "1" || attr(t, "vMerge") === "1") return null;
              const cp = child(t, "a:tcPr");
              const top = styled && head && y === 0;
              const own = fillOf(cp, env.c);
              const bg = own ? own.css : top ? accent : styled ? `color-mix(in srgb, ${accent} ${band && (y - (head ? 1 : 0)) % 2 === 0 ? 40 : 20}%, white)` : "none";
              const edge = (k: string) => {
                const ln = child(cp, k);
                const l = ln ? lineOf(ln, env.c) : null;
                return l ? `${l.width}px ${!l.dash ? "solid" : Number(l.dash.split(" ")[0]) <= l.width ? "dotted" : "dashed"} ${l.color}` : ln ? "none" : styled ? "1.3px solid #fff" : grid ? "1.3px solid #000" : "none";
              };
              return (
                <td
                  key={x}
                  data-cell={id ? `${y},${x}` : undefined}
                  colSpan={Number(attr(t, "gridSpan") ?? 1)}
                  rowSpan={Number(attr(t, "rowSpan") ?? 1)}
                  style={{
                    background: bg === "none" ? undefined : bg,
                    // 縮放後相鄰兩格的底色中間會露出一條縫
                    boxShadow: bg.endsWith(",1)") && edge("a:lnR") === "none" && x + Number(attr(t, "gridSpan") ?? 1) < cols.length ? `0.6px 0 0 ${bg}` : undefined,
                    borderLeft: edge("a:lnL"), borderRight: edge("a:lnR"), borderTop: edge("a:lnT"), borderBottom: edge("a:lnB"),
                    verticalAlign: { ctr: "middle", b: "bottom" }[attr(cp, "anchor") ?? ""] ?? "top",
                    padding: `${px(attr(cp, "marT"), 4.8)}px ${px(attr(cp, "marR"), 9.6)}px ${px(attr(cp, "marB"), 4.8)}px ${px(attr(cp, "marL"), 9.6)}px`,
                  }}
                >
                  <div className={top ? "sl-th" : undefined}>
                    <Text id={id} tx={child(t, "a:txBody")} env={env} cell={`${y},${x}`} />
                  </div>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
