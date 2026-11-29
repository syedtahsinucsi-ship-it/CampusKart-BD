import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { once } from "node:events";

const wait = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

test(
  "the simple launcher selects a free port, opens only after readiness, and reuses its own server",
  { timeout: 60000 },
  async () => {
    const directory = await mkdtemp(
      path.join(tmpdir(), "campuskart-simple-launch-"),
    );
    const blocker = createServer((socket) => socket.destroy());
    blocker.listen(0, "0.0.0.0");
    await once(blocker, "listening");
    const occupiedPort = blocker.address().port;
    const environment = {
      ...process.env,
      PORT: String(occupiedPort),
      DATA_DIR: directory,
      DATABASE_URL: "",
      DEMO_MODE: "true",
      CAMPUSKART_NO_BROWSER: "true",
    };
    const child = spawn(process.execPath, ["scripts/start.mjs"], {
      cwd: process.cwd(),
      env: environment,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let logs = "";
    child.stdout.on("data", (chunk) => (logs += chunk));
    child.stderr.on("data", (chunk) => (logs += chunk));
    const finished = once(child, "exit");
    try {
      let port;
      for (let attempt = 0; attempt < 180; attempt++) {
        if (child.exitCode !== null)
          throw new Error("Launcher stopped before readiness: " + logs);
        const match = logs.match(/Open http:\/\/localhost:(\d+)/);
        if (match) {
          port = Number(match[1]);
          break;
        }
        await wait(250);
      }
      assert.ok(port, logs);
      assert.notEqual(port, occupiedPort);
      assert.ok(
        logs.indexOf("CampusKart BD is ready.") <
          logs.indexOf("Open http://localhost:"),
      );
      const base = `http://127.0.0.1:${port}`;
      const health = await (await fetch(base + "/api/health")).json();
      assert.equal(health.service, "CampusKart BD Simple API");
      const page = await fetch(base + "/index.html");
      assert.equal(page.status, 200);
      assert.match(await page.text(), /CampusKart/);
      for (const file of ["styles.css", "common.js", "buyer.js", "seller.js"])
        assert.equal((await fetch(base + "/" + file)).status, 200, file);
      const repeat = spawn(process.execPath, ["scripts/start.mjs"], {
        cwd: process.cwd(),
        env: environment,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let repeated = "";
      repeat.stdout.on("data", (chunk) => (repeated += chunk));
      repeat.stderr.on("data", (chunk) => (repeated += chunk));
      const [code] = await once(repeat, "exit");
      assert.equal(code, 0, repeated);
      assert.match(repeated, /already running/);
      assert.match(repeated, new RegExp("localhost:" + port));
    } finally {
      child.kill("SIGTERM");
      await finished;
      await new Promise((resolve) => blocker.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  },
);
