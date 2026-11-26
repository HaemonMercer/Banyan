# 字預測資料

- `cangjie.txt`、`phrases.txt`：由 `scripts/build-predict.mjs` 從 Rime 的資料產生，不要手改。
  - 碼表：[rime/rime-cangjie](https://github.com/rime/rime-cangjie) 的 `cangjie5.base.dict.yaml`、`cangjie5.extended.dict.yaml`（倉頡五代）
  - 字頻與詞：[rime/rime-essay](https://github.com/rime/rime-essay) 的 `essay.txt`
  - 兩者都是 LGPL-3.0（`LICENSE-rime.txt`）。
- `english.txt`：英文常用字，大致依常用程度排列，可以直接改（重複的字會略過）。
- `zh-ngram.txt`、`en-ngram.txt`：下一個字的模型（格式見 `src/editor/ngram.ts`），由 `scripts/train-predict.ts` 從維基百科產生，不要手改。
  - 語料：Hugging Face 的 [wikimedia/wikipedia](https://huggingface.co/datasets/wikimedia/wikipedia) 2023-11-01 版，中文 `20231101.zh/train-00001-of-00006.parquet`（前 300 MB 的文字）、英文 `20231101.en/train-00001-of-00041.parquet`（前 400 MB），CC BY-SA 4.0。
  - 檔案裡只有次數統計，沒有原文。
