/**
 * 所有可調整的數值共用的欄位（使用者：「把所有的可調整的參數 為右左排列 右邊為參數的名字 左邊為數值 並能用拖曳的方法調整數值」）：
 * 一行，左邊是名稱，右邊是數值（框裡可以有單位；使用者後來說「左右倒轉」）。
 * - 在數值或名稱上左右拖：改數值（`scrub.ts`：往右變大，Shift 十倍、Alt 十分之一），拖曳中每變一次就套用，整次拖曳只記一個復原點
 * - 點一下：進入打字，Enter 或離開才套用，Esc 還原；↑↓ 加減（Shift 十倍）
 * - `empty`：清空是拿掉這一項（區塊樣式的 pt 欄位）；不然清空就還原
 * 樣式在 `ui.css` 的 `.num-field`。
 */
import { useEffect, useRef, useState } from "react";
import { clampValue, useScrub } from "./scrub";
import "./ui.css";

export interface NumFieldProps {
  label: string;
  value: number | undefined;
  onSet: (v: number | undefined) => void;
  /** 沒有值時顯示的字（例如 "Default"） */
  placeholder?: string;
  /** 沒有值時從多少開始拖（預設是 placeholder 的數字或 0） */
  base?: number;
  step?: number;
  min?: number;
  max?: number;
  /** 小數點後幾位（預設 2；0 是整數） */
  digits?: number;
  /** 框裡數值後面的單位（pt、%、°） */
  unit?: string;
  title?: string;
  disabled?: boolean;
  /** 清空＝拿掉這一項（onSet(undefined)） */
  empty?: boolean;
  /** 輸入框拿到焦點之前：作用在選取的文字的欄位用它記住選取（拖曳不會拿走焦點，不用） */
  onGrab?: () => void;
  className?: string;
}

export function NumField(props: NumFieldProps) {
  const range = { step: props.step, min: props.min, max: props.max, digits: props.digits };
  const fmt = (n: number | undefined) => (n === undefined ? "" : String(clampValue(n, { digits: props.digits })));
  const shown = fmt(props.value);
  const [v, setV] = useState(shown);
  const ref = useRef<HTMLInputElement>(null);
  /** 剛送出的值：Enter 送出後焦點回到編輯器，blur 又會送一次 */
  const sent = useRef<string | null>(null);
  /** 點一下進入打字時已經呼叫過 onGrab，onFocus 不再呼叫 */
  const grabbed = useRef(false);
  useEffect(() => {
    setV(shown);
    sent.current = null;
  }, [shown]);

  const start = () => {
    if (props.value !== undefined) return props.value;
    if (props.base !== undefined) return props.base;
    const p = Number(props.placeholder);
    return Number.isFinite(p) ? p : (props.min ?? 0) > 0 ? props.min! : 0;
  };
  const done = () => {
    const t = v.trim();
    if (t === shown || t === sent.current) return;
    sent.current = t;
    if (t === "") {
      if (props.empty) props.onSet(undefined);
      else setV(shown);
      return;
    }
    const n = Number(t);
    if (!Number.isFinite(n)) return setV(shown);
    const c = clampValue(n, range);
    setV(fmt(c));
    if (c !== props.value) props.onSet(c);
  };
  const scrub = useScrub({
    ...range,
    input: ref,
    disabled: props.disabled,
    value: start,
    onScrub: (n) => {
      setV(fmt(n));
      sent.current = fmt(n);
      props.onSet(n);
    },
    onClick: () => {
      const input = ref.current;
      if (!input) return;
      props.onGrab?.();
      grabbed.current = true;
      input.focus();
      input.select();
      grabbed.current = false;
    },
  });

  return (
    // 不用 <label>：放開時 label 的 click 會把焦點給輸入框，拖完選取的文字就不見了
    <div
      className={`num-field${props.disabled ? " disabled" : ""}${props.className ? ` ${props.className}` : ""}`}
      title={`${props.title ?? props.label} — drag left or right to change, click to type`}
      {...scrub}
    >
      {props.label && <span className="num-field-name">{props.label}</span>}
      <span className="num-field-box">
        <input
          ref={ref}
          value={props.disabled ? "–" : v}
          inputMode="decimal"
          placeholder={props.placeholder ?? "0"}
          disabled={props.disabled}
          data-no-predict
          spellCheck={false}
          onFocus={() => !grabbed.current && props.onGrab?.()}
          onChange={(e) => setV(e.target.value)}
          onBlur={done}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              // 作用在選取的文字時 onSet 會把焦點放回編輯器：不擋的話 Enter 會打進文字裡
              e.preventDefault();
              done();
            } else if (e.key === "Escape") {
              setV(shown);
              sent.current = shown;
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const d = (e.key === "ArrowUp" ? 1 : -1) * (props.step ?? 1) * (e.shiftKey ? 10 : 1);
              const c = clampValue(start() + d, range);
              setV(fmt(c));
              sent.current = fmt(c);
              props.onSet(c);
            }
          }}
          aria-label={props.label}
        />
        {props.unit && <em>{props.unit}</em>}
      </span>
    </div>
  );
}
