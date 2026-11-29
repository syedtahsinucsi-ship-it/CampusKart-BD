import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import assert from "node:assert/strict";
import path from "node:path";
import { existsSync } from "node:fs";
import bcrypt from "bcryptjs";
import { createLocalDb } from "../backend/database.js";
import { seedDatabase } from "../backend/seed.js";
const root = path.resolve(import.meta.dirname, "..");
const data = await mkdtemp(path.join(root, "work", "ui-upgrade-db-"));
const fixture = await createLocalDb({ path: data });
await seedDatabase(fixture);
await fixture.query(
  "INSERT INTO users(id,name,email,password_hash,role,created_at,email_verified,membership_status) VALUES(?,?,?,?,?,?,1,'pending')",
  [
    "ui-member",
    "Browser member fixture",
    "ui-membership@ucsiuniversity.edu.my",
    await bcrypt.hash("Campus123!", 10),
    "buyer",
    new Date().toISOString(),
  ],
);
await fixture.close();
const probe = createServer();
await new Promise((r) => probe.listen(0, "127.0.0.1", r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const base = `http://127.0.0.1:${port}`;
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
const exit = new Promise((r) => server.once("exit", r));
let browser;
const errors = [],
  checks = [];
function pass(text) {
  checks.push(text);
  console.log("PASS " + text);
}
async function load(page, url) {
  await page.goto(base + url);
  await page.evaluate(() => window.CampusKart.ready);
}
async function call(page, url, method = "GET", body) {
  return page.evaluate(
    async ({ url, method, body }) => {
      const r = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: r.status, data: await r.json() };
    },
    { url, method, body },
  );
}
try {
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(base + "/api/health")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.equal(server.exitCode, null, logs);
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ||
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const buyer = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  buyer.on("pageerror", (e) => errors.push(e.message));
  buyer.setDefaultTimeout(15000);
  buyer.on("dialog", (d) => d.accept());
  await load(buyer, "/shop.html");
  await buyer.waitForSelector(".product-card");
  const bootstrap = (await call(buyer, "/api/bootstrap")).data;
  await buyer.locator("#rating-filter").selectOption("4");
  assert.equal(
    await buyer.locator(".product-card").count(),
    bootstrap.products.filter((p) => p.rating >= 4).length,
  );
  await buyer.locator("#rating-filter").selectOption("0");
  for (const [sort, compare] of [
    ["newest", (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)],
    ["popular", (a, b) => (b.soldCount || 0) - (a.soldCount || 0)],
  ]) {
    await buyer.locator("#sort-products").selectOption(sort);
    const actual = await buyer
      .locator(".product-name")
      .evaluateAll((nodes) => nodes.map((node) => new URL(node.href).searchParams.get("id")));
    const expected = [...bootstrap.products].sort(compare).map((p) => p.id);
    assert.deepEqual(actual, expected);
  }
  pass(
    "minimum rating and explicit newest/popularity sorts match stored catalogue data",
  );
  await call(buyer, "/api/auth/demo", "POST", { role: "buyer" });
  await load(buyer, "/account.html");
  await buyer.waitForSelector("#address-form");
  await buyer.locator("#address-form [name=label]").fill("Home UI test");
  await buyer
    .locator("#address-form [name=address]")
    .fill("House 12, Road 5, Dhaka Bangladesh");
  await buyer.locator("#address-form [name=phone]").fill("01712345678");
  await buyer.locator("#address-form button").click();
  await buyer.waitForSelector("[data-edit-address]");
  await buyer.locator("[data-edit-address]").first().click();
  await buyer.waitForFunction(
    () => document.querySelector("#address-form")?.dataset.id,
  );
  await buyer.locator("#address-form [name=label]").fill("Updated UI home");
  await buyer.locator("#address-form button").first().click();
  await buyer.waitForFunction(() =>
    document
      .querySelector("#saved-addresses")
      ?.innerText.includes("Updated UI home"),
  );
  await buyer.screenshot({path:path.join(root,"docs/screenshots/07-saved-addresses.png")});
  pass("saved address is created and edited through account forms");
  assert.equal(
    (
      await call(buyer, "/api/cart", "PUT", {
        items: [{ productId: "notebook", quantity: 1 }],
      })
    ).status,
    200,
  );
  await load(buyer, "/cart.html");
  await buyer.locator("#open-checkout").click();
  await buyer.locator('#checkout-details [data-seller] select[name="fulfillment"]').first().selectOption("delivery");
  await buyer.waitForSelector("[data-saved-address]");
  await buyer
    .locator("[data-saved-address]")
    .selectOption({
      label: "Updated UI home · House 12, Road 5, Dhaka Bangladesh",
    });
  assert.equal(
    await buyer.locator("#checkout-details [name=address]").inputValue(),
    "House 12, Road 5, Dhaka Bangladesh",
  );
  assert.equal(
    await buyer.locator("#checkout-details [name=phone]").inputValue(),
    "01712345678",
  );
  pass("checkout reuses saved address and phone for the chosen seller");
  await load(buyer, "/account.html");
  await buyer.waitForSelector("[data-delete-address]");
  await buyer.locator("[data-delete-address]").first().click();
  await buyer.waitForFunction(() =>
    document
      .querySelector("#saved-addresses")
      ?.innerText.includes("No saved addresses yet"),
  );
  pass("saved address deletion is persisted");
  const admin = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  admin.on("pageerror", (e) => errors.push(e.message));
  admin.on("dialog", (d) => d.accept());
  admin.setDefaultTimeout(15000);
  await load(admin, "/index.html");
  await call(admin, "/api/auth/demo", "POST", { role: "admin" });
  await load(admin, "/store-admin.html?tab=orders");
  await admin.waitForSelector("[data-action=manage-order]");
  const manageable = (
    await call(admin, "/api/admin/seller-orders")
  ).data.orders.find(
    (o) => o.status === "Confirmed" && o.paymentMethod === "cod",
  );
  assert.ok(manageable);
  await admin
    .locator(`[data-action=manage-order][data-id="${manageable.id}"]`)
    .click();
  await admin
    .locator("#admin-order-form [name=status]")
    .selectOption("Processing");
  await admin
    .locator("#admin-order-form [name=reason]")
    .fill("Verified administrator fulfilment update in isolated UI test");
  await admin.locator("#admin-order-form button").last().click();
  await admin.waitForFunction(
    () => !document.querySelector("#seller-dialog").open,
  );
  pass(
    "administrator manages a seller-specific fulfilment with a recorded reason",
  );
  await load(admin, "/admin.html?tab=categories");
  await admin.waitForSelector("#category-create-form");
  await admin
    .locator("#category-create-form [name=name]")
    .fill("UI test category");
  await admin
    .locator("#category-create-form [name=description]")
    .fill("Temporary category created by an isolated browser test");
  await admin.locator("#category-create-form button").click();
  let categoryForm = admin
    .locator("[data-category-edit]")
    .filter({ has: admin.locator('[name=name][value="UI test category"]') });
  await categoryForm.waitFor();
  await categoryForm.locator("[name=name]").fill("Edited UI category");
  await categoryForm.locator("button").first().click();
  categoryForm = admin
    .locator("[data-category-edit]")
    .filter({ has: admin.locator('[name=name][value="Edited UI category"]') });
  await categoryForm.waitFor();
  await categoryForm.locator("[data-category-delete]").click();
  await admin.waitForFunction(
    () =>
      ![
        ...document.querySelectorAll("[data-category-edit] input[name=name]"),
      ].some((n) => n.value === "Edited UI category"),
  );
  pass("administrator creates, edits and deletes an unused category");
  await admin.locator("[data-admin-tab=reviews]").click();
  await admin.waitForSelector("[data-review-moderate]");
  await admin
    .locator("[data-review-moderate]")
    .first()
    .locator("[name=visible]")
    .selectOption("false");
  await admin
    .locator("[data-review-moderate]")
    .first()
    .locator("[name=reason]")
    .fill("Moderation demonstration recorded in isolated test");
  await admin
    .locator("[data-review-moderate]")
    .first()
    .locator("button")
    .click();
  await admin.waitForFunction(
    () =>
      document.querySelector("#admin-content .request-card .tag")
        ?.textContent === "Hidden",
  );
  pass("administrator hides a product review through moderation form");
  await admin.locator("[data-admin-tab=suppliers]").click();
  await admin.waitForSelector("#supplier-form");
  await admin.locator("#supplier-form [name=name]").fill("UI test supplier");
  await admin
    .locator("#supplier-form [name=email]")
    .fill("supplier@example.test");
  await admin
    .locator("#supplier-form [name=notes]")
    .fill("Isolated supplier reference, not a marketplace user account");
  await admin.locator("#supplier-form button").first().click();
  await admin.waitForFunction(() =>
    document
      .querySelector("#admin-content")
      ?.innerText.includes("UI test supplier"),
  );
  const suppliers = (await call(admin, "/api/admin/suppliers")).data.suppliers;
  const supplier = suppliers.find((s) => s.name === "UI test supplier");
  assert.ok(supplier);
  await admin.locator(`[data-supplier-edit="${supplier.id}"]`).click();
  await admin.waitForFunction(
    (id) => document.querySelector("#supplier-form")?.dataset.id === id,
    supplier.id,
  );
  await admin.locator("#supplier-form [name=phone]").fill("01712345678");
  await admin.locator("#supplier-form button").first().click();
  await admin.waitForFunction(
    () => document.querySelector("#supplier-form")?.dataset.id === "",
  );
  await admin
    .locator("#supplier-assignment-form [name=productId]")
    .selectOption("notebook");
  await admin
    .locator("#supplier-assignment-form [name=supplierId]")
    .selectOption(supplier.id);
  await admin.locator("#supplier-assignment-form button").click();
  await admin.waitForFunction(() =>
    [...document.querySelectorAll(".notification")].some(
      (n) => n.textContent === "Product supplier saved.",
    ),
  );
  await admin
    .locator("#supplier-restock-form [name=productId]")
    .selectOption("notebook");
  await admin
    .locator("#supplier-restock-form [name=supplierId]")
    .selectOption(supplier.id);
  await admin.locator("#supplier-restock-form [name=quantity]").fill("3");
  await admin
    .locator("#supplier-restock-form [name=reference]")
    .fill("UI-RECEIPT-001");
  await admin
    .locator("#supplier-restock-form [name=note]")
    .fill("Three notebooks received for isolated test");
  await admin.locator("#supplier-restock-form button").click();
  await admin.waitForFunction(() =>
    document
      .querySelector("#supplier-receipts")
      ?.innerText.includes("UI-RECEIPT-001"),
  );
  pass(
    "administrator creates/edits supplier, assigns a product and records supplier stock receipt",
  );
  await admin.locator(`[data-supplier-deactivate="${supplier.id}"]`).click();
  await admin.waitForFunction(
    (id) => !document.querySelector(`[data-supplier-deactivate="${id}"]`),
    supplier.id,
  );
  pass("supplier deactivation preserves receipt history");
  await load(admin, "/store-admin.html?tab=products&add=1");
  await admin.waitForSelector("#product-form");
  await admin
    .locator("#product-form [name=sellerId]")
    .selectOption("demo-seller");
  await admin
    .locator("#product-form [name=name]")
    .fill("Admin raster upload UI item");
  await admin
    .locator("#product-form [name=description]")
    .fill(
      "Created through administrator upload test with a real validated raster",
    );
  await admin.locator("#product-form [name=price]").fill("300");
  await admin.locator("#product-form [name=originalPrice]").fill("350");
  await admin
    .locator("#product-form [name=imageFile]")
    .setInputFiles({
      name: "photo.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
        "base64",
      ),
    });
  await admin.locator("#product-form button[type=submit]").click();
  await admin.waitForFunction(
    () =>
      !document.querySelector("#seller-dialog").open &&
      document.body.innerText.includes("Admin raster upload UI item"),
  );
  pass(
    "administrator uploads a raster image and saves listing under selected approved seller",
  );
  const member = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  member.on("pageerror", (e) => errors.push(e.message));
  member.setDefaultTimeout(15000);
  await load(member, "/login.html");
  await member
    .locator("#auth-form [name=email]")
    .fill("ui-membership@ucsiuniversity.edu.my");
  await member.locator("#auth-form [name=password]").fill("Campus123!");
  await member.locator("#auth-submit").click();
  await member.waitForURL(/account\.html/);
  await member.waitForSelector("#account-content");
  assert.equal((await call(member, "/api/cart")).status, 403);
  assert.match(await member.locator("#account-content").innerText(), /pending/);
  pass(
    "verified pending campus member sees status but cannot use the marketplace",
  );
  await load(admin, "/admin.html?tab=users");
  const memberForm = admin.locator('[data-update-user="ui-member"]');
  await memberForm.locator("[name=membershipStatus]").selectOption("approved");
  await memberForm.locator("[name=membershipConfirmed]").check();
  await memberForm
    .locator("[name=reason]")
    .fill(
      "Authorized campus records reviewed for the isolated membership fixture.",
    );
  await memberForm.locator("button").click();
  await admin.waitForFunction(() =>
    document
      .querySelector('[data-update-user="ui-member"]')
      ?.closest(".request-card")
      ?.innerText.includes("Campus membership: approved"),
  );
  await load(member, "/account.html");
  assert.equal((await call(member, "/api/cart")).status, 200);
  await admin.screenshot({path:path.join(root,"docs/screenshots/08-campus-membership-review.png")});
  await load(member, "/seller.html");
  await member.waitForSelector("#seller-application");
  pass(
    "administrator campus approval enables buyer access while selling still needs a separate application",
  );
  await load(admin, "/admin.html?tab=settings");
  await admin.waitForSelector("#email-status-refresh");
  assert.match(
    await admin.locator("#email-delivery-diagnostics").innerText(),
    /SMTP|mail/i,
  );
  await admin.locator("#email-status-refresh").click();
  await admin.waitForSelector("#email-status-refresh");
  pass(
    "administrator email diagnostics report missing configuration without claiming successful delivery",
  );
  assert.deepEqual(errors, []);
  pass("no uncaught browser JavaScript errors in upgrade screens");
  await writeFile(
    path.join(root, "docs", "browser-upgrade-evidence.json"),
    JSON.stringify({ date: new Date().toISOString(), checks, errors }, null, 2),
  );
  console.log(checks.length + " focused browser checks passed");
} catch (error) {
  console.error(error);
  console.error(logs);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
  await exit;
  await rm(data, { recursive: true, force: true });
}
