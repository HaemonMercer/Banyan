# 從專案最上層建置：docker build -f server/Dockerfile .
FROM node:24-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY index.html vite.config.ts vite.ai.config.ts tsconfig*.json ./
COPY public* ./public/
COPY src ./src
RUN npm run build

FROM node:24-slim
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server/src ./src
COPY --from=web /app/dist ./web
COPY --from=web /app/server/gen ./gen
ENV NODE_ENV=production PORT=8787 DATA_DIR=/data WEB_DIR=/app/web
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:8787/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "src/main.ts"]
