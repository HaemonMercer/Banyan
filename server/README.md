# Banyan 伺服器

同步資料、多人協作用的伺服器，裝在自己的電腦、NAS 或租的主機上。

## 安裝
需要：Docker、一個指到這台機器的網域，以及開放 80、443 兩個連接埠。

1. 下載這個專案，進到 `server/`，建立資料夾和設定檔：

   ```bash
   mkdir -p data && sudo chown 1000:1000 data
   echo "DOMAIN=banyan.example.com" > .env
   ```

2. 啟動：

   ```bash
   docker compose up -d --build
   ```

3. 找到設定碼：

   ```bash
   docker compose logs banyan
   ```

4. 用瀏覽器打開你的網域，輸入設定碼，建立第一個帳號。

憑證由 Caddy 自動申請。時區預設是 `Asia/Taipei`，要改就在 `.env` 加 `TZ=`。

## 沒有網域
只給自己和小組用，可以用 [Tailscale](https://tailscale.com)：裝好並開啟 HTTPS 憑證後，在 `.env` 填 `DOMAIN=機器名稱.你的網路.ts.net`，只啟動 Banyan，由 Tailscale 處理憑證。先在 `docker-compose.override.yml` 寫：

```yaml
services:
  banyan:
    ports: ["127.0.0.1:8787:8787"]
```

再執行：

```bash
docker compose up -d --build banyan
```

```bash
sudo tailscale serve --bg 8787
```

## 控制臺
用管理員帳號打開 `你的網域/admin`，可以看伺服器狀況、立即備份、管理用戶的權限。

## AI（Claude、ChatGPT、Gemini 等連線）
支援 MCP 的 AI 工具可以用 Banyan 帳號連線，讀使用者勾選的工作區；選了「可以修改」的也能新增和修改，選了「可以修改和刪除」的還能刪除；都能在 Banyan 還原。連接網址是 `你的網域/mcp`，各家的步驟在 Banyan 的「設定 › AI」。網頁版（Claude、ChatGPT、Gemini）是從那家公司的伺服器連過來的，所以要有公開的網域；只用 Tailscale 的話，只有同一個網路裡的指令工具（Claude Code、Codex CLI、Gemini CLI）連得到。

讀資料的程式和網頁版共用，`npm run build` 時打包成 `server/gen/ai.js`（Docker 會自動做）。沒有這個檔案時伺服器照樣啟動，只是 AI 連不上。

## 更新

```bash
git pull && docker compose up -d --build
```

## 忘記密碼
產生重設連結（24 小時有效），傳給本人：

```bash
docker compose exec banyan node src/main.ts reset-password someone@example.com
```

## 備份
- 每天 03:00 之後自動備份到 `data/backups/`，工作區保留 30 天，整個資料庫保留 7 天。建議再把這個資料夾同步到別的硬碟。
- 還原一個工作區：在 Banyan 裡，工作區選單 › 成員 › ⋯ › 還原備份。會變成一個新的工作區。
- 整台還原（例如換機器）：先 `docker compose down`，把 `data/backups/database/` 裡最新的檔案複製成 `data/banyan.sqlite`，刪掉 `data/banyan.sqlite-wal` 和 `-shm`，再啟動。

## 環境變數
| 名稱 | 預設 | 說明 |
| --- | --- | --- |
| `PUBLIC_URL` | `http://localhost:8787` | 對外的網址，用在邀請連結。除了 localhost 一律要 https |
| `PORT` | `8787` | |
| `DATA_DIR` | `data` | 資料放哪裡 |
| `WEB_DIR` | `../dist` | 網頁版的檔案 |
| `TRUST_PROXY` | | 前面有 Caddy 之類的代理時設 `1` |
| `ALLOW_DEV_DESKTOP` | | 設 `1` 時，`PUBLIC_URL` 不是 localhost 也收開發中的桌面版（`npm run tauri dev`）。只給本機測試用，正式伺服器不要設 |

## 不用 Docker
需要 Node 24.7 以上。在專案最上層 `npm ci && npm run build`（會一起產生 `server/gen/ai.js`），再到 `server/` 執行 `npm ci && npm start`。
