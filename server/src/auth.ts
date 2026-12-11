// 密碼、登入權杖、次數限制。
import { argon2 as argon2cb, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { DatabaseSync } from "node:sqlite";
import type { User } from "./db.ts";

const argon2 = promisify(argon2cb);
const PARAMS = { parallelism: 1, tagLength: 32, memory: 19456, passes: 2 };
const DAY = 86400_000;
export const SESSION_MS = 60 * DAY;

export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16);
  const tag = await argon2("argon2id", { ...PARAMS, message: password, nonce });
  return `${nonce.toString("base64")}.${tag.toString("base64")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [nonce, tag] = stored.split(".").map((x) => Buffer.from(x, "base64"));
  const got = await argon2("argon2id", { ...PARAMS, message: password, nonce });
  return timingSafeEqual(got, tag);
}

/** 沒有這個帳號時也花一樣的時間，讓人猜不出 Email 有沒有註冊 */
const DUMMY = hashPassword(randomBytes(16).toString("hex"));
export const wasteTime = async (password: string) => void (await checkPassword(password, await DUMMY));

/** 權杖本身給使用者，資料庫只存雜湊 */
export const newToken = () => randomBytes(32).toString("base64url");
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export function createSession(db: DatabaseSync, userId: string, device: string): string {
  const token = newToken();
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?, ?)").run(hashToken(token), userId, device.slice(0, 200), Date.now() + SESSION_MS);
  return token;
}

export function userOfToken(db: DatabaseSync, token: string | undefined): User | null {
  if (!token) return null;
  const row = db
    .prepare("SELECT u.id, u.name, u.email, u.admin FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires_at > ? AND u.disabled = 0")
    .get(hashToken(token), Date.now());
  return (row as unknown as User) ?? null;
}

export const COOKIE = "banyan_session";
export function cookieToken(header: string | null | undefined): string | undefined {
  return header
    ?.split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
}

/** 一段時間內最多幾次 */
export class RateLimit {
  private hits = new Map<string, number[]>();
  private max: number;
  private windowMs: number;
  constructor(max: number, windowMs = 15 * 60_000) {
    this.max = max;
    this.windowMs = windowMs;
  }
  /** 還可以就記一次並回傳 true */
  take(key: string): boolean {
    const now = Date.now();
    const list = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    if (this.hits.size > 5000) this.hits.forEach((v, k) => v[v.length - 1] < now - this.windowMs && this.hits.delete(k));
    if (list.length >= this.max) return false;
    list.push(now);
    this.hits.set(key, list);
    return true;
  }
}
