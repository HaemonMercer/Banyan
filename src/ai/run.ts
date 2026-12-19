// 寫的工具：名字 → 程式（spec「伺服器的 MCP」）。伺服器只管權限、文件和檔案，做什麼都在這裡。
import type { Store } from "../store/doc";
import type { Recorder } from "./batches";
import { arrangeBoard, editBoard } from "./board";
import { editDatabase } from "./db";
import { annotate, editMedia, editReferences, useTemplate } from "./library";
import { remove } from "./manage";
import { editDocument, editSlides, editWord } from "./office";
import { Ctx, type Args, type Env } from "./ops";
import { addReferences, createCards, editCard, setCells } from "./write";

const RUN: Record<string, (c: Ctx, a: Args) => unknown> = {
  create_cards: (c, a) => createCards(c.s, c.rec, a),
  edit_card: (c, a) => editCard(c.s, c.rec, a),
  set_values: (c, a) => setCells(c.s, c.rec, a),
  add_references: (c, a) => addReferences(c.s, () => c.rec, a, c.env.fetcher!),
  edit_board: editBoard,
  arrange_board: arrangeBoard,
  delete: remove,
  edit_database: editDatabase,
  edit_references: editReferences,
  edit_media: editMedia,
  annotate,
  use_template: useTemplate,
  edit_document: editDocument,
  edit_word: editWord,
  edit_slides: editSlides,
};
export const WRITE_TOOLS = Object.keys(RUN);

export const runTool = async (s: Store, rec: Recorder, env: Env, name: string, args: Args): Promise<object> => (await RUN[name](new Ctx(s, rec, env), args)) as object;
