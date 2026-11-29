import {
  fail,
  uid,
  iso,
  textValue,
  integer,
  safeUser,
  getProducts,
  getSellerOrders,
  changeSellerOrderStatus,
  normalizeStatus,
  normalizedFulfillmentOptions,
  fulfillmentOptionsValue,
} from "./services.js";

export const campusAddress =
  "UCSI Bangladesh Campus, 26 Kamal Ataturk Avenue, 1213, Dhaka Bangladesh.";
const attempts = new Map();
function limited(key, limit = 20) {
  const now = Date.now(),
    entry = attempts.get(key) || { start: now, count: 0 };
  if (now - entry.start > 3600000) {
    entry.start = now;
    entry.count = 0;
  }
  if (++entry.count > limit)
    fail(429, "Too many requests. Try again in one hour.");
  attempts.set(key, entry);
}
export async function notifyUser(
  db,
  userId,
  title,
  message,
  link = "orders.html",
) {
  await db.query(
    "INSERT INTO notifications(id,user_id,title,message,link,created_at) VALUES(?,?,?,?,?,?)",
    [uid("notice"), userId, title, message, link, iso()],
  );
}
export async function audit(db, actorId, action, targetId, details = "") {
  await db.query(
    "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
    [uid("audit"), actorId, action, targetId, details, iso()],
  );
}
const sellerOrderView = (order) => ({ ...order, pickupCode: null });
const appView = (r) =>
  r
    ? {
        id: r.id,
        userId: r.user_id,
        fullName: r.full_name,
        email: r.email,
        classification: r.classification,
        identificationReference: r.identification_reference,
        reason: r.reason,
        categories: JSON.parse(r.categories),
        status: r.status,
        decisionReason: r.decision_reason,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }
    : null;
function optionsValue(value) {
  return fulfillmentOptionsValue(value);
}
function imageValue(value) {
  const image = textValue(value, "Image", 1, 250);
  if (
    !/^\/images\/[a-z0-9._-]+\.(?:svg|png|jpe?g|webp)$/i.test(image) &&
    !/^\/api\/images\/image-[a-f0-9-]+$/i.test(image)
  )
    fail(
      400,
      "Choose an included product image or upload a PNG, JPEG or WebP image.",
    );
  return image;
}

export async function handleMarketplace(ctx) {
  const { db, user, path, method, body, json, needUser, needAdmin } = ctx;
  const emailVerificationRequired = ctx.registration?.emailVerificationRequired !== false;
  try {
    const seller = () => {
      needUser();
      if (user.seller_status !== "approved")
        fail(403, "Administrator-approved seller privileges are required.");
      return user;
    };
    const admin = () => {
      needAdmin();
      return user;
    };
    if (path === "/api/account/mode" && method === "POST") {
      needUser();
      const data = await body();
      if (!["buyer", "seller"].includes(data.mode))
        fail(400, "Choose buyer or seller mode.");
      if (data.mode === "seller") seller();
      await db.query("UPDATE users SET active_mode=? WHERE id=?", [
        data.mode,
        user.id,
      ]);
      return json({ user: safeUser({ ...user, active_mode: data.mode }) });
    }
    if (path === "/api/seller/application" && method === "GET") {
      needUser();
      return json({
        application: appView(
          (
            await db.query(
              "SELECT a.*,u.email FROM seller_applications a JOIN users u ON u.id=a.user_id WHERE a.user_id=?",
              [user.id],
            )
          )[0],
        ),
        sellerStatus: user.seller_status,
      });
    }
    if (path === "/api/seller/application" && method === "POST") {
      needUser();
      limited("apply:" + user.id, 5);
      if (["pending", "approved", "suspended"].includes(user.seller_status))
        fail(
          409,
          "Your seller application is already pending, approved or suspended.",
        );
      const d = await body();
      if (d.rulesAccepted !== true)
        fail(400, "Agree to the marketplace seller rules.");
      const reason = textValue(d.reason, "Reason for selling", 10, 1500),
        fullName = textValue(d.fullName || user.name, "Full name", 2, 100),
        reference = d.identificationReference
          ? textValue(
              d.identificationReference,
              "Identification reference",
              2,
              100,
            )
          : "";
      if (
        !Array.isArray(d.categories) ||
        !d.categories.length ||
        d.categories.length > 12
      )
        fail(400, "Select the product categories you intend to sell.");
      const categories = d.categories.map((x) =>
        textValue(x, "Category", 1, 100),
      );
      const now = iso(),
        id = uid("application");
      await db.batch([
        {
          sql: "INSERT INTO seller_applications(id,user_id,full_name,classification,identification_reference,reason,categories,rules_accepted,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET full_name=excluded.full_name,classification=excluded.classification,identification_reference=excluded.identification_reference,reason=excluded.reason,categories=excluded.categories,rules_accepted=1,status='pending',decision_reason='',reviewed_by=NULL,updated_at=excluded.updated_at",
          params: [
            id,
            user.id,
            fullName,
            user.classification,
            reference,
            reason,
            JSON.stringify(categories),
            1,
            "pending",
            now,
            now,
          ],
        },
        {
          sql: "UPDATE users SET seller_status='pending' WHERE id=? AND seller_status IN ('not_applied','rejected')",
          params: [user.id],
        },
        {
          sql: "INSERT INTO notifications(id,user_id,title,message,link,created_at) VALUES(?,?,?,?,?,?)",
          params: [
            uid("notice"),
            user.id,
            "Seller application submitted",
            "An administrator will review your application.",
            "seller.html",
            now,
          ],
        },
      ]);
      return json(
        {
          application: appView(
            (
              await db.query(
                "SELECT a.*,u.email FROM seller_applications a JOIN users u ON u.id=a.user_id WHERE a.user_id=?",
                [user.id],
              )
            )[0],
          ),
        },
        201,
      );
    }
    if (path === "/api/admin/seller-applications" && method === "GET") {
      admin();
      return json({
        applications: (
          await db.query(
            "SELECT a.*,u.email FROM seller_applications a JOIN users u ON u.id=a.user_id ORDER BY a.created_at DESC",
          )
        ).map(appView),
      });
    }
    const review = path.match(/^\/api\/admin\/seller-applications\/([^/]+)$/);
    if (review && method === "PATCH") {
      admin();
      const d = await body();
      if (!["approved", "rejected"].includes(d.status))
        fail(400, "Approve or reject this application.");
      const reason = textValue(d.reason, "Decision reason", 5, 1500),
        application = (
          await db.query(
            "SELECT a.*,u.email_verified,u.account_status,u.membership_status FROM seller_applications a JOIN users u ON u.id=a.user_id WHERE a.id=?",
            [review[1]],
          )
        )[0];
      if (!application) fail(404, "Seller application not found.");
      if (application.status !== "pending")
        fail(409, "This application has already been reviewed.");
      if (
        d.status === "approved" &&
        ((emailVerificationRequired && !application.email_verified) ||
          application.account_status !== "active" ||
          application.membership_status !== "approved")
      )
        fail(409, "Only verified active community members can become sellers.");
      const now = iso(),
        guard = uid("guard"),
        mutation = uid("review");
      await db.batch([
        {
          sql: "UPDATE seller_applications SET status=?,decision_reason=?,reviewed_by=?,updated_at=?,mutation_token=? WHERE id=? AND status='pending'",
          params: [d.status, reason, user.id, now, mutation, application.id],
        },
        {
          sql: "INSERT INTO transaction_guards(id,valid) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM seller_applications WHERE id=? AND mutation_token=?) THEN 1 ELSE 0 END",
          params: [guard, application.id, mutation],
        },
        { sql: "DELETE FROM transaction_guards WHERE id=?", params: [guard] },
        {
          sql: "UPDATE users SET seller_status=?,active_mode=? WHERE id=?",
          params: [d.status, "buyer", application.user_id],
        },
        {
          sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
          params: [
            uid("audit"),
            user.id,
            "seller_" + d.status,
            application.user_id,
            reason,
            now,
          ],
        },
        {
          sql: "INSERT INTO notifications(id,user_id,title,message,link,created_at) VALUES(?,?,?,?,?,?)",
          params: [
            uid("notice"),
            application.user_id,
            "Seller application " + d.status,
            reason,
            "seller.html",
            now,
          ],
        },
      ]);
      return json({ ok: true, status: d.status });
    }
    if (path === "/api/admin/users" && method === "GET") {
      admin();
      return json({
        users: (
          await db.query("SELECT * FROM users ORDER BY created_at DESC")
        ).map(safeUser),
      });
    }
    const userMatch = path.match(/^\/api\/admin\/users\/([^/]+)$/);
    if (userMatch && method === "PATCH") {
      admin();
      const person = (
        await db.query("SELECT * FROM users WHERE id=?", [userMatch[1]])
      )[0];
      if (!person) fail(404, "User not found.");
      if (person.role === "admin")
        fail(
          403,
          "Administrator accounts require the protected maintenance command.",
        );
      const d = await body(),
        reason = textValue(d.reason, "Moderation reason", 5, 1500),
        statements = [];
      if (d.membershipStatus !== undefined) {
        if (!["approved", "rejected"].includes(d.membershipStatus))
          fail(400, "Approve or reject campus membership.");
        if (d.membershipStatus === "approved") {
          const allowed =
            person.classification === "staff"
              ? ctx.registration?.staffDomains
              : ctx.registration?.studentDomains;
          const domain = person.email.split("@")[1]?.toLowerCase();
          const reservedDemo =
            ctx.demoMode && /^(?:demo-|sample-)/.test(person.id);
          if (
            (emailVerificationRequired && !person.email_verified) ||
            (d.accountStatus ?? person.account_status) !== "active" ||
            (!reservedDemo && !allowed?.includes(domain))
          )
            fail(
              409,
              "Approve only eligible active accounts using the configured official university email domain.",
            );
          if (d.membershipConfirmed !== true)
            fail(
              400,
              "Confirm that authorized UCSI Bangladesh campus records were checked before approval.",
            );
        }
        statements.push({
          sql: "UPDATE users SET membership_status=?,active_mode='buyer' WHERE id=?",
          params: [d.membershipStatus, person.id],
        });
      }
      if (d.accountStatus !== undefined) {
        if (!["active", "suspended"].includes(d.accountStatus))
          fail(400, "Choose active or suspended.");
        statements.push({
          sql: "UPDATE users SET account_status=?,session_version=session_version+CASE WHEN account_status<>? THEN 1 ELSE 0 END WHERE id=?",
          params: [d.accountStatus, d.accountStatus, person.id],
        });
      }
      if (
        d.sellerStatus !== undefined &&
        d.sellerStatus !== person.seller_status
      ) {
        if (!["approved", "suspended"].includes(d.sellerStatus))
          fail(400, "Choose approved or suspended seller status.");
        if (!["approved", "suspended"].includes(person.seller_status))
          fail(409, "Review the seller application first.");
        if (
          d.sellerStatus === "approved" &&
          ((emailVerificationRequired && !person.email_verified) ||
            (d.membershipStatus ?? person.membership_status) !== "approved")
        )
          fail(409, "Email verification is required.");
        statements.push({
          sql: "UPDATE users SET seller_status=?,active_mode='buyer' WHERE id=?",
          params: [d.sellerStatus, person.id],
        });
        statements.push({
          sql: "UPDATE seller_applications SET status=?,decision_reason=?,reviewed_by=?,updated_at=? WHERE user_id=?",
          params: [d.sellerStatus, reason, user.id, iso(), person.id],
        });
      }
      if (!statements.length) fail(400, "Choose an account or seller status.");
      statements.push({
        sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
        params: [
          uid("audit"),
          user.id,
          "user_moderated",
          person.id,
          JSON.stringify({
            accountStatus: d.accountStatus,
            sellerStatus: d.sellerStatus,
            membershipStatus: d.membershipStatus,
            membershipRecordsConfirmed: d.membershipConfirmed === true,
            reason,
          }),
          iso(),
        ],
      });
      await db.batch(statements);
      await notifyUser(
        db,
        person.id,
        d.membershipStatus
          ? "Campus membership " + d.membershipStatus
          : "Account moderation",
        reason,
        "seller.html",
      );
      return json({
        user: safeUser(
          (await db.query("SELECT * FROM users WHERE id=?", [person.id]))[0],
        ),
      });
    }
    if (path === "/api/admin/audit" && method === "GET") {
      admin();
      return json({
        logs: await db.query(
          "SELECT a.*,u.name AS actor_name FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 300",
        ),
      });
    }
    if (path === "/api/seller/products" && method === "GET") {
      seller();
      return json({
        products: (await getProducts(db, { includeInactive: true })).filter(
          (p) => p.sellerId === user.id,
        ),
      });
    }
    const product = path.match(/^\/api\/seller\/products\/([^/]+)$/);
    if (
      (path === "/api/seller/products" && method === "POST") ||
      (product && ["PATCH", "DELETE"].includes(method))
    ) {
      seller();
      const original = product
        ? (await db.query("SELECT * FROM products WHERE id=?", [product[1]]))[0]
        : null;
      if (product && !original) fail(404, "Product not found.");
      if (original && original.seller_id !== user.id)
        fail(403, "You can only manage your own listings.");
      if (method === "DELETE") {
        await db.query(
          "UPDATE products SET active=0 WHERE id=? AND seller_id=?",
          [original.id, user.id],
        );
        return json({ ok: true });
      }
      const d = await body(),
        name = textValue(d.name ?? original?.name, "Product name", 2, 150),
        description = textValue(
          d.description ?? original?.description,
          "Description",
          10,
          4000,
        ),
        category = textValue(
          d.categoryId ?? original?.category_id,
          "Category",
          1,
          100,
        ),
        price = integer(d.price ?? original?.price, "Price", 1, 10000000),
        originalPrice = integer(
          d.originalPrice ?? original?.original_price ?? price,
          "Original price",
          price,
          10000000,
        ),
        stock = integer(d.stock ?? original?.stock ?? 0, "Stock", 0, 100000),
        image = imageValue(
          d.image ?? original?.image ?? "/images/notebook.svg",
        ),
        badge = d.badge
          ? textValue(d.badge, "Badge", 1, 40)
          : original?.badge || "",
        condition = d.condition ?? original?.condition ?? "used",
        options = optionsValue(
          d.fulfillmentOptions ??
            (original
              ? normalizedFulfillmentOptions(original.fulfillment_options)
              : ["pickup", "delivery"]),
        ),
        returnConditions = textValue(
          d.returnConditions ??
            original?.return_conditions ??
            "Marketplace refund policy applies. Contact your seller through the order.",
          "Return conditions",
          10,
          1500,
        );
      if (!["new", "like_new", "used", "refurbished"].includes(condition))
        fail(400, "Choose new, like_new, used or refurbished condition.");
      if (
        !(await db.query("SELECT id FROM categories WHERE id=?", [category]))
          .length
      )
        fail(400, "Choose an existing category.");
      // An uploaded image belongs to its uploader; another seller cannot claim it.
      if (image.startsWith("/api/images/")) {
        const owned = await db.query(
          "SELECT id FROM image_uploads WHERE id=? AND user_id=?",
          [image.split("/").pop(), user.id],
        );
        if (!owned.length) fail(403, "Upload your own listing image.");
      }
      const active =
          d.active === undefined ? (original?.active ?? 1) : d.active ? 1 : 0,
        id = original?.id || uid("product");
      if (original) {
        const stockClaim = uid("guard"),
          mutation = uid("product-edit");
        await db.batch([
          {
            sql: "UPDATE products SET name=?,description=?,category_id=?,price=?,original_price=?,stock=?,image=?,badge=?,active=?,condition=?,fulfillment_options=?,return_conditions=?,mutation_token=? WHERE id=? AND seller_id=? AND stock=?",
            params: [
              name,
              description,
              category,
              price,
              originalPrice,
              stock,
              image,
              badge,
              active,
              condition,
              JSON.stringify(options),
              returnConditions,
              mutation,
              id,
              user.id,
              original.stock,
            ],
          },
          {
            sql: "INSERT INTO transaction_guards(id,valid) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM products WHERE id=? AND seller_id=? AND mutation_token=?) THEN 1 ELSE 0 END",
            params: [stockClaim, id, user.id, mutation],
          },
          {
            sql: "DELETE FROM transaction_guards WHERE id=?",
            params: [stockClaim],
          },
          {
            sql: "INSERT INTO inventory_transactions(id,product_id,actor_id,delta,note,created_at) VALUES(?,?,?,?,?,?)",
            params: [
              uid("inv"),
              id,
              user.id,
              stock - original.stock,
              "Seller listing edit",
              iso(),
            ],
          },
        ]);
      } else
        await db.query(
          "INSERT INTO products(id,name,description,category_id,price,original_price,stock,image,badge,active,seller_id,condition,fulfillment_options,return_conditions,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          [
            id,
            name,
            description,
            category,
            price,
            originalPrice,
            stock,
            image,
            badge,
            active,
            user.id,
            condition,
            JSON.stringify(options),
            returnConditions,
            iso(),
          ],
        );
      return json(
        {
          product: (await getProducts(db, { includeInactive: true })).find(
            (p) => p.id === id,
          ),
        },
        original ? 200 : 201,
      );
    }
    if (
      ["/api/seller/images", "/api/admin/images"].includes(path) &&
      method === "POST"
    ) {
      const adminUpload = path === "/api/admin/images";
      if (adminUpload) admin();
      else seller();
      limited("image:" + user.id, 20);
      const d = await body();
      let imageOwner = user.id;
      if (adminUpload) {
        imageOwner = textValue(d.sellerId, "Listing owner", 1, 100);
        if (
          !(
            await db.query(
              "SELECT id FROM users WHERE id=? AND seller_status='approved' AND account_status='active' AND (?=0 OR email_verified=1) AND membership_status='approved'",
              [imageOwner, Number(emailVerificationRequired)],
            )
          ).length
        )
          fail(
            400,
            "Choose an active seller with approved campus access as the image owner.",
          );
      }
      const match =
        typeof d.data === "string" &&
        d.data.match(
          /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/,
        );
      if (!match) fail(400, "Upload a PNG, JPEG or WebP raster image.");
      const bytes = Buffer.from(match[2], "base64");
      if (bytes.length > 2 * 1024 * 1024)
        fail(413, "Product images must be at most 2 MB.");
      const valid =
        (match[1] === "image/png" &&
          bytes.length >= 24 &&
          bytes.toString("ascii", 12, 16) === "IHDR" &&
          bytes
            .subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
        (match[1] === "image/jpeg" &&
          bytes.length >= 4 &&
          bytes[0] === 255 &&
          bytes[1] === 216 &&
          bytes[2] === 255 &&
          bytes[bytes.length - 2] === 255 &&
          bytes[bytes.length - 1] === 217) ||
        (match[1] === "image/webp" &&
          bytes.length >= 16 &&
          bytes.toString("ascii", 0, 4) === "RIFF" &&
          bytes.toString("ascii", 8, 12) === "WEBP");
      if (!valid) fail(400, "The image content does not match its file type.");
      if (
        match[1] === "image/png" &&
        (!bytes.readUInt32BE(16) ||
          !bytes.readUInt32BE(20) ||
          bytes.readUInt32BE(16) > 12000 ||
          bytes.readUInt32BE(20) > 12000)
      )
        fail(400, "Image dimensions are too large.");
      const id = uid("image");
      await db.query(
        "INSERT INTO image_uploads(id,user_id,mime,data,created_at) VALUES(?,?,?,?,?)",
        [id, imageOwner, match[1], bytes.toString("base64"), iso()],
      );
      if (adminUpload)
        await audit(
          db,
          user.id,
          "listing_image_uploaded",
          id,
          JSON.stringify({ sellerId: imageOwner }),
        );
      return json(
        { image: "/api/images/" + id, url: "/api/images/" + id },
        201,
      );
    }
    const image = path.match(/^\/api\/images\/(image-[a-f0-9-]+)$/i);
    if (image && method === "GET") {
      const found = (
        await db.query("SELECT mime,data FROM image_uploads WHERE id=?", [
          image[1],
        ])
      )[0];
      if (!found) fail(404, "Image not found.");
      return new Response(Buffer.from(found.data, "base64"), {
        headers: {
          "Content-Type": found.mime,
          "Cache-Control": "public,max-age=86400",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'",
        },
      });
    }
    if (path === "/api/seller/orders" && method === "GET") {
      seller();
      return json({
        orders: (await getSellerOrders(db, { sellerId: user.id })).map(
          sellerOrderView,
        ),
      });
    }
    const order = path.match(/^\/api\/seller\/orders\/([^/]+)\/status$/);
    if (order && method === "PATCH") {
      seller();
      const o = (
        await getSellerOrders(db, { id: order[1], sellerId: user.id })
      )[0];
      if (!o) fail(404, "Seller order not found.");
      const d = await body();
      if (
        d.status === "Completed" &&
        o.fulfillment !== "delivery" &&
        d.pickupCode !== o.pickupCode
      )
        fail(400, "Enter the exact buyer pickup code.");
      return json({
        order: sellerOrderView(
          await changeSellerOrderStatus(db, user, o, d.status, {
            note: d.note || "",
            pickup: d.status === "Completed" && o.fulfillment !== "delivery",
          }),
        ),
      });
    }
    if (path === "/api/seller/overview" && method === "GET") {
      seller();
      const products = (
          await getProducts(db, { includeInactive: true })
        ).filter((p) => p.sellerId === user.id),
        orders = await getSellerOrders(db, { sellerId: user.id });
      return json({
        stats: {
          revenue: orders
            .filter((o) => o.status === "Completed")
            .reduce((s, o) => s + o.subtotal, 0),
          orders: orders.length,
          products: products.length,
          pendingOrders: orders.filter(
            (o) => !["Completed", "Cancelled"].includes(o.status),
          ).length,
        },
        recentOrders: orders.slice(0, 8).map(sellerOrderView),
        products,
      });
    }
    if (path === "/api/notifications" && method === "GET") {
      (ctx.needAccount || needUser)();
      return json({
        notifications: (
          await db.query(
            "SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100",
            [user.id],
          )
        ).map((n) => ({ ...n, read: !!n.read, createdAt: n.created_at })),
      });
    }
    const notification = path.match(/^\/api\/notifications\/([^/]+)$/);
    if (notification && method === "PATCH") {
      (ctx.needAccount || needUser)();
      if (
        !(
          await db.query(
            "SELECT id FROM notifications WHERE id=? AND user_id=?",
            [notification[1], user.id],
          )
        ).length
      )
        fail(404, "Notification not found.");
      await db.query(
        "UPDATE notifications SET read=1 WHERE id=? AND user_id=?",
        [notification[1], user.id],
      );
      return json({ ok: true });
    }
    if (path === "/api/announcements" && method === "GET")
      return json({
        announcements: await db.query(
          "SELECT id,title,message,created_at FROM announcements WHERE active=1 ORDER BY created_at DESC LIMIT 30",
        ),
      });
    if (path === "/api/admin/announcements" && method === "GET") {
      admin();
      return json({
        announcements: await db.query(
          "SELECT * FROM announcements ORDER BY created_at DESC",
        ),
      });
    }
    if (path === "/api/admin/announcements" && method === "POST") {
      admin();
      const d = await body(),
        id = uid("announcement"),
        title = textValue(d.title, "Title", 3, 120),
        message = textValue(d.message, "Announcement", 5, 2000),
        now = iso();
      await db.batch([
        {
          sql: "INSERT INTO announcements(id,title,message,created_by,created_at) VALUES(?,?,?,?,?)",
          params: [id, title, message, user.id, now],
        },
        {
          sql: "INSERT INTO notifications(id,user_id,title,message,link,created_at) SELECT ?||id,id,?,?,?,? FROM users WHERE account_status='active' AND (?=0 OR email_verified=1)",
          params: [id + "-", title, message, "orders.html", now, Number(emailVerificationRequired)],
        },
        {
          sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
          params: [
            uid("audit"),
            user.id,
            "announcement_created",
            id,
            title,
            now,
          ],
        },
      ]);
      return json({ id, title, message }, 201);
    }
    const announcement = path.match(/^\/api\/admin\/announcements\/([^/]+)$/);
    if (announcement && method === "PATCH") {
      admin();
      const d = await body();
      await db.query("UPDATE announcements SET active=? WHERE id=?", [
        d.active ? 1 : 0,
        announcement[1],
      ]);
      await audit(db, user.id, "announcement_updated", announcement[1]);
      return json({ ok: true });
    }
    if (path === "/api/policies" && method === "GET") {
      const rows = await db.query(
        "SELECT value FROM app_settings WHERE key='marketplace-policies'",
      );
      return json({
        policies: rows.length
          ? JSON.parse(rows[0].value)
          : {
              refundWindowDays: 7,
              content:
                "Submit product-specific refund requests promptly with evidence. Requests are reviewed individually; change-of-mind returns depend on disclosed seller conditions and applicable Bangladesh law.",
            },
        campusAddress,
      });
    }
    if (path === "/api/admin/policies" && method === "PATCH") {
      admin();
      const d = await body(),
        policies = {
          refundWindowDays: integer(
            d.refundWindowDays,
            "Suggested refund reporting period",
            1,
            365,
          ),
          content: textValue(d.content, "Policy text", 20, 12000),
        };
      await db.query(
        "INSERT INTO app_settings(key,value) VALUES('marketplace-policies',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [JSON.stringify(policies)],
      );
      await audit(
        db,
        user.id,
        "policy_updated",
        "marketplace-policies",
        JSON.stringify(policies),
      );
      return json({ policies });
    }
    const inquiry = path.match(/^\/api\/seller-orders\/([^/]+)\/messages$/);
    if (inquiry && ["GET", "POST"].includes(method)) {
      needUser();
      const order = (await getSellerOrders(db, { id: inquiry[1] }))[0];
      if (!order) fail(404, "Seller order not found.");
      if (
        user.role !== "admin" &&
        user.id !== order.userId &&
        !(user.id === order.sellerId && user.seller_status === "approved")
      )
        fail(
          403,
          "Only the buyer, responsible approved seller and administrators can access this conversation.",
        );
      if (method === "POST") {
        limited("inquiry:" + user.id, 60);
        const d = await body(),
          message = textValue(d.message, "Message", 3, 2000),
          id = uid("message"),
          createdAt = iso(),
          recipient =
            user.id === order.sellerId ? order.userId : order.sellerId;
        await db.batch([
          {
            sql: "INSERT INTO inquiry_messages(id,seller_order_id,sender_id,message,created_at) VALUES(?,?,?,?,?)",
            params: [id, order.id, user.id, message, createdAt],
          },
          {
            sql: "INSERT INTO notifications(id,user_id,title,message,link,created_at) VALUES(?,?,?,?,?,?)",
            params: [
              uid("notice"),
              recipient,
              "New order inquiry",
              `${user.name} sent a message about ${order.orderId}.`,
              recipient === order.userId ? "orders.html" : "seller.html",
              createdAt,
            ],
          },
        ]);
        return json(
          {
            message: {
              id,
              sellerOrderId: order.id,
              senderId: user.id,
              senderName: user.name,
              message,
              createdAt,
            },
          },
          201,
        );
      }
      const messages = (
        await db.query(
          "SELECT m.*,u.name AS sender_name FROM inquiry_messages m JOIN users u ON u.id=m.sender_id WHERE m.seller_order_id=? ORDER BY m.created_at ASC LIMIT 300",
          [order.id],
        )
      ).map((m) => ({
        id: m.id,
        sellerOrderId: m.seller_order_id,
        senderId: m.sender_id,
        senderName: m.sender_name,
        message: m.message,
        createdAt: m.created_at,
      }));
      return json({ messages, sellerOrderId: order.id });
    }
    if (path === "/api/admin/seller-orders" && method === "GET") {
      admin();
      return json({ orders: await getSellerOrders(db) });
    }
    const adminOrder = path.match(/^\/api\/admin\/seller-orders\/([^/]+)$/);
    if (adminOrder && ["GET", "PATCH"].includes(method)) {
      admin();
      const order = (await getSellerOrders(db, { id: adminOrder[1] }))[0];
      if (!order) fail(404, "Seller order not found.");
      if (method === "GET") return json({ order });
      const d = await body(),
        reason = textValue(d.reason, "Administrator action reason", 5, 1000),
        status = normalizeStatus(d.status);
      if (
        status === "Completed" &&
        order.fulfillment !== "delivery" &&
        (!d.pickupCode || d.pickupCode !== order.pickupCode)
      )
        fail(
          400,
          "Enter the exact pickup or handover code presented by the buyer.",
        );
      const processedCancellation =
        status === "Cancelled" &&
        !["Pending", "Confirmed"].includes(order.status);
      if (processedCancellation && d.approveProcessedCancellation !== true)
        fail(
          409,
          "Review the processed cancellation and explicitly confirm its approval.",
        );
      const extraStatements = [];
      if (status === "Cancelled") {
        const pending = (
          await db.query(
            "SELECT * FROM cancellation_requests WHERE suborder_id=? AND status='Requested'",
            [order.id],
          )
        )[0];
        if (pending) {
          const mutation = uid("cancel-review"),
            guard = uid("guard"),
            now = iso();
          extraStatements.push(
            {
              sql: "UPDATE cancellation_requests SET status='Approved',response=?,mutation_token=?,updated_at=? WHERE id=? AND status='Requested'",
              params: [reason, mutation, now, pending.id],
            },
            {
              sql: "INSERT INTO transaction_guards(id,valid) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM cancellation_requests WHERE id=? AND mutation_token=?) THEN 1 ELSE 0 END",
              params: [guard, pending.id, mutation],
            },
            {
              sql: "DELETE FROM transaction_guards WHERE id=?",
              params: [guard],
            },
            {
              sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
              params: [
                uid("audit"),
                user.id,
                "cancellation_reviewed",
                pending.id,
                reason,
                now,
              ],
            },
          );
        }
      }
      return json({
        order: await changeSellerOrderStatus(db, user, order, status, {
          note: reason,
          pickup: status === "Completed" && order.fulfillment !== "delivery",
          override:
            processedCancellation && d.approveProcessedCancellation === true,
          extraStatements,
        }),
      });
    }
    const categoryEdit = path.match(/^\/api\/admin\/categories\/([^/]+)$/);
    if (categoryEdit && method === "PATCH") {
      admin();
      const current = (
        await db.query("SELECT * FROM categories WHERE id=?", [categoryEdit[1]])
      )[0];
      if (!current) fail(404, "Category not found.");
      const d = await body(),
        name = textValue(d.name ?? current.name, "Category name", 2, 100),
        description = textValue(
          d.description ?? current.description,
          "Category description",
          0,
          1000,
        );
      await db.batch([
        {
          sql: "UPDATE categories SET name=?,description=? WHERE id=?",
          params: [name, description, current.id],
        },
        {
          sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
          params: [
            uid("audit"),
            user.id,
            "category_updated",
            current.id,
            name,
            iso(),
          ],
        },
      ]);
      return json({ category: { id: current.id, name, description } });
    }
    if (path === "/api/admin/suppliers" && method === "GET") {
      admin();
      return json({ suppliers: await getSuppliers(db) });
    }
    const supplierMatch = path.match(/^\/api\/admin\/suppliers\/([^/]+)$/);
    if (
      (path === "/api/admin/suppliers" && method === "POST") ||
      (supplierMatch && ["GET", "PATCH", "DELETE"].includes(method))
    ) {
      admin();
      const current = supplierMatch
        ? (
            await db.query("SELECT * FROM suppliers WHERE id=?", [
              supplierMatch[1],
            ])
          )[0]
        : null;
      if (supplierMatch && !current) fail(404, "Supplier reference not found.");
      if (method === "GET")
        return json({
          supplier: (await getSuppliers(db)).find((v) => v.id === current.id),
          transactions: await getStockReceipts(db, { supplierId: current.id }),
        });
      if (method === "DELETE") {
        await db.batch([
          {
            sql: "UPDATE suppliers SET active=0 WHERE id=?",
            params: [current.id],
          },
          {
            sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
            params: [
              uid("audit"),
              user.id,
              "supplier_deactivated",
              current.id,
              "Supplier history retained; no user account was created.",
              iso(),
            ],
          },
        ]);
        return json({
          ok: true,
          supplier: (await getSuppliers(db)).find((v) => v.id === current.id),
        });
      }
      const d = await body(),
        record = validateSupplier(d, current),
        id = current?.id || uid("supplier");
      const statements = current
        ? [
            {
              sql: "UPDATE suppliers SET name=?,email=?,phone=?,address=?,notes=?,active=? WHERE id=?",
              params: [
                record.name,
                record.email,
                record.phone,
                record.address,
                record.notes,
                record.active,
                id,
              ],
            },
          ]
        : [
            {
              sql: "INSERT INTO suppliers(id,name,email,phone,address,notes,active,created_at) VALUES(?,?,?,?,?,?,?,?)",
              params: [
                id,
                record.name,
                record.email,
                record.phone,
                record.address,
                record.notes,
                record.active,
                iso(),
              ],
            },
          ];
      statements.push({
        sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
        params: [
          uid("audit"),
          user.id,
          current ? "supplier_updated" : "supplier_created",
          id,
          record.name,
          iso(),
        ],
      });
      await db.batch(statements);
      return json(
        { supplier: (await getSuppliers(db)).find((v) => v.id === id) },
        current ? 200 : 201,
      );
    }
    const supplierAssignment = path.match(
      /^\/api\/admin\/products\/([^/]+)\/supplier$/,
    );
    if (supplierAssignment && method === "PATCH") {
      admin();
      const product = (
        await db.query("SELECT * FROM products WHERE id=?", [
          supplierAssignment[1],
        ])
      )[0];
      if (!product) fail(404, "Product not found.");
      const d = await body(),
        supplierId =
          d.supplierId == null || d.supplierId === ""
            ? null
            : textValue(d.supplierId, "Supplier reference", 1, 100);
      if (
        supplierId &&
        !(
          await db.query("SELECT id FROM suppliers WHERE id=? AND active=1", [
            supplierId,
          ])
        ).length
      )
        fail(400, "Choose an active supplier reference.");
      await db.batch([
        {
          sql: "UPDATE products SET supplier_id=? WHERE id=?",
          params: [supplierId, product.id],
        },
        {
          sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
          params: [
            uid("audit"),
            user.id,
            "product_supplier_assigned",
            product.id,
            supplierId || "No supplier",
            iso(),
          ],
        },
      ]);
      return json({
        product: (await getProducts(db, { includeInactive: true })).find(
          (p) => p.id === product.id,
        ),
      });
    }
    const restock = path.match(/^\/api\/admin\/products\/([^/]+)\/restock$/);
    if (restock && method === "POST") {
      admin();
      const product = (
        await db.query("SELECT * FROM products WHERE id=?", [restock[1]])
      )[0];
      if (!product) fail(404, "Product not found.");
      if (
        (
          await db.query(
            "SELECT bundle_id FROM bundle_items WHERE bundle_id=?",
            [product.id],
          )
        ).length
      )
        fail(400, "Restock the individual products inside a bundle.");
      const d = await body(),
        quantity = integer(d.quantity, "Received quantity", 1, 100000),
        supplierId =
          d.supplierId === null ||
          d.supplierId === "" ||
          (!d.supplierId && !product.supplier_id)
            ? null
            : textValue(
                d.supplierId ?? product.supplier_id,
                "Supplier reference",
                1,
                100,
              ),
        reference = textValue(
          d.reference ?? "",
          "Receipt reference",
          supplierId ? 3 : 0,
          120,
        ),
        note = textValue(
          d.note ?? "Supplier stock received",
          "Restock note",
          5,
          1000,
        ),
        id = uid("inv"),
        createdAt = iso(),
        claim = uid("receipt"),
        guard = uid("guard");
      if (
        supplierId &&
        !(
          await db.query("SELECT id FROM suppliers WHERE id=? AND active=1", [
            supplierId,
          ])
        ).length
      )
        fail(400, "Choose an active supplier reference.");
      const statements = [
        {
          sql: "UPDATE products SET mutation_token=? WHERE id=?",
          params: [claim, product.id],
        },
      ];
      // Lock the product before checking the supplier receipt reference so two
      // requests cannot apply the same delivery twice under PostgreSQL.
      if (supplierId && reference)
        statements.push(
          {
            sql: "INSERT INTO transaction_guards(id,valid) SELECT ?,CASE WHEN NOT EXISTS(SELECT 1 FROM inventory_transactions WHERE product_id=? AND supplier_id=? AND supplier_reference=?) THEN 1 ELSE 0 END",
            params: [guard, product.id, supplierId, reference],
          },
          { sql: "DELETE FROM transaction_guards WHERE id=?", params: [guard] },
        );
      statements.push(
        {
          sql: "UPDATE products SET stock=stock+?,supplier_id=COALESCE(?,supplier_id) WHERE id=?",
          params: [quantity, supplierId, product.id],
        },
        {
          sql: "INSERT INTO inventory_transactions(id,product_id,actor_id,delta,note,supplier_id,supplier_reference,created_at) VALUES(?,?,?,?,?,?,?,?)",
          params: [
            id,
            product.id,
            user.id,
            quantity,
            note,
            supplierId,
            reference,
            createdAt,
          ],
        },
        {
          sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
          params: [
            uid("audit"),
            user.id,
            "supplier_stock_received",
            product.id,
            JSON.stringify({ quantity, supplierId, reference, note }),
            createdAt,
          ],
        },
      );
      await db.batch(statements);
      return json(
        {
          product: (await getProducts(db, { includeInactive: true })).find(
            (p) => p.id === product.id,
          ),
          transaction: {
            id,
            productId: product.id,
            delta: quantity,
            supplierId,
            supplierReference: reference,
            note,
            createdAt,
          },
        },
        201,
      );
    }
    if (path === "/api/admin/restocks" && method === "GET") {
      admin();
      return json({ transactions: await getStockReceipts(db) });
    }
    return null;
  } catch (error) {
    if (error.code === "23505")
      fail(409, "A record with those details already exists.");
    if (/transaction_guards/.test(error.message))
      fail(409, "The record changed while you were saving. Refresh and retry.");
    throw error;
  }
}

function validateSupplier(data, current) {
  const email = textValue(
    data.email ?? current?.email ?? "",
    "Supplier email",
    0,
    180,
  ).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    fail(400, "Enter a valid supplier contact email.");
  if (data.active !== undefined && typeof data.active !== "boolean")
    fail(400, "Supplier active status must be true or false.");
  return {
    name: textValue(data.name ?? current?.name, "Supplier name", 2, 150),
    email,
    phone: textValue(
      data.phone ?? current?.phone ?? "",
      "Supplier phone",
      0,
      40,
    ),
    address: textValue(
      data.address ?? current?.address ?? "",
      "Supplier address",
      0,
      500,
    ),
    notes: textValue(
      data.notes ?? current?.notes ?? "",
      "Supplier notes",
      0,
      1500,
    ),
    active:
      data.active === undefined ? (current?.active ?? 1) : data.active ? 1 : 0,
  };
}
async function getSuppliers(db) {
  return (
    await db.query(
      "SELECT s.*,(SELECT COUNT(*) FROM products p WHERE p.supplier_id=s.id) AS product_count FROM suppliers s ORDER BY s.active DESC,s.name",
    )
  ).map((s) => ({
    id: s.id,
    name: s.name,
    email: s.email,
    phone: s.phone,
    address: s.address,
    notes: s.notes,
    active: !!s.active,
    productCount: Number(s.product_count),
  }));
}
async function getStockReceipts(db, { supplierId } = {}) {
  return (
    await db.query(
      `SELECT i.*,p.name AS product_name,s.name AS supplier_name,u.name AS actor_name FROM inventory_transactions i JOIN products p ON p.id=i.product_id LEFT JOIN suppliers s ON s.id=i.supplier_id LEFT JOIN users u ON u.id=i.actor_id WHERE i.delta>0 AND i.supplier_id IS NOT NULL ${supplierId ? "AND i.supplier_id=?" : ""} ORDER BY i.created_at DESC LIMIT 200`,
      supplierId ? [supplierId] : [],
    )
  ).map((i) => ({
    id: i.id,
    productId: i.product_id,
    productName: i.product_name,
    actorName: i.actor_name,
    delta: Number(i.delta),
    supplierId: i.supplier_id,
    supplierName: i.supplier_name,
    supplierReference: i.supplier_reference,
    note: i.note,
    createdAt: i.created_at,
  }));
}
