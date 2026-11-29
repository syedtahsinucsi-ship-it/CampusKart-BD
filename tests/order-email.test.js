import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { createLocalDb } from "../backend/database.js";
import { seedDatabase } from "../backend/seed.js";
import { createApi } from "../backend/api.js";
import { createMailer } from "../backend/mail.js";
import {
  queueOrderEmail,
  createOrderEmailDispatcher,
  getEmailStatus,
} from "../backend/order-email.js";
const secret = "order-email-tests-private-secret-longer-than-32-characters";
const config = { appUrl: "https://market.example", smtpHost: "", smtpFrom: "" };
let db, api, buyer, seller, admin, firstOrder;
async function call(path, { method = "GET", body, cookie } = {}) {
  const response = await api(
    new Request(`https://market.example/api${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
  );
  return {
    status: response.status,
    data: await response.json(),
    cookie: response.headers.get("set-cookie")?.split(";")[0],
  };
}
const checkoutBody = (multiple = false, key = crypto.randomUUID()) => ({
  items: [
    { productId: "notebook", quantity: 1 },
    ...(multiple ? [{ productId: "backpack", quantity: 1 }] : []),
  ],
  policiesAcknowledged: true,
  fulfillment: "pickup",
  pickupPointId: "main-campus",
  phone: "01700000000",
  paymentMethod: "cod",
  idempotencyKey: key,
});
async function place(multiple = false) {
  const result = await call("/orders", {
    method: "POST",
    cookie: buyer,
    body: checkoutBody(multiple),
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data.order;
}
async function records(orderId) {
  return db.query(
    "SELECT * FROM email_outbox WHERE order_id=? ORDER BY event,recipient",
    [orderId],
  );
}
before(async () => {
  db = await createLocalDb({ memory: true });
  await seedDatabase(db);
  const hash = await bcrypt.hash("MailTest123!", 4);
  for (const [id, email, role, sellerStatus] of [
    ["mail-buyer", "1702500801@ucsiuniversity.edu.my", "buyer", "not_applied"],
    ["mail-seller-a", "1702500802@ucsiuniversity.edu.my", "buyer", "approved"],
    ["mail-seller-b", "1702500803@ucsiuniversity.edu.my", "buyer", "approved"],
    ["mail-admin", "1702500804@ucsiuniversity.edu.my", "admin", "not_applied"],
  ])
    await db.query(
      "INSERT INTO users(id,name,email,password_hash,role,classification,email_verified,membership_status,seller_status,created_at) VALUES(?,?,?,?,?,'student',1,'approved',?,?)",
      [id, id, email, hash, role, sellerStatus, new Date().toISOString()],
    );
  await db.query(
    "UPDATE products SET seller_id='mail-seller-a' WHERE id='notebook'",
  );
  await db.query(
    "UPDATE products SET seller_id='mail-seller-b' WHERE id='backpack'",
  );
  api = createApi({ db, secret, authConfig: config });
  buyer = (
    await call("/auth/login", {
      method: "POST",
      body: {
        email: "1702500801@ucsiuniversity.edu.my",
        password: "MailTest123!",
      },
    })
  ).cookie;
  seller = (
    await call("/auth/login", {
      method: "POST",
      body: {
        email: "1702500802@ucsiuniversity.edu.my",
        password: "MailTest123!",
      },
    })
  ).cookie;
  admin = (
    await call("/auth/login", {
      method: "POST",
      body: {
        email: "1702500804@ucsiuniversity.edu.my",
        password: "MailTest123!",
      },
    })
  ).cookie;
});
after(async () => db.close());

test("checkout durably queues one buyer confirmation and isolated seller emails, including on idempotent replay", async () => {
  const body = checkoutBody(true);
  const result = await call("/orders", { method: "POST", cookie: buyer, body });
  assert.equal(result.status, 201);
  firstOrder = result.data.order;
  const repeated = await call("/orders", {
    method: "POST",
    cookie: buyer,
    body,
  });
  assert.equal(repeated.status, 201);
  assert.equal(repeated.data.order.id, firstOrder.id);
  const rows = await records(firstOrder.id);
  assert.equal(rows.length, 3);
  assert.ok(
    rows.every((row) => row.status === "pending" && row.attempts === 0),
  );
  const buyerMail = rows.find((row) => row.event === "confirmation");
  assert.equal(buyerMail.recipient, "1702500801@ucsiuniversity.edu.my");
  assert.match(buyerMail.body, /notebook/i);
  assert.match(buyerMail.body, /backpack/i);
  assert.match(
    buyerMail.body,
    /UCSI Bangladesh Campus, 26 Kamal Ataturk Avenue, 1213, Dhaka Bangladesh\./,
  );
  const sellerMail = rows.find(
    (row) => row.recipient === "1702500802@ucsiuniversity.edu.my",
  );
  assert.match(sellerMail.body, /notebook/i);
  assert.doesNotMatch(sellerMail.body, /backpack/i);
  assert.doesNotMatch(sellerMail.body, /Pickup code:/);
});
test("concurrent email workers claim each queued message once and record SMTP acceptance honestly", async () => {
  const messages = [];
  const sendMail = async (message) => {
    messages.push(message);
    return { accepted: [message.to], messageId: message.messageId };
  };
  const one = createOrderEmailDispatcher({ db, config, sendMail }),
    two = createOrderEmailDispatcher({ db, config, sendMail });
  await Promise.all([one.dispatchPending(), two.dispatchPending()]);
  assert.equal(messages.length, 3);
  assert.equal(new Set(messages.map((message) => message.messageId)).size, 3);
  assert.ok(
    (await records(firstOrder.id)).every(
      (row) =>
        row.status === "accepted" && row.attempts === 1 && row.accepted_at,
    ),
  );
  await one.dispatchPending();
  assert.equal(messages.length, 3);
  const diagnostic = await getEmailStatus(db, { config, sendMail });
  assert.equal(diagnostic.summary.accepted, 3);
  assert.match(diagnostic.message, /not proof.*inbox/i);
  await one.close();
  await two.close();
});
test("seller updates queue a buyer ready-for-pickup email with only that seller's pickup code", async () => {
  const order = await place(true),
    sale = order.sellerOrders.find((row) => row.sellerId === "mail-seller-a");
  for (const status of ["Processing", "Ready for Pickup"]) {
    const result = await call(`/seller/orders/${sale.id}/status`, {
      method: "PATCH",
      cookie: seller,
      body: { status },
    });
    assert.equal(result.status, 200, JSON.stringify(result.data));
  }
  const rows = await records(order.id),
    ready = rows.find(
      (row) =>
        row.event === "status" && row.subject.includes("Ready for pickup"),
    );
  assert.ok(ready);
  assert.equal(ready.recipient, "1702500801@ucsiuniversity.edu.my");
  assert.match(ready.body, new RegExp(sale.pickupCode));
  assert.doesNotMatch(ready.body, /backpack/i);
  const count = rows.length;
  await queueOrderEmail(db, {
    orderId: order.id,
    sellerOrderId: sale.id,
    event: "status",
    config,
  });
  assert.equal((await records(order.id)).length, count);
  const worker = createOrderEmailDispatcher({
    db,
    config,
    sendMail: async (message) => ({ accepted: [message.to] }),
  });
  await worker.dispatchPending();
  await worker.close();
});
test("missing SMTP preserves the order and queued messages without claiming or counting a delivery attempt", async () => {
  const order = await place();
  const worker = createOrderEmailDispatcher({ db, config });
  const result = await worker.dispatchPending();
  assert.equal(result.configured, false);
  assert.ok(
    (await records(order.id)).every(
      (row) =>
        row.status === "pending" &&
        row.attempts === 0 &&
        /not configured/i.test(row.last_error),
    ),
  );
  assert.equal(
    (await call(`/orders/${order.id}`, { cookie: buyer })).status,
    200,
  );
  await worker.close();
});
test("SMTP failure has bounded exponential retries and never changes an order to a delivery success", async () => {
  let now = new Date(Date.now() + 2000),
    calls = 0;
  const worker = createOrderEmailDispatcher({
    db,
    config,
    maxAttempts: 2,
    clock: () => now,
    sendMail: async () => {
      calls++;
      throw new Error("private SMTP password must never be recorded");
    },
  });
  await worker.dispatchPending();
  const first = calls;
  assert.equal(first, 2);
  await worker.dispatchPending();
  assert.equal(calls, first);
  now = new Date(now.getTime() + 31000);
  await worker.dispatchPending();
  assert.equal(calls, first * 2);
  now = new Date(now.getTime() + 3600000);
  await worker.dispatchPending();
  assert.equal(calls, first * 2);
  const failed = await db.query(
    "SELECT * FROM email_outbox WHERE status='failed'",
  );
  assert.equal(failed.length, 2);
  assert.ok(
    failed.every(
      (row) =>
        row.attempts === 2 &&
        row.accepted_at === "" &&
        /limit reached/i.test(row.last_error) &&
        !row.last_error.includes("password"),
    ),
  );
  await worker.close();
});
test("an injected or real SMTP response must accept the actual recipient before success is recorded", async () => {
  for (const response of [
    undefined,
    { accepted: [] },
    { accepted: ["someone-else@ucsiuniversity.edu.my"] },
  ]) {
    const mailer = createMailer(config, async () => response);
    await assert.rejects(
      mailer.send({
        to: "1702500801@ucsiuniversity.edu.my",
        subject: "Test",
        text: "Test",
      }),
      /No delivery is confirmed/,
    );
  }
});
test("fictional demo recipients are recorded as skipped and never sent to a real SMTP transport", async () => {
  const demo = createApi({ db, secret, mode: "demo", authConfig: config });
  const signed = await demo(
    new Request("https://market.example/api/auth/demo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role: "buyer" }),
    }),
  );
  const cookie = signed.headers.get("set-cookie").split(";")[0];
  const response = await demo(
    new Request("https://market.example/api/orders", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        ...checkoutBody(),
        items: [{ productId: "pen-set", quantity: 1 }],
      }),
    }),
  );
  const data = await response.json();
  assert.equal(response.status, 201);
  const rows = await records(data.order.id);
  assert.equal(rows.length, 2);
  assert.ok(
    rows.every((row) => row.status === "skipped" && row.attempts === 0),
  );
  let sends = 0;
  const worker = createOrderEmailDispatcher({
    db,
    config,
    sendMail: async (message) => {
      sends++;
      return { accepted: [message.to] };
    },
  });
  await worker.dispatchPending();
  assert.equal(sends, 0);
  await worker.close();
});
test("cancellation decisions notify the responsible buyer and seller without resending on repeated requests", async () => {
  const order = await place(),
    sale = order.sellerOrders[0];
  const body = {
    suborderId: sale.id,
    reason: "The buyer no longer needs these items before processing.",
  };
  const result = await call(`/orders/${order.id}/cancellation`, {
    method: "POST",
    cookie: buyer,
    body,
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.cancellation.status, "Approved");
  const messages = (await records(order.id)).filter(
    (row) => row.event === "cancellation_requested",
  );
  assert.equal(messages.length, 2);
  assert.ok(
    messages.every(
      (row) =>
        row.body.includes("Decision/status: Approved") &&
        row.body.includes(body.reason),
    ),
  );
  await call(`/orders/${order.id}/cancellation`, {
    method: "POST",
    cookie: buyer,
    body,
  });
  assert.equal(
    (await records(order.id)).filter(
      (row) => row.event === "cancellation_requested",
    ).length,
    2,
  );
});
test("email diagnostics and bounded manual retry are administrator-only, and accepted messages cannot be resent", async () => {
  assert.equal(
    (await call("/admin/email-status", { cookie: buyer })).status,
    403,
  );
  const diagnostic = await call("/admin/email-status", { cookie: admin });
  assert.equal(diagnostic.status, 200);
  assert.equal(diagnostic.data.configured, false);
  assert.ok(diagnostic.data.summary.skipped >= 2);
  const failed = (
    await db.query("SELECT id FROM email_outbox WHERE status='failed' LIMIT 1")
  )[0];
  assert.equal(
    (
      await call("/admin/email-status/retry", {
        method: "POST",
        cookie: buyer,
        body: { id: failed.id },
      })
    ).status,
    403,
  );
  const retry = await call("/admin/email-status/retry", {
    method: "POST",
    cookie: admin,
    body: { id: failed.id },
  });
  assert.equal(retry.status, 200);
  assert.match(retry.data.message, /not yet been confirmed/);
  const accepted = (
    await db.query(
      "SELECT id FROM email_outbox WHERE status='accepted' LIMIT 1",
    )
  )[0];
  assert.equal(
    (
      await call("/admin/email-status/retry", {
        method: "POST",
        cookie: admin,
        body: { id: accepted.id },
      })
    ).status,
    409,
  );
});
