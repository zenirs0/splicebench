import { existsSync } from "node:fs";

export function configFromEnv() {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const origin = new URL(process.env.APP_URL || "http://127.0.0.1:3000");
  if (
    !["http:", "https:"].includes(origin.protocol) ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password
  )
    throw Error("APP_URL must be an HTTP(S) origin.");
  const production = process.env.NODE_ENV === "production";
  if (production && origin.protocol !== "https:")
    throw Error("Production requires an HTTPS APP_URL.");
  const secret = process.env.CSRF_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32)
    throw Error("Set a random CSRF_SECRET of at least 32 bytes.");
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw Error("Set DATABASE_URL.");
  if (!process.env.SMTP_URL || !process.env.MAIL_FROM)
    throw Error("Set SMTP_URL and MAIL_FROM.");
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("PORT must be a valid TCP port.");
  return {
    origin: origin.origin,
    secure: origin.protocol === "https:",
    secret,
    databaseUrl,
    smtpUrl: process.env.SMTP_URL,
    mailFrom: process.env.MAIL_FROM,
    port,
    trustProxy: process.env.TRUST_PROXY || (false as const),
  };
}
