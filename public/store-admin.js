/* Seller pages use the same REST API and database as the buyer storefront. */
(function () {
  "use strict";

  const CK = window.CampusKart;
  const app = document.getElementById("seller-app");
  const dialog = document.getElementById("seller-dialog");
  const allowedTabs = [
    "overview",
    "orders",
    "products",
    "inventory",
    "customers",
    "pickup",
    "reports",
  ];
  const requestedTab =
    new URLSearchParams(location.search).get("tab") || "overview";
  let activeTab = allowedTabs.includes(requestedTab)
    ? requestedTab
    : "overview";
  let currentUser = null;
  let bootstrap = null;
  let pageData = null;
  let searchTerm = "";
  let statusFilter = "All orders";
  let openAddOnLoad = new URLSearchParams(location.search).get("add") === "1";

  const icons = {
    bag: '<path d="M6 7h12l2 14H4L6 7Z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/>',
    overview:
      '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    orders: '<path d="M6 7h12l2 14H4L6 7Z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/>',
    products:
      '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="M3 8v9l9 5 9-5V8M12 13v9M7.5 5.5l9 5"/>',
    inventory:
      '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><path d="M6 3v3m11-3v3M6 14v3m11-3v3"/>',
    customers:
      '<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6m3 11v-3a6 6 0 0 0-3-5"/>',
    pickup:
      '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    reports: '<path d="M4 3v18h18M8 16v-4m5 4V7m5 9v-7"/>',
    arrow: '<path d="M7 17 17 7M7 7h10v10"/>',
    back: '<path d="M19 12H5m7-7-7 7 7 7"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
    edit: '<path d="m16 3 5 5L8 21H3v-5L16 3Zm-2 2 5 5"/>',
    refresh:
      '<path d="M21 7v5h-5M3 17v-5h5M5 7a8 8 0 0 1 13-2l3 4M3 15l3 4a8 8 0 0 0 13-2"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    shield:
      '<path d="m12 3 9 4v6c0 5-9 9-9 9S3 18 3 13V7l9-4Z"/><path d="m8 12 3 3 5-5"/>',
    wallet:
      '<path d="M20 7V4H5a3 3 0 0 0 0 6h16v10H5a3 3 0 0 1-3-3V7"/><path d="M21 12h-6v5h6m-3-2.5h.01"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    alert: '<path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5m0 3h.01"/>',
    chevron: '<path d="m9 5 7 7-7 7"/>',
    archive:
      '<rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v13h14V8M9 12h6"/>',
  };

  function icon(name, className) {
    return `<svg class="seller-icon ${className || ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.products}</svg>`;
  }

  function escape(value) {
    return CK.escapeHtml(String(value ?? ""));
  }

  function date(value) {
    return value
      ? new Date(value).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
        })
      : "—";
  }

  function orderId(order) {
    return escape(order.id || "");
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

  function statusTag(value) {
    const safeClass = String(value)
      .toLowerCase()
      .replace(/[^a-z]+/g, "-");
    return `<span class="seller-status seller-status-${safeClass}"><i></i>${escape(value)}</span>`;
  }

  function empty(title, description) {
    return `<div class="seller-empty">${icon("products")}<h3>${escape(title)}</h3><p>${escape(description)}</p></div>`;
  }

  function heading(title, description, action, eyebrow) {
    return `<div class="seller-page-heading"><div><span class="seller-eyebrow">${eyebrow || "STORE OPERATIONS"}</span><h1>${title}</h1><p>${description}</p></div>${action || ""}</div>`;
  }

  function notifyError(error) {
    CK.notify(
      error.message || "Something went wrong. Please try again.",
      "error",
    );
  }

  function navigation() {
    const entries = [
      ["overview", "Overview"],
      ["orders", "Orders"],
      ["products", "Products"],
      ["inventory", "Inventory"],
      ["customers", "Customers"],
      ["pickup", "Pickup collections"],
      ["reports", "Reports"],
    ];
    return entries
      .filter((entry) => currentUser.role === "admin" || entry[0] === "pickup")
      .map(
        ([tab, label]) =>
          `<a class="seller-nav-link ${activeTab === tab ? "active" : ""}" href="store-admin.html?tab=${tab}" ${activeTab === tab ? 'aria-current="page"' : ""}>${icon(tab)}<span>${label}</span>${tab === "pickup" ? '<i class="seller-nav-dot"></i>' : ""}</a>`,
      )
      .join("");
  }

  function shell(content) {
    const titles = {
      overview: "Overview",
      orders: "Orders",
      products: "Products",
      inventory: "Inventory",
      customers: "Customers",
      pickup: "Pickup collections",
      reports: "Reports",
    };
    app.innerHTML = `<div class="seller-layout">
      <aside class="seller-sidebar">
        <a href="index.html" class="seller-brand"><span><img src="/images/campuskart-scene-mark.svg" alt="" width="39" height="39"></span><strong>CampusKart<sup>BD</sup></strong></a>
        <span class="seller-workspace-caption">${currentUser.role === "staff" ? "COLLECTION OPERATIONS" : "ADMINISTRATOR ACCESS"}</span>
        <nav aria-label="Store operations">${navigation()}${currentUser.role === "admin" ? `<a class="seller-nav-link" href="admin.html">${icon("shield")}<span>Members & seller reviews</span></a><a class="seller-nav-link" href="admin.html?tab=categories">${icon("products")}<span>Categories & moderation</span></a><a class="seller-nav-link" href="admin.html?tab=suppliers">${icon("inventory")}<span>Suppliers & receipts</span></a>` : ""}</nav>
        <div class="seller-sidebar-bottom">
          
          <a href="index.html" class="seller-back-link">${icon("back")} Back to storefront</a>
          <div class="seller-user"><span>${escape(currentUser.name?.charAt(0) || "S")}</span><div><strong>${escape(currentUser.name)}</strong><small>${currentUser.role === "staff" ? "Collection operator (legacy)" : "Administrator"}</small></div>${icon("shield")}</div>
        </div>
      </aside>
      <div class="seller-main">
        <header class="seller-topbar"><div>Store operations ${icon("chevron")} <strong>${titles[activeTab]}</strong></div><a href="index.html">View marketplace ${icon("arrow")}</a></header>
        <main class="seller-content" id="seller-content">${content}</main>
        <footer class="seller-footer"><span>CampusKart BD · Store operations</span><span>Built for campus life.</span></footer>
      </div>
    </div>`;
  }

  function statCard(label, value, note, iconName, color) {
    return `<article class="seller-stat-card"><div><span>${label}</span><i class="${color || "emerald"}">${icon(iconName)}</i></div><strong>${value}</strong><p>${note}</p></article>`;
  }

  // SVG coordinates are calculated from actual database values, without a chart library.
  function revenueChart(rows) {
    const width = 650;
    const height = 210;
    const maximum = Math.max(...rows.map((row) => row.revenue), 100);
    const points = rows.map((row, index) => {
      const x = 40 + (index * (width - 65)) / Math.max(rows.length - 1, 1);
      const y = height - 30 - (row.revenue / maximum) * (height - 55);
      return [x, y];
    });
    const line = points.map((point) => point.join(",")).join(" ");
    const area = `40,${height - 30} ${line} ${width - 25},${height - 30}`;
    const grid = [0, 0.5, 1]
      .map((ratio) => {
        const y = height - 30 - ratio * (height - 55);
        return `<line x1="40" y1="${y}" x2="${width - 25}" y2="${y}" stroke="var(--border)"/><text x="2" y="${y + 4}" fill="var(--muted)" font-size="10">${Math.round((maximum * ratio) / 100) / 10}k</text>`;
      })
      .join("");
    const labels = rows
      .map(
        (row, index) =>
          `<text x="${points[index][0]}" y="${height - 7}" text-anchor="middle" fill="var(--muted)" font-size="10">${date(row.date)}</text>`,
      )
      .join("");
    return `<svg class="seller-revenue-chart" role="img" aria-label="Paid revenue over the last seven days" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="seller-chart-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--accent)" stop-opacity=".25"/><stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>${grid}<polygon points="${area}" fill="url(#seller-chart-fill)"/><polyline points="${line}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${points.map((point, index) => `<circle cx="${point[0]}" cy="${point[1]}" r="3.5" fill="var(--accent)"><title>${escape(rows[index].date)}: ${escape(CK.money(rows[index].revenue))}</title></circle>`).join("")}${labels}</svg>`;
  }

  function orderTable(orders, editable) {
    if (!orders.length)
      return empty(
        "No orders here yet",
        "Orders placed in the storefront will appear here.",
      );
    return `<div class="seller-table-scroll"><table class="seller-table"><thead><tr><th>${editable ? "Seller fulfilment" : "Order"}</th><th>Customer</th><th>Date</th><th>Fulfillment</th><th>Total</th><th>Status</th>${editable ? "<th>Action</th>" : ""}</tr></thead><tbody>${orders
      .map(
        (order) => `<tr>
      <td><strong class="seller-order-id">#${orderId(order)}</strong><small>${escape(order.paymentMethod.toUpperCase())} · ${escape(order.paymentStatus)}${order.isSample ? " · Sample" : ""}</small></td>
      <td>${editable ? `<small>${escape(order.sellerName)} · Parent ${escape(order.orderId)}</small>` : ""}<span class="seller-customer-cell"><i>${escape(order.customerName?.charAt(0))}</i>${escape(order.customerName)}</span></td>
      <td>${date(order.createdAt)}</td><td><span class="seller-fulfillment">${icon("pickup")}${escape(fulfillmentLabel(order))}</span></td>
      <td class="seller-money">${CK.money(order.total)}</td><td>${statusTag(order.status)}${order.pickupCode ? `<small class="seller-code">${escape(order.pickupCode)}</small>` : ""}</td>
      ${editable ? `<td>${orderActions(order)}</td>` : ""}
    </tr>`,
      )
      .join("")}</tbody></table></div>`;
  }

  function orderActions(order) {
    return ["Completed", "Cancelled"].includes(order.status)
      ? '<span class="seller-muted">Final status</span>'
      : `<button class="seller-button seller-button-small" data-action="manage-order" data-id="${orderId(order)}">Manage fulfilment ${icon("chevron")}</button>`;
  }

  function openAdminOrder(id) {
    const order = pageData.orders.find((o) => o.id === id);
    if (!order) return;
    const flow =
      order.fulfillment === "delivery"
        ? ["Pending", "Confirmed", "Processing", "Completed"]
        : [
            "Pending",
            "Confirmed",
            "Processing",
            "Ready for Pickup",
            "Completed",
          ];
    const next = flow[flow.indexOf(order.status) + 1],
      options = [next, "Cancelled"].filter(Boolean);
    dialog.innerHTML = `<div class="seller-dialog-heading"><h2 id="dialog-title">Manage seller fulfilment</h2><button class="seller-icon-button" data-action="close-dialog" aria-label="Close">${icon("close")}</button></div><p>${escape(order.sellerName)} · ${escape(order.id)}<br>Parent order ${escape(order.orderId)} · Current status ${escape(order.status)}</p><p class="seller-form-note"><strong>${escape(fulfillmentLabel(order))}</strong><br>${escape(collectionDetails(order))}</p><p class="seller-form-note">This changes only this seller’s part of the purchase. Collection orders require the buyer’s pickup code.</p><form id="admin-order-form" data-id="${escape(order.id)}"><label>Next status<select name="status">${options.map((status) => `<option>${escape(status)}</option>`).join("")}</select></label><label>Recorded reason<textarea name="reason" required minlength="5" maxlength="1500" placeholder="Explain the fulfilment update or reviewed cancellation"></textarea></label>${order.fulfillment !== "delivery" ? '<label>Buyer pickup code (for completion)<input name="pickupCode" autocomplete="off" maxlength="30" placeholder="Ask the buyer to present their code"></label>' : ""}${["Processing", "Ready for Pickup"].includes(order.status) ? '<label class="seller-checkbox"><input type="checkbox" name="approveProcessedCancellation"> I reviewed the prepared order and approve cancellation if Cancelled is selected.</label>' : ""}<p class="seller-form-error" id="dialog-error" role="alert"></p><div class="seller-dialog-actions"><button type="button" class="seller-button" data-action="close-dialog">Close</button><button class="seller-button seller-button-primary">Record fulfilment update</button></div></form>`;
    dialog.showModal();
  }

  async function showOverview() {
    pageData = await CK.api("/api/admin/overview");
    const stats = pageData.stats;
    shell(
      heading(
        "Marketplace overview.",
        "Track orders, product availability, and recorded payments.",
        '<a class="seller-button seller-button-primary" href="store-admin.html?tab=products&add=1">' +
          icon("plus") +
          " Add product</a>",
        "STORE OPERATIONS",
      ) +
        `
      <div class="seller-stats">
        ${statCard("Recorded revenue", CK.money(stats.totalRevenue), "From paid, active orders", "wallet", "emerald")}
        ${statCard("Total orders", stats.totalOrders, `${stats.pendingOrders} awaiting fulfillment`, "orders", "lime")}
        ${statCard("Active products", stats.totalProducts, `${stats.lowStockProducts} need a stock check`, "products", "blue")}
        ${statCard("Member accounts", stats.totalCustomers, "Registered customer accounts", "customers", "purple")}
      </div>
      <div class="seller-chart-grid">
        <section class="seller-panel"><div class="seller-panel-heading"><div><h2>Revenue overview</h2><p>Sales recorded in your database</p></div><span class="seller-chip">Last 7 days</span></div><div class="seller-chart-area">${revenueChart(pageData.revenueByDay)}</div></section>
        <section class="seller-panel"><div class="seller-panel-heading"><div><h2>Best sellers</h2><p>Most ordered products</p></div>${icon("reports")}</div><div class="seller-best-list">${
          pageData.topProducts
            .slice(0, 4)
            .map(
              (product, index) =>
                `<div class="seller-best-item"><span>0${index + 1}</span><div><strong>${escape(product.name)}</strong><small>${product.quantity} units ordered</small></div><strong>${CK.money(product.revenue)}</strong></div>`,
            )
            .join("") ||
          empty(
            "Your next campus favorite",
            "Product performance appears after checkout.",
          )
        }</div><a class="seller-text-link seller-panel-link" href="store-admin.html?tab=reports">View sales report ${icon("arrow")}</a></section>
      </div>
      <section class="seller-panel"><div class="seller-panel-heading"><div><h2>Recent orders</h2><p>Student essentials, on their way.</p></div><a class="seller-text-link" href="store-admin.html?tab=orders">View all orders ${icon("arrow")}</a></div>${orderTable(pageData.recentOrders.slice(0, 6), false)}</section>
      <div class="seller-pickup-callout"><span>${icon("pickup")}</span><div><span class="seller-eyebrow">A LITTLE CLOSER TO CAMPUS</span><h3>Main Campus collections.</h3><p>Confirm the buyer’s collection code before handing over an order.</p></div><a class="seller-button" href="store-admin.html?tab=pickup">Manage pickups ${icon("arrow")}</a></div>`,
    );
  }

  async function showOrders() {
    pageData = await CK.api("/api/admin/seller-orders");
    shell(
      heading(
        "Orders",
        "Manage each seller’s fulfilment separately. Every status change requires a recorded reason.",
        `<button class="seller-button" data-action="refresh">${icon("refresh")} Refresh orders</button>`,
        "EVERY ORDER, ONE PLACE",
      ) +
        `
      <div class="seller-filter-tabs">${["All orders", "Pending", "Processing", "Ready for Pickup", "Completed"].map((status) => `<button data-filter="${status}" class="${statusFilter === status ? "active" : ""}">${status}<span>${pageData.orders.filter((order) => status === "All orders" || order.status === status).length}</span></button>`).join("")}</div>
      <section class="seller-panel"><div class="seller-toolbar"><label class="seller-search">${icon("search")}<input id="seller-search" placeholder="Search order, customer, or pickup code" value="${escape(searchTerm)}"></label><span class="seller-count">${pageData.orders.length} orders</span></div><div id="seller-table-content"></div></section>`,
    );
    filterOrders();
  }

  function filterOrders() {
    const orders = pageData.orders.filter(
      (order) =>
        (statusFilter === "All orders" || statusFilter === order.status) &&
        `${order.id} ${order.customerName} ${order.pickupCode}`
          .toLowerCase()
          .includes(searchTerm.toLowerCase()),
    );
    document.getElementById("seller-table-content").innerHTML = orderTable(
      orders,
      true,
    );
  }

  async function showProducts() {
    pageData = await CK.api("/api/admin/products");
    shell(
      heading(
        "Products",
        "Keep your shelves fresh and your campus essentials in stock.",
        `<button class="seller-button seller-button-primary" data-action="add-product">${icon("plus")} Add product</button>`,
        "THE CAMPUS COLLECTION",
      ) +
        `
      <section class="seller-panel"><div class="seller-toolbar"><label class="seller-search">${icon("search")}<input id="seller-search" placeholder="Search products or categories" value="${escape(searchTerm)}"></label><span class="seller-count">${pageData.products.length} products</span></div><div id="seller-table-content"></div></section>`,
    );
    filterProducts();
    if (openAddOnLoad) {
      openAddOnLoad = false;
      openProduct();
    }
  }

  function productCell(product) {
    return `<div class="seller-product-cell"><img src="${escape(product.image)}" alt=""><div><strong>${escape(product.name)}</strong><small>${escape(product.id)}${product.isBundle ? " · Bundle" : ""}</small></div></div>`;
  }

  function filterProducts() {
    const products = pageData.products.filter((product) =>
      `${product.name} ${product.category}`
        .toLowerCase()
        .includes(searchTerm.toLowerCase()),
    );
    document.getElementById("seller-table-content").innerHTML = products.length
      ? `<div class="seller-table-scroll"><table class="seller-table"><thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Inventory</th><th>Visibility</th><th>Action</th></tr></thead><tbody>${products.map((product) => `<tr><td>${productCell(product)}</td><td>${escape(product.category)}</td><td class="seller-money">${CK.money(product.price)}</td><td><span class="${product.stock <= 10 ? "seller-warning" : "seller-positive"}">${product.stock} in stock</span></td><td>${statusTag(product.active ? "Active" : "Archived")}</td><td><button class="seller-icon-button" aria-label="Edit ${escape(product.name)}" data-action="edit-product" data-id="${escape(product.id)}">${icon("edit")}</button></td></tr>`).join("")}</tbody></table></div>`
      : empty("No matching products", "Try another product name or category.");
  }

  async function openProduct(id) {
    let sellers = [];
    try {
      sellers = (await CK.api("/api/admin/users")).users.filter(
        (u) =>
          u.sellerStatus === "approved" &&
          (CK.state.registration?.emailVerificationRequired === false || u.emailVerified) &&
          u.membershipStatus === "approved" &&
          u.accountStatus === "active",
      );
    } catch (error) {
      notifyError(error);
      return;
    }
    const product = id
      ? pageData.products.find((item) => item.id === id)
      : {
          name: "",
          description: "",
          category: "Study essentials",
          price: "",
          originalPrice: "",
          stock: 10,
          image: "/images/notebook.svg",
          badge: "",
          active: true,
          fulfillmentOptions: ["pickup", "delivery"],
        };
    const categories = bootstrap.categories
      .map(
        (category) =>
          `<option value="${escape(category.name)}" ${category.name === product.category ? "selected" : ""}>${escape(category.name)}</option>`,
      )
      .join("");
    dialog.innerHTML = `<div class="seller-dialog-heading"><div><span class="seller-eyebrow">PRODUCT DETAILS</span><h2 id="dialog-title">${id ? "Edit product" : "Add to your collection"}</h2></div><button class="seller-icon-button" data-action="close-dialog" aria-label="Close">${icon("close")}</button></div>
      <form id="product-form" data-id="${escape(id || "")}">
        <label>Listing owner<select name="sellerId" required><option value="">Choose an approved seller</option>${sellers.map((s) => `<option value="${escape(s.id)}" ${s.id === product.sellerId ? "selected" : ""}>${escape(s.name)} · ${escape(s.email)}</option>`).join("")}</select></label>
        <label>Product name<input name="name" required minlength="2" maxlength="180" value="${escape(product.name)}"></label>
        <label>Description<textarea name="description" required rows="3" minlength="5">${escape(product.description)}</textarea></label>
        <div class="seller-form-row"><label>Category<select name="category">${categories}</select></label><label>Available stock<input name="stock" type="number" min="0" required value="${product.stock}" ${product.isBundle ? "readonly" : ""}></label></div>
        ${product.isBundle ? '<p class="seller-form-note">Bundle stock is calculated from its component products. Adjust the individual products in Inventory.</p>' : ""}
        <div class="seller-form-row"><label>Price (BDT)<input name="price" type="number" min="1" required value="${product.price}"></label><label>Original price (BDT)<input name="originalPrice" type="number" min="1" value="${product.originalPrice || product.price}"></label></div>
        <label>Product photo · PNG, JPEG or WebP up to 2 MB<input type="file" name="imageFile" accept="image/png,image/jpeg,image/webp"></label>${product.image ? `<img class="seller-product-preview" src="${escape(product.image)}" alt="Current product photo">` : ""}<input type="hidden" name="image" value="${escape(product.image)}"><fieldset class="seller-fulfillment-options"><legend>How buyers receive this item</legend>${["pickup", "delivery"].map((method) => `<label class="seller-checkbox"><input type="checkbox" name="fulfillmentOptions" value="${method}" ${(product.fulfillmentOptions || ["pickup", "delivery"]).map((option) => option === "handover" ? "pickup" : option).includes(method) ? "checked" : ""}>${method === "pickup" ? "Main Campus pickup" : "Home delivery"}</label>`).join("")}</fieldset><label>Listing label (optional)<input name="badge" maxlength="40" value="${escape(product.badge || "")}" placeholder="e.g. New arrival"></label>
        <label class="seller-checkbox"><input type="checkbox" name="active" ${product.active ? "checked" : ""}> Visible in the storefront</label>
        <p class="seller-form-error" id="dialog-error" role="alert"></p>
        <div class="seller-dialog-actions">${id && product.active ? `<button type="button" class="seller-button seller-button-danger" data-action="archive-product" data-id="${escape(id)}">${icon("archive")} Archive</button>` : ""}<button type="button" class="seller-button" data-action="close-dialog">Cancel</button><button class="seller-button seller-button-primary" type="submit">Save product ${icon("check")}</button></div>
      </form>`;
    dialog.showModal();
  }

  async function saveProduct(form) {
    const data = new FormData(form);
    const product = {
      name: data.get("name"),
      description: data.get("description"),
      category: data.get("category"),
      sellerId: data.get("sellerId"),
      stock: Number(data.get("stock")),
      price: Number(data.get("price")),
      originalPrice: Number(data.get("originalPrice") || data.get("price")),
      image: data.get("image"),
      badge: data.get("badge"),
      fulfillmentOptions: data.getAll("fulfillmentOptions"),
      active: data.get("active") === "on",
    };
    const imageFile = data.get("imageFile");
    if (imageFile?.size) {
      if (imageFile.size > 2 * 1024 * 1024)
        throw new Error("Choose an image smaller than 2 MB.");
      const imageData = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("Could not read image."));
        reader.readAsDataURL(imageFile);
      });
      const upload = await CK.api("/api/admin/images", {
        method: "POST",
        body: { data: imageData, sellerId: product.sellerId },
      });
      product.image = upload.image || upload.url;
    }
    const id = form.dataset.id;
    await CK.api(
      id
        ? `/api/admin/products/${encodeURIComponent(id)}`
        : "/api/admin/products",
      { method: id ? "PATCH" : "POST", body: product },
    );
    dialog.close();
    CK.notify(
      id ? "Product updated." : "Product added to the collection.",
      "success",
    );
    await showProducts();
  }

  async function showInventory() {
    pageData = await CK.api("/api/admin/inventory");
    const products = pageData.products.filter((product) => !product.isBundle);
    shell(
      heading(
        "Inventory",
        "Thoughtful stock control. Fewer surprises at checkout.",
        "",
        "READY FOR THE NEXT ORDER",
      ) +
        `
      <div class="seller-inventory-summary"><div>${icon("inventory")}<strong>${products.reduce((sum, product) => sum + product.stock, 0)}</strong><span>Total units</span></div><div>${icon("alert")}<strong>${products.filter((product) => product.stock > 0 && product.stock <= 10).length}</strong><span>Low-stock products</span></div><div>${icon("products")}<strong>${products.filter((product) => !product.stock).length}</strong><span>Out of stock</span></div></div>
      <section class="seller-panel"><div class="seller-toolbar"><label class="seller-search">${icon("search")}<input id="seller-search" placeholder="Find an item to restock" value="${escape(searchTerm)}"></label><span class="seller-count">Every adjustment is recorded</span></div><div id="seller-table-content"></div></section>
      <section class="seller-panel seller-spaced"><div class="seller-panel-heading"><div><h2>Stock movement</h2><p>A clear record of every adjustment</p></div></div><div class="seller-table-scroll"><table class="seller-table"><thead><tr><th>Product</th><th>Change</th><th>Reason</th><th>Date</th></tr></thead><tbody>${pageData.transactions
        .slice(0, 12)
        .map(
          (transaction) =>
            `<tr><td>${escape(transaction.productName)}</td><td class="${transaction.delta > 0 ? "seller-positive" : ""}">${transaction.delta > 0 ? "+" : ""}${transaction.delta}</td><td>${escape(transaction.note)}</td><td>${date(transaction.createdAt)}</td></tr>`,
        )
        .join("")}</tbody></table></div></section>`,
    );
    filterInventory();
  }

  function filterInventory() {
    const products = pageData.products.filter(
      (product) =>
        !product.isBundle &&
        product.name.toLowerCase().includes(searchTerm.toLowerCase()),
    );
    document.getElementById("seller-table-content").innerHTML = products.length
      ? `<div class="seller-table-scroll"><table class="seller-table"><thead><tr><th>Product</th><th>Category</th><th>Available</th><th>Stock health</th><th>Action</th></tr></thead><tbody>${products.map((product) => `<tr><td>${productCell(product)}</td><td>${escape(product.category)}</td><td class="seller-money">${product.stock}</td><td><div class="seller-stock-meter"><i class="${product.stock <= 10 ? "low" : ""}" style="width:${Math.min(product.stock * 2, 100)}%"></i></div><small>${product.stock <= 10 ? "Restock recommended" : "Healthy inventory"}</small></td><td><button class="seller-button seller-button-small" data-action="adjust-stock" data-id="${escape(product.id)}">${icon("plus")} Adjust stock</button></td></tr>`).join("")}</tbody></table></div>`
      : empty(
          "No matching items",
          "Search for another product to adjust its inventory.",
        );
  }

  function openStock(id) {
    const product = pageData.products.find((item) => item.id === id);
    dialog.innerHTML = `<div class="seller-dialog-heading"><h2 id="dialog-title">Adjust inventory</h2><button class="seller-icon-button" data-action="close-dialog" aria-label="Close">${icon("close")}</button></div><p class="seller-dialog-description">${escape(product.name)} · Currently ${product.stock} units available.</p><form id="stock-form" data-id="${escape(id)}"><label>Stock change<input name="delta" type="number" required value="10"></label><p class="seller-form-note">Use a positive number to restock or a negative number to remove units.</p><label>Reason<input name="note" required minlength="3" value="Restock"></label><p class="seller-form-error" id="dialog-error" role="alert"></p><div class="seller-dialog-actions"><button type="button" class="seller-button" data-action="close-dialog">Cancel</button><button class="seller-button seller-button-primary">Confirm adjustment</button></div></form>`;
    dialog.showModal();
  }

  async function showCustomers() {
    pageData = await CK.api("/api/admin/customers");
    shell(
      heading(
        "Customers",
        "A growing community of smarter campus shoppers.",
        "",
        "THE PEOPLE BEHIND THE ORDERS",
      ) +
        `<section class="seller-panel"><div class="seller-toolbar"><label class="seller-search">${icon("search")}<input id="seller-search" placeholder="Search by name or email" value="${escape(searchTerm)}"></label><span class="seller-count">${pageData.customers.length} members</span></div><div id="seller-table-content"></div></section><p class="seller-privacy-note">${icon("shield")} Customer information is limited to what’s needed to manage the store.</p>`,
    );
    filterCustomers();
  }

  function filterCustomers() {
    const customers = pageData.customers.filter((customer) =>
      `${customer.name} ${customer.email}`
        .toLowerCase()
        .includes(searchTerm.toLowerCase()),
    );
    document.getElementById("seller-table-content").innerHTML =
      `<div class="seller-table-scroll"><table class="seller-table"><thead><tr><th>Customer</th><th>Email</th><th>Joined</th><th>Orders</th><th>Total spent</th></tr></thead><tbody>${customers.map((customer) => `<tr><td><span class="seller-customer-cell"><i>${escape(customer.name.charAt(0))}</i><strong>${escape(customer.name)}</strong></span></td><td>${escape(customer.email)}</td><td>${date(customer.createdAt)}</td><td>${customer.orderCount}</td><td class="seller-money">${CK.money(customer.totalSpent)}</td></tr>`).join("")}</tbody></table></div>`;
  }

  async function showPickup() {
    pageData = await CK.api("/api/pickup/orders");
    shell(
      heading(
        "Pickup collections",
        "Complete ready orders with the code provided by the buyer.",
        "",
        "COLLECTION OPERATIONS",
      ) +
        `
      <div class="seller-pickup-grid"><section class="seller-panel seller-verification"><div class="seller-pickup-illustration">${icon("pickup")}<span>${icon("check")}</span></div><span class="seller-eyebrow">VERIFY & COLLECT</span><h2>One code. Essentials collected.</h2><p>Ask the buyer for the pickup code in their order details. Verification marks the order as completed.</p><form id="pickup-form"><label for="pickup-code">Pickup code</label><input id="pickup-code" name="code" required minlength="4" maxlength="30" autocomplete="off" placeholder="Enter pickup code"><button class="seller-button seller-button-primary">${icon("shield")} Verify & confirm collection</button><p id="pickup-result" role="status"></p></form><small>Confirm the collection arrangement with the buyer.</small></section>
      <section class="seller-panel"><div class="seller-panel-heading"><div><h2>Ready at the counter</h2><p>Prepared orders awaiting buyer collection</p></div><span class="seller-chip">${pageData.orders.length} ready</span></div>${pageData.orders.length ? `<div class="seller-pickup-orders">${pageData.orders.map((order) => `<div class="seller-pickup-order"><div><strong>#${orderId(order)}</strong><p>${escape(order.customerName)}</p><small>${escape(fulfillmentLabel(order))}${order.isSample ? " · Sample" : ""}<br>${escape(collectionDetails(order))}</small></div><div><span class="seller-code-pill">${escape(order.pickupCode)}</span><strong>${CK.money(order.total)}</strong></div></div>`).join("")}</div>` : empty("All caught up", "Orders marked Ready for Pickup will appear here.")}<div class="seller-pickup-tip">${icon("pickup")}<p>Pack the order, then mark it <strong>Ready for Pickup</strong> in the Orders tab. Verify its code only when the buyer collects it.</p></div></section></div>`,
    );
  }

  async function showReports(from, to) {
    const reportTo = to || new Date().toISOString().slice(0, 10);
    const reportFrom =
      from || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const query = `from=${encodeURIComponent(reportFrom)}&to=${encodeURIComponent(reportTo)}`;
    pageData = await CK.api(`/api/admin/reports?${query}`);
    const summary = pageData.summary;
    shell(
      heading(
        "Reports & insights",
        "Understand what’s selling and take your data with you.",
        `<a class="seller-button seller-button-primary" href="/api/admin/reports?${query}&format=csv" download>${icon("download")} Export CSV</a>`,
        "TURN YOUR DATA INTO DIRECTION",
      ) +
        `
      <section class="seller-panel seller-report-filter"><div><span class="seller-eyebrow">REPORT PERIOD</span><h3>A closer look at your sales</h3></div><form id="report-form"><label>From<input name="from" type="date" required value="${escape(reportFrom)}"></label><label>To<input name="to" type="date" required value="${escape(reportTo)}"></label><button class="seller-button">Apply dates</button></form></section>
      <div class="seller-stats">${statCard("Sales revenue", CK.money(summary.revenue), "Selected date range", "wallet", "emerald")}${statCard("Orders placed", summary.orders, "Selected date range", "orders", "lime")}${statCard("Average order", CK.money(summary.averageOrderValue), "Paid, active orders", "reports", "blue")}${statCard("Items sold", summary.itemsSold, "Paid, active orders", "products", "purple")}</div>
      <section class="seller-panel"><div class="seller-panel-heading"><div><h2>Order report</h2><p>Transactions within the selected period</p></div><span class="seller-chip">Database records</span></div>${orderTable(pageData.orders, false)}</section><p class="seller-privacy-note">${icon("download")} CSV includes order amounts, payment status, and a sample-record label.</p>`,
    );
  }

  async function loadPage() {
    const pages = {
      overview: showOverview,
      orders: showOrders,
      products: showProducts,
      inventory: showInventory,
      customers: showCustomers,
      pickup: showPickup,
      reports: showReports,
    };
    await pages[activeTab]();
  }

  function showGate() {
    app.innerHTML = `<main class="seller-gate"><a class="seller-brand" href="index.html"><span><img src="/images/campuskart-scene-mark.svg" alt="" width="39" height="39"></span><strong>CampusKart<sup>BD</sup></strong></a><div class="seller-gate-icon">${icon("shield")}</div><span class="seller-eyebrow">CAMPUSKART WORKSPACE</span><h1>Store operations.</h1><p>Authorized administrators manage marketplace orders, listings, and Main Campus collections here.</p><div class="seller-gate-buttons">${bootstrap.demoMode ? '<button class="seller-button seller-button-primary" data-action="demo">Use sample administrator ' + icon("arrow") + "</button>" : ""}<a class="seller-button" href="login.html?next=store-admin.html">Sign in to your account</a></div><small>Management access is restricted to authorized accounts.</small><a class="seller-back-link" href="index.html">${icon("back")} Back to storefront</a></main>`;
  }

  // One event listener handles buttons in every rendered seller page.
  document.addEventListener("click", async function (event) {
    const filter = event.target.closest("[data-filter]");
    if (filter) {
      statusFilter = filter.dataset.filter;
      document
        .querySelectorAll("[data-filter]")
        .forEach((button) =>
          button.classList.toggle("active", button === filter),
        );
      filterOrders();
      return;
    }
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const action = button.dataset.action;
    try {
      if (action === "close-dialog") dialog.close();
      if (action === "add-product") openProduct();
      if (action === "edit-product") openProduct(button.dataset.id);
      if (action === "adjust-stock") openStock(button.dataset.id);
      if (action === "refresh") await loadPage();
      if (action === "demo") {
        button.disabled = true;
        await CK.api("/api/auth/demo", {
          method: "POST",
          body: { role: "admin" },
        });
        location.reload();
      }
      if (action === "manage-order") openAdminOrder(button.dataset.id);
      if (action === "archive-product") {
        if (
          !window.confirm(
            "Archive this product? It will be hidden from the storefront.",
          )
        )
          return;
        button.disabled = true;
        await CK.api(
          `/api/admin/products/${encodeURIComponent(button.dataset.id)}`,
          { method: "DELETE" },
        );
        dialog.close();
        CK.notify("Product archived.", "success");
        await showProducts();
      }
    } catch (error) {
      notifyError(error);
      button.disabled = false;
    }
  });

  document.addEventListener("input", function (event) {
    if (event.target.id !== "seller-search") return;
    searchTerm = event.target.value;
    const filters = {
      orders: filterOrders,
      products: filterProducts,
      inventory: filterInventory,
      customers: filterCustomers,
    };
    filters[activeTab]?.();
  });

  document.addEventListener("submit", async function (event) {
    const form = event.target;
    if (
      ![
        "product-form",
        "stock-form",
        "pickup-form",
        "report-form",
        "admin-order-form",
      ].includes(form.id)
    )
      return;
    event.preventDefault();
    const submit = form.querySelector(
      'button[type="submit"], button:not([type])',
    );
    if (submit) submit.disabled = true;
    try {
      if (form.id === "product-form") await saveProduct(form);
      if (form.id === "admin-order-form") {
        const data = Object.fromEntries(new FormData(form));
        data.approveProcessedCancellation =
          form.elements.approveProcessedCancellation?.checked || false;
        await CK.api(
          "/api/admin/seller-orders/" + encodeURIComponent(form.dataset.id),
          { method: "PATCH", body: data },
        );
        dialog.close();
        CK.notify("Seller fulfilment update recorded.");
        await showOrders();
      }
      if (form.id === "stock-form") {
        const data = new FormData(form);
        await CK.api("/api/admin/inventory", {
          method: "POST",
          body: {
            productId: form.dataset.id,
            delta: Number(data.get("delta")),
            note: data.get("note"),
          },
        });
        dialog.close();
        CK.notify("Inventory adjustment recorded.", "success");
        await showInventory();
      }
      if (form.id === "pickup-form") {
        const data = new FormData(form);
        const result = await CK.api("/api/pickup/verify", {
          method: "POST",
          body: { code: String(data.get("code")).trim().toUpperCase() },
        });
        await showPickup();
        document.getElementById("pickup-result").innerHTML =
          `<span class="seller-pickup-success">${icon("check")} Order #${orderId(result.order)} collected. Thank you!</span>`;
        CK.notify("Pickup verified. Order completed.", "success");
      }
      if (form.id === "report-form") {
        const data = new FormData(form);
        if (data.get("from") > data.get("to"))
          throw new Error("The start date must come before the end date.");
        await showReports(data.get("from"), data.get("to"));
      }
    } catch (error) {
      const errorBox = document.getElementById("dialog-error");
      if (dialog.open && errorBox) errorBox.textContent = error.message;
      notifyError(error);
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  dialog.addEventListener("click", function (event) {
    if (event.target === dialog) {
      const rectangle = dialog.getBoundingClientRect();
      if (
        event.clientX < rectangle.left ||
        event.clientX > rectangle.right ||
        event.clientY < rectangle.top ||
        event.clientY > rectangle.bottom
      )
        dialog.close();
    }
  });

  async function start() {
    try {
      bootstrap = await CK.api("/api/bootstrap");
      currentUser = bootstrap.user;
      if (!currentUser || !["admin", "staff"].includes(currentUser.role))
        return showGate();
      if (currentUser.role === "staff") activeTab = "pickup";
      await loadPage();
    } catch (error) {
      app.innerHTML = `<main class="seller-gate"><h1>Workspace unavailable</h1><p>${escape(error.message)}</p><a href="store-admin.html" class="seller-button seller-button-primary">Try again</a><a href="index.html" class="seller-button">Return to storefront</a></main>`;
    }
  }

  start();
})();
