import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createLocalDb } from "../backend/database.js";
import { seedDatabase } from "../backend/seed.js";
import { createApi } from "../backend/api.js";
import { migrateDatabase } from "../backend/migrations.js";
import { getOrders, getProducts } from "../backend/services.js";

let db, api, buyer, seller, admin;
const secret = "two-delivery-options-test-secret-more-than-32-characters";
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
  return {
    status: response.status,
    data: await response.json(),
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
  items: [{ productId: "notebook", quantity: 1 }],
  ...extra,
});
before(async () => {
  db = await createLocalDb({ memory: true });
  await seedDatabase(db);
  api = createApi({ db, secret, mode: "demo" });
  for (const [role, set] of [
    ["buyer", (cookie) => (buyer = cookie)],
    ["seller", (cookie) => (seller = cookie)],
    ["admin", (cookie) => (admin = cookie)],
  ])
    set((await call("/auth/demo", { method: "POST", body: { role } })).cookie);
});
after(async () => db.close());

test("public pickup choices expose only Main Campus even when another active location exists", async () => {
  await db.query(
    "INSERT INTO pickup_points(id,name,address,instructions,hours) VALUES('library-hub','Old library desk','A historical address','Historical instructions','Old hours')",
  );
  const publicList = await call("/pickup-points");
  assert.equal(publicList.status, 200);
  assert.deepEqual(
    publicList.data.pickupPoints.map((point) => point.id),
    ["main-campus"],
  );
  const bootstrap = await call("/bootstrap");
  assert.deepEqual(
    bootstrap.data.pickupPoints.map((point) => point.id),
    ["main-campus"],
  );
  const create = await call("/admin/pickup-points", {
    method: "POST",
    cookie: admin,
    body: {
      name: "Another desk",
      address: "Another location",
      instructions: "Collect here",
      hours: "Any time",
    },
  });
  assert.equal(create.status, 409);
  const edit = await call("/admin/pickup-points/main-campus", {
    method: "PATCH",
    cookie: admin,
    body: {
      name: "Another name",
      address: "Another address",
      instructions: "Confirm the collection time with your seller.",
      hours: "By arrangement",
    },
  });
  assert.equal(edit.status, 200);
  assert.equal(edit.data.pickupPoints[0].name, "Main Campus pickup");
  assert.match(edit.data.pickupPoints[0].address, /UCSI Bangladesh Campus/);
});

test("new checkout rejects retired handover and non-main collection points without reserving stock", async () => {
  const before = {
    orders: (await db.query("SELECT id FROM orders")).length,
    inventory: (await db.query("SELECT id FROM inventory_transactions")).length,
    stock: (await db.query("SELECT stock FROM products WHERE id='notebook'"))[0]
      .stock,
  };
  for (const options of [
    { fulfillment: "handover" },
    { pickupPointId: "library-hub" },
    { fulfillmentBySeller: { "demo-seller": { fulfillment: "handover" } } },
    {
      fulfillmentBySeller: {
        "demo-seller": { fulfillment: "pickup", pickupPointId: "library-hub" },
      },
    },
  ]) {
    const result = await call("/orders", {
      method: "POST",
      cookie: buyer,
      body: orderBody(options),
    });
    assert.equal(result.status, 400, JSON.stringify(result.data));
  }
  assert.equal((await db.query("SELECT id FROM orders")).length, before.orders);
  assert.equal(
    (await db.query("SELECT id FROM inventory_transactions")).length,
    before.inventory,
  );
  assert.equal(
    (await db.query("SELECT stock FROM products WHERE id='notebook'"))[0].stock,
    before.stock,
  );
});

test("Main Campus pickup is free and home delivery requires an address with the server-calculated fee", async () => {
  const pickup = await call("/orders", {
    method: "POST",
    cookie: buyer,
    body: orderBody({ pickupPointId: undefined }),
  });
  assert.equal(pickup.status, 201, JSON.stringify(pickup.data));
  assert.equal(pickup.data.order.sellerOrders[0].pickupPointId, "main-campus");
  assert.equal(pickup.data.order.deliveryFee, 0);
  const missingAddress = await call("/orders", {
    method: "POST",
    cookie: buyer,
    body: orderBody({ fulfillment: "delivery" }),
  });
  assert.equal(missingAddress.status, 400);
  const delivery = await call("/orders", {
    method: "POST",
    cookie: buyer,
    body: orderBody({
      fulfillment: "delivery",
      address: "House 12, Road 5, Dhaka Bangladesh",
      deliveryFee: 0,
      total: 1,
    }),
  });
  assert.equal(delivery.status, 201, JSON.stringify(delivery.data));
  assert.equal(delivery.data.order.sellerOrders[0].fulfillment, "delivery");
  assert.equal(delivery.data.order.sellerOrders[0].pickupPointId, null);
  assert.equal(delivery.data.order.deliveryFee, 60);
  assert.equal(delivery.data.order.total, delivery.data.order.subtotal + 60);
});

test("seller and administrator listing writes validate and persist only the two supported methods", async () => {
  const product = {
    name: "Delivery options book",
    description: "A useful book for this fulfilment test.",
    categoryId: "study",
    price: 250,
    stock: 3,
    image: "/images/notebook.svg",
    sellerId: "demo-seller",
  };
  for (const [path, cookie] of [
    ["/seller/products", seller],
    ["/admin/products", admin],
  ]) {
    const invalid = await call(path, {
      method: "POST",
      cookie,
      body: { ...product, fulfillmentOptions: ["pickup", "handover"] },
    });
    assert.equal(invalid.status, 400, JSON.stringify(invalid.data));
    const created = await call(path, { method: "POST", cookie, body: product });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.deepEqual(created.data.product.fulfillmentOptions, [
      "pickup",
      "delivery",
    ]);
    const updated = await call(path + "/" + created.data.product.id, {
      method: "PATCH",
      cookie,
      body: { fulfillmentOptions: ["delivery"] },
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.data));
    assert.deepEqual(updated.data.product.fulfillmentOptions, ["delivery"]);
    const rejected = await call(path + "/" + created.data.product.id, {
      method: "PATCH",
      cookie,
      body: { fulfillmentOptions: ["handover"] },
    });
    assert.equal(rejected.status, 400);
    assert.equal(
      (
        await db.query("SELECT fulfillment_options FROM products WHERE id=?", [
          created.data.product.id,
        ])
      )[0].fulfillment_options,
      '["delivery"]',
    );
  }
});

test("delivery migration preserves genuine seller choices and all historical order records", async () => {
  const upgradeDb = await createLocalDb({ memory: true });
  try {
    await seedDatabase(upgradeDb);
    await upgradeDb.query(
      "INSERT INTO users(id,name,email,password_hash,role,classification,email_verified,seller_status,membership_status,created_at) VALUES('real-seller','Existing seller','existing@ucsiuniversity.edu.my','existing-hash','buyer','student',1,'approved','approved','2026-01-01')",
    );
    await upgradeDb.query(
      "INSERT INTO pickup_points(id,name,address,instructions,hours) VALUES('library-hub','Historical library pickup','Original library address','Original instructions','Original hours')",
    );
    for (const [id, owner, options] of [
      ["notebook", "demo-seller", ["pickup", "handover"]],
      ["pen-set", "demo-seller", ["pickup"]],
      ["backpack", "real-seller", ["pickup", "handover"]],
      ["bottle", "real-seller", ["handover"]],
      ["calculator", "real-seller", ["delivery"]],
    ])
      await upgradeDb.query(
        "UPDATE products SET seller_id=?,fulfillment_options=? WHERE id=?",
        [owner, JSON.stringify(options), id],
      );
    const id = (
      await upgradeDb.query(
        "SELECT id FROM seller_orders WHERE order_id='CK-S1001' LIMIT 1",
      )
    )[0].id;
    await upgradeDb.query(
      "UPDATE orders SET pickup_point_id='library-hub' WHERE id='CK-S1001'",
    );
    await upgradeDb.query(
      "UPDATE seller_orders SET fulfillment='pickup',pickup_point_id='library-hub' WHERE id=?",
      [id],
    );
    const handoverId = (
      await upgradeDb.query(
        "SELECT id FROM seller_orders WHERE order_id='CK-S1002' LIMIT 1",
      )
    )[0].id;
    await upgradeDb.query(
      "UPDATE seller_orders SET fulfillment='handover',pickup_point_id=NULL,address='Old agreed handover location' WHERE id=?",
      [handoverId],
    );
    const before = {
      parent: (
        await upgradeDb.query("SELECT * FROM orders WHERE id='CK-S1001'")
      )[0],
      child: (
        await upgradeDb.query("SELECT * FROM seller_orders WHERE id=?", [id])
      )[0],
      handover: (
        await upgradeDb.query("SELECT * FROM seller_orders WHERE id=?", [
          handoverId,
        ])
      )[0],
      history: await upgradeDb.query(
        "SELECT * FROM order_status_history WHERE order_id='CK-S1001' ORDER BY id",
      ),
    };
    await upgradeDb.query(
      "DELETE FROM schema_migrations WHERE version='2026-11-two-delivery-options-v9'",
    );
    await migrateDatabase(upgradeDb);
    await migrateDatabase(upgradeDb);
    for (const [productId, expected] of [
      ["notebook", ["pickup", "delivery"]],
      ["pen-set", ["pickup"]],
      ["backpack", ["pickup"]],
      ["bottle", ["pickup"]],
      ["calculator", ["delivery"]],
    ])
      assert.deepEqual(
        JSON.parse(
          (
            await upgradeDb.query(
              "SELECT fulfillment_options FROM products WHERE id=?",
              [productId],
            )
          )[0].fulfillment_options,
        ),
        expected,
      );
    assert.deepEqual(
      (await upgradeDb.query("SELECT * FROM orders WHERE id='CK-S1001'"))[0],
      before.parent,
    );
    assert.deepEqual(
      (
        await upgradeDb.query("SELECT * FROM seller_orders WHERE id=?", [id])
      )[0],
      before.child,
    );
    assert.deepEqual(
      (
        await upgradeDb.query("SELECT * FROM seller_orders WHERE id=?", [
          handoverId,
        ])
      )[0],
      before.handover,
    );
    assert.deepEqual(
      await upgradeDb.query(
        "SELECT * FROM order_status_history WHERE order_id='CK-S1001' ORDER BY id",
      ),
      before.history,
    );
    const order = (await getOrders(upgradeDb, { id: "CK-S1001" }))[0];
    assert.equal(order.pickupPoint.name, "Historical library pickup");
    assert.equal(order.pickupPoint.address, "Original library address");
    const library = order.sellerOrders.find((part) => part.id === id);
    assert.equal(library.fulfillment, "pickup");
    assert.equal(library.originalFulfillment, "pickup");
    assert.deepEqual(library.pickupPoint, {
      id: "library-hub",
      name: "Historical library pickup",
      address: "Original library address",
      instructions: "Original instructions",
      hours: "Original hours",
      active: false,
    });
    const handover = (
      await getOrders(upgradeDb, { id: "CK-S1002" })
    )[0].sellerOrders.find((part) => part.id === handoverId);
    assert.equal(handover.fulfillment, "pickup");
    assert.equal(handover.originalFulfillment, "handover");
    assert.equal(handover.address, "Old agreed handover location");
    assert.equal(handover.pickupPoint, null);
    assert.equal(
      (
        await upgradeDb.query(
          "SELECT active FROM pickup_points WHERE id='library-hub'",
        )
      )[0].active,
      0,
    );
    assert.ok(
      (await getProducts(upgradeDb, { includeInactive: true })).every(
        (product) =>
          product.fulfillmentOptions.every((option) =>
            ["pickup", "delivery"].includes(option),
          ),
      ),
    );
  } finally {
    await upgradeDb.close();
  }
});
