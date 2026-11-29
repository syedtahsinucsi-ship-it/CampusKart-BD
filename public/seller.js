/* Seller operations use ownership-scoped APIs. Admin tools are on admin.html. */
(function () {
  "use strict";
  const CK = window.CampusKart,
    { api, money, escapeHtml: h, notify } = CK;
  const app = document.getElementById("seller-app"),
    dialog = document.getElementById("seller-dialog");
  let products = [],
    orders = [],
    tab = "orders",
    orderFilter = "active",
    loadingWorkspace = false;
  function showError(error) {
    notify(error.message, "error");
  }
  const guideIcons = { done: "✓", flag: "⚑", current: "→", later: "○" };
  function stepMark(state) {
    return `<span class="seller-step-icon" aria-hidden="true">${guideIcons[state]}</span>`;
  }
  function listingStatus(product) {
    if (!product.active) return '<span class="seller-listing-state">Hidden</span>';
    const state = product.stock > 0 ? "done" : "flag";
    return `<span class="seller-listing-state" data-step-state="${state}">${stepMark(state)}${state === "done" ? "Active" : "Out of stock"}</span>`;
  }
  function productTable() {
    return `<div class="workspace-actions"><h2>Your listings</h2><button class="button button-primary" id="new-product">Add listing +</button></div>${products.length ? `<div class="table-scroll"><table class="workspace-table"><thead><tr><th>Product</th><th>Price</th><th>Stock</th><th>Visibility</th><th>Actions</th></tr></thead><tbody>${products.map((p) => `<tr><td><div class="table-product"><img src="${h(p.image)}" alt=""><span><strong>${h(p.name)}</strong><small>${h(p.category)} · ${h(p.condition)}</small></span></div></td><td>${money(p.price)}</td><td>${p.stock}</td><td>${listingStatus(p)}</td><td><button class="button button-outline" data-edit="${h(p.id)}">Edit</button> <button class="text-link" data-delete="${h(p.id)}" ${!p.active ? "disabled" : ""}>Deactivate</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">No listings yet. Add a clear description and product image to get started.</p>'}`;
  }
  const closedStatuses = ["Completed", "Cancelled"];
  const orderFilters = [
    ["active", "To do"],
    ["new", "New orders"],
    ["preparing", "Preparing"],
    ["ready", "Ready"],
    ["closed", "Closed"],
    ["all", "All orders"],
  ];
  function matchesFilter(order, filter = orderFilter) {
    if (filter === "active") return !closedStatuses.includes(order.status);
    if (filter === "new")
      return ["Pending", "Confirmed"].includes(order.status);
    if (filter === "preparing") return order.status === "Processing";
    if (filter === "ready") return order.status === "Ready for Pickup";
    if (filter === "closed") return closedStatuses.includes(order.status);
    return true;
  }
  function fulfillmentLabel(order) {
    if ((order.originalFulfillment || order.fulfillment) === "handover")
      return "Pickup (existing order)";
    if (order.fulfillment === "delivery") return "Home delivery";
    const pointId = order.pickupPoint?.id || order.pickupPointId;
    return pointId && pointId !== "main-campus"
      ? order.pickupPoint?.name || "Pickup (existing order)"
      : "Main Campus pickup";
  }
  function collectionDetails(order) {
    if (order.fulfillment === "delivery") return order.address || "Not provided";
    if ((order.originalFulfillment || order.fulfillment) === "handover")
      return order.address || "Use the original collection arrangement for this order.";
    if (order.pickupPoint)
      return [order.pickupPoint.name, order.pickupPoint.address, order.pickupPoint.hours]
        .filter(Boolean)
        .join(" · ");
    return order.address || fulfillmentLabel(order);
  }
  function orderDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.valueOf())
      ? ""
      : date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  }
  function nextAction(order) {
    const actions = {
      Pending: ["Confirmed", "Confirm order"],
      Confirmed: ["Processing", "Start preparing"],
      Processing:
        order.fulfillment === "delivery"
          ? ["Completed", "Complete delivery"]
          : ["Ready for Pickup", "Mark ready"],
      "Ready for Pickup": ["Completed", "Confirm collection"],
    };
    return actions[order.status];
  }
  function statusClass(status) {
    return status.toLowerCase().replaceAll(" ", "-");
  }
  function isPaymentBlocked(order) {
    return order.paymentMethod !== "cod" && order.paymentStatus !== "Paid";
  }
  function sellingGuide() {
    const live = products.filter((product) => product.active && product.stock > 0).length;
    const emptyStock = products.filter((product) => product.active && product.stock === 0).length;
    const incoming = orders.filter((order) => matchesFilter(order, "new")).length;
    const blocked = orders.filter((order) => matchesFilter(order, "active") && isPaymentBlocked(order)).length;
    const preparing = orders.filter((order) => matchesFilter(order, "preparing")).length;
    const ready = orders.filter((order) => matchesFilter(order, "ready")).length;
    const steps = [
      {
        title: "List products",
        note: emptyStock ? `${emptyStock} visible with no stock` : live ? `${live} available to buyers` : "Add a photo, price and stock.",
        state: emptyStock ? "flag" : live ? "done" : "current",
        shortcut: "data-open-products",
      },
      {
        title: "Confirm orders",
        note: blocked ? `${blocked} awaiting payment` : incoming ? `${incoming} new to review` : "All incoming orders reviewed.",
        state: blocked ? "flag" : incoming ? "current" : "done",
        shortcut: `data-order-shortcut="${blocked ? "active" : "new"}"`,
      },
      {
        title: "Prepare items",
        note: preparing ? `${preparing} in preparation` : "No items to prepare.",
        state: preparing ? "current" : "later",
        shortcut: 'data-order-shortcut="preparing"',
      },
      {
        title: "Hand over orders",
        note: ready ? `${ready} ready for collection` : "Verify pickup or complete delivery.",
        state: ready ? "current" : "later",
        shortcut: 'data-order-shortcut="ready"',
      },
    ];
    return `<section class="seller-guide" aria-labelledby="seller-guide-title">
      <h2 id="seller-guide-title">Selling checklist</h2>
      <ol class="seller-guide-steps">${steps.map(({ title, note, state, shortcut }) =>
        `<li><button type="button" class="seller-guide-step" ${shortcut} data-step-state="${state}">${stepMark(state)}<span><strong>${title}</strong><small>${note}</small></span></button></li>`,
      ).join("")}</ol>
    </section>`;
  }
  function orderProgress(order, blocked) {
    if (order.status === "Cancelled")
      return `<p class="seller-order-next" data-step-state="flag">${stepMark("flag")}<span><strong>Order cancelled.</strong> Review the reason in the order details.</span></p>`;
    const steps = order.fulfillment === "delivery"
      ? ["Confirm", "Prepare", "Complete delivery"]
      : ["Confirm", "Prepare", "Mark ready", "Verify pickup"];
    const statuses = ["Pending", "Confirmed", "Processing", "Ready for Pickup"];
    const complete = order.status === "Completed";
    const current = complete ? steps.length : statuses.indexOf(order.status);
    if (current < 0) return "";
    const guidance = [
      "Check the items and quantities before confirming.",
      "Pack the items and check their condition.",
      order.fulfillment === "delivery"
        ? "Confirm delivery after the buyer receives the items."
        : "Mark the order ready once it is available for collection.",
      "Check the buyer’s pickup code at handover.",
    ];
    const items = steps.map((step, index) => {
      const state = index < current ? "done" : index === current ? (blocked ? "flag" : "current") : "later";
      const stateLabel = { done: "Done", flag: "Payment required", current: "Next", later: "Upcoming" }[state];
      return `<li data-step-state="${state}" ${index === current ? 'aria-current="step"' : ""}>${stepMark(state)}<span class="scene-sr">${stateLabel}: </span>${step}</li>`;
    }).join("");
    const label = complete ? "Order complete." : blocked ? "Payment required." : "Next step.";
    const detail = complete ? "The order is closed." : blocked ? "Wait for payment confirmation before continuing." : guidance[current];
    return `<div class="seller-order-progress">
      <ol aria-label="Order progress">${items}</ol>
      <p class="seller-order-next" data-step-state="${complete ? "done" : blocked ? "flag" : "current"}">${stepMark(complete ? "done" : blocked ? "flag" : "current")}<span><strong>${label}</strong> ${detail}</span></p>
    </div>`;
  }
  function orderCard(order) {
    const action = nextAction(order),
      waitingForPayment = isPaymentBlocked(order),
      canCancel = ["Pending", "Confirmed"].includes(order.status),
      payment =
        order.paymentMethod === "cod"
          ? "Cash on collection / delivery"
          : "Digital payment (simulated)";
    return `<article class="seller-order-card" data-seller-order="${h(order.id)}">
      <div class="seller-order-heading"><div><span class="seller-order-date">${h(orderDate(order.createdAt))} · ${h(fulfillmentLabel(order))}${order.isSample ? " · Sample order" : ""}</span><h3>${h(order.customerName || "Campus buyer")}</h3><p class="seller-order-reference">Order #${h(order.id.slice(-8).toUpperCase())}</p></div><span class="seller-status seller-status-${statusClass(order.status)}">${h(order.status === "Ready for Pickup" ? "Ready for collection" : order.status)}</span></div>
      <ul class="seller-order-items">${order.items.map((item) => `<li><span>${h(item.name)}</span><strong>× ${item.quantity}</strong></li>`).join("")}</ul>
      <div class="seller-order-total"><strong>${money(order.total)}</strong><span>${h(order.paymentStatus)} · ${h(payment)}</span></div>
      <details class="seller-order-details"><summary>Contact & order details</summary><dl><div><dt>Phone</dt><dd>${h(order.phone || "Not provided")}</dd></div><div><dt>${order.fulfillment === "delivery" ? "Delivery address" : "Collection"}</dt><dd>${h(collectionDetails(order))}</dd></div><div><dt>Full order</dt><dd>${h(order.orderId)}</dd></div>${order.cancellationReason ? `<div><dt>Cancellation reason</dt><dd>${h(order.cancellationReason)}</dd></div>` : ""}</dl></details>
      ${orderProgress(order, waitingForPayment)}
      <div class="seller-order-actions">${action ? `<button class="button button-primary" data-manage-order="${h(order.id)}" ${waitingForPayment ? "disabled" : ""}>${h(action[1])} →</button>` : '<span class="seller-closed-label">Order closed</span>'}<button class="button button-outline" data-message-order="${h(order.id)}">Message buyer</button>${canCancel ? `<button class="text-link seller-cancel-link" data-cancel-order="${h(order.id)}">Cancel order</button>` : ""}</div>
    </article>`;
  }
  function renderSellerOrders() {
    const workPriority = (order) =>
        closedStatuses.includes(order.status)
          ? 2
          : isPaymentBlocked(order)
            ? 1
            : 0,
      priority = {
        Pending: 0,
        Confirmed: 1,
        Processing: 2,
        "Ready for Pickup": 3,
        Completed: 4,
        Cancelled: 5,
      },
      visible = orders
        .filter((order) => matchesFilter(order))
        .sort(
          (a, b) =>
            workPriority(a) - workPriority(b) ||
            (priority[a.status] ?? 9) - (priority[b.status] ?? 9) ||
            (closedStatuses.includes(a.status) ? -1 : 1) *
              (new Date(a.createdAt) - new Date(b.createdAt)),
        );
    return `<div class="workspace-actions seller-section-heading"><div><h2>Your orders</h2><p class="muted">Prepare each order, then confirm collection or delivery.</p></div><button class="button button-outline" data-refresh-seller>Refresh orders</button></div>
      <div class="seller-order-filters" role="group" aria-label="Filter seller orders">${orderFilters.map(([value, label]) => `<button class="seller-filter ${orderFilter === value ? "is-active" : ""}" data-order-filter="${value}" aria-pressed="${orderFilter === value}">${label}<span>${orders.filter((order) => matchesFilter(order, value)).length}</span></button>`).join("")}</div>
      <div class="seller-orders-list">${visible.length ? visible.map(orderCard).join("") : `<div class="seller-empty-state"><span class="seller-empty-mark" aria-hidden="true">✓</span><h3>${orders.length ? "You're all caught up here." : "Your first order starts here."}</h3><p class="muted">${orders.length ? "Choose another filter to see your other orders." : "Orders for your listings will appear here, with the next step ready to follow."}</p>${!orders.length ? '<button class="button button-outline" data-open-products>Manage your listings</button>' : ""}</div>`}</div>`;
  }
  function openOrderUpdate(id, cancel = false) {
    const order = orders.find((item) => item.id === id),
      action = order && nextAction(order);
    if (!order || (!cancel && !action)) return;
    const status = cancel ? "Cancelled" : action[0],
      title = cancel ? "Cancel this order" : action[1],
      needsCode = status === "Completed" && order.fulfillment !== "delivery";
    dialog.innerHTML = `<div class="workspace-actions"><h2 id="dialog-title">${h(title)}</h2><button class="icon-button" id="close-order-update" aria-label="Close order update">×</button></div><p class="muted">${h(order.customerName)} · ${h(order.id)}</p><form class="compact-form" data-order-status="${h(order.id)}"><input type="hidden" name="status" value="${h(status)}"><label class="field">${cancel ? "Cancellation reason" : "Update note"}<textarea name="note" required minlength="${cancel ? 5 : 3}" maxlength="500" placeholder="${cancel ? "Explain why you cannot fulfil this order" : "Add a brief note for the buyer"}"></textarea></label>${needsCode ? '<label class="field">Buyer pickup code<input name="pickupCode" required autocomplete="off" maxlength="30" placeholder="Ask the buyer to show their code"></label><p class="small muted">Check the code shown on the buyer’s order before confirming collection.</p>' : ""}${cancel ? '<p class="small muted">The buyer will be notified and reserved stock will be returned. Any payment settlement is handled through the applicable cancellation or refund process.</p>' : ""}<p class="error-message" id="order-update-error" role="alert" hidden></p><div class="seller-modal-actions"><button type="button" class="button button-outline" id="back-order-update">Go back</button><button class="button button-primary" id="save-order-update">${h(title)}</button></div></form>`;
    dialog.querySelector("#close-order-update").onclick = () => dialog.close();
    dialog.querySelector("#back-order-update").onclick = () => dialog.close();
    dialog.querySelector("form").onsubmit = submitOrderUpdate;
    dialog.showModal();
  }
  async function submitOrderUpdate(event) {
    event.preventDefault();
    const form = event.currentTarget,
      button = document.getElementById("save-order-update"),
      error = document.getElementById("order-update-error");
    if (button.disabled) return;
    button.disabled = true;
    error.hidden = true;
    try {
      await api(
        "/api/seller/orders/" +
          encodeURIComponent(form.dataset.orderStatus) +
          "/status",
        {
          method: "PATCH",
          body: Object.fromEntries(new FormData(form)),
        },
      );
      dialog.close();
      notify("Order updated. The buyer can see its new status.");
      await renderWorkspace();
    } catch (problem) {
      error.textContent = problem.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  }
  async function renderWorkspace() {
    if (loadingWorkspace) return;
    loadingWorkspace = true;
    try {
      const [result, orderResult] = await Promise.all([
        api("/api/seller/overview"),
        api("/api/seller/orders"),
      ]);
      products = result.products || [];
      orders = orderResult.orders || [];
      app.innerHTML = `${sellingGuide()}<nav class="workspace-tabs seller-workspace-tabs" aria-label="Seller sections">${[
        ["orders", "Orders"],
        ["products", "Listings"],
        ["requests", "Refunds & cancellations"],
      ]
        .map(
          ([value, label]) =>
            `<button class="button ${tab === value ? "button-primary" : "button-outline"}" data-tab="${value}" aria-pressed="${tab === value}">${label}</button>`,
        )
        .join(
          "",
        )}</nav><section class="panel workspace-panel seller-section" id="seller-section" aria-label="${tab === "products" ? "Your listings" : tab === "orders" ? "Your orders" : "Refunds and cancellations"}"><p>Loading…</p></section>`;
      const section = document.getElementById("seller-section");
      if (tab === "products") {
        section.innerHTML = productTable();
        document.getElementById("new-product").onclick = () =>
          openProductEditor();
      }
      if (tab === "orders") section.innerHTML = renderSellerOrders();
      if (tab === "requests")
        await window.CampusKartReturns.renderRequests(section, "seller");
    } catch (e) {
      app.innerHTML = `<div class="panel workspace-panel"><h2>⚑ Workspace unavailable</h2><p>${h(e.message)}</p><a class="button button-outline" href="seller.html">Reload</a></div>`;
    } finally {
      loadingWorkspace = false;
    }
  }
  async function initializeSeller() {
    const user = CK.state.user;
    if (!user) {
      app.innerHTML =
        '<section class="panel workspace-panel"><h2>Build your campus shop.</h2><p>Sign in with your verified UCSI account, then apply for seller approval.</p><a class="button button-primary" href="login.html?next=seller.html">Sign in</a></section>';
      return;
    }
    if (user.membershipStatus !== "approved") {
      app.innerHTML =
        '<section class="panel workspace-panel"><h2>Campus membership approval required.</h2><p>An administrator must confirm your UCSI Bangladesh Campus membership before you can apply to sell.</p><a href="account.html" class="button button-primary">View account status</a></section>';
      return;
    }
    if (CK.state.registration?.emailVerificationRequired !== false && !user.emailVerified) {
      app.innerHTML =
        '<section class="panel workspace-panel"><h2>Verify your university email first.</h2><a href="login.html" class="button button-primary">Verify email</a></section>';
      return;
    }
    if (user.sellerStatus === "approved") {
      if (user.activeMode !== "seller") {
        app.innerHTML =
          '<section class="panel workspace-panel"><h2>Your seller application is approved.</h2><p>Open your seller workspace with the same account you use to shop.</p><button id="enter-seller" class="button button-primary">Open seller workspace</button></section>';
        document.getElementById("enter-seller").onclick = async () => {
          try {
            await api("/api/account/mode", {
              method: "POST",
              body: { mode: "seller" },
            });
            location.reload();
          } catch (e) {
            showError(e);
          }
        };
        return;
      }
      await renderWorkspace();
      return;
    }
    const result = await api("/api/seller/application"),
      application = result.application;
    const status = application?.status || user.sellerStatus || "not_applied";
    app.innerHTML = `<section class="panel workspace-panel"><span class="overline">SELLER APPLICATION · ${h(status)}</span><h2>Sell within your UCSI community.</h2><p>Every seller is reviewed by an administrator. Approval adds seller privileges to your existing buyer account.</p>${application?.decisionReason ? `<div class="info-note">Review: ${h(application.decisionReason)}</div>` : ""}${["pending", "suspended"].includes(status) ? `<p class="info-note">${status === "pending" ? "Your application is awaiting administrator review." : "Seller privileges are suspended. Your buyer access remains available unless your account is separately suspended."}</p>` : `<form id="seller-application" class="compact-form"><div class="seller-application-summary"><strong>${h(user.name)}</strong><span>${h(user.email)}</span><small>${h(user.classification === "staff" ? "University staff" : "Student")} · Campus membership approved</small></div><label class="field">Why would you like to sell?<textarea name="reason" required minlength="10" maxlength="1500"></textarea></label><fieldset class="seller-arrangement"><legend>Intended product categories</legend>${CK.state.categories.map((c) => `<label class="check-label"><input type="checkbox" name="categories" value="${h(c.id)}">${h(c.name)}</label>`).join("")}</fieldset><label class="check-label"><input name="rulesAccepted" type="checkbox" required> I agree to provide accurate descriptions, fulfill accepted orders, and follow the <a href="policy.html" class="text-link">marketplace rules</a>.</label><button class="button button-primary">Submit application for review</button></form>`}</section>`;
    document
      .getElementById("seller-application")
      ?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        try {
          await api("/api/seller/application", {
            method: "POST",
            body: {
              reason: f.get("reason"),
              categories: f.getAll("categories"),
              rulesAccepted: f.get("rulesAccepted") === "on",
            },
          });
          notify("Application submitted for review.");
          location.reload();
        } catch (e) {
          showError(e);
        }
      });
  }
  function openProductEditor(id) {
    const p = products.find((p) => p.id === id) || {
      price: 1,
      originalPrice: 1,
      stock: 1,
      fulfillmentOptions: ["pickup", "delivery"],
    };
    dialog.innerHTML = `<div class="workspace-actions"><h2 id="dialog-title">${id ? "Edit" : "Create"} listing</h2><button class="icon-button" id="close-editor" aria-label="Close editor">×</button></div><form id="product-form" class="compact-form"><label class="field">Product name<input name="name" required minlength="2" maxlength="150" value="${h(p.name || "")}"></label><label class="field">Description<textarea name="description" required minlength="10" maxlength="3000">${h(p.description || "")}</textarea></label><label class="field">Category<select name="categoryId">${CK.state.categories.map((c) => `<option value="${h(c.id)}" ${c.id === p.categoryId ? "selected" : ""}>${h(c.name)}</option>`).join("")}</select></label><div class="form-columns"><label class="field">Selling price (BDT)<input name="price" type="number" min="1" max="1000000" step="1" required value="${p.price}"></label><label class="field">Original price (optional discount reference)<input name="originalPrice" type="number" min="0" max="1000000" step="1" value="${p.originalPrice}"></label><label class="field">Units available<input name="stock" type="number" min="0" step="1" max="1000000" required value="${p.stock}"></label></div><label class="field">Condition<select name="condition">${["New", "Like new", "Used", "Refurbished"].map((c) => `<option value="${c.toLowerCase().replaceAll(" ", "_")}" ${c.toLowerCase().replaceAll(" ", "_") === String(p.condition || "").toLowerCase() ? "selected" : ""}>${c}</option>`).join("")}</select></label><label class="field">Product photo · PNG, JPEG or WebP up to 2 MB<input name="imageFile" type="file" accept="image/png,image/jpeg,image/webp" ${!id ? "required" : ""}></label>${p.image ? `<img class="upload-preview" src="${h(p.image)}" alt="Current product image">` : ""}<fieldset class="seller-arrangement"><legend>How buyers receive this item</legend>${["pickup", "delivery"].map((m) => `<label class="check-label"><input name="fulfillmentOptions" type="checkbox" value="${m}" ${(p.fulfillmentOptions || []).map((option) => option === "handover" ? "pickup" : option).includes(m) ? "checked" : ""}>${m === "pickup" ? "Main Campus pickup" : "Home delivery"}</label>`).join("")}</fieldset><label class="field">Return conditions<textarea name="returnConditions" minlength="10" required maxlength="1500" placeholder="Disclose second-hand condition or category-specific return arrangements; statutory rights are unaffected.">${h(p.returnConditions || "Refund requests are reviewed under the CampusKart marketplace policy and applicable law.")}</textarea></label><label class="field">Badge (optional)<input name="badge" maxlength="40" value="${h(p.badge || "")}"></label><label class="check-label"><input name="active" type="checkbox" ${p.active !== false ? "checked" : ""}> Show this listing</label><p class="error-message" id="product-error" role="alert" hidden></p><button class="button button-primary" id="save-product">Save listing</button></form>`;
    document.getElementById("close-editor").onclick = () => dialog.close();
    dialog.showModal();
    document.getElementById("product-form").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget),
        button = document.getElementById("save-product");
      button.disabled = true;
      try {
        let image = p.image;
        const file = f.get("imageFile");
        if (file?.size) {
          if (file.size > 2 * 1024 * 1024)
            throw new Error("Choose an image smaller than 2 MB.");
          const data = await readImageFile(file);
          const result = await api("/api/seller/images", {
            method: "POST",
            body: { data },
          });
          image = result.image || result.url;
        }
        const body = {
          name: f.get("name"),
          description: f.get("description"),
          categoryId: f.get("categoryId"),
          price: Number(f.get("price")),
          originalPrice: Number(f.get("originalPrice") || f.get("price")),
          stock: Number(f.get("stock")),
          condition: f.get("condition"),
          image,
          badge: f.get("badge"),
          fulfillmentOptions: f.getAll("fulfillmentOptions"),
          returnConditions: f.get("returnConditions"),
          active: f.get("active") === "on",
        };
        await api(
          "/api/seller/products" + (id ? "/" + encodeURIComponent(id) : ""),
          { method: id ? "PATCH" : "POST", body },
        );
        dialog.close();
        notify("Listing saved.");
        await renderWorkspace();
      } catch (error) {
        document.getElementById("product-error").textContent = error.message;
        document.getElementById("product-error").hidden = false;
      } finally {
        button.disabled = false;
      }
    };
  }
  function readImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read image."));
      reader.readAsDataURL(file);
    });
  }
  app.addEventListener("click", async (e) => {
    const sectionTab = e.target.closest("[data-tab]"),
      filter = e.target.closest("[data-order-filter]"),
      update = e.target.closest("[data-manage-order]"),
      cancel = e.target.closest("[data-cancel-order]");
    const shortcut = e.target.closest("[data-order-shortcut]");
    if (shortcut) {
      if (loadingWorkspace) return;
      tab = "orders";
      orderFilter = shortcut.dataset.orderShortcut;
      await renderWorkspace();
      CK.revealSection?.(document.getElementById("seller-section"));
      return;
    }
    if (sectionTab || e.target.closest("[data-open-products]")) {
      if (loadingWorkspace) return;
      tab = sectionTab ? sectionTab.dataset.tab : "products";
      await renderWorkspace();
      CK.revealSection?.(document.getElementById("seller-section"));
      return;
    }
    if (filter) {
      orderFilter = filter.dataset.orderFilter;
      document.getElementById("seller-section").innerHTML =
        renderSellerOrders();
      document.querySelector(`[data-order-filter="${orderFilter}"]`)?.focus();
      return;
    }
    if (e.target.closest("[data-refresh-seller]")) {
      await renderWorkspace();
      return;
    }
    if (update || cancel) {
      openOrderUpdate(
        update ? update.dataset.manageOrder : cancel.dataset.cancelOrder,
        Boolean(cancel),
      );
      return;
    }
    const edit = e.target.closest("[data-edit]"),
      remove = e.target.closest("[data-delete]");
    if (edit) openProductEditor(edit.dataset.edit);
    if (
      remove &&
      confirm("Deactivate this listing? Existing orders remain saved.")
    ) {
      try {
        await api(
          "/api/seller/products/" + encodeURIComponent(remove.dataset.delete),
          { method: "DELETE" },
        );
        await renderWorkspace();
      } catch (error) {
        showError(error);
      }
    }
  });
  CK.ready.then(initializeSeller).catch(showError);
})();
