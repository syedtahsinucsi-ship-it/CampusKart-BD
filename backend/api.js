import { createAuthentication } from "./auth.js";
import { CAMPUS_ADDRESS } from "./config.js";
import { queueOrderEmail, getEmailStatus } from "./order-email.js";
import { handleMarketplace } from "./marketplace.js";
import { handleReturns } from "./returns.js";
import {
  ApiError,
  fail,
  uid,
  iso,
  safeUser,
  integer,
  textValue,
  itemsValue,
  fulfillmentOptionsValue,
  getProducts,
  getPickupPoints,
  getOrders,
  getSellerOrders,
  changeSellerOrderStatus,
  checkout,
  changeOrderStatus,
} from "./services.js";

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...headers,
    },
  });
const rowObject = (rows) => rows[0] || null;

export function createApi({
  db,
  secret,
  mode = "production",
  authConfig,
  sendMail,
}) {
  if (!secret || secret.length < 32)
    throw new Error("JWT_SECRET must contain at least 32 characters.");
  const demoMode = mode === "demo";
  const auth = createAuthentication({
    db,
    secret,
    demoMode,
    json,
    config: authConfig,
    sendMail,
  });
  const { emailVerificationRequired } = auth.registration;
  let emailQueueIssue = "";
  async function execute(request) {
    try {
      const url = new URL(request.url),
        path = url.pathname.replace(/\/$/, "") || "/",
        method = request.method.toUpperCase();
      if (method === "OPTIONS") return new Response(null, { status: 204 });
      if (!["GET", "HEAD"].includes(method)) {
        const origin = request.headers.get("origin");
        if (
          request.headers.get("sec-fetch-site") === "cross-site" ||
          (origin && origin !== url.origin)
        )
          fail(403, "Requests must come from this website.");
      }
      const user = await auth.currentUser(request);
      const needAccount = () => {
        if (!user) fail(401, "Please sign in to continue.");
        if (!auth.satisfiesEmailRequirement(user))
          fail(403, "Verify your university email to continue.");
        if (user.account_status !== "active")
          fail(403, "This account is suspended.");
        return user;
      };
      const needUser = () => {
        needAccount();
        if (user.membership_status !== "approved")
          fail(
            403,
            "Your UCSI Bangladesh Campus membership must be approved by an administrator before using marketplace features.",
          );
        return user;
      };
      const needAdmin = () => {
        needUser();
        if (user.role !== "admin")
          fail(403, "Administrator access is required.");
        return user;
      };
      const needStaff = () => {
        needUser();
        if (!["admin", "staff"].includes(user.role))
          fail(403, "Pickup staff access is required.");
        return user;
      };
      let parsedBody;
      async function body() {
        if (parsedBody) return parsedBody;
        const raw = await request.text();
        if (Buffer.byteLength(raw) > 3 * 1024 * 1024)
          fail(413, "The request is too large.");
        try {
          const data = raw ? JSON.parse(raw) : {};
          if (!data || Array.isArray(data) || typeof data !== "object")
            fail(400, "Send a JSON object.");
          parsedBody = data;
          return data;
        } catch {
          fail(400, "Send a valid JSON request.");
        }
      }
      async function findOrder(id) {
        needUser();
        if (user.role === "staff")
          fail(403, "Pickup staff can access the pickup queue only.");
        const order = (await getOrders(db, { id }))[0];
        if (!order) fail(404, "Order not found.");
        if (user.role === "buyer" && order.userId !== user.id)
          fail(403, "You can only view your own orders.");
        return order;
      }

      const context = {
        db,
        user,
        request,
        url,
        path,
        method,
        body,
        json,
        needUser,
        needAccount,
        needAdmin,
        registration: auth.registration,
        demoMode,
      };
      if (path === "/api/account/membership" && method === "GET") {
        needAccount();
        return json({
          membershipStatus: user.membership_status,
          emailVerified: !!user.email_verified,
          classification: user.classification,
          email: user.email,
          message:
            user.membership_status === "approved"
              ? "Your campus membership is approved."
              : user.membership_status === "rejected"
                ? "Campus membership was not approved. Contact the administrator for review."
                : emailVerificationRequired
                  ? "Email ownership is verified. An administrator must now confirm your UCSI Bangladesh Campus membership before marketplace access."
                  : "An administrator must confirm your UCSI Bangladesh Campus membership before marketplace access.",
        });
      }
      if (path === "/api/admin/email-status" && method === "GET") {
        needAdmin();
        return json({
          ...(await getEmailStatus(db, { config: authConfig, sendMail })),
          queueIssue: emailQueueIssue,
        });
      }
      if (path === "/api/admin/email-status/retry" && method === "POST") {
        needAdmin();
        const data = await body(),
          id = textValue(data.id, "Email record", 1, 120);
        const retry = await db.query(
          "UPDATE email_outbox SET status='pending',attempts=0,next_attempt_at=?,last_error='',updated_at=? WHERE id=? AND status='failed' RETURNING id",
          [iso(), iso(), id],
        );
        if (!retry.length)
          fail(
            409,
            "Only a failed email can be retried. Accepted, fictional, pending or active deliveries are not resent.",
          );
        await db.query(
          "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
          [
            uid("audit"),
            user.id,
            "email_retry_requested",
            id,
            "Administrator reset a failed email for bounded SMTP retry.",
            iso(),
          ],
        );
        return json({
          ok: true,
          message:
            "The email is queued for retry. Delivery has not yet been confirmed.",
        });
      }
      const authResponse = await auth.handle(context);
      if (authResponse) return authResponse;
      const marketplaceResponse = await handleMarketplace(context);
      if (marketplaceResponse) return marketplaceResponse;
      const returnsResponse = await handleReturns(context);
      if (returnsResponse) return returnsResponse;

      if (path === "/api/health" && method === "GET") {
        await db.query("SELECT 1 AS ready");
        return json({
          ok: true,
          service: "CampusKart BD Simple API",
          paymentMode: "sandbox",
          demoMode,
        });
      }
      if (path === "/api/bootstrap" && method === "GET") {
        const [products, categories, pickupPoints] = await Promise.all([
          getProducts(db, { emailVerificationRequired }),
          db.query("SELECT * FROM categories ORDER BY name"),
          getPickupPoints(db),
        ]);
        return json({
          products,
          categories,
          bundles: products.filter((p) => p.isBundle),
          pickupPoints,
          user: safeUser(user),
          demoMode,
          paymentMode: "sandbox",
          registration: auth.registration,
          campusAddress: CAMPUS_ADDRESS,
        });
      }
      if (path === "/api/profile" && method === "PATCH") {
        needAccount();
        const data = await body(),
          name = textValue(data.name, "Name", 2, 100),
          phone = data.phone ? textValue(data.phone, "Phone", 7, 30) : "";
        await db.query("UPDATE users SET name=?,phone=? WHERE id=?", [
          name,
          phone,
          user.id,
        ]);
        return json({ user: safeUser({ ...user, name, phone }) });
      }
      if (path === "/api/addresses" && method === "GET") {
        needUser();
        return json({
          addresses: await db.query(
            "SELECT id,label,address,phone FROM addresses WHERE user_id=?",
            [user.id],
          ),
        });
      }
      if (path === "/api/addresses" && method === "POST") {
        needUser();
        const data = await body(),
          address = {
            id: uid("address"),
            label: textValue(data.label, "Label", 1, 80),
            address: textValue(data.address, "Address", 8, 400),
            phone: textValue(data.phone, "Phone", 7, 30),
          };
        await db.query(
          "INSERT INTO addresses(id,user_id,label,address,phone) VALUES(?,?,?,?,?)",
          [address.id, user.id, address.label, address.address, address.phone],
        );
        return json({ address }, 201);
      }
      const addressMatch = path.match(/^\/api\/addresses\/([^/]+)$/);
      if (addressMatch && ["PATCH", "DELETE"].includes(method)) {
        needUser();
        const existing = (
          await db.query(
            "SELECT id,label,address,phone FROM addresses WHERE id=? AND user_id=?",
            [addressMatch[1], user.id],
          )
        )[0];
        if (!existing) fail(404, "Saved address not found.");
        if (method === "DELETE") {
          await db.query("DELETE FROM addresses WHERE id=? AND user_id=?", [
            existing.id,
            user.id,
          ]);
          return json({ ok: true });
        }
        const data = await body();
        const address = {
          id: existing.id,
          label: textValue(data.label ?? existing.label, "Label", 1, 80),
          address: textValue(
            data.address ?? existing.address,
            "Address",
            8,
            400,
          ),
          phone: textValue(data.phone ?? existing.phone, "Phone", 7, 30),
        };
        await db.query(
          "UPDATE addresses SET label=?,address=?,phone=? WHERE id=? AND user_id=?",
          [address.label, address.address, address.phone, address.id, user.id],
        );
        return json({ address });
      }

      if (path === "/api/products" && method === "GET") {
        let products = await getProducts(db, { emailVerificationRequired });
        const q = (url.searchParams.get("search") || "").toLowerCase(),
          cat = url.searchParams.get("category"),
          sort = url.searchParams.get("sort");
        if (q)
          products = products.filter((p) =>
            `${p.name} ${p.description} ${p.category}`
              .toLowerCase()
              .includes(q),
          );
        if (cat && cat !== "all")
          products = products.filter(
            (p) => p.category === cat || p.categoryId === cat,
          );
        if (url.searchParams.get("inStock") === "true")
          products = products.filter((p) => p.stock > 0);
        if (url.searchParams.get("discount") === "true")
          products = products.filter((p) => p.originalPrice > p.price);
        const min = Number(url.searchParams.get("minPrice") || 0),
          max = Number(url.searchParams.get("maxPrice") || Infinity),
          rating = Number(url.searchParams.get("rating") || 0);
        products = products.filter(
          (p) => p.price >= min && p.price <= max && p.rating >= rating,
        );
        if (
          ["price-asc", "price_low", "priceLow", "low-to-high"].includes(sort)
        )
          products.sort((a, b) => a.price - b.price);
        if (
          ["price-desc", "price_high", "priceHigh", "high-to-low"].includes(
            sort,
          )
        )
          products.sort((a, b) => b.price - a.price);
        if (["rating", "highest-rated"].includes(sort))
          products.sort((a, b) => b.rating - a.rating);
        if (["popular", "popularity"].includes(sort))
          products.sort(
            (a, b) => b.soldCount - a.soldCount || a.id.localeCompare(b.id),
          );
        if (sort === "newest")
          products.sort(
            (a, b) =>
              Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
              a.id.localeCompare(b.id),
          );
        const total = products.length,
          page = integer(url.searchParams.get("page") || 1, "Page", 1, 10000),
          limit = integer(
            url.searchParams.get("limit") || 100,
            "Limit",
            1,
            100,
          );
        return json({
          products: products.slice((page - 1) * limit, page * limit),
          total,
          page,
          limit,
        });
      }
      if (path === "/api/bundles" && method === "GET")
        return json({
          bundles: (await getProducts(db, { emailVerificationRequired })).filter((p) => p.isBundle),
        });
      if (path === "/api/categories" && method === "GET")
        return json({
          categories: await db.query("SELECT * FROM categories ORDER BY name"),
        });
      if (path === "/api/pickup-points" && method === "GET")
        return json({ pickupPoints: await getPickupPoints(db) });
      const productMatch = path.match(/^\/api\/products\/([^/]+)$/);
      if (productMatch && method === "GET") {
        const product = (await getProducts(db, { emailVerificationRequired })).find(
          (p) => p.id === productMatch[1],
        );
        if (!product) fail(404, "Product not found.");
        product.reviews = (
          await db.query(
            "SELECT r.*,u.name FROM reviews r JOIN users u ON u.id=r.user_id WHERE r.product_id=? AND r.visible=1 ORDER BY r.created_at DESC",
            [product.id],
          )
        ).map((r) => ({
          id: r.id,
          name: r.name,
          rating: r.rating,
          comment: r.comment,
          createdAt: r.created_at,
          verified: true,
        }));
        return json({ product });
      }
      const reviewMatch = path.match(/^\/api\/products\/([^/]+)\/reviews$/);
      if (reviewMatch && method === "POST") {
        needUser();
        const data = await body(),
          productId = reviewMatch[1],
          rating = integer(data.rating, "Rating", 1, 5),
          comment = textValue(data.comment, "Review", 5, 1200);
        const eligible = await db.query(
          "SELECT oi.id FROM order_items oi JOIN orders o ON o.id=oi.order_id LEFT JOIN seller_orders so ON so.id=oi.seller_order_id WHERE oi.product_id=? AND o.user_id=? AND (so.status='Completed' OR (oi.seller_order_id IS NULL AND o.status='Completed'))",
          [productId, user.id],
        );
        if (!eligible.length)
          fail(403, "Reviews are available after a completed purchase.");
        if (
          (
            await db.query(
              "SELECT id FROM reviews WHERE user_id=? AND product_id=?",
              [user.id, productId],
            )
          ).length
        )
          fail(409, "You have already reviewed this product.");
        await db.query(
          "INSERT INTO reviews(id,product_id,user_id,rating,comment,created_at) VALUES(?,?,?,?,?,?)",
          [uid("review"), productId, user.id, rating, comment, iso()],
        );
        return json({ ok: true }, 201);
      }

      if (path === "/api/cart" && method === "GET") {
        needUser();
        const rows = await db.query(
            "SELECT ci.product_id,ci.quantity FROM cart_items ci JOIN carts c ON c.id=ci.cart_id WHERE c.user_id=?",
            [user.id],
          ),
          products = await getProducts(db, { emailVerificationRequired });
        const items = rows
          .map((i) => ({
            productId: i.product_id,
            quantity: i.quantity,
            product: products.find((p) => p.id === i.product_id),
          }))
          .filter((i) => i.product);
        return json({
          items,
          subtotal: items.reduce((s, i) => s + i.product.price * i.quantity, 0),
        });
      }
      if (path === "/api/cart" && method === "PUT") {
        needUser();
        const data = await body(),
          items =
            Array.isArray(data.items) && !data.items.length
              ? []
              : itemsValue(data.items),
          products = await getProducts(db, { emailVerificationRequired });
        for (const item of items) {
          const p = products.find((p) => p.id === item.productId);
          if (!p || p.stock < item.quantity)
            fail(409, `Not enough stock for ${p?.name || "a product"}.`);
        }
        const cartId = `cart-${user.id}`,
          statements = [
            {
              sql: "INSERT INTO carts(id,user_id,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET updated_at=excluded.updated_at",
              params: [cartId, user.id, iso()],
            },
            { sql: "DELETE FROM cart_items WHERE cart_id=?", params: [cartId] },
          ];
        for (const item of items)
          statements.push({
            sql: "INSERT INTO cart_items(cart_id,product_id,quantity) VALUES(?,?,?)",
            params: [cartId, item.productId, item.quantity],
          });
        await db.batch(statements);
        return json({
          items: items.map((i) => ({
            ...i,
            product: products.find((p) => p.id === i.productId),
          })),
          subtotal: items.reduce(
            (s, i) =>
              s + products.find((p) => p.id === i.productId).price * i.quantity,
            0,
          ),
        });
      }
      if (path === "/api/wishlist" && method === "GET") {
        needUser();
        const ids = (
          await db.query("SELECT product_id FROM wishlist WHERE user_id=?", [
            user.id,
          ])
        ).map((r) => r.product_id);
        return json({
          products: (await getProducts(db, { emailVerificationRequired })).filter((p) => ids.includes(p.id)),
        });
      }
      if (path === "/api/wishlist" && method === "POST") {
        needUser();
        const { productId } = await body();
        if (
          !(await db.query("SELECT id FROM products WHERE id=?", [productId]))
            .length
        )
          fail(404, "Product not found.");
        const found = (
          await db.query(
            "SELECT product_id FROM wishlist WHERE user_id=? AND product_id=?",
            [user.id, productId],
          )
        ).length;
        await db.query(
          found
            ? "DELETE FROM wishlist WHERE user_id=? AND product_id=?"
            : "INSERT INTO wishlist(user_id,product_id) VALUES(?,?)",
          [user.id, productId],
        );
        return json({ saved: !found });
      }

      if (path === "/api/orders" && method === "GET") {
        needUser();
        if (user.role === "staff")
          fail(403, "Pickup staff can access the pickup queue only.");
        return json({
          orders: await getOrders(db, {
            userId: user.role === "buyer" ? user.id : undefined,
          }),
        });
      }
      if (path === "/api/orders" && method === "POST") {
        needUser();
        if (user.role === "staff")
          fail(403, "Pickup staff cannot place orders.");
        return json({ order: await checkout(db, user, await body(), { emailVerificationRequired }) }, 201);
      }
      const orderMatch = path.match(/^\/api\/orders\/([^/]+)$/);
      if (orderMatch && method === "GET")
        return json({ order: await findOrder(orderMatch[1]) });
      const statusMatch = path.match(/^\/api\/orders\/([^/]+)\/status$/);
      if (statusMatch && method === "PATCH") {
        const order = await findOrder(statusMatch[1]),
          data = await body();
        if (order.sellerOrders?.length)
          fail(
            409,
            "Manage each seller order separately, or use the cancellation request workflow.",
          );
        return json({
          order: await changeOrderStatus(db, user, order, data.status, {
            reason: data.reason,
          }),
        });
      }
      const payMatch = path.match(/^\/api\/orders\/([^/]+)\/pay$/);
      if (payMatch && method === "POST") {
        const order = await findOrder(payMatch[1]),
          data = await body();
        if (!demoMode)
          fail(503, "Live payment credentials are not configured.");
        if (user.role !== "buyer" && user.role !== "admin")
          fail(403, "This payment cannot be changed by pickup staff.");
        if (order.status === "Cancelled" || order.status === "Completed")
          fail(409, "This order is closed.");
        if (order.paymentMethod === "cod")
          fail(400, "Cash orders are paid on collection or delivery.");
        if (order.paymentStatus === "Paid")
          return json({
            order,
            mode: "sandbox",
            message: "Payment already confirmed.",
          });
        if (!["success", "failure"].includes(data.scenario))
          fail(400, "Choose sandbox success or failure.");
        const paymentStatus = data.scenario === "success" ? "Paid" : "Failed",
          status = data.scenario === "success" ? "Confirmed" : "Pending",
          now = iso();
        // The server is the sandbox provider; no client-supplied amount or
        // payment state is accepted. Live provider callbacks are future work.
        const mutation = uid("payment"),
          guard = uid("guard");
        try {
          await db.batch([
            {
              sql: "UPDATE orders SET payment_status=?,status=?,mutation_token=? WHERE id=? AND status=? AND payment_status=?",
              params: [
                paymentStatus,
                status,
                mutation,
                order.id,
                order.status,
                order.paymentStatus,
              ],
            },
            {
              sql: "INSERT INTO transaction_guards(id,valid) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM orders WHERE id=? AND mutation_token=?) THEN 1 ELSE 0 END",
              params: [guard, order.id, mutation],
            },
            {
              sql: "DELETE FROM transaction_guards WHERE id=?",
              params: [guard],
            },
            {
              sql: "UPDATE seller_orders SET status=?,payment_status=? WHERE order_id=? AND status IN ('Pending','Confirmed')",
              params: [status, paymentStatus, order.id],
            },
            {
              sql: "UPDATE payments SET status=?,provider_reference=?,updated_at=? WHERE order_id=?",
              params: [paymentStatus, `SANDBOX-${uid("txn")}`, now, order.id],
            },
            {
              sql: "INSERT INTO order_status_history(id,order_id,actor_id,status,note,created_at) VALUES(?,?,?,?,?,?)",
              params: [
                uid("hist"),
                order.id,
                user.id,
                status,
                `Sandbox payment ${data.scenario}`,
                now,
              ],
            },
          ]);
        } catch (error) {
          if (/constraint|transaction_guards/i.test(error.message))
            fail(409, "The order changed. Refresh and try again.");
          throw error;
        }
        return json({
          order: (await getOrders(db, { id: order.id }))[0],
          mode: "sandbox",
          message:
            data.scenario === "success"
              ? "Sandbox payment confirmed. No money was charged."
              : "Sandbox payment failed. You can retry or cancel the order.",
        });
      }
      if (path === "/api/pickup/orders" && method === "GET") {
        needStaff();
        return json({
          orders: (await getSellerOrders(db))
            .filter(
              (order) =>
                order.status === "Ready for Pickup" &&
                order.fulfillment !== "delivery",
            )
            .map((order) =>
              user.role === "staff"
                ? { ...order, address: "", phone: "", pickupCode: null }
                : order,
            ),
        });
      }
      if (path === "/api/pickup/verify" && method === "POST") {
        needStaff();
        const data = await body(),
          code = textValue(data.code, "Pickup code", 4, 100).toUpperCase();
        const row = rowObject(
          await db.query("SELECT id FROM seller_orders WHERE pickup_code=?", [
            code,
          ]),
        );
        if (row) {
          const order = (await getSellerOrders(db, { id: row.id }))[0];
          if (order.status !== "Ready for Pickup")
            fail(409, "Only ready seller orders can be collected.");
          return json({
            order: await changeSellerOrderStatus(db, user, order, "Completed", {
              pickup: true,
            }),
            message:
              "Seller collection verified. Other seller orders keep their own status.",
          });
        }
        // Only pre-migration orders without seller groups use the original code.
        const legacy = rowObject(
          await db.query(
            "SELECT o.id FROM orders o WHERE o.pickup_code=? AND NOT EXISTS(SELECT 1 FROM seller_orders s WHERE s.order_id=o.id)",
            [code],
          ),
        );
        if (!legacy)
          fail(
            404,
            "Pickup code not found. Use the code for the specific seller order.",
          );
        const order = (await getOrders(db, { id: legacy.id }))[0];
        if (order.status !== "Ready for Pickup")
          fail(409, "Only ready orders can be collected.");
        return json({
          order: await changeOrderStatus(db, user, order, "Completed", {
            pickup: true,
          }),
          message: "Collection verified. Order completed.",
        });
      }

      if (path === "/api/admin/overview" && method === "GET") {
        needAdmin();
        const [orders, products, customers] = await Promise.all([
          getOrders(db),
          getProducts(db, { includeInactive: true }),
          db.query("SELECT id FROM users WHERE role='buyer'"),
        ]);
        const valid = orders.filter((o) => o.status !== "Cancelled"),
          paid = valid.filter((o) => orderFinancials(o).paidTotal > 0);
        const totalRevenue = paid.reduce(
            (sum, order) => sum + orderFinancials(order).paidTotal,
            0,
          ),
          low = products.filter(
            (p) => p.active && !p.isBundle && p.stock <= 10,
          );
        const revenueByDay = Array.from({ length: 7 }, (_, i) => {
          const date = new Date(Date.now() - (6 - i) * 86400000)
              .toISOString()
              .slice(0, 10),
            dayOrders = valid.filter((o) => o.createdAt.startsWith(date));
          return {
            date,
            revenue: dayOrders.reduce(
              (sum, order) => sum + orderFinancials(order).paidTotal,
              0,
            ),
            orders: dayOrders.length,
          };
        });
        const top = new Map();
        for (const o of valid)
          for (const item of orderFinancials(o).activeItems) {
            const x = top.get(item.productId) || {
              id: item.productId,
              name: item.name,
              quantity: 0,
              revenue: 0,
            };
            x.quantity += item.quantity;
            if (
              orderFinancials(o).paidItems.some(
                (paidItem) => paidItem.id === item.id,
              )
            )
              x.revenue += item.price * item.quantity;
            top.set(item.productId, x);
          }
        return json({
          stats: {
            totalRevenue,
            totalOrders: orders.length,
            totalProducts: products.filter((p) => p.active).length,
            totalCustomers: customers.length,
            pendingOrders: orders.filter((o) =>
              ["Pending", "Confirmed", "Processing"].includes(o.status),
            ).length,
            lowStockProducts: low.length,
            completedOrders: orders.filter((o) => o.status === "Completed")
              .length,
            averageOrderValue: paid.length
              ? Math.round(totalRevenue / paid.length)
              : 0,
          },
          recentOrders: orders.slice(0, 8),
          revenueByDay,
          topProducts: [...top.values()]
            .sort((a, b) => b.quantity - a.quantity)
            .slice(0, 5),
          lowStockProducts: low,
          revenueBasis: revenueBasis,
        });
      }
      if (path === "/api/admin/orders" && method === "GET") {
        needAdmin();
        return json({ orders: await getOrders(db) });
      }
      if (path === "/api/admin/products" && method === "GET") {
        needAdmin();
        return json({
          products: await getProducts(db, { includeInactive: true }),
        });
      }
      if (path === "/api/admin/products" && method === "POST") {
        needAdmin();
        const data = await body(),
          id = uid("product");
        const product = await validateProduct(db, data);
        const sellerId = await validatedSellerId(db, data.sellerId, emailVerificationRequired);
        await validateImageOwner(db, product.image, sellerId);
        await db.batch([
          {
            sql: "INSERT INTO products(id,name,description,category_id,price,original_price,stock,image,badge,active,created_at,seller_id,fulfillment_options) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            params: [
              id,
              product.name,
              product.description,
              product.categoryId,
              product.price,
              product.originalPrice,
              product.stock,
              product.image,
              product.badge,
              product.active,
              iso(),
              sellerId,
              JSON.stringify(product.fulfillmentOptions),
            ],
          },
          {
            sql: "INSERT INTO inventory_transactions(id,product_id,actor_id,delta,note,created_at) VALUES(?,?,?,?,?,?)",
            params: [
              uid("inv"),
              id,
              user.id,
              product.stock,
              "Initial product stock",
              iso(),
            ],
          },
        ]);
        return json(
          {
            product: (await getProducts(db, { includeInactive: true })).find(
              (p) => p.id === id,
            ),
          },
          201,
        );
      }
      const adminProduct = path.match(/^\/api\/admin\/products\/([^/]+)$/);
      if (adminProduct && ["PATCH", "DELETE"].includes(method)) {
        needAdmin();
        const id = adminProduct[1],
          existing = (await getProducts(db, { includeInactive: true })).find(
            (p) => p.id === id,
          );
        if (!existing) fail(404, "Product not found.");
        if (method === "DELETE") {
          await db.query("UPDATE products SET active=0 WHERE id=?", [id]);
          return json({ ok: true, message: "Product archived." });
        }
        const data = await body(),
          product = await validateProduct(db, {
            ...existing,
            ...data,
            categoryId: data.category || data.categoryId || existing.categoryId,
          });
        if (
          existing.isBundle &&
          Number(data.stock) !== Number(existing.stock) &&
          data.stock !== undefined
        )
          fail(
            400,
            "Bundle inventory is calculated from its component products.",
          );
        const sellerId =
          data.sellerId === undefined
            ? existing.sellerId
            : await validatedSellerId(db, data.sellerId, emailVerificationRequired);
        await validateImageOwner(db, product.image, sellerId);
        if (
          existing.isBundle &&
          sellerId &&
          (
            await db.query(
              "SELECT p.id FROM bundle_items b JOIN products p ON p.id=b.product_id WHERE b.bundle_id=? AND (p.seller_id IS NULL OR p.seller_id<>?)",
              [id, sellerId],
            )
          ).length
        )
          fail(
            409,
            "A bundle and all its component products must belong to the same seller. Assign component ownership first.",
          );
        const delta = product.stock - existing.stock,
          statements = [
            {
              sql: "UPDATE products SET name=?,description=?,category_id=?,price=?,original_price=?,image=?,badge=?,active=?,seller_id=?,fulfillment_options=? WHERE id=?",
              params: [
                product.name,
                product.description,
                product.categoryId,
                product.price,
                product.originalPrice,
                product.image,
                product.badge,
                product.active,
                sellerId,
                JSON.stringify(product.fulfillmentOptions),
                id,
              ],
            },
          ];
        if (!existing.isBundle) {
          statements.push({
            sql: "UPDATE products SET stock=stock+? WHERE id=?",
            params: [delta, id],
          });
          if (delta)
            statements.push({
              sql: "INSERT INTO inventory_transactions(id,product_id,actor_id,delta,note,created_at) VALUES(?,?,?,?,?,?)",
              params: [
                uid("inv"),
                id,
                user.id,
                delta,
                "Product editor stock update",
                iso(),
              ],
            });
        }
        await db.batch(statements);
        return json({
          product: (await getProducts(db, { includeInactive: true })).find(
            (p) => p.id === id,
          ),
        });
      }
      if (path === "/api/admin/inventory" && method === "GET") {
        needAdmin();
        const transactions = await db.query(
          "SELECT i.*,p.name AS product_name FROM inventory_transactions i JOIN products p ON p.id=i.product_id ORDER BY i.created_at DESC LIMIT 100",
        );
        return json({
          products: await getProducts(db, { includeInactive: true }),
          transactions: transactions.map((t) => ({
            id: t.id,
            productId: t.product_id,
            productName: t.product_name,
            delta: t.delta,
            note: t.note,
            createdAt: t.created_at,
          })),
        });
      }
      if (path === "/api/admin/inventory" && method === "POST") {
        needAdmin();
        const data = await body(),
          productId = textValue(data.productId, "Product", 1, 100),
          delta = integer(data.delta, "Stock adjustment", -100000, 100000),
          note = textValue(
            data.note || "Manual stock adjustment",
            "Reason",
            3,
            300,
          );
        if (!delta) fail(400, "Enter a nonzero adjustment.");
        const p = (await getProducts(db, { includeInactive: true })).find(
          (p) => p.id === productId,
        );
        if (!p) fail(404, "Product not found.");
        if (p.isBundle)
          fail(400, "Adjust stock for the products inside the bundle.");
        if (p.stock + delta < 0) fail(409, "Stock cannot be negative.");
        try {
          await db.batch([
            {
              sql: "UPDATE products SET stock=stock+? WHERE id=?",
              params: [delta, productId],
            },
            {
              sql: "INSERT INTO inventory_transactions(id,product_id,actor_id,delta,note,created_at) VALUES(?,?,?,?,?,?)",
              params: [uid("inv"), productId, user.id, delta, note, iso()],
            },
          ]);
        } catch (error) {
          if (/check|constraint/i.test(error.message))
            fail(409, "Stock changed. Refresh and try again.");
          throw error;
        }
        return json({
          product: (await getProducts(db, { includeInactive: true })).find(
            (p) => p.id === productId,
          ),
        });
      }
      if (path === "/api/admin/customers" && method === "GET") {
        needAdmin();
        const rows = await db.query(
          `SELECT u.id,u.name,u.email,u.role,u.created_at,
            (SELECT COUNT(*) FROM orders o WHERE o.user_id=u.id) AS order_count,
            COALESCE((SELECT SUM(s.total) FROM seller_orders s JOIN orders o ON o.id=s.order_id WHERE o.user_id=u.id AND s.payment_status='Paid' AND s.status<>'Cancelled'),0)
            + COALESCE((SELECT SUM(o.total) FROM orders o WHERE o.user_id=u.id AND o.payment_status='Paid' AND o.status<>'Cancelled' AND NOT EXISTS(SELECT 1 FROM seller_orders s WHERE s.order_id=o.id)),0) AS total_spent
           FROM users u WHERE u.role='buyer' ORDER BY u.created_at DESC`,
        );
        return json({
          customers: rows.map((r) => ({
            id: r.id,
            name: r.name,
            email: r.email,
            role: r.role,
            createdAt: r.created_at,
            orderCount: Number(r.order_count),
            totalSpent: Number(r.total_spent),
          })),
        });
      }
      if (path === "/api/admin/reports" && method === "GET") {
        needAdmin();
        let orders = await getOrders(db);
        const from = url.searchParams.get("from"),
          to = url.searchParams.get("to");
        if (from)
          orders = orders.filter((o) => o.createdAt.slice(0, 10) >= from);
        if (to) orders = orders.filter((o) => o.createdAt.slice(0, 10) <= to);
        const paid = orders.filter(
            (order) => orderFinancials(order).paidTotal > 0,
          ),
          revenue = paid.reduce(
            (sum, order) => sum + orderFinancials(order).paidTotal,
            0,
          ),
          summary = {
            revenue,
            orders: orders.length,
            averageOrderValue: paid.length
              ? Math.round(revenue / paid.length)
              : 0,
            itemsSold: paid.reduce(
              (sum, order) =>
                sum +
                orderFinancials(order).paidItems.reduce(
                  (n, item) => n + item.quantity,
                  0,
                ),
              0,
            ),
          };
        if (url.searchParams.get("format") === "csv") {
          const csv = [
            [
              "Order",
              "Date",
              "Customer",
              "Status",
              "Payment",
              "Snapshot total BDT",
              "Recorded paid active seller total BDT",
              "Sample",
            ],
            ...orders.map((o) => [
              o.id,
              o.createdAt,
              o.customerName,
              o.status,
              o.paymentStatus,
              o.total,
              orderFinancials(o).paidTotal,
              o.isSample ? "Yes" : "No",
            ]),
          ]
            .map((row) => row.map(csvCell).join(","))
            .join("\r\n");
          return new Response(csv, {
            headers: {
              "content-type": "text/csv; charset=utf-8",
              "content-disposition":
                'attachment; filename="campuskart-orders.csv"',
              "cache-control": "no-store",
            },
          });
        }
        return json({ summary, orders, revenueBasis });
      }
      if (path === "/api/admin/reviews" && method === "GET") {
        needAdmin();
        return json({
          reviews: await db.query(
            "SELECT r.*,p.name AS product_name,u.name AS customer_name FROM reviews r JOIN products p ON p.id=r.product_id JOIN users u ON u.id=r.user_id ORDER BY r.created_at DESC",
          ),
        });
      }
      const adminReview = path.match(/^\/api\/admin\/reviews\/([^/]+)$/);
      if (adminReview && method === "PATCH") {
        needAdmin();
        const data = await body();
        await db.query("UPDATE reviews SET visible=? WHERE id=?", [
          data.visible ? 1 : 0,
          adminReview[1],
        ]);
        return json({ ok: true });
      }
      if (path === "/api/admin/categories" && method === "POST") {
        needAdmin();
        const data = await body(),
          id = uid("category"),
          name = textValue(data.name, "Category", 2, 100);
        await db.query(
          "INSERT INTO categories(id,name,description) VALUES(?,?,?)",
          [id, name, data.description || ""],
        );
        return json({ category: { id, name } }, 201);
      }
      const catMatch = path.match(/^\/api\/admin\/categories\/([^/]+)$/);
      if (catMatch && method === "DELETE") {
        needAdmin();
        if (
          (
            await db.query("SELECT id FROM products WHERE category_id=?", [
              catMatch[1],
            ])
          ).length
        )
          fail(
            409,
            "Move products to another category before deleting this category.",
          );
        await db.query("DELETE FROM categories WHERE id=?", [catMatch[1]]);
        return json({ ok: true });
      }
      if (path === "/api/admin/pickup-points" && method === "POST") {
        needAdmin();
        fail(
          409,
          "Main Campus is the only pickup location. Update its collection instructions instead.",
        );
      }
      const pointMatch = path.match(/^\/api\/admin\/pickup-points\/([^/]+)$/);
      if (pointMatch && method === "PATCH") {
        needAdmin();
        if (pointMatch[1] !== "main-campus")
          fail(
            409,
            "Only Main Campus pickup can be configured for new orders.",
          );
        const data = await body(),
          point = rowObject(
            await db.query("SELECT * FROM pickup_points WHERE id=?", [
              pointMatch[1],
            ]),
          );
        if (!point) fail(404, "Pickup point not found.");
        await db.query(
          "UPDATE pickup_points SET name=?,address=?,instructions=?,hours=?,active=? WHERE id=?",
          [
            "Main Campus pickup",
            CAMPUS_ADDRESS,
            textValue(
              data.instructions ?? point.instructions,
              "Instructions",
              5,
              800,
            ),
            textValue(data.hours ?? point.hours, "Hours", 3, 100),
            data.active === undefined ? point.active : data.active ? 1 : 0,
            point.id,
          ],
        );
        return json({ pickupPoints: await getPickupPoints(db) });
      }
      fail(404, "API route not found.");
    } catch (error) {
      if (!(error instanceof ApiError))
        console.error("CampusKart API:", error.message);
      return json(
        {
          error:
            error instanceof ApiError
              ? error.message
              : "Something went wrong. Please try again.",
        },
        error instanceof ApiError ? error.status : 500,
      );
    }
  }
  return async function handle(request) {
    const response = await execute(request);
    const pathname = new URL(request.url).pathname;
    if (
      response.ok &&
      !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
      /^\/api\/admin\/(products|inventory|categories|reviews|pickup-points)(?:\/|$)/.test(
        pathname,
      )
    ) {
      const actor = await auth.currentUser(request);
      if (actor?.role === "admin")
        await db.query(
          "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
          [
            uid("audit"),
            actor.id,
            `${request.method} ${pathname}`,
            pathname,
            "Successful administrator mutation; sensitive request bodies are not logged.",
            iso(),
          ],
        );
    }
    if (
      response.ok &&
      !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
      /^\/api\/(orders|seller\/orders|admin\/seller-orders|pickup\/verify|cancellations|refunds)(?:\/|$)/.test(
        pathname,
      )
    ) {
      try {
        const data = await response.clone().json();
        if (data.cancellation) {
          const record = data.cancellation;
          await queueOrderEmail(db, {
            orderId: record.orderId,
            sellerOrderId: record.suborderId,
            event: pathname.startsWith("/api/cancellations/")
              ? "cancellation_reviewed"
              : "cancellation_requested",
            eventKey: record.id,
            config: authConfig,
          });
        } else if (data.refund) {
          const record = data.refund;
          await queueOrderEmail(db, {
            orderId: record.orderId,
            sellerOrderId: record.suborderId,
            event: "refund_update",
            eventKey: record.id,
            config: authConfig,
          });
        } else if (data.order) {
          const record = data.order,
            orderId = record.orderId || record.id;
          const event =
            pathname === "/api/orders"
              ? "confirmation"
              : pathname.endsWith("/pay")
                ? "payment"
                : "status";
          await queueOrderEmail(db, {
            orderId,
            sellerOrderId: record.orderId ? record.id : null,
            event,
            config: authConfig,
          });
        }
        emailQueueIssue = "";
      } catch {
        emailQueueIssue =
          "An order action was saved, but its email could not be queued. No successful email delivery is claimed; check the order and server database before retrying notifications.";
        console.error(
          "CampusKart: an order email could not be queued. The order action remains saved.",
        );
      }
    }
    return response;
  };
}

async function validateProduct(db, data) {
  let categoryId = data.categoryId || data.category;
  let cat = rowObject(
    await db.query("SELECT id FROM categories WHERE id=? OR name=?", [
      categoryId,
      categoryId,
    ]),
  );
  if (!cat) fail(400, "Choose an existing category.");
  const price = integer(data.price, "Price", 1, 1000000),
    originalPrice = integer(
      data.originalPrice ?? price,
      "Original price",
      price,
      1000000,
    ),
    stock = integer(data.stock ?? 0, "Stock", 0, 100000);
  const image = textValue(
    data.image || "/images/notebook.svg",
    "Image",
    1,
    1000,
  );
  if (
    !/^\/images\/[a-z0-9._-]+\.(?:svg|png|jpe?g|webp)$/i.test(image) &&
    !/^\/api\/images\/image-[a-f0-9-]+$/i.test(image) &&
    !/^https:\/\//i.test(image)
  )
    fail(400, "Use a local product image or an HTTPS image URL.");
  return {
    name: textValue(data.name, "Product name", 3, 160),
    description: textValue(data.description, "Description", 5, 3000),
    categoryId: cat.id,
    price,
    originalPrice,
    stock,
    image,
    badge: typeof data.badge === "string" ? data.badge.slice(0, 50) : "",
    active: data.active === false || data.active === 0 ? 0 : 1,
    fulfillmentOptions: fulfillmentOptionsValue(
      data.fulfillmentOptions ?? ["pickup", "delivery"],
    ),
  };
}
function csvCell(value) {
  let s = String(value ?? "");
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
}

async function validatedSellerId(db, value, emailVerificationRequired) {
  const id = textValue(value, "Approved seller owner (sellerId)", 1, 100);
  if (
    !(
      await db.query(
        "SELECT id FROM users WHERE id=? AND seller_status='approved' AND (?=0 OR email_verified=1) AND account_status='active' AND membership_status='approved'",
        [id, Number(emailVerificationRequired)],
      )
    ).length
  )
    fail(
      400,
      "Assign this listing to an active seller with approved campus access.",
    );
  return id;
}

async function validateImageOwner(db, image, sellerId) {
  if (!image.startsWith("/api/images/")) return;
  if (
    !sellerId ||
    !(
      await db.query("SELECT id FROM image_uploads WHERE id=? AND user_id=?", [
        image.split("/").pop(),
        sellerId,
      ])
    ).length
  )
    fail(
      403,
      "The uploaded image must belong to the selected approved seller.",
    );
}

const revenueBasis =
  "Gross recorded paid totals for non-cancelled seller orders, including delivery charges. Refund case records and external manual settlements are tracked separately and are not automatically deducted from this gross figure.";
function orderFinancials(order) {
  if (!order.sellerOrders?.length) {
    const activeItems = order.status === "Cancelled" ? [] : order.items;
    const paid = order.paymentStatus === "Paid" && order.status !== "Cancelled";
    return {
      paidTotal: paid ? order.total : 0,
      activeItems,
      paidItems: paid ? activeItems : [],
    };
  }
  const active = order.sellerOrders.filter(
    (sale) => sale.status !== "Cancelled",
  );
  const paid = active.filter((sale) => sale.paymentStatus === "Paid");
  return {
    paidTotal: paid.reduce((sum, sale) => sum + sale.total, 0),
    activeItems: order.items.filter((item) =>
      active.some((sale) => sale.id === item.sellerOrderId),
    ),
    paidItems: order.items.filter((item) =>
      paid.some((sale) => sale.id === item.sellerOrderId),
    ),
  };
}
