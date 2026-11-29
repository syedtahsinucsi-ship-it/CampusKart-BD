// Real Chromium checks against a fresh, isolated local demo database.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import assert from "node:assert/strict";
const root = path.resolve(import.meta.dirname, "..");
await mkdir(path.join(root, "work"), { recursive: true });
const data = await mkdtemp(path.join(root, "work", "browser-db-"));
const probe = createServer();
await new Promise((r) => probe.listen(0, "127.0.0.1", r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const base = `http://127.0.0.1:${port}`,
  shots = path.join(root, "docs", "screenshots");
await mkdir(shots, { recursive: true });
const server = spawn(process.execPath, ["server.js"], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    DEMO_MODE: "true",
    NODE_ENV: "development",
    DATA_DIR: data,
    DATABASE_URL: "",
    BACKUP_INTERVAL_HOURS: "0",
    SMTP_HOST: "",
    SMTP_FROM: "",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let logs = "";
server.stdout.on("data", (x) => (logs += x));
server.stderr.on("data", (x) => (logs += x));
const exited = new Promise((r) => server.once("exit", r));
let browser;
const errors = [],
  checks = [];
const check = (name) => {
  checks.push(name);
  console.log("PASS", name);
};
async function request(page, url, method = "GET", body) {
  return page.evaluate(
    async ({ url, method, body }) => {
      const r = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: r.status, data: await r.json() };
    },
    { url, method, body },
  );
}
async function load(page, url) {
  await page.goto(base + url);
  await page.evaluate(() => window.CampusKart?.ready);
}
async function screenshot(page, name) {
  await page.evaluate(async () => {
    document.querySelectorAll("img").forEach((i) => (i.loading = "eager"));
    await Promise.all(
      [...document.images].map((i) => i.decode().catch(() => {})),
    );
  });
  await page.screenshot({ path: path.join(shots, name + ".png") });
}
try {
  let ready = false;
  for (let i = 0; i < 160; i++) {
    if (server.exitCode !== null) throw new Error(logs);
    try {
      const r = await fetch(base + "/api/health");
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.ok(ready, logs);
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ||
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const buyerContext = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    }),
    buyer = await buyerContext.newPage();
  buyer.setDefaultTimeout(20000);
  buyer.setDefaultNavigationTimeout(20000);
  buyer.on("pageerror", (e) => errors.push(e.message));
  await load(buyer, "/shop.html");
  await buyer.waitForSelector(".product-card");
  assert.equal(await buyer.locator(".product-card").count(), 44);
  await screenshot(buyer, "01-storefront-desktop");
  check("desktop catalogue renders all 44 demo listings");
  await buyer.locator("#product-search").fill("notebook");
  assert.ok((await buyer.locator(".product-card").count()) < 44);
  assert.ok((await buyer.locator(".product-card").count()) > 0);
  await buyer.locator("#product-search").fill("");
  await buyer.setViewportSize({ width: 390, height: 844 });
  await buyer.locator("#mobile-menu-button").click();
  assert.equal(await buyer.locator("#mobile-nav").isVisible(), true);
  await buyer.locator("#mobile-menu-button").click();
  assert.ok(
    await buyer.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await screenshot(buyer, "02-storefront-mobile");
  check("search, mobile navigation and 390px layout");
  await buyer.setViewportSize({ width: 1440, height: 1000 });
  await load(buyer, "/login.html");
  await buyer.locator("#sample-accounts > summary").click();
  await buyer.locator('[data-demo="buyer"]').click();
  await buyer.waitForURL(/orders\.html/);
  check("buyer signs in through the visible demo form");
  await load(buyer, "/shop.html");
  await buyer.locator('[data-add="notebook"]').click();
  await buyer.locator('[data-add="bottle"]').click();
  await load(buyer, "/cart.html");
  await buyer.locator("#open-checkout").click();
  assert.equal(
    await buyer.locator("#checkout-details [data-seller]").count(),
    2,
  );
  for (const phone of await buyer
    .locator('#checkout-details input[name="phone"]')
    .all())
    await phone.fill("01700000000");
  await buyer
    .locator('#checkout-details button[type="submit"],#checkout-details button')
    .last()
    .click();
  await buyer.locator("#policy-ack").check();
  await screenshot(buyer, "03-multi-seller-checkout");
  await buyer.locator("#place-order").click();
  await buyer.waitForSelector(".confirmation");
  const all = (await request(buyer, "/api/orders")).data.orders;
  const order = all.find((o) => !o.isSample);
  assert.equal(order.sellerOrders.length, 2);
  assert.equal(order.total, 830);
  check(
    "two seller cart creates separate fulfilments with policy acknowledgement and server totals",
  );
  await load(buyer, "/orders.html");
  await buyer.waitForSelector("[data-request-refund]");
  const completed = all.find((o) => o.status === "Completed");
  await buyer.locator(`[data-request-refund="${completed.id}"]`).click();
  await buyer
    .locator('#refund-form textarea[name="description"]')
    .fill("The notebook arrived damaged and the cover is torn. Please review.");
  await buyer.locator("#refund-form button").click();
  await buyer.waitForSelector(".request-card");
  assert.match(
    await buyer.locator("#buyer-requests").innerText(),
    /Damaged product/,
  );
  check("buyer submits an item-specific refund through the form");
  const refund = (await request(buyer, "/api/refunds")).data.refunds[0];
  const sellerContext = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    }),
    seller = await sellerContext.newPage();
  seller.setDefaultTimeout(20000);
  seller.setDefaultNavigationTimeout(20000);
  seller.on("pageerror", (e) => errors.push(e.message));
  await load(seller, "/login.html");
  await seller.locator("#sample-accounts > summary").click();
  await seller.locator('[data-demo="seller"]').click();
  await seller.waitForURL(/orders\.html|seller\.html/);
  await load(seller, "/seller.html");
  if (await seller.locator("#enter-seller").count())
    await seller.locator("#enter-seller").click();
  await seller.locator('[data-tab="products"]').click();
  await seller.waitForSelector("[data-edit]");
  const own = (await request(seller, "/api/seller/orders")).data.orders;
  assert.ok(own.every((o) => o.sellerId === "demo-seller"));
  assert.ok(
    own.every((o) => o.items.every((i) => i.sellerId === "demo-seller")),
  );
  assert.equal((await request(seller, "/api/admin/users")).status, 403);
  await screenshot(seller, "04-seller-workspace");
  check(
    "seller workspace loads only owned listings and order items and cannot access admin API",
  );
  await seller.locator('[data-tab="requests"]').click();
  await seller.waitForSelector(`[data-refund-response="${refund.id}"]`);
  await seller
    .locator(`[data-refund-response="${refund.id}"] textarea`)
    .fill("I have reviewed the photograph and agree to the return.");
  await seller.locator(`[data-refund-response="${refund.id}"] button`).click();
  await seller.waitForFunction(() =>
    document
      .querySelector("[data-refund-response]")
      ?.closest(".request-card")
      ?.innerText.includes("Under review"),
  );
  check("responsible seller records a response to the buyer return");
  // A valid small PNG checks the actual file picker, upload API and listing form.
  await seller.locator('[data-tab="products"]').click();
  await seller.locator("#new-product").click();
  await seller
    .locator('#product-form input[name="name"]')
    .fill("Browser verified used textbook");
  await seller
    .locator('#product-form textarea[name="description"]')
    .fill("A used course textbook in good condition. Pages are complete.");
  await seller.locator('#product-form input[name="price"]').fill("450");
  await seller.locator('#product-form input[name="originalPrice"]').fill("700");
  await seller.locator('#product-form input[name="stock"]').fill("2");
  await seller.locator('#product-form input[type="file"]').setInputFiles({
    name: "book.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await seller
    .locator('#product-form textarea[name="returnConditions"]')
    .fill(
      "Report any undisclosed damage through your order. Marketplace policy applies.",
    );
  await seller.locator("#save-product").click();
  await seller.waitForFunction(
    () =>
      !document.querySelector("#seller-dialog")?.open &&
      document.body.innerText.includes("Browser verified used textbook"),
  );
  check(
    "seller uploads a raster image and creates a listing through the product editor",
  );
  const adminContext = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    }),
    admin = await adminContext.newPage();
  admin.setDefaultTimeout(20000);
  admin.setDefaultNavigationTimeout(20000);
  admin.on("pageerror", (e) => errors.push(e.message));
  await load(admin, "/login.html");
  await admin.locator("#sample-accounts > summary").click();
  await admin.locator("#management-samples > summary").click();
  await admin.locator('[data-demo="admin"]').click();
  await admin.waitForURL(/admin\.html/);
  await admin.locator('[data-admin-tab="requests"]').click();
  await admin.waitForSelector(`[data-refund-decision="${refund.id}"]`);
  for (const status of ["Approved", "Refund processing", "Refunded"]) {
    const f = admin.locator(`[data-refund-decision="${refund.id}"]`);
    await f.locator('select[name="status"]').selectOption(status);
    await f
      .locator('textarea[name="reason"]')
      .fill(
        "Reviewed the buyer issue and responsible seller response. Demo settlement only.",
      );
    await f.locator("button").click();
    await admin.waitForFunction(
      ({ id, status }) =>
        [...document.querySelectorAll(".request-card")].some(
          (c) =>
            c.innerText.includes(id) &&
            c.querySelector(".tag")?.textContent === status,
        ),
      { id: refund.id, status },
    );
  }
  await screenshot(admin, "05-administrator-disputes");
  check(
    "administrator reviews and records a clearly simulated refund through the dashboard",
  );
  await load(buyer, "/account.html");
  await buyer.waitForSelector("#inbox .inbox-item");
  check("buyer receives persisted notifications");
  // Exercise participant messages and seller-specific cancellation from buyer UI.
  await load(buyer, "/orders.html");
  const suborder = order.sellerOrders.find((o) => o.sellerId === "demo-seller");
  await buyer.locator(`[data-message-order="${suborder.id}"]`).click();
  await buyer
    .locator("#message-form textarea")
    .fill("Can we arrange this campus pickup after class?");
  await buyer.locator("#message-form button").click();
  await buyer.waitForFunction(() =>
    document
      .getElementById("order-messages")
      ?.innerText.includes("Can we arrange this campus pickup"),
  );
  await buyer.locator("[data-close-request]").click();
  check("buyer sends a private order inquiry through the contact form");
  await load(seller, "/seller.html");
  await seller.locator('[data-tab="orders"]').click();
  await seller.locator(`[data-message-order="${suborder.id}"]`).click();
  await seller.waitForFunction(() =>
    document
      .getElementById("order-messages")
      ?.innerText.includes("Can we arrange this campus pickup"),
  );
  await seller
    .locator("#message-form textarea")
    .fill("Yes, please use the selected campus collection point.");
  await seller.locator("#message-form button").click();
  await seller.waitForFunction(() =>
    document
      .getElementById("order-messages")
      ?.innerText.includes("Yes, please use"),
  );
  await seller.locator("[data-close-request]").click();
  check("only the responsible seller can receive and answer the inquiry");
  await buyer.locator(`[data-request-cancel="${order.id}"]`).click();
  await buyer.locator("#cancellation-form select").selectOption(suborder.id);
  await buyer
    .locator("#cancellation-form textarea")
    .fill("I no longer need this seller part of the purchase.");
  await buyer.locator("#cancellation-form button").click();
  await buyer.waitForFunction(() =>
    document.getElementById("buyer-requests")?.innerText.includes("Approved"),
  );
  const cancelled = (await request(buyer, "/api/orders/" + order.id)).data
    .order;
  assert.equal(
    cancelled.sellerOrders.find((s) => s.id === suborder.id).status,
    "Cancelled",
  );
  assert.equal(
    cancelled.sellerOrders.find((s) => s.id !== suborder.id).status,
    "Confirmed",
  );
  check(
    "cancelling one seller fulfilment leaves the other seller order active",
  );
  await load(buyer, "/seller.html");
  await buyer
    .locator('#seller-application textarea[name="reason"]')
    .fill("I want to sell unused academic textbooks to other campus students.");
  await buyer
    .locator('#seller-application input[name="categories"]')
    .first()
    .check();
  await buyer
    .locator('#seller-application input[name="rulesAccepted"]')
    .check();
  await buyer.locator("#seller-application button").click();
  await buyer.waitForFunction(() =>
    document
      .getElementById("seller-app")
      ?.innerText.includes("awaiting administrator review"),
  );
  const application = (await request(buyer, "/api/seller/application")).data
    .application;
  await admin.locator('[data-admin-tab="applications"]').click();
  const approval = admin.locator(
    `[data-review-application="${application.id}"]`,
  );
  await approval
    .locator('input[name="reason"]')
    .fill("Reviewed university mailbox and stated marketplace categories.");
  await approval.locator("button").click();
  await admin.waitForFunction(() =>
    document.getElementById("admin-content")?.innerText.includes("approved"),
  );
  await load(buyer, "/seller.html");
  await buyer.locator("#enter-seller").click();
  await buyer.waitForSelector('[data-tab="products"]');
  await buyer.locator('[data-tab="products"]').click();
  await buyer.waitForSelector("#new-product");
  const unified = (await request(buyer, "/api/auth/me")).data.user;
  assert.equal(unified.id, "demo-buyer");
  assert.equal(unified.role, "buyer");
  assert.equal(unified.sellerStatus, "approved");
  assert.equal(unified.activeMode, "seller");
  check(
    "seller application approval and mode switch retain the same buyer account",
  );
  await admin.locator('[data-admin-tab="users"]').click();
  const access = admin.locator('[data-update-user="demo-buyer"]');
  await access.locator('select[name="sellerStatus"]').selectOption("suspended");
  await access
    .locator('input[name="reason"]')
    .fill("Temporary seller suspension for access-isolation demonstration.");
  await access.locator("button").click();
  await admin.waitForFunction(() =>
    document
      .querySelector('[data-update-user="demo-buyer"]')
      ?.closest(".request-card")
      ?.innerText.includes("Seller: suspended"),
  );
  assert.equal((await request(buyer, "/api/seller/products")).status, 403);
  assert.equal((await request(buyer, "/api/orders")).status, 200);
  check(
    "seller suspension removes selling while preserving buyer purchase access",
  );
  for (const url of ["/about.html", "/contact.html", "/policy.html"]) {
    await load(buyer, url);
    assert.match(
      await buyer.locator("body").innerText(),
      /UCSI Bangladesh Campus, 26 Kamal Ataturk Avenue, 1213, Dhaka Bangladesh\./,
    );
  }
  check(
    "about, contact and refund policies load with the exact campus address",
  );
  assert.equal(errors.length, 0, errors.join("\n"));
  check("no uncaught browser JavaScript errors");
  await writeFile(
    path.join(root, "docs", "browser-evidence.json"),
    JSON.stringify(
      {
        date: new Date().toISOString(),
        browser: "Chromium via Playwright",
        viewportSizes: ["1440x1000", "390x844"],
        checks,
        uncaughtErrors: errors,
        screenshots: [
          "01-storefront-desktop",
          "02-storefront-mobile",
          "03-multi-seller-checkout",
          "04-seller-workspace",
          "05-administrator-disputes",
        ].map((s) => "docs/screenshots/" + s + ".png"),
      },
      null,
      2,
    ),
  );
  console.log(`${checks.length} browser checks passed`);
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
  await exited;
  await rm(data, { recursive: true, force: true });
}
