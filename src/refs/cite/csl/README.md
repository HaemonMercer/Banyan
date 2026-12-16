# 引用格式檔

- `apa.csl`、`chicago-author-date.csl`（第 18 版）、`ieee.csl`、`modern-language-association.csl`（第 9 版）：[citation-style-language/styles](https://github.com/citation-style-language/styles)
- `locales-en-US.xml`：[citation-style-language/locales](https://github.com/citation-style-language/locales)

原樣放進來，檔案沒有修改。載入 Chicago 時，`../engine.ts` 會補一個條件，不然書的章節會把卷數印兩次。授權是 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)，作者寫在檔案裡。

外文文獻用 [citeproc-js](https://github.com/Juris-M/citeproc-js) 排版（Copyright Frank Bennett，用 CPAL 1.0 的授權，沒有修改，原始碼在該網址）。
中文文獻的寫法是 Banyan 自己寫的（`../zh.ts`）。
