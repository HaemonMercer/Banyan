// 方向鍵、Home、F1 這些按鍵也有自己的字元：macOS 是 U+F700～F74F，遠端操作的程式送的是控制字元（右是 U+001D、下是 U+001F）。
// 桌面版（WebKit）沒有地方可以移動時，會把它當成文字打進去，例如在文件最後面再按方向鍵就多一個「□」。
// 在最外層擋掉，所有能打字的地方都有效。
// Tab、換行（9、10、13）照常。
const KEYS = /^[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uF700-\uF74F]+$/;

export function blockStrayKeys(target: EventTarget) {
  const stop = (e: Event) => {
    const text = e.type === "keypress" ? String.fromCharCode((e as KeyboardEvent).charCode) : (e as InputEvent).data;
    if (!text || !KEYS.test(text)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  target.addEventListener("beforeinput", stop, true);
  target.addEventListener("keypress", stop, true);
}
