// Banyan 伺服器。
//   node src/main.ts                        啟動
//   node src/main.ts reset-password <Email>  產生重設密碼的連結（24 小時有效）
// 環境變數：PORT、DATA_DIR、PUBLIC_URL、WEB_DIR、TRUST_PROXY（說明見 README.md）
import { resolve } from "node:path";
import { createBanyan } from "./app.ts";
import { hashToken, newToken } from "./auth.ts";
import { openDb } from "./db.ts";

const env = process.env;
const port = Number(env.PORT ?? 8787);
const dataDir = resolve(env.DATA_DIR ?? "data");
const publicUrl = (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/+$/, "");
const { protocol, hostname } = new URL(publicUrl);
if (protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
  console.error(`PUBLIC_URL 要用 https（目前是 ${publicUrl}）`);
  process.exit(1);
}

if (process.argv[2] === "reset-password") {
  const db = openDb(dataDir);
  const user = db.prepare("SELECT id FROM users WHERE email = ?").get((process.argv[3] ?? "").toLowerCase()) as { id: string } | undefined;
  if (!user) {
    console.error("找不到這個 Email");
    process.exit(1);
  }
  const token = newToken();
  db.prepare("INSERT INTO resets VALUES (?, ?, ?)").run(hashToken(token), user.id, Date.now() + 86400_000);
  console.log(`${publicUrl}/reset/${token}`);
  process.exit(0);
}

const app = createBanyan({ dataDir, publicUrl, webDir: resolve(env.WEB_DIR ?? "../dist"), trustProxy: env.TRUST_PROXY === "1" });
await app.listen(port);
app.monitor.start();
app.backups.start();
app.media.start();
console.log(`Banyan 伺服器：${publicUrl}（port ${port}，資料在 ${dataDir}）`);
if (app.needsSetup()) console.log(`第一次使用，請打開 ${publicUrl} 並輸入設定碼：${app.setupCode}`);

let closing = false;
const stop = async () => {
  if (closing) return;
  closing = true;
  setTimeout(() => process.exit(1), 10_000).unref();
  await app.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
