import { useRef, type ReactNode } from "react";
import { useMenuPosition, usePopoverClose, type PopoverCloseOptions } from "./popover";

/**
 * 右鍵選單、「⋯」選單的基本款（外觀是 editor.css 的 `.popover.block-menu`）：放在 (x, y)、超出視窗往內推，
 * 點外面或 Esc 關掉（`popover.ts`）。新的選單用這個；特別的（搜尋框、子選單）自己畫內容、照樣用 `usePopoverClose`。
 */
export function Menu(props: {
  x: number;
  y: number;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /** y 是選單下緣（往上開） */
  above?: boolean;
  close?: PopoverCloseOptions;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useMenuPosition(ref, props.x, props.y, { above: props.above });
  usePopoverClose(ref, props.onClose, props.close);
  return (
    <div className={`popover block-menu ${props.className ?? ""}`.trim()} role="menu" ref={ref} style={{ position: "fixed", ...pos }}>
      {props.children}
    </div>
  );
}

export function MenuRow(props: { icon?: ReactNode; label: string; hint?: string; danger?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button role="menuitem" className={props.danger ? "danger" : undefined} disabled={props.disabled} onClick={props.onClick}>
      <span className="glyph">{props.icon}</span>
      <span className="label">{props.label}</span>
      {props.hint && <span className="hint">{props.hint}</span>}
    </button>
  );
}

export const MenuSep = () => <div className="popover-sep" />;
