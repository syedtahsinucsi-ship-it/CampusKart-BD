// Snapshots come from the running PGlite engine, not a copy of files mid-write.
// Archives contain private records and stay outside the public web directory.
import {
  mkdir,
  writeFile,
  rename,
  readdir,
  readFile,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";

const archivePattern = /^campuskart-backup-[0-9T_Z-]+-[a-f0-9-]+\.tgz$/;
export function backupConfiguration(projectRoot, env = process.env) {
  const intervalHours = Number(env.BACKUP_INTERVAL_HOURS ?? 24);
  const retention = Number(env.BACKUP_RETENTION ?? 7);
  if (
    !Number.isFinite(intervalHours) ||
    intervalHours < 0 ||
    intervalHours > 168
  )
    throw new Error(
      "BACKUP_INTERVAL_HOURS must be between 0 (disabled) and 168.",
    );
  if (!Number.isInteger(retention) || retention < 1 || retention > 50)
    throw new Error("BACKUP_RETENTION must be an integer between 1 and 50.");
  const directory = path.resolve(projectRoot, env.BACKUP_DIR || "./backups");
  const relative = path.relative(path.join(projectRoot, "public"), directory);
  if (
    relative === "" ||
    (!relative.startsWith(".." + path.sep) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  )
    throw new Error(
      "BACKUP_DIR must be outside public/ because backups contain private data.",
    );
  return { directory, intervalHours, retention };
}

export async function writeDatabaseBackup(
  db,
  { directory, retention = 7 } = {},
) {
  if (db.kind !== "pglite")
    throw new Error(
      "Local snapshots support PGlite only. Use your PostgreSQL provider backups or pg_dump for PostgreSQL.",
    );
  if (!directory) throw new Error("A backup directory is required.");
  if (!Number.isInteger(retention) || retention < 1 || retention > 50)
    throw new Error("Backup retention must be between 1 and 50.");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const snapshot = await db.exportDataDirectory();
  const bytes = Buffer.from(await snapshot.arrayBuffer());
  const createdAt = new Date().toISOString();
  const name = `campuskart-backup-${createdAt.replaceAll(":", "-").replaceAll(".", "_")}-${randomUUID()}.tgz`;
  const target = path.join(directory, name),
    temporary = target + ".tmp";
  const metadata = {
    format: "pglite-data-directory-gzip",
    createdAt,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
  await rename(temporary, target);
  await writeFile(target + ".json", JSON.stringify(metadata, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  // Delete only this application's named archives after the new snapshot exists.
  const archives = (await readdir(directory))
    .filter((name) => archivePattern.test(name))
    .sort()
    .reverse();
  for (const old of archives.slice(retention)) {
    await unlink(path.join(directory, old));
    await unlink(path.join(directory, old + ".json")).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  return { file: target, ...metadata };
}

export async function readBackupArchive(file) {
  const bytes = await readFile(file);
  const manifest = await readFile(file + ".json", "utf8")
    .then(JSON.parse)
    .catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
  if (
    manifest &&
    (manifest.bytes !== bytes.length ||
      manifest.sha256 !== createHash("sha256").update(bytes).digest("hex"))
  )
    throw new Error(
      "Backup checksum does not match its manifest. The backup may be incomplete or changed.",
    );
  return new Blob([bytes]);
}

export function startAutomaticBackups(
  db,
  { projectRoot, logger = console, ...overrides } = {},
) {
  const config = {
    ...backupConfiguration(projectRoot || process.cwd()),
    ...overrides,
  };
  if (db.kind !== "pglite" || config.intervalHours === 0) return async () => {};
  let stopped = false,
    job = null;
  function run() {
    if (stopped || job) return;
    job = writeDatabaseBackup(db, config)
      .then(() =>
        logger.log("CampusKart BD: private local database backup saved."),
      )
      .catch(() =>
        logger.error(
          "CampusKart BD: database backup failed. Check BACKUP_DIR permissions and disk space.",
        ),
      )
      .finally(() => {
        job = null;
      });
  }
  const timer = setInterval(run, config.intervalHours * 3600000);
  timer.unref();
  run();
  return async () => {
    stopped = true;
    clearInterval(timer);
    if (job) await job;
  };
}
