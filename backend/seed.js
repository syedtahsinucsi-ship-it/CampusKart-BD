import bcrypt from "bcryptjs";

// Product names, descriptions, prices and sample stock are edited in seed-data.json.
import productData from "./seed-data.json" with { type: "json" };
import expandedCatalogue from "./expanded-demo-catalogue.json" with { type: "json" };
export const demoProducts = productData;

const demoMembers = [
  ["demo-buyer", "Rahi Khan", "buyer@campuskart.demo", "buyer", "student", "not_applied"],
  ["demo-seller", "Mcbeth", "seller@campuskart.demo", "buyer", "student", "approved"],
  ["demo-university-staff-buyer", "Staff 1", "staff1@ucsiuniversity.edu.my", "buyer", "staff", "not_applied"],
  ["demo-university-staff-seller", "Staff 2", "staff2@ucsiuniversity.edu.my", "buyer", "staff", "approved"],
  ["demo-admin", "Admin", "admin@campuskart.demo", "admin", "staff", "not_applied"],
  ["demo-seller-two", "Maliyat Kabir", "maliyat@campuskart.demo", "buyer", "student", "approved"],
];

// These six packaged listings had a different owner in the previous demo ZIP.
const priorOwnersForBalance = new Map([
  ["demo-listing-a4-sketchbook", "demo-seller"],
  ["demo-listing-usb-flash-drive", "demo-seller"],
  ["demo-listing-canvas-pencil-case", "demo-seller"],
  ["demo-listing-campus-lunch-box", "demo-seller"],
  ["demo-listing-packable-shopper", "demo-seller-two"],
  ["demo-listing-cable-organizer-pouch", "demo-seller-two"],
]);

export async function seedDatabase(db) {
  if (process.env.NODE_ENV === "production")
    throw new Error("Demo data cannot be seeded in production.");
  const marker = await db.query(
    "SELECT key FROM app_settings WHERE key='seed-v1'",
  );
  if (!marker.length && (await db.query("SELECT id FROM users LIMIT 1")).length)
    throw new Error(
      "Refusing to add demo records to an existing non-demo database. Select a separate empty DATA_DIR for the demonstration.",
    );
  const existing = await db.query("SELECT id FROM users WHERE id='demo-buyer'");
  if (existing.length) {
    await syncDemoMarketplace(db);
    return;
  }
  const passwordHash = await bcrypt.hash("Campus123!", 10);
  const now = new Date();
  const stamp = (days) =>
    new Date(now.getTime() - days * 86400000).toISOString();
  const statements = [];
  const add = (sql, params = []) => statements.push({ sql, params });
  // A unique marker in this transaction prevents concurrent initialization
  // from applying the sample inventory deductions twice during first launch.
  add("INSERT INTO app_settings(key,value) VALUES('seed-v1','complete')");
  for (const [id, name, email, role] of demoMembers)
    add(
      "INSERT INTO users(id,name,email,password_hash,role,active_mode,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      [id, name, email, passwordHash, role, id === "demo-university-staff-seller" ? "seller" : "buyer", stamp(14)],
    );
  for (const [id, name] of [
    ["study", "Study essentials"],
    ["tech", "Tech & accessories"],
    ["carry", "Everyday carry"],
    ["bundles", "Bundles"],
  ])
    add("INSERT INTO categories(id,name) VALUES(?,?) ON CONFLICT DO NOTHING", [
      id,
      name,
    ]);
  add(
    "INSERT INTO suppliers(id,name,email) VALUES('demo-supplier','Campus Supply Co. (sample)','supplies@example.test') ON CONFLICT DO NOTHING",
  );
  for (const p of demoProducts)
    add(
      "INSERT INTO products(id,name,description,category_id,supplier_id,price,original_price,stock,image,badge,active,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      [
        p.id,
        p.name,
        p.description,
        p.category,
        "demo-supplier",
        p.price,
        p.originalPrice,
        p.stock,
        `/images/market-${p.id}.webp`,
        p.badge,
        1,
        stamp(12),
      ],
    );
  for (const [bundle, product, quantity] of [
    ["bundle-starter", "notebook", 1],
    ["bundle-starter", "pen-set", 1],
    ["bundle-starter", "sticky-notes", 1],
    ["bundle-starter", "organizer", 1],
    ["bundle-tech", "headphones", 1],
    ["bundle-tech", "lamp", 1],
  ])
    add(
      "INSERT INTO bundle_items(bundle_id,product_id,quantity) VALUES(?,?,?) ON CONFLICT DO NOTHING",
      [bundle, product, quantity],
    );
  for (const point of [
    [
      "main-campus",
      "Main Campus pickup",
      "UCSI Bangladesh Campus, 26 Kamal Ataturk Avenue, 1213, Dhaka Bangladesh.",
      "Agree the collection time with your seller, then show the pickup code from your order.",
      "Sun–Thu, 10:00–17:00",
    ],
  ])
    add(
      "INSERT INTO pickup_points(id,name,address,instructions,hours) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING",
      point,
    );
  const samples = [
    {
      id: "CK-S1001",
      user: "demo-buyer",
      days: 6,
      status: "Completed",
      products: [
        ["notebook", 2],
        ["pen-set", 1],
      ],
      payment: "bkash",
      paid: true,
    },
    {
      id: "CK-S1002",
      user: "demo-university-staff-buyer",
      days: 5,
      status: "Completed",
      products: [["backpack", 1]],
      payment: "cod",
      paid: true,
    },
    {
      id: "CK-S1003",
      user: "demo-buyer",
      days: 4,
      status: "Completed",
      products: [
        ["headphones", 1],
        ["bottle", 1],
      ],
      payment: "nagad",
      paid: true,
    },
    {
      id: "CK-S1004",
      user: "demo-university-staff-buyer",
      days: 3,
      status: "Ready for Pickup",
      products: [["calculator", 1]],
      payment: "bkash",
      paid: true,
    },
    {
      id: "CK-S1005",
      user: "demo-buyer",
      days: 2,
      status: "Processing",
      products: [
        ["lamp", 1],
        ["sticky-notes", 2],
      ],
      payment: "card",
      paid: true,
    },
    {
      id: "CK-S1006",
      user: "demo-university-staff-buyer",
      days: 1,
      status: "Confirmed",
      products: [
        ["organizer", 1],
        ["notebook", 1],
      ],
      payment: "cod",
      paid: false,
    },
    {
      id: "CK-S1007",
      user: "demo-buyer",
      days: 0,
      status: "Pending",
      products: [["usb-hub", 1]],
      payment: "bkash",
      paid: false,
    },
  ];
  for (const [index, o] of samples.entries()) {
    const total = o.products.reduce(
      (sum, [id, q]) => sum + demoProducts.find((p) => p.id === id).price * q,
      0,
    );
    const paid = o.paid ? "Paid" : "Pending";
    add(
      "INSERT INTO orders(id,user_id,status,fulfillment,pickup_point_id,pickup_code,address,phone,subtotal,delivery_fee,total,payment_method,payment_status,idempotency_key,is_sample,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      [
        o.id,
        o.user,
        o.status,
        "pickup",
        "main-campus",
        `DEMO${1001 + index}`,
        "",
        "01700000000",
        total,
        0,
        total,
        o.payment,
        paid,
        `seed-${index}`,
        1,
        stamp(o.days),
      ],
    );
    for (const [productId, q] of o.products) {
      const p = demoProducts.find((x) => x.id === productId);
      add(
        "INSERT INTO order_items(id,order_id,product_id,name,price,quantity,image) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
        [
          `${o.id}-${productId}`,
          o.id,
          productId,
          p.name,
          p.price,
          q,
          `/images/market-${p.id}.webp`,
        ],
      );
      add("UPDATE products SET stock=stock-? WHERE id=?", [q, productId]);
      add(
        "INSERT INTO inventory_transactions(id,product_id,actor_id,order_id,delta,note,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
        [
          `inv-${o.id}-${productId}`,
          productId,
          "demo-admin",
          o.id,
          -q,
          "Sample order reservation",
          stamp(o.days),
        ],
      );
    }
    add(
      "INSERT INTO payments(id,order_id,method,status,amount,provider_reference,is_sandbox,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      [
        `pay-${o.id}`,
        o.id,
        o.payment,
        paid,
        total,
        o.paid ? `SANDBOX-${o.id}` : "",
        1,
        stamp(o.days),
      ],
    );
    add(
      "INSERT INTO order_status_history(id,order_id,actor_id,status,note,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      [
        `history-${o.id}`,
        o.id,
        "demo-admin",
        o.status,
        "Seeded sample order",
        stamp(o.days),
      ],
    );
  }
  add(
    "INSERT INTO reviews(id,product_id,user_id,rating,comment,visible,created_at) VALUES('sample-review-1','notebook','demo-buyer',5,'Sample review: handy size for lecture notes.',1,?) ON CONFLICT DO NOTHING",
    [stamp(5)],
  );
  add(
    "INSERT INTO reviews(id,product_id,user_id,rating,comment,visible,created_at) VALUES('sample-review-2','backpack','demo-university-staff-buyer',4,'Sample review: spacious enough for a campus day.',1,?) ON CONFLICT DO NOTHING",
    [stamp(4)],
  );
  try {
    await db.batch(statements);
  } catch (error) {
    const seeded = await db.query("SELECT id FROM users WHERE id='demo-buyer'");
    if (!seeded.length) throw error;
  }
  await syncDemoMarketplace(db);
}

// Upgrade only reserved fictional demo records; never grant real accounts a role.
async function syncDemoMarketplace(db) {
  // Refresh packaged demo photos while retaining seller-uploaded images.
  for (const product of demoProducts) {
    await db.query(
      "UPDATE products SET image=? WHERE id=? AND image=?",
      [`/images/market-${product.id}.webp`, product.id, `/images/${product.id}.svg`],
    );
  }
  const hash = await bcrypt.hash("Campus123!", 10);
  for (const [id, name, email, role, classification, seller] of demoMembers) {
    // Staff sample aliases may already belong to real accounts. An atomic
    // conflict skip protects those accounts, including concurrent registration.
    const conflict = id.startsWith("demo-university-staff-")
      ? "ON CONFLICT DO NOTHING"
      : "ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,email=EXCLUDED.email,role=EXCLUDED.role,classification=EXCLUDED.classification,email_verified=1,seller_status=EXCLUDED.seller_status";
    await db.query(
      `INSERT INTO users(id,name,email,password_hash,role,classification,email_verified,seller_status,account_status,active_mode,created_at) VALUES(?,?,?,?,?,?,1,?,'active',?,?) ${conflict}`,
      [
        id,
        name,
        email,
        hash,
        role,
        classification,
        seller,
        id === "demo-university-staff-seller" ? "seller" : "buyer",
        new Date().toISOString(),
      ],
    );
  }
  // Staff aliases can conflict with genuine registrations. Only the reserved IDs
  // are eligible for these display-name and access updates.
  for (const [id, name, , , classification, seller] of demoMembers) {
    await db.query(
      "UPDATE users SET name=?,classification=?,seller_status=?,email_verified=1,membership_status='approved' WHERE id=?",
      [name, classification, seller, id],
    );
  }
  // Retain legacy references for purchases, reviews and audit history.
  await db.query(
    "UPDATE users SET account_status='suspended',session_version=session_version+1 WHERE id IN ('demo-staff','sample-asha','sample-raihan','sample-nadia') AND account_status='active'",
  );
  await db.query(
    `UPDATE products SET seller_id=CASE WHEN id IN ('backpack','bottle','usb-hub','calculator') THEN 'demo-seller-two' ELSE 'demo-seller' END WHERE id IN (${demoProducts.map(() => "?").join(",")}) AND (seller_id IS NULL OR seller_id='demo-admin')`,
    demoProducts.map((product) => product.id),
  );
  const staffSeller = (await db.query(
    "SELECT id FROM users WHERE id='demo-university-staff-seller' AND account_status='active'",
  ))[0]?.id;
  const catalogueMarker = "seed-expanded-catalogue-v1";
  const catalogueApplied = await db.query(
    "SELECT key FROM app_settings WHERE key=?",
    [catalogueMarker],
  );
  if (!catalogueApplied.length) {
    const createdAt = new Date().toISOString();
    // Seed this catalogue expansion once for both new and existing demos.
    // Keep any seller edits or deletions on later launches.
    const listings = expandedCatalogue.map((product) => ({
      sql: "INSERT INTO products(id,name,description,category_id,supplier_id,price,original_price,stock,image,created_at,seller_id,condition,fulfillment_options) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
      params: [
        product.id,
        product.name,
        product.description,
        product.category,
        "demo-supplier",
        product.price,
        product.originalPrice,
        product.stock,
        `/images/demo-listings/${product.id}.webp`,
        createdAt,
        product.sellerId === "demo-university-staff-seller" && !staffSeller
          ? "demo-seller"
          : product.sellerId,
        product.condition,
        JSON.stringify(product.fulfillmentOptions),
      ],
    }));
    await db.batch([
      ...listings,
      {
        sql: "INSERT INTO app_settings(key,value) VALUES(?,'complete') ON CONFLICT(key) DO NOTHING",
        params: [catalogueMarker],
      },
    ]);
  }
  const ownershipMarker = "seed-balanced-listing-ownership-v2";
  if (staffSeller && !(await db.query("SELECT key FROM app_settings WHERE key=?", [ownershipMarker])).length) {
    const earlierTransfer = (await db.query("SELECT key FROM app_settings WHERE key='seed-staff-listing-ownership-v1'")).length > 0;
    const staffListings = expandedCatalogue.filter((product) => product.sellerId === staffSeller);
    const transfers = [];
    for (const { id } of staffListings) {
      const priorOwner = priorOwnersForBalance.get(id) ?? (earlierTransfer ? null : "demo-seller");
      if (priorOwner) {
        transfers.push({
          sql: "UPDATE products SET seller_id=? WHERE id=? AND seller_id=? AND image=?",
          params: [staffSeller, id, priorOwner, `/images/demo-listings/${id}.webp`],
        });
      }
    }
    // Existing fulfilments keep the seller recorded on their orders.
    await db.batch([
      ...transfers,
      { sql: "INSERT INTO app_settings(key,value) VALUES(?,'complete') ON CONFLICT(key) DO NOTHING", params: [ownershipMarker] },
    ]);
  }
  await db.query("UPDATE pickup_points SET address=? WHERE id='main-campus'", [
    "UCSI Bangladesh Campus, 26 Kamal Ataturk Avenue, 1213, Dhaka Bangladesh.",
  ]);
  const groups = await db.query(
    "SELECT o.*,p.seller_id,SUM(i.price*i.quantity) AS seller_subtotal FROM orders o JOIN order_items i ON i.order_id=o.id JOIN products p ON p.id=i.product_id WHERE o.is_sample=1 AND i.seller_order_id IS NULL AND p.seller_id IS NOT NULL GROUP BY o.id,p.seller_id",
  );
  for (const group of groups) {
    const id = `seed-sale-${group.id}-${group.seller_id}`;
    await db.query(
      "INSERT INTO seller_orders(id,order_id,seller_id,status,fulfillment,pickup_point_id,pickup_code,address,phone,subtotal,delivery_fee,total,created_at,payment_status) VALUES(?,?,?,?,?,?,?,?,?,?,0,?,?,?) ON CONFLICT(order_id,seller_id) DO NOTHING",
      [
        id,
        group.id,
        group.seller_id,
        group.status,
        group.fulfillment,
        group.pickup_point_id,
        `${group.pickup_code}-${group.seller_id === "demo-seller" ? "A" : "B"}`,
        group.address,
        group.phone,
        Number(group.seller_subtotal),
        Number(group.seller_subtotal),
        group.created_at,
        group.payment_status,
      ],
    );
    await db.query(
      "UPDATE order_items SET seller_id=?,seller_order_id=? WHERE order_id=? AND seller_order_id IS NULL AND product_id IN (SELECT id FROM products WHERE seller_id=?)",
      [group.seller_id, id, group.id, group.seller_id],
    );
  }
}
