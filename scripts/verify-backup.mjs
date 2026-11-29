import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { readBackupArchive } from "../backend/backup.js";
const file = process.argv[2];
let engine;
try {
  if (!file)
    throw new Error("Usage: npm run db:verify-backup -- path/to/backup.tgz");
  engine = new PGlite({
    loadDataDir: await readBackupArchive(path.resolve(file)),
  });
  await engine.waitReady;
  const rows = (
    await engine.query(
      "SELECT (SELECT COUNT(*) FROM users) AS users,(SELECT COUNT(*) FROM products) AS products,(SELECT COUNT(*) FROM orders) AS orders",
    )
  ).rows;
  console.log(
    "Backup restored in temporary memory and checked:",
    JSON.stringify(rows[0]),
  );
  console.log("The live database was not changed.");
} catch (error) {
  console.error("Backup verification failed:", error.message);
  process.exitCode = 1;
} finally {
  if (engine) await engine.close();
}
