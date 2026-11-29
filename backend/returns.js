// Returns are recorded cases; only a demo or an administrator-confirmed manual
// settlement can be marked refunded. This module never transfers real money.
import {
  fail,
  uid,
  iso,
  textValue,
  getOrders,
  getSellerOrders,
  changeSellerOrderStatus,
} from "./services.js";

export const refundStatuses = [
  "Requested",
  "Under review",
  "Awaiting seller response",
  "Approved",
  "Rejected",
  "Return pending",
  "Returned",
  "Refund processing",
  "Refunded",
  "Closed",
];
export const refundReasons = [
  "Damaged product",
  "Incorrect product",
  "Different from listing",
  "Unfulfilled order",
  "Cancelled order",
  "Other",
];
const transitions = {
  Requested: [
    "Under review",
    "Awaiting seller response",
    "Approved",
    "Rejected",
  ],
  "Under review": ["Awaiting seller response", "Approved", "Rejected"],
  "Awaiting seller response": ["Under review", "Approved", "Rejected"],
  Approved: ["Return pending", "Refund processing", "Closed"],
  "Return pending": ["Returned", "Under review", "Closed"],
  Returned: ["Refund processing", "Under review"],
  "Refund processing": ["Refunded", "Under review"],
  Refunded: ["Closed"],
  Rejected: ["Under review", "Closed"],
  Closed: [],
};
const requestLimits = new Map();
function limitRequest(userId) {
  const now = Date.now(),
    current = requestLimits.get(userId);
  if (current && now - current.start < 60_000) {
    if (current.count >= 12)
      fail(429, "Too many case updates. Wait a minute and try again.");
    current.count++;
  } else requestLimits.set(userId, { start: now, count: 1 });
  if (requestLimits.size > 10_000)
    for (const [key, value] of requestLimits)
      if (now - value.start > 60_000) requestLimits.delete(key);
}

// Accept raster files only. Evidence stays inside protected database records,
// never in the public uploads directory and never in JSON list responses.
export function validateEvidence(evidence = []) {
  if (!Array.isArray(evidence) || evidence.length > 2)
    fail(400, "Attach up to two PNG, JPEG or WebP photographs.");
  let total = 0;
  return evidence.map((file) => {
    const mimeType = file?.mimeType;
    if (!["image/png", "image/jpeg", "image/webp"].includes(mimeType))
      fail(400, "Evidence must be a PNG, JPEG or WebP photograph.");
    if (
      typeof file.data !== "string" ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(file.data) ||
      file.data.length % 4 !== 0
    )
      fail(400, "The evidence file is not valid base64 image data.");
    const buffer = Buffer.from(file.data, "base64");
    total += buffer.length;
    if (buffer.length < 24 || total > 2 * 1024 * 1024)
      fail(413, "Evidence photographs must total no more than 2 MB.");
    const png =
      buffer
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      buffer.toString("ascii", 12, 16) === "IHDR";
    const jpeg =
      buffer[0] === 255 &&
      buffer[1] === 216 &&
      buffer[2] === 255 &&
      buffer[buffer.length - 2] === 255 &&
      buffer[buffer.length - 1] === 217;
    const webp =
      buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP";
    if (
      !(mimeType === "image/png"
        ? png
        : mimeType === "image/jpeg"
          ? jpeg
          : webp)
    )
      fail(400, "The evidence content does not match its image type.");
    if (
      png &&
      (buffer.readUInt32BE(16) > 16000 || buffer.readUInt32BE(20) > 16000)
    )
      fail(400, "Evidence dimensions are too large.");
    return { mimeType, data: buffer.toString("base64") };
  });
}
function notification(userId, title, message, link = "orders.html") {
  return {
    sql: "INSERT INTO notifications(id,user_id,title,message,link,created_at) VALUES(?,?,?,?,?,?)",
    params: [uid("notice"), userId, title, message, link, iso()],
  };
}
async function adminNotifications(db, title, message) {
  const admins = await db.query(
    "SELECT id FROM users WHERE role='admin' AND account_status='active'",
  );
  return admins.map((admin) =>
    notification(admin.id, title, message, "admin.html"),
  );
}
function canSell(user) {
  return (
    user?.seller_status === "approved" && user?.account_status === "active"
  );
}
function assertParticipant(user, row) {
  if (
    user.role === "admin" ||
    row.user_id === user.id ||
    (row.seller_id === user.id && canSell(user))
  )
    return;
  fail(403, "You can only access your own return or cancellation cases.");
}
function scope(user) {
  if (user.role === "admin") return { where: "", values: [] };
  if (canSell(user) && user.active_mode === "seller")
    return { where: " WHERE r.seller_id=?", values: [user.id] };
  return { where: " WHERE r.user_id=?", values: [user.id] };
}
const refundSelect = `SELECT r.*,i.name AS product_name,i.price*i.quantity AS amount,
  b.name AS buyer_name,s.name AS seller_name,o.payment_method,so.payment_status AS payment_status,
  so.status AS order_status FROM refund_requests r
  JOIN order_items i ON i.id=r.order_item_id JOIN orders o ON o.id=r.order_id
  JOIN users b ON b.id=r.user_id JOIN users s ON s.id=r.seller_id
  LEFT JOIN seller_orders so ON so.id=r.suborder_id`;
async function refundView(db, row) {
  const history = await db.query(
    "SELECT status,note,created_at FROM refund_history WHERE refund_id=? ORDER BY created_at,id",
    [row.id],
  );
  return {
    id: row.id,
    orderId: row.order_id,
    orderItemId: row.order_item_id,
    suborderId: row.suborder_id,
    sellerId: row.seller_id,
    userId: row.user_id,
    reason: row.reason,
    description: row.description,
    status: row.status,
    sellerResponse: row.seller_response,
    decisionReason: row.decision_reason,
    processingMode: row.processing_mode,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    productName: row.product_name,
    buyerName: row.buyer_name,
    sellerName: row.seller_name,
    amount: Number(row.amount),
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,
    evidence: JSON.parse(row.evidence).map((file, index) => ({
      mimeType: file.mimeType,
      url: `/api/refunds/${encodeURIComponent(row.id)}/evidence/${index}`,
    })),
    history: history.map((item) => ({
      status: item.status,
      note: item.note,
      createdAt: item.created_at,
    })),
  };
}
async function findRefund(db, id) {
  const row = (await db.query(refundSelect + " WHERE r.id=?", [id]))[0];
  if (!row) fail(404, "Return request not found.");
  return row;
}
function historyEntry(id, actorId, status, note) {
  return {
    sql: "INSERT INTO refund_history(id,refund_id,actor_id,status,note,created_at) VALUES(?,?,?,?,?,?)",
    params: [uid("refund-history"), id, actorId, status, note, iso()],
  };
}
function updateCase(table, row, fields) {
  const token = uid("case-mutation"),
    guard = uid("case-guard");
  return [
    {
      sql: `UPDATE ${table} SET ${Object.keys(fields)
        .map((key) => `${key}=?`)
        .join(",")},mutation_token=? WHERE id=? AND status=? AND updated_at=?`,
      params: [
        ...Object.values(fields),
        token,
        row.id,
        row.status,
        row.updated_at,
      ],
    },
    {
      sql: `INSERT INTO transaction_guards(id,valid) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM ${table} WHERE id=? AND mutation_token=?) THEN 1 ELSE 0 END`,
      params: [guard, row.id, token],
    },
    { sql: "DELETE FROM transaction_guards WHERE id=?", params: [guard] },
  ];
}
async function saveCaseBatch(db, statements) {
  try {
    await db.batch(statements);
  } catch (error) {
    if (/constraint|transaction_guards|duplicate key/i.test(error.message))
      fail(409, "This case already exists or changed. Refresh and try again.");
    throw error;
  }
}
function cancellationView(row) {
  return {
    id: row.id,
    orderId: row.order_id,
    suborderId: row.suborder_id,
    sellerId: row.seller_id,
    userId: row.user_id,
    status: row.status,
    reason: row.reason,
    response: row.response,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    buyerName: row.buyer_name,
    sellerName: row.seller_name,
  };
}
const cancellationSelect = `SELECT r.*,b.name AS buyer_name,s.name AS seller_name FROM cancellation_requests r JOIN users b ON b.id=r.user_id JOIN users s ON s.id=r.seller_id`;

async function requestCancellation(ctx, orderId, data) {
  const { db, user } = ctx;
  const parent = (
    await db.query("SELECT * FROM orders WHERE id=?", [orderId])
  )[0];
  if (!parent) fail(404, "Order not found.");
  if (parent.user_id !== user.id && user.role !== "admin")
    fail(403, "Only the buyer or administrator can request cancellation.");
  const reason = textValue(data.reason, "Cancellation reason", 5, 1000);
  const suborders = await getSellerOrders(db, { orderId });
  if (!suborders.length)
    fail(
      409,
      "This legacy order needs administrator review before cancellation.",
    );
  const suborder = data.suborderId
    ? suborders.find((item) => item.id === data.suborderId)
    : suborders.length === 1
      ? suborders[0]
      : null;
  if (!suborder)
    fail(
      400,
      "Choose the seller order to cancel. Each seller handles fulfilment separately.",
    );
  const existing = (
    await db.query(cancellationSelect + " WHERE r.suborder_id=?", [suborder.id])
  )[0];
  if (existing) return cancellationView(existing);
  if (["Cancelled", "Completed"].includes(suborder.status))
    fail(
      409,
      "This seller order is already closed. Use a return request for an issue after completion.",
    );
  const automatic = ["Pending", "Confirmed"].includes(suborder.status);
  const id = uid("cancellation"),
    now = iso(),
    status = automatic ? "Approved" : "Requested";
  const statements = [
    {
      sql: "INSERT INTO cancellation_requests(id,order_id,suborder_id,seller_id,user_id,status,reason,response,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
      params: [
        id,
        orderId,
        suborder.id,
        suborder.sellerId,
        parent.user_id,
        status,
        reason,
        automatic
          ? "Cancelled before processing. Any payment refund needs a separate recorded return case."
          : "",
        now,
        now,
      ],
    },
    notification(
      parent.user_id,
      "Cancellation " + status.toLowerCase(),
      `Seller order ${suborder.id}: ${reason}`,
    ),
    notification(
      suborder.sellerId,
      "Order cancellation " + status.toLowerCase(),
      `Seller order ${suborder.id}: ${reason}`,
      "seller.html",
    ),
  ];
  if (!automatic) {
    const guard = uid("case-request-guard");
    // Status changes take the same parent lock. Reject a stale request if the
    // seller order was completed or cancelled while the buyer filled the form.
    statements.unshift(
      {
        sql: "UPDATE orders SET mutation_token=? WHERE id=?",
        params: [uid("case-lock"), orderId],
      },
      {
        sql: "INSERT INTO transaction_guards(id,valid) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM seller_orders WHERE id=? AND status=?) THEN 1 ELSE 0 END",
        params: [guard, suborder.id, suborder.status],
      },
      { sql: "DELETE FROM transaction_guards WHERE id=?", params: [guard] },
    );
    statements.push(
      ...(await adminNotifications(
        db,
        "Cancellation request",
        `Order ${orderId} requires seller review.`,
      )),
    );
  }
  // Record the approved case in the same transaction as the guarded status
  // change and stock restoration. A case-write failure must not cancel an order.
  if (automatic)
    await changeSellerOrderStatus(db, user, suborder, "Cancelled", {
      note: reason,
      extraStatements: statements,
    });
  else await saveCaseBatch(db, statements);
  return cancellationView(
    (await db.query(cancellationSelect + " WHERE r.id=?", [id]))[0],
  );
}

export async function handleReturns(ctx) {
  const { db, user, path, method, body, json, needUser, needAdmin, demoMode } =
    ctx;
  const isRelevant =
    path.startsWith("/api/refunds") ||
    path.startsWith("/api/cancellations") ||
    /^\/api\/orders\/[^/]+\/(cancellation|status)$/.test(path);
  if (!isRelevant) return null;
  // Status routes for normal fulfilment are owned by the marketplace API.
  if (path.endsWith("/status") && method !== "PATCH") return null;
  needUser();
  if (user.role === "staff")
    fail(403, "Pickup staff do not manage return cases.");

  if (path === "/api/refunds" && method === "GET") {
    const access = scope(user),
      rows = await db.query(
        refundSelect + access.where + " ORDER BY r.created_at DESC",
        access.values,
      );
    return json({
      refunds: await Promise.all(rows.map((row) => refundView(db, row))),
      statuses: refundStatuses,
      reasons: refundReasons,
    });
  }
  if (path === "/api/refunds" && method === "POST") {
    limitRequest(user.id);
    const data = await body();
    const itemId = textValue(data.orderItemId, "Order item", 1, 120);
    const item = (
      await db.query(
        `SELECT i.*,o.user_id,so.payment_status AS payment_status,o.payment_method,so.status AS order_status FROM order_items i JOIN orders o ON o.id=i.order_id LEFT JOIN seller_orders so ON so.id=i.seller_order_id WHERE i.id=?`,
        [itemId],
      )
    )[0];
    if (!item) fail(404, "Order item not found.");
    if (item.user_id !== user.id)
      fail(403, "You can only request a return for your own purchase.");
    if (!item.seller_id || !item.seller_order_id)
      fail(
        409,
        "This legacy item needs administrator review before a return can be recorded.",
      );
    if (
      (
        await db.query("SELECT id FROM refund_requests WHERE order_item_id=?", [
          itemId,
        ])
      ).length
    )
      fail(
        409,
        "This item already has a return case. Open that case or escalate it.",
      );
    const reason = textValue(data.reason, "Return reason", 3, 100);
    if (!refundReasons.includes(reason))
      fail(400, "Choose a listed return reason.");
    const description = textValue(
      data.description,
      "Return description",
      10,
      3000,
    );
    if (item.order_status === "Pending")
      fail(
        409,
        "The seller order has not been accepted. Request cancellation instead.",
      );
    if (
      [
        "Damaged product",
        "Incorrect product",
        "Different from listing",
      ].includes(reason) &&
      item.order_status !== "Completed"
    )
      fail(
        409,
        "Report a received-product issue after the seller order is completed.",
      );
    if (reason === "Cancelled order" && item.order_status !== "Cancelled")
      fail(409, "Request cancellation first, then open a refund case.");
    const evidence = validateEvidence(data.evidence);
    const id = uid("refund"),
      now = iso();
    await saveCaseBatch(db, [
      {
        sql: "INSERT INTO refund_requests(id,order_id,order_item_id,suborder_id,seller_id,user_id,reason,description,status,evidence,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        params: [
          id,
          item.order_id,
          item.id,
          item.seller_order_id,
          item.seller_id,
          user.id,
          reason,
          description,
          "Requested",
          JSON.stringify(evidence),
          now,
          now,
        ],
      },
      historyEntry(
        id,
        user.id,
        "Requested",
        "Buyer submitted a return or refund request.",
      ),
      notification(
        item.seller_id,
        "New return request",
        `Please respond to the case for ${item.name}.`,
        "seller.html",
      ),
      notification(
        user.id,
        "Return request recorded",
        "Your case has been saved. A refund is subject to review; no money has been transferred.",
      ),
      ...(await adminNotifications(
        db,
        "New return case",
        `A buyer submitted case ${id}.`,
      )),
    ]);
    return json(
      { refund: await refundView(db, await findRefund(db, id)) },
      201,
    );
  }
  const evidenceMatch = path.match(
    /^\/api\/refunds\/([^/]+)\/evidence\/(\d+)$/,
  );
  if (evidenceMatch && method === "GET") {
    const row = await findRefund(db, evidenceMatch[1]);
    assertParticipant(user, row);
    const file = JSON.parse(row.evidence)[Number(evidenceMatch[2])];
    if (!file) fail(404, "Evidence photograph not found.");
    return new Response(Buffer.from(file.data, "base64"), {
      status: 200,
      headers: {
        "content-type": file.mimeType,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "content-disposition": "inline",
      },
    });
  }
  const refundMatch = path.match(/^\/api\/refunds\/([^/]+)$/);
  if (refundMatch && method === "GET") {
    const row = await findRefund(db, refundMatch[1]);
    assertParticipant(user, row);
    return json({ refund: await refundView(db, row) });
  }
  const respondMatch = path.match(/^\/api\/refunds\/([^/]+)\/respond$/);
  if (respondMatch && method === "POST") {
    limitRequest(user.id);
    const row = await findRefund(db, respondMatch[1]);
    if (!canSell(user) || row.seller_id !== user.id)
      fail(
        403,
        "Only the approved seller responsible for this item can respond.",
      );
    if (
      !["Requested", "Awaiting seller response", "Under review"].includes(
        row.status,
      )
    )
      fail(409, "This case is not awaiting a seller response.");
    const data = await body(),
      response = textValue(data.response, "Seller response", 5, 3000),
      now = iso();
    await saveCaseBatch(db, [
      ...updateCase("refund_requests", row, {
        seller_response: response,
        status: "Under review",
        updated_at: now,
      }),
      historyEntry(
        row.id,
        user.id,
        "Under review",
        `Seller response: ${response}`,
      ),
      notification(row.user_id, "Seller responded to your return", response),
      ...(await adminNotifications(
        db,
        data.escalate ? "Return dispute escalated" : "Return ready for review",
        `Case ${row.id}: ${response}`,
      )),
    ]);
    return json({ refund: await refundView(db, await findRefund(db, row.id)) });
  }
  const escalateMatch = path.match(/^\/api\/refunds\/([^/]+)\/escalate$/);
  if (escalateMatch && method === "POST") {
    limitRequest(user.id);
    const row = await findRefund(db, escalateMatch[1]);
    assertParticipant(user, row);
    if (["Closed", "Refunded"].includes(row.status))
      fail(409, "This case is closed.");
    const data = await body(),
      reason = textValue(data.reason, "Escalation reason", 5, 3000);
    await saveCaseBatch(db, [
      ...updateCase("refund_requests", row, {
        status: "Under review",
        updated_at: iso(),
      }),
      historyEntry(
        row.id,
        user.id,
        "Under review",
        `Dispute escalated: ${reason}`,
      ),
      ...(await adminNotifications(
        db,
        "Return dispute escalated",
        `Case ${row.id}: ${reason}`,
      )),
    ]);
    return json({ refund: await refundView(db, await findRefund(db, row.id)) });
  }
  if (refundMatch && method === "PATCH") {
    needAdmin();
    limitRequest(user.id);
    const row = await findRefund(db, refundMatch[1]),
      data = await body();
    const status = textValue(data.status, "Case status", 3, 40),
      reason = textValue(data.reason, "Decision reason", 5, 3000);
    if (
      !refundStatuses.includes(status) ||
      !transitions[row.status]?.includes(status)
    )
      fail(409, `The case cannot move from ${row.status} to ${status}.`);
    let processingMode = row.processing_mode;
    if (["Refund processing", "Refunded"].includes(status)) {
      const paid =
        row.payment_status === "Paid" &&
        (row.payment_method !== "cod" || row.order_status === "Completed");
      if (!paid)
        fail(
          409,
          "There is no recorded payment eligible for a refund. Close the case with the outcome instead.",
        );
      processingMode = demoMode ? "demo" : "manual";
      if (!demoMode && status === "Refunded" && data.manualConfirmed !== true)
        fail(
          400,
          "Confirm that the approved manual refund was completed. The platform does not transfer money.",
        );
    }
    const settlementNote =
      status === "Refunded"
        ? demoMode
          ? `${reason} [SIMULATED refund: no money transferred.]`
          : `${reason} [Administrator confirmed an external manual settlement; no platform transfer.]`
        : reason;
    await saveCaseBatch(db, [
      ...updateCase("refund_requests", row, {
        status,
        decision_reason: settlementNote,
        processing_mode: processingMode,
        updated_at: iso(),
      }),
      historyEntry(row.id, user.id, status, settlementNote),
      notification(row.user_id, `Return case: ${status}`, settlementNote),
      notification(
        row.seller_id,
        `Return case: ${status}`,
        settlementNote,
        "seller.html",
      ),
      {
        sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
        params: [
          uid("audit"),
          user.id,
          "refund-decision",
          row.id,
          `${row.status} → ${status}: ${settlementNote}`,
          iso(),
        ],
      },
    ]);
    return json({
      refund: await refundView(db, await findRefund(db, row.id)),
      message:
        status === "Refunded"
          ? demoMode
            ? "Simulated refund recorded. No money was transferred."
            : "Manual settlement confirmation recorded. No money was transferred by the platform."
          : "Return case updated.",
    });
  }
  const cancellationMatch = path.match(
    /^\/api\/orders\/([^/]+)\/(cancellation|status)$/,
  );
  if (cancellationMatch && (method === "POST" || method === "PATCH")) {
    const data = await body();
    if (
      cancellationMatch[2] === "status" &&
      !["cancelled", "canceled"].includes(String(data.status).toLowerCase())
    )
      return null;
    limitRequest(user.id);
    const cancellation = await requestCancellation(
      ctx,
      cancellationMatch[1],
      data,
    );
    return json(
      {
        cancellation,
        order: (await getOrders(db, { id: cancellationMatch[1] }))[0],
      },
      cancellation.status === "Requested" ? 202 : 200,
    );
  }
  if (path === "/api/cancellations" && method === "GET") {
    const access = scope(user),
      rows = await db.query(
        cancellationSelect + access.where + " ORDER BY r.created_at DESC",
        access.values,
      );
    return json({ cancellations: rows.map(cancellationView) });
  }
  const decisionMatch = path.match(/^\/api\/cancellations\/([^/]+)$/);
  if (decisionMatch && method === "PATCH") {
    limitRequest(user.id);
    const row = (
      await db.query(cancellationSelect + " WHERE r.id=?", [decisionMatch[1]])
    )[0];
    if (!row) fail(404, "Cancellation request not found.");
    if (user.role !== "admin" && (!canSell(user) || row.seller_id !== user.id))
      fail(
        403,
        "Only the responsible seller or administrator can review this cancellation.",
      );
    if (row.status !== "Requested")
      fail(409, "This cancellation was already reviewed.");
    const data = await body(),
      status = data.status,
      reason = textValue(data.reason, "Cancellation decision reason", 5, 1000);
    if (!["Approved", "Rejected"].includes(status))
      fail(400, "Approve or reject the cancellation request.");
    const statements = [
      ...updateCase("cancellation_requests", row, {
        status,
        response: reason,
        updated_at: iso(),
      }),
      notification(row.user_id, `Cancellation ${status.toLowerCase()}`, reason),
      {
        sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
        params: [
          uid("audit"),
          user.id,
          "cancellation-decision",
          row.id,
          `${status}: ${reason}`,
          iso(),
        ],
      },
    ];
    if (status === "Approved") {
      const suborder = (await getSellerOrders(db, { id: row.suborder_id }))[0];
      if (!suborder) fail(404, "Seller order not found.");
      // The case claim and the cancellation share a transaction: a concurrent
      // rejection cannot leave rejected paperwork for cancelled inventory.
      await changeSellerOrderStatus(db, user, suborder, "Cancelled", {
        note: reason,
        override: true,
        extraStatements: statements,
      });
    } else await saveCaseBatch(db, statements);
    return json({
      cancellation: cancellationView(
        (await db.query(cancellationSelect + " WHERE r.id=?", [row.id]))[0],
      ),
    });
  }
  return null;
}
