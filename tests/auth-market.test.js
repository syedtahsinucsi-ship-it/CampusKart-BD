import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createLocalDb } from "../backend/database.js";
import { seedDatabase } from "../backend/seed.js";
import { createApi } from "../backend/api.js";
import { authConfiguration } from "../backend/config.js";
import { createOrderEmailDispatcher } from "../backend/order-email.js";
const secret = "focused-auth-test-secret-more-than-32-characters";
let db,
  api,
  messages = [];
const payload = (email, classification = "student") => ({
  name: "University student",
  email,
  password: "CampusTest123!",
  classification,
  consent: true,
});
async function request(path, body, cookie, use = api) {
  const response = await use(
    new Request(`https://market.test/api${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
  );
  return {
    status: response.status,
    body: await response.json(),
    cookie: response.headers.get("set-cookie")?.split(";")[0],
  };
}
const tokenFrom = (message, key) =>
  new URL(message.text.match(/https:\/\/\S+/)[0]).searchParams.get(key);
before(async () => {
  db = await createLocalDb({ memory: true });
  await seedDatabase(db);
  api = createApi({
    db,
    secret,
    mode: "demo",
    authConfig: {
      appUrl: "https://market.test",
      demoSendEmail: true,
      staffDomains: ["official-staff.test"],
    },
    sendMail: async (message) => {
      messages.push(message);
      return { accepted: [message.to], messageId: "auth-test-mail" };
    },
  });
});
after(async () => db.close());

test("university registration rejects public, suffix and unconfigured staff domains", async () => {
  assert.equal(
    (await request("/auth/register", payload("person@gmail.com"))).status,
    403,
  );
  assert.equal(
    (
      await request(
        "/auth/register",
        payload("person@ucsiuniversity.edu.my.evil.test"),
      )
    ).status,
    403,
  );
  const closed = createApi({
    db,
    secret,
    authConfig: { staffDomains: [] },
    sendMail: async (message) => ({ accepted: [message.to] }),
  });
  assert.equal(
    (
      await request(
        "/auth/register",
        payload("person@official-staff.test", "staff"),
        null,
        closed,
      )
    ).status,
    403,
  );
  assert.equal(messages.length, 0);
});
test("registration sends expiring hashed verification token, grants no role before ownership proof", async () => {
  const result = await request("/auth/register", {
    ...payload("1702500111@ucsiuniversity.edu.my"),
    role: "admin",
    sellerStatus: "approved",
  });
  assert.equal(result.status, 201);
  assert.equal(result.cookie, undefined);
  assert.equal(result.body.verificationRequired, true);
  const token = tokenFrom(messages.at(-1), "verify");
  const stored = (
    await db.query(
      "SELECT * FROM email_verification_tokens WHERE user_id=(SELECT id FROM users WHERE email=?)",
      ["1702500111@ucsiuniversity.edu.my"],
    )
  )[0];
  assert.notEqual(stored.token_hash, token);
  assert.equal(stored.token_hash.length, 64);
  assert.ok(stored.expires_at > new Date().toISOString());
  assert.equal(
    (await request("/auth/login", payload("1702500111@ucsiuniversity.edu.my")))
      .status,
    403,
  );
  assert.equal((await request("/orders")).status, 401);
  const attempts = await Promise.all([
    request("/auth/verify-email", { token }),
    request("/auth/verify-email", { token }),
  ]);
  assert.equal(attempts.filter((result) => result.status === 200).length, 1);
  const signed = await request(
    "/auth/login",
    payload("1702500111@ucsiuniversity.edu.my"),
  );
  assert.equal(signed.status, 200);
  assert.equal(signed.body.user.role, "buyer");
  assert.equal(signed.body.user.sellerStatus, "not_applied");
  assert.equal(signed.body.user.membershipStatus, "pending");
  assert.equal((await request("/cart", undefined, signed.cookie)).status, 403);
  assert.equal(
    (await request("/account/membership", undefined, signed.cookie)).body
      .membershipStatus,
    "pending",
  );
  assert.equal(
    (await request("/admin/overview", undefined, signed.cookie)).status,
    403,
  );
  assert.equal(
    (
      await request(
        "/auth/register",
        payload("1702500111@ucsiuniversity.edu.my"),
      )
    ).status,
    409,
  );
});
test("configured staff can register but are buyers until seller approval", async () => {
  assert.equal(
    (
      await request(
        "/auth/register",
        payload("teacher@official-staff.test", "staff"),
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await request("/auth/verify-email", {
        token: tokenFrom(messages.at(-1), "verify"),
      })
    ).status,
    200,
  );
  const signed = await request(
    "/auth/login",
    payload("teacher@official-staff.test"),
  );
  assert.equal(signed.body.user.role, "buyer");
  assert.equal(signed.body.user.classification, "staff");
  assert.equal(
    (
      await request(
        "/auth/register-seller",
        payload("teacher2@official-staff.test", "staff"),
      )
    ).status,
    403,
  );
});
test("missing or failed SMTP never reports a delivered verification", async () => {
  const unavailable = createApi({
    db,
    secret,
    authConfig: { smtpHost: "", smtpFrom: "" },
  });
  assert.equal(
    (
      await request(
        "/auth/register",
        payload("1702500222@ucsiuniversity.edu.my"),
        null,
        unavailable,
      )
    ).status,
    503,
  );
  assert.equal(
    (
      await db.query(
        "SELECT id FROM users WHERE email='1702500222@ucsiuniversity.edu.my'",
      )
    ).length,
    0,
  );
  assert.equal(
    (
      await request(
        "/auth/forgot-password",
        { email: "1702500111@ucsiuniversity.edu.my" },
        null,
        unavailable,
      )
    ).status,
    503,
  );
  const failed = createApi({
    db,
    secret,
    sendMail: async () => {
      throw new Error("SMTP refused");
    },
  });
  assert.equal(
    (
      await request(
        "/auth/register",
        payload("1702500333@ucsiuniversity.edu.my"),
        null,
        failed,
      )
    ).status,
    503,
  );
  const person = (
    await db.query(
      "SELECT * FROM users WHERE email='1702500333@ucsiuniversity.edu.my'",
    )
  )[0];
  assert.equal(person.email_verified, 0);
  assert.equal(
    (
      await db.query(
        "SELECT * FROM email_verification_tokens WHERE user_id=?",
        [person.id],
      )
    ).length,
    0,
  );
  assert.equal(
    (await request("/auth/resend-verification", { email: person.email }))
      .status,
    200,
  );
  const token = tokenFrom(messages.at(-1), "verify");
  await db.query(
    "UPDATE email_verification_tokens SET expires_at='2000-01-01T00:00:00.000Z' WHERE user_id=?",
    [person.id],
  );
  assert.equal((await request("/auth/verify-email", { token })).status, 400);
});
test("resend requests are limited and password reset revokes old sessions", async () => {
  const email = "1702500111@ucsiuniversity.edu.my";
  for (let n = 0; n < 3; n++)
    assert.equal(
      (await request("/auth/resend-verification", { email })).status,
      200,
    );
  assert.equal(
    (await request("/auth/resend-verification", { email })).status,
    429,
  );
  const old = (await request("/auth/login", payload(email))).cookie;
  assert.equal((await request("/auth/forgot-password", { email })).status, 200);
  const token = tokenFrom(messages.at(-1), "reset");
  assert.equal(
    (
      await request("/auth/reset-password", {
        token,
        password: "ChangedCampus123!",
      })
    ).status,
    200,
  );
  assert.equal((await request("/orders", undefined, old)).status, 401);
  assert.equal(
    (
      await request("/auth/reset-password", {
        token,
        password: "ChangedCampus456!",
      })
    ).status,
    400,
  );
  const login = await request("/auth/login", {
    email,
    password: "ChangedCampus123!",
  });
  assert.equal(login.status, 200);
  assert.equal((await request("/auth/logout", {}, login.cookie)).status, 200);
  assert.equal((await request("/orders", undefined, login.cookie)).status, 401);
});
test("demo seller and administrator are separate identities, production has no demo path", async () => {
  const seller = await request("/auth/demo", { role: "seller" });
  assert.equal(seller.body.user.role, "buyer");
  assert.equal(seller.body.user.sellerStatus, "approved");
  assert.equal(
    (await request("/admin/overview", undefined, seller.cookie)).status,
    403,
  );
  const admin = await request("/auth/demo", { role: "admin" });
  assert.equal(admin.body.user.role, "admin");
  const production = createApi({ db, secret });
  assert.equal(
    (await request("/auth/demo", { role: "admin" }, null, production)).status,
    404,
  );
  assert.equal(
    (
      await request(
        "/auth/login",
        { email: "admin@campuskart.demo", password: "Campus123!" },
        null,
        production,
      )
    ).status,
    403,
  );
});

test("the confirmed UCSI staff domain works when older .env staff settings are empty or absent", () => {
  const previous = process.env.STAFF_EMAIL_DOMAINS;
  try {
    delete process.env.STAFF_EMAIL_DOMAINS;
    assert.deepEqual(authConfiguration().staffDomains, [
      "ucsiuniversity.edu.my",
    ]);
    process.env.STAFF_EMAIL_DOMAINS = "";
    assert.deepEqual(authConfiguration().staffDomains, [
      "ucsiuniversity.edu.my",
    ]);
    process.env.STAFF_EMAIL_DOMAINS = "staff.example.test";
    assert.deepEqual(authConfiguration().staffDomains, ["staff.example.test"]);
  } finally {
    if (previous === undefined) delete process.env.STAFF_EMAIL_DOMAINS;
    else process.env.STAFF_EMAIL_DOMAINS = previous;
  }
});

test("real UCSI staff registration creates an ordinary buyer without pickup or administrator powers", async () => {
  const staffApi = createApi({
    db,
    secret,
    authConfig: {
      appUrl: "https://market.test",
      staffDomains: ["ucsiuniversity.edu.my"],
    },
    sendMail: async (message) => {
      messages.push(message);
      return { accepted: [message.to] };
    },
  });
  const email = "university-colleague@ucsiuniversity.edu.my";
  const registration = await request(
    "/auth/register",
    {
      ...payload(email, "staff"),
      role: "admin",
      sellerStatus: "approved",
      membershipStatus: "approved",
    },
    null,
    staffApi,
  );
  assert.equal(registration.status, 201);
  assert.equal(registration.cookie, undefined);
  assert.equal(
    (
      await request(
        "/auth/verify-email",
        { token: tokenFrom(messages.at(-1), "verify") },
        null,
        staffApi,
      )
    ).status,
    200,
  );
  const signed = await request("/auth/login", payload(email), null, staffApi);
  assert.equal(signed.status, 200);
  assert.equal(signed.body.user.classification, "staff");
  assert.equal(signed.body.user.role, "buyer");
  assert.equal(signed.body.user.sellerStatus, "not_applied");
  assert.equal(signed.body.user.membershipStatus, "pending");
  assert.equal(
    (await request("/cart", undefined, signed.cookie, staffApi)).status,
    403,
  );
  // Stand in for the separate trusted campus review to inspect role isolation.
  await db.query(
    "UPDATE users SET membership_status='approved' WHERE email=?",
    [email],
  );
  assert.equal(
    (await request("/cart", undefined, signed.cookie, staffApi)).status,
    200,
  );
  assert.equal(
    (await request("/pickup/orders", undefined, signed.cookie, staffApi))
      .status,
    403,
  );
  assert.equal(
    (await request("/admin/overview", undefined, signed.cookie, staffApi))
      .status,
    403,
  );
  assert.equal(
    (await request("/seller/products", undefined, signed.cookie, staffApi))
      .status,
    403,
  );
});

test("staff1 and staff2 are local sample identities with ordinary buyer and approved seller access", async () => {
  for (const [email, role, sellerStatus] of [
    ["staff1@ucsiuniversity.edu.my", "universityStaff", "not_applied"],
    ["staff2@ucsiuniversity.edu.my", "staffSeller", "approved"],
  ]) {
    const signed = await request("/auth/login", {
      email,
      password: "Campus123!",
    });
    assert.equal(signed.status, 200);
    assert.match(signed.body.user.id, /^demo-university-staff-/);
    assert.equal(signed.body.user.classification, "staff");
    assert.equal(signed.body.user.role, "buyer");
    assert.equal(signed.body.user.membershipStatus, "approved");
    assert.equal(signed.body.user.sellerStatus, sellerStatus);
    assert.equal(
      (await request("/orders", undefined, signed.cookie)).status,
      200,
    );
    assert.equal(
      (await request("/admin/overview", undefined, signed.cookie)).status,
      403,
    );
    assert.equal(
      (await request("/pickup/orders", undefined, signed.cookie)).status,
      403,
    );
    const shortcut = await request("/auth/demo", { role });
    assert.equal(shortcut.body.user.id, signed.body.user.id);
    assert.equal(
      (await request("/seller/products", undefined, signed.cookie)).status,
      sellerStatus === "approved" ? 200 : 403,
    );
    const normalMode = createApi({ db, secret, mode: "production" });
    assert.equal(
      (
        await request(
          "/auth/login",
          { email, password: "Campus123!" },
          undefined,
          normalMode,
        )
      ).status,
      403,
    );
    assert.equal(
      (await request("/auth/demo", { role }, undefined, normalMode)).status,
      404,
    );
    assert.equal(
      (await request("/cart", undefined, signed.cookie, normalMode)).status,
      401,
    );
  }
  const pickup = await request("/auth/demo", { role: "staff" });
  assert.equal(pickup.status, 503);
});

test("staff sample identities never receive real order or password-reset email despite their university-domain addresses", async () => {
  const before = messages.length;
  assert.equal(
    (
      await request("/auth/forgot-password", {
        email: "staff1@ucsiuniversity.edu.my",
      })
    ).status,
    400,
  );
  assert.equal(messages.length, before);
  const staff = await request("/auth/demo", { role: "universityStaff" });
  const response = await request(
    "/orders",
    {
      items: [{ productId: "notebook", quantity: 1 }],
      fulfillment: "pickup",
      pickupPointId: "main-campus",
      phone: "01700000000",
      paymentMethod: "cod",
      policiesAcknowledged: true,
      idempotencyKey: crypto.randomUUID(),
    },
    staff.cookie,
  );
  assert.equal(response.status, 201);
  const notices = await db.query(
    "SELECT status,attempts FROM email_outbox WHERE order_id=? AND recipient='staff1@ucsiuniversity.edu.my'",
    [response.body.order.id],
  );
  assert.equal(notices.length, 1);
  assert.equal(notices[0].status, "skipped");
  assert.equal(notices[0].attempts, 0);
  let sends = 0;
  const worker = createOrderEmailDispatcher({
    db,
    sendMail: async (message) => {
      sends++;
      return { accepted: [message.to] };
    },
  });
  await worker.dispatchPending();
  await worker.close();
  assert.equal(sends, 0);
});

for (const [sampleId, email, role, otherRole] of [
  [
    "demo-university-staff-buyer",
    "staff1@ucsiuniversity.edu.my",
    "universityStaff",
    "staffSeller",
  ],
  [
    "demo-university-staff-seller",
    "staff2@ucsiuniversity.edu.my",
    "staffSeller",
    "universityStaff",
  ],
])
  test(`demo upgrade preserves a genuine pending account already using ${email}`, async () => {
    const upgradeDb = await createLocalDb({ memory: true });
    try {
      await seedDatabase(upgradeDb);
      // Earlier demo releases had no orders, reviews or listings attached to
      // these aliases. Recreate that state before simulating an occupied alias.
      await upgradeDb.query("UPDATE orders SET user_id='demo-buyer' WHERE user_id=?", [sampleId]);
      await upgradeDb.query("UPDATE reviews SET user_id='demo-buyer' WHERE user_id=?", [sampleId]);
      await upgradeDb.query("UPDATE products SET seller_id='demo-seller' WHERE seller_id=?", [sampleId]);
      await upgradeDb.query("DELETE FROM users WHERE id=?", [sampleId]);
      const id = "user-genuine-staff",
        passwordHash = "existing-password-hash-must-not-change";
      await upgradeDb.query(
        "INSERT INTO users(id,name,email,password_hash,role,classification,email_verified,membership_status,seller_status,phone,created_at) VALUES(?,?,?,?,'buyer','staff',0,'pending','not_applied','01711112222',?)",
        [
          id,
          "Genuine existing staff member",
          email,
          passwordHash,
          new Date().toISOString(),
        ],
      );
      await upgradeDb.query(
        "INSERT INTO addresses(id,user_id,label,address,phone) VALUES('existing-address',?,'Home','An existing saved address','01711112222')",
        [id],
      );
      const before = (
        await upgradeDb.query("SELECT * FROM users WHERE id=?", [id])
      )[0];
      await assert.doesNotReject(seedDatabase(upgradeDb));
      assert.deepEqual(
        (await upgradeDb.query("SELECT * FROM users WHERE id=?", [id]))[0],
        before,
      );
      assert.equal(
        (await upgradeDb.query("SELECT id FROM users WHERE id=?", [sampleId]))
          .length,
        0,
      );
      assert.equal(
        (
          await upgradeDb.query(
            "SELECT address FROM addresses WHERE user_id=?",
            [id],
          )
        )[0].address,
        "An existing saved address",
      );
      const upgradedApi = createApi({ db: upgradeDb, secret, mode: "demo" });
      assert.equal(
        (await request("/auth/demo", { role }, null, upgradedApi)).status,
        503,
      );
      const available = await request(
        "/auth/demo",
        { role: otherRole },
        null,
        upgradedApi,
      );
      assert.equal(available.status, 200);
      assert.equal(available.body.user.classification, "staff");
      assert.equal(available.body.user.role, "buyer");
    } finally {
      await upgradeDb.close();
    }
  });
