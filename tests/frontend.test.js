import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM, VirtualConsole } from "jsdom";

const publicDirectory = new URL("../public/", import.meta.url);
const notebook = {
  id: "notebook",
  name: "Everyday Grid Notebook",
  description: "A notebook for class.",
  category: "Study essentials",
  price: 180,
  originalPrice: 220,
  stock: 3,
  image: "/images/notebook.svg",
  rating: 5,
  badge: "Bestseller",
};

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => structuredClone(body),
  };
}

async function commonPage(
  t,
  {
    user = null,
    cart = [],
    wishlist = [],
    guestCart,
    products = [notebook],
    categories = [],
    addresses = [],
    pickupPoints = [],
    respond,
    htmlFile,
    search = "",
  } = {},
) {
  const markup = htmlFile
    ? await readFile(new URL(htmlFile, publicDirectory), "utf8")
    : '<!doctype html><html><body><header id="site-header"></header><main id="test-content"></main><footer id="site-footer"></footer></body></html>';
  const console = new VirtualConsole();
  const errors = [];
  console.on("jsdomError", (error) => {
    // JSDOM deliberately does not navigate between documents. These tests
    // inspect the submitted data and resulting DOM within the current page.
    if (!error.message.includes("Not implemented: navigation"))
      errors.push(error);
  });
  const dom = new JSDOM(markup, {
    url: "http://localhost:3000/" + (htmlFile || "index.html") + search,
    runScripts: "outside-only",
    virtualConsole: console,
  });
  t.after(() => dom.window.close());
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  dom.window.HTMLDialogElement.prototype.close = function (returnValue = "") {
    this.returnValue = returnValue;
    this.removeAttribute("open");
    this.dispatchEvent(new dom.window.Event("close"));
  };
  dom.window.confirm = () => true;
  if (guestCart)
    dom.window.localStorage.setItem(
      "campuskart-guest-cart",
      JSON.stringify(guestCart),
    );
  const calls = [];
  dom.window.fetch = async (path, options = {}) => {
    const call = {
      path,
      ...options,
      body: options.body ? JSON.parse(options.body) : undefined,
    };
    calls.push(call);
    if (respond) {
      const custom = await respond(call);
      if (custom) return custom;
    }
    if (path === "/api/bootstrap")
      return response({
        products,
        categories,
        pickupPoints,
        user: user
          ? {
              emailVerified: true,
              membershipStatus: "approved",
              accountStatus: "active",
              sellerStatus: "not_applied",
              activeMode: "buyer",
              ...user,
            }
          : null,
        demoMode: true,
      });
    if (path === "/api/cart") return response({ items: cart });
    if (path === "/api/wishlist") return response({ products: wishlist });
    if (path === "/api/addresses") return response({ addresses });
    if (path === "/api/notifications") return response({ notifications: [] });
    if (path === "/api/announcements") return response({ announcements: [] });
    throw new Error("Unexpected frontend request: " + path);
  };
  dom.window.eval(
    await readFile(new URL("common.js", publicDirectory), "utf8"),
  );
  await dom.window.CampusKart.ready;
  return {
    dom,
    window: dom.window,
    document: dom.window.document,
    shop: dom.window.CampusKart,
    calls,
    errors,
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

async function buyerPage(t, htmlFile, options = {}) {
  const page = await commonPage(t, { ...options, htmlFile });
  if (htmlFile === "cart.html" || htmlFile === "orders.html") {
    page.window.eval(await readFile(new URL("payment-demo.js", publicDirectory), "utf8"));
  }
  page.window.eval(
    await readFile(
      new URL(
        htmlFile === "login.html" ? "auth-ui.js" : "buyer.js",
        publicDirectory,
      ),
      "utf8",
    ),
  );
  await flush();
  return page;
}

test("historical pickup orders retain their original library and arranged collection details", async (t) => {
  const originalPoint = {
    id: "library-hub", name: "Historical library pickup",
    address: "Original library collection address", hours: "Original collection hours",
  };
  const base = {
    status: "Confirmed", createdAt: "2026-10-01T10:00:00Z",
    paymentMethod: "cod", paymentStatus: "Pending", total: 180,
    items: [], history: [], phone: "01700000000",
  };
  const library = {
    ...base, id: "CK-OLD-LIBRARY", fulfillment: "pickup",
    pickupPointId: "library-hub", pickupPoint: originalPoint,
    sellerOrders: [{
      ...base, id: "old-library-sale", sellerName: "Original seller",
      fulfillment: "pickup", originalFulfillment: "pickup",
      pickupPointId: "library-hub", pickupPoint: originalPoint, address: "",
    }],
  };
  const arranged = {
    ...base, id: "CK-OLD-ARRANGED", fulfillment: "handover",
    address: "Original arranged collection location", pickupPoint: null,
    sellerOrders: [{
      ...base, id: "old-arranged-sale", sellerName: "Original seller",
      fulfillment: "pickup", originalFulfillment: "handover", pickupPoint: null,
      address: "Original arranged collection location",
    }],
  };
  const page = await buyerPage(t, "orders.html", {
    user: { id: "member", name: "Student", role: "buyer" },
    respond: (call) => call.path === "/api/orders"
      ? response({ orders: [library, arranged] }) : undefined,
  });
  const libraryCard = page.document.querySelector('[data-order-card="CK-OLD-LIBRARY"]');
  assert.match(libraryCard.textContent, /Historical library pickup/);
  assert.match(libraryCard.querySelector(".suborder-list").textContent, /Original library collection address/);
  assert.doesNotMatch(libraryCard.querySelector(".order-details").textContent, /Main Campus pickup/);
  const arrangedCard = page.document.querySelector('[data-order-card="CK-OLD-ARRANGED"]');
  assert.match(arrangedCard.textContent, /Pickup \(existing order\)/);
  assert.match(arrangedCard.querySelector(".suborder-list").textContent, /Original arranged collection location/);
  assert.doesNotMatch(arrangedCard.querySelector(".suborder-list").textContent, /Main Campus pickup/);
  assert.deepEqual(page.errors, []);
});

test("signed-in page restores server cart and wishlist instead of an unrelated guest cart", async (t) => {
  const { shop, document, calls } = await commonPage(t, {
    user: { id: "buyer-1", name: "Student", role: "buyer" },
    cart: [{ productId: "notebook", quantity: 2 }],
    wishlist: [notebook],
    guestCart: [{ productId: "notebook", quantity: 1 }],
  });
  assert.equal(shop.state.cart[0].quantity, 2);
  assert.equal(shop.state.wishlist[0], "notebook");
  assert.equal(shop.subtotal(), 360);
  assert.match(
    document.querySelector(".cart-icon").getAttribute("aria-label"),
    /2 items/,
  );
  assert.ok(calls.some((call) => call.path === "/api/cart"));
  assert.ok(calls.some((call) => call.path === "/api/wishlist"));
});

test("guest bag persists a valid addition and rejects quantities above available stock", async (t) => {
  const { shop, window } = await commonPage(t);
  await shop.addToCart("notebook", 2);
  assert.equal(shop.state.cart[0].quantity, 2);
  assert.equal(
    JSON.parse(window.localStorage.getItem("campuskart-guest-cart"))[0]
      .quantity,
    2,
  );
  await assert.rejects(() => shop.addToCart("notebook", 2), /not in stock/);
  assert.equal(
    shop.state.cart[0].quantity,
    2,
    "rejected additions must not modify the bag",
  );
});

test("failed signed-in bag save leaves the last confirmed cart intact", async (t) => {
  const { shop } = await commonPage(t, {
    user: { id: "buyer-1", name: "Student", role: "buyer" },
    cart: [{ productId: "notebook", quantity: 1 }],
    respond: (call) =>
      call.path === "/api/cart" && call.method === "PUT"
        ? response({ error: "Inventory changed. Refresh the bag." }, 409)
        : undefined,
  });
  await assert.rejects(
    () => shop.addToCart("notebook", 1),
    /Inventory changed/,
  );
  assert.equal(shop.state.cart[0].quantity, 1);
});

test("stored user and product content renders as text without creating executable markup", async (t) => {
  const payload = '<img src=x onerror="window.injected=true">';
  const product = {
    ...notebook,
    id: 'notebook" onclick="window.injected=true',
    name: payload,
    category: payload,
    badge: payload,
    image: '/images/notebook.svg" onerror="window.injected=true',
  };
  const { shop, document, window } = await commonPage(t, {
    user: { id: "buyer-1", name: payload, role: "buyer" },
    products: [product],
  });
  const content = document.getElementById("test-content");
  content.innerHTML = shop.productCard(product);
  assert.equal(
    content.querySelectorAll("img").length,
    1,
    "only the intended product image should exist",
  );
  assert.equal(
    document.querySelectorAll("[onerror], [onclick], script").length,
    0,
  );
  assert.equal(content.querySelector(".product-name").textContent, payload);
  assert.equal(
    new URL(content.querySelector(".product-name").href).searchParams.get("id"),
    product.id,
  );
  assert.equal(window.injected, undefined);
  assert.ok(
    document.querySelector(".account-menu-links strong").textContent.includes(payload),
  );
});

test("demo buyer sign-in merges guest and saved bags while respecting current stock", async (t) => {
  const { shop, window, calls } = await commonPage(t, {
    guestCart: [{ productId: "notebook", quantity: 2 }],
    cart: [{ productId: "notebook", quantity: 2 }],
    respond: (call) =>
      call.path === "/api/auth/demo"
        ? response({
            user: {
              id: "buyer-1",
              name: "Student",
              role: "buyer",
              membershipStatus: "approved",
            },
          })
        : undefined,
  });
  await shop.signInDemo("buyer");
  const saved = calls.find(
    (call) => call.path === "/api/cart" && call.method === "PUT",
  );
  assert.equal(
    saved.body.items[0].quantity,
    3,
    "combined quantity is capped at available stock",
  );
  assert.equal(
    JSON.parse(window.localStorage.getItem("campuskart-guest-cart")).length,
    0,
  );
  assert.match(
    window.document.getElementById("notifications").textContent,
    /adjusted to the available stock/,
  );
});

test("failed cart merge preserves the guest selections for recovery", async (t) => {
  const { shop, window } = await commonPage(t, {
    guestCart: [{ productId: "notebook", quantity: 2 }],
    respond: (call) => {
      if (call.path === "/api/auth/demo")
        return response({
          user: { id: "buyer-1", name: "Student", role: "buyer" },
        });
      if (call.path === "/api/cart" && call.method === "PUT")
        return response({ error: "Stock changed during sign-in." }, 409);
    },
  });
  await assert.rejects(() => shop.signInDemo("buyer"), /Stock changed/);
  assert.equal(
    JSON.parse(window.localStorage.getItem("campuskart-guest-cart"))[0]
      .quantity,
    2,
  );
});

test("checkout retries payment against its saved order without placing a duplicate order", async (t) => {
  let paymentAttempts = 0;
  const order = {
    id: "CK-CHECKOUT",
    paymentStatus: "Pending",
    status: "Pending",
    pickupCode: "CHECK123",
    total: 180,
  };
  const { document, window, calls, errors } = await buyerPage(t, "cart.html", {
    user: {
      id: "buyer-1",
      name: "Student",
      email: "buyer@example.test",
      role: "buyer",
    },
    cart: [{ productId: "notebook", quantity: 1 }],
    pickupPoints: [
      {
        id: "main-campus",
        name: "Demo collection desk",
        address: "Demo location",
        instructions: "Bring your code.",
        hours: "10:00–17:00",
      },
    ],
    respond: (call) => {
      if (call.path === "/api/orders" && call.method === "POST")
        return response({ order }, 201);
      if (call.path === "/api/orders/CK-CHECKOUT/pay") {
        paymentAttempts++;
        return paymentAttempts === 1
          ? response({ error: "Temporary payment connection failure." }, 503)
          : response({
              order: { ...order, paymentStatus: "Paid", status: "Confirmed" },
            });
      }
    },
  });
  document.getElementById("open-checkout").click();
  const details = document.getElementById("checkout-details");
  details.elements.phone.value = "01700000000";
  const policy = document.querySelector(
    '[name="policiesAcknowledged"], #policies-acknowledged',
  );
  if (policy) policy.checked = true;
  details.dispatchEvent(
    new window.Event("submit", { bubbles: true, cancelable: true }),
  );
  const bkash = document.querySelector('input[name="payment"][value="bkash"]');
  bkash.checked = true;
  bkash.dispatchEvent(new window.Event("change", { bubbles: true }));
  function approveWallet() {
    document.getElementById("place-order").click();
    document.querySelector("[data-connect-wallet]").click();
    document.querySelector("[data-verify-wallet]").click();
    document.querySelector("[data-approve-wallet]").click();
  }
  const policyAck = document.getElementById("policy-ack");
  if (policyAck) {
    policyAck.checked = true;
    policyAck.dispatchEvent(new window.Event("change", { bubbles: true }));
  }
  {
    const ack = document.getElementById("policy-ack");
    if (ack) {
      ack.checked = true;
      ack.dispatchEvent(new window.Event("change", { bubbles: true }));
    }
  }
  approveWallet();
  await flush();
  assert.match(
    document.getElementById("checkout-error").textContent,
    /Your order is saved/,
  );
  assert.equal(document.getElementById("checkout-error").hidden, false);
  {
    const ack = document.getElementById("policy-ack");
    if (ack) {
      ack.checked = true;
      ack.dispatchEvent(new window.Event("change", { bubbles: true }));
    }
  }
  approveWallet();
  await flush();
  assert.equal(
    calls.filter(
      (call) => call.path === "/api/orders" && call.method === "POST",
    ).length,
    1,
  );
  assert.equal(paymentAttempts, 2);
  assert.ok(document.querySelector(".confirmation"));
  assert.match(
    document.querySelector(".cart-icon").getAttribute("aria-label"),
    /0 items/,
  );
  assert.equal(
    errors.length,
    0,
    errors.map((error) => error.message).join("; "),
  );
});

test("checkout reuses its idempotency key when the order response is lost", async (t) => {
  let attempts = 0;
  const { document, window, calls } = await buyerPage(t, "cart.html", {
    user: {
      id: "buyer-1",
      name: "Student",
      email: "buyer@example.test",
      role: "buyer",
    },
    cart: [{ productId: "notebook", quantity: 1 }],
    pickupPoints: [{ id: "main-campus", name: "Demo collection desk" }],
    respond: (call) => {
      if (call.path === "/api/orders" && call.method === "POST") {
        attempts++;
        if (attempts === 1)
          throw new Error("The order response was interrupted.");
        return response(
          {
            order: {
              id: "CK-RETRY",
              status: "Confirmed",
              paymentStatus: "Pending",
              total: 180,
            },
          },
          201,
        );
      }
    },
  });
  document.getElementById("open-checkout").click();
  const details = document.getElementById("checkout-details");
  details.elements.phone.value = "01700000000";
  const policy = document.querySelector(
    '[name="policiesAcknowledged"], #policies-acknowledged',
  );
  if (policy) policy.checked = true;
  details.dispatchEvent(
    new window.Event("submit", { bubbles: true, cancelable: true }),
  );
  {
    const ack = document.getElementById("policy-ack");
    if (ack) {
      ack.checked = true;
      ack.dispatchEvent(new window.Event("change", { bubbles: true }));
    }
  }
  document.getElementById("place-order").click();
  await flush();
  {
    const ack = document.getElementById("policy-ack");
    if (ack) {
      ack.checked = true;
      ack.dispatchEvent(new window.Event("change", { bubbles: true }));
    }
  }
  document.getElementById("place-order").click();
  await flush();
  const placements = calls.filter(
    (call) => call.path === "/api/orders" && call.method === "POST",
  );
  assert.equal(placements.length, 2);
  assert.equal(
    placements[0].body.idempotencyKey,
    placements[1].body.idempotencyKey,
  );
  assert.ok(document.querySelector(".confirmation"));
});

test("public registration sends buyer account details without any seller role", async (t) => {
  const { document, window, calls } = await buyerPage(t, "login.html", {
    respond: (call) =>
      call.path === "/api/auth/register"
        ? response(
            { user: { id: "buyer-new", name: "New Student", role: "buyer" } },
            201,
          )
        : undefined,
  });
  document.querySelector('[data-auth-mode="register"]').click();
  const form = document.getElementById("auth-form");
  form.elements.name.value = "New Student";
  form.elements.email.value = "new@example.test";
  form.elements.password.value = "Campus123!";
  form.elements.consent.checked = true;
  form.dispatchEvent(
    new window.Event("submit", { bubbles: true, cancelable: true }),
  );
  await flush();
  const registration = calls.find((call) => call.path === "/api/auth/register");
  assert.ok(registration);
  assert.equal(registration.body.name, "New Student");
  assert.equal(registration.body.consent, true);
  assert.equal(Object.hasOwn(registration.body, "role"), false);
});

test("pickup staff land in the pickup queue without requesting seller administration records", async (t) => {
  const page = await commonPage(t, {
    htmlFile: "store-admin.html",
    search: "?tab=customers",
    user: { id: "staff-1", name: "Pickup Staff", role: "staff" },
    respond: (call) =>
      call.path === "/api/pickup/orders" ? response({ orders: [] }) : undefined,
  });
  page.window.eval(
    await readFile(new URL("store-admin.js", publicDirectory), "utf8"),
  );
  await flush();
  assert.ok(page.calls.some((call) => call.path === "/api/pickup/orders"));
  assert.equal(
    page.calls.some((call) => call.path.startsWith("/api/admin/")),
    false,
  );
  assert.equal(page.document.querySelectorAll(".seller-nav-link").length, 1);
  assert.match(
    page.document.querySelector(".seller-nav-link").textContent,
    /Pickup collections/,
  );
  assert.ok(page.document.getElementById("pickup-form"));
  assert.equal(
    page.errors.length,
    0,
    page.errors.map((error) => error.message).join("; "),
  );
});

test("storefront combines minimum rating filtering with actual newest and completed-sales sorting", async (t) => {
  const products = [
    {
      ...notebook,
      id: "old-popular",
      name: "Older popular book",
      rating: 4.6,
      soldCount: 12,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      ...notebook,
      id: "newer",
      name: "Newer course book",
      rating: 4.2,
      soldCount: 1,
      createdAt: "2026-10-01T00:00:00.000Z",
    },
    {
      ...notebook,
      id: "unrated",
      name: "Unrated booklet",
      rating: 0,
      soldCount: 0,
      createdAt: "2026-11-01T00:00:00.000Z",
    },
  ];
  const { document, window, errors } = await buyerPage(t, "shop.html", {
    products,
  });
  const names = () =>
    [...document.querySelectorAll(".product-name")].map((p) => p.textContent);
  const rating = document.getElementById("rating-filter");
  assert.ok(
    rating,
    "minimum-rating filtering needs a visible control, not only a backend query",
  );
  rating.value = "4";
  rating.dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.deepEqual(
    names().sort(),
    ["Newer course book", "Older popular book"].sort(),
  );
  const sort = document.getElementById("sort-products");
  sort.value = "newest";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.deepEqual(names(), ["Newer course book", "Older popular book"]);
  sort.value = "popular";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.deepEqual(names(), ["Older popular book", "Newer course book"]);
  rating.value = "0";
  rating.dispatchEvent(new window.Event("change", { bubbles: true }));
  sort.value = "newest";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.equal(
    names()[0],
    "Unrated booklet",
    "newest must sort stored timestamps rather than rating or sales",
  );
  assert.equal(errors.length, 0, errors.map((e) => e.message).join("; "));
});

test("account saved-address forms create, edit and delete using account-owned API endpoints", async (t) => {
  let addresses = [];
  const page = await commonPage(t, {
    htmlFile: "account.html",
    user: {
      id: "buyer-1",
      name: "Student",
      email: "student@ucsiuniversity.edu.my",
      role: "buyer",
    },
    respond: (call) => {
      if (call.path === "/api/addresses" && call.method === "POST") {
        addresses.push({ id: "address-1", ...call.body });
        return response({ address: addresses[0] }, 201);
      }
      if (call.path === "/api/addresses" && !call.method)
        return response({ addresses });
      if (call.path === "/api/addresses/address-1" && call.method === "PATCH") {
        addresses[0] = { ...addresses[0], ...call.body };
        return response({ address: addresses[0] });
      }
      if (
        call.path === "/api/addresses/address-1" &&
        call.method === "DELETE"
      ) {
        addresses = [];
        return response({ ok: true });
      }
    },
  });
  page.window.eval(
    await readFile(new URL("account.js", publicDirectory), "utf8"),
  );
  await flush();
  let form = page.document.getElementById("address-form");
  assert.ok(form, "the account page needs an actual saved-address form");
  form.elements.label.value = "Home";
  form.elements.address.value = "House 12, Road 4, Dhaka Bangladesh";
  form.elements.phone.value = "01700000000";
  form.dispatchEvent(
    new page.window.Event("submit", { bubbles: true, cancelable: true }),
  );
  await flush();
  assert.ok(
    page.calls.some(
      (c) =>
        c.path === "/api/addresses" &&
        c.method === "POST" &&
        c.body.label === "Home",
    ),
  );
  page.document.querySelector('[data-edit-address="address-1"]').click();
  await flush();
  form = page.document.getElementById("address-form");
  assert.equal(
    form.elements.address.value,
    "House 12, Road 4, Dhaka Bangladesh",
  );
  form.elements.address.value = "House 24, Road 7, Dhaka Bangladesh";
  form.dispatchEvent(
    new page.window.Event("submit", { bubbles: true, cancelable: true }),
  );
  await flush();
  assert.ok(
    page.calls.some(
      (c) =>
        c.path === "/api/addresses/address-1" &&
        c.method === "PATCH" &&
        c.body.address.includes("House 24"),
    ),
  );
  assert.match(
    page.document.getElementById("saved-addresses").textContent,
    /House 24/,
  );
  page.document.querySelector('[data-delete-address="address-1"]').click();
  await flush();
  assert.ok(
    page.calls.some(
      (c) => c.path === "/api/addresses/address-1" && c.method === "DELETE",
    ),
  );
  assert.equal(
    page.document.querySelector('[data-edit-address="address-1"]'),
    null,
  );
  assert.equal(
    page.errors.length,
    0,
    page.errors.map((e) => e.message).join("; "),
  );
});

async function adminToolPage(t, tab, respond) {
  const page = await commonPage(t, {
    htmlFile: "admin.html",
    search: `?tab=${tab}`,
    user: { id: "admin-1", name: "Administrator", role: "admin" },
    respond,
  });
  page.window.eval(
    await readFile(new URL("admin-tools.js", publicDirectory), "utf8"),
  );
  page.window.eval(
    await readFile(new URL("admin.js", publicDirectory), "utf8"),
  );
  await flush();
  return page;
}
function submitForm(page, form) {
  form.dispatchEvent(
    new page.window.Event("submit", { bubbles: true, cancelable: true }),
  );
}
async function until(check, message) {
  for (let n = 0; n < 50; n++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(message);
}

test("administrator category controls create, rename and delete through protected category routes", async (t) => {
  let categories = [
    { id: "study", name: "Study essentials", description: "Course materials" },
  ];
  const page = await adminToolPage(t, "categories", (call) => {
    if (call.path === "/api/categories") return response({ categories });
    if (call.path === "/api/admin/categories" && call.method === "POST") {
      const category = { id: "new-category", ...call.body };
      categories.push(category);
      return response({ category }, 201);
    }
    if (
      call.path === "/api/admin/categories/new-category" &&
      call.method === "PATCH"
    ) {
      categories = categories.map((c) =>
        c.id === "new-category" ? { ...c, ...call.body } : c,
      );
      return response({ category: categories.at(-1) });
    }
    if (
      call.path === "/api/admin/categories/new-category" &&
      call.method === "DELETE"
    ) {
      categories = categories.filter((c) => c.id !== "new-category");
      return response({ ok: true });
    }
  });
  let form = page.document.getElementById("category-create-form");
  assert.ok(form);
  form.elements.name.value = "Dorm essentials";
  form.elements.description.value = "Items for student accommodation";
  submitForm(page, form);
  await flush();
  form = page.document.querySelector('[data-category-edit="new-category"]');
  assert.ok(form);
  form.elements.name.value = "Campus living";
  submitForm(page, form);
  await flush();
  assert.ok(
    page.calls.some(
      (c) =>
        c.path === "/api/admin/categories/new-category" &&
        c.method === "PATCH" &&
        c.body.name === "Campus living",
    ),
  );
  page.document.querySelector('[data-category-delete="new-category"]').click();
  await flush();
  assert.ok(
    page.calls.some(
      (c) =>
        c.path === "/api/admin/categories/new-category" &&
        c.method === "DELETE",
    ),
  );
  assert.equal(
    page.document.querySelector('[data-category-edit="new-category"]'),
    null,
  );
  assert.equal(
    page.errors.length,
    0,
    page.errors.map((e) => e.message).join("; "),
  );
});

test("administrator review form sends boolean visibility and a recorded moderation reason", async (t) => {
  let review = {
    id: "review-1",
    product_name: "Notebook",
    customer_name: "Student",
    rating: 4,
    comment: "A useful notebook",
    visible: 1,
  };
  const page = await adminToolPage(t, "reviews", (call) => {
    if (call.path === "/api/admin/reviews")
      return response({ reviews: [review] });
    if (
      call.path === "/api/admin/reviews/review-1" &&
      call.method === "PATCH"
    ) {
      review = { ...review, ...call.body };
      return response({ ok: true });
    }
  });
  const form = page.document.querySelector('[data-review-moderate="review-1"]');
  assert.ok(form);
  form.elements.visible.value = "false";
  form.elements.reason.value =
    "Removed personal contact information from the public review";
  submitForm(page, form);
  await flush();
  const mutation = page.calls.find(
    (c) => c.path === "/api/admin/reviews/review-1" && c.method === "PATCH",
  );
  assert.equal(mutation.body.visible, false);
  assert.match(mutation.body.reason, /personal contact/);
  assert.equal(
    page.document.querySelector(".request-card .tag").textContent,
    "Hidden",
  );
  assert.equal(
    page.errors.length,
    0,
    page.errors.map((e) => e.message).join("; "),
  );
});

test("supplier screens connect supplier maintenance, product assignment and recorded stock receipts", async (t) => {
  let suppliers = [],
    transactions = [];
  const page = await adminToolPage(t, "suppliers", (call) => {
    if (call.path === "/api/admin/suppliers" && !call.method)
      return response({ suppliers });
    if (call.path === "/api/admin/products")
      return response({
        products: [
          { ...notebook, sellerName: "Campus seller", isBundle: false },
        ],
      });
    if (call.path === "/api/admin/restocks") return response({ transactions });
    if (call.path === "/api/admin/suppliers" && call.method === "POST") {
      const supplier = { id: "supplier-1", productCount: 0, ...call.body };
      suppliers.push(supplier);
      return response({ supplier }, 201);
    }
    if (
      call.path === "/api/admin/suppliers/supplier-1" &&
      call.method === "PATCH"
    ) {
      suppliers[0] = { ...suppliers[0], ...call.body };
      return response({ supplier: suppliers[0] });
    }
    if (
      call.path === "/api/admin/products/notebook/supplier" &&
      call.method === "PATCH"
    )
      return response({
        product: { ...notebook, supplierId: call.body.supplierId },
      });
    if (
      call.path === "/api/admin/products/notebook/restock" &&
      call.method === "POST"
    ) {
      transactions.push({
        id: "receipt-1",
        productName: notebook.name,
        supplierName: "Campus books",
        supplierReference: call.body.reference,
        delta: call.body.quantity,
        note: call.body.note,
      });
      return response(
        { product: { ...notebook, stock: 6 }, transaction: transactions[0] },
        201,
      );
    }
    if (
      call.path === "/api/admin/suppliers/supplier-1" &&
      call.method === "DELETE"
    ) {
      suppliers[0].active = false;
      return response({ ok: true, supplier: suppliers[0] });
    }
  });
  let form = page.document.getElementById("supplier-form");
  assert.ok(form);
  form.elements.name.value = "Campus books";
  form.elements.email.value = "stock@example.test";
  form.elements.notes.value = "Local academic materials supplier";
  submitForm(page, form);
  await flush();
  page.document.querySelector('[data-supplier-edit="supplier-1"]').click();
  await flush();
  form = page.document.getElementById("supplier-form");
  form.elements.notes.value = "Contact before ordering textbooks";
  submitForm(page, form);
  await flush();
  assert.ok(
    page.calls.some(
      (c) =>
        c.path === "/api/admin/suppliers/supplier-1" &&
        c.method === "PATCH" &&
        c.body.notes.includes("Contact"),
    ),
  );
  form = page.document.getElementById("supplier-assignment-form");
  form.elements.productId.value = "notebook";
  form.elements.supplierId.value = "supplier-1";
  submitForm(page, form);
  await flush();
  assert.ok(
    page.calls.some(
      (c) =>
        c.path === "/api/admin/products/notebook/supplier" &&
        c.body.supplierId === "supplier-1",
    ),
  );
  form = page.document.getElementById("supplier-restock-form");
  form.elements.productId.value = "notebook";
  form.elements.supplierId.value = "supplier-1";
  form.elements.quantity.value = "3";
  form.elements.reference.value = "INV-0001";
  form.elements.note.value = "Received three checked notebooks";
  submitForm(page, form);
  await flush();
  const receipt = page.calls.find(
    (c) =>
      c.path === "/api/admin/products/notebook/restock" && c.method === "POST",
  );
  assert.equal(receipt.body.quantity, 3);
  assert.equal(receipt.body.reference, "INV-0001");
  assert.equal(receipt.body.supplierId, "supplier-1");
  assert.match(
    page.document.getElementById("supplier-receipts").textContent,
    /INV-0001/,
  );
  page.document
    .querySelector('[data-supplier-deactivate="supplier-1"]')
    .click();
  await flush();
  assert.ok(
    page.calls.some(
      (c) =>
        c.path === "/api/admin/suppliers/supplier-1" && c.method === "DELETE",
    ),
  );
  assert.equal(
    page.calls.some((c) => c.path.includes("/auth/register")),
    false,
    "supplier maintenance must never create a marketplace account",
  );
  assert.equal(
    page.errors.length,
    0,
    page.errors.map((e) => e.message).join("; "),
  );
});

test("administrator order UI updates a seller fulfilment instead of the obsolete parent status route", async (t) => {
  let sub = {
    id: "seller-order-1",
    orderId: "CK-PARENT",
    sellerId: "seller-1",
    sellerName: "Campus seller",
    customerName: "Student",
    createdAt: "2026-11-12T00:00:00.000Z",
    status: "Confirmed",
    fulfillment: "pickup",
    subtotal: 180,
    deliveryFee: 0,
    total: 180,
    paymentMethod: "cod",
    paymentStatus: "Pending",
    pickupCode: null,
    items: [{ ...notebook, quantity: 1 }],
  };
  const page = await commonPage(t, {
    htmlFile: "store-admin.html",
    search: "?tab=orders",
    user: { id: "admin-1", name: "Administrator", role: "admin" },
    respond: (call) => {
      if (call.path === "/api/admin/seller-orders")
        return response({ orders: [sub] });
      if (
        call.path === "/api/admin/seller-orders/seller-order-1" &&
        call.method === "PATCH"
      ) {
        sub = { ...sub, ...call.body };
        return response({ order: sub });
      }
    },
  });
  page.window.eval(
    await readFile(new URL("store-admin.js", publicDirectory), "utf8"),
  );
  await flush();
  assert.ok(page.document.querySelector('[data-action="manage-order"]'));
  page.document.querySelector('[data-action="manage-order"]').click();
  let form = page.document.getElementById("admin-order-form");
  assert.equal(form.dataset.id, "seller-order-1");
  form.elements.status.value = "Processing";
  form.elements.reason.value =
    "Administrator confirmed this seller has begun preparing the purchase";
  submitForm(page, form);
  await flush();
  const update = page.calls.find(
    (c) =>
      c.path === "/api/admin/seller-orders/seller-order-1" &&
      c.method === "PATCH",
  );
  assert.equal(update.body.status, "Processing");
  assert.match(update.body.reason, /begun preparing/);
  assert.equal(
    page.calls.some((c) => c.path === "/api/orders/CK-PARENT/status"),
    false,
  );
  page.document.querySelector('[data-action="manage-order"]').click();
  form = page.document.getElementById("admin-order-form");
  form.elements.status.value = "Cancelled";
  form.elements.reason.value =
    "Reviewed prepared items and approved the cancellation request";
  form.elements.approveProcessedCancellation.checked = true;
  submitForm(page, form);
  await flush();
  const cancel = page.calls
    .filter(
      (c) =>
        c.path === "/api/admin/seller-orders/seller-order-1" &&
        c.method === "PATCH",
    )
    .at(-1);
  assert.equal(cancel.body.approveProcessedCancellation, true);
  assert.equal(cancel.body.status, "Cancelled");
  assert.equal(
    page.errors.length,
    0,
    page.errors.map((e) => e.message).join("; "),
  );
});

test("administrator product form uploads image bytes for its selected seller before saving the listing", async (t) => {
  const page = await commonPage(t, {
    htmlFile: "store-admin.html",
    search: "?tab=products",
    categories: [{ id: "study", name: "Study essentials" }],
    user: { id: "admin-1", name: "Administrator", role: "admin" },
    respond: (call) => {
      if (call.path === "/api/admin/products" && !call.method)
        return response({ products: [] });
      if (call.path === "/api/admin/users")
        return response({
          users: [
            {
              id: "seller-1",
              name: "Campus seller",
              sellerStatus: "approved",
              emailVerified: true,
              membershipStatus: "approved",
              accountStatus: "active",
            },
          ],
        });
      if (call.path === "/api/admin/images")
        return response({ image: "/api/images/image-12345678" }, 201);
      if (call.path === "/api/admin/products" && call.method === "POST")
        return response({ product: { id: "product-1", ...call.body } }, 201);
    },
  });
  page.window.eval(
    await readFile(new URL("store-admin.js", publicDirectory), "utf8"),
  );
  await flush();
  page.document.querySelector('[data-action="add-product"]').click();
  await flush();
  const form = page.document.getElementById("product-form");
  assert.ok(form.querySelector('input[type="file"][name="imageFile"]'));
  form.elements.sellerId.value = "seller-1";
  form.elements.name.value = "Uploaded book";
  form.elements.description.value =
    "Complete used textbook with a clear photograph";
  form.elements.price.value = "450";
  form.elements.originalPrice.value = "600";
  const realFormData = page.window.FormData;
  const file = new page.window.File(
    [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])],
    "book.png",
    { type: "image/png" },
  );
  page.window.FormData = class extends realFormData {
    get(name) {
      return name === "imageFile" ? file : super.get(name);
    }
  };
  submitForm(page, form);
  await until(
    () =>
      page.calls.some(
        (c) => c.path === "/api/admin/products" && c.method === "POST",
      ),
    "uploaded product was never submitted",
  );
  const uploadIndex = page.calls.findIndex(
      (c) => c.path === "/api/admin/images",
    ),
    productIndex = page.calls.findIndex(
      (c) => c.path === "/api/admin/products" && c.method === "POST",
    );
  assert.ok(uploadIndex < productIndex);
  assert.equal(page.calls[uploadIndex].body.sellerId, "seller-1");
  assert.match(page.calls[uploadIndex].body.data, /^data:image\/png;base64,/);
  assert.equal(
    page.calls[productIndex].body.image,
    "/api/images/image-12345678",
  );
  assert.equal(page.calls[productIndex].body.sellerId, "seller-1");
  assert.equal(
    page.errors.length,
    0,
    page.errors.map((e) => e.message).join("; "),
  );
});

test("pending campus members can read their account status without loading protected carts or addresses", async (t) => {
  const page = await commonPage(t, {
    htmlFile: "account.html",
    user: {
      id: "pending-1",
      name: "Pending student",
      email: "1702500000@ucsiuniversity.edu.my",
      role: "buyer",
      classification: "student",
      emailVerified: true,
      membershipStatus: "pending",
    },
  });
  page.window.eval(
    await readFile(new URL("account.js", publicDirectory), "utf8"),
  );
  await flush();
  assert.match(
    page.document.getElementById("account-content").textContent,
    /administrator must confirm your UCSI Bangladesh Campus membership/i,
  );
  assert.ok(page.document.getElementById("profile-form"));
  assert.equal(
    page.calls.some((c) =>
      ["/api/cart", "/api/wishlist", "/api/addresses"].includes(c.path),
    ),
    false,
  );
  assert.equal(page.document.getElementById("address-form"), null);
  assert.equal(
    page.errors.length,
    0,
    page.errors.map((e) => e.message).join("; "),
  );
});

test("membership approval form records an explicit campus-record confirmation", async (t) => {
  let user = {
    id: "pending-1",
    name: "Pending student",
    email: "1702500000@ucsiuniversity.edu.my",
    role: "buyer",
    classification: "student",
    emailVerified: true,
    accountStatus: "active",
    membershipStatus: "pending",
    sellerStatus: "not_applied",
  };
  const page = await adminToolPage(t, "users", (call) => {
    if (call.path === "/api/admin/users") return response({ users: [user] });
    if (call.path === "/api/admin/users/pending-1" && call.method === "PATCH") {
      user = { ...user, ...call.body };
      return response({ user });
    }
  });
  const form = page.document.querySelector('[data-update-user="pending-1"]');
  assert.ok(form.elements.membershipConfirmed);
  form.elements.membershipStatus.value = "approved";
  form.elements.membershipConfirmed.checked = true;
  form.elements.reason.value =
    "Checked authorized Bangladesh Campus membership records";
  submitForm(page, form);
  await flush();
  const change = page.calls.find(
    (c) => c.path === "/api/admin/users/pending-1" && c.method === "PATCH",
  );
  assert.equal(change.body.membershipConfirmed, true);
  assert.equal(change.body.membershipStatus, "approved");
  assert.match(change.body.reason, /Campus membership/);
  assert.match(
    page.document.getElementById("admin-content").textContent,
    /Campus membership: approved/,
  );
  assert.equal(
    page.errors.length,
    0,
    page.errors.map((e) => e.message).join("; "),
  );
});

test("order tracking refreshes on a timer and pauses while a request dialog or draft is open", async (t) => {
  let status = "Confirmed",
    reads = 0;
  const page = await commonPage(t, {
    htmlFile: "orders.html",
    user: { id: "member", name: "Student", role: "buyer" },
    respond: (call) => {
      if (call.path === "/api/orders") {
        reads++;
        return response({
          orders: [
            {
              id: "CK-POLL",
              status,
              createdAt: new Date().toISOString(),
              fulfillment: "pickup",
              paymentMethod: "cod",
              paymentStatus: "Pending",
              total: 180,
              items: [],
              history: [],
              sellerOrders: [],
            },
          ],
        });
      }
    },
  });
  Object.defineProperty(page.document, "hidden", {
    value: false,
    configurable: true,
  });
  const timers = [];
  page.window.setInterval = (callback, ms) => {
    timers.push({ callback, ms });
    return 1;
  };
  page.window.clearInterval = () => {};
  page.window.eval(
    await readFile(new URL("buyer.js", publicDirectory), "utf8"),
  );
  await flush();
  assert.equal(timers[0].ms, 15000);
  assert.equal(reads, 1);
  status = "Processing";
  await timers[0].callback();
  assert.equal(reads, 2);
  assert.match(
    page.document.getElementById("orders-content").textContent,
    /Processing/,
  );
  const dialog = page.document.createElement("dialog");
  dialog.setAttribute("open", "");
  page.document.body.append(dialog);
  await timers[0].callback();
  assert.equal(
    reads,
    2,
    "an open return/inquiry dialog must pause background replacement",
  );
  dialog.remove();
  const draft = page.document.createElement("section");
  draft.id = "buyer-requests";
  draft.innerHTML =
    '<form data-dirty="true"><textarea>A saved draft</textarea></form>';
  page.document.body.append(draft);
  await timers[0].callback();
  assert.equal(reads, 2);
  assert.equal(draft.querySelector("textarea").value, "A saved draft");
});

test("email diagnostic retry queues a failed record without claiming immediate delivery", async (t) => {
  let retried = false;
  const page = await commonPage(t, {
    user: { id: "admin", name: "Admin", role: "admin" },
    respond: (call) => {
      if (call.path === "/api/admin/email-status/retry") {
        retried = true;
        return response({ ok: true, message: "Queued" });
      }
      if (call.path === "/api/admin/email-status")
        return response({
          configured: true,
          configuration: {
            smtpHostConfigured: true,
            smtpFromConfigured: true,
            appUrlConfigured: true,
            tlsRequired: true,
          },
          summary: { failed: retried ? 0 : 1, pending: retried ? 1 : 0 },
          recent: [
            {
              id: "mail-failed",
              event: "confirmation",
              recipient: "student@ucsiuniversity.edu.my",
              status: retried ? "pending" : "failed",
              attempts: retried ? 0 : 5,
              lastError: "Delivery unavailable",
            },
          ],
          message: "SMTP acceptance is not inbox receipt.",
        });
    },
  });
  page.window.eval(
    await readFile(new URL("admin-tools.js", publicDirectory), "utf8"),
  );
  await page.window.CampusKartAdminTools.renderEmailStatus(
    page.document.getElementById("test-content"),
  );
  page.document.querySelector("[data-retry-email]").click();
  await flush();
  const call = page.calls.find(
    (c) => c.path === "/api/admin/email-status/retry",
  );
  assert.equal(call.method, "POST");
  assert.equal(call.body.id, "mail-failed");
  assert.ok(retried);
  assert.equal(page.document.querySelector("[data-retry-email]"), null);
  assert.match(
    page.document.getElementById("notifications").textContent,
    /not yet confirmed/,
  );
});
