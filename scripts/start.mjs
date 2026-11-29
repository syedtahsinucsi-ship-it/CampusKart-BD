import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";

// Run every command from the folder containing server.js.
const project = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
process.chdir(project);
try {
  process.loadEnvFile();
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const pause = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function healthy(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(1000),
    });
    const data = await response.json();
    return response.ok && data.service === "CampusKart BD Simple API";
  } catch {
    return false;
  }
}

async function available(port) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "0.0.0.0", () => probe.close(() => resolve(true)));
  });
}

function openBrowser(url) {
  console.log(`\nOpen ${url}`);
  if (process.env.CAMPUSKART_NO_BROWSER === "true") return;
  const program =
    process.platform === "win32"
      ? "rundll32.exe"
      : process.platform === "darwin"
        ? "open"
        : "xdg-open";
  const args =
    process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  const browser = spawn(program, args, { detached: true, stdio: "ignore" });
  browser.on("error", () =>
    console.log("Paste the address above into your browser."),
  );
  browser.unref();
}

function showPhoneAddresses(port) {
  const addresses = Object.values(networkInterfaces()).flat()
    .filter((entry) => entry?.family === "IPv4" && !entry.internal)
    .map((entry) => entry.address);
  if (addresses.length) {
    console.log("Phone demo on the same Wi-Fi (sample accounts only):");
    for (const address of new Set(addresses)) console.log(`  http://${address}:${port}`);
  }
}

async function installDependencies() {
  if (
    existsSync(path.join(project, "node_modules/express/package.json")) &&
    existsSync(path.join(project, "node_modules/nodemailer/package.json")) &&
    existsSync(
      path.join(project, "node_modules/@electric-sql/pglite/package.json"),
    )
  )
    return;
  console.log("Installing packages. Internet is needed for this first setup.");
  const program =
    process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : "npm";
  const args =
    process.platform === "win32"
      ? ["/d", "/s", "/c", "npm ci --no-audit --no-fund"]
      : ["ci", "--no-audit", "--no-fund"];
  await new Promise((resolve, reject) => {
    const installer = spawn(program, args, {
      cwd: project,
      stdio: "inherit",
      env: process.env,
    });
    installer.once("error", reject);
    installer.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(
            new Error(
              "Package installation failed. Check the internet connection and run the launcher again.",
            ),
          ),
    );
  });
}

async function start() {
  if (process.env.NODE_ENV === "production")
    throw new Error(
      "The demonstration launcher is unavailable in production. Use npm start with production settings.",
    );
  process.env.DEMO_MODE = "true"; // Running npm run demo explicitly opts into fictional accounts.
  console.log("\nCampusKart BD — local marketplace");
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 12))
    throw new Error(
      "Install Node.js 24 LTS or a supported newer version from https://nodejs.org.",
    );
  let port = Number(process.env.PORT || 3002);
  if (!Number.isInteger(port) || port < 1 || port > 65525)
    throw new Error("PORT must be a number between 1 and 65525.");
  const firstPort = port;
  for (; port < firstPort + 10; port++) {
    if (await healthy(port)) {
      console.log("CampusKart is already running. Keep its terminal open.");
      openBrowser(`http://localhost:${port}`);
      showPhoneAddresses(port);
      return;
    }
    if (await available(port)) break;
  }
  if (port === firstPort + 10)
    throw new Error(
      "No free port was found. Close another development server or set PORT in .env.",
    );
  if (port !== firstPort)
    console.log(`Port ${firstPort} is busy; using ${port}.`);
  process.env.PORT = String(port);
  await installDependencies();
  console.log("Starting the server and database. Keep this window open.");
  const server = spawn(process.execPath, ["server.js"], {
    cwd: project,
    env: process.env,
    stdio: "inherit",
  });
  let exited = false;
  const finished = new Promise((resolve, reject) => {
    server.once("error", reject);
    server.once("exit", (code) => {
      exited = true;
      resolve(code);
    });
  });
  const stop = () => {
    if (!exited) server.kill("SIGTERM");
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  let ready = false;
  for (let attempt = 0; attempt < 240 && !exited; attempt++) {
    if (await healthy(port)) {
      ready = true;
      break;
    }
    await pause(500);
  }
  if (ready) {
    console.log("\nCampusKart BD is ready.");
    openBrowser(`http://localhost:${port}`);
    showPhoneAddresses(port);
    console.log("Press Ctrl+C when finished.");
  } else if (!exited) {
    stop();
    await finished;
    throw new Error(
      "The database did not become ready within two minutes. Check the error above.",
    );
  }
  const code = await finished;
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
  if (code)
    throw new Error(
      `The server stopped with exit code ${code}. Read its message above.`,
    );
}

start().catch((error) => {
  console.error("\nCampusKart could not start:", error.message);
  process.exitCode = 1;
});
