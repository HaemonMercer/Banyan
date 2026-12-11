// 記住編輯器裡最後的內容：正在編輯的卡片被別人刪掉時，還能另存成新卡片。
import type { JSONContent } from "@tiptap/core";

const docs = new Map<string, { toJSON(): unknown }>();

export const keepLastDoc = (id: string, doc: { toJSON(): unknown }) => void docs.set(id, doc);
export const dropLastDoc = (id: string) => void docs.delete(id);
/** 現在有沒有打開著編輯它；有就給內容 */
export const takeLastDoc = (id: string) => docs.get(id)?.toJSON() as JSONContent | undefined;
