export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const fail = (status, message) => {
  throw new ApiError(status, message);
};
export const uid = (prefix) => `${prefix}-${crypto.randomUUID()}`;
export const iso = () => new Date().toISOString();
export const safeUser = (user) =>
  user
    ? {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        phone: user.phone,
        createdAt: user.created_at,
        classification: user.classification,
        emailVerified: !!user.email_verified,
        membershipStatus: user.membership_status,
        sellerStatus: user.seller_status,
        activeMode: user.active_mode,
        accountStatus: user.account_status,
      }
    : null;
export function integer(value, name, min = 0, max = 1000000) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max)
    fail(400, `${name} must be an integer between ${min} and ${max}.`);
  return number;
}
export function textValue(value, name, min = 1, max = 500) {
  if (
    typeof value !== "string" ||
    value.trim().length < min ||
    value.trim().length > max
  )
    fail(400, `${name} must contain ${min}–${max} characters.`);
  return value.trim();
}
export function itemsValue(items) {
  if (!Array.isArray(items) || !items.length || items.length > 50)
    fail(400, "Add between 1 and 50 products to your cart.");
  const merged = new Map();
  for (const item of items) {
    const id = textValue(item.productId, "Product ID", 1, 100);
    const quantity = integer(item.quantity, "Quantity", 1, 100);
    merged.set(id, (merged.get(id) || 0) + quantity);
  }
  return [...merged].map(([productId, quantity]) => ({
    productId,
    quantity: integer(quantity, "Quantity", 1, 100),
  }));
}

// Existing order history may contain the retired handover method. Product
// reads map it to pickup while all new writes use the two explicit choices.
export function normalizedFulfillmentOptions(value) {
  let options;
  try {
    options = typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    options = [];
  }
  if (!Array.isArray(options)) options = [];
  const supported = [
    ...new Set(
      options.map((option) => (option === "handover" ? "pickup" : option)),
    ),
  ].filter((option) => ["pickup", "delivery"].includes(option));
  return supported.length ? supported : ["pickup"];
}

export function fulfillmentOptionsValue(value) {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > 2 ||
    value.some((option) => !["pickup", "delivery"].includes(option))
  )
    fail(400, "Select Main Campus pickup, home delivery, or both.");
  return [...new Set(value)];
}

export async function getProducts(db, { includeInactive = false, emailVerificationRequired = true } = {}) {
  const rows = await db.query(
    `SELECT p.*,c.name AS category_name,u.name AS seller_name,COALESCE((SELECT AVG(r.rating) FROM reviews r WHERE r.product_id=p.id AND r.visible=1),0) AS rating,(SELECT COUNT(*) FROM reviews r WHERE r.product_id=p.id AND r.visible=1) AS review_count,COALESCE((SELECT SUM(i.quantity) FROM order_items i JOIN orders o ON o.id=i.order_id LEFT JOIN seller_orders so ON so.id=i.seller_order_id WHERE i.product_id=p.id AND (so.status='Completed' OR (i.seller_order_id IS NULL AND o.status='Completed'))),0) AS sold_count FROM products p JOIN categories c ON c.id=p.category_id LEFT JOIN users u ON u.id=p.seller_id ${includeInactive ? "" : "WHERE p.active=1 AND u.seller_status='approved' AND u.account_status='active' AND (?=0 OR u.email_verified=1) AND u.membership_status='approved'"} ORDER BY p.created_at DESC,p.name`,
    includeInactive ? [] : [Number(emailVerificationRequired)],
  );
  const components = await db.query(
    "SELECT b.*,p.name,p.stock,p.active,p.image,p.price,p.seller_id FROM bundle_items b JOIN products p ON p.id=b.product_id",
  );
  return rows.map((p) => {
    const parts = components.filter((b) => b.bundle_id === p.id);
    const stock = parts.length
      ? Math.min(
          ...parts.map((b) =>
            b.active && b.seller_id === p.seller_id
              ? Math.floor(b.stock / b.quantity)
              : 0,
          ),
        )
      : p.stock;
    return {
      id: p.id,
      sellerId: p.seller_id,
      sellerName: p.seller_name || "Awaiting seller assignment",
      condition: p.condition,
      fulfillmentOptions: normalizedFulfillmentOptions(p.fulfillment_options),
      returnConditions: p.return_conditions,
      name: p.name,
      description: p.description,
      category: p.category_name,
      categoryId: p.category_id,
      supplierId: p.supplier_id,
      soldCount: Number(p.sold_count),
      price: Number(p.price),
      originalPrice: Number(p.original_price),
      stock: Number(stock),
      image: p.image,
      badge: p.badge,
      rating: Math.round(Number(p.rating) * 10) / 10,
      reviewCount: Number(p.review_count),
      active: !!p.active,
      createdAt: p.created_at,
      components: parts.map((b) => ({
        productId: b.product_id,
        name: b.name,
        quantity: b.quantity,
        image: b.image,
        price: b.price,
      })),
      isBundle: parts.length > 0,
    };
  });
}
export async function getPickupPoints(db) {
  const rows = await db.query(
    "SELECT * FROM pickup_points WHERE id='main-campus' AND active=1",
  );
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    address: p.address,
    instructions: p.instructions,
    hours: p.hours,
    active: !!p.active,
  }));
}
export async function getOrders(db, { userId, id } = {}) {
  let where = "",
    params = [];
  if (id) {
    where = "WHERE o.id=?";
    params = [id];
  } else if (userId) {
    where = "WHERE o.user_id=?";
    params = [userId];
  }
  const rows = await db.query(
    `SELECT o.*,u.name AS customer_name,u.email AS customer_email FROM orders o JOIN users u ON u.id=o.user_id ${where} ORDER BY o.created_at DESC`,
    params,
  );
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id),
    placeholders = ids.map(() => "?").join(",");
  const [items, history, points, sellerOrders] = await Promise.all([
    db.query(
      `SELECT * FROM order_items WHERE order_id IN (${placeholders})`,
      ids,
    ),
    db.query(
      `SELECT * FROM order_status_history WHERE order_id IN (${placeholders}) ORDER BY created_at`,
      ids,
    ),
    db.query("SELECT * FROM pickup_points"),
    getSellerOrders(db, { orderIds: ids }),
  ]);
  return rows.map((o) => ({
    id: o.id,
    userId: o.user_id,
    customerName: o.customer_name,
    customerEmail: o.customer_email,
    status: o.status,
    fulfillment: o.fulfillment,
    pickupPointId: o.pickup_point_id,
    pickupPoint: points.find((p) => p.id === o.pickup_point_id) || null,
    pickupCode: o.pickup_code,
    address: o.address,
    phone: o.phone,
    subtotal: Number(o.subtotal),
    deliveryFee: Number(o.delivery_fee),
    total: Number(o.total),
    paymentMethod: o.payment_method,
    paymentStatus: o.payment_status,
    payableTotal: sellerOrders.some((s) => s.orderId === o.id)
      ? sellerOrders
          .filter((s) => s.orderId === o.id && s.status !== "Cancelled")
          .reduce((sum, s) => sum + s.total, 0)
      : Number(o.total),
    isSample: !!o.is_sample,
    createdAt: o.created_at,
    items: items
      .filter((i) => i.order_id === o.id)
      .map((i) => ({
        id: i.id,
        productId: i.product_id,
        sellerId: i.seller_id,
        sellerOrderId: i.seller_order_id,
        name: i.name,
        price: Number(i.price),
        quantity: Number(i.quantity),
        image: i.image,
        components: JSON.parse(i.components || "[]"),
      })),
    sellerOrders: sellerOrders.filter((s) => s.orderId === o.id),
    history: history
      .filter((h) => h.order_id === o.id)
      .map((h) => ({
        status: h.status,
        note: h.note,
        createdAt: h.created_at,
      })),
  }));
}

function stockGuard(statements, id, sql, params) {
  const guard = uid("guard");
  statements.push({
    sql: `INSERT INTO transaction_guards(id,valid) SELECT ?,CASE WHEN ${sql} THEN 1 ELSE 0 END`,
    params: [guard, ...params],
  });
  statements.push({
    sql: "DELETE FROM transaction_guards WHERE id=?",
    params: [guard],
  });
}
export async function checkout(db, user, data, { emailVerificationRequired = true } = {}) {
  if (user.membership_status !== "approved")
    fail(
      403,
      "Administrator approval of UCSI Bangladesh campus membership is required before buying.",
    );
  if (data.policiesAcknowledged !== true)
    fail(
      400,
      "Review and acknowledge the marketplace terms and refund policy before checkout.",
    );
  const items = itemsValue(data.items);
  const key = textValue(data.idempotencyKey, "Checkout request key", 8, 150);
  const previous = await db.query(
    "SELECT id FROM orders WHERE user_id=? AND idempotency_key=?",
    [user.id, key],
  );
  if (previous.length) return (await getOrders(db, { id: previous[0].id }))[0];
  const fulfillment = data.fulfillment;
  if (!["pickup", "delivery"].includes(fulfillment))
    fail(400, "Choose Main Campus pickup or home delivery.");
  const method = data.paymentMethod;
  if (!["cod", "bkash", "nagad", "card"].includes(method))
    fail(400, "Choose a supported payment method.");
  const phone = textValue(data.phone, "Phone", 7, 30);
  const address =
    fulfillment === "delivery"
      ? textValue(data.address, "Delivery address", 8, 400)
      : "";
  let pickupId = null;
  if (fulfillment === "pickup") {
    pickupId = textValue(
      data.pickupPointId ?? "main-campus",
      "Pickup point",
      1,
      100,
    );
    if (pickupId !== "main-campus")
      fail(400, "Main Campus is the only pickup location.");
    if (
      !(
        await db.query("SELECT id FROM pickup_points WHERE id=? AND active=1", [
          pickupId,
        ])
      ).length
    )
      fail(400, "Main Campus pickup is currently unavailable.");
  }
  const catalogue = await getProducts(db, { emailVerificationRequired });
  const selected = items.map((i) => {
    const p = catalogue.find((p) => p.id === i.productId);
    if (!p) fail(400, "A product is no longer available.");
    return { ...i, product: p };
  });
  const sellerGroups = new Map();
  for (const item of selected) {
    if (item.product.sellerId === user.id)
      fail(400, "You cannot buy your own listing.");
    const sid = item.product.sellerId;
    if (!sid) fail(409, "A listing has no approved seller.");
    if (!sellerGroups.has(sid)) sellerGroups.set(sid, []);
    sellerGroups.get(sid).push(item);
    if (
      item.product.components.some(
        (c) => catalogue.find((p) => p.id === c.productId)?.sellerId !== sid,
      )
    )
      fail(409, "Bundle components must belong to the same approved seller.");
  }
  const arrangements = new Map();
  for (const [sid, group] of sellerGroups) {
    const setting = data.fulfillmentBySeller?.[sid] || data;
    const option = setting.fulfillment || data.fulfillment;
    if (!["pickup", "delivery"].includes(option))
      fail(400, "Choose Main Campus pickup or home delivery for each seller.");
    if (group.some((i) => !i.product.fulfillmentOptions.includes(option)))
      fail(400, "A seller does not support the selected fulfilment option.");
    const point =
      option === "pickup"
        ? textValue(
            setting.pickupPointId || pickupId || "main-campus",
            "Pickup point",
            1,
            100,
          )
        : null;
    if (point && point !== "main-campus")
      fail(400, "Main Campus is the only pickup location.");
    if (
      point &&
      !(
        await db.query("SELECT id FROM pickup_points WHERE id=? AND active=1", [
          point,
        ])
      ).length
    )
      fail(400, "Main Campus pickup is currently unavailable.");
    arrangements.set(sid, {
      fulfillment: option,
      pickupPointId: point,
      address:
        option === "delivery"
          ? textValue(setting.address || address, "Delivery address", 8, 400)
          : "",
      phone: textValue(setting.phone || phone, "Phone", 7, 30),
      fee: option === "delivery" ? 60 : 0,
    });
  }
  const needs = new Map();
  for (const { product: p, quantity } of selected) {
    const components = p.components.length
      ? p.components
      : [{ productId: p.id, quantity: 1 }];
    for (const c of components)
      needs.set(
        c.productId,
        (needs.get(c.productId) || 0) + quantity * c.quantity,
      );
  }
  for (const [id, qty] of needs) {
    const p = catalogue.find((p) => p.id === id);
    if (!p || p.stock < qty)
      fail(
        409,
        `Not enough stock for ${p?.name || "a bundle item"}. Please reduce the quantity.`,
      );
  }
  const id = `CK-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const now = iso(),
    subtotal = selected.reduce((s, i) => s + i.product.price * i.quantity, 0),
    fee = [...arrangements.values()].reduce((n, a) => n + a.fee, 0);
  const status = method === "cod" ? "Confirmed" : "Pending";
  const pickupCode =
    fulfillment === "pickup"
      ? crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()
      : null;
  const statements = [];
  for (const { product: p } of selected)
    stockGuard(
      statements,
      p.id,
      "EXISTS(SELECT 1 FROM products p JOIN users u ON u.id=p.seller_id WHERE p.id=? AND p.active=1 AND p.price=? AND p.seller_id=? AND u.seller_status='approved' AND u.account_status='active' AND (?=0 OR u.email_verified=1) AND u.membership_status='approved')",
      [p.id, p.price, p.sellerId, Number(emailVerificationRequired)],
    );
  for (const [productId, quantity] of needs)
    stockGuard(
      statements,
      productId,
      "EXISTS(SELECT 1 FROM products WHERE id=? AND active=1 AND stock>=?)",
      [productId, quantity],
    );
  if (pickupId)
    stockGuard(
      statements,
      pickupId,
      "EXISTS(SELECT 1 FROM pickup_points WHERE id=? AND active=1)",
      [pickupId],
    );
  statements.push({
    sql: "INSERT INTO orders(id,user_id,status,fulfillment,pickup_point_id,pickup_code,address,phone,subtotal,delivery_fee,total,payment_method,payment_status,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    params: [
      id,
      user.id,
      status,
      fulfillment,
      pickupId,
      pickupCode,
      address,
      phone,
      subtotal,
      fee,
      subtotal + fee,
      method,
      "Pending",
      key,
      now,
    ],
  });
  statements.push({
    sql: "UPDATE orders SET policies_acknowledged=1 WHERE id=?",
    params: [id],
  });
  const sellerOrderIds = new Map();
  for (const [sid, group] of sellerGroups) {
    const a = arrangements.get(sid),
      subid = uid("sale");
    sellerOrderIds.set(sid, subid);
    const sub = group.reduce((n, i) => n + i.product.price * i.quantity, 0);
    statements.push({
      sql: "INSERT INTO seller_orders(id,order_id,seller_id,status,fulfillment,pickup_point_id,pickup_code,address,phone,subtotal,delivery_fee,total,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      params: [
        subid,
        id,
        sid,
        status,
        a.fulfillment,
        a.pickupPointId,
        a.fulfillment === "delivery"
          ? null
          : crypto.randomUUID().slice(0, 8).toUpperCase(),
        a.address,
        a.phone,
        sub,
        a.fee,
        sub + a.fee,
        now,
      ],
    });
    statements.push({
      sql: "INSERT INTO notifications(id,user_id,title,message,link,created_at) VALUES(?,?,?,?,?,?)",
      params: [
        uid("notice"),
        sid,
        "New seller order",
        `New order ${id} requires your attention.`,
        "seller.html",
        now,
      ],
    });
  }
  for (const { product: p, quantity } of selected)
    statements.push({
      sql: "INSERT INTO order_items(id,order_id,product_id,name,price,quantity,image,components,seller_id,seller_order_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
      params: [
        uid("item"),
        id,
        p.id,
        p.name,
        p.price,
        quantity,
        p.image,
        JSON.stringify(
          p.components.map((c) => ({
            productId: c.productId,
            quantity: c.quantity,
          })),
        ),
        p.sellerId,
        sellerOrderIds.get(p.sellerId),
      ],
    });
  for (const [productId, quantity] of needs) {
    statements.push({
      sql: "UPDATE products SET stock=stock-? WHERE id=?",
      params: [quantity, productId],
    });
    statements.push({
      sql: "INSERT INTO inventory_transactions(id,product_id,actor_id,order_id,delta,note,created_at) VALUES(?,?,?,?,?,?,?)",
      params: [
        uid("inv"),
        productId,
        user.id,
        id,
        -quantity,
        "Checkout reservation",
        now,
      ],
    });
  }
  statements.push({
    sql: "INSERT INTO payments(id,order_id,method,status,amount,is_sandbox,updated_at) VALUES(?,?,?,?,?,?,?)",
    params: [uid("pay"), id, method, "Pending", subtotal + fee, 1, now],
  });
  statements.push({
    sql: "INSERT INTO order_status_history(id,order_id,actor_id,status,note,created_at) VALUES(?,?,?,?,?,?)",
    params: [uid("hist"), id, user.id, status, "Order placed", now],
  });
  statements.push({
    sql: "DELETE FROM cart_items WHERE cart_id IN (SELECT id FROM carts WHERE user_id=?)",
    params: [user.id],
  });
  try {
    await db.batch(statements);
  } catch (error) {
    const duplicate = await db.query(
      "SELECT id FROM orders WHERE user_id=? AND idempotency_key=?",
      [user.id, key],
    );
    if (duplicate.length)
      return (await getOrders(db, { id: duplicate[0].id }))[0];
    if (/check|constraint|transaction_guards/i.test(error.message))
      fail(
        409,
        "Inventory or prices changed during checkout. Refresh your cart and try again.",
      );
    throw error;
  }
  return (await getOrders(db, { id }))[0];
}

export function normalizeStatus(value) {
  return (
    {
      pending: "Pending",
      confirmed: "Confirmed",
      processing: "Processing",
      ready: "Ready for Pickup",
      ready_for_pickup: "Ready for Pickup",
      completed: "Completed",
      cancelled: "Cancelled",
      canceled: "Cancelled",
    }[String(value).toLowerCase()] || value
  );
}

export async function changeOrderStatus(
  db,
  user,
  order,
  next,
  { pickup = false } = {},
) {
  next = normalizeStatus(next);
  const flow =
    order.fulfillment === "pickup"
      ? ["Pending", "Confirmed", "Processing", "Ready for Pickup", "Completed"]
      : ["Pending", "Confirmed", "Processing", "Completed"];
  if (next === order.status) return order;
  if (["Completed", "Cancelled"].includes(order.status))
    fail(409, "This order is already closed.");
  if (
    user.role === "buyer" &&
    (next !== "Cancelled" || !["Pending", "Confirmed"].includes(order.status))
  )
    fail(403, "You can only cancel an order before processing begins.");
  if (user.role === "staff" && !pickup)
    fail(403, "Pickup staff must verify a collection code.");
  if (next === "Completed" && order.fulfillment === "pickup" && !pickup)
    fail(409, "Verify the pickup code to complete collection.");
  if (
    next !== "Cancelled" &&
    flow.indexOf(next) !== flow.indexOf(order.status) + 1
  )
    fail(409, "Move the order to the next stage in sequence.");
  if (
    next !== "Cancelled" &&
    order.paymentMethod !== "cod" &&
    order.paymentStatus !== "Paid"
  )
    fail(409, "Payment must be confirmed before this order can proceed.");
  if (next === "Ready for Pickup" && order.fulfillment !== "pickup")
    fail(409, "Delivery orders do not use campus pickup.");
  const now = iso(),
    statements = [],
    mutation = uid("mutation");
  let paymentStatus = order.paymentStatus;
  if (next === "Cancelled") {
    const restore = new Map();
    for (const item of order.items) {
      const parts = item.components?.length
        ? item.components
        : [{ productId: item.productId, quantity: 1 }];
      for (const part of parts)
        restore.set(
          part.productId,
          (restore.get(part.productId) || 0) + part.quantity * item.quantity,
        );
    }
    for (const [productId, quantity] of restore) {
      statements.push({
        sql: "UPDATE products SET stock=stock+? WHERE id=?",
        params: [quantity, productId],
      });
      statements.push({
        sql: "INSERT INTO inventory_transactions(id,product_id,actor_id,order_id,delta,note,created_at) VALUES(?,?,?,?,?,?,?)",
        params: [
          uid("inv"),
          productId,
          user.id,
          order.id,
          quantity,
          "Order cancellation: stock restored",
          now,
        ],
      });
    }
    if (paymentStatus === "Paid") paymentStatus = "Refunded";
  }
  if (next === "Completed" && order.paymentMethod === "cod")
    paymentStatus = "Paid";
  // Claim the transition before restoring inventory. A concurrent PostgreSQL
  // UPDATE rechecks the old status after waiting for the row lock; only one
  // caller can leave its own token. The guard rolls back a losing batch.
  statements.unshift({
    sql: "UPDATE orders SET status=?,payment_status=?,mutation_token=? WHERE id=? AND status=? AND payment_status=?",
    params: [
      next,
      paymentStatus,
      mutation,
      order.id,
      order.status,
      order.paymentStatus,
    ],
  });
  const claim = [];
  stockGuard(
    claim,
    order.id,
    "EXISTS(SELECT 1 FROM orders WHERE id=? AND mutation_token=?)",
    [order.id, mutation],
  );
  statements.splice(1, 0, ...claim);
  statements.push({
    sql: "UPDATE payments SET status=?,updated_at=? WHERE order_id=?",
    params: [paymentStatus, now, order.id],
  });
  statements.push({
    sql: "INSERT INTO order_status_history(id,order_id,actor_id,status,note,created_at) VALUES(?,?,?,?,?,?)",
    params: [
      uid("hist"),
      order.id,
      user.id,
      next,
      pickup
        ? "Pickup code verified"
        : next === "Cancelled" && paymentStatus === "Refunded"
          ? "Sandbox refund recorded"
          : "Status updated",
      now,
    ],
  });
  if (pickup)
    statements.push({
      sql: "INSERT INTO pickup_verifications(id,order_id,staff_id,created_at) VALUES(?,?,?,?)",
      params: [uid("verify"), order.id, user.id, now],
    });
  try {
    await db.batch(statements);
  } catch (error) {
    if (/constraint|transaction_guards/i.test(error.message))
      fail(409, "The order changed. Refresh and try again.");
    throw error;
  }
  return (await getOrders(db, { id: order.id }))[0];
}

// Seller views contain only that seller's fulfilment and item snapshots. Parent
// totals and other sellers' products are deliberately absent from this query.
export async function getSellerOrders(
  db,
  { sellerId, orderId, id, orderIds } = {},
) {
  const filters = [],
    params = [];
  for (const [column, value] of [
    ["s.seller_id", sellerId],
    ["s.order_id", orderId],
    ["s.id", id],
  ])
    if (value) {
      filters.push(column + "=?");
      params.push(value);
    }
  if (orderIds?.length) {
    filters.push(`s.order_id IN (${orderIds.map(() => "?").join(",")})`);
    params.push(...orderIds);
  }
  const rows = await db.query(
    `SELECT s.*,u.name AS seller_name,b.name AS customer_name,o.user_id,o.is_sample,o.payment_method,o.payment_status AS parent_payment_status,pp.name AS pickup_point_name,pp.address AS pickup_point_address,pp.instructions AS pickup_point_instructions,pp.hours AS pickup_point_hours,pp.active AS pickup_point_active FROM seller_orders s JOIN users u ON u.id=s.seller_id JOIN orders o ON o.id=s.order_id JOIN users b ON b.id=o.user_id LEFT JOIN pickup_points pp ON pp.id=s.pickup_point_id ${filters.length ? "WHERE " + filters.join(" AND ") : ""} ORDER BY s.created_at DESC`,
    params,
  );
  if (!rows.length) return [];
  const items = await db.query(
    `SELECT * FROM order_items WHERE seller_order_id IN (${rows.map(() => "?").join(",")})`,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({
    id: r.id,
    orderId: r.order_id,
    sellerId: r.seller_id,
    sellerName: r.seller_name,
    userId: r.user_id,
    customerName: r.customer_name,
    isSample: !!r.is_sample,
    status: r.status,
    fulfillment: r.fulfillment === "handover" ? "pickup" : r.fulfillment,
    originalFulfillment: r.fulfillment,
    pickupPointId: r.pickup_point_id,
    pickupPoint: r.pickup_point_id
      ? {
          id: r.pickup_point_id,
          name: r.pickup_point_name,
          address: r.pickup_point_address,
          instructions: r.pickup_point_instructions,
          hours: r.pickup_point_hours,
          active: !!r.pickup_point_active,
        }
      : null,
    pickupCode: r.pickup_code,
    address: r.address,
    phone: r.phone,
    subtotal: Number(r.subtotal),
    deliveryFee: Number(r.delivery_fee),
    total: Number(r.total),
    paymentMethod: r.payment_method,
    paymentStatus: r.payment_status,
    parentPaymentStatus: r.parent_payment_status,
    cancellationReason: r.cancellation_reason,
    createdAt: r.created_at,
    items: items
      .filter((i) => i.seller_order_id === r.id)
      .map((i) => ({
        id: i.id,
        productId: i.product_id,
        sellerId: i.seller_id,
        sellerOrderId: i.seller_order_id,
        name: i.name,
        price: Number(i.price),
        quantity: Number(i.quantity),
        image: i.image,
        components: JSON.parse(i.components || "[]"),
      })),
  }));
}

const parentSummarySql = `UPDATE orders SET status=CASE
 WHEN NOT EXISTS(SELECT 1 FROM seller_orders s WHERE s.order_id=orders.id AND s.status<>'Cancelled') THEN 'Cancelled'
 WHEN NOT EXISTS(SELECT 1 FROM seller_orders s WHERE s.order_id=orders.id AND s.status NOT IN ('Completed','Cancelled')) THEN 'Completed'
 WHEN EXISTS(SELECT 1 FROM seller_orders s WHERE s.order_id=orders.id AND s.status='Pending') THEN 'Pending'
 WHEN EXISTS(SELECT 1 FROM seller_orders s WHERE s.order_id=orders.id AND s.status='Confirmed') THEN 'Confirmed'
 WHEN EXISTS(SELECT 1 FROM seller_orders s WHERE s.order_id=orders.id AND s.status='Processing') THEN 'Processing'
 ELSE 'Ready for Pickup' END WHERE id=? AND EXISTS(SELECT 1 FROM seller_orders s WHERE s.order_id=orders.id)`;

export async function syncParentOrder(db, orderId) {
  // Claim the parent row before the aggregate statement. PostgreSQL then reads
  // sibling states from a fresh statement snapshot after any preceding writer.
  await db.batch([
    {
      sql: "UPDATE orders SET mutation_token=? WHERE id=?",
      params: [uid("sync"), orderId],
    },
    { sql: parentSummarySql, params: [orderId] },
  ]);
}

export async function changeSellerOrderStatus(
  db,
  user,
  order,
  next,
  { note = "", pickup = false, override = false, extraStatements = [] } = {},
) {
  next = normalizeStatus(next);
  if (
    user.role !== "admin" &&
    !(user.role === "staff" && pickup) &&
    user.id !== order.sellerId &&
    user.id !== order.userId
  )
    fail(403, "You cannot change this seller order.");
  if (
    user.role === "staff" &&
    (!pickup || next !== "Completed" || order.status !== "Ready for Pickup")
  )
    fail(
      403,
      "Pickup staff may only complete a ready seller order with its code.",
    );
  if (next === order.status) {
    if (extraStatements.length)
      fail(409, "The seller order changed. Refresh the case before retrying.");
    return order;
  }
  if (["Completed", "Cancelled"].includes(order.status))
    fail(409, "This seller order is already closed.");
  const isBuyer = user.id === order.userId && user.role !== "admin";
  if (
    isBuyer &&
    (next !== "Cancelled" || !["Pending", "Confirmed"].includes(order.status))
  )
    fail(
      403,
      "Request seller review to cancel an order after processing begins.",
    );
  if (next === "Cancelled")
    note = textValue(note, "Cancellation reason", 5, 1000);
  const flow =
    order.fulfillment === "delivery"
      ? ["Pending", "Confirmed", "Processing", "Completed"]
      : ["Pending", "Confirmed", "Processing", "Ready for Pickup", "Completed"];
  if (
    next !== "Cancelled" &&
    flow.indexOf(next) !== flow.indexOf(order.status) + 1
  )
    fail(409, "Move the seller order to the next stage in sequence.");
  if (
    next === "Cancelled" &&
    !override &&
    !["Pending", "Confirmed"].includes(order.status)
  )
    fail(409, "A processed order requires a reviewed cancellation request.");
  if (next === "Completed" && order.fulfillment !== "delivery" && !pickup)
    fail(409, "Verify the buyer pickup code to complete handover.");
  if (
    next !== "Cancelled" &&
    order.paymentMethod !== "cod" &&
    order.paymentStatus !== "Paid"
  )
    fail(409, "Payment must be confirmed before fulfilment.");
  const mutation = uid("change"),
    now = iso(),
    statements = [
      {
        sql: "UPDATE orders SET mutation_token=? WHERE id=?",
        params: [mutation, order.orderId],
      },
      {
        sql: "UPDATE seller_orders SET status=?,cancellation_reason=?,mutation_token=? WHERE id=? AND status=?",
        params: [
          next,
          next === "Cancelled" ? note : "",
          mutation,
          order.id,
          order.status,
        ],
      },
    ];
  stockGuard(
    statements,
    order.id,
    "EXISTS(SELECT 1 FROM seller_orders WHERE id=? AND mutation_token=?)",
    [order.id, mutation],
  );
  if (next === "Cancelled") {
    const restore = new Map();
    for (const item of order.items)
      for (const part of item.components?.length
        ? item.components
        : [{ productId: item.productId, quantity: 1 }])
        restore.set(
          part.productId,
          (restore.get(part.productId) || 0) + part.quantity * item.quantity,
        );
    for (const [pid, quantity] of restore) {
      statements.push({
        sql: "UPDATE products SET stock=stock+? WHERE id=?",
        params: [quantity, pid],
      });
      statements.push({
        sql: "INSERT INTO inventory_transactions(id,product_id,actor_id,order_id,delta,note,created_at) VALUES(?,?,?,?,?,?,?)",
        params: [
          uid("inv"),
          pid,
          user.id,
          order.orderId,
          quantity,
          "Seller order cancellation: " + note,
          now,
        ],
      });
    }
  }
  statements.push({
    sql: "INSERT INTO order_status_history(id,order_id,actor_id,status,note,created_at) VALUES(?,?,?,?,?,?)",
    params: [
      uid("hist"),
      order.orderId,
      user.id,
      next,
      `Seller ${order.sellerName}: ${note || "Status updated"}`,
      now,
    ],
  });
  statements.push({
    sql: "INSERT INTO notifications(id,user_id,title,message,link,created_at) VALUES(?,?,?,?,?,?)",
    params: [
      uid("notice"),
      order.userId,
      "Order status updated",
      `${order.id}: ${next}${note ? " — " + note : ""}`,
      "orders.html",
      now,
    ],
  });
  statements.push({ sql: parentSummarySql, params: [order.orderId] });
  if (order.paymentMethod === "cod") {
    if (next === "Completed")
      statements.push({
        sql: "UPDATE seller_orders SET payment_status='Paid' WHERE id=?",
        params: [order.id],
      });
    statements.push({
      sql: `UPDATE orders SET payment_status=CASE
      WHEN EXISTS(SELECT 1 FROM seller_orders s WHERE s.order_id=orders.id AND s.payment_status='Paid')
       AND NOT EXISTS(SELECT 1 FROM seller_orders s WHERE s.order_id=orders.id AND s.status<>'Cancelled' AND s.payment_status<>'Paid') THEN 'Paid'
      WHEN EXISTS(SELECT 1 FROM seller_orders s WHERE s.order_id=orders.id AND s.payment_status='Paid') THEN 'Partially paid'
      ELSE 'Pending' END WHERE id=?`,
      params: [order.orderId],
    });
    statements.push({
      sql: "UPDATE payments SET status=(SELECT payment_status FROM orders WHERE orders.id=payments.order_id),updated_at=? WHERE order_id=?",
      params: [now, order.orderId],
    });
  }

  if (user.role === "admin")
    statements.push({
      sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
      params: [
        uid("audit"),
        user.id,
        "seller_order_status",
        order.id,
        JSON.stringify({
          from: order.status,
          to: next,
          reason: note || "Pickup code verified",
          reviewedCancellation: override,
        }),
        now,
      ],
    });
  // Case guards and the stock/status mutation commit together. A rejected or
  // concurrently reviewed case cannot leave an already cancelled seller order.
  statements.push(...extraStatements);

  try {
    await db.batch(statements);
  } catch (error) {
    if (/constraint|transaction_guards/i.test(error.message))
      fail(409, "This seller order changed. Refresh and retry.");
    throw error;
  }
  return (await getSellerOrders(db, { id: order.id }))[0];
}
