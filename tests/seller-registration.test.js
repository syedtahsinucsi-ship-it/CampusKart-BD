// Regression: the old register-seller endpoint must never create an administrator.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createLocalDb } from "../backend/database.js";
import { seedDatabase } from "../backend/seed.js";
import { createApi } from "../backend/api.js";
let db;
const secret = "seller-registration-regression-secret-more-than-32-characters";
before(async () => {
  db = await createLocalDb({ memory: true });
  await seedDatabase(db);
});
after(async () => {
  await db.close();
});
async function call(api, path, body, cookie) {
  const r = await api(
    new Request("https://campuskart.test/api" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  return {
    status: r.status,
    data: await r.json(),
    cookie: r.headers.get("set-cookie")?.split(";")[0],
  };
}
for (const mode of ["demo", "production"])
  test(`${mode}: obsolete seller signup denies invitation and role escalation`, async () => {
    const api = createApi({
      db,
      secret,
      mode,
      sellerInviteCode: "previous-invitation-with-at-least-32-characters",
    });
    const result = await call(api, "/auth/register-seller", {
      name: "External vendor",
      email: "external@example.test",
      password: "Campus123!",
      consent: true,
      role: "admin",
      invitationCode: "previous-invitation-with-at-least-32-characters",
    });
    assert.equal(result.status, 403);
    assert.equal(result.cookie, undefined);
    assert.equal(
      (
        await db.query("SELECT id FROM users WHERE email=?", [
          "external@example.test",
        ])
      ).length,
      0,
    );
  });
test("approved demo seller is a unified buyer account without administrator authority", async () => {
  const api = createApi({ db, secret, mode: "demo" });
  const seller = await call(api, "/auth/demo", { role: "seller" });
  assert.equal(seller.status, 200);
  assert.equal(seller.data.user.role, "buyer");
  assert.equal(seller.data.user.sellerStatus, "approved");
  assert.equal(
    (await call(api, "/admin/overview", undefined, seller.cookie)).status,
    403,
  );
  assert.equal(
    (await call(api, "/seller/products", undefined, seller.cookie)).status,
    200,
  );
  assert.equal(
    (await call(api, "/orders", undefined, seller.cookie)).status,
    200,
  );
});
test("production rejects demo administrator login", async () => {
  const api = createApi({ db, secret, mode: "production" });
  const result = await call(api, "/auth/demo", { role: "admin" });
  assert.equal(result.status, 404);
  assert.equal(result.cookie, undefined);
});
test("public domains remain rejected even when a privileged role is requested", async () => {
  const api = createApi({ db, secret, mode: "demo" });
  const result = await call(api, "/auth/register", {
    name: "Escalation attempt",
    email: "attack@gmail.com",
    password: "Campus123!",
    classification: "student",
    consent: true,
    role: "admin",
    sellerStatus: "approved",
  });
  assert.equal(result.status, 403);
  assert.equal(result.cookie, undefined);
  assert.equal(
    (await db.query("SELECT id FROM users WHERE email=?", ["attack@gmail.com"]))
      .length,
    0,
  );
});
