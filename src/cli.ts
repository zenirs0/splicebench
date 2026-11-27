import { configFromEnv } from "./config.js";
import { migrate, postgres } from "./db.js";
import { seed } from "./content.js";
import { emailAddress } from "./security.js";

const { databaseUrl } = configFromEnv();
const { db, close } = postgres(databaseUrl);
try {
  const [command, value] = process.argv.slice(2);
  switch (command) {
    case "migrate":
      await migrate(db);
      break;
    case "seed":
      await seed(db);
      break;
    case "admin": {
      const email = emailAddress(value ?? "");
      if (!email) throw Error("Provide a verified account email.");
      const result = await db.query(
        "UPDATE users SET role='admin' WHERE email=$1 AND verified_at IS NOT NULL RETURNING id",
        [email],
      );
      if (!result.rows.length)
        throw Error("No verified account with that email.");
      console.log("Administrator access granted.");
      break;
    }
    case "cleanup":
      await db.query("DELETE FROM sessions WHERE expires_at <= now()");
      await db.query("DELETE FROM rate_windows WHERE expires_at <= now()");
      break;
    default:
      throw Error("Choose migrate, seed, admin, or cleanup.");
  }
} finally {
  await close();
}
