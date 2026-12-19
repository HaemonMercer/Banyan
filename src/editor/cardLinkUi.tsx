// 雙向連結在畫面上的部分：連結的樣子、編輯器裡的連結、@ 選單（spec「雙向連結（@）」，設計圖 25–25d）。
import { akaHit, altNames, type Csl } from "../refs/csl";
import type { Editor } from "@tiptap/core";
import { DOMSerializer, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import type * as Y from "yjs";
import * as A from "../store/actions";
import type { Store } from "../store/doc";
import { useApp, useSnapshot } from "../ui/app-state";
import { Icon, iconSvg } from "../ui/Icon";
import { mentionKey, type SlashKeys, type TriggerState } from "./blockUi";
import { useTriggerMenu } from "./BlockTools";
import { CARD_LINK, CardLink } from "./cardLink";
import { linkName, linkTarget } from "./markdown";

// ── 連結的樣子 ──

function fillLink(dom: HTMLElement, doc: Y.Doc | null, id: string) {
  const target = linkTarget(doc, id);
  const text = linkName(target, doc);
  dom.className = `card-link${target === null ? " dead" : target ? "" : " unnamed"}`;
  dom.dataset.cardLink = id;
  if (dom.title !== text) dom.title = text;
  const name = document.createElement("span");
  name.textContent = text;
  // ⁠：圖示和名字的第一個字不會被斷成兩行
  if (target === null) dom.replaceChildren(name);
  else {
    dom.innerHTML = iconSvg("card");
    dom.append("⁠", name);
  }
}

/** 把文件畫成 HTML 時連結怎麼畫：畫面上是圖示加名字，複製出去是「@名字」 */
export function linkSerializer(schema: Schema, doc: Y.Doc | null, mode: "view" | "copy"): DOMSerializer {
  const nodes = {
    ...DOMSerializer.nodesFromSchema(schema),
    [CARD_LINK]: (node: PMNode) => {
      const dom = document.createElement("span");
      if (mode === "view") fillLink(dom, doc, node.attrs.id);
      else {
        dom.dataset.cardLink = node.attrs.id;
        dom.textContent = `@${linkName(linkTarget(doc, node.attrs.id), doc)}`;
      }
      return dom;
    },
  };
  return new DOMSerializer(nodes, DOMSerializer.marksFromSchema(schema));
}

/** 編輯器用的連結節點：名字跟著資料更新 */
export const editorCardLink = (store: Store) =>
  CardLink.extend({
    addNodeView() {
      return ({ node }) => {
        const dom = document.createElement("span");
        const id = node.attrs.id as string;
        let shown: string | null | undefined;
        const draw = () => {
          const target = linkTarget(store.doc, id);
          if (target === shown) return;
          shown = target;
          fillLink(dom, store.doc, id);
        };
        draw();
        const off = store.subscribe(draw);
        return { dom, ignoreMutation: () => true, destroy: () => void off() };
      };
    },
  });

/** 畫面上這個元素是不是（還在的）連結；是的話回傳對方卡片的 id */
export function linkAt(target: EventTarget | null): string | null {
  const el = target instanceof Element ? target.closest<HTMLElement>(".card-link:not(.dead)") : null;
  return el?.dataset.cardLink ?? null;
}

// ── @ 選單 ──

/** aka：靠文獻的其他名字對上的，名字後面寫「又名 …」 */
type Choice = { kind: "card"; id: string; name: string; aka?: string } | { kind: "new"; name: string };
const RECENT = 8;
const MAX = 30;

export function cardChoices(cards: { id: string; name: string; updatedAt: number; ref?: Csl }[], self: string | null, query: string): Choice[] {
  const named = cards.filter((c) => c.name).sort((a, b) => b.updatedAt - a.updatedAt);
  const others = named.filter((c) => c.id !== self);
  const q = query.trim().toLowerCase();
  const toChoice = (c: { id: string; name: string; ref?: Csl }): Choice => {
    const aka = akaHit(c.ref, q);
    return { kind: "card", id: c.id, name: c.name, ...(aka && { aka }) };
  };
  if (!q) return others.slice(0, RECENT).map(toChoice);
  const hits = others.filter((c) => [c.name, ...altNames(c.ref)].some((n) => n.toLowerCase().includes(q)));
  const starts = (c: { name: string }) => c.name.toLowerCase().startsWith(q);
  const out = [...hits.filter(starts), ...hits.filter((c) => !starts(c))].slice(0, MAX).map(toChoice);
  if (!named.some((c) => c.name.toLowerCase() === q)) out.push({ kind: "new", name: query.trim() });
  return out;
}

export function MentionMenu({ editor, keys, fragment }: { editor: Editor; keys: SlashKeys; fragment: Y.XmlFragment }) {
  const { store } = useApp();
  const snap = useSnapshot(store);

  const choices = (query: string) => {
    const cards = Object.values(snap.cards);
    const self = cards.find((c) => A.cardBody(store, c.id) === fragment)?.id ?? null;
    return cardChoices(cards, self, query);
  };
  const apply = (c: Choice, s: TriggerState) => {
    const id = c.kind === "card" ? c.id : A.createNamedCard(store, c.name);
    const { state, view } = editor;
    const tr = state.tr.replaceWith(s.from, state.selection.head, state.schema.nodes[CARD_LINK].create({ id }));
    view.dispatch(tr.setMeta(mentionKey, { close: true }).scrollIntoView());
    view.focus();
  };
  const { state, items, active, setActive, pick, close, box } = useTriggerMenu(editor, mentionKey, keys, choices, apply);

  // 沒有符合的卡片之後再打空白：當作只是在打字，關掉選單
  const stop = !!state && /\s$/.test(state.query) && !items.some((c) => c.kind === "card");
  useEffect(() => {
    if (stop) close();
  });

  if (!state || stop) return null;
  return createPortal(
    <div {...box}>
      {!state.query && items.length > 0 && <div className="menu-label">最近</div>}
      {items.map((c, i) => (
        <span key={c.kind === "card" ? c.id : "new"} className="mention-row">
          {c.kind === "new" && i > 0 && <hr />}
          <button className={i === active ? "on" : ""} onMouseEnter={() => setActive(i)} onClick={() => pick(c)}>
            <Icon name={c.kind === "card" ? "card" : "plus"} size={16} />
            <span className="grow">
              {c.kind === "card" ? c.name : `新增卡片「${c.name}」`}
              {c.kind === "card" && c.aka && <small className="aka">又名 {c.aka}</small>}
            </span>
          </button>
        </span>
      ))}
      {!items.length && <div className="slash-none">還沒有其他卡片</div>}
    </div>,
    document.body,
  );
}
