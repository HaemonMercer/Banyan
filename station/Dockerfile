# Banyan Station 的 Docker 映像：Station＋Banyan 網頁版（建置環境是 repo 根目錄：Station 依賴 ../core（banyan-core），
# 網頁版的資料指令用 #[path] 引入 ../server/src/dispatch.rs，前端是 npm run build:web）
#
#   cd station && docker compose up -d --build        → http://localhost:9300/（Banyan）、/console/（控制台）
#   docker build -f station/Dockerfile -t banyan-station .
#
# 資料在 /data（station.db、media/、volume1/…）；要讓 Station 管理別的硬碟，再掛進來，在 Storage Manager 加儲存空間。

# ─── 1. 前端（和根目錄的 Dockerfile 一樣）────────────────────────
FROM node:24-bookworm-slim AS web
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm install --no-audit --no-fund
COPY index.html tsconfig.json tsconfig.node.json vite.config.ts .env.web ./
COPY public ./public
COPY src ./src
RUN npm run build:web

# ─── 2. Station ──────────────────────────────────────────────────
FROM rust:1-bookworm AS build
WORKDIR /build
COPY core ./core
COPY server/src/dispatch.rs server/src/common.rs ./server/src/
COPY station ./station
WORKDIR /build/station
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/build/station/target \
    cargo build --release --locked && cp target/release/station /station

# ─── 3. 執行 ─────────────────────────────────────────────────────
FROM debian:bookworm-slim
RUN useradd --system --uid 1000 --create-home station \
    && mkdir -p /data && chown station:station /data
COPY --from=build /station /app/station
COPY --from=web /build/dist-web /app/web
ENV STATION_DATA=/data \
    STATION_WEB=/app/web \
    STATION_BIND=0.0.0.0 \
    STATION_PORT=9300
USER station
VOLUME ["/data"]
EXPOSE 9300
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s CMD ["/app/station", "healthcheck"]
ENTRYPOINT ["/app/station"]
