import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { createLocalDb } from "../backend/database.js";
import {
  writeDatabaseBackup,
  readBackupArchive,
  backupConfiguration,
  startAutomaticBackups,
} from "../backend/backup.js";

test("live PGlite snapshot restores records and schema; retention preserves unrelated files", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "campuskart-backups-")),
    db = await createLocalDb({ memory: true });
  let restored;
  try {
    await db.query(
      "INSERT INTO users(id,name,email,password_hash,role,created_at) VALUES('backup-person','Test student','student@ucsiuniversity.edu.my','private-hash','buyer',?)",
      [new Date().toISOString()],
    );
    await writeFile(path.join(directory, "keep.txt"), "not a database backup");
    await writeDatabaseBackup(db, { directory, retention: 2 });
    await writeDatabaseBackup(db, { directory, retention: 2 });
    const saved = await writeDatabaseBackup(db, { directory, retention: 2 });
    assert.equal(
      (await readdir(directory)).filter((n) => n.endsWith(".tgz")).length,
      2,
    );
    assert.ok((await readdir(directory)).includes("keep.txt"));
    restored = new PGlite({ loadDataDir: await readBackupArchive(saved.file) });
    await restored.waitReady;
    assert.equal(
      (await restored.query("SELECT name FROM users WHERE id='backup-person'"))
        .rows[0].name,
      "Test student",
    );
    assert.ok(
      (await restored.query("SELECT version FROM schema_migrations")).rows
        .length >= 5,
    );
    await writeFile(saved.file, "changed archive");
    await assert.rejects(() => readBackupArchive(saved.file), /checksum/);
  } finally {
    if (restored) await restored.close();
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});
test("backup configuration prevents public exposure and disabled scheduler does no writes", async () => {
  assert.throws(
    () => backupConfiguration("/app", { BACKUP_DIR: "/app/public/backups" }),
    /outside public/,
  );
  assert.throws(
    () => backupConfiguration("/app", { BACKUP_RETENTION: "0" }),
    /RETENTION/,
  );
  let calls = 0;
  const stop = startAutomaticBackups(
    {
      kind: "pglite",
      exportDataDirectory: () => {
        calls++;
        throw new Error("must not run");
      },
    },
    { projectRoot: "/app", intervalHours: 0 },
  );
  await stop();
  assert.equal(calls, 0);
  assert.equal(backupConfiguration("/app", {}).intervalHours, 24);
});
