import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createLocalDb } from "../backend/database.js";
import { seedDatabase } from "../backend/seed.js";
import { createApi } from "../backend/api.js";
let db, api, buyer, seller, seller2, admin;
async function call(path, { method = "GET", body, cookie } = {}) {
  const response = await api(
    new Request("https://campuskart.test/api" + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  const data = await response.json();
  return {
    status: response.status,
    data,
    cookie: response.headers.get("set-cookie")?.split(";")[0],
  };
}
const orderBody = (extra = {}) => ({
  policiesAcknowledged: true,
  fulfillment: "pickup",
  pickupPointId: "main-campus",
  phone: "01700000000",
  paymentMethod: "cod",
  idempotencyKey: crypto.randomUUID(),
  items: [
    { productId: "notebook", quantity: 1 },
    { productId: "backpack", quantity: 1 },
  ],
  ...extra,
});
before(async () => {
  db = await createLocalDb({ memory: true });
  await seedDatabase(db);
  api = createApi({
    db,
    secret: "marketplace-test-only-secret-at-least-32-characters",
    mode: "demo",
  });
  for (const [role, set] of [
    ["buyer", (x) => (buyer = x)],
    ["seller", (x) => (seller = x)],
    ["seller2", (x) => (seller2 = x)],
    ["admin", (x) => (admin = x)],
  ])
    set(
      (
        await call("/auth/login", {
          method: "POST",
          body: {
            email: (role === "seller2" ? "maliyat" : role) + "@campuskart.demo",
            password: "Campus123!",
          },
        })
      ).cookie,
    );
});
after(async () => db.close());
test("multi-seller checkout creates independent fulfilments, immutable price snapshots and restricted seller views", async () => {
  const r = await call("/orders", {
    method: "POST",
    body: orderBody(),
    cookie: buyer,
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.order.sellerOrders.length, 2);
  const first = r.data.order.sellerOrders.find(
    (s) => s.sellerId === "demo-seller",
  );
  assert.ok(first.items.every((i) => i.sellerId === "demo-seller"));
  const view = await call("/seller/orders", { cookie: seller });
  assert.equal(view.status, 200);
  assert.ok(view.data.orders.every((o) => o.sellerId === "demo-seller"));
  assert.ok(
    view.data.orders
      .flatMap((o) => o.items)
      .every((i) => i.sellerId === "demo-seller"),
  );
  const foreign = r.data.order.sellerOrders.find(
    (s) => s.sellerId === "demo-seller-two",
  );
  assert.equal(
    (
      await call("/seller/orders/" + foreign.id + "/status", {
        method: "PATCH",
        cookie: seller,
        body: { status: "Processing" },
      })
    ).status,
    404,
  );
  assert.equal(
    (await call("/orders/" + r.data.order.id, { cookie: seller })).status,
    403,
  );
});
test("approved sellers manage own listings and cannot gain administrator access or edit another seller", async () => {
  const r = await call("/seller/products", {
    method: "POST",
    cookie: seller,
    body: {
      name: "Second-hand textbook",
      description: "A clean university textbook with all pages intact.",
      categoryId: "study",
      price: 450,
      stock: 2,
      image: "/images/notebook.svg",
      condition: "used",
      fulfillmentOptions: ["pickup"],
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.product.id;
  assert.equal(r.data.product.sellerId, "demo-seller");
  assert.equal(
    (
      await call("/seller/products/" + id, {
        method: "PATCH",
        cookie: seller2,
        body: { price: 10 },
      })
    ).status,
    403,
  );
  const edit = await call("/seller/products/" + id, {
    method: "PATCH",
    cookie: seller,
    body: { price: 400, originalPrice: 450 },
  });
  assert.equal(edit.status, 200, JSON.stringify(edit.data));
  assert.equal((await call("/admin/users", { cookie: seller })).status, 403);
  assert.equal(
    (await call("/seller/products/" + id, { method: "DELETE", cookie: seller }))
      .status,
    200,
  );
  assert.equal((await call("/products/" + id)).status, 404);
});
test("seller applications require review and suspension preserves buyer privileges", async () => {
  assert.equal(
    (
      await call("/account/mode", {
        method: "POST",
        cookie: buyer,
        body: { mode: "seller" },
      })
    ).status,
    403,
  );
  const r = await call("/seller/application", {
    method: "POST",
    cookie: buyer,
    body: {
      fullName: "Demo buyer",
      reason: "I want to sell my used textbooks responsibly.",
      categories: ["study"],
      rulesAccepted: true,
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await call("/seller/products", { cookie: buyer })).status, 403);
  assert.equal(
    (
      await call("/admin/seller-applications/" + r.data.application.id, {
        method: "PATCH",
        cookie: admin,
        body: {
          status: "approved",
          reason: "Verified community member and appropriate categories.",
        },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await call("/account/mode", {
        method: "POST",
        cookie: buyer,
        body: { mode: "seller" },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await call("/admin/users/demo-buyer", {
        method: "PATCH",
        cookie: admin,
        body: {
          sellerStatus: "suspended",
          accountStatus: "active",
          reason: "Temporary seller conduct review.",
        },
      })
    ).status,
    200,
  );
  assert.equal((await call("/seller/products", { cookie: buyer })).status, 403);
  assert.equal((await call("/cart", { cookie: buyer })).status, 200);
  assert.equal(
    (await call("/auth/me", { cookie: buyer })).data.user.role,
    "buyer",
  );
});
test("checkout requires policy acknowledgement, respects listing fulfilment and blocks own purchases", async () => {
  assert.equal(
    (
      await call("/orders", {
        method: "POST",
        cookie: buyer,
        body: orderBody({ policiesAcknowledged: false }),
      })
    ).status,
    400,
  );
  const [listing] = await db.query(
    "SELECT fulfillment_options FROM products WHERE id='notebook'",
  );
  await db.query("UPDATE products SET fulfillment_options=? WHERE id='notebook'", [
    '["pickup"]',
  ]);
  try {
    assert.equal(
      (
        await call("/orders", {
          method: "POST",
          cookie: buyer,
          body: orderBody({
            fulfillment: "delivery",
            address: "A complete Dhaka home delivery address.",
          }),
        })
      ).status,
      400,
    );
  } finally {
    await db.query("UPDATE products SET fulfillment_options=? WHERE id='notebook'", [
      listing.fulfillment_options,
    ]);
  }
  assert.equal(
    (
      await call("/orders", {
        method: "POST",
        cookie: seller,
        body: orderBody({ items: [{ productId: "notebook", quantity: 1 }] }),
      })
    ).status,
    400,
  );
});
test("image upload accepts a real raster header, rejects SVG/spoofing and prevents foreign image ownership", async () => {
  assert.equal(
    (
      await call("/seller/images", {
        method: "POST",
        cookie: seller,
        body: { data: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call("/seller/images", {
        method: "POST",
        cookie: seller,
        body: { data: "data:image/png;base64,SGVsbG8=" },
      })
    ).status,
    400,
  );
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
  const uploaded = await call("/seller/images", {
    method: "POST",
    cookie: seller,
    body: { data: "data:image/png;base64," + png },
  });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  assert.match(uploaded.data.image, /^\/api\/images\//);
  assert.equal(
    (
      await call("/seller/products", {
        method: "POST",
        cookie: seller2,
        body: {
          name: "Foreign image attempt",
          description: "This image belongs to a different seller.",
          categoryId: "study",
          price: 100,
          stock: 1,
          image: uploaded.data.image,
          fulfillmentOptions: ["pickup"],
        },
      })
    ).status,
    403,
  );
});
test("notifications and administrator data remain private to the intended account", async () => {
  const n = (await call("/notifications", { cookie: seller })).data
    .notifications[0];
  assert.ok(n);
  assert.equal(
    (
      await call("/notifications/" + n.id, {
        method: "PATCH",
        cookie: seller2,
        body: { read: true },
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await call("/notifications/" + n.id, {
        method: "PATCH",
        cookie: seller,
        body: { read: true },
      })
    ).status,
    200,
  );
  assert.equal((await call("/admin/audit", { cookie: seller })).status, 403);
  assert.equal((await call("/admin/audit", { cookie: admin })).status, 200);
});

test("order inquiries are restricted to the buyer and responsible seller and notify the recipient", async () => {
  const created = await call("/orders", {
    method: "POST",
    cookie: buyer,
    body: orderBody(),
  });
  assert.equal(created.status, 201);
  const sub = created.data.order.sellerOrders.find(
    (s) => s.sellerId === "demo-seller",
  );
  const sent = await call(`/seller-orders/${sub.id}/messages`, {
    method: "POST",
    cookie: buyer,
    body: { message: "Can we arrange collection between classes tomorrow?" },
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  assert.equal(
    (await call(`/seller-orders/${sub.id}/messages`, { cookie: seller2 }))
      .status,
    403,
  );
  const messages = await call(`/seller-orders/${sub.id}/messages`, {
    cookie: seller,
  });
  assert.equal(messages.data.messages.length, 1);
  assert.equal(messages.data.messages[0].senderId, "demo-buyer");
  const reply = await call(`/seller-orders/${sub.id}/messages`, {
    method: "POST",
    cookie: seller,
    body: {
      message:
        "Yes, please wait for the ready notification and bring your pickup code.",
    },
  });
  assert.equal(reply.status, 201);
  assert.equal(
    (await call(`/seller-orders/${sub.id}/messages`, { cookie: buyer })).data
      .messages.length,
    2,
  );
});

test("concurrent sibling fulfilment updates produce a completed parent and exactly one stock restoration per cancellation", async () => {
  const created = await call("/orders", {
    method: "POST",
    cookie: buyer,
    body: orderBody(),
  });
  assert.equal(created.status, 201);
  const subs = created.data.order.sellerOrders;
  for (const status of ["Processing", "Ready for Pickup"]) {
    const updates = await Promise.all(
      subs.map((sub) =>
        call(`/seller/orders/${sub.id}/status`, {
          method: "PATCH",
          cookie: sub.sellerId === "demo-seller" ? seller : seller2,
          body: { status },
        }),
      ),
    );
    assert.ok(
      updates.every((r) => r.status === 200),
      JSON.stringify(updates),
    );
  }
  const updates = await Promise.all(
    subs.map((sub) =>
      call(`/seller/orders/${sub.id}/status`, {
        method: "PATCH",
        cookie: sub.sellerId === "demo-seller" ? seller : seller2,
        body: { status: "Completed", pickupCode: sub.pickupCode },
      }),
    ),
  );
  assert.ok(
    updates.every((r) => r.status === 200),
    JSON.stringify(updates),
  );
  const final = (
    await call("/orders/" + created.data.order.id, { cookie: buyer })
  ).data.order;
  assert.equal(final.status, "Completed");
  assert.equal(final.paymentStatus, "Paid");
  assert.ok(final.sellerOrders.every((s) => s.status === "Completed"));
  const before = (
    await db.query("SELECT stock FROM products WHERE id='notebook'")
  )[0].stock;
  const cancellationOrder = await call("/orders", {
    method: "POST",
    cookie: buyer,
    body: orderBody({ items: [{ productId: "notebook", quantity: 1 }] }),
  });
  const sub = cancellationOrder.data.order.sellerOrders[0];
  const cancelled = await Promise.all(
    [1, 2].map(() =>
      call(`/seller/orders/${sub.id}/status`, {
        method: "PATCH",
        cookie: seller,
        body: {
          status: "Cancelled",
          note: "Unable to fulfil this accepted order.",
        },
      }),
    ),
  );
  assert.ok(cancelled.some((r) => r.status === 200));
  assert.equal(
    (await db.query("SELECT stock FROM products WHERE id='notebook'"))[0].stock,
    before,
  );
});

test("administrators manage any seller suborder with reasons, reviewed cancellation and buyer pickup verification", async () => {
  const placed = await call("/orders", {
    method: "POST",
    cookie: buyer,
    body: orderBody(),
  });
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  const first = placed.data.order.sellerOrders.find(
      (o) => o.sellerId === "demo-seller",
    ),
    second = placed.data.order.sellerOrders.find(
      (o) => o.sellerId === "demo-seller-two",
    );
  assert.equal(
    (await call("/admin/seller-orders", { cookie: seller })).status,
    403,
  );
  assert.ok(
    (await call("/admin/seller-orders", { cookie: admin })).data.orders.some(
      (o) => o.id === first.id,
    ),
  );
  const change = (id, body) =>
    call("/admin/seller-orders/" + id, {
      method: "PATCH",
      cookie: admin,
      body,
    });
  assert.equal((await change(first.id, { status: "Processing" })).status, 400);
  assert.equal(
    (
      await change(first.id, {
        status: "Processing",
        reason: "Administrator verified the seller accepted this order.",
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await change(first.id, {
        status: "Cancelled",
        reason: "Reviewed a seller inability to fulfil the order.",
      })
    ).status,
    409,
  );
  const cancelled = await change(first.id, {
    status: "Cancelled",
    reason: "Reviewed a seller inability to fulfil the order.",
    approveProcessedCancellation: true,
  });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
  assert.match(cancelled.data.order.cancellationReason, /Reviewed/);
  for (const status of ["Processing", "Ready for Pickup"])
    assert.equal(
      (
        await change(second.id, {
          status,
          reason:
            "Administrator coordinated the responsible seller fulfilment.",
        })
      ).status,
      200,
    );
  assert.equal(
    (
      await change(second.id, {
        status: "Completed",
        reason: "Buyer collected their reserved product.",
        pickupCode: "WRONG",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await change(second.id, {
        status: "Completed",
        reason: "Buyer collected their reserved product.",
        pickupCode: second.pickupCode,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await change(second.id, {
        status: "Cancelled",
        reason: "This terminal order cannot be cancelled.",
        approveProcessedCancellation: true,
      })
    ).status,
    409,
  );
  const summary = (
    await call("/orders/" + placed.data.order.id, { cookie: buyer })
  ).data.order;
  assert.equal(summary.status, "Completed");
  assert.equal(summary.payableTotal, second.total);
  assert.ok(
    (await call("/admin/audit", { cookie: admin })).data.logs.some(
      (a) =>
        a.target_id === first.id &&
        a.action === "seller_order_status" &&
        a.details.includes("Reviewed"),
    ),
  );
});

test("category edits and supplier references support audited stock receipts without creating marketplace accounts", async () => {
  assert.equal(
    (
      await call("/admin/categories/study", {
        method: "PATCH",
        cookie: seller,
        body: { name: "Not authorized" },
      })
    ).status,
    403,
  );
  const edited = await call("/admin/categories/study", {
    method: "PATCH",
    cookie: admin,
    body: {
      name: "Study & academic essentials",
      description: "Textbooks and other useful academic materials.",
    },
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  assert.equal(
    (
      await call("/admin/categories/missing", {
        method: "PATCH",
        cookie: admin,
        body: { name: "Missing" },
      })
    ).status,
    404,
  );
  const usersBefore = (await db.query("SELECT COUNT(*) AS count FROM users"))[0]
    .count;
  const created = await call("/admin/suppliers", {
    method: "POST",
    cookie: admin,
    body: {
      name: "Campus stationery supplier reference",
      email: "supplier@example.test",
      phone: "01700000001",
      address: "Fictional demonstration supplier address",
      notes: "Administrative procurement reference, not a seller account.",
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const supplierId = created.data.supplier.id;
  assert.equal(
    (await db.query("SELECT COUNT(*) AS count FROM users"))[0].count,
    usersBefore,
  );
  assert.equal(
    (await call("/admin/suppliers", { cookie: seller })).status,
    403,
  );
  assert.equal(
    (
      await call("/admin/suppliers/" + supplierId, {
        method: "PATCH",
        cookie: admin,
        body: { name: "Updated campus stationery supplier", active: true },
      })
    ).status,
    200,
  );
  const assigned = await call("/admin/products/notebook/supplier", {
    method: "PATCH",
    cookie: admin,
    body: { supplierId },
  });
  assert.equal(assigned.status, 200);
  assert.equal(assigned.data.product.supplierId, supplierId);
  const before = assigned.data.product.stock;
  const receipt = {
    quantity: 3,
    supplierId,
    reference: "DEMO-RECEIPT-2026-001",
    note: "Three inspected notebooks received for the demonstration.",
  };
  const received = await call("/admin/products/notebook/restock", {
    method: "POST",
    cookie: admin,
    body: receipt,
  });
  assert.equal(received.status, 201, JSON.stringify(received.data));
  assert.equal(received.data.product.stock, before + 3);
  assert.equal(received.data.transaction.supplierReference, receipt.reference);
  assert.equal(
    (
      await call("/admin/products/notebook/restock", {
        method: "POST",
        cookie: admin,
        body: receipt,
      })
    ).status,
    409,
  );
  assert.equal(
    (await db.query("SELECT stock FROM products WHERE id='notebook'"))[0].stock,
    before + 3,
  );
  const reference = await call("/admin/suppliers/" + supplierId, {
    cookie: admin,
  });
  assert.equal(reference.data.supplier.productCount, 1);
  assert.equal(reference.data.transactions.length, 1);
  assert.ok(
    (await call("/admin/restocks", { cookie: admin })).data.transactions.some(
      (t) => t.supplierReference === receipt.reference,
    ),
  );
  const removed = await call("/admin/suppliers/" + supplierId, {
    method: "DELETE",
    cookie: admin,
  });
  assert.equal(removed.status, 200);
  assert.equal(removed.data.supplier.active, false);
  assert.equal(
    (
      await call("/admin/products/notebook/restock", {
        method: "POST",
        cookie: admin,
        body: { ...receipt, reference: "DEMO-RECEIPT-2026-002" },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call("/admin/products/notebook/supplier", {
        method: "PATCH",
        cookie: admin,
        body: { supplierId: null },
      })
    ).status,
    200,
  );
});

test("administrator raster uploads belong to the approved listing owner and ordinary sellers cannot use the admin route", async () => {
  const data =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
  assert.equal(
    (
      await call("/admin/images", {
        method: "POST",
        cookie: seller,
        body: { data, sellerId: "demo-seller" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call("/admin/images", {
        method: "POST",
        cookie: admin,
        body: { data, sellerId: "demo-buyer" },
      })
    ).status,
    400,
  );
  const image = await call("/admin/images", {
    method: "POST",
    cookie: admin,
    body: { data, sellerId: "demo-seller-two" },
  });
  assert.equal(image.status, 201, JSON.stringify(image.data));
  const imageId = image.data.image.split("/").at(-1);
  assert.equal(
    (
      await db.query("SELECT user_id FROM image_uploads WHERE id=?", [imageId])
    )[0].user_id,
    "demo-seller-two",
  );
  const listing = {
    name: "Admin uploaded photograph listing",
    description:
      "An administrator uploaded this photograph for the responsible approved seller.",
    categoryId: "study",
    price: 200,
    stock: 1,
    image: image.data.image,
    fulfillmentOptions: ["pickup"],
  };
  assert.equal(
    (
      await call("/seller/products", {
        method: "POST",
        cookie: seller,
        body: listing,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call("/seller/products", {
        method: "POST",
        cookie: seller2,
        body: listing,
      })
    ).status,
    201,
  );
});

test("product popularity counts completed units per seller rather than pending orders or review counts", async () => {
  const products = (await call("/products")).data.products;
  const notebook = products.find((p) => p.id === "notebook");
  assert.ok(Number.isSafeInteger(notebook.soldCount));
  const expected = Number(
    (
      await db.query(
        "SELECT COALESCE(SUM(i.quantity),0) AS sold FROM order_items i LEFT JOIN seller_orders s ON s.id=i.seller_order_id JOIN orders o ON o.id=i.order_id WHERE i.product_id='notebook' AND (s.status='Completed' OR (i.seller_order_id IS NULL AND o.status='Completed'))",
      )
    )[0].sold,
  );
  assert.equal(notebook.soldCount, expected);
  const pending = await call("/orders", {
    method: "POST",
    cookie: buyer,
    body: orderBody({ items: [{ productId: "notebook", quantity: 1 }] }),
  });
  assert.equal(pending.status, 201);
  assert.equal(
    (await call("/products")).data.products.find((p) => p.id === "notebook")
      .soldCount,
    expected,
  );
  const popular = (await call("/products?sort=popular")).data.products;
  assert.ok(
    popular.every((p, i) => i === 0 || popular[i - 1].soldCount >= p.soldCount),
  );
  const newest = (await call("/products?sort=newest")).data.products;
  assert.ok(
    newest.every(
      (p, i) =>
        i === 0 ||
        Date.parse(newest[i - 1].createdAt) >= Date.parse(p.createdAt),
    ),
  );
});

test("mailbox verification alone does not grant campus membership and administrator review enforces domain and explicit attestation", async () => {
  const source = (
    await db.query("SELECT password_hash FROM users WHERE id='demo-buyer'")
  )[0];
  for (const [id, email, classification] of [
    ["pending-member", "member-test@ucsiuniversity.edu.my", "student"],
    ["outside-member", "outside@example.test", "student"],
    ["unconfigured-staff-member", "staff@example.test", "staff"],
  ])
    await db.query(
      "INSERT INTO users(id,name,email,password_hash,role,classification,email_verified,membership_status,created_at) VALUES(?,?,?,?,'buyer',?,1,'pending',?)",
      [
        id,
        "Membership review fixture",
        email,
        source.password_hash,
        classification,
        new Date().toISOString(),
      ],
    );
  const pending = (
    await call("/auth/login", {
      method: "POST",
      body: {
        email: "member-test@ucsiuniversity.edu.my",
        password: "Campus123!",
      },
    })
  ).cookie;
  assert.ok(pending);
  assert.equal((await call("/cart", { cookie: pending })).status, 403);
  assert.equal(
    (await call("/account/membership", { cookie: pending })).status,
    200,
  );
  const review = (id, extra = {}) =>
    call("/admin/users/" + id, {
      method: "PATCH",
      cookie: admin,
      body: {
        membershipStatus: "approved",
        reason:
          "Synthetic test: authorized campus records review was recorded.",
        ...extra,
      },
    });
  assert.equal((await review("pending-member")).status, 400);
  assert.equal(
    (await review("outside-member", { membershipConfirmed: true })).status,
    409,
  );
  assert.equal(
    (await review("unconfigured-staff-member", { membershipConfirmed: true }))
      .status,
    409,
  );
  const approved = await review("pending-member", {
    membershipConfirmed: true,
  });
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert.equal(approved.data.user.membershipStatus, "approved");
  assert.equal((await call("/cart", { cookie: pending })).status, 200);
  const rejected = await call("/admin/users/pending-member", {
    method: "PATCH",
    cookie: admin,
    body: {
      membershipStatus: "rejected",
      reason: "Synthetic test: campus affiliation could not be confirmed.",
    },
  });
  assert.equal(rejected.status, 200);
  assert.equal((await call("/cart", { cookie: pending })).status, 403);
  assert.equal((await call("/notifications", { cookie: pending })).status, 200);
});
