// macOS 的方向鍵、Home、F1 這些按鍵也有自己的字元（U+F700～F74F）。桌面版（WebKit）有時會把它當成文字送進來，
// 例如在文件最後面再按方向鍵，畫面上就多一個「□」。在最外層擋掉，所有能打字的地方都有效。
const KEYS = /^[-]+$/;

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
