import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { CookieOptions, Request } from "express";
import type { Database } from "./db.js";

export const random = () => randomBytes(32).toString("base64url");
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const signature = (value: string, secret: string) =>
  createHmac("sha256", secret).update(value).digest("base64url");

export function equal(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function makeCsrf(secret: string) {
  const nonce = random();
  return nonce + "." + signature(nonce, secret);
}
export function validCsrf(token: string, secret: string) {
  if (!/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const [nonce, mac] = token.split(".");
  return equal(mac, signature(nonce, secret));
}
export function cookie(req: Request, name: string) {
  const prefix = name + "=";
  return (
    req.headers.cookie
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(prefix))
      ?.slice(prefix.length) || ""
  );
}
export function cookies(secure: boolean) {
  const options: CookieOptions = {
    path: "/",
    httpOnly: true,
    secure,
    sameSite: "lax",
  };
  const prefix = secure ? "__Host-" : "";
  return {
    options,
    session: prefix + "spb_session",
    csrf: prefix + "spb_csrf",
  };
}
export function emailAddress(value: string) {
  const email = value.trim();
  return email.length <= 254 &&
    /^[a-z0-9.!#$%&'*+\-/=?^_`{|}~]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(
      email,
    )
    ? email.toLowerCase()
    : "";
}
export function validPassword(password: string) {
  return (
    Array.from(password).length >= 12 &&
    Buffer.byteLength(password) <= 72 &&
    !password.includes("\0")
  );
}
export async function gate(
  db: Database,
  key: string,
  limit: number,
  seconds: number,
) {
  const result = await db.query<{ hits: number }>(
    `
    INSERT INTO rate_windows(key,hits,expires_at) VALUES($1,1,now()+$2::integer*interval '1 second')
    ON CONFLICT(key) DO UPDATE SET
      hits=CASE WHEN rate_windows.expires_at <= now() THEN 1 ELSE rate_windows.hits+1 END,
      expires_at=CASE WHEN rate_windows.expires_at <= now() THEN EXCLUDED.expires_at ELSE rate_windows.expires_at END
    RETURNING hits`,
    [key, seconds],
  );
  return result.rows[0].hits <= limit;
}
