// Order emails are durable work items. SMTP acceptance is recorded separately
// from an order's business outcome, so an unavailable mail server cannot undo it.
import { randomUUID } from "node:crypto";
import { authConfiguration, CAMPUS_ADDRESS } from "./config.js";
import { createMailer } from "./mail.js";
const stamp = () => new Date().toISOString();
const identifier = (prefix) => `${prefix}-${randomUUID()}`;
const amount = (value) => `BDT ${Number(value || 0).toLocaleString("en-BD")}`;
export const isFictionalRecipient = (user) =>
  /^(demo-|sample-)/.test(user.id || "") ||
  /@(?:campuskart\.demo|example\.(?:test|com|org|net))$/i.test(
    user.email || "",
  ) ||
  /\.(?:test|invalid|example)$/i.test((user.email || "").split("@")[1] || "");
function websiteLink(config, page) {
  try {
    const url = new URL(config.appUrl);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return "Open CampusKart BD to view the saved order.";
    return new URL(page, url.origin).href;
  } catch {
    return "Open CampusKart BD to view the saved order.";
  }
}
const orderItems = (items) =>
  items
    .map(
      (item) =>
        `- ${item.name} × ${item.quantity}: ${amount(Number(item.price) * Number(item.quantity))}`,
    )
    .join("\n");
function paymentNote(order) {
  if (order.payment_method === "cod")
    return "Cash payment is recorded when the relevant seller order is completed. This email is not proof of an electronic transfer.";
  return "Wallet/card payments in this build are simulated. No real charge or transfer is made by CampusKart BD.";
}
function groupDetails(group, items, { buyer = true } = {}) {
  return [
    `Seller: ${group.seller_name}`,
    `Seller order: ${group.id}`,
    `Status: ${group.status}`,
    `Fulfilment: ${group.fulfillment}`,
    group.fulfillment === "delivery"
      ? `Delivery arrangement: ${group.address}`
      : `Campus: ${CAMPUS_ADDRESS}`,
    ...(buyer && group.status === "Ready for Pickup" && group.pickup_code
      ? [
          `Pickup code: ${group.pickup_code}`,
          "Share this code only when collecting this seller's items.",
        ]
      : []),
    orderItems(items),
    `Seller-order total: ${amount(group.total)}`,
    `Recorded payment status: ${group.payment_status}`,
  ].join("\n");
}

export async function queueOrderEmail(
  db,
  {
    orderId,
    event,
    sellerOrderId = null,
    eventKey = "",
    config: overrides,
  } = {},
) {
  const supported = [
    "confirmation",
    "status",
    "payment",
    "cancellation_requested",
    "cancellation_reviewed",
    "refund_update",
  ];
  if (!supported.includes(event))
    throw new Error("Unsupported order email event.");
  const config = authConfiguration(overrides);
  const order = (
    await db.query(
      "SELECT o.*,u.name AS buyer_name FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=?",
      [orderId],
    )
  )[0];
  if (!order) return { queued: 0, skipped: 0 };
  const groups = await db.query(
    "SELECT s.*,u.name AS seller_name FROM seller_orders s JOIN users u ON u.id=s.seller_id WHERE s.order_id=? ORDER BY s.id",
    [orderId],
  );
  const items = await db.query(
    "SELECT * FROM order_items WHERE order_id=? ORDER BY id",
    [orderId],
  );
  const group = sellerOrderId
    ? groups.find((row) => row.id === sellerOrderId)
    : null;
  if (sellerOrderId && !group) return { queued: 0, skipped: 0 };
  const buyer = (
    await db.query(
      "SELECT id,name,email,email_verified FROM users WHERE id=?",
      [order.user_id],
    )
  )[0];
  const targets = [];
  const scope = group?.id || order.id;
  let label = "Order update",
    detail = "",
    discriminator = eventKey || group?.status || order.status;
  if (event === "confirmation") {
    label = "Order confirmation";
    discriminator = "created";
  }
  if (event === "status")
    label =
      (group?.status || order.status) === "Ready for Pickup"
        ? "Ready for pickup"
        : `Order ${String(group?.status || order.status).toLowerCase()}`;
  if (event === "payment") {
    label = "Payment record updated";
    discriminator = eventKey || order.payment_status;
  }
  if (event.startsWith("cancellation_")) {
    const record = eventKey
      ? (
          await db.query("SELECT * FROM cancellation_requests WHERE id=?", [
            eventKey.split(":")[0],
          ])
        )[0]
      : null;
    label =
      event === "cancellation_requested"
        ? "Cancellation request recorded"
        : "Cancellation decision recorded";
    if (record) {
      detail = `Cancellation case: ${record.id}\nDecision/status: ${record.status}\nReason: ${record.reason}\nResponse: ${record.response || "Awaiting seller or administrator review."}`;
      discriminator = `${record.id}:${record.status}`;
    } else
      detail =
        "Cancellation is subject to the recorded seller-order status and marketplace policy.";
  }
  if (event === "refund_update") {
    const record = eventKey
      ? (
          await db.query("SELECT * FROM refund_requests WHERE id=?", [
            eventKey.split(":")[0],
          ])
        )[0]
      : null;
    label = "Return or refund case updated";
    if (record) {
      detail = `Return case: ${record.id}\nStatus: ${record.status}\nReason: ${record.reason}\nSeller response: ${record.seller_response || "No response recorded yet."}\nDecision: ${record.decision_reason || "Awaiting review."}\n${record.processing_mode === "demo" ? "Any refund is simulated; no money is transferred." : "CampusKart BD does not transfer refund money. An external manual settlement must be confirmed separately."}`;
      discriminator = `${record.id}:${record.status}:${record.updated_at}`;
    }
  }
  const selectedGroups = group ? [group] : groups;
  const buyerContent = [
    `Hello ${buyer.name},`,
    `${label} for ${order.id}.`,
    detail,
    ...(selectedGroups.length
      ? selectedGroups.map((sale) =>
          groupDetails(
            sale,
            items.filter((item) => item.seller_order_id === sale.id),
          ),
        )
      : [
          orderItems(items),
          `Order total: ${amount(order.total)}`,
          `Status: ${order.status}`,
        ]),
    ...(event === "confirmation"
      ? [`Complete order total: ${amount(order.total)}`]
      : []),
    paymentNote(order),
    "Each seller is responsible for their own items and fulfilment arrangements.",
    websiteLink(config, "orders.html"),
    "Review the refund, return and cancellation policy in the order page.",
  ]
    .filter(Boolean)
    .join("\n\n");
  targets.push({
    user: buyer,
    scope,
    event,
    discriminator,
    subject: `${label} — ${order.id}`,
    body: buyerContent,
  });
  if (
    event === "confirmation" ||
    event.startsWith("cancellation_") ||
    event === "refund_update"
  ) {
    for (const sale of selectedGroups) {
      const seller = (
        await db.query(
          "SELECT id,name,email,email_verified FROM users WHERE id=?",
          [sale.seller_id],
        )
      )[0];
      targets.push({
        user: seller,
        scope: sale.id,
        sellerOrderId: sale.id,
        event: event === "confirmation" ? "new_order" : event,
        discriminator: event === "confirmation" ? "created" : discriminator,
        subject: `${event === "confirmation" ? "New seller order" : label} — ${sale.id}`,
        body: [
          `Hello ${seller.name},`,
          event === "confirmation"
            ? "A buyer placed an order for your listings. Manage only your seller order below."
            : label,
          detail,
          `Buyer: ${order.buyer_name}`,
          groupDetails(
            sale,
            items.filter((item) => item.seller_order_id === sale.id),
            { buyer: false },
          ),
          paymentNote(order),
          websiteLink(config, "seller.html"),
          "Keep accepted orders and respond to cancellation or return requests through CampusKart BD.",
        ]
          .filter(Boolean)
          .join("\n\n"),
      });
    }
  }
  let queued = 0,
    skipped = 0;
  const now = stamp();
  // A unique deduplication key makes idempotent checkout and repeated status
  // observations reuse the same email record rather than send another message.
  for (const target of targets) {
    const skipReason = order.is_sample
      ? "Sample order: no real email is sent."
      : isFictionalRecipient(target.user)
        ? "Fictional demo recipient: no real email is sent."
        : !target.user.email_verified
          ? "Recipient email is unverified; no email is sent."
          : "";
    const rows = await db.query(
      "INSERT INTO email_outbox(id,dedup_key,order_id,seller_order_id,recipient_user_id,recipient,event,subject,body,status,next_attempt_at,last_error,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(dedup_key) DO NOTHING RETURNING id",
      [
        identifier("email"),
        `${target.event}:${target.scope}:${target.discriminator}:${target.user.id}`,
        order.id,
        target.sellerOrderId || group?.id || null,
        target.user.id,
        target.user.email,
        target.event,
        `CampusKart BD: ${target.subject}`,
        target.body,
        skipReason ? "skipped" : "pending",
        now,
        skipReason,
        now,
        now,
      ],
    );
    if (rows.length) {
      if (skipReason) skipped++;
      else queued++;
    }
  }
  return { queued, skipped };
}

export function createOrderEmailDispatcher({
  db,
  config: overrides,
  sendMail,
  maxAttempts,
  clock = () => new Date(),
} = {}) {
  const config = authConfiguration(overrides),
    mailer = createMailer(config, sendMail);
  const retries = Math.max(
    1,
    Math.min(
      10,
      Math.trunc(Number(maxAttempts ?? config.orderEmailMaxAttempts)) || 5,
    ),
  );
  let running = null,
    stopped = false;
  async function run(limit = 10) {
    const now = clock().toISOString();
    if (!mailer.available) {
      await db.query(
        "UPDATE email_outbox SET last_error=?,updated_at=? WHERE status='pending' AND last_error<>?",
        [
          "SMTP is not configured. This email is queued; no email has been sent.",
          now,
          "SMTP is not configured. This email is queued; no email has been sent.",
        ],
      );
      return { accepted: 0, failed: 0, configured: false };
    }
    const stale = new Date(clock().getTime() - 5 * 60000).toISOString();
    const rows = await db.query(
      "SELECT id FROM email_outbox WHERE attempts<? AND ((status IN ('pending','failed') AND next_attempt_at<=?) OR (status='sending' AND locked_at<?)) ORDER BY created_at LIMIT ?",
      [retries, now, stale, Math.min(50, Math.max(1, Number(limit) || 10))],
    );
    const summary = { accepted: 0, failed: 0, configured: true };
    for (const candidate of rows) {
      if (stopped) break;
      const claim = identifier("claim"),
        claimedAt = clock().toISOString();
      const row = (
        await db.query(
          "UPDATE email_outbox SET status='sending',attempts=attempts+1,locked_at=?,claim_token=?,updated_at=?,last_error='' WHERE id=? AND attempts<? AND ((status IN ('pending','failed') AND next_attempt_at<=?) OR (status='sending' AND locked_at<?)) RETURNING *",
          [
            claimedAt,
            claim,
            claimedAt,
            candidate.id,
            retries,
            claimedAt,
            stale,
          ],
        )
      )[0];
      if (!row) continue;
      try {
        const recipient = (
          await db.query(
            "SELECT id,email,email_verified,membership_status,account_status FROM users WHERE id=?",
            [row.recipient_user_id],
          )
        )[0];
        if (
          !recipient ||
          isFictionalRecipient(recipient) ||
          !recipient.email_verified ||
          recipient.membership_status !== "approved" ||
          recipient.account_status !== "active" ||
          recipient.email.toLowerCase() !== row.recipient.toLowerCase()
        ) {
          await db.query(
            "UPDATE email_outbox SET status='skipped',attempts=attempts-1,last_error=?,updated_at=?,locked_at='',claim_token='' WHERE id=? AND claim_token=?",
            [
              "Recipient is no longer an active, approved member with the verified queued email address. No email was sent.",
              clock().toISOString(),
              row.id,
              claim,
            ],
          );
          continue;
        }
        // Deterministic Message-ID also helps a mail provider recognize a retry
        // after a process interruption. SMTP itself cannot promise exactly once.
        const messageDomain =
          String(config.smtpFrom || "").match(/@([a-z0-9.-]+)/i)?.[1] ||
          "campuskartbd.local";
        const result = await mailer.send({
          to: row.recipient,
          subject: row.subject,
          text: row.body,
          messageId: `<${row.id}@${messageDomain}>`,
        });
        const acceptedAt = clock().toISOString();
        await db.query(
          "UPDATE email_outbox SET status='accepted',provider_message_id=?,accepted_at=?,updated_at=?,locked_at='',claim_token='' WHERE id=? AND claim_token=?",
          [
            String(result.messageId || "").slice(0, 255),
            acceptedAt,
            acceptedAt,
            row.id,
            claim,
          ],
        );
        summary.accepted++;
      } catch {
        const next = new Date(
          clock().getTime() +
            Math.min(3600, 30 * 2 ** (row.attempts - 1)) * 1000,
        ).toISOString();
        await db.query(
          "UPDATE email_outbox SET status='failed',last_error=?,next_attempt_at=?,updated_at=?,locked_at='',claim_token='' WHERE id=? AND claim_token=?",
          [
            row.attempts >= retries
              ? "SMTP delivery was not confirmed. Retry limit reached; an administrator may retry after checking configuration."
              : "SMTP delivery was not confirmed. A bounded retry is scheduled.",
            next,
            clock().toISOString(),
            row.id,
            claim,
          ],
        );
        summary.failed++;
      }
    }
    return summary;
  }
  return {
    configured: mailer.available,
    dispatchPending(limit) {
      if (stopped)
        return Promise.resolve({ accepted: 0, failed: 0, stopped: true });
      if (!running)
        running = run(limit).finally(() => {
          running = null;
        });
      return running;
    },
    async close() {
      stopped = true;
      if (running) await running;
    },
  };
}

export async function getEmailStatus(db, { config: overrides, sendMail } = {}) {
  const config = authConfiguration(overrides),
    configured = createMailer(config, sendMail).available;
  const summary = {
    pending: 0,
    sending: 0,
    accepted: 0,
    failed: 0,
    skipped: 0,
    total: 0,
  };
  for (const row of await db.query(
    "SELECT status,COUNT(*) AS count FROM email_outbox GROUP BY status",
  )) {
    summary[row.status] = Number(row.count);
    summary.total += Number(row.count);
  }
  const rows = await db.query(
    "SELECT id,order_id,seller_order_id,recipient,event,status,attempts,last_error,created_at,updated_at,accepted_at FROM email_outbox ORDER BY created_at DESC,id DESC LIMIT 60",
  );
  return {
    configured,
    configuration: {
      smtpHostConfigured: Boolean(config.smtpHost),
      smtpFromConfigured: Boolean(config.smtpFrom),
      appUrlConfigured: Boolean(config.appUrl),
      transport: "SMTP",
      tlsRequired: true,
    },
    summary,
    recent: rows.map((row) => ({
      id: row.id,
      orderId: row.order_id,
      sellerOrderId: row.seller_order_id,
      recipient: row.recipient,
      event: row.event,
      status: row.status,
      attempts: row.attempts,
      lastError: row.last_error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      acceptedAt: row.accepted_at,
    })),
    message: configured
      ? "Accepted means the SMTP server accepted the recipient, not proof that the message reached the inbox. Check the recipient's inbox and spam folder separately."
      : "SMTP is not configured. Real-recipient emails remain queued; fictional demo recipients are skipped. No successful delivery is claimed.",
  };
}
