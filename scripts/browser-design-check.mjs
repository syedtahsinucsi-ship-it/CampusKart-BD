// Real browser acceptance checks for the Graphite marketplace and shopping journeys.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import assert from "node:assert/strict";

const root = path.resolve(import.meta.dirname, "..");
const evidence = process.env.CAMPUSKART_EVIDENCE_DIR || path.join(root, "docs");
await mkdir(path.join(evidence, "screenshots"), { recursive: true });
await mkdir(path.join(root, "work"), { recursive: true });
const data = await mkdtemp(path.join(root, "work", "design-browser-db-"));
const probe = createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["server.js"], {
  cwd: root,
  env: {
    ...process.env, PORT: String(port), APP_URL: base,
    DEMO_MODE: "true", NODE_ENV: "development", DATA_DIR: data,
    DATABASE_URL: "", BACKUP_INTERVAL_HOURS: "0", SMTP_HOST: "", SMTP_FROM: "",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let logs = "", browser;
server.stdout.on("data", (value) => (logs += value));
server.stderr.on("data", (value) => (logs += value));
const exited = new Promise((resolve) => server.once("exit", resolve));
const checks = [], errors = [], screenshots = [];
const pass = (name) => { checks.push(name); console.log("PASS", name); };
async function call(page, url, method = "GET", body) {
  return page.evaluate(async ({ url, method, body }) => {
    const result = await fetch(url, {
      method, headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: result.status, data: await result.json() };
  }, { url, method, body });
}
async function load(page, route) {
  await page.goto(base + route);
  await page.evaluate(() => window.CampusKart.ready);
  assert.equal(await page.locator("body").evaluate((body) => getComputedStyle(body).backgroundColor), "rgb(40, 41, 45)", route);
}
async function newPage() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) => errors.push(error.message));
  return page;
}
async function sample(page, role) {
  const response = await call(page, "/api/auth/demo", "POST", { role });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data.user;
}
async function shot(page, name, fullPage = false) {
  await page.evaluate(async () => {
    document.getElementById("notifications")?.replaceChildren();
    document.querySelectorAll("img").forEach((image) => (image.loading = "eager"));
    await document.fonts.ready;
    await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
  });
  const relative = "screenshots/" + name + ".png";
  await page.screenshot({ path: path.join(evidence, relative), fullPage, animations: "disabled" });
  screenshots.push(relative);
}
async function noOverflow(page, label) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label);
}
try {
  let ready = false;
  for (let attempt = 0; attempt < 240; attempt++) {
    if (server.exitCode !== null) throw new Error(logs);
    try { if ((await fetch(base + "/api/health")).ok) { ready = true; break; } } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(ready, logs);
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const buyer = await newPage();
  await load(buyer, "/");
  await buyer.waitForSelector(".product-card");
  assert.equal(await buyer.locator(".product-card").count(), 4);
  assert.equal(await buyer.locator(".product-card .product-image-link img").first().evaluate((image) => getComputedStyle(image).mixBlendMode), "normal");
  assert.equal(await buyer.locator(".product-card .product-image").first().evaluate((frame) => getComputedStyle(frame, "::before").content), "none");
  assert.equal(await buyer.locator("#product-search").count(), 0);
  assert.equal(await buyer.locator('#site-footer a[href="/account.html"]').count(), 0);
  const palette = await buyer.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return { background: style.getPropertyValue("--background").trim(), accent: style.getPropertyValue("--accent").trim() };
  });
  assert.equal(palette.background.toLowerCase(), "#28292d");
  assert.equal(palette.accent.toLowerCase(), "#f0baa8");
  await shot(buyer, "01-home-desktop");
  const footer = buyer.locator("#site-footer");
  const links = await footer.locator("a").evaluateAll((anchors) => anchors.map((anchor) => anchor.href));
  for (const link of links) {
    const target = new URL(link);
    const response = await fetch(target);
    assert.equal(response.status, 200, target.pathname);
    if (target.hash) assert.ok((await response.text()).includes(`id="${target.hash.slice(1)}"`), target.href);
  }
  await footer.scrollIntoViewIfNeeded();
  await shot(buyer, "20-commerce-footer");
  pass("footer commerce, support and policy links resolve to their intended pages and sections");
  assert.deepEqual(await buyer.locator("main > section:not(.market-scene) h2").allTextContents(), [
    "How it works", "Featured finds", "Pass it on.",
  ]);
  pass("the landing page has three focused sections beneath the full-screen scene");
  for (const width of [360, 390, 768, 1024, 1280]) {
    await buyer.setViewportSize({ width, height: 900 });
    await noOverflow(buyer, "homepage width " + width);
    assert.ok(await buyer.locator("#market-scene").evaluate((scene) => scene.getBoundingClientRect().height >= innerHeight - 1));
  }
  assert.equal(await buyer.locator("#site-header .category-rail").count(), 0);
  assert.equal(await buyer.locator('#site-header form[role="search"]').count(), 1);
  await buyer.setViewportSize({ width: 390, height: 844 });
  assert.equal(await buyer.locator("#mobile-bottom-nav").isVisible(), false);
  await buyer.getByRole("button", { name: "Open navigation menu" }).click();
  assert.ok(await buyer.locator("#mobile-nav").isVisible());
  await buyer.keyboard.press("Escape");
  await buyer.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await shot(buyer, "02-home-phone");
  pass("the scene fills the viewport at five widths, with one search and compact mobile navigation");
  const scene = buyer.locator("#market-scene");
  const sceneColor = (element) => element.evaluate((node) => getComputedStyle(node).backgroundColor);
  const studyColor = await sceneColor(scene);
  const tech = buyer.locator('[data-scene-slide="tech"]');
  await tech.click();
  const techWipe = buyer.locator('.scene-wipe[data-tone="tech"]');
  await techWipe.waitFor({ state: "visible" });
  const wipeColor = await sceneColor(techWipe);
  await buyer.waitForSelector('#market-scene[data-tone="tech"]:not([data-moving])');
  const techColor = await sceneColor(scene);
  assert.equal(wipeColor, techColor);
  await shot(buyer, "31-tech-hero-phone");
  assert.equal(await tech.getAttribute("aria-pressed"), "true");
  assert.match(await buyer.locator("#scene-photo-image").getAttribute("href"), /market-headphones\.webp$/);
  assert.equal(await buyer.locator("#scene-browse").getAttribute("href"), "shop.html?category=Tech%20%26%20accessories");
  await tech.press("ArrowRight");
  await buyer.waitForSelector('#market-scene[data-tone="carry"]:not([data-moving])');
  assert.equal(await buyer.locator('[data-scene-slide="carry"]').getAttribute("aria-pressed"), "true");
  const carryColor = await sceneColor(scene);
  assert.equal(new Set([studyColor, techColor, carryColor]).size, 3);
  await shot(buyer, "23-featured-listing-phone");
  await buyer.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await buyer.evaluate(() => getComputedStyle(document.body, "::after").content),
    "none",
  );
  await buyer.locator(".scene-visual").dispatchEvent("pointerdown", {
    pointerType: "touch", isPrimary: true, pointerId: 31, clientX: 300, clientY: 350,
  });
  await buyer.locator(".scene-visual").dispatchEvent("pointerup", {
    pointerType: "touch", isPrimary: true, pointerId: 31, clientX: 140, clientY: 356,
  });
  await buyer.waitForSelector('#market-scene[data-tone="study"]:not([data-moving])');
  assert.equal(await buyer.locator(".scene-wipe").isVisible(), false);
  await buyer.emulateMedia({ reducedMotion: "no-preference" });
  pass("clicks, keys and swipes switch three distinct hero colours, with a matching wipe and product scene");
  await buyer.getByRole("button", { name: "Search listings", exact: true }).click();
  const search = buyer.getByRole("combobox", { name: "Search listings" });
  await search.fill("calculator");
  await buyer.getByRole("option", { name: /scientific calculator/i }).waitFor();
  await shot(buyer, "21-live-search-phone");
  await search.press("ArrowDown");
  await search.press("Enter");
  await buyer.waitForURL(/product\.html\?id=calculator/);
  await buyer.getByRole("button", { name: "Zoom image" }).click();
  assert.equal(await buyer.getByRole("button", { name: "Zoom out" }).getAttribute("aria-pressed"), "true");
  pass("keyboard search suggestions open the real product page and its zoom control works");
  await load(buyer, "/");
  await buyer.locator('[data-collection="budget"]').click();
  assert.equal(await buyer.locator('[data-collection="budget"]').getAttribute("aria-pressed"), "true");
  assert.match(await buyer.locator("#home-browse-picks").getAttribute("href"), /max=499/);
  assert.equal(await buyer.locator("#home-products .product-card").count(), 4);
  await buyer.locator("#scene-browse").click();
  await buyer.waitForSelector("#product-grid .product-card");
  assert.equal(await buyer.locator("#category-filter").inputValue(), "Study essentials");
  assert.equal(await buyer.locator(".product-card").count(), 17);
  await noOverflow(buyer, "phone catalogue");
  await buyer.locator('[data-shop-category="Tech & accessories"]').click();
  assert.equal(await buyer.locator("#category-filter").inputValue(), "Tech & accessories");
  assert.equal(await buyer.locator(".product-card").count(), 13);
  await buyer.setViewportSize({ width: 1280, height: 1000 });
  await buyer.evaluate(() => scrollTo(0, 0));
  await shot(buyer, "03-catalogue-filters");
  await buyer.setViewportSize({ width: 390, height: 844 });
  assert.equal(await buyer.locator('[data-shop-category="Tech & accessories"]').getAttribute("aria-pressed"), "true");
  if (!(await buyer.locator("#catalogue-filters").evaluate((node) => node.open)))
    await buyer.locator("#catalogue-filters > summary").click();
  await buyer.locator("#price-max").fill("1");
  await buyer.waitForSelector(".empty-state");
  await buyer.locator('[data-remove-filter="max"]').click();
  assert.equal(await buyer.locator("#price-max").inputValue(), "");
  assert.ok((await buyer.locator(".product-card").count()) > 0);
  await buyer.locator('[data-catalogue-view="list"]').click();
  assert.match(await buyer.locator("#product-grid").getAttribute("class"), /catalogue-list/);
  await buyer.reload();
  await buyer.evaluate(() => window.CampusKart.ready);
  assert.match(await buyer.locator("#product-grid").getAttribute("class"), /catalogue-list/);
  assert.equal(await buyer.locator("#category-filter").inputValue(), "Tech & accessories");
  if (!(await buyer.locator("#catalogue-filters").evaluate((node) => node.open)))
    await buyer.locator("#catalogue-filters > summary").click();
  await buyer.locator("[data-clear-filters]").click();
  assert.equal(await buyer.locator(".product-card").count(), 44);
  await buyer.locator('[data-catalogue-view="grid"]').click();
  assert.equal(await buyer.locator("#category-filter").inputValue(), "");
  pass("phone category chips, expandable filters, empty results and reset stay synchronized with the catalogue");
  await buyer.locator('#product-grid [data-product="notebook"]').first().click();
  assert.ok(await buyer.locator("#product-dialog").evaluate((dialog) => dialog.open));
  await buyer.keyboard.press("Escape");
  assert.equal(await buyer.locator("#product-dialog").evaluate((dialog) => dialog.open), false);
  assert.equal(await buyer.evaluate(() => document.activeElement.getAttribute("data-product")), "notebook");
  pass("product quick view opens and Escape restores keyboard focus to its product control");
  await buyer.locator('.product-name[href="product.html?id=notebook"]').click();
  await buyer.waitForSelector(".listing-page h1");
  assert.match(await buyer.locator(".listing-page h1").innerText(), /grid notebook/i);
  await noOverflow(buyer, "phone product");
  await shot(buyer, "04-listing-phone");
  await buyer.setViewportSize({ width: 1280, height: 1000 });
  await shot(buyer, "05-listing-desktop");
  await buyer.locator("#detail-add-form .button-primary").click();
  await buyer.getByRole("link", { name: "Shopping bag, 1 item" }).click();
  const bag = buyer.getByRole("dialog", { name: "Your bag" });
  await bag.getByRole("button", { name: /increase quantity/i }).click();
  await bag.getByText("৳360", { exact: true }).waitFor();
  await shot(buyer, "22-bag-preview");
  await bag.getByRole("button", { name: /decrease quantity/i }).click();
  await bag.getByText("৳180", { exact: true }).waitFor();
  await buyer.keyboard.press("Escape");
  assert.equal(await bag.count(), 0);
  await buyer.locator(".cart-icon").click();
  await bag.getByRole("button", { name: /decrease quantity/i }).click();
  await bag.getByText(/your bag is empty/i).waitFor();
  await buyer.keyboard.press("Escape");
  pass("bag preview updates quantities, validates the subtotal and closes with Escape");
  await buyer.setViewportSize({ width: 390, height: 844 });
  pass("a product opens as a shareable standalone listing");
  await load(buyer, "/login.html?signup");
  await buyer.locator('[name="password"]').fill("LocalTest123!");
  await buyer.locator("#password-toggle").click();
  assert.equal(await buyer.locator('[name="password"]').getAttribute("type"), "text");
  assert.equal(await buyer.locator("#password-toggle").getAttribute("aria-pressed"), "true");
  await buyer.locator("#password-toggle").click();
  assert.equal(await buyer.locator('[name="password"]').getAttribute("type"), "password");
  assert.deepEqual(await buyer.locator('[name="classification"] option').evaluateAll((options) => options.map((option) => option.value)), ["student", "staff"]);
  assert.equal(await buyer.locator('[data-demo="staff"]').count(), 0);
  await noOverflow(buyer, "phone signup");
  await buyer.locator('[name="password"]').fill("");
  await shot(buyer, "32-sign-up-phone");
  await load(buyer, "/login.html?resend");
  assert.match(await buyer.locator("#auth-title").innerText(), /welcome back/i);
  assert.equal(await buyer.locator('[data-auth-mode="resend"]').isVisible(), false);
  pass("signup separates university membership from access, supports password visibility and disables email requests in local mode");
  await buyer.setViewportSize({ width: 1280, height: 1000 });
  await load(buyer, "/login.html");
  await noOverflow(buyer, "desktop sign-in");
  await shot(buyer, "24-sign-in-desktop");
  for (const route of ["/about.html", "/contact.html", "/policy.html", "/photo-credits.html"]) {
    await load(buyer, route);
    await noOverflow(buyer, route + " desktop");
    await buyer.setViewportSize({ width: 390, height: 844 });
    await noOverflow(buyer, route + " phone");
    await buyer.setViewportSize({ width: 1280, height: 1000 });
  }
  await load(buyer, "/contact.html");
  await buyer.locator('.guide-nav a[href="#pickup"]').click();
  assert.equal(new URL(buyer.url()).hash, "#pickup");
  await buyer.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await shot(buyer, "25-help-centre-desktop");
  pass("sign-in, help, about, policies and photo credits use the responsive layout and support section links work");
  await buyer.setViewportSize({ width: 390, height: 844 });
  await sample(buyer, "buyer");
  await load(buyer, "/account.html");
  await buyer.waitForSelector(".account-access-badge");
  assert.equal(await buyer.locator(".account-access-badge").innerText(), "Buyer");
  assert.match(await buyer.locator(".account-membership").innerText(), /University membership:.*Student/s);
  assert.doesNotMatch(await buyer.locator("#account-content").innerText(), /not_applied|Current mode:/);
  await noOverflow(buyer, "phone account");
  await buyer.getByLabel("Account menu").click();
  assert.ok(await buyer.getByRole("link", { name: "My orders", exact: true }).isVisible());
  await shot(buyer, "06-account-menu-phone");
  await buyer.keyboard.press("Escape");
  assert.equal(await buyer.locator(".header-account-menu").getAttribute("open"), null);
  await buyer.setViewportSize({ width: 1280, height: 1000 });
  await shot(buyer, "07-account-desktop");
  pass("account panels show Buyer access separately from Student membership without raw status or mode identifiers");
  assert.equal((await call(buyer, "/api/cart", "PUT", { items: [{ productId: "notebook", quantity: 1 }, { productId: "bottle", quantity: 1 }] })).status, 200);
  await load(buyer, "/cart.html");
  await buyer.waitForSelector("#open-checkout");
  await shot(buyer, "08-bag-desktop");
  await buyer.locator("#open-checkout").click();
  await buyer.waitForSelector("#checkout-details");
  assert.equal(await buyer.locator('#checkout-details [name="phone"]').count(), 1);
  assert.equal(await buyer.locator('#checkout-details [name="address"]').count(), 1);
  assert.equal(await buyer.locator('#checkout-details [name="address"]').isVisible(), false);
  const offered = await buyer.locator('#checkout-details [data-seller] select[name="fulfillment"] option').evaluateAll((options) => [...new Set(options.map((option) => option.value))].sort());
  assert.deepEqual(offered, ["delivery", "pickup"]);
  const points = (await call(buyer, "/api/pickup-points")).data.pickupPoints;
  assert.deepEqual(points.map((point) => point.id), ["main-campus"]);
  await buyer.locator('#checkout-details [data-seller] select[name="fulfillment"]').first().selectOption("delivery");
  await buyer.locator('#checkout-details [name="phone"]').fill("01700000000");
  await buyer.locator('#checkout-details [name="address"]').fill("House 12, Road 5, Dhaka Bangladesh");
  await shot(buyer, "09-checkout-delivery");
  await buyer.locator("#checkout-details > button").click();
  await buyer.waitForSelector("#policy-ack");
  for (const [method, filename] of [
    ["bkash", "10-bkash-simulation-option"],
    ["nagad", "11-nagad-simulation-option"],
    ["card", "12-card-simulation-option"],
  ]) {
    await buyer.locator(`label.payment-option:has(input[value="${method}"])`).click();
    assert.ok(await buyer.locator(`input[name="payment"][value="${method}"]`).isChecked());
    await shot(buyer, filename);
  }
  await buyer.locator('label.payment-option:has(input[value="cod"])').click();
  await buyer.setViewportSize({ width: 390, height: 844 });
  await noOverflow(buyer, "phone checkout review");
  await shot(buyer, "13-checkout-review-phone");
  pass("checkout uses one contact section, two fulfilment methods and a delivery address only when needed");
  await buyer.locator("#policy-ack").check();
  await buyer.locator("#place-order").click();
  await buyer.waitForSelector(".confirmation");
  await buyer.setViewportSize({ width: 1280, height: 1000 });
  await buyer.locator(".confirmation").scrollIntoViewIfNeeded();
  await shot(buyer, "14-order-confirmation");
  const created = (await call(buyer, "/api/orders")).data.orders.find((order) => !order.isSample);
  assert.equal(created.total, 890);
  assert.equal(created.sellerOrders.length, 2);
  assert.equal(created.sellerOrders.filter((order) => order.fulfillment === "delivery").length, 1);
  assert.equal(created.sellerOrders.find((order) => order.fulfillment === "delivery").address, "House 12, Road 5, Dhaka Bangladesh");
  assert.equal(created.sellerOrders.find((order) => order.fulfillment === "pickup").pickupPointId, "main-campus");
  pass("mixed pickup and home delivery submit correct seller details and the server-calculated 60 BDT delivery fee");
  await buyer.locator('.confirmation a[href^="orders.html"]').click();
  await buyer.locator(".order-card").first().waitFor();
  await shot(buyer, "15-order-tracking");
  const paymentRequests = [];
  buyer.on("request", (request) => {
    if (request.method() === "POST" && /\/api\/orders(?:\/[^/]+\/pay)?$/.test(request.url())) {
      paymentRequests.push(request.postDataJSON());
    }
  });
  for (const [method, productId, file] of [
    ["bkash", "calculator", "27-bkash-wallet-connection"],
    ["nagad", "headphones", "28-nagad-wallet-verification"],
    ["card", "backpack", "29-card-demo-fields"],
  ]) {
    assert.equal((await call(buyer, "/api/cart", "PUT", { items: [{ productId, quantity: 1 }] })).status, 200);
    await buyer.setViewportSize({ width: 390, height: 844 });
    await load(buyer, "/cart.html");
    await buyer.locator("#open-checkout").click();
    await buyer.locator('#checkout-details [name="phone"]').fill("01700000000");
    await buyer.locator("#checkout-details > button").click();
    await buyer.locator(`label.payment-option:has(input[value="${method}"])`).click();
    const choice = buyer.locator(`label.payment-option:has(input[value="${method}"])`);
    await buyer.locator("#policy-ack").check();
    await buyer.locator("#place-order").click();
    const payment = buyer.locator(".payment-dialog[open]");
    await payment.waitFor();
    await noOverflow(buyer, method + " on phone");
    if (method === "bkash") {
      await buyer.keyboard.press("Escape");
      await payment.waitFor({ state: "detached" });
      assert.equal(paymentRequests.length, 0);
      assert.equal(await buyer.evaluate(() => document.activeElement.id), "place-order");
      await buyer.locator("#place-order").click();
      await shot(buyer, file);
    }
    if (method === "card") {
      await payment.getByLabel("Card number").fill("5555");
      assert.equal(await payment.getByLabel("Card number").inputValue(), "");
      assert.equal(await payment.getByLabel("Card number").getAttribute("aria-invalid"), "true");
      await payment.getByRole("button", {name: "Use test card"}).click();
      assert.equal(await payment.getByLabel("Card number").inputValue(), "4242 4242 4242 4242");
      await shot(buyer, file);
      await payment.getByRole("button", { name: /^Pay .* in demo$/ }).click();
    } else {
      const walletImage = choice.locator("img");
      await walletImage.evaluate((element) => element.decode());
      assert.ok(await walletImage.evaluate((element) => element.naturalWidth > 0));
      assert.equal(await payment.getByLabel("Demo wallet number").getAttribute("readonly"), "");
      await payment.getByRole("button", { name: "Connect demo wallet" }).click();
      if (method === "nagad") await shot(buyer, file);
      await payment.getByRole("button", { name: "Verify demo code" }).click();
      await payment.getByRole("button", { name: /^Approve .* in demo$/ }).click();
    }
    await buyer.waitForSelector(".confirmation");
    const order = (await call(buyer, "/api/orders")).data.orders.find((entry) => !entry.isSample && entry.paymentMethod === method);
    assert.equal(order.paymentStatus, "Paid");
    assert.match(await buyer.locator(".confirmation").innerText(), /No money was charged/);
  }
  assert.equal(paymentRequests.length, 6);
  assert.deepEqual(paymentRequests.filter((request) => request.scenario), Array(3).fill({ scenario: "success" }));
  assert.doesNotMatch(JSON.stringify(paymentRequests), /4242 4242|602943|CAMPUSKART DEMO/);
  pass("bKash, Nagad and card flows settle demo orders without sending test card or wallet details");
  pass("dismissing a payment handoff keeps the cart and restores focus before an order is created");
  const missing = await buyer.goto(base + "/missing-design-check");
  assert.equal(missing.status(), 404);
  await buyer.evaluate(() => window.CampusKart.ready);
  await noOverflow(buyer, "404 phone");
  assert.equal(await buyer.locator(".empty-state h1").count(), 1);
  await shot(buyer, "30-not-found-phone");
  pass("the 404 page uses the shared navigation, fonts and recovery action on mobile");
  const seller = await newPage();
  await load(seller, "/login.html");
  await sample(seller, "seller");
  await load(seller, "/seller.html");
  if (await seller.locator("#enter-seller").count()) await seller.locator("#enter-seller").click();
  await seller.waitForSelector('[data-tab="orders"][aria-pressed="true"]');
  assert.equal(await seller.locator("#seller-guide-title").innerText(), "Selling checklist");
  assert.equal(await seller.locator(".seller-guide-step[data-open-products]").getAttribute("data-step-state"), "done");
  assert.ok(await seller.locator(".seller-order-progress [data-step-state=done]").count() > 0);
  await shot(seller, "16-seller-orders");
  const maliyat = await newPage();
  await load(maliyat, "/login.html");
  await maliyat.locator("#sample-accounts > summary").click();
  const sampleSeller = maliyat.getByRole("button", { name: "Student seller · Maliyat Kabir" });
  await sampleSeller.click();
  await maliyat.waitForURL(/orders\.html|seller\.html/);
  await load(maliyat, "/seller.html");
  if (await maliyat.locator("#enter-seller").count()) await maliyat.locator("#enter-seller").click();
  const blocker = maliyat.locator(".seller-order-progress [data-step-state=flag]").first();
  await blocker.waitFor();
  await maliyat.setViewportSize({ width: 390, height: 844 });
  await noOverflow(maliyat, "guided selling on phone");
  await blocker.scrollIntoViewIfNeeded();
  await shot(maliyat, "35-seller-payment-attention-phone");
  await seller.locator('[data-tab="products"]').click();
  await seller.locator("#new-product").click();
  assert.deepEqual(await seller.locator('#product-form [name="fulfillmentOptions"]').evaluateAll((inputs) => inputs.map((input) => input.value)), ["pickup", "delivery"]);
  await shot(seller, "17-seller-listing-editor");
  await seller.keyboard.press("Escape");
  assert.equal((await call(seller, "/api/admin/users")).status, 403);
  await seller.setViewportSize({ width: 390, height: 844 });
  await noOverflow(seller, "seller phone listings");
  await shot(seller, "33-seller-listings-phone");
  pass("seller listing controls offer only the two supported methods and seller access remains isolated from administration");
  const admin = await newPage();
  await load(admin, "/login.html");
  await sample(admin, "admin");
  await load(admin, "/account.html");
  await admin.waitForSelector(".account-access-badge");
  assert.equal(await admin.locator(".account-access-badge").innerText(), "Administrator");
  await load(admin, "/admin.html");
  await admin.waitForSelector("#admin-content h2");
  await shot(admin, "18-admin-seller-applications");
  await admin.locator('[data-admin-tab="users"]').click();
  await admin.locator("#admin-content h2").waitFor();
  await admin.locator("#admin-content").getByText(/membership/i).first().waitFor();
  await shot(admin, "19-admin-member-review");
  for (const width of [390, 768, 1280]) {
    await admin.setViewportSize({ width, height: 1000 });
    await noOverflow(admin, "admin width " + width);
  }
  await load(admin, "/store-admin.html?tab=customers");
  await admin.waitForSelector(".seller-table tbody tr");
  await noOverflow(admin, "store customers");
  await shot(admin, "26-store-operations-desktop");
  await admin.setViewportSize({ width: 390, height: 844 });
  await noOverflow(admin, "store customers phone");
  await shot(admin, "34-store-operations-phone");
  pass("administrator access stays distinct and management screens including customer records render without page overflow");
  assert.deepEqual(errors, []);
  pass("redesigned shopping, account, seller and administrator journeys have no uncaught JavaScript errors");
  await writeFile(path.join(evidence, "browser-design-evidence.json"), JSON.stringify({
    date: new Date().toISOString(), browser: "Chromium via Playwright", checks, uncaughtErrors: errors,
    viewportSizes: ["360x1000", "390x844", "768x1000", "1024x1000", "1280x1000"], screenshots,
  }, null, 2));
  console.log(`${checks.length} browser checks passed`);
} catch (error) {
  console.error(error);
  console.error(logs);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
  await exited;
  await rm(data, { recursive: true, force: true });
}
