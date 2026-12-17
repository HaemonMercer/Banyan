// 把 AI 讀資料的工具打包給伺服器用（spec「伺服器的 MCP」）：npm run build:ai → server/gen/ai.js。
import { defineConfig } from "vite";

export default defineConfig({
  // 不要把 public/ 複製過去
  publicDir: false,
  build: {
    ssr: "src/ai/node.ts",
    outDir: "server/gen",
    emptyOutDir: true,
    target: "node24",
    minify: false,
    rollupOptions: { output: { entryFileNames: "ai.js" } },
  },
  // 全部打包進去，伺服器不用裝前端的套件；yjs 用伺服器的那一份，Y.Map 才認得
  ssr: { noExternal: true, external: ["yjs"] },
});
