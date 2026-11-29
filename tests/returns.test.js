import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createLocalDb } from "../backend/database.js";
import { handleReturns, validateEvidence } from "../backend/returns.js";
import {
  getSellerOrders,
  changeSellerOrderStatus,
} from "../backend/services.js";

let db;
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4xkAAAAASUVORK5CYII=";
before(async () => {
  db = await createLocalDb({ memory: true });
  for (const [id, role, seller, mode] of [
    ["buyer", "buyer", "not_applied", "buyer"],
    ["other", "buyer", "not_applied", "buyer"],
    ["seller-a", "buyer", "approved", "seller"],
    ["seller-b", "buyer", "approved", "seller"],
    ["admin", "admin", "not_applied", "buyer"],
  ])
    await db.query(
      "INSERT INTO users(id,name,email,password_hash,role,created_at,email_verified,seller_status,active_mode) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        id,
        id,
        id + "@example.test",
        "test-hash",
        role,
        new Date().toISOString(),
        1,
        seller,
        mode,
      ],
    );
  await db.query("INSERT INTO categories(id,name) VALUES('study','Study')");
  for (const [id, seller] of [
    ["product-a", "seller-a"],
    ["product-b", "seller-b"],
  ])
    await db.query(
      "INSERT INTO products(id,name,description,category_id,price,original_price,stock,image,created_at,seller_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
      [
        id,
        id,
        "A test product",
        "study",
        100,
        100,
        20,
        "/images/notebook.svg",
        new Date().toISOString(),
        seller,
      ],
    );
});
after(async () => {
  await db.close();
});
async function call(
  path,
  actor,
  { method = "GET", data, demoMode = true, database = db } = {},
) {
  const user = (await db.query("SELECT * FROM users WHERE id=?", [actor]))[0];
  try {
    const result = await handleReturns({
      db: database,
      user,
      path,
      method,
      demoMode,
      body: async () => data || {},
      json: (data, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { "content-type": "application/json" },
        }),
      needUser() {
        if (!user)
          throw Object.assign(new Error("Unauthorized"), { status: 401 });
        return user;
      },
      needAdmin() {
        if (user?.role !== "admin")
          throw Object.assign(new Error("Forbidden"), { status: 403 });
        return user;
      },
    });
    if (!result) return { status: 404 };
    if (result.headers.get("content-type")?.startsWith("image/"))
      return {
        status: result.status,
        buffer: Buffer.from(await result.arrayBuffer()),
      };
    return { status: result.status, data: await result.json() };
  } catch (error) {
    if (!error.status) throw error;
    return { status: error.status, error: error.message };
  }
}
async function makeOrder(status = "Completed", payment = "Paid") {
  const id = "order-" + crypto.randomUUID(),
    now = new Date().toISOString();
  await db.query(
    "INSERT INTO orders(id,user_id,status,fulfillment,address,phone,subtotal,delivery_fee,total,payment_method,payment_status,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [
      id,
      "buyer",
      status,
      "delivery",
      "Test delivery address",
      "01700000000",
      200,
      120,
      320,
      "cod",
      payment,
      crypto.randomUUID(),
      now,
    ],
  );
  const subs = [];
  for (const seller of ["a", "b"]) {
    const subId = id + "-" + seller,
      itemId = subId + "-item";
    await db.query(
      "INSERT INTO seller_orders(id,order_id,seller_id,status,fulfillment,address,phone,subtotal,delivery_fee,total,created_at,payment_status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      [
        subId,
        id,
        "seller-" + seller,
        status,
        "delivery",
        "Test delivery address",
        "01700000000",
        100,
        60,
        160,
        now,
        status === "Completed" ? payment : "Pending",
      ],
    );
    await db.query(
      "INSERT INTO order_items(id,order_id,product_id,name,price,quantity,image,seller_id,seller_order_id) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        itemId,
        id,
        "product-" + seller,
        "Product " + seller,
        100,
        1,
        "/images/notebook.svg",
        "seller-" + seller,
        subId,
      ],
    );
    subs.push({ id: subId, itemId, sellerId: "seller-" + seller });
  }
  return { id, subs };
}
async function request(order, extra = {}) {
  return call("/api/refunds", "buyer", {
    method: "POST",
    data: {
      orderItemId: order.subs[0].itemId,
      reason: "Damaged product",
      description: "The product arrived with a cracked cover.",
      ...extra,
    },
  });
}

test("refund evidence accepts raster signatures and rejects executable or oversized uploads", () => {
  assert.equal(
    validateEvidence([{ mimeType: "image/png", data: png }])[0].mimeType,
    "image/png",
  );
  assert.throws(
    () =>
      validateEvidence([
        {
          mimeType: "image/svg+xml",
          data: Buffer.from("<svg/>").toString("base64"),
        },
      ]),
    { status: 400 },
  );
  assert.throws(
    () =>
      validateEvidence([
        {
          mimeType: "image/png",
          data: Buffer.from("<script>alert(1)</script>").toString("base64"),
        },
      ]),
    { status: 400 },
  );
  assert.throws(
    () =>
      validateEvidence([
        {
          mimeType: "image/png",
          data: Buffer.alloc(2 * 1024 * 1024 + 1).toString("base64"),
        },
      ]),
    { status: 413 },
  );
  assert.throws(
    () => validateEvidence([{ mimeType: "image/png", data: "invalid-base64" }]),
    { status: 400 },
  );
});
test("return request preserves item ownership, protected evidence and one case per item", async () => {
  const order = await makeOrder();
  assert.equal(
    (
      await call("/api/refunds", "other", {
        method: "POST",
        data: {
          orderItemId: order.subs[0].itemId,
          reason: "Damaged product",
          description: "Another buyer cannot return this product.",
        },
      })
    ).status,
    403,
  );
  const result = await request(order, {
    evidence: [{ mimeType: "image/png", data: png }],
  });
  assert.equal(result.status, 201);
  const refund = result.data.refund;
  assert.equal(refund.status, "Requested");
  assert.equal(refund.amount, 100);
  assert.equal(refund.evidence[0].data, undefined);
  assert.equal((await call(refund.evidence[0].url, "other")).status, 403);
  assert.equal((await call(refund.evidence[0].url, "seller-b")).status, 403);
  assert.deepEqual(
    (await call(refund.evidence[0].url, "seller-a")).buffer,
    Buffer.from(png, "base64"),
  );
  assert.equal((await request(order)).status, 409);
  const notices = await db.query(
    "SELECT * FROM notifications WHERE user_id='seller-a' AND title='New return request'",
  );
  assert.ok(notices.length);
});
test("seller response, escalation and administrator decisions create an auditable simulated refund", async () => {
  const order = await makeOrder(),
    created = await request(order),
    id = created.data.refund.id;
  assert.equal(
    (
      await call(`/api/refunds/${id}/respond`, "seller-b", {
        method: "POST",
        data: { response: "I cannot own this return." },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call(`/api/refunds/${id}`, "buyer", {
        method: "PATCH",
        data: {
          status: "Approved",
          reason: "Trying to grant myself a refund.",
        },
      })
    ).status,
    403,
  );
  const response = await call(`/api/refunds/${id}/respond`, "seller-a", {
    method: "POST",
    data: { response: "I agree to review the damaged cover." },
  });
  assert.equal(response.data.refund.status, "Under review");
  const escalation = await call(`/api/refunds/${id}/escalate`, "buyer", {
    method: "POST",
    data: { reason: "Please ask the administrator to decide." },
  });
  assert.equal(escalation.status, 200);
  assert.equal(
    (
      await call(`/api/refunds/${id}`, "admin", {
        method: "PATCH",
        data: {
          status: "Refunded",
          reason: "Cannot skip decision and processing.",
        },
      })
    ).status,
    409,
  );
  for (const status of ["Approved", "Refund processing", "Refunded"]) {
    const result = await call(`/api/refunds/${id}`, "admin", {
      method: "PATCH",
      data: {
        status,
        reason: "Buyer evidence supports this recorded decision.",
      },
    });
    assert.equal(result.status, 200, JSON.stringify(result));
    if (status === "Refunded") {
      assert.equal(result.data.refund.processingMode, "demo");
      assert.match(result.data.message, /No money/);
    }
  }
  const final = await call(`/api/refunds/${id}`, "buyer");
  assert.ok(final.data.refund.history.length >= 6);
  assert.match(final.data.refund.decisionReason, /SIMULATED/);
  assert.equal(
    (
      await db.query("SELECT payment_status FROM orders WHERE id=?", [order.id])
    )[0].payment_status,
    "Paid",
    "one item refund must not label the complete parent refunded",
  );
  assert.equal(
    (
      await db.query(
        "SELECT * FROM audit_logs WHERE target_id=? AND action='refund-decision'",
        [id],
      )
    ).length,
    3,
  );
});
test("manual refunds require explicit external settlement confirmation", async () => {
  const order = await makeOrder(),
    created = await request(order),
    id = created.data.refund.id;
  for (const status of ["Approved", "Refund processing"])
    assert.equal(
      (
        await call(`/api/refunds/${id}`, "admin", {
          method: "PATCH",
          demoMode: false,
          data: { status, reason: "A manual refund has been agreed." },
        })
      ).status,
      200,
    );
  assert.equal(
    (
      await call(`/api/refunds/${id}`, "admin", {
        method: "PATCH",
        demoMode: false,
        data: {
          status: "Refunded",
          reason: "Manual payment confirmation missing.",
        },
      })
    ).status,
    400,
  );
  const result = await call(`/api/refunds/${id}`, "admin", {
    method: "PATCH",
    demoMode: false,
    data: {
      status: "Refunded",
      reason: "External manual settlement verified.",
      manualConfirmed: true,
    },
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.refund.processingMode, "manual");
  assert.match(result.data.message, /No money was transferred by the platform/);
});
test("pre-processing cancellation restores only the selected seller stock exactly once", async () => {
  const order = await makeOrder("Confirmed", "Pending");
  const before = (
    await db.query("SELECT stock FROM products WHERE id='product-a'")
  )[0].stock;
  const result = await call(`/api/orders/${order.id}/cancellation`, "buyer", {
    method: "POST",
    data: {
      suborderId: order.subs[0].id,
      reason: "I no longer need this order.",
    },
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.cancellation.status, "Approved");
  assert.equal(
    (await db.query("SELECT stock FROM products WHERE id='product-a'"))[0]
      .stock,
    before + 1,
  );
  assert.equal(
    (
      await db.query("SELECT status FROM seller_orders WHERE id=?", [
        order.subs[1].id,
      ])
    )[0].status,
    "Confirmed",
  );
  assert.equal(
    (
      await call(`/api/orders/${order.id}/cancellation`, "buyer", {
        method: "POST",
        data: {
          suborderId: order.subs[0].id,
          reason: "Repeated cancellation request.",
        },
      })
    ).status,
    200,
  );
  assert.equal(
    (await db.query("SELECT stock FROM products WHERE id='product-a'"))[0]
      .stock,
    before + 1,
  );
  assert.equal(
    (
      await call(`/api/orders/${order.id}/cancellation`, "other", {
        method: "POST",
        data: {
          suborderId: order.subs[1].id,
          reason: "Trying to cancel another buyer.",
        },
      })
    ).status,
    403,
  );
});
test("processed cancellations require the responsible seller review and a recorded reason", async () => {
  const order = await makeOrder("Processing", "Paid"),
    before = (
      await db.query("SELECT stock FROM products WHERE id='product-a'")
    )[0].stock;
  const requestResult = await call(
    `/api/orders/${order.id}/cancellation`,
    "buyer",
    {
      method: "POST",
      data: {
        suborderId: order.subs[0].id,
        reason: "Please review a cancellation after acceptance.",
      },
    },
  );
  assert.equal(requestResult.status, 202);
  assert.equal(requestResult.data.cancellation.status, "Requested");
  const id = requestResult.data.cancellation.id;
  assert.equal(
    (await db.query("SELECT stock FROM products WHERE id='product-a'"))[0]
      .stock,
    before,
  );
  assert.equal(
    (
      await call(`/api/cancellations/${id}`, "seller-b", {
        method: "PATCH",
        data: {
          status: "Approved",
          reason: "Unrelated seller may not decide.",
        },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call(`/api/cancellations/${id}`, "seller-a", {
        method: "PATCH",
        data: { status: "Approved", reason: "" },
      })
    ).status,
    400,
  );
  const decision = await call(`/api/cancellations/${id}`, "seller-a", {
    method: "PATCH",
    data: {
      status: "Approved",
      reason: "The product has not been dispatched.",
    },
  });
  assert.equal(decision.status, 200);
  assert.equal(
    (await db.query("SELECT stock FROM products WHERE id='product-a'"))[0]
      .stock,
    before + 1,
  );
  assert.equal(
    (
      await db.query("SELECT status FROM seller_orders WHERE id=?", [
        order.subs[1].id,
      ])
    )[0].status,
    "Processing",
  );
  assert.equal(
    (
      await call(`/api/cancellations/${id}`, "seller-a", {
        method: "PATCH",
        data: {
          status: "Approved",
          reason: "Duplicate review should be rejected.",
        },
      })
    ).status,
    409,
  );
});
test("completed orders reject cancellation and refund lists remain scoped", async () => {
  const order = await makeOrder();
  assert.equal(
    (
      await call(`/api/orders/${order.id}/cancellation`, "buyer", {
        method: "POST",
        data: {
          suborderId: order.subs[0].id,
          reason: "This completed order cannot be cancelled.",
        },
      })
    ).status,
    409,
  );
  const sellerList = await call("/api/refunds", "seller-b");
  assert.equal(sellerList.status, 200);
  assert.equal(sellerList.data.refunds.length, 0);
  const buyerList = await call("/api/refunds", "other");
  assert.equal(buyerList.data.refunds.length, 0);
});

test("an uncollected cash suborder cannot be refunded from a paid parent summary", async () => {
  const order = await makeOrder("Cancelled", "Paid");
  const created = await request(order, { reason: "Cancelled order" }),
    id = created.data.refund.id;
  const approved = await call(`/api/refunds/${id}`, "admin", {
    method: "PATCH",
    data: {
      status: "Approved",
      reason: "Cancellation is accepted but no cash was collected.",
    },
  });
  assert.equal(approved.status, 200);
  const processing = await call(`/api/refunds/${id}`, "admin", {
    method: "PATCH",
    data: {
      status: "Refund processing",
      reason: "Cannot refund cash that was never collected.",
    },
  });
  assert.equal(processing.status, 409);
  assert.match(processing.error, /no recorded payment/);
});

test("online refund eligibility uses the selected seller payment instead of the parent summary", async () => {
  const order = await makeOrder("Completed", "Paid");
  await db.query(
    "UPDATE orders SET payment_method='bkash',payment_status='Partially paid' WHERE id=?",
    [order.id],
  );
  const created = await request(order),
    id = created.data.refund.id;
  // A different administrator isolates the case-update limiter from earlier tests.
  await db.query(
    "INSERT INTO users(id,name,email,password_hash,role,created_at,email_verified) VALUES('payment-admin','Payment admin','payment-admin@example.test','hash','admin',?,1)",
    [new Date().toISOString()],
  );
  assert.equal(
    (
      await call(`/api/refunds/${id}`, "payment-admin", {
        method: "PATCH",
        data: {
          status: "Approved",
          reason: "The selected seller payment is recorded as paid.",
        },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await call(`/api/refunds/${id}`, "payment-admin", {
        method: "PATCH",
        data: {
          status: "Refund processing",
          reason: "A partially paid parent does not block this paid seller.",
        },
      })
    ).status,
    200,
  );
  const unpaid = await makeOrder("Completed", "Paid");
  await db.query(
    "UPDATE orders SET payment_method='bkash',payment_status='Paid' WHERE id=?",
    [unpaid.id],
  );
  await db.query(
    "UPDATE seller_orders SET payment_status='Pending' WHERE id=?",
    [unpaid.subs[0].id],
  );
  const unpaidCase = await request(unpaid),
    unpaidId = unpaidCase.data.refund.id;
  assert.equal(
    (
      await call(`/api/refunds/${unpaidId}`, "payment-admin", {
        method: "PATCH",
        data: {
          status: "Approved",
          reason: "The complaint is accepted for investigation.",
        },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await call(`/api/refunds/${unpaidId}`, "payment-admin", {
        method: "PATCH",
        data: {
          status: "Refund processing",
          reason: "The paid parent cannot substitute for an unpaid seller.",
        },
      })
    ).status,
    409,
  );
});

test("cancellation approval rolls back inventory if a concurrent rejection wins the case claim", async () => {
  const order = await makeOrder("Processing", "Paid");
  await db.query(
    "INSERT INTO users(id,name,email,password_hash,role,created_at,email_verified) VALUES('race-buyer','Race buyer','race-buyer@example.test','hash','buyer',?,1)",
    [new Date().toISOString()],
  );
  await db.query("UPDATE orders SET user_id='race-buyer' WHERE id=?", [
    order.id,
  ]);
  const before = (
    await db.query("SELECT stock FROM products WHERE id='product-a'")
  )[0].stock;
  const requested = await call(
    `/api/orders/${order.id}/cancellation`,
    "race-buyer",
    {
      method: "POST",
      data: {
        suborderId: order.subs[0].id,
        reason: "Please review this prepared order cancellation.",
      },
    },
  );
  assert.equal(requested.status, 202);
  const caseId = requested.data.cancellation.id;
  let rejected = false;
  const racingDb = {
    ...db,
    async batch(statements) {
      if (
        !rejected &&
        statements.some((statement) =>
          statement.sql.startsWith("UPDATE seller_orders SET status="),
        )
      ) {
        rejected = true;
        const decision = await call(`/api/cancellations/${caseId}`, "admin", {
          method: "PATCH",
          data: {
            status: "Rejected",
            reason: "Preparation cannot be reversed for this request.",
          },
        });
        assert.equal(decision.status, 200);
      }
      return db.batch(statements);
    },
  };
  const approval = await call(`/api/cancellations/${caseId}`, "seller-a", {
    method: "PATCH",
    database: racingDb,
    data: {
      status: "Approved",
      reason: "A stale approval must not override the rejection.",
    },
  });
  assert.equal(approval.status, 409);
  assert.equal(
    (
      await db.query("SELECT status FROM cancellation_requests WHERE id=?", [
        caseId,
      ])
    )[0].status,
    "Rejected",
  );
  assert.equal(
    (
      await db.query("SELECT status FROM seller_orders WHERE id=?", [
        order.subs[0].id,
      ])
    )[0].status,
    "Processing",
  );
  assert.equal(
    (await db.query("SELECT stock FROM products WHERE id='product-a'"))[0]
      .stock,
    before,
  );
});

test("automatic cancellation and its case record commit together", async () => {
  const order = await makeOrder("Confirmed", "Pending");
  await db.query(
    "INSERT INTO users(id,name,email,password_hash,role,created_at,email_verified) VALUES('rollback-buyer','Rollback buyer','rollback-buyer@example.test','hash','buyer',?,1)",
    [new Date().toISOString()],
  );
  await db.query("UPDATE orders SET user_id='rollback-buyer' WHERE id=?", [
    order.id,
  ]);
  const before = (
    await db.query("SELECT stock FROM products WHERE id='product-a'")
  )[0].stock;
  const failingDb = {
    ...db,
    async batch(statements) {
      const isCaseWrite = statements.some((statement) =>
        statement.sql.startsWith("INSERT INTO cancellation_requests"),
      );
      return db.batch(
        isCaseWrite
          ? [
              ...statements,
              {
                sql: "INSERT INTO transaction_guards(id,valid) VALUES(?,0)",
                params: [crypto.randomUUID()],
              },
            ]
          : statements,
      );
    },
  };
  const result = await call(
    `/api/orders/${order.id}/cancellation`,
    "rollback-buyer",
    {
      method: "POST",
      database: failingDb,
      data: {
        suborderId: order.subs[0].id,
        reason: "A failed case save must not cancel or restock.",
      },
    },
  );
  assert.equal(result.status, 409);
  assert.equal(
    (
      await db.query("SELECT status FROM seller_orders WHERE id=?", [
        order.subs[0].id,
      ])
    )[0].status,
    "Confirmed",
  );
  assert.equal(
    (await db.query("SELECT stock FROM products WHERE id='product-a'"))[0]
      .stock,
    before,
  );
  assert.equal(
    (
      await db.query(
        "SELECT id FROM cancellation_requests WHERE suborder_id=?",
        [order.subs[0].id],
      )
    ).length,
    0,
  );
});

test("a stale processed cancellation request cannot be inserted after an administrator cancels", async () => {
  const order = await makeOrder("Processing", "Paid");
  await db.query(
    "INSERT INTO users(id,name,email,password_hash,role,created_at,email_verified) VALUES('stale-buyer','Stale buyer','stale-buyer@example.test','hash','buyer',?,1)",
    [new Date().toISOString()],
  );
  await db.query("UPDATE orders SET user_id='stale-buyer' WHERE id=?", [
    order.id,
  ]);
  let cancelled = false;
  const racingDb = {
    ...db,
    async batch(statements) {
      if (
        !cancelled &&
        statements.some((statement) =>
          statement.sql.startsWith("INSERT INTO cancellation_requests"),
        )
      ) {
        cancelled = true;
        const admin = (
          await db.query("SELECT * FROM users WHERE id='admin'")
        )[0];
        const suborder = (
          await getSellerOrders(db, { id: order.subs[0].id })
        )[0];
        await changeSellerOrderStatus(db, admin, suborder, "Cancelled", {
          note: "Administrator reviewed and cancelled before the request was saved.",
          override: true,
        });
      }
      return db.batch(statements);
    },
  };
  const result = await call(
    `/api/orders/${order.id}/cancellation`,
    "stale-buyer",
    {
      method: "POST",
      database: racingDb,
      data: {
        suborderId: order.subs[0].id,
        reason:
          "A stale buyer form cannot create an open case for a cancelled order.",
      },
    },
  );
  assert.equal(result.status, 409);
  assert.equal(
    (
      await db.query("SELECT status FROM seller_orders WHERE id=?", [
        order.subs[0].id,
      ])
    )[0].status,
    "Cancelled",
  );
  assert.equal(
    (
      await db.query(
        "SELECT id FROM cancellation_requests WHERE suborder_id=?",
        [order.subs[0].id],
      )
    ).length,
    0,
  );
});
