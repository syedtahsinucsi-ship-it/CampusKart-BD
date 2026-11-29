import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createLocalDb } from "../backend/database.js";
import { seedDatabase } from "../backend/seed.js";
import expandedCatalogue from "../backend/expanded-demo-catalogue.json" with { type: "json" };
import { createApi } from "../backend/api.js";
import { spawn } from "node:child_process";
import { createServer as createPortProbe } from "node:net";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

let db, api, buyer, admin, staff, seller;
const secret = "automated-test-secret-with-more-than-32-characters";
async function call(
  path,
  { method = "GET", body, cookie, origin } = {},
  handler = api,
) {
  const response = await handler(
    new Request(`https://campuskart.test/api${path}`, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(origin ? { origin } : {}),
        "content-type": "application/json",
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
  );
  const data = await response.json();
  return {
    status: response.status,
    data,
    cookie: response.headers.get("set-cookie")?.split(";")[0],
    response,
  };
}
async function order(
  items = [{ productId: "notebook", quantity: 1 }],
  extra = {},
) {
  return call("/orders", {
    method: "POST",
    cookie: buyer,
    body: {
      items,
      policiesAcknowledged: true,
      fulfillment: "pickup",
      pickupPointId: "main-campus",
      phone: "01700000000",
      paymentMethod: "cod",
      idempotencyKey: crypto.randomUUID(),
      ...extra,
    },
  });
}
before(async () => {
  db = await createLocalDb({ memory: true });
  await seedDatabase(db);
  await db.query(
    "INSERT INTO users(id,name,email,password_hash,role,email_verified,membership_status,created_at) SELECT 'demo-staff','Pickup operator fixture','pickup@example.test',password_hash,'staff',1,'approved',created_at FROM users WHERE id='demo-admin'",
  );
  api = createApi({ db, secret, mode: "demo" });
  buyer = (
    await call("/auth/login", {
      method: "POST",
      body: { email: "buyer@campuskart.demo", password: "Campus123!" },
    })
  ).cookie;
  admin = (
    await call("/auth/login", {
      method: "POST",
      body: { email: "admin@campuskart.demo", password: "Campus123!" },
    })
  ).cookie;
  seller = (
    await call("/auth/demo", { method: "POST", body: { role: "seller" } })
  ).cookie;
  staff = (
    await call("/auth/demo", { method: "POST", body: { role: "staff" } })
  ).cookie;
});
after(async () => {
  await db.close();
});

test("bootstrap reads real catalogue and bundle stock", async () => {
  const r = await call("/bootstrap");
  assert.equal(r.status, 200);
  assert.equal(r.data.products.length, 12 + expandedCatalogue.length);
  const listingsBySeller = {};
  for (const product of r.data.products) {
    listingsBySeller[product.sellerName] = (listingsBySeller[product.sellerName] || 0) + 1;
  }
  assert.deepEqual(listingsBySeller, { Mcbeth: 15, "Staff 2": 15, "Maliyat Kabir": 14 });
  const sampleTextbook = r.data.products.find(
    (product) => product.id === "demo-listing-intro-statistics",
  );
  assert.equal(sampleTextbook.sellerId, "demo-seller-two");
  assert.deepEqual(sampleTextbook.fulfillmentOptions, ["pickup"]);
  assert.equal(r.data.bundles.length, 2);
  assert.ok(r.data.bundles[0].stock > 0);
  assert.equal(r.data.user, null);
});
test("authentication hashes passwords, sets secure cookies, and denies tampering", async () => {
  const rows = await db.query(
    "SELECT password_hash FROM users WHERE id='demo-buyer'",
  );
  assert.ok(rows[0].password_hash.startsWith("$2"));
  const login = await call("/auth/login", {
    method: "POST",
    body: { email: "buyer@campuskart.demo", password: "Campus123!" },
  });
  assert.match(login.response.headers.get("set-cookie"), /HttpOnly/);
  assert.match(login.response.headers.get("set-cookie"), /Secure/);
  assert.equal(
    (
      await call("/auth/login", {
        method: "POST",
        body: { email: "buyer@campuskart.demo", password: "incorrect" },
      })
    ).status,
    401,
  );
  assert.equal(
    (await call("/orders", { cookie: `${buyer}tampered` })).status,
    401,
  );
});
test("registration refuses public email domains even when privileged roles are submitted", async () => {
  const denied = await call("/auth/register", {
    method: "POST",
    body: {
      name: "Test Person",
      email: "new@example.test",
      password: "Password123!",
      role: "admin",
    },
  });
  assert.equal(denied.status, 403);
  const result = await call("/auth/register", {
    method: "POST",
    body: {
      name: "Test Person",
      email: "new@example.test",
      password: "Password123!",
      role: "admin",
      consent: true,
    },
  });
  assert.equal(result.status, 403);
  assert.equal(result.cookie, undefined);
  assert.equal(
    (await db.query("SELECT id FROM users WHERE email=?", ["new@example.test"]))
      .length,
    0,
  );
});
test("RBAC and origin checks reject unauthorized mutations", async () => {
  assert.equal((await call("/admin/overview")).status, 401);
  assert.equal((await call("/admin/overview", { cookie: buyer })).status, 403);
  assert.equal(
    (
      await call("/admin/inventory", {
        method: "POST",
        cookie: buyer,
        body: { productId: "notebook", delta: 100, note: "attack" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call("/orders", {
        method: "POST",
        cookie: buyer,
        origin: "https://other.test",
        body: {},
      })
    ).status,
    403,
  );
  assert.equal((await call("/admin/products", { cookie: staff })).status, 403);
  assert.equal((await call("/orders", { cookie: staff })).status, 403);
  assert.equal((await call("/orders/CK-S1001", { cookie: staff })).status, 403);
});
test("cart persists per authenticated buyer", async () => {
  const saved = await call("/cart", {
    method: "PUT",
    cookie: buyer,
    body: { items: [{ productId: "pen-set", quantity: 2 }] },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.subtotal, 240);
  const loaded = await call("/cart", { cookie: buyer });
  assert.equal(loaded.data.items[0].quantity, 2);
});
test("checkout recalculates totals, reserves stock and is idempotent", async () => {
  const key = crypto.randomUUID(),
    before = (await call("/products/notebook")).data.product.stock;
  const r = await order([{ productId: "notebook", quantity: 2 }], {
    total: 1,
    subtotal: 1,
    idempotencyKey: key,
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.order.total, 360);
  assert.equal(r.data.order.status, "Confirmed");
  const retry = await order([{ productId: "notebook", quantity: 2 }], {
    idempotencyKey: key,
  });
  assert.equal(retry.data.order.id, r.data.order.id);
  assert.equal(
    (await call("/products/notebook")).data.product.stock,
    before - 2,
  );
});
test("oversized stock and overlapping bundle components are rejected atomically", async () => {
  const stock = (await call("/products/lamp")).data.product.stock;
  const oversized = await order([{ productId: "lamp", quantity: 100 }]);
  assert.equal(oversized.status, 409);
  const overlap = await order([
    { productId: "bundle-tech", quantity: stock },
    { productId: "lamp", quantity: 1 },
  ]);
  assert.equal(overlap.status, 409);
  assert.equal((await call("/products/lamp")).data.product.stock, stock);
});
test("competing checkout requests cannot oversell the final unit", async () => {
  await db.query("UPDATE products SET stock=1 WHERE id='usb-hub'");
  const [a, b] = await Promise.all([
    order([{ productId: "usb-hub", quantity: 1 }]),
    order([{ productId: "usb-hub", quantity: 1 }]),
  ]);
  assert.equal([a, b].filter((r) => r.status === 201).length, 1);
  assert.equal([a, b].filter((r) => r.status === 409).length, 1);
  assert.equal((await call("/products/usb-hub")).data.product.stock, 0);
});
test("sandbox failure can retry success and server controls payment state", async () => {
  const made = await order([{ productId: "notebook", quantity: 1 }], {
      paymentMethod: "bkash",
    }),
    id = made.data.order.id;
  assert.equal(made.data.order.status, "Pending");
  const failed = await call(`/orders/${id}/pay`, {
    method: "POST",
    cookie: buyer,
    body: { scenario: "failure", amount: 1 },
  });
  assert.equal(failed.data.order.paymentStatus, "Failed");
  const paid = await call(`/orders/${id}/pay`, {
    method: "POST",
    cookie: buyer,
    body: { scenario: "success", amount: 1 },
  });
  assert.equal(paid.data.order.paymentStatus, "Paid");
  assert.equal(paid.data.order.total, 180);
  assert.equal(paid.data.order.status, "Confirmed");
  const retry = await call(`/orders/${id}/pay`, {
    method: "POST",
    cookie: buyer,
    body: { scenario: "failure" },
  });
  assert.equal(retry.data.order.paymentStatus, "Paid");
});
test("seller moves only its pickup order and staff verifies its code exactly once", async () => {
  const made = await order();
  const sub = made.data.order.sellerOrders[0],
    id = sub.id;
  assert.equal(
    (
      await call(`/seller/orders/${id}/status`, {
        method: "PATCH",
        cookie: buyer,
        body: { status: "Processing" },
      })
    ).status,
    403,
  );
  for (const status of ["Processing", "Ready for Pickup"])
    assert.equal(
      (
        await call(`/seller/orders/${id}/status`, {
          method: "PATCH",
          cookie: seller,
          body: { status },
        })
      ).status,
      200,
    );
  const collected = await call("/pickup/verify", {
    method: "POST",
    cookie: staff,
    body: { code: sub.pickupCode },
  });
  assert.equal(collected.status, 200);
  assert.equal(collected.data.order.status, "Completed");
  assert.equal(collected.data.order.paymentStatus, "Paid");
  assert.equal(
    (
      await call("/pickup/verify", {
        method: "POST",
        cookie: staff,
        body: { code: sub.pickupCode },
      })
    ).status,
    409,
  );
});
test("delivery can complete directly after processing when the seller supports it", async () => {
  await db.query(
    "UPDATE products SET fulfillment_options=? WHERE id='pen-set'",
    [JSON.stringify(["pickup", "delivery"])],
  );
  const made = await order([{ productId: "pen-set", quantity: 1 }], {
    fulfillment: "delivery",
    address: "Road 1, Dhaka, Bangladesh",
  });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const sub = made.data.order.sellerOrders[0];
  assert.equal(made.data.order.total, 180);
  assert.equal(sub.pickupCode, null);
  for (const status of ["Processing", "Completed"])
    assert.equal(
      (
        await call(`/seller/orders/${sub.id}/status`, {
          method: "PATCH",
          cookie: seller,
          body: { status },
        })
      ).status,
      200,
    );
});
test("cancellation restores bundle components once under competing requests", async () => {
  const before = (await call("/products/notebook")).data.product.stock,
    made = await order([{ productId: "bundle-starter", quantity: 1 }]),
    id = made.data.order.id;
  assert.equal(
    (await call("/products/notebook")).data.product.stock,
    before - 1,
  );
  const results = await Promise.all([
    call(`/orders/${id}/status`, {
      method: "PATCH",
      cookie: buyer,
      body: {
        status: "Cancelled",
        reason: "Buyer no longer needs the product",
        note: "Buyer no longer needs the product",
      },
    }),
    call(`/orders/${id}/status`, {
      method: "PATCH",
      cookie: buyer,
      body: {
        status: "Cancelled",
        reason: "Buyer no longer needs the product",
        note: "Buyer no longer needs the product",
      },
    }),
  ]);
  assert.ok(results.some((r) => r.status === 200));
  assert.equal((await call("/products/notebook")).data.product.stock, before);
  const repeat = await call(`/orders/${id}/status`, {
    method: "PATCH",
    cookie: buyer,
    body: {
      status: "Cancelled",
      reason: "Buyer no longer needs the product",
      note: "Buyer no longer needs the product",
    },
  });
  assert.equal(repeat.status, 200);
  assert.equal((await call("/products/notebook")).data.product.stock, before);
});
test("review requires a completed purchase and cannot be duplicated", async () => {
  const denied = await call("/products/calculator/reviews", {
    method: "POST",
    cookie: buyer,
    body: { rating: 5, comment: "A review without purchase" },
  });
  assert.equal(denied.status, 403);
  const duplicate = await call("/products/notebook/reviews", {
    method: "POST",
    cookie: buyer,
    body: { rating: 5, comment: "Already reviewed this product" },
  });
  assert.equal(duplicate.status, 409);
});
test("seller product CRUD, inventory, reports and analytics read persisted records", async () => {
  const created = await call("/admin/products", {
    method: "POST",
    cookie: admin,
    body: {
      sellerId: "demo-seller",
      name: "Presentation Test Product",
      description: "Temporary test product for integration verification",
      category: "Study essentials",
      price: 250,
      originalPrice: 300,
      stock: 3,
      image: "/images/notebook.svg",
    },
  });
  assert.equal(created.status, 201);
  const id = created.data.product.id;
  const edited = await call(`/admin/products/${id}`, {
    method: "PATCH",
    cookie: admin,
    body: {
      name: "Updated Test Product",
      category: "Tech & accessories",
      price: 260,
    },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.product.category, "Tech & accessories");
  assert.equal(
    (
      await call("/admin/inventory", {
        method: "POST",
        cookie: admin,
        body: { productId: id, delta: -4, note: "Cannot remove too many" },
      })
    ).status,
    409,
  );
  const restocked = await call("/admin/inventory", {
    method: "POST",
    cookie: admin,
    body: { productId: id, delta: 5, note: "Supplier restock" },
  });
  assert.equal(restocked.data.product.stock, 8);
  assert.equal(
    (await call(`/admin/products/${id}`, { method: "DELETE", cookie: admin }))
      .status,
    200,
  );
  assert.equal((await call(`/products/${id}`)).status, 404);
  const overview = await call("/admin/overview", { cookie: admin });
  assert.ok(overview.data.stats.totalOrders >= 7);
  assert.equal(overview.data.revenueByDay.length, 7);
  const reports = await call("/admin/reports", { cookie: admin });
  assert.ok(reports.data.summary.itemsSold > 0);
  assert.ok(reports.data.summary.revenue > 0);
});
test("production API disables demo elevation and simulated payments", async () => {
  const production = createApi({ db, secret, mode: "production" }),
    response = await production(
      new Request("https://campuskart.test/api/auth/demo", {
        method: "POST",
        body: JSON.stringify({ role: "admin" }),
      }),
    );
  assert.equal(response.status, 404);
});

test("payment and cancellation race preserves payment records and blocks replay after cancellation", async () => {
  const made = await order([{ productId: "pen-set", quantity: 1 }], {
    paymentMethod: "nagad",
  });
  const id = made.data.order.id;
  await Promise.all([
    call(`/orders/${id}/pay`, {
      method: "POST",
      cookie: buyer,
      body: { scenario: "success" },
    }),
    call(`/orders/${id}/status`, {
      method: "PATCH",
      cookie: buyer,
      body: {
        status: "Cancelled",
        reason: "Buyer no longer needs the product",
        note: "Buyer no longer needs the product",
      },
    }),
  ]);
  const current = (await call(`/orders/${id}`, { cookie: buyer })).data.order;
  // Cancellation does not claim a refund has been transferred. If the payment
  // won the race, the recorded payment remains Paid until a reviewed refund.
  if (current.status === "Cancelled") {
    assert.ok(["Paid", "Pending", "Failed"].includes(current.paymentStatus));
    assert.equal(
      (
        await call(`/orders/${id}/pay`, {
          method: "POST",
          cookie: buyer,
          body: { scenario: "success" },
        })
      ).status,
      409,
    );
    assert.ok(current.sellerOrders.every((sub) => sub.status === "Cancelled"));
  }
  const payment = (
    await db.query("SELECT status FROM payments WHERE order_id=?", [id])
  )[0];
  assert.equal(payment.status, current.paymentStatus);
});
test("orders enforce buyer ownership and pickup completion requires code", async () => {
  assert.equal((await call("/orders/CK-S1002", { cookie: buyer })).status, 403);
  assert.equal(
    (
      await call("/orders/CK-S1004/status", {
        method: "PATCH",
        cookie: admin,
        body: { status: "Completed" },
      })
    ).status,
    409,
  );
});

test(
  "plain HTML server starts with a fresh database, serves explicit pages and authenticates real HTTP requests",
  { timeout: 90000 },
  async () => {
    const projectRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
    );
    const workDirectory = path.join(projectRoot, "work");
    await mkdir(workDirectory, { recursive: true });
    const fixtureRoot = await mkdtemp(
      path.join(workDirectory, "server-smoke-"),
    );
    await cp(
      path.join(projectRoot, "backend"),
      path.join(fixtureRoot, "backend"),
      { recursive: true },
    );
    await cp(
      path.join(projectRoot, "server.js"),
      path.join(fixtureRoot, "server.js"),
    );
    await mkdir(path.join(fixtureRoot, "public"));
    await writeFile(
      path.join(fixtureRoot, "package.json"),
      '{"type":"module"}',
    );
    await writeFile(
      path.join(fixtureRoot, "private-note.txt"),
      "Private project file",
    );
    for (const page of ["index", "shop", "product", "login", "cart", "orders", "seller", "account", "404"]) {
      await writeFile(
        path.join(fixtureRoot, "public", `${page}.html`),
        `<!doctype html><html><title>CampusKart ${page}</title><body data-page="${page}">Plain HTML ${page}</body></html>`,
      );
    }
    await writeFile(
      path.join(fixtureRoot, "public", "app.js"),
      'console.log("plain JavaScript");',
    );
    const probe = createPortProbe();
    await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    // Starting from another working directory checks that relative DATA_DIR stays
    // inside this application rather than the backup application's folder.
    const server = spawn(
      process.execPath,
      [path.join(fixtureRoot, "server.js")],
      {
        cwd: projectRoot,
        env: {
          ...process.env,
          PORT: String(port),
          DATA_DIR: "./fresh-database",
          DATABASE_URL: "",
          DEMO_MODE: "true",
          JWT_SECRET: "simple-http-test-secret-with-at-least-32-characters",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let logs = "";
    server.stdout.on("data", (chunk) => (logs += chunk));
    server.stderr.on("data", (chunk) => (logs += chunk));
    const finished = new Promise((resolve, reject) => {
      server.once("error", reject);
      server.once("exit", (code, signal) => resolve({ code, signal }));
    });
    try {
      let ready = false;
      for (let attempt = 0; attempt < 200; attempt++) {
        if (server.exitCode !== null)
          throw new Error(`Server exited before readiness: ${logs}`);
        try {
          const response = await fetch(origin + "/api/health", {
            signal: AbortSignal.timeout(1000),
          });
          if (response.ok) {
            const health = await response.json();
            assert.equal(health.service, "CampusKart BD Simple API");
            ready = true;
            break;
          }
        } catch (error) {
          if (error.code === "ERR_ASSERTION") throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      assert.ok(ready, `Server did not become ready: ${logs}`);
      const pages = {
        "/": "index",
        "/index.html": "index",
        "/shop": "shop",
        "/bundles": "shop",
        "/product/notebook": "product",
        "/login": "login",
        "/signup": "login",
        "/cart": "cart",
        "/checkout": "cart",
        "/orders": "orders",
        "/orders/CK-TEST": "orders",
        "/account": "account",
        "/wishlist": "shop",
        "/seller": "seller",
        "/seller/products": "seller",
      };
      for (const [route, page] of Object.entries(pages)) {
        const response = await fetch(origin + route);
        assert.equal(response.status, 200, route);
        assert.match(response.headers.get("content-type"), /text\/html/);
        assert.match(await response.text(), new RegExp(`data-page="${page}"`));
      }
      const missingPage = await fetch(origin + "/missing-page", {
        headers: { Accept: "text/html" },
      });
      assert.equal(missingPage.status, 404);
      assert.match(await missingPage.text(), /data-page="404"/);
      assert.equal(
        await (await fetch(origin + "/app.js")).text(),
        'console.log("plain JavaScript");',
      );
      assert.equal((await fetch(origin + "/private-note.txt")).status, 404);
      assert.equal(
        (await fetch(origin + "/downloads/missing.zip")).status,
        404,
      );
      const login = await fetch(origin + "/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({
          email: "buyer@campuskart.demo",
          password: "Campus123!",
        }),
      });
      assert.equal(login.status, 200);
      const cookie = login.headers.get("set-cookie").split(";")[0];
      assert.match(cookie, /^campuskart_simple_session=/);
      const orders = await fetch(origin + "/api/orders", {
        headers: { Cookie: cookie },
      });
      assert.equal(orders.status, 200);
      assert.ok((await orders.json()).orders.length > 0);
    } finally {
      server.kill("SIGTERM");
      await finished;
      await rm(fixtureRoot, { recursive: true, force: true });
    }
  },
);

// A saved address is an account-owned record, never a client-selected user_id.
test("saved address CRUD preserves ownership and rejects another account's edits", async () => {
  assert.equal((await call("/addresses")).status, 401);
  const created = await call("/addresses", {
    method: "POST",
    cookie: buyer,
    body: {
      label: "Home",
      address: "House 12, Road 4, Dhaka Bangladesh",
      phone: "01700000000",
      user_id: "demo-seller",
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.address.id;
  assert.ok(
    (await call("/addresses", { cookie: buyer })).data.addresses.some(
      (a) => a.id === id,
    ),
  );
  assert.equal(
    (await call("/addresses", { cookie: seller })).data.addresses.some(
      (a) => a.id === id,
    ),
    false,
  );
  const foreignEdit = await call(`/addresses/${id}`, {
    method: "PATCH",
    cookie: seller,
    body: { address: "An unauthorized replacement address" },
  });
  assert.equal(foreignEdit.status, 404);
  assert.equal(
    (await call(`/addresses/${id}`, { method: "DELETE", cookie: seller }))
      .status,
    404,
  );
  const edited = await call(`/addresses/${id}`, {
    method: "PATCH",
    cookie: buyer,
    body: {
      label: "Family home",
      address: "House 24, Road 7, Dhaka Bangladesh",
      phone: "01800000000",
      user_id: "demo-seller",
    },
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  const row = (await db.query("SELECT * FROM addresses WHERE id=?", [id]))[0];
  assert.equal(row.user_id, "demo-buyer");
  assert.equal(row.address, "House 24, Road 7, Dhaka Bangladesh");
  assert.equal(row.label, "Family home");
  const invalid = await call(`/addresses/${id}`, {
    method: "PATCH",
    cookie: buyer,
    body: { address: "x" },
  });
  assert.equal(invalid.status, 400);
  assert.equal(
    (await db.query("SELECT address FROM addresses WHERE id=?", [id]))[0]
      .address,
    row.address,
  );
  assert.equal(
    (await call(`/addresses/${id}`, { method: "DELETE", cookie: buyer }))
      .status,
    200,
  );
  assert.equal(
    (await call("/addresses", { cookie: buyer })).data.addresses.some(
      (a) => a.id === id,
    ),
    false,
  );
  assert.equal(
    (
      await call(`/addresses/${id}`, {
        method: "PATCH",
        cookie: buyer,
        body: { label: "Missing" },
      })
    ).status,
    404,
  );
});

test("administrator-uploaded image is bound to the selected seller through product creation", async () => {
  const data =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const uploaded = await call("/admin/images", {
    method: "POST",
    cookie: admin,
    body: { sellerId: "demo-seller", data },
  });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  const image = uploaded.data.image || uploaded.data.url;
  assert.match(image, /^\/api\/images\/image-/);
  const imageId = image.split("/").at(-1);
  assert.equal(
    (
      await db.query("SELECT user_id FROM image_uploads WHERE id=?", [imageId])
    )[0].user_id,
    "demo-seller",
  );
  const listing = {
    sellerId: "demo-seller",
    name: "Uploaded image integration listing",
    description: "A genuine API upload linked to this approved seller.",
    category: "Study essentials",
    price: 210,
    originalPrice: 250,
    stock: 2,
    image,
  };
  const wrongOwner = await call("/admin/products", {
    method: "POST",
    cookie: admin,
    body: { ...listing, sellerId: "demo-seller-two" },
  });
  assert.equal(wrongOwner.status, 403, JSON.stringify(wrongOwner.data));
  const created = await call("/admin/products", {
    method: "POST",
    cookie: admin,
    body: listing,
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const productId = created.data.product.id;
  const catalogue = await call(`/products/${productId}`);
  assert.equal(catalogue.data.product.image, image);
  assert.equal(catalogue.data.product.sellerId, "demo-seller");
  const pixels = await api(new Request(`https://campuskart.test${image}`));
  assert.equal(pixels.status, 200);
  assert.equal(pixels.headers.get("content-type"), "image/png");
  assert.deepEqual(
    [...new Uint8Array(await pixels.arrayBuffer()).slice(0, 8)],
    [137, 80, 78, 71, 13, 10, 26, 10],
  );
  assert.equal(
    (
      await call("/admin/images", {
        method: "POST",
        cookie: buyer,
        body: { sellerId: "demo-seller", data },
      })
    ).status,
    403,
  );
  await call(`/admin/products/${productId}`, {
    method: "DELETE",
    cookie: admin,
  });
});

test("review moderation changes the public product without giving buyers moderation authority", async () => {
  const all = await call("/admin/reviews", { cookie: admin });
  assert.equal(all.status, 200);
  const review = all.data.reviews.find((r) => r.id === "sample-review-1");
  assert.ok(review);
  assert.equal(
    (
      await call(`/admin/reviews/${review.id}`, {
        method: "PATCH",
        cookie: buyer,
        body: {
          visible: false,
          reason: "Moderator hid a review with inappropriate content",
        },
      })
    ).status,
    403,
  );
  const hidden = await call(`/admin/reviews/${review.id}`, {
    method: "PATCH",
    cookie: admin,
    body: {
      visible: false,
      reason: "Moderator hid a review with inappropriate content",
    },
  });
  assert.equal(hidden.status, 200);
  assert.equal(
    (await call("/products/notebook")).data.product.reviews.some(
      (r) => r.id === review.id,
    ),
    false,
  );
  assert.equal(
    (
      await call(`/admin/reviews/${review.id}`, {
        method: "PATCH",
        cookie: admin,
        body: {
          visible: true,
          reason: "Moderator restored the eligible purchase review",
        },
      })
    ).status,
    200,
  );
  assert.equal(
    (await call("/products/notebook")).data.product.reviews.some(
      (r) => r.id === review.id,
    ),
    true,
  );
});

test("verified university accounts remain outside the marketplace until an administrator approves campus membership", async () => {
  const messages = [];
  const membershipApi = createApi({
    db,
    secret,
    mode: "demo",
    authConfig: { appUrl: "https://campuskart.test", demoSendEmail: true },
    sendMail: async (message) => {
      messages.push(message);
      return {
        accepted: [message.to],
        messageId: "membership-verification-test",
      };
    },
  });
  async function verifiedAccount(email) {
    const fields = {
      name: "Membership test student",
      email,
      password: "UniversityTest123!",
      classification: "student",
      consent: true,
      role: "admin",
    };
    const created = await call(
      "/auth/register",
      { method: "POST", body: fields },
      membershipApi,
    );
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.cookie, undefined);
    const mail = messages.find(
      (m) => m.to === email && /verify/i.test(m.subject),
    );
    assert.ok(mail);
    const token = new URL(mail.text.match(/https:\/\/\S+/)[0]).searchParams.get(
      "verify",
    );
    assert.equal(
      (
        await call(
          "/auth/verify-email",
          { method: "POST", body: { token } },
          membershipApi,
        )
      ).status,
      200,
    );
    const signed = await call(
      "/auth/login",
      { method: "POST", body: { email, password: fields.password } },
      membershipApi,
    );
    assert.equal(signed.status, 200, JSON.stringify(signed.data));
    assert.equal(signed.data.user.role, "buyer");
    assert.equal(signed.data.user.membershipStatus, "pending");
    assert.equal(signed.data.user.emailVerified, true);
    assert.equal(
      (await call("/cart", { cookie: signed.cookie }, membershipApi)).status,
      403,
    );
    assert.equal(
      (await call("/admin/users", { cookie: signed.cookie }, membershipApi))
        .status,
      403,
    );
    return signed;
  }
  const pending = await verifiedAccount("1702500401@ucsiuniversity.edu.my");
  assert.equal(
    (
      await call(`/admin/users/${pending.data.user.id}`, {
        method: "PATCH",
        cookie: seller,
        body: {
          membershipStatus: "approved",
          membershipConfirmed: true,
          reason: "Trying to self-approve campus access",
        },
      })
    ).status,
    403,
  );
  const approval = await call(`/admin/users/${pending.data.user.id}`, {
    method: "PATCH",
    cookie: admin,
    body: {
      membershipStatus: "approved",
      membershipConfirmed: true,
      reason: "Campus eligibility independently checked by the administrator",
    },
  });
  assert.equal(approval.status, 200, JSON.stringify(approval.data));
  assert.equal(
    (await call("/cart", { cookie: pending.cookie }, membershipApi)).status,
    200,
  );
  const approved = await call(
    "/auth/me",
    { cookie: pending.cookie },
    membershipApi,
  );
  assert.equal(approved.data.user.id, pending.data.user.id);
  assert.equal(approved.data.user.membershipStatus, "approved");
  assert.equal(
    approved.data.user.sellerStatus,
    "not_applied",
    "membership approval must not also approve selling",
  );
  const rejected = await verifiedAccount("1702500402@ucsiuniversity.edu.my");
  assert.equal(
    (
      await call(`/admin/users/${rejected.data.user.id}`, {
        method: "PATCH",
        cookie: admin,
        body: {
          membershipStatus: "rejected",
          reason: "Campus membership could not be confirmed",
        },
      })
    ).status,
    200,
  );
  assert.equal(
    (await call("/cart", { cookie: rejected.cookie }, membershipApi)).status,
    403,
  );
  assert.equal(
    (await call("/auth/me", { cookie: rejected.cookie }, membershipApi)).data
      .user.membershipStatus,
    "rejected",
  );
});
