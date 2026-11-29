/* The server verifies purchase ownership, seller isolation and request transitions. */
(function () {
  "use strict";
  const CK = window.CampusKart,
    { api, escapeHtml: h, money, notify } = CK;
  const reasons = [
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
    "Awaiting seller response": ["Under review", "Approved", "Rejected"],
    "Under review": ["Awaiting seller response", "Approved", "Rejected"],
    Approved: ["Return pending", "Refund processing", "Closed"],
    "Return pending": ["Returned", "Under review", "Closed"],
    Returned: ["Refund processing", "Under review"],
    "Refund processing": ["Refunded", "Under review"],
    Refunded: ["Closed"],
    Rejected: ["Under review", "Closed"],
    Closed: [],
  };
  let orders = [];
  function getDialog() {
    let dialog = document.getElementById("request-dialog");
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.id = "request-dialog";
      dialog.className = "workspace-dialog";
      dialog.setAttribute("aria-labelledby", "request-title");
      document.body.appendChild(dialog);
    }
    return dialog;
  }
  function openRequestForm(order) {
    const dialog = getDialog();
    dialog.innerHTML = `<div class="workspace-actions"><h2 id="request-title">Request a refund or return</h2><button class="icon-button" data-close-request aria-label="Close request">×</button></div><p class="muted">Describe the issue and give your seller an opportunity to respond. A request does not guarantee a refund.</p><form id="refund-form" class="compact-form"><label class="field">Order item<select name="orderItemId">${order.items.map((i) => `<option value="${h(i.id)}">${h(i.name)} · ${money(i.price * i.quantity)}</option>`).join("")}</select></label><label class="field">Reason<select name="reason">${reasons.map((r) => `<option>${r}</option>`).join("")}</select></label><label class="field">What happened?<textarea name="description" required minlength="10" maxlength="3000"></textarea></label><label class="field">Supporting photo (optional, PNG/JPEG/WebP, maximum 2 MB)<input type="file" name="evidence" accept="image/png,image/jpeg,image/webp"></label><p class="small muted">Evidence is shared with the seller and administrators involved in your request. ${"Digital payments and refunds are simulated. Offline repayments require confirmed manual handling."}</p><p id="request-error" class="error-message" role="alert" hidden></p><button class="button button-primary">Submit request</button></form>`;
    dialog.querySelector("[data-close-request]").onclick = () => dialog.close();
    dialog.showModal();
    document.getElementById("refund-form").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget),
        button = e.currentTarget.querySelector("button");
      button.disabled = true;
      try {
        const body = {
          orderItemId: f.get("orderItemId"),
          reason: f.get("reason"),
          description: f.get("description"),
        };
        const file = f.get("evidence");
        if (file?.size) {
          if (file.size > 2 * 1024 * 1024)
            throw new Error("Evidence must be smaller than 2 MB.");
          const data = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(",")[1]);
            reader.onerror = () =>
              reject(new Error("Could not read evidence."));
            reader.readAsDataURL(file);
          });
          body.evidence = [{ mimeType: file.type, data }];
        }
        await api("/api/refunds", { method: "POST", body });
        dialog.close();
        notify("Your request was recorded. Follow its status below.");
        await refreshBuyerRequests();
      } catch (error) {
        document.getElementById("request-error").textContent = error.message;
        document.getElementById("request-error").hidden = false;
      } finally {
        button.disabled = false;
      }
    };
  }
  function openCancellationForm(order) {
    const dialog = getDialog(),
      suborders = order.sellerOrders || order.suborders || [];
    dialog.innerHTML = `<div class="workspace-actions"><h2 id="request-title">Request cancellation</h2><button class="icon-button" data-close-request aria-label="Close request">×</button></div><p>Before preparation, eligible requests can be approved immediately. Prepared orders need review; completed orders use the refund process.</p><form id="cancellation-form" class="compact-form"><label class="field">Seller fulfilment<select name="suborderId" required>${suborders
      .filter((s) => !["Completed", "Cancelled"].includes(s.status))
      .map(
        (s) =>
          `<option value="${h(s.id)}">${h(s.sellerName || s.sellerId || "Seller")} · ${h(s.status)}</option>`,
      )
      .join(
        "",
      )}</select></label><label class="field">Cancellation reason<textarea name="reason" required minlength="5" maxlength="1000"></textarea></label><p id="request-error" class="error-message" role="alert" hidden></p><button class="button button-primary">Submit cancellation request</button></form>`;
    dialog.querySelector("[data-close-request]").onclick = () => dialog.close();
    dialog.showModal();
    document.getElementById("cancellation-form").onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api(
          "/api/orders/" + encodeURIComponent(order.id) + "/cancellation",
          {
            method: "POST",
            body: Object.fromEntries(new FormData(e.currentTarget)),
          },
        );
        dialog.close();
        notify(
          "Cancellation " +
            String(r.cancellation?.status || "requested").toLowerCase() +
            ".",
        );
        location.reload();
      } catch (error) {
        document.getElementById("request-error").textContent = error.message;
        document.getElementById("request-error").hidden = false;
      }
    };
  }
  async function renderRequests(target, role = "buyer") {
    target.innerHTML =
      '<p class="muted">Loading refunds and cancellations…</p>';
    try {
      const [data, cancel] = await Promise.all([
        api("/api/refunds"),
        api("/api/cancellations"),
      ]);
      target.innerHTML = `<h2>Refund & return requests</h2><p class="small muted">${role === "admin" ? "Record a reason for each decision. Digital refunds are simulated; confirm offline repayments before recording a manual refund." : "Requests and responses are recorded. An administrator reviews disputes and makes the final decision."}</p>${data.refunds?.length ? data.refunds.map((r) => `<article class="request-card"><div class="workspace-actions"><h3>${h(r.productName)} · ${money(r.amount)}</h3><span class="tag">${h(r.status)}</span></div><p class="small muted">Request ${h(r.id)} · ${h(r.buyerName || "Buyer")} → ${h(r.sellerName || "Seller")} · ${h(r.processingMode)}</p><p><strong>${h(r.reason)}</strong></p><p>${h(r.description)}</p>${r.sellerResponse ? `<p class="info-note">Seller response: ${h(r.sellerResponse)}</p>` : ""}${r.decisionReason ? `<p class="info-note">Decision: ${h(r.decisionReason)}</p>` : ""}<div class="evidence-grid">${(r.evidence || []).map((e, i) => `<a href="${h(e.url)}" target="_blank" rel="noopener"><img src="${h(e.url)}" alt="Supporting evidence ${i + 1}"></a>`).join("")}</div><details><summary>Request history</summary>${(r.history || []).map((t) => `<p class="small">${h(t.status)} · ${h(t.note)} <span class="muted">${h(t.createdAt)}</span></p>`).join("")}</details>${role === "seller" && ["Requested", "Awaiting seller response", "Under review"].includes(r.status) ? `<form data-refund-response="${h(r.id)}" class="compact-form"><label class="field">Your response<textarea name="response" required minlength="5" maxlength="3000"></textarea></label><label class="check-label"><input type="checkbox" name="escalate">Escalate this dispute to an administrator</label><button class="button button-outline">Record response</button></form>` : ""}${role === "admin" && (transitions[r.status] || []).length ? `<form data-refund-decision="${h(r.id)}" class="compact-form"><label class="field">Decision or next step<select name="status">${(transitions[r.status] || []).map((s) => `<option>${s}</option>`).join("")}</select></label><label class="field">Recorded decision reason<textarea name="reason" required minlength="5" maxlength="3000"></textarea></label><label class="check-label"><input type="checkbox" name="manualConfirmed">For manual refunds: I confirm the offline refund has been completed.</label><button class="button button-primary">Record decision</button></form>` : ""}${role === "buyer" && !["Closed", "Refunded"].includes(r.status) ? `<form data-refund-escalate="${h(r.id)}" class="compact-form"><label class="field">Escalate this request to an administrator<textarea name="reason" required minlength="5" maxlength="3000" placeholder="Explain the unresolved issue or disputed decision"></textarea></label><button class="button button-outline">Escalate request</button></form>` : ""}</article>`).join("") : '<p class="muted">No refund or return requests.</p>'}<h2>Cancellation requests</h2>${cancel.cancellations?.length ? cancel.cancellations.map((c) => `<article class="request-card"><h3>${h(c.orderId)} · ${h(c.status)}</h3><p>${h(c.reason)}</p>${c.response ? `<p class="muted">Decision: ${h(c.response)}</p>` : ""}${role !== "buyer" && c.status === "Requested" ? `<form data-cancellation-decision="${h(c.id)}" class="compact-form"><label class="field">Decision<select name="status"><option>Approved</option><option>Rejected</option></select></label><label class="field">Reason<input name="reason" required minlength="5" maxlength="1000"></label><button class="button button-primary">Record cancellation decision</button></form>` : ""}</article>`).join("") : '<p class="muted">No cancellation requests.</p>'}`;
      target
        .querySelectorAll(
          "form[data-refund-response],form[data-refund-decision],form[data-refund-escalate],form[data-cancellation-decision]",
        )
        .forEach(
          (form) =>
            (form.onsubmit = async (event) => {
              event.preventDefault();
              const values = Object.fromEntries(new FormData(form));
              values.escalate = form.elements.escalate?.checked || false;
              values.manualConfirmed =
                form.elements.manualConfirmed?.checked || false;
              let path, method;
              if (form.dataset.refundEscalate) {
                path =
                  "/api/refunds/" +
                  encodeURIComponent(form.dataset.refundEscalate) +
                  "/escalate";
                method = "POST";
              } else if (form.dataset.refundResponse) {
                path =
                  "/api/refunds/" +
                  encodeURIComponent(form.dataset.refundResponse) +
                  "/respond";
                method = "POST";
              } else if (form.dataset.refundDecision) {
                path =
                  "/api/refunds/" +
                  encodeURIComponent(form.dataset.refundDecision);
                method = "PATCH";
              } else {
                path =
                  "/api/cancellations/" +
                  encodeURIComponent(form.dataset.cancellationDecision);
                method = "PATCH";
              }
              try {
                await api(path, { method, body: values });
                notify("Request updated.");
                await renderRequests(target, role);
              } catch (e) {
                notify(e.message, "error");
              }
            }),
        );
    } catch (e) {
      target.innerHTML = `<p class="error-message">${h(e.message)}</p>`;
    }
  }
  async function refreshBuyerRequests() {
    let target = document.getElementById("buyer-requests");
    if (!target) {
      target = document.createElement("section");
      target.id = "buyer-requests";
      target.className = "panel workspace-panel";
      document.getElementById("orders-content")?.after(target);
    }
    if (target.isConnected) await renderRequests(target, "buyer");
  }
  document.addEventListener("ordersloaded", (event) => {
    orders = event.detail;
    orders.forEach((order) => {
      const card = [...document.querySelectorAll("[data-order-card]")].find(
        (c) => c.dataset.orderCard === order.id,
      );
      if (!card) return;
      const actions = document.createElement("div");
      actions.className = "workspace-actions request-actions";
      actions.innerHTML = `<button class="button button-outline" data-request-refund="${h(order.id)}">Request refund / return</button>${(order.sellerOrders || order.suborders || []).some((s) => !["Completed", "Cancelled"].includes(s.status)) ? `<button class="button button-outline" data-request-cancel="${h(order.id)}">Request cancellation</button>` : ""}`;
      actions.innerHTML += (order.sellerOrders || order.suborders || [])
        .map(
          (s) =>
            `<button class="button button-outline" data-message-order="${h(s.id)}">Contact ${h(s.sellerName || "seller")}</button>`,
        )
        .join("");
      card.appendChild(actions);
    });
    refreshBuyerRequests();
  });
  document.addEventListener("click", (event) => {
    const refund = event.target.closest("[data-request-refund]"),
      cancel = event.target.closest("[data-request-cancel]");
    if (refund)
      openRequestForm(
        orders.find((o) => o.id === refund.dataset.requestRefund),
      );
    if (cancel)
      openCancellationForm(
        orders.find((o) => o.id === cancel.dataset.requestCancel),
      );
  });
  async function openOrderMessages(id) {
    const dialog = getDialog();
    dialog.innerHTML = `<div class="workspace-actions"><h2 id="request-title">Order inquiry</h2><button class="icon-button" data-close-request aria-label="Close inquiry">×</button></div><p class="small muted">Only this order's buyer, responsible seller and administrators can view these messages. Never share university or payment passwords.</p><div id="order-messages">Loading messages…</div><form id="message-form" class="compact-form"><label class="field">Your message<textarea name="message" required minlength="3" maxlength="2000"></textarea></label><button class="button button-primary">Send message</button></form><p id="message-error" class="error-message" role="alert" hidden></p>`;
    dialog.querySelector("[data-close-request]").onclick = () => dialog.close();
    if (!dialog.open) dialog.showModal();
    async function loadMessages() {
      const r = await api(
        "/api/seller-orders/" + encodeURIComponent(id) + "/messages",
      );
      document.getElementById("order-messages").innerHTML = r.messages.length
        ? r.messages
            .map(
              (m) =>
                `<article class="inbox-item"><strong>${h(m.senderName)}</strong><p>${h(m.message)}</p><small class="muted">${h(m.createdAt)}</small></article>`,
            )
            .join("")
        : '<p class="muted">No messages yet. Ask about this seller\'s part of your order.</p>';
    }
    try {
      await loadMessages();
    } catch (e) {
      document.getElementById("order-messages").textContent = e.message;
    }
    document.getElementById("message-form").onsubmit = async (event) => {
      event.preventDefault();
      const f = event.currentTarget;
      try {
        await api(
          "/api/seller-orders/" + encodeURIComponent(id) + "/messages",
          { method: "POST", body: { message: new FormData(f).get("message") } },
        );
        f.reset();
        await loadMessages();
      } catch (e) {
        document.getElementById("message-error").textContent = e.message;
        document.getElementById("message-error").hidden = false;
      }
    };
  }
  document.addEventListener("click", (event) => {
    const b = event.target.closest("[data-message-order]");
    if (b) openOrderMessages(b.dataset.messageOrder);
  });
  window.CampusKartReturns = { renderRequests, openOrderMessages };
})();
