import path from "node:path";
import { readdir, mkdir, stat } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { readBackupArchive } from "../backend/backup.js";
const [file, destination] = process.argv.slice(2);
let engine;
try {
  if (!file || !destination)
    throw new Error(
      "Usage: npm run db:restore -- path/to/backup.tgz path/to/NEW-empty-database-folder",
    );
  const target = path.resolve(destination),
    root = path.resolve(import.meta.dirname, "..");
  const relative = path.relative(path.join(root, "public"), target);
  if (
    relative === "" ||
    (!relative.startsWith(".." + path.sep) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  )
    throw new Error("The restored database must be outside public/.");
  const existing = await stat(target).catch((e) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (existing && (!existing.isDirectory() || (await readdir(target)).length))
    throw new Error(
      "Destination must be a new or empty folder. Existing databases are never overwritten.",
    );
  const archive = await readBackupArchive(path.resolve(file));
  await mkdir(target, { recursive: true, mode: 0o700 });
  engine = new PGlite({ dataDir: target, loadDataDir: archive });
  await engine.waitReady;
  await engine.query("SELECT 1 FROM users LIMIT 1");
  console.log("Restored to:", target);
  console.log(
    "To use it, stop the app, set DATA_DIR to this folder in .env, then restart. Keep your original database until verified.",
  );
} catch (error) {
  console.error("Restore failed:", error.message);
  process.exitCode = 1;
} finally {
  if (engine) await engine.close();
}
