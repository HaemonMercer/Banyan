import { expect, test } from "vitest";
import { blockStrayKeys } from "./strayKeys";

const t = new EventTarget();
blockStrayKeys(t);
/** 有沒有被擋下來 */
const blocked = (type: string, props: object) => !t.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));

test("方向鍵的字元不會變成文字，一般的字照常", () => {
  for (const c of ["", "", "", "", ""]) expect(blocked("beforeinput", { data: c })).toBe(true);
  expect(blocked("keypress", { charCode: 0xf701 })).toBe(true);
  for (const c of ["字", "a", "", "", "字", null]) expect(blocked("beforeinput", { data: c })).toBe(false);
  expect(blocked("keypress", { charCode: 97 })).toBe(false);
});
