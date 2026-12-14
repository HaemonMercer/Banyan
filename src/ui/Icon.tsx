// 細線條的單色圖示（和 Penpot 設計圖用的是同一組路徑）。
const PATHS = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  moreV: '<circle cx="12" cy="6" r="0.9" fill="currentColor"/><circle cx="12" cy="12" r="0.9" fill="currentColor"/><circle cx="12" cy="18" r="0.9" fill="currentColor"/>',
  more: '<circle cx="6" cy="12" r="0.9" fill="currentColor"/><circle cx="12" cy="12" r="0.9" fill="currentColor"/><circle cx="18" cy="12" r="0.9" fill="currentColor"/>',
  dblL: '<path d="M12 6l-6 6 6 6M18 6l-6 6 6 6"/>',
  dblR: '<path d="M6 6l6 6-6 6M12 6l6 6-6 6"/>',
  board: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M10 9.5v10"/>',
  doc: '<path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5M9 12.5h6M9 16h4"/>',
  cards: '<rect x="4" y="6" width="13" height="14" rx="2"/><path d="M8 3.5h10a2 2 0 0 1 2 2V16"/>',
  cursor: '<path d="M6 4l12 7.5-5.5 1.3L10 18.5z"/>',
  idea: '<path d="M12 3.5c.7 4.7 3.3 7.3 8 8.5-4.7 1.2-7.3 3.8-8 8.5-.7-4.7-3.3-7.3-8-8.5 4.7-1.2 7.3-3.8 8-8.5z"/>',
  card: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M8 10h8M8 14h5"/>',
  text: '<path d="M6 6h12M12 6v13"/>',
  section: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5" stroke-dasharray="3 2.5"/>',
  mind: '<rect x="3" y="9.5" width="7" height="5" rx="1.5"/><path d="M10 12h2.5M19.5 6H16c-2 0-1.5 6-3.5 6h7M12.5 12c2 0 1.5 6 3.5 6h3.5"/>',
  undo: '<path d="M9 7L5 11l4 4"/><path d="M5 11h9a5 5 0 0 1 0 10h-2"/>',
  redo: '<path d="M15 7l4 4-4 4"/><path d="M19 11h-9a5 5 0 0 0 0 10h2"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  expand: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>',
  trash: '<path d="M5 7h14M10 11v6M14 11v6M7 7l1 12h8l1-12M9.5 7V4.5h5V7"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  alignLeft: '<path d="M5 4v16M9 8h10M9 15h6"/>',
  alignHCenter: '<path d="M12 4v16M6 8h12M8 15h8"/>',
  alignRight: '<path d="M19 4v16M5 8h10M9 15h6"/>',
  alignTop: '<path d="M4 5h16M8 9v10M15 9v6"/>',
  alignVCenter: '<path d="M4 12h16M8 6v12M15 8v8"/>',
  alignBottom: '<path d="M4 19h16M8 5v10M15 9v6"/>',
  distH: '<path d="M4 4v16M20 4v16M10 8h4v8h-4z"/>',
  distV: '<path d="M4 4h16M4 20h16M8 10h8v4H8z"/>',
  height: '<path d="M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4"/>',
  enter: '<path d="M10 4h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-8"/><path d="M4 12h11M11 8l4 4-4 4"/>',
  widen: '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/>',
  chevL: '<path d="M15 6l-6 6 6 6"/>',
  chevR: '<path d="M9 6l6 6-6 6"/>',
  chevD: '<path d="M6 9l6 6 6-6"/>',
  grip: '<circle cx="9" cy="6" r="1" fill="currentColor"/><circle cx="15" cy="6" r="1" fill="currentColor"/><circle cx="9" cy="12" r="1" fill="currentColor"/><circle cx="15" cy="12" r="1" fill="currentColor"/><circle cx="9" cy="18" r="1" fill="currentColor"/><circle cx="15" cy="18" r="1" fill="currentColor"/>',
  list: '<path d="M8 7h12M8 12h12M8 17h12"/><circle cx="4.5" cy="7" r="0.8" fill="currentColor"/><circle cx="4.5" cy="12" r="0.8" fill="currentColor"/><circle cx="4.5" cy="17" r="0.8" fill="currentColor"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  sort: '<path d="M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3"/>',
  check: '<path d="M5 12l4 4 10-10"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><circle cx="15" cy="9.5" r="1.5"/><path d="M4.5 17l4.5-5 3.5 3.5 2-2 4.5 4.5"/>',
  imageOff: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M9 10l6 6M15 10l-6 6"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/>',
  upload: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 19.5h14"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8.5 5.5v13M15.5 5.5v13" stroke-width="3"/>',
  video: '<rect x="3.5" y="6" width="12.5" height="12" rx="2.5"/><path d="M16 10.5l4.5-2.8v8.6L16 13.5"/>',
  file: '<path d="M7 3.5h6.5L18 8v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M13.5 3.5V8H18"/>',
  filePdf: '<path d="M7 3.5h6.5L18 8v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M13.5 3.5V8H18M9 13h6M9 16.5h4"/>',
  fileSheet: '<path d="M7 3.5h6.5L18 8v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M9 11.5h6v6H9zM12 11.5v6M9 14.5h6"/>',
  fileZip: '<path d="M7 3.5h6.5L18 8v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M11 5v1.5M12 7v1.5M11 9v1.5M12 11v1.5M10.5 14h2v3h-2z"/>',
  fileCode: '<path d="M7 3.5h6.5L18 8v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M10.5 12l-2 2 2 2M13.5 12l2 2-2 2"/>',
  fileSlide: '<path d="M7 3.5h6.5L18 8v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><rect x="9" y="11.5" width="6" height="4.5" rx="0.5"/>',
  music: '<path d="M9 17.5V6l10-2v11.5"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5z"/>',
  reload: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/>',
  arrowL: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  arrowR: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  external: '<path d="M13.5 4.5h6v6M19.5 4.5l-8 8"/><path d="M17.5 13.5v4.5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V8A1.5 1.5 0 0 1 6 6.5h4.5"/>',
  sidebar: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9 4.5v15"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  relation: '<path d="M7 17 17 7M9 7h8v8"/><circle cx="6" cy="18" r="1.5"/>',
  sigma: '<path d="M17 5H7l6 7-6 7h10"/>',
  formula: '<path d="M14.5 4.5c-2 0-3 1-3.4 3L9.5 17c-.4 2-1.4 2.8-3 2.5M7.5 10h7M14 13l5 5M19 13l-5 5"/>',
  archive: '<rect x="3.5" y="5" width="17" height="4.5" rx="1"/><path d="M5.5 9.5V19h13V9.5M10 13h4"/>',
  user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c0-3.6 3-6 7-6s7 2.4 7 6"/>',
  settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  pencil: '<path d="M5 19l1-4L16 5l3 3L9 18z"/>',
  database: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 10h17M9.5 10v9M3.5 14.5h17"/>',
  kanban: '<rect x="4" y="5" width="4.5" height="14" rx="1.5"/><rect x="10" y="5" width="4.5" height="9" rx="1.5"/><rect x="16" y="5" width="4.5" height="11.5" rx="1.5"/>',
  table: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 10h17M9.5 10v9"/>',
  tableGrid: '<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M4 9.5h16M4 14.5h16M9.5 4v16M14.5 4v16"/>',
  headRow: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M4.500 6h15v4h-15z" fill="currentColor"/><path d="M12 10v9"/>',
  headCol: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M5 5.500h4v13H5z" fill="currentColor"/><path d="M9 12h11"/>',
  insL: '<path d="M18 5v14M13 12H5M8 9l-3 3 3 3"/>',
  insR: '<path d="M6 5v14M11 12h8M16 9l3 3-3 3"/>',
  insU: '<path d="M5 18h14M12 13V5M9 8l3-3 3 3"/>',
  insD: '<path d="M5 6h14M12 11v8M9 16l3 3 3-3"/>',
  single: '<circle cx="12" cy="12" r="8"/><path d="M9 11l3 3 3-3"/>',
  hash: '<path d="M9.5 4.5l-2 15M16.5 4.5l-2 15M5 9.5h15M4 14.5h15"/>',
  calendar: '<rect x="4" y="6" width="16" height="14" rx="2.5"/><path d="M4 10.5h16M8.5 3.5V7M15.5 3.5V7"/>',
  checkbox: '<rect x="4.5" y="4.5" width="15" height="15" rx="3"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  timeline: '<path d="M4 7h8M8 12h8M13 17h7"/>',
  chart: '<path d="M6 19v-6M12 19V5M18 19v-9"/>',
  jump: '<path d="M8 16l8-8M9.5 8H16v6.5"/>',
  out: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M14 12H4M8 8l-4 4 4 4"/>',
  cloudOk: '<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.6a4.5 4.5 0 0 0 0 8.9z"/><path d="M9.5 13.5l2 2 3.5-3.7"/>',
  cloudUp: '<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.6a4.5 4.5 0 0 0 0 8.9z"/><path d="M12 16v-5M9.8 13l2.2-2.2 2.2 2.2"/>',
  cloudOff: '<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.6a4.5 4.5 0 0 0 0 8.9z"/><path d="M4 4l16 17"/>',
  cloudErr: '<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.6a4.5 4.5 0 0 0 0 8.9z"/><path d="M12 10v3.2M12 15.8v.1"/>',
  laptop: '<rect x="5.5" y="6" width="13" height="9.5" rx="1.5"/><path d="M3 18.5h18"/>',
  people: '<circle cx="9" cy="9" r="3"/><path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5M15.5 6.3a3 3 0 0 1 0 5.4M17 14.3c2 .6 3.5 2.4 3.5 4.7"/>',
  server: '<rect x="4.5" y="4.5" width="15" height="6.5" rx="1.5"/><rect x="4.5" y="13" width="15" height="6.5" rx="1.5"/><path d="M8 7.75h.1M8 16.25h.1"/>',
  pulse: '<path d="M3.5 13h4l3-7.5 4 13 2.5-5.5h3.5"/>',
  // 文獻（❡）、未分類、重複的、收藏集、附件
  ref: '<path d="M14 4.5v15M18 4.5v15M19.5 4.5H11a4.5 4.5 0 0 0 0 9h3"/>',
  unfiled: '<circle cx="12" cy="12" r="7.5" stroke-dasharray="2.6 2.4"/>',
  dups: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
  coll: '<path d="M4 8.5a2 2 0 0 1 2-2h3.5l2 2H18a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
  clip: '<path d="M19 11.5l-6.8 6.8a4.5 4.5 0 0 1-6.4-6.4l7.3-7.3a3 3 0 0 1 4.2 4.2l-7.1 7.1a1.5 1.5 0 0 1-2.1-2.1l6.4-6.4"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r="0.9" fill="currentColor"/>',
  github: '<path d="M9 19c-4 1.3-4-2-5.5-2.5M14.5 21v-3.2c0-1 .1-1.4-.5-2 2.6-.3 5-1.2 5-5.6a4.4 4.4 0 0 0-1.2-3 4 4 0 0 0-.1-3s-1-.3-3.2 1.2a11 11 0 0 0-5.8 0C6.5 3.9 5.5 4.2 5.5 4.2a4 4 0 0 0-.1 3A4.4 4.4 0 0 0 4.2 10.2c0 4.4 2.4 5.3 5 5.6-.6.6-.6 1.2-.5 2V21"/>',
  eye: '<path d="M2.5 12C5 8 8.2 6 12 6s7 2 9.5 6c-2.500 4-5.700 6-9.500 6S5 16 2.500 12z"/><circle cx="12" cy="12" r="2.500"/>',
} as const;

export type IconName = keyof typeof PATHS;

/** 圖示的 SVG 原始碼，大小跟著文字（給不是 React 畫的地方用，例如內文裡的連結） */
export const iconSvg = (name: IconName) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={`icon${className ? ` ${className}` : ""}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={(1.45 * 24) / size}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      dangerouslySetInnerHTML={{ __html: PATHS[name] }}
    />
  );
}
