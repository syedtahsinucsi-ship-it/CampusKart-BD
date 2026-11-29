/* Catalogue moderation and supplier receipts use protected administrator APIs. */
(function () {
  "use strict";
  const CK = window.CampusKart,
    { api, escapeHtml: h, money, notify } = CK;
  const request = async (path, options = {}) => api(path, options);
  let currentTab = "",
    currentTarget = null;
  function reportError(error) {
    notify(error.message, "error");
  }
  function supplierFields(s = {}) {
    return `<label class="field">Supplier name<input name="name" required minlength="2" maxlength="120" value="${h(s.name || "")}"></label><label class="field">Email (optional)<input name="email" type="email" maxlength="180" value="${h(s.email || "")}"></label><label class="field">Phone (optional)<input name="phone" type="tel" maxlength="30" value="${h(s.phone || "")}"></label><label class="field">Address (optional)<textarea name="address" maxlength="400">${h(s.address || "")}</textarea></label><label class="field">Notes<textarea name="notes" maxlength="1500">${h(s.notes || "")}</textarea></label>`;
  }
  async function renderCategories(target) {
    const { categories = [] } = await request("/api/categories");
    target.innerHTML = `<h2>Product categories</h2><p class="muted">Category names organize the shared catalogue. Categories containing listings cannot be deleted until their products are moved.</p><form class="compact-form" id="category-create-form"><h3>Create category</h3><label class="field">Name<input name="name" required minlength="2" maxlength="100"></label><label class="field">Description<textarea name="description" maxlength="2000"></textarea></label><button class="button button-primary">Create category</button></form>${categories.map((c) => `<article class="request-card"><form class="compact-form" data-category-edit="${h(c.id)}"><h3>${h(c.name)}</h3><label class="field">Name<input name="name" required minlength="2" maxlength="100" value="${h(c.name)}"></label><label class="field">Description<textarea name="description" maxlength="2000">${h(c.description || "")}</textarea></label><div class="workspace-actions"><button class="button button-outline">Save category</button><button type="button" class="text-link" data-category-delete="${h(c.id)}">Delete category</button></div></form></article>`).join("")}`;
    target
      .querySelectorAll("#category-create-form,[data-category-edit]")
      .forEach(
        (form) =>
          (form.onsubmit = async (event) => {
            event.preventDefault();
            const id = form.dataset.categoryEdit;
            try {
              await request(
                "/api/admin/categories" +
                  (id ? "/" + encodeURIComponent(id) : ""),
                {
                  method: id ? "PATCH" : "POST",
                  body: Object.fromEntries(new FormData(form)),
                },
              );
              notify("Category saved.");
              await renderCategories(target);
            } catch (error) {
              reportError(error);
            }
          }),
      );
    target.querySelectorAll("[data-category-delete]").forEach(
      (button) =>
        (button.onclick = async () => {
          if (
            !confirm(
              "Delete this category? Categories containing listings must be emptied first.",
            )
          )
            return;
          try {
            await request(
              "/api/admin/categories/" +
                encodeURIComponent(button.dataset.categoryDelete),
              { method: "DELETE" },
            );
            notify("Category deleted.");
            await renderCategories(target);
          } catch (error) {
            reportError(error);
          }
        }),
    );
  }
  async function renderReviewModeration(target) {
    const { reviews = [] } = await request("/api/admin/reviews");
    target.innerHTML = `<h2>Product review moderation</h2><p class="muted">Reviews come from eligible completed purchases. Hide inappropriate content or restore a previously hidden review.</p>${reviews.length ? reviews.map((review) => `<article class="request-card"><div class="workspace-actions"><h3>${h(review.productName || review.product_name)}</h3><span class="tag">${review.visible ? "Visible" : "Hidden"}</span></div><p>${h(review.customerName || review.customer_name)} · ${Number(review.rating)} / 5</p><p>${h(review.comment)}</p><form class="compact-form" data-review-moderate="${h(review.id)}"><label class="field">Visibility<select name="visible"><option value="true" ${review.visible ? "selected" : ""}>Visible</option><option value="false" ${!review.visible ? "selected" : ""}>Hidden</option></select></label><label class="field">Moderation reason<input name="reason" required minlength="5" maxlength="1500" placeholder="Explain why this review should be shown or hidden"></label><button class="button button-outline">Save moderation decision</button></form></article>`).join("") : '<p class="muted">No product reviews to moderate.</p>'}`;
    target.querySelectorAll("[data-review-moderate]").forEach(
      (form) =>
        (form.onsubmit = async (event) => {
          event.preventDefault();
          const values = Object.fromEntries(new FormData(form));
          values.visible = values.visible === "true";
          try {
            await request(
              "/api/admin/reviews/" +
                encodeURIComponent(form.dataset.reviewModerate),
              { method: "PATCH", body: values },
            );
            notify("Review visibility saved.");
            await renderReviewModeration(target);
          } catch (error) {
            reportError(error);
          }
        }),
    );
  }
  async function renderSuppliers(target, editId) {
    const [supplierData, productData] = await Promise.all([
      request("/api/admin/suppliers"),
      request("/api/admin/products"),
    ]);
    const suppliers = supplierData.suppliers || [],
      products = productData.products || [],
      editing = suppliers.find((s) => s.id === editId);
    const active = suppliers.filter((s) => s.active),
      supplierOptions = active
        .map((s) => `<option value="${h(s.id)}">${h(s.name)}</option>`)
        .join("");
    const productOptions = products
      .filter((p) => !p.isBundle)
      .map(
        (p) =>
          `<option value="${h(p.id)}">${h(p.name)} · ${h(p.sellerName || "Unassigned")} · ${p.stock} units</option>`,
      )
      .join("");
    target.innerHTML = `<h2>Suppliers & stock receipts</h2><p class="muted">Suppliers support inventory sourcing; they do not receive marketplace accounts or seller privileges. Listings remain owned by approved campus sellers.</p><form id="supplier-form" class="compact-form" data-id="${h(editing?.id || "")}"><h3>${editing ? "Edit supplier" : "Add supplier"}</h3>${supplierFields(editing)}${editing ? `<label class="check-label"><input name="active" type="checkbox" ${editing.active ? "checked" : ""}> Supplier is active</label>` : ""}<div class="workspace-actions"><button class="button button-primary">Save supplier</button>${editing ? '<button type="button" id="supplier-cancel-edit" class="button button-outline">Cancel edit</button>' : ""}</div></form><div class="table-scroll"><table class="workspace-table"><thead><tr><th>Supplier</th><th>Contact</th><th>Listings</th><th>Status / actions</th></tr></thead><tbody>${suppliers.map((s) => `<tr><td><strong>${h(s.name)}</strong><small>${h(s.notes)}</small></td><td>${h(s.email)}<br>${h(s.phone)}<br>${h(s.address)}</td><td>${s.productCount || 0}</td><td>${s.active ? "Active" : "Inactive"}<div class="workspace-actions"><button class="text-link" data-supplier-edit="${h(s.id)}">Edit</button>${s.active ? `<button class="text-link" data-supplier-deactivate="${h(s.id)}">Deactivate</button>` : ""}</div></td></tr>`).join("")}</tbody></table></div><form class="compact-form" id="supplier-assignment-form"><h3>Assign a product supplier</h3><label class="field">Product<select name="productId" required>${productOptions}</select></label><label class="field">Supplier<select name="supplierId"><option value="">No supplier</option>${supplierOptions}</select></label><button class="button button-outline" ${!products.length ? "disabled" : ""}>Save supplier assignment</button></form><form class="compact-form" id="supplier-restock-form"><h3>Record a stock receipt</h3><label class="field">Product<select name="productId" required>${productOptions}</select></label><label class="field">Supplier<select name="supplierId"><option value="">Use the product's assigned supplier</option>${supplierOptions}</select></label><label class="field">Quantity received<input name="quantity" type="number" required min="1" max="100000" step="1"></label><label class="field">Supplier receipt reference<input name="reference" required minlength="3" maxlength="120" placeholder="Receipt or delivery reference"></label><label class="field">Receipt note<input name="note" required minlength="5" maxlength="500" placeholder="Explain this stock receipt"></label><button class="button button-primary" ${!productOptions ? "disabled" : ""}>Record stock receipt</button></form><section class="workspace-panel"><h3>Recorded stock receipts</h3><div id="supplier-receipts">Loading receipts…</div></section>`;
    document.getElementById("supplier-form").onsubmit = async (event) => {
      event.preventDefault();
      const form = event.currentTarget,
        data = Object.fromEntries(new FormData(form));
      data.active = editing ? form.elements.active.checked : true;
      try {
        await request(
          "/api/admin/suppliers" +
            (form.dataset.id ? "/" + encodeURIComponent(form.dataset.id) : ""),
          { method: form.dataset.id ? "PATCH" : "POST", body: data },
        );
        notify("Supplier saved.");
        await renderSuppliers(target);
      } catch (error) {
        reportError(error);
      }
    };
    document
      .getElementById("supplier-cancel-edit")
      ?.addEventListener("click", () => renderSuppliers(target));
    target
      .querySelectorAll("[data-supplier-edit]")
      .forEach(
        (button) =>
          (button.onclick = () =>
            renderSuppliers(target, button.dataset.supplierEdit)),
      );
    target.querySelectorAll("[data-supplier-deactivate]").forEach(
      (button) =>
        (button.onclick = async () => {
          if (
            !confirm(
              "Deactivate this supplier? Historical stock receipts stay saved.",
            )
          )
            return;
          try {
            await request(
              "/api/admin/suppliers/" +
                encodeURIComponent(button.dataset.supplierDeactivate),
              { method: "DELETE" },
            );
            notify("Supplier deactivated.");
            await renderSuppliers(target);
          } catch (error) {
            reportError(error);
          }
        }),
    );
    document.getElementById("supplier-assignment-form").onsubmit = async (
      event,
    ) => {
      event.preventDefault();
      const d = Object.fromEntries(new FormData(event.currentTarget));
      try {
        await request(
          "/api/admin/products/" +
            encodeURIComponent(d.productId) +
            "/supplier",
          { method: "PATCH", body: { supplierId: d.supplierId || null } },
        );
        notify("Product supplier saved.");
        await renderSuppliers(target);
      } catch (error) {
        reportError(error);
      }
    };
    document.getElementById("supplier-restock-form").onsubmit = async (
      event,
    ) => {
      event.preventDefault();
      const d = Object.fromEntries(new FormData(event.currentTarget));
      d.quantity = Number(d.quantity);
      if (!d.supplierId) delete d.supplierId;
      try {
        await request(
          "/api/admin/products/" + encodeURIComponent(d.productId) + "/restock",
          { method: "POST", body: d },
        );
        notify("Stock receipt recorded.");
        await renderSuppliers(target);
      } catch (error) {
        reportError(error);
      }
    };
    try {
      const { transactions = [] } = await request("/api/admin/restocks");
      document.getElementById("supplier-receipts").innerHTML =
        transactions.length
          ? `<div class="table-scroll"><table class="workspace-table"><thead><tr><th>Product</th><th>Units</th><th>Supplier / reference</th><th>Note</th></tr></thead><tbody>${transactions.map((t) => `<tr><td>${h(t.productName || t.productId)}</td><td>+${t.delta}</td><td>${h(t.supplierName || t.supplierId || "Not specified")}<br>${h(t.supplierReference || t.reference)}</td><td>${h(t.note)}<br><small>${h(t.createdAt)}</small></td></tr>`).join("")}</tbody></table></div>`
          : '<p class="muted">No supplier stock receipts recorded yet.</p>';
    } catch (error) {
      document.getElementById("supplier-receipts").textContent = error.message;
    }
  }
  async function renderEmailStatus(target) {
    target.innerHTML =
      '<p class="muted">Checking configured mail delivery…</p>';
    try {
      const data = await request("/api/admin/email-status"),
        c = data.configuration || {},
        summary = data.summary || {};
      target.innerHTML = `<h2>Email delivery diagnostics</h2><p class="info-note">${h(data.message)}</p><p>SMTP host: <strong>${c.smtpHostConfigured ? "Configured" : "Missing"}</strong> · From address: <strong>${c.smtpFromConfigured ? "Configured" : "Missing"}</strong> · App URL: <strong>${c.appUrlConfigured ? "Configured" : "Missing"}</strong> · Transport: ${h(c.transport || "SMTP")} · TLS required: ${c.tlsRequired ? "Yes" : "No"}</p><p class="small muted">SMTP acceptance does not prove inbox receipt. No SMTP credentials are shown. Missing or failed delivery is never reported as a sent email.</p><div class="workspace-actions">${Object.entries(
        summary,
      )
        .map(
          ([key, value]) =>
            `<span class="tag">${h(key)}: ${Number(value) || 0}</span>`,
        )
        .join(
          "",
        )}<button type="button" id="email-status-refresh" class="button button-outline">Refresh delivery status</button></div>${data.recent?.length ? `<div class="table-scroll"><table class="workspace-table"><thead><tr><th>Event / recipient</th><th>Status</th><th>Attempts</th><th>Last error / update</th></tr></thead><tbody>${data.recent.map((row) => `<tr><td>${h(row.event)}<br>${h(row.recipient)}</td><td>${h(row.status)}</td><td>${Number(row.attempts) || 0}</td><td>${h(row.lastError || "None")}<br>${h(row.updatedAt || row.createdAt)}${row.status === "failed" ? `<br><button class="text-link" data-retry-email="${h(row.id)}">Retry failed email</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">No queued notification deliveries recorded yet.</p>'}`;
      document.getElementById("email-status-refresh").onclick = () =>
        renderEmailStatus(target);
      target.querySelectorAll("[data-retry-email]").forEach((button) => {
        button.onclick = async () => {
          button.disabled = true;
          try {
            await request("/api/admin/email-status/retry", {
              method: "POST",
              body: { id: button.dataset.retryEmail },
            });
            notify("Email queued for retry. Delivery is not yet confirmed.");
            await renderEmailStatus(target);
          } catch (error) {
            reportError(error);
            button.disabled = false;
          }
        };
      });
    } catch (error) {
      target.innerHTML = `<h2>Email delivery diagnostics</h2><p class="error-message">${h(error.message)}</p><button class="button button-outline" id="email-status-retry">Retry diagnostics</button>`;
      document.getElementById("email-status-retry").onclick = () =>
        renderEmailStatus(target);
    }
  }
  async function renderAdminTools(tab, target) {
    currentTab = tab;
    currentTarget = target;
    if (tab === "categories") await renderCategories(target);
    if (tab === "reviews") await renderReviewModeration(target);
    if (tab === "suppliers") await renderSuppliers(target);
  }
  window.CampusKartAdminTools = { render: renderAdminTools, renderEmailStatus };
})();
