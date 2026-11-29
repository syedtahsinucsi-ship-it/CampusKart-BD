// Additive migrations preserve the original catalogue, carts and order history.
// Existing unverified accounts and unassigned listings stay quarantined until reviewed.
export const marketplaceMigration = [
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS classification TEXT NOT NULL DEFAULT 'student' CHECK(classification IN ('student','staff'))`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS seller_status TEXT NOT NULL DEFAULT 'not_applied' CHECK(seller_status IN ('not_applied','pending','approved','rejected','suspended'))`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS active_mode TEXT NOT NULL DEFAULT 'buyer' CHECK(active_mode IN ('buyer','seller'))`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active' CHECK(account_status IN ('active','suspended'))`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0`,
  `UPDATE users SET role='buyer',seller_status='approved' WHERE role='admin'`,
  `ALTER TABLE products ADD COLUMN IF NOT EXISTS seller_id TEXT REFERENCES users(id)`,
  `ALTER TABLE products ADD COLUMN IF NOT EXISTS condition TEXT NOT NULL DEFAULT 'used'`,
  `ALTER TABLE products ADD COLUMN IF NOT EXISTS fulfillment_options TEXT NOT NULL DEFAULT '["pickup","handover"]'`,
  `ALTER TABLE products ADD COLUMN IF NOT EXISTS return_conditions TEXT NOT NULL DEFAULT 'Contact the seller through the order. Marketplace refund policy applies.'`,
  `CREATE TABLE IF NOT EXISTS seller_applications(id TEXT PRIMARY KEY,user_id TEXT NOT NULL UNIQUE REFERENCES users(id),full_name TEXT NOT NULL,classification TEXT NOT NULL,identification_reference TEXT NOT NULL DEFAULT '',reason TEXT NOT NULL,categories TEXT NOT NULL,rules_accepted INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','suspended')),decision_reason TEXT NOT NULL DEFAULT '',reviewed_by TEXT REFERENCES users(id),created_at TEXT NOT NULL,updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS email_verification_tokens(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),token_hash TEXT NOT NULL UNIQUE,expires_at TEXT NOT NULL,used INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS seller_orders(id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id),seller_id TEXT NOT NULL REFERENCES users(id),status TEXT NOT NULL CHECK(status IN ('Pending','Confirmed','Processing','Ready for Pickup','Completed','Cancelled')),fulfillment TEXT NOT NULL CHECK(fulfillment IN ('pickup','handover','delivery')),pickup_point_id TEXT REFERENCES pickup_points(id),pickup_code TEXT,address TEXT NOT NULL DEFAULT '',phone TEXT NOT NULL,subtotal INTEGER NOT NULL CHECK(subtotal>=0),delivery_fee INTEGER NOT NULL CHECK(delivery_fee>=0),total INTEGER NOT NULL CHECK(total>=0),cancellation_reason TEXT NOT NULL DEFAULT '',mutation_token TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,UNIQUE(order_id,seller_id))`,
  `ALTER TABLE order_items ADD COLUMN IF NOT EXISTS seller_id TEXT REFERENCES users(id)`,
  `ALTER TABLE order_items ADD COLUMN IF NOT EXISTS seller_order_id TEXT REFERENCES seller_orders(id)`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS policies_acknowledged INTEGER NOT NULL DEFAULT 0`,
  `CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),title TEXT NOT NULL,message TEXT NOT NULL,link TEXT NOT NULL DEFAULT '',read INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS audit_logs(id TEXT PRIMARY KEY,actor_id TEXT REFERENCES users(id),action TEXT NOT NULL,target_id TEXT NOT NULL,details TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS announcements(id TEXT PRIMARY KEY,title TEXT NOT NULL,message TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,created_by TEXT NOT NULL REFERENCES users(id),created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS refund_requests(id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id),order_item_id TEXT NOT NULL REFERENCES order_items(id),suborder_id TEXT REFERENCES seller_orders(id),seller_id TEXT NOT NULL REFERENCES users(id),user_id TEXT NOT NULL REFERENCES users(id),reason TEXT NOT NULL,description TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'Requested',seller_response TEXT NOT NULL DEFAULT '',decision_reason TEXT NOT NULL DEFAULT '',evidence TEXT NOT NULL DEFAULT '[]',processing_mode TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS refund_history(id TEXT PRIMARY KEY,refund_id TEXT NOT NULL REFERENCES refund_requests(id),actor_id TEXT NOT NULL REFERENCES users(id),status TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS cancellation_requests(id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id),suborder_id TEXT REFERENCES seller_orders(id),seller_id TEXT NOT NULL REFERENCES users(id),user_id TEXT NOT NULL REFERENCES users(id),status TEXT NOT NULL,reason TEXT NOT NULL,response TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS image_uploads(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),mime TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_refunds_item ON refund_requests(order_item_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_cancellations_suborder ON cancellation_requests(suborder_id)`,
  `CREATE INDEX IF NOT EXISTS idx_products_seller ON products(seller_id)`,
  `CREATE INDEX IF NOT EXISTS idx_seller_orders_seller ON seller_orders(seller_id,created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_seller_orders_parent ON seller_orders(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id,created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_refunds_seller ON refund_requests(seller_id,status)`,
  `CREATE INDEX IF NOT EXISTS idx_refunds_buyer ON refund_requests(user_id,created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at)`,
];

export async function migrateDatabase(db) {
  await db.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY,applied_at TEXT NOT NULL)`,
  );
  const version = "2026-11-unified-marketplace-v1";
  if (
    !(
      await db.query("SELECT version FROM schema_migrations WHERE version=?", [
        version,
      ])
    ).length
  )
    await db.batch([
      ...marketplaceMigration.map((sql) => ({ sql })),
      {
        sql: "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
        params: [version, new Date().toISOString()],
      },
    ]);
  const second = "2026-11-refund-concurrency-v2";
  if (
    !(
      await db.query("SELECT version FROM schema_migrations WHERE version=?", [
        second,
      ])
    ).length
  )
    await db.batch([
      {
        sql: "ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS mutation_token TEXT NOT NULL DEFAULT ''",
      },
      {
        sql: "ALTER TABLE cancellation_requests ADD COLUMN IF NOT EXISTS mutation_token TEXT NOT NULL DEFAULT ''",
      },
      {
        sql: "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
        params: [second, new Date().toISOString()],
      },
    ]);
  const third = "2026-11-seller-concurrency-v3";
  if (
    !(
      await db.query("SELECT version FROM schema_migrations WHERE version=?", [
        third,
      ])
    ).length
  )
    await db.batch([
      {
        sql: "ALTER TABLE products ADD COLUMN IF NOT EXISTS mutation_token TEXT NOT NULL DEFAULT ''",
      },
      {
        sql: "ALTER TABLE seller_applications ADD COLUMN IF NOT EXISTS mutation_token TEXT NOT NULL DEFAULT ''",
      },
      {
        sql: "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
        params: [third, new Date().toISOString()],
      },
    ]);
  const fourth = "2026-11-order-inquiries-v4";
  if (
    !(
      await db.query("SELECT version FROM schema_migrations WHERE version=?", [
        fourth,
      ])
    ).length
  )
    await db.batch([
      {
        sql: `CREATE TABLE IF NOT EXISTS inquiry_messages(id TEXT PRIMARY KEY,seller_order_id TEXT NOT NULL REFERENCES seller_orders(id),sender_id TEXT NOT NULL REFERENCES users(id),message TEXT NOT NULL CHECK(length(message) BETWEEN 3 AND 2000),created_at TEXT NOT NULL)`,
      },
      {
        sql: "CREATE INDEX IF NOT EXISTS idx_inquiries_order ON inquiry_messages(seller_order_id,created_at)",
      },
      {
        sql: `ALTER TABLE refund_requests ADD CONSTRAINT refund_status_values CHECK(status IN ('Requested','Under review','Awaiting seller response','Approved','Rejected','Return pending','Returned','Refund processing','Refunded','Closed'))`,
      },
      {
        sql: `ALTER TABLE cancellation_requests ADD CONSTRAINT cancellation_status_values CHECK(status IN ('Requested','Approved','Rejected'))`,
      },
      {
        sql: "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
        params: [fourth, new Date().toISOString()],
      },
    ]);
  const fifth = "2026-11-seller-payment-state-v5";
  if (
    !(
      await db.query("SELECT version FROM schema_migrations WHERE version=?", [
        fifth,
      ])
    ).length
  )
    await db.batch([
      {
        sql: "ALTER TABLE seller_orders ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'Pending'",
      },
      {
        sql: `UPDATE seller_orders SET payment_status=CASE WHEN status='Completed' THEN 'Paid' WHEN (SELECT payment_method FROM orders WHERE orders.id=seller_orders.order_id)<>'cod' THEN (SELECT payment_status FROM orders WHERE orders.id=seller_orders.order_id) ELSE 'Pending' END`,
      },
      {
        sql: "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
        params: [fifth, new Date().toISOString()],
      },
    ]);
  await applyAdditiveMigration(db, "2026-11-supplier-receipts-v6", [
    "ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))",
    "ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS created_at TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE inventory_transactions ADD COLUMN IF NOT EXISTS supplier_id TEXT REFERENCES suppliers(id)",
    "ALTER TABLE inventory_transactions ADD COLUMN IF NOT EXISTS supplier_reference TEXT NOT NULL DEFAULT ''",
    "CREATE INDEX IF NOT EXISTS idx_inventory_supplier ON inventory_transactions(supplier_id,created_at)",
  ]);
  await applyAdditiveMigration(db, "2026-11-order-email-outbox-v7", [
    `CREATE TABLE IF NOT EXISTS email_outbox(id TEXT PRIMARY KEY,dedup_key TEXT NOT NULL UNIQUE,order_id TEXT REFERENCES orders(id),seller_order_id TEXT REFERENCES seller_orders(id),recipient_user_id TEXT NOT NULL REFERENCES users(id),recipient TEXT NOT NULL,event TEXT NOT NULL,subject TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','accepted','failed','skipped')),attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at TEXT NOT NULL,locked_at TEXT NOT NULL DEFAULT '',claim_token TEXT NOT NULL DEFAULT '',last_error TEXT NOT NULL DEFAULT '',provider_message_id TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,accepted_at TEXT NOT NULL DEFAULT '')`,
    "CREATE INDEX IF NOT EXISTS idx_email_outbox_schedule ON email_outbox(status,next_attempt_at)",
    "CREATE INDEX IF NOT EXISTS idx_email_outbox_order ON email_outbox(order_id)",
  ]);

  await applyAdditiveMigration(db, "2026-11-campus-membership-review-v8", [
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS membership_status TEXT NOT NULL DEFAULT 'pending' CHECK(membership_status IN ('pending','approved','rejected'))",
    "UPDATE users SET membership_status='approved' WHERE role='admin'",
    "CREATE INDEX IF NOT EXISTS idx_users_membership ON users(membership_status,created_at)",
  ]);

  await applyAdditiveMigration(db, "2026-11-two-delivery-options-v9", [
    // Upgrade only reserved sample listings that used the former demo default.
    // Genuine sellers' explicit pickup-only/delivery-only choices are retained.
    `UPDATE products SET fulfillment_options='["pickup","delivery"]' WHERE seller_id IN ('demo-seller','demo-seller-two') AND fulfillment_options::jsonb='["pickup","handover"]'::jsonb`,
    `UPDATE products SET fulfillment_options=CASE WHEN fulfillment_options::jsonb @> '["delivery"]'::jsonb AND (fulfillment_options::jsonb @> '["pickup"]'::jsonb OR fulfillment_options::jsonb @> '["handover"]'::jsonb) THEN '["pickup","delivery"]' WHEN fulfillment_options::jsonb @> '["delivery"]'::jsonb THEN '["delivery"]' ELSE '["pickup"]' END`,
    `ALTER TABLE products ALTER COLUMN fulfillment_options SET DEFAULT '["pickup","delivery"]'`,
    `INSERT INTO pickup_points(id,name,address,instructions,hours) VALUES('main-campus','Main Campus pickup','UCSI Bangladesh Campus, 26 Kamal Atartuk Avenue, 1213, Dhaka Bangladesh.','Confirm the collection time with your seller, then show the pickup code from your order.','By arrangement with your seller') ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,address=EXCLUDED.address`,
    // Retain these records for historical orders, but do not offer them again.
    `UPDATE pickup_points SET active=0 WHERE id<>'main-campus'`,
  ]);
}

async function applyAdditiveMigration(db, version, statements) {
  if (
    (
      await db.query("SELECT version FROM schema_migrations WHERE version=?", [
        version,
      ])
    ).length
  )
    return;
  await db.batch([
    ...statements.map((sql) => ({ sql })),
    {
      sql: "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
      params: [version, new Date().toISOString()],
    },
  ]);
}
