import { env } from "cloudflare:workers";

export type Account = {
  id: string;
  username: string;
  displayName: string;
  role: "admin" | "member";
  mustChangePassword: number;
};

const SESSION_COOKIE = "__Host-guidao_session";
const LOCAL_SESSION_COOKIE = "guidao_local_session";
const PASSWORD_ITERATIONS = 100_000;
const PASSWORD_STAGES = 6;
const PASSWORD_SCHEME = `pbkdf2-sha256-${PASSWORD_STAGES}x${PASSWORD_ITERATIONS}$`;
const encoder = new TextEncoder();

export function database(): D1Database {
  if (!env.DB) throw new Error("数据库尚未连接");
  return env.DB;
}

export function runtimeSetting(key: "BOOTSTRAP_OWNER_EMAIL" | "WORKBENCH_ORIGIN"): string {
  return String((env as unknown as Record<string, unknown>)[key] || "");
}

export function allowedOrigin(request: Request): string | null {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const configured = runtimeSetting("WORKBENCH_ORIGIN");
  if (origin === configured || origin === new URL(request.url).origin) return origin;
  // 本地预览允许环回地址跨端口，生产域名绝不走这一分支。
  const host = new URL(request.url).hostname;
  if (["127.0.0.1", "localhost"].includes(host) && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) return origin;
  return null;
}

export function json(request: Request, body: unknown, status = 200, cookie?: string): Response {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  const origin = allowedOrigin(request);
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Vary", "Origin");
  }
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

export function rejectCrossOrigin(request: Request): boolean {
  return !allowedOrigin(request) || request.headers.get("content-type")?.split(";")[0] !== "application/json";
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function derivePassword(password: string, salt: Uint8Array): Promise<Uint8Array> {
  // 生产运行环境单次最多允许 100,000 次 PBKDF2；分阶段串行计算，避免降低整体猜测成本。
  let input: Uint8Array = encoder.encode(password);
  for (let stage = 0; stage < PASSWORD_STAGES; stage++) {
    const stageSalt = new Uint8Array(salt.length + 1);
    stageSalt.set(salt);
    stageSalt[salt.length] = stage;
    const key = await crypto.subtle.importKey("raw", input as BufferSource, "PBKDF2", false, ["deriveBits"]);
    input = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: stageSalt as BufferSource, iterations: PASSWORD_ITERATIONS }, key, 256));
  }
  return input;
}

// 每个账号使用独立随机盐；哈希计算只在服务端进行，初始密码不会落库。
export async function hashPassword(password: string): Promise<{ salt: string; hash: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePassword(password, salt);
  return { salt: bytesToBase64(salt), hash: `${PASSWORD_SCHEME}${bytesToBase64(hash)}` };
}

export async function verifyPassword(password: string, saltValue: string, hashValue: string): Promise<boolean> {
  if (!hashValue.startsWith(PASSWORD_SCHEME)) return false;
  const expected = base64ToBytes(hashValue.slice(PASSWORD_SCHEME.length));
  const actual = await derivePassword(password, base64ToBytes(saltValue));
  let difference = expected.length ^ actual.length;
  for (let index = 0; index < actual.length; index++) difference |= actual[index] ^ (expected[index] || 0);
  return difference === 0;
}

export function passwordValid(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && value.length <= 128;
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function cookieToken(request: Request): string | null {
  const name = new URL(request.url).protocol === "https:" ? SESSION_COOKIE : LOCAL_SESSION_COOKIE;
  const match = request.headers.get("cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

export async function currentAccount(request: Request): Promise<Account | null> {
  const token = cookieToken(request);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = await database().prepare(`SELECT u.id, u.username, u.display_name AS displayName, u.role, u.must_change_password AS mustChangePassword
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled_at IS NULL`).bind(await sha256(token), new Date().toISOString()).first<Account>();
  return row || null;
}

export async function createSession(request: Request, userId: string): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  await database().prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(token), userId, expiresAt, now.toISOString()).run();
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const name = secure ? SESSION_COOKIE : LOCAL_SESSION_COOKIE;
  return `${name}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400${secure}`;
}

export async function clearSession(request: Request): Promise<string> {
  const token = cookieToken(request);
  if (token) await database().prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const name = secure ? SESSION_COOKIE : LOCAL_SESSION_COOKIE;
  return `${name}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`;
}

export function publicAccount(account: Account): Omit<Account, "mustChangePassword"> & { mustChangePassword: boolean } {
  return { id: account.id, username: account.username, displayName: account.displayName, role: account.role, mustChangePassword: Boolean(account.mustChangePassword) };
}
