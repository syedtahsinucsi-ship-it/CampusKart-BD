import path from "node:path";
import { createLocalDb, defaultDataDirectory } from "../backend/database.js";
import { backupConfiguration, writeDatabaseBackup } from "../backend/backup.js";
const projectRoot = path.resolve(import.meta.dirname, "..");
try {
  process.loadEnvFile(path.join(projectRoot, ".env"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
let db;
try {
  // Stop the server first: only one process may open the same PGlite directory.
  db = await createLocalDb({
    path: path.resolve(
      projectRoot,
      process.env.DATA_DIR || defaultDataDirectory,
    ),
  });
  const result = await writeDatabaseBackup(
    db,
    backupConfiguration(projectRoot),
  );
  console.log("Backup saved:", result.file);
  console.log("Keep this private; it includes account and order records.");
} catch (error) {
  console.error("Backup failed:", error.message);
  process.exitCode = 1;
} finally {
  if (db) await db.close();
}
