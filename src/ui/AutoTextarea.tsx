// 高度跟著內容長高的文字框。Markdown Editor 做好之前，卡片和文字都先用它。
import { useLayoutEffect, useRef } from "react";

interface Props {
  value: string;
  onChange(v: string): void;
  className?: string;
  placeholder?: string;
  autoFocus?: boolean;
  onBlur?(): void;
}

export function AutoTextarea({ value, onChange, className, placeholder, autoFocus, onBlur }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      className={className}
      value={value}
      placeholder={placeholder}
      autoFocus={autoFocus}
      rows={1}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
    />
  );
}
