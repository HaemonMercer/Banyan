// 多欄的欄距。單獨一個檔案：Floating Bar 一開始就載入，不要把 Word 的程式帶進去。
/** 公分 → twips */
const cm = (n: number) => Math.round((n / 2.54) * 1440);
export const GAPS = [
  { name: "窄", cm: 0.75, space: cm(0.75) },
  { name: "標準", cm: 1.25, space: cm(1.25) },
  { name: "寬", cm: 2, space: cm(2) },
];
