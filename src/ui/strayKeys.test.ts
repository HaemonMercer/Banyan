import { expect, test } from "vitest";
import { blockStrayKeys } from "./strayKeys";

const t = new EventTarget();
blockStrayKeys(t);
/** 有沒有被擋下來 */
const blocked = (type: string, props: object) => !t.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));

test("方向鍵的字元不會變成文字，一般的字照常", () => {
  for (const c of ["\uF700", "\uF701", "\uF702", "\uF703", "\x1C", "\x1D", "\x1E", "\x1F"]) expect(blocked("beforeinput", { data: c })).toBe(true);
  expect(blocked("keypress", { charCode: 0xf701 })).toBe(true);
  for (const c of ["字", "a", "", "\t", "\n", "\uE000", "字\uF701", null]) expect(blocked("beforeinput", { data: c })).toBe(false);
  expect(blocked("keypress", { charCode: 0x1f })).toBe(true);
  for (const c of [97, 13, 9]) expect(blocked("keypress", { charCode: c })).toBe(false);
});
