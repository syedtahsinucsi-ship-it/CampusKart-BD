// Real browser coverage for staff membership and the seller order workflow.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import assert from "node:assert/strict";

const root = path.resolve(import.meta.dirname, "..");
await mkdir(path.join(root, "work"), { recursive: true });
const data = await mkdtemp(path.join(root, "work", "seller-browser-db-"));
const probe = createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["server.js"], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    APP_URL: base,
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
let logs = "", browser;
server.stdout.on("data", (chunk) => (logs += chunk));
server.stderr.on("data", (chunk) => (logs += chunk));
const exited = new Promise((resolve) => server.once("exit", resolve));
const checks = [], errors = [];
const pass = (name) => { checks.push(name); console.log("PASS", name); };
async function call(page, url, method = "GET", body) {
  return page.evaluate(async ({ url, method, body }) => {
    const response = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() };
  }, { url, method, body });
}
async function load(page, route) {
  await page.goto(base + route);
  await page.evaluate(() => window.CampusKart.ready);
}
async function page() {
  const instance = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  instance.setDefaultTimeout(15000);
  instance.on("pageerror", (error) => errors.push(error.message));
  return instance;
}
async function sampleLogin(instance, role) {
  await load(instance, "/login.html");
  await instance.locator("#sample-accounts > summary").click();
  await instance.locator(`[data-demo="${role}"]`).click();
  await instance.waitForURL(/orders\.html|seller\.html/);
}
async function order(instance, extra = {}) {
  const result = await call(instance, "/api/orders", "POST", {
    policiesAcknowledged: true,
    fulfillment: "pickup",
    pickupPointId: "main-campus",
    phone: "01700000000",
    paymentMethod: "cod",
    idempotencyKey: crypto.randomUUID(),
    items: [{ productId: "notebook", quantity: 1 }],
    ...extra,
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data.order.sellerOrders[0];
}
async function advance(instance, id, expected, pickupCode) {
  await instance.locator(`[data-manage-order="${id}"]`).click();
  const form = instance.locator(`form[data-order-status="${id}"]`);
  assert.equal(await form.locator('[name="status"]').inputValue(), expected);
  await form.locator('[name="note"]').fill("Prepared and checked for this order.");
  if (pickupCode) await form.locator('[name="pickupCode"]').fill(pickupCode);
  await instance.locator("#save-order-update").click();
  await instance.waitForFunction(() => !document.querySelector("#seller-dialog").open);
  await instance.waitForSelector('[data-order-filter="all"]');
  await instance.locator('[data-order-filter="all"]').click();
  assert.match(await instance.locator(`[data-seller-order="${id}"] .seller-status`).innerText(),
    new RegExp(expected === "Ready for Pickup" ? "Ready for collection" : expected));
}
try {
  let ready = false;
  for (let attempt = 0; attempt < 180; attempt++) {
    if (server.exitCode !== null) throw new Error(logs);
    try { if ((await fetch(base + "/api/health")).ok) { ready = true; break; } } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(ready, logs);
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const member = await page();
  await load(member, "/login.html");
  assert.equal(await member.locator("#sample-accounts").evaluate((node) => node.open), false);
  assert.equal(await member.locator('[data-demo="admin"]').isVisible(), false);
  await member.locator('[data-auth-mode="register"]').click();
  await member.locator('[name="classification"]').selectOption("staff");
  assert.equal(await member.locator("#staff-option").isDisabled(), false);
  await member.screenshot({ path: path.join(root, "docs/screenshots/09-simple-signup.png") });
  pass("one signup supports student or university staff while sample management logins stay collapsed");
  await sampleLogin(member, "universityStaff");
  const staff = (await call(member, "/api/auth/me")).data.user;
  assert.equal(staff.classification, "staff");
  assert.equal(staff.role, "buyer");
  assert.equal(staff.email, "staff1@ucsiuniversity.edu.my");
  assert.equal((await call(member, "/api/admin/users")).status, 403);
  assert.equal((await call(member, "/api/seller/products")).status, 403);
  pass("staff buyer sample has ordinary member access without administrator, pickup or seller authority");
  const staffSeller = await page();
  await load(staffSeller, "/login.html");
  await staffSeller.locator('[name="email"]').fill("staff2@ucsiuniversity.edu.my");
  await staffSeller.locator('[name="password"]').fill("Campus123!");
  await staffSeller.locator("#auth-submit").click();
  await staffSeller.waitForURL(/seller\.html/);
  await staffSeller.waitForSelector('[data-tab="orders"][aria-pressed="true"]');
  assert.equal((await call(staffSeller, "/api/seller/orders")).status, 200);
  assert.equal((await call(staffSeller, "/api/admin/users")).status, 403);
  assert.match(await staffSeller.locator("#seller-section").innerText(), /Your first order starts here/);
  pass("staff seller password login opens the orders workspace with a clear empty state and no management access");
  const buyer = await page();
  await sampleLogin(buyer, "buyer");
  const pickup = await order(buyer), unpaid = await order(buyer, { paymentMethod: "bkash" });
  const seller = await page();
  await sampleLogin(seller, "seller");
  await load(seller, "/seller.html");
  if (await seller.locator("#enter-seller").count())
    await seller.locator("#enter-seller").click();
  await seller.waitForSelector('[data-tab="orders"][aria-pressed="true"]');
  await seller.locator('[data-order-filter="new"]').click();
  assert.ok(await seller.locator(`[data-manage-order="${pickup.id}"]`).isEnabled());
  assert.ok(await seller.locator(`[data-manage-order="${unpaid.id}"]`).isDisabled());
  await seller.screenshot({ path: path.join(root, "docs/screenshots/10-seller-order-workflow.png") });
  pass("seller opens incoming orders first and unpaid digital orders cannot progress");
  await advance(seller, pickup.id, "Processing");
  assert.equal(await seller.locator(`[data-cancel-order="${pickup.id}"]`).count(), 0);
  await advance(seller, pickup.id, "Ready for Pickup");
  await seller.locator(`[data-manage-order="${pickup.id}"]`).click();
  const completion = seller.locator(`form[data-order-status="${pickup.id}"]`);
  await completion.locator('[name="note"]').fill("Buyer presented their collection code.");
  assert.equal(await completion.locator('[name="pickupCode"]').getAttribute("required"), "");
  await completion.locator('[name="pickupCode"]').fill("WRONG-CODE");
  await seller.locator("#save-order-update").click();
  await seller.waitForSelector("#order-update-error:not([hidden])");
  assert.match(await seller.locator("#order-update-error").innerText(), /exact buyer pickup code/);
  await completion.locator('[name="pickupCode"]').fill(pickup.pickupCode);
  await seller.locator("#save-order-update").click();
  await seller.waitForFunction(() => !document.querySelector("#seller-dialog").open);
  await seller.waitForSelector('[data-order-filter="closed"]');
  await seller.locator('[data-order-filter="closed"]').click();
  const closed = seller.locator(`[data-seller-order="${pickup.id}"]`);
  assert.match(await closed.innerText(), /Completed/);
  assert.equal(await closed.locator("[data-manage-order],[data-cancel-order]").count(), 0);
  pass("pickup preparation follows next steps, requires the correct buyer code and closes without further actions");
  // Enable delivery on this owned listing through the same validated product API.
  const listing = (await call(seller, "/api/seller/products")).data.products.find((item) => item.id === "notebook");
  const edited = await call(seller, "/api/seller/products/notebook", "PATCH", {
    ...listing, fulfillmentOptions: ["pickup", "delivery"],
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  const delivery = await order(buyer, { fulfillment: "delivery", address: "House 12, Road 5, Dhaka Bangladesh" });
  await seller.locator("[data-refresh-seller]").click();
  await seller.locator('[data-order-filter="new"]').click();
  await advance(seller, delivery.id, "Processing");
  await seller.locator(`[data-manage-order="${delivery.id}"]`).click();
  assert.equal(await seller.locator('[data-order-status] [name="status"]').inputValue(), "Completed");
  assert.equal(await seller.locator('[data-order-status] [name="pickupCode"]').count(), 0);
  await seller.locator('[data-order-status] [name="note"]').fill("Delivery completed with the buyer.");
  await seller.locator("#save-order-update").click();
  await seller.waitForFunction(() => !document.querySelector("#seller-dialog").open);
  pass("delivery skips pickup readiness and completes without requesting a pickup code");
  await seller.waitForSelector('[data-order-filter="all"]');
  await seller.locator('[data-order-filter="all"]').click();
  await seller.setViewportSize({ width: 390, height: 844 });
  assert.ok(await seller.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await seller.locator('[data-order-filter="new"]').click();
  await seller.evaluate(() => { document.getElementById("notifications")?.replaceChildren(); window.scrollTo(0, 0); });
  await seller.screenshot({ path: path.join(root, "docs/screenshots/11-seller-mobile.png"), fullPage: true });
  await seller.locator('[data-tab="products"]').click();
  await seller.waitForSelector("[data-edit]");
  assert.ok(await seller.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await seller.locator('[data-tab="requests"]').click();
  await seller.waitForFunction(() => document.getElementById("seller-section")?.innerText.includes("Refund & return requests"));
  assert.match(await seller.locator("#seller-section").innerText(), /Refund.*return requests/i);
  pass("seller orders, listing table and return requests remain usable at a 390px phone width");
  assert.equal(errors.length, 0, errors.join("\n"));
  pass("staff and seller screens have no uncaught browser JavaScript errors");
  await writeFile(path.join(root, "docs/browser-seller-evidence.json"), JSON.stringify({
    date: new Date().toISOString(), browser: "Chromium via Playwright",
    checks, uncaughtErrors: errors, viewportSizes: ["1440x1000", "390x844"],
    screenshots: ["09-simple-signup.png", "10-seller-order-workflow.png", "11-seller-mobile.png"].map((name) => "docs/screenshots/" + name),
  }, null, 2));
  console.log(`${checks.length} browser checks passed`);
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
  await exited;
  await rm(data, { recursive: true, force: true });
}
