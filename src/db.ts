import { Pool } from "pg";
import { readFile } from "node:fs/promises";

export interface Database {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    args?: unknown[],
  ): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
}
export function postgres(connectionString: string) {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 5000,
    max: 10,
  });
  pool.on("error", (err) =>
    console.error("PostgreSQL connection failed", err.name),
  );
  const db: Database = {
    query: (sql, args) => pool.query(sql, args),
    exec: (sql) => pool.query(sql),
  };
  return { db, close: () => pool.end() };
}
export async function migrate(db: Database) {
  await db.exec(
    await readFile(new URL("../content/schema.sql", import.meta.url), "utf8"),
  );
}
