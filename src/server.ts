import nodemailer from "nodemailer";
import { createApp } from "./app.js";
import { configFromEnv } from "./config.js";
import { postgres } from "./db.js";

const config = configFromEnv();
const { db, close } = postgres(config.databaseUrl);
await db.query("SELECT 1 FROM users LIMIT 1");
const smtp = new URL(config.smtpUrl);
if (
  !["smtp:", "smtps:"].includes(smtp.protocol) ||
  !smtp.hostname ||
  (smtp.pathname && smtp.pathname !== "/") ||
  smtp.search ||
  smtp.hash
) {
  throw Error("SMTP_URL must be an smtp:// or smtps:// endpoint.");
}
const implicitTls = smtp.protocol === "smtps:";
const mail = nodemailer.createTransport({
  host: smtp.hostname,
  port: Number(smtp.port || (implicitTls ? 465 : 587)),
  secure: implicitTls,
  requireTLS: config.secure && !implicitTls,
  auth: smtp.username
    ? {
        user: decodeURIComponent(smtp.username),
        pass: decodeURIComponent(smtp.password),
      }
    : undefined,
  connectionTimeout: 5000,
  greetingTimeout: 5000,
  socketTimeout: 10000,
  disableFileAccess: true,
  disableUrlAccess: true,
});
const app = await createApp(db, {
  ...config,
  async sendVerification(email, link) {
    await mail.sendMail({
      from: config.mailFrom,
      to: email,
      subject: "Verify your Splicebench email",
      text:
        "Open the link below, then select Verify email. It expires in 24 hours.\n\n" +
        link,
    });
  },
});
const server = app.listen(config.port, "0.0.0.0", () =>
  console.log("Splicebench listening on port " + config.port),
);
const shutdown = () => server.close(() => void close());
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
