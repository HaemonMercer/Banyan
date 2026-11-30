# Banyan 的 Docker 版：網頁前端（npm run build:web）＋ server/（Rust，讀寫和桌面版相同的資料夾）
#
#   docker compose up -d --build        → http://localhost:8080
#   docker build -t banyan . && docker run -p 8080:8080 -v banyan-data:/data banyan
#
# 資料在 /data（掛 volume 或主機資料夾），結構和桌面版的資料夾一樣，可以互相拿來打開。

# ─── 1. 前端 ─────────────────────────────────────────────────────
# 和開發機一樣用 Node 24（npm 11）：package-lock.json 是 npm 11 寫的，npm 10 的 npm ci 會說不同步
FROM node:24-bookworm-slim AS web
WORKDIR /build
COPY package.json package-lock.json ./
# 不用 npm ci：Windows 上產生的 package-lock.json 少了 Linux 才用到的選用套件（@emnapi/core、@emnapi/runtime），
# npm ci 會說不同步；npm install 照 lock 檔的版本裝，缺的補上
RUN npm install --no-audit --no-fund
COPY index.html tsconfig.json tsconfig.node.json vite.config.ts .env.web ./
COPY public ./public
COPY src ./src
RUN npm run build:web

# ─── 2. 伺服器 ───────────────────────────────────────────────────
FROM rust:1-bookworm AS server
WORKDIR /build
# server/ 用 #[path] 引入桌面版的 data.rs，要放在同樣的相對位置
COPY src-tauri/src/data.rs ./src-tauri/src/data.rs
COPY server ./server
WORKDIR /build/server
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/build/server/target \
    cargo build --release --locked && cp target/release/banyan-server /banyan-server

# ─── 3. 執行 ─────────────────────────────────────────────────────
FROM debian:bookworm-slim
RUN useradd --system --uid 1000 --create-home banyan \
    && mkdir -p /data && chown banyan:banyan /data
COPY --from=server /banyan-server /app/banyan-server
COPY --from=web /build/dist-web /app/web
ENV BANYAN_DATA=/data \
    BANYAN_WEB=/app/web \
    PORT=8080
USER banyan
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s CMD ["/app/banyan-server", "healthcheck"]
ENTRYPOINT ["/app/banyan-server"]
