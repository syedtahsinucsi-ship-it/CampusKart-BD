import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { schemaStatements } from "../backend/schema.js";
import { migrateDatabase } from "../backend/migrations.js";
import { createLocalDb } from "../backend/database.js";
import { seedDatabase } from "../backend/seed.js";

test("additive marketplace migration preserves legacy accounts, catalogue and price snapshots and is repeatable", async () => {
  const engine = new PGlite();
  await engine.waitReady;
  const db = {
    query: async (sql, params = []) => {
      let i = 0;
      return (
        await engine.query(
          sql.replace(/\?/g, () => `$${++i}`),
          params,
        )
      ).rows;
    },
    batch: async (statements) =>
      engine.transaction(async (tx) => {
        for (const { sql, params = [] } of statements) {
          let i = 0;
          await tx.query(
            sql.replace(/\?/g, () => `$${++i}`),
            params,
          );
        }
      }),
  };
  try {
    await db.batch(schemaStatements.map((sql) => ({ sql })));
    await db.query(
      "INSERT INTO users(id,name,email,password_hash,role,created_at) VALUES('legacy-seller','Legacy seller','old@example.test','hash','admin','2026-01-01')",
    );
    await db.query("INSERT INTO categories(id,name) VALUES('study','Study')");
    await db.query(
      "INSERT INTO products(id,name,description,category_id,price,original_price,stock,image,created_at) VALUES('old-book','Old book','Original listing','study',450,500,4,'/images/notebook.svg','2026-01-01')",
    );
    await migrateDatabase(db);
    const applied = (await db.query("SELECT * FROM schema_migrations")).length;
    await migrateDatabase(db);
    const [u] = await db.query("SELECT * FROM users WHERE id='legacy-seller'");
    assert.equal(u.name, "Legacy seller");
    assert.equal(u.password_hash, "hash");
    assert.equal(
      u.role,
      "buyer",
      "legacy store sellers must lose implicit administrator authority",
    );
    assert.equal(
      u.email_verified,
      0,
      "a legacy account must verify email before protected access",
    );
    const [p] = await db.query("SELECT * FROM products WHERE id='old-book'");
    assert.equal(p.price, 450);
    assert.equal(p.stock, 4);
    assert.equal(p.seller_id, null);
    assert.equal(
      (await db.query("SELECT * FROM schema_migrations")).length,
      applied,
    );
    await db.query("UPDATE users SET role='admin' WHERE id='legacy-seller'");
    await migrateDatabase(db);
    assert.equal(
      (await db.query("SELECT role FROM users WHERE id='legacy-seller'"))[0]
        .role,
      "admin",
      "a completed migration must never downgrade a subsequently appointed admin",
    );
  } finally {
    await engine.close();
  }
});

test("the expanded demo catalogue upgrades an existing demo once without resetting listings", async () => {
  const db = await createLocalDb({ memory: true });
  const marker = "seed-expanded-catalogue-v1";
  const listingId = "demo-listing-intro-statistics";
  try {
    await seedDatabase(db);
    const historicalOrders = await db.query("SELECT id FROM seller_orders WHERE seller_id='demo-seller-two' ORDER BY id");
    // Reproduce an older demo catalogue and the original sample seller identity.
    await db.batch([
      { sql: "UPDATE users SET name='Old sample seller',email='tahsin@campuskart.demo' WHERE id='demo-seller-two'" },
      { sql: "INSERT INTO users(id,name,email,password_hash,role,created_at) VALUES('university-member','Separate member','member@ucsiuniversity.edu.my','hash','buyer','2026-01-01')" },
      { sql: "DELETE FROM products WHERE id LIKE 'demo-listing-%'" },
      { sql: "DELETE FROM app_settings WHERE key=?", params: [marker] },
      { sql: "UPDATE products SET stock=13 WHERE id='notebook'" },
    ]);
    await seedDatabase(db);
    assert.deepEqual(
      (await db.query("SELECT name,email FROM users WHERE id='demo-seller-two'"))[0],
      { name: "Maliyat Kabir", email: "maliyat@campuskart.demo" },
    );
    assert.deepEqual(await db.query("SELECT id FROM seller_orders WHERE seller_id='demo-seller-two' ORDER BY id"), historicalOrders);
    assert.deepEqual(
      (await db.query("SELECT name,seller_status FROM users WHERE id='university-member'"))[0],
      { name: "Separate member", seller_status: "not_applied" },
    );
    assert.equal((await db.query("SELECT id FROM products")).length, 44);
    assert.equal((await db.query("SELECT stock FROM products WHERE id='notebook'"))[0].stock, 13);
    await db.query("UPDATE products SET stock=1,active=0 WHERE id=?", [listingId]);
    await seedDatabase(db);
    const [listing] = await db.query("SELECT stock,active FROM products WHERE id=?", [listingId]);
    assert.deepEqual(listing, { stock: 1, active: 0 });
  } finally {
    await db.close();
  }
});
