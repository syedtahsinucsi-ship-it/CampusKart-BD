// Express serves the plain HTML files and passes API requests to backend/api.js.
// There is no frontend build step: edit public/ and refresh the browser.
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createPortProbe } from "node:net";
import { createLocalDb, defaultDataDirectory } from "./backend/database.js";
import { seedDatabase } from "./backend/seed.js";
import { createApi } from "./backend/api.js";
import { authConfiguration } from "./backend/config.js";
import { createOrderEmailDispatcher } from "./backend/order-email.js";
import {
  startAutomaticBackups,
  backupConfiguration,
} from "./backend/backup.js";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const publicDirectory = path.join(projectRoot, "public");
let database;

async function startServer() {
  const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
  if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 12)) {
    throw new Error(
      "Install Node.js 24 LTS, or Node.js 22.12 or newer, from https://nodejs.org.",
    );
  }
  try {
    process.loadEnvFile?.(path.join(projectRoot, ".env"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const port = Number(process.env.PORT || 3002);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      "PORT must be a whole number between 1 and 65535. Remove PORT from .env to use 3002.",
    );
  }
  // Refuse an occupied port before opening a database another process may use.
  await new Promise((resolve, reject) => {
    const probe = createPortProbe();
    probe.once("error", reject);
    probe.listen(port, "0.0.0.0", () => probe.close(resolve));
  });

  const demoMode = process.env.DEMO_MODE === "true";
  if (demoMode && process.env.NODE_ENV === "production")
    throw new Error("DEMO_MODE cannot be enabled in production.");
  if (
    process.env.NODE_ENV === "production" &&
    !/^https:\/\//.test(process.env.APP_URL || "")
  )
    throw new Error("Set APP_URL to the HTTPS production website URL.");
  const authenticationSecret =
    process.env.JWT_SECRET ||
    (demoMode
      ? "local-simple-demo-secret-change-before-production-2026"
      : undefined);
  if (!authenticationSecret || authenticationSecret.length < 32) {
    throw new Error(
      "Set JWT_SECRET to at least 32 characters. The local demo supplies a development secret only when DEMO_MODE is enabled.",
    );
  }
  console.log("CampusKart BD: opening the database...");
  database = await createLocalDb({
    path: path.resolve(
      projectRoot,
      process.env.DATA_DIR || defaultDataDirectory,
    ),
  });
  if (
    !demoMode &&
    process.env.NODE_ENV === "production" &&
    (await database.query("SELECT key FROM app_settings WHERE key='seed-v1'"))
      .length
  )
    throw new Error(
      "Production cannot use a database containing fictional demo data. Select a separate empty production DATA_DIR or DATABASE_URL. No existing data has been deleted.",
    );
  if (demoMode) await seedDatabase(database);
  const localBackupConfig =
    database.kind === "pglite" ? backupConfiguration(projectRoot) : null;
  const handleApiRequest = createApi({
    db: database,
    secret: authenticationSecret,
    mode: demoMode ? "demo" : "production",
  });

  const app = express();
  app.disable("x-powered-by");
  const trustedProxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
  if (
    !Number.isInteger(trustedProxyHops) ||
    trustedProxyHops < 0 ||
    trustedProxyHops > 3
  )
    throw new Error(
      "TRUST_PROXY_HOPS must be an integer from 0 to 3. Leave it at 0 unless a trusted reverse proxy is configured.",
    );
  app.set("trust proxy", trustedProxyHops);
  if (process.env.NODE_ENV === "production") {
    const canonical = new URL(process.env.APP_URL);
    if (
      canonical.protocol !== "https:" ||
      canonical.username ||
      canonical.password
    )
      throw new Error(
        "Production APP_URL must be a valid HTTPS URL without credentials.",
      );
    app.use((request, response, next) => {
      if (request.secure) return next();
      return response.redirect(
        308,
        canonical.origin +
          (request.originalUrl.startsWith("/")
            ? request.originalUrl
            : "/" + request.originalUrl),
      );
    });
  }
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "https:", "data:"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: null,
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(
    "/api",
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 500,
      standardHeaders: "draft-7",
      legacyHeaders: false,
    }),
  );
  app.use(
    "/api/auth",
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 60,
      standardHeaders: "draft-7",
      legacyHeaders: false,
    }),
  );
  app.use("/api", express.text({ type: () => true, limit: "3mb" }));

  // Express converts the HTTP request/response; backend/api.js handles business
  // rules. Prices, stock checks and permissions always stay on the server.
  app.use("/api", async (request, response, next) => {
    try {
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) {
        if (value !== undefined)
          headers.set(name, Array.isArray(value) ? value.join(",") : value);
      }
      const apiRequest = new Request(
        `${request.protocol}://${request.get("host")}${request.originalUrl}`,
        {
          method: request.method,
          headers,
          ...(["GET", "HEAD"].includes(request.method)
            ? {}
            : { body: request.body || "" }),
        },
      );
      const apiResponse = await handleApiRequest(apiRequest);
      response.status(apiResponse.status);
      apiResponse.headers.forEach((value, name) =>
        response.setHeader(name, value),
      );
      response.send(Buffer.from(await apiResponse.arrayBuffer()));
    } catch (error) {
      next(error);
    }
  });

  // Direct .html links are the normal navigation. These short aliases also
  // support older bookmarks without exposing files outside public/.
  app.use(express.static(publicDirectory));
  function sendPage(filename) {
    return (request, response, next) =>
      response.sendFile(
        path.join(publicDirectory, filename),
        (error) => error && next(error),
      );
  }
  app.get("/", sendPage("index.html"));
  app.get("/shop", (request, response) => {
    const query = new URL(request.originalUrl, "http://localhost").search;
    response.redirect("/shop.html" + query);
  });
  app.get("/bundles", (request, response) => response.redirect("/shop.html?category=Bundles"));
  app.get("/product/:id", (request, response) =>
    response.redirect("/product.html?id=" + encodeURIComponent(request.params.id)),
  );
  app.get(["/login", "/signup"], sendPage("login.html"));
  app.get(["/cart", "/checkout"], sendPage("cart.html"));
  app.get("/orders", sendPage("orders.html"));
  app.get("/orders/:id", (request, response) =>
    response.redirect("/orders.html?id=" + encodeURIComponent(request.params.id)),
  );
  app.get("/account", sendPage("account.html"));
  app.get("/wishlist", (request, response) => response.redirect("/shop.html?view=wishlist"));
  app.get(/^\/seller(?:\/.*)?$/, (request, response) => response.redirect("/seller.html"));
  app.get(/^\/admin(?:\/.*)?$/, (request, response) => response.redirect("/admin.html"));
  app.use((request, response, next) => {
    response.status(404);
    const navigation = ["GET", "HEAD"].includes(request.method) &&
      (request.get("accept") || "").includes("text/html");
    if (navigation) return sendPage("404.html")(request, response, next);
    response.json({ error: "Page or file not found." });
  });
  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);
    console.error(error.message);
    const status = error.status || 500;
    response.status(status).json({
      error:
        status === 413
          ? "The request is too large."
          : status === 404
            ? "Page or file not found."
            : "The server could not complete the request.",
    });
  });

  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(port, "0.0.0.0", () => {
      listener.removeListener("error", reject);
      resolve(listener);
    });
    listener.once("error", reject);
  });
  console.log(`CampusKart BD Simple is ready: http://localhost:${port}`);
  console.log(
    demoMode
      ? "Presentation demo: buyer@campuskart.demo / seller@campuskart.demo / admin@campuskart.demo; password Campus123!"
      : "Production mode: demo sign-in is disabled.",
  );
  console.log("Keep this window open. Press Ctrl+C to stop the website.");

  const emailConfig = authConfiguration();
  const emailDispatcher = !demoMode || emailConfig.demoSendEmail ? createOrderEmailDispatcher({
    db: database,
    config: emailConfig,
  }) : null;
  const pollSeconds = Math.max(
    5,
    Math.min(3600, Number(emailConfig.orderEmailPollSeconds) || 30),
  );
  const deliverEmails = () =>
    emailDispatcher
      .dispatchPending()
      .catch(() =>
        console.error(
          "CampusKart: the order email worker could not complete its queue check. No successful delivery is claimed.",
        ),
      );
  if (emailDispatcher) void deliverEmails();
  const emailTimer = emailDispatcher ? setInterval(deliverEmails, pollSeconds * 1000) : null;
  emailTimer?.unref();
  const stopBackups =
    database.kind === "pglite"
      ? startAutomaticBackups(database, { projectRoot, ...localBackupConfig })
      : async () => {};

  let closing = false;
  function stopServer() {
    if (closing) return;
    closing = true;
    clearInterval(emailTimer);
    server.close(async () => {
      await emailDispatcher?.close();
      await stopBackups();
      await database.close();
      process.exit(0);
    });
  }
  process.on("SIGINT", stopServer);
  process.on("SIGTERM", stopServer);
}

startServer().catch(async (error) => {
  console.error("\nCampusKart BD could not start.");
  if (error.code === "EADDRINUSE") {
    console.error(
      `Port ${process.env.PORT || 3002} is in use. Close the other server or choose a different PORT in .env.`,
    );
  } else if (["EACCES", "EPERM"].includes(error.code)) {
    console.error(
      "This folder or port is not writable. Extract the ZIP to a folder you own and run the launcher again.",
    );
  } else {
    console.error(error.stack || error.message);
  }
  if (!process.env.DATABASE_URL) {
    console.error(
      `Local database folder: ${process.env.DATA_DIR || defaultDataDirectory}`,
    );
  }
  if (database) {
    try {
      await database.close();
    } catch {}
  }
  process.exitCode = 1;
});
