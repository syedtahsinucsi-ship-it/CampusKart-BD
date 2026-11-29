import { PGlite } from "@electric-sql/pglite";
import { mkdir } from "node:fs/promises";
import nodePath from "node:path";
import os from "node:os";
import { schemaStatements } from "./schema.js";
import { migrateDatabase } from "./migrations.js";

// The simple version keeps its own data. On Windows this also avoids the
// OneDrive-synced Desktop folder used by the presentation's source files.
export const defaultDataDirectory =
  process.platform === "win32"
    ? nodePath.join(
        process.env.LOCALAPPDATA ||
          nodePath.join(os.homedir(), "AppData", "Local"),
        "CampusKartBD-Simple",
        "database",
      )
    : "./data/campuskart";

function postgresSql(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

export async function createLocalDb({
  url = process.env.DATABASE_URL,
  path = process.env.DATA_DIR || defaultDataDirectory,
  memory = false,
} = {}) {
  let engine;
  if (url) {
    const { Pool } = await import("pg");
    engine = new Pool({
      connectionString: url,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
    });
  } else {
    if (!memory) await mkdir(path, { recursive: true });
    engine = new PGlite(memory ? undefined : path);
    await engine.waitReady;
  }
  const db = {
    kind: url ? "postgres" : "pglite",
    async exportDataDirectory() {
      if (url)
        throw new Error(
          "Embedded database export is unavailable for PostgreSQL. Use pg_dump and the documented database backup procedure.",
        );
      return engine.dumpDataDir("gzip");
    },
    async query(sql, params = []) {
      return (await engine.query(postgresSql(sql), params)).rows;
    },
    async batch(statements) {
      // PGlite's transaction API isolates requests; pg requires a checked-out
      // connection, so every statement stays on the same transaction.
      if (!url)
        return engine.transaction(async (tx) => {
          const output = [];
          for (const item of statements)
            output.push(
              await tx.query(postgresSql(item.sql), item.params || []),
            );
          return output;
        });
      const client = await engine.connect();
      try {
        await client.query("BEGIN");
        const output = [];
        for (const item of statements)
          output.push(
            await client.query(postgresSql(item.sql), item.params || []),
          );
        await client.query("COMMIT");
        return output;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await (url ? engine.end() : engine.close());
    },
  };
  const exists = await db.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name='users'",
  );
  if (!exists.length) await db.batch(schemaStatements.map((sql) => ({ sql })));
  await migrateDatabase(db);
  return db;
}
