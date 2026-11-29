import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "..");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test(
  "production redirects HTTP to the canonical HTTPS origin and ignores untrusted forwarding headers",
  { timeout: 45000 },
  async () => {
    await mkdir(path.join(root, "work"), { recursive: true });
    const directory = await mkdtemp(path.join(root, "work", "transport-db-"));
    const probe = createServer();
    await new Promise((r) => probe.listen(0, "127.0.0.1", r));
    const port = probe.address().port;
    await new Promise((r) => probe.close(r));
    const child = spawn(process.execPath, ["server.js"], {
      cwd: root,
      env: {
        ...process.env,
        PORT: String(port),
        DEMO_MODE: "false",
        NODE_ENV: "production",
        APP_URL: "https://campuskart.test",
        JWT_SECRET:
          "production-transport-test-secret-longer-than-32-characters",
        TRUST_PROXY_HOPS: "0",
        DATABASE_URL: "",
        DATA_DIR: directory,
        BACKUP_INTERVAL_HOURS: "0",
        SMTP_HOST: "",
        SMTP_FROM: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let logs = "";
    child.stdout.on("data", (x) => (logs += x));
    child.stderr.on("data", (x) => (logs += x));
    const exited = new Promise((r) => child.once("exit", r));
    try {
      let ready = false;
      for (let i = 0; i < 160; i++) {
        if (child.exitCode !== null) throw new Error(logs);
        try {
          const r = await fetch(`http://127.0.0.1:${port}/api/health`, {
            redirect: "manual",
            signal: AbortSignal.timeout(1000),
          });
          if (r.status === 308) {
            ready = true;
            break;
          }
        } catch {}
        await pause(150);
      }
      assert.ok(ready, logs);
      const response = await fetch(
        `http://127.0.0.1:${port}/login.html?next=cart.html`,
        {
          redirect: "manual",
          headers: {
            "X-Forwarded-Proto": "https",
            "X-Forwarded-Host": "untrusted.example",
          },
        },
      );
      assert.equal(response.status, 308);
      assert.equal(
        response.headers.get("location"),
        "https://campuskart.test/login.html?next=cart.html",
      );
      assert.equal(response.headers.has("set-cookie"), false);
    } finally {
      child.kill("SIGTERM");
      await exited;
      await rm(directory, { recursive: true, force: true });
    }
  },
);
