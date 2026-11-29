/* Buyer storefront, account forms, cart checkout, and order tracking. */
(function () {
  "use strict";

  const CK = window.CampusKart;
  const { api, money, escapeHtml: html, icon, notify } = CK;
  const page = document.body.dataset.page;
  const params = new URLSearchParams(window.location.search);

  function emptyState(
    title,
    description,
    link = "shop.html",
    label = "Explore the shop",
  ) {
    return `<div class="empty-state"><span class="empty-mark">${icon("bag", 34)}</span><h2>${html(title)}</h2><p>${html(description)}</p><a class="button button-primary" href="${html(link)}">${html(label)} ${icon("arrow", 16)}</a></div>`;
  }

  function showPageError(error) {
    const target =
      document.getElementById("product-grid") ||
      document.getElementById("product-details") ||
      document.getElementById("cart-content") ||
      document.getElementById("orders-content");
    if (target)
      target.innerHTML = emptyState(
        "We couldn’t load this page.",
        error.message,
        (window.location.pathname.split("/").pop() || "index.html") + window.location.search,
        "Try again",
      );
  }

  const CAMPUS_ADDRESS = "UCSI Bangladesh Campus, 26 Kamal Ataturk Avenue, 1213, Dhaka Bangladesh.";
  const fulfillmentName = (method) => method === "delivery" ? "Home delivery" : method === "handover" ? "Pickup (existing order)" : "Main Campus pickup";
  // New checkout choices are fixed, but a saved order must keep its original
  // collection location instead of being relabelled as the current default.
  function orderFulfillmentDetails(order) {
    const original = order.originalFulfillment || order.fulfillment;
    const point = order.pickupPoint;
    const pointId = order.pickupPointId || point?.id;
    if (original === "delivery")
      return { label: "Home delivery", location: order.address || "Delivery address saved with this order", hours: "" };
    if (original === "handover")
      return {
        label: "Pickup (existing order)",
        location: order.address || point?.address || point?.instructions || "See the collection arrangement saved for this order.",
        hours: "",
      };
    if (pointId === "main-campus")
      return { label: "Main Campus pickup", location: point?.address || CAMPUS_ADDRESS, hours: point?.hours || "" };
    return {
      label: point?.name || "Pickup (existing order)",
      location: point?.address || order.address || point?.instructions || "See the collection arrangement saved for this order.",
      hours: point?.hours || "",
    };
  }
  const supportedMethods = (items) => ["pickup", "delivery"].filter((method) =>
    items.every((item) => (item.product.fulfillmentOptions || ["pickup"]).includes(method)),
  );

  /* Product browsing uses the catalogue returned by the backend. */
  function initializeShop() {
    const search = document.getElementById("product-search");
    const category = document.getElementById("category-filter");
    const sort = document.getElementById("sort-products");
    const stockOnly = document.getElementById("stock-only");
    const condition = document.getElementById("condition-filter");
    const fulfilment = document.getElementById("fulfilment-filter");
    const minRating = document.getElementById("rating-filter");
    const minimum = document.getElementById("price-min");
    const maximum = document.getElementById("price-max");
    const wishlistView = params.get("view") === "wishlist";
    search.value = params.get("q") || "";
    category.innerHTML =
      `<option value="">All categories</option>` +
      CK.state.categories
        .map((c) => `<option>${html(c.name)}</option>`)
        .join("");
    category.value = params.get("category") || "";
    if (category.selectedIndex < 0) category.value = "";
    for (const [key, input] of [["min", minimum], ["max", maximum]]) {
      if (/^\d+$/.test(params.get(key) || "")) input.value = params.get(key);
    }
    for (const [key, select] of [["sort", sort], ["condition", condition], ["rating", minRating], ["fulfilment", fulfilment]]) {
      if (select && Array.from(select.options).some((option) => option.value === params.get(key))) {
        select.value = params.get(key);
      }
    }
    stockOnly.checked = params.get("stock") === "1";
    if (wishlistView) {
      document.getElementById("shop-eyebrow").textContent =
        "YOUR MARKETPLACE";
      document.getElementById("shop-title").textContent =
        "Saved favourites";
      document.getElementById("shop-description").textContent =
        "Revisit the listings you’ve saved.";
    }

    function renderProducts() {
      const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      let products = CK.state.products.filter((product) => {
        const searchable =
          `${product.name} ${product.description} ${product.category}`.toLowerCase();
        const listingCondition = String(product.condition || "").toLowerCase().replaceAll("_", " ").replaceAll("-", " ");
        return (
          (!condition?.value || (condition.value === "used" ? listingCondition.startsWith("used") : listingCondition === condition.value)) &&
          words.every((word) => searchable.includes(word)) &&
          (!fulfilment?.value || (product.fulfillmentOptions || ["pickup"]).includes(fulfilment.value)) &&
          (!minimum.value || product.price >= Number(minimum.value)) &&
          (!maximum.value || product.price <= Number(maximum.value)) &&
          (!category.value || product.category === category.value) &&
          Number(product.rating || 0) >= Number(minRating?.value || 0) &&
          (!stockOnly.checked || product.stock > 0) &&
          (!wishlistView || CK.state.wishlist.includes(product.id))
        );
      });
      if (sort.value === "low") products.sort((a, b) => a.price - b.price);
      if (sort.value === "high") products.sort((a, b) => b.price - a.price);
      if (sort.value === "rating") products.sort((a, b) => b.rating - a.rating);
      // Popularity uses completed units sold; newest compares stored creation dates.
      if (["popular", "popularity"].includes(sort.value))
        products.sort(
          (a, b) => Number(b.soldCount || 0) - Number(a.soldCount || 0),
        );
      if (sort.value === "newest")
        products.sort(
          (a, b) =>
            (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0),
        );
      document.getElementById("product-count").textContent =
        `${products.length} ${products.length === 1 ? "listing" : "listings"}`;
      const grid = document.getElementById("product-grid");
      if (wishlistView && !CK.state.user) {
        grid.innerHTML = emptyState(
          "Keep your good finds close.",
          "Sign in to save your favourite campus essentials.",
          "login.html",
          "Sign in",
        );
      } else if (!products.length) {
        grid.innerHTML = emptyState(
          wishlistView
            ? "Good finds are worth saving."
            : "No essentials found.",
          wishlistView
            ? "Tap the heart on any product to save it here."
            : "Try a different search or category.",
        );
      } else grid.innerHTML = products.map(CK.productCard).join("");
    }

    minRating?.addEventListener("change", renderProducts);
    minimum.addEventListener("input", renderProducts);
    maximum.addEventListener("input", renderProducts);
    search.addEventListener("input", renderProducts);
    category.addEventListener("change", renderProducts);
    sort.addEventListener("change", renderProducts);
    stockOnly.addEventListener("change", renderProducts);
    condition?.addEventListener("change", renderProducts);
    fulfilment?.addEventListener("change", renderProducts);
    document.addEventListener("wishlistchange", renderProducts);
    renderProducts();
    if (params.get("q") || wishlistView) {
      CK.revealSection(document.querySelector(".catalogue-results-bar"));
    }
  }

  /* The listing page and quick view share the same product details. */
  let openProductId = null;
  async function showProduct(productId) {
    const dialog = document.getElementById("product-dialog");
    const details = document.getElementById("product-details");
    if (!details || !productId) return;
    openProductId = productId;
    details.innerHTML = '<div class="dialog-loading"><p class="muted">Loading listing…</p></div>';
    if (dialog && !dialog.open) dialog.showModal();
    try {
      const result = await api(
        "/api/products/" + encodeURIComponent(productId),
      );
      if (openProductId !== productId) return;
      const product = result.product || result;
      const heading = dialog ? "h2" : "h1";
      if (!dialog) document.title = `${product.name} | CampusKart BD`;
      let imageNote = "";
      if (CK.state.demoMode) {
        if (product.image.startsWith("/images/demo-listings/")) {
          imageNote = '<p class="small muted listing-photo-note">AI-generated demo image</p>';
        } else if (/^\/images\/market-[a-z0-9-]+\.webp$/.test(product.image)) {
          imageNote = '<p class="small muted listing-photo-note">Reference photograph · <a class="text-link" href="photo-credits.html">Photo credits</a></p>';
        }
      }
      details.innerHTML = `
        <div class="product-detail-layout">
          <div class="detail-media" data-category="${html(product.category)}">
            <img src="${html(product.image)}" alt="${html(product.name)}">
            <button class="button detail-zoom" type="button" aria-pressed="false">${icon("search", 16)} <span>Zoom image</span></button>
          </div>
          <div class="detail-copy"><span class="overline">${html(product.category)}</span><${heading}>${html(product.name)}</${heading}><div class="detail-rating">${Number(product.rating) > 0 ? `<span>★ ${Number(product.rating).toFixed(1)}</span>` : ""}<small>${product.reviewCount || 0} reviews</small><b>${product.stock > 0 ? product.stock + " in stock" : "Out of stock"}</b></div><div class="detail-price"><strong>${money(product.price)}</strong>${product.originalPrice > product.price ? `<del>${money(product.originalPrice)}</del><span class="tag">Save ${money(product.originalPrice - product.price)}</span>` : ""}</div><p>${html(product.description)}</p>${imageNote}<p class="detail-listing-meta"><span><strong>Seller</strong> · ${html(product.sellerName || "Campus seller")}</span><span><strong>Condition</strong> · ${html((product.condition || "See listing").replaceAll("_", " "))}</span><span><strong>Available options</strong> · ${html((product.fulfillmentOptions || ["pickup"]).filter((method) => ["pickup", "delivery"].includes(method)).map(fulfillmentName).join(" or "))}</span></p><p class="small muted"><strong>Return conditions:</strong> ${html(product.returnConditions || "Marketplace refund policy applies.")} <a href="policy.html" class="text-link">Read policy</a></p>
            ${product.components?.length ? `<div class="bundle-includes"><strong>In your bundle</strong>${product.components.map((item) => `<span>✓ ${html(item.name || CK.state.products.find((p) => p.id === item.productId)?.name || item.productId)} × ${item.quantity}</span>`).join("")}</div>` : ""}
            <form id="detail-add-form" class="detail-actions"><label class="field">Quantity<input type="number" id="detail-quantity" value="1" min="1" max="${product.stock}" aria-label="Product quantity" required></label><button class="button button-primary" ${product.stock < 1 ? "disabled" : ""}>Add to bag ${icon("bag", 17)}</button></form><div class="detail-promise">${icon("pin", 20)}<div><strong>Pickup and delivery</strong><small>Campus pickup is free. Home delivery costs ${money(60)} per seller where offered.</small></div></div>
            <div class="detail-listing-actions">
              <button class="button button-outline" type="button" data-save="${html(product.id)}" data-detail-save aria-pressed="${CK.state.wishlist.includes(product.id)}">${icon("heart", 16)} <span>${CK.state.wishlist.includes(product.id) ? "Saved" : "Save item"}</span></button>
              <button class="button button-outline" type="button" data-copy-listing>${icon("link", 16)} Copy link</button>
              ${dialog ? `<a class="text-link" href="product.html?id=${encodeURIComponent(product.id)}">View full listing</a>` : ""}
            </div>
            <input class="detail-link-input" aria-label="Listing link" readonly hidden>
          </div>
        </div>
        <section class="detail-reviews"><h3>Related campus finds</h3><div class="related-products">${
          CK.state.products
            .filter(
              (p) => p.categoryId === product.categoryId && p.id !== product.id,
            )
            .slice(0, 3)
            .map(
              (p) =>
                `<a class="button button-outline" href="product.html?id=${encodeURIComponent(p.id)}">${html(p.name)} · ${money(p.price)}</a>`,
            )
            .join("") || `<p class="muted">More listings will appear here.</p>`
        }</div></section><section class="detail-reviews"><span class="overline">FROM THE CAMPUS COMMUNITY</span><h3>Product reviews</h3><div>${product.reviews?.length ? product.reviews.map((review) => `<article class="review"><div><strong>${html(review.name)}</strong><span class="rating">${"★".repeat(review.rating)}</span></div><p>${html(review.comment)}</p><small class="muted">Verified completed purchase · ${new Date(review.createdAt).toLocaleDateString("en-GB")}</small></article>`).join("") : '<p class="muted small">No reviews yet. Customers with completed purchases can share their experience.</p>'}</div>
          ${CK.state.user ? '<form id="review-form" class="review-form"><h4>Share your experience</h4><label class="field">Rating<select name="rating"><option value="5">5 stars</option><option value="4">4 stars</option><option value="3">3 stars</option><option value="2">2 stars</option><option value="1">1 star</option></select></label><label class="field">Your review<textarea name="comment" minlength="5" maxlength="1000" required placeholder="What did you think of this essential?"></textarea></label><p class="small muted">A completed purchase is required to review this product.</p><button class="button button-outline">Submit review</button></form>' : '<p class="small muted"><a class="text-link" href="login.html">Sign in</a> to review your completed purchases.</p>'}
        </section>`;
      const zoom = details.querySelector(".detail-zoom");
      zoom.addEventListener("click", () => {
        const enlarged = zoom.closest(".detail-media").classList.toggle("is-zoomed");
        zoom.setAttribute("aria-pressed", String(enlarged));
        zoom.querySelector("span").textContent = enlarged ? "Zoom out" : "Zoom image";
      });
      details.querySelector("[data-copy-listing]").addEventListener("click", async () => {
        const link = new URL("/product.html", location.origin);
        link.searchParams.set("id", product.id);
        try {
          await navigator.clipboard.writeText(link.href);
          notify("Listing link copied.");
        } catch {
          const field = details.querySelector(".detail-link-input");
          field.hidden = false;
          field.value = link.href;
          field.focus();
          field.select();
        }
      });
      document
        .getElementById("detail-add-form")
        .addEventListener("submit", async (event) => {
          event.preventDefault();
          try {
            await CK.addToCart(
              product.id,
              Number(document.getElementById("detail-quantity").value),
            );
          } catch (error) {
            notify(error.message, "error");
          }
        });
      document
        .getElementById("review-form")
        ?.addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          try {
            await api(
              `/api/products/${encodeURIComponent(product.id)}/reviews`,
              {
                method: "POST",
                body: {
                  rating: Number(form.get("rating")),
                  comment: form.get("comment"),
                },
              },
            );
            notify("Your review has been submitted.");
            await showProduct(product.id);
          } catch (error) {
            notify(error.message, "error");
          }
        });
    } catch (error) {
      details.innerHTML = `<div class="dialog-loading"><${dialog ? "h2" : "h1"}>This listing is unavailable.</${dialog ? "h2" : "h1"}><p class="muted">${html(error.message)}</p></div>`;
    }
  }

  const paymentDemo = window.CampusKartPaymentDemo;
  const orderTotal = () => checkout.pendingOrder?.total ?? CK.subtotal() + checkoutFee();

  function checkoutAction() {
    if (checkout.paymentMethod !== "cod") return "Continue with " + paymentDemo.label(checkout.paymentMethod);
    return "Place order · " + money(orderTotal());
  }

  /* Checkout keeps one idempotency key and reuses an order after payment errors. */
  const checkout = {
    step: 1,
    fulfillment: "pickup",
    pickupPointId: "main-campus",
    phone: "",
    address: "",
    paymentMethod: "cod",
    key:
      window.crypto?.randomUUID?.() ||
      `checkout-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    pendingOrder: null,
    busy: false,
    policiesAcknowledged: false,
    fulfillmentBySeller: {},
  };

  function renderCart() {
    const items = CK.getCartItems();
    const content = document.getElementById("cart-content");
    document.getElementById("cart-count").textContent =
      `${items.reduce((sum, item) => sum + item.quantity, 0)} items`;
    if (!items.length) {
      content.innerHTML = emptyState(
        "Your bag is empty.",
        "Find something useful for your campus day, then add it here.",
      );
      if (!checkout.pendingOrder)
        document.getElementById("checkout-section").hidden = true;
      return;
    }
    content.innerHTML = `<div class="cart-layout"><div class="cart-list">${items
      .map(
        (item) => `
      <article class="cart-row"><img src="${html(item.product.image)}" alt="${html(item.product.name)}"><div class="cart-row-copy"><span class="overline">${html(item.product.category)}</span><h3>${html(item.product.name)}</h3><small class="emerald">${item.product.stock} available</small><div class="quantity-control"><button type="button" data-quantity="${html(item.productId)}" data-change="-1" aria-label="Decrease ${html(item.product.name)} quantity">${icon("minus", 14)}</button><span>${item.quantity}</span><button type="button" data-quantity="${html(item.productId)}" data-change="1" aria-label="Increase ${html(item.product.name)} quantity">${icon("plus", 14)}</button></div></div><div class="cart-row-total"><strong>${money(item.product.price * item.quantity)}</strong><button data-remove="${html(item.productId)}" class="icon-button" aria-label="Remove ${html(item.product.name)}">${icon("trash", 16)}</button></div></article>`,
      )
      .join(
        "",
      )}<a class="text-link" href="shop.html">← Keep exploring</a></div><aside class="panel order-summary"><h3>Order summary</h3><div><span>Subtotal</span><strong>${money(CK.subtotal())}</strong></div><div><span>Campus pickup</span><strong class="emerald">Free</strong></div><p class="small muted">Main Campus pickup is free. Home delivery costs ৳60 per seller where offered.</p><div class="summary-total"><span>Total with pickup</span><strong>${money(CK.subtotal())}</strong></div><button class="button button-primary full-width" id="open-checkout">Go to checkout ${icon("arrow", 17)}</button><span class="secure-note">✓ Order totals checked at checkout</span></aside></div>`;
    document.getElementById("open-checkout").addEventListener("click", () => {
      document.getElementById("checkout-section").hidden = false;
      renderCheckout();
      CK.revealSection(document.querySelector(".checkout-heading h2"));
    });
  }

  function checkoutFee() {
    return Object.values(checkout.fulfillmentBySeller).reduce(
      (sum, f) => sum + (f.fulfillment === "delivery" ? 60 : 0),
      0,
    );
  }

  function checkoutSummary() {
    return `<aside class="panel order-summary"><h3>Your items</h3>${CK.getCartItems()
      .map(
        (item) =>
          `<div class="checkout-item"><img src="${html(item.product.image)}" alt=""><span><strong>${html(item.product.name)}</strong><small>Qty ${item.quantity}</small></span><b>${money(item.product.price * item.quantity)}</b></div>`,
      )
      .join(
        "",
      )}<div><span>Subtotal</span><strong>${money(CK.subtotal())}</strong></div><div><span>Delivery fee</span><strong class="emerald">${money(checkoutFee())}</strong></div><div class="summary-total"><span>Total</span><strong>${money(CK.subtotal() + checkoutFee())}</strong></div><span class="secure-note">✓ Final total shown before you order</span></aside>`;
  }

  function renderCheckout() {
    document
      .querySelectorAll("#checkout-steps > span")
      .forEach((step, index) =>
        step.classList.toggle("active", index < checkout.step),
      );
    const content = document.getElementById("checkout-content");
    if (!CK.state.user) {
      content.innerHTML = `<div class="panel checkout-signin"><span class="empty-mark">${icon("user", 30)}</span><h2>Make it yours.</h2><p>Sign in to place your order and track every step.</p><a class="button button-primary" href="login.html?next=cart.html%23checkout-section">Sign in to continue</a>${CK.state.demoMode ? '<button class="button button-outline" id="checkout-demo">Try a sample buyer account →</button><small class="muted">Local sample account · fictional customer data</small>' : ""}</div>`;
      document
        .getElementById("checkout-demo")
        ?.addEventListener("click", async function () {
          this.disabled = true;
          try {
            await CK.signInDemo("buyer");
            window.location.href = "cart.html#checkout-section";
          } catch (error) {
            this.disabled = false;
            notify(error.message, "error");
          }
        });
      return;
    }
    if (CK.state.user.membershipStatus !== "approved") {
      content.innerHTML = `<div class="panel checkout-signin"><h2>Campus membership approval is required.</h2><p>An administrator must confirm your UCSI Bangladesh Campus membership.</p><a href="account.html" class="button button-primary">View membership status</a></div>`;
      return;
    }
    if (CK.state.registration?.emailVerificationRequired !== false && !CK.state.user.emailVerified) {
      content.innerHTML = `<div class="panel checkout-signin"><h2>Verify your university email first.</h2><a href="login.html" class="button button-primary">Email verification</a></div>`;
      return;
    }
    if (!checkout.addressesLoaded) {
      checkout.addressesLoaded = true;
      api("/api/addresses")
        .then((r) => {
          checkout.savedAddresses = r.addresses || [];
          if (checkout.step === 1 && checkout.savedAddresses.length) {
            saveCheckoutFields();
            renderCheckout();
          }
        })
        .catch((error) => notify(error.message, "error"));
    }
    checkout.pickupPointId = "main-campus";
    if (checkout.step === 1) {
      const groups = new Map();
      CK.getCartItems().forEach((item) => {
        const id = item.product.sellerId || "campus-seller";
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(item);
      });
      // A single set of contact details serves the purchase; each seller still
      // has an explicit method and independent delivery fee.
      for (const id of Object.keys(checkout.fulfillmentBySeller))
        if (!groups.has(id)) delete checkout.fulfillmentBySeller[id];
      groups.forEach((items, id) => {
        const supported = supportedMethods(items);
        if (!checkout.fulfillmentBySeller[id] || !supported.includes(checkout.fulfillmentBySeller[id].fulfillment))
          checkout.fulfillmentBySeller[id] = {
            fulfillment: supported[0] || "",
            pickupPointId: "main-campus",
            address: checkout.address,
            phone: checkout.phone || CK.state.user.phone || "",
          };
      });
      checkout.phone = checkout.phone || CK.state.user.phone || "";
      const needsAddress = Object.values(checkout.fulfillmentBySeller).some((item) => item.fulfillment === "delivery");
      content.innerHTML = `<div class="checkout-layout"><form class="panel checkout-form" id="checkout-details"><div class="form-section-title"><span>01</span><div><h3>How would you like to receive your order?</h3><p class="small muted">Choose pickup or delivery for each seller.</p></div></div><div class="checkout-arrangements">${[...groups].map(([id, items]) => {
        const value = checkout.fulfillmentBySeller[id], methods = supportedMethods(items);
        return `<fieldset class="seller-arrangement checkout-seller" data-seller="${html(id)}"><legend>${html(items[0].product.sellerName || "Campus seller")}</legend><p class="small muted">${items.map((item) => html(item.product.name) + " × " + item.quantity).join(" · ")}</p><label class="field">Receive this seller’s items<select name="fulfillment" required aria-label="Receive items from ${html(items[0].product.sellerName || "this seller")}">${methods.map((method) => `<option value="${method}" ${method === value.fulfillment ? "selected" : ""}>${method === "pickup" ? "Main Campus pickup · Free" : "Home delivery · " + money(60)}</option>`).join("")}</select></label><input type="hidden" name="pickupPointId" value="main-campus">${!methods.length ? '<p class="error-message">These items do not share a delivery option. Please order them separately.</p>' : ""}</fieldset>`;
      }).join("")}</div><div class="checkout-location"><span>${icon(needsAddress ? "bag" : "pin", 20)}</span><p>${needsAddress ? "Home delivery is charged at " + money(60) + " for each seller delivering to you." : "Collect free at Main Campus."}<small>${html(CAMPUS_ADDRESS)}</small></p></div><section class="checkout-contact"><h3>Your contact details</h3><label class="field">Phone number<input name="phone" type="tel" autocomplete="tel" required pattern="[+0-9 ()-]{8,20}" value="${html(checkout.phone)}" placeholder="01XXXXXXXXX"><small class="muted">Your sellers use this to arrange collection or delivery.</small></label><div class="checkout-address" ${needsAddress ? "" : "hidden"}>${checkout.savedAddresses?.length ? `<label class="field">Saved delivery address<select data-saved-address="${html([...groups.keys()][0])}"><option value="">Enter a new address</option>${checkout.savedAddresses.map((address) => `<option value="${html(address.id)}" ${checkout.savedAddressId === address.id ? "selected" : ""}>${html(address.label)} · ${html(address.address)}</option>`).join("")}</select></label>` : ""}<label class="field">Home delivery address<textarea name="address" autocomplete="street-address" ${needsAddress ? 'required minlength="10"' : ""} maxlength="400" placeholder="House / flat, road, area and city">${html(checkout.address)}</textarea></label></div></section><button class="button button-primary full-width">Review & choose payment ${icon("arrow", 17)}</button><p class="small muted checkout-next-note">You can review the full price before placing your order.</p></form>${checkoutSummary()}</div>`;
      const form = document.getElementById("checkout-details");
      form.addEventListener("input", saveCheckoutFields);
      form.addEventListener("change", (event) => {
        if (event.target.matches("[data-saved-address]")) {
          checkout.savedAddressId = event.target.value;
          const address = checkout.savedAddresses?.find((item) => item.id === event.target.value);
          if (address) {
            form.querySelector('[name="address"]').value = address.address;
            form.querySelector('[name="phone"]').value = address.phone;
          }
        }
        saveCheckoutFields();
        if (event.target.name === "fulfillment") renderCheckout();
      });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        saveCheckoutFields();
        checkout.step = 2;
        renderCheckout();
        CK.revealSection(document.querySelector("#checkout-content h3"));
      });
    } else if (checkout.step === 2) {
      const sellerGroups = new Map();
      CK.getCartItems().forEach((item) => sellerGroups.set(item.product.sellerId || "campus-seller", item.product.sellerName || "Campus seller"));
      const allPickup = Object.values(checkout.fulfillmentBySeller).every((item) => item.fulfillment === "pickup");
      content.innerHTML = `<div class="checkout-layout"><div class="panel checkout-form"><div class="form-section-title"><span>02</span><div><h3>Review your order</h3><p class="small muted">Check your details and choose a payment option.</p></div></div><div class="delivery-review">${icon("user", 21)}<div><strong>${html(CK.state.user.name)}</strong><small>${html(checkout.phone)}</small></div><button type="button" class="text-link" id="edit-checkout" ${checkout.pendingOrder ? "disabled" : ""}>Edit details</button></div><div class="checkout-review-methods">${Object.entries(checkout.fulfillmentBySeller).map(([id, value]) => `<div><span>${icon(value.fulfillment === "delivery" ? "bag" : "pin", 20)}</span><div><strong>${html(sellerGroups.get(id) || "Campus seller")}</strong><p>${html(fulfillmentName(value.fulfillment))} · ${value.fulfillment === "delivery" ? money(60) : "Free"}</p><small>${html(value.fulfillment === "delivery" ? value.address : CAMPUS_ADDRESS)}</small></div></div>`).join("")}</div><h4>Payment method</h4><div class="payment-options">${[
        { id: "cod", name: allPickup ? "Pay at Main Campus" : "Pay on collection / delivery", text: "Pay cash when you receive your items" },
        { id: "bkash", name: "bKash", text: "Connect a demo wallet" },
        { id: "nagad", name: "Nagad", text: "Connect a demo wallet" },
        { id: "card", name: "Card payment", text: "Use a supplied test card" },
      ].filter((payment) => payment.id === "cod" || CK.state.demoMode)
        .map(
          (payment) =>
            `<label class="payment-option ${checkout.paymentMethod === payment.id ? "selected" : ""}"><input type="radio" name="payment" value="${payment.id}" ${checkout.paymentMethod === payment.id ? "checked" : ""} ${checkout.pendingOrder ? "disabled" : ""}><span class="payment-symbol ${payment.id}">${paymentDemo.mark(payment.id)}</span><span><strong>${payment.name}</strong><small>${payment.text}</small></span><i></i></label>`,
        )
        .join(
          "",
        )}</div><div class="info-note">${icon("shield", 20)}<p>${CK.state.demoMode ? "Use the supplied test details for digital payments. No money is charged." : "Pay cash directly at the agreed collection or delivery."}</p></div><label class="check-label policy-ack"><input type="checkbox" id="policy-ack" ${checkout.policiesAcknowledged ? "checked" : ""}> <span>I agree to the <a class="text-link" href="policy.html" target="_blank" rel="noopener">marketplace terms and refund, return and cancellation policy</a>.</span></label><p id="checkout-error" class="error-message" role="alert" hidden></p><button class="button button-primary full-width" id="place-order">${checkoutAction()}</button>${checkout.pendingOrder ? `<a class="text-link pending-order-link" href="orders.html?id=${encodeURIComponent(checkout.pendingOrder.id)}">Your order is saved. View it here →</a>` : ""}</div>${checkoutSummary()}</div>`;
      document
        .getElementById("policy-ack")
        .addEventListener("change", (event) => {
          checkout.policiesAcknowledged = event.target.checked;
        });
      document.getElementById("edit-checkout").addEventListener("click", () => {
        checkout.step = 1;
        renderCheckout();
        CK.revealSection(document.querySelector("#checkout-content h3"));
      });
      document.querySelectorAll('[name="payment"]').forEach((input) =>
        input.addEventListener("change", () => {
          checkout.paymentMethod = input.value;
          input.closest(".payment-options").querySelector(".selected")?.classList.remove("selected");
          input.closest(".payment-option").classList.add("selected");
          document.getElementById("place-order").textContent = checkoutAction();
        }),
      );
      document
        .getElementById("place-order")
        .addEventListener("click", placeOrder);
    }
  }

  function saveCheckoutFields() {
    const form = document.getElementById("checkout-details");
    if (!form) return;
    checkout.phone = form.querySelector('[name="phone"]')?.value || "";
    checkout.address = form.querySelector('[name="address"]')?.value || "";
    form.querySelectorAll("[data-seller]").forEach((fieldset) => {
      checkout.fulfillmentBySeller[fieldset.dataset.seller] = {
        fulfillment: fieldset.querySelector('[name="fulfillment"]').value,
        pickupPointId: "main-campus",
        phone: checkout.phone,
        address: checkout.address,
      };
    });
    const first = Object.values(checkout.fulfillmentBySeller)[0] || {};
    checkout.pickupPointId = "main-campus";
    checkout.fulfillment = first.fulfillment || "pickup";
  }

  async function placeOrder() {
    if (checkout.busy) return;
    checkout.busy = true;
    const button = document.getElementById("place-order");
    try {
      if (!checkout.policiesAcknowledged)
        throw new Error(
          "Please review and acknowledge the marketplace policies before ordering.",
        );
      if (checkout.paymentMethod !== "cod") {
        const approved = await paymentDemo.open(checkout.paymentMethod, orderTotal(), button);
        if (!approved) return;
      }
      button.disabled = true;
      button.textContent = "Placing your order…";
      let order = checkout.pendingOrder;
      if (!order) {
        const result = await api("/api/orders", {
          method: "POST",
          body: {
            items: CK.getCartItems().map((item) => ({
              productId: item.productId,
              quantity: item.quantity,
            })),
            fulfillment: checkout.fulfillment,
            pickupPointId:
              checkout.fulfillment === "pickup"
                ? checkout.pickupPointId
                : undefined,
            address:
              checkout.fulfillment === "delivery"
                ? checkout.address
                : undefined,
            phone: checkout.phone,
            paymentMethod: checkout.paymentMethod,
            idempotencyKey: checkout.key,
            policiesAcknowledged: true,
            fulfillmentBySeller: checkout.fulfillmentBySeller,
          },
        });
        order = result.order || result;
        checkout.pendingOrder = order;
      }
      if (checkout.paymentMethod !== "cod" && order.paymentStatus !== "Paid") {
        const result = await api(
          `/api/orders/${encodeURIComponent(order.id)}/pay`,
          { method: "POST", body: { scenario: "success" } },
        );
        order = result.order || result;
        checkout.pendingOrder = order;
      }
      // Order creation clears the server cart; clear the current page as well.
      CK.state.cart = [];
      CK.saveGuestCart([]);
      document.dispatchEvent(new CustomEvent("cartchange"));
      checkout.step = 3;
      document
        .querySelectorAll("#checkout-steps > span")
        .forEach((step) => step.classList.add("active"));
      document.getElementById("checkout-content").innerHTML =
        `<div class="panel confirmation"><span class="success-circle">${icon("check", 38)}</span><span class="overline">ORDER CONFIRMED</span><h2>You’re all set, ${html(CK.state.user.name.split(" ")[0])}.</h2><p>Order <strong>#${html(order.id.slice(-8).toUpperCase())}</strong> has been placed.</p>${!order.sellerOrders?.length && order.pickupCode ? `<div class="pickup-code"><span>Your campus pickup code</span><strong>${html(order.pickupCode)}</strong><small>Show this when your order is ready to collect.</small></div>` : ""}<div class="suborder-list">${(order.sellerOrders || []).map((s) => `<div class="suborder"><strong>${html(s.sellerName)}</strong><p>${html(fulfillmentName(s.fulfillment))} · ${money(s.total)}${s.pickupCode ? "<br>Collection code: <strong>" + html(s.pickupCode) + "</strong>" : ""}</p></div>`).join("")}</div><p class="muted">${checkout.paymentMethod === "cod" ? "Pay when you collect or receive your order." : "Simulated payment completed. No money was charged."}</p><div class="hero-actions"><a class="button button-primary" href="orders.html?id=${encodeURIComponent(order.id)}">Track your order ${icon("arrow", 17)}</a><a class="button button-outline" href="shop.html">Keep exploring</a></div></div>`;
      CK.revealSection(document.querySelector(".confirmation h2"));
      notify("Your order is placed.");
    } catch (error) {
      renderCheckout();
      const errorBox = document.getElementById("checkout-error");
      errorBox.textContent = checkout.pendingOrder
        ? "Your order is saved. Retry payment or open your order. " +
          error.message
        : error.message;
      errorBox.hidden = false;
      CK.revealSection(errorBox);
    } finally {
      checkout.busy = false;
    }
  }

  function initializeCart() {
    renderCart();
    document.addEventListener("cartchange", renderCart);
    if (
      window.location.hash === "#checkout-section" &&
      CK.getCartItems().length
    ) {
      document.getElementById("checkout-section").hidden = false;
      renderCheckout();
      CK.revealSection(document.querySelector(".checkout-heading h2"));
    }
  }

  // Poll only a visible, idle order page; never replace an inquiry/return draft.
  let ordersLoading = false;
  function pauseOrderRefresh() {
    return (
      document.hidden ||
      !!document.querySelector(
        "dialog[open], #buyer-requests form[data-dirty]",
      ) ||
      !!document.activeElement?.matches("input, textarea, select")
    );
  }
  async function loadOrders(options = {}) {
    const background = options?.background === true;
    if (ordersLoading || (background && pauseOrderRefresh())) return;
    ordersLoading = true;
    const content = document.getElementById("orders-content");
    if (!CK.state.user) {
      content.innerHTML = emptyState(
        "Your orders, all in one place.",
        "Sign in to see your purchases, collection codes and delivery updates.",
        "login.html?next=orders.html",
        "Sign in",
      );
      ordersLoading = false;
      return;
    }
    try {
      const orderId = params.get("id");
      const result = await api(
        orderId ? "/api/orders/" + encodeURIComponent(orderId) : "/api/orders",
      );
      const orders = orderId ? [result.order || result] : result.orders || [];
      if (background && pauseOrderRefresh()) return;
      if (!orders.length) {
        content.innerHTML = emptyState(
          "No orders yet.",
          "Orders you place will appear here, with tracking and pickup details.",
        );
        return;
      }
      content.innerHTML = orders.map(renderOrder).join("");
      if (orderId && options?.initial) CK.revealSection(content.querySelector(".order-card h3"));
      document.dispatchEvent(
        new CustomEvent("ordersloaded", { detail: orders }),
      );
    } catch (error) {
      if (!background)
        content.innerHTML = `<div class="panel"><h2>We couldn’t load these orders.</h2><p class="muted">${html(error.message)}</p></div>`;
    } finally {
      ordersLoading = false;
    }
  }

  function renderOrder(order) {
    const steps =
      order.fulfillment === "delivery"
        ? ["Pending", "Confirmed", "Processing", "Completed"]
        : [
            "Pending",
            "Confirmed",
            "Processing",
            "Ready for Pickup",
            "Completed",
          ];
    const currentStep = steps.indexOf(order.status);
    const collection = orderFulfillmentDetails(order);
    return `<article class="panel order-card" data-order-card="${html(order.id)}"><div class="order-card-top"><div><span class="overline">ORDER #${html(order.id.slice(-8).toUpperCase())}${order.isSample ? " · SAMPLE DATA" : ""}</span><h3>${new Date(order.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</h3></div><span class="status status-${html(order.status.toLowerCase().replaceAll(" ", "-"))}">${html(order.status)}</span></div><div class="order-item-list">${order.items.map((item) => `<div><img src="${html(item.image)}" alt=""><span><strong>${html(item.name)}</strong><small>Qty ${item.quantity} · ${money(item.price)}</small></span><b>${money(item.price * item.quantity)}</b></div>`).join("")}</div><div class="order-timeline">${steps.map((step, index) => `<div class="${order.status !== "Cancelled" && currentStep >= index ? "done" : ""}"><span>${currentStep > index ? "✓" : index + 1}</span><small>${html(step)}</small></div>`).join("")}</div><div class="order-details"><div>${icon("pin", 18)}<span><strong>${html(collection.label)}</strong><small>${html(collection.location)}${collection.hours ? "<br>" + html(collection.hours) : ""}</small></span></div><div>${icon("shield", 18)}<span><strong>${html(order.paymentMethod === "cod" ? "Pay on collection / delivery" : (paymentDemo?.label(order.paymentMethod) || order.paymentMethod) + " · simulated")}</strong><small>Payment ${html(order.paymentStatus.toLowerCase())}</small></span></div>${!order.sellerOrders?.length && order.fulfillment === "pickup" && order.pickupCode ? `<div class="order-code"><small>Pickup code</small><strong>${html(order.pickupCode)}</strong></div>` : ""}</div><div class="suborder-list">${(order.sellerOrders || order.suborders || []).map((sub) => { const saved = orderFulfillmentDetails(sub); return `<div class="suborder"><strong>${html(sub.sellerName || "Campus seller")}</strong><span class="tag">${html(sub.status)}</span><p class="small muted">${html(saved.label)} · ${money(sub.total || sub.subtotal)}${sub.pickupCode ? `<br>Collection code: <strong>${html(sub.pickupCode)}</strong>` : ""}<br>${html(saved.location)}${saved.hours ? "<br>" + html(saved.hours) : ""}</p></div>`; }).join("")}</div><p class="small"><a href="policy.html" class="text-link">Refund, return & cancellation policy</a></p><div class="order-card-bottom"><span>${order.payableTotal !== undefined && order.payableTotal !== order.total ? `Original invoice <del>${money(order.total)}</del><br>Payable after cancellation <strong>${money(order.payableTotal)}</strong>` : `Total <strong>${money(order.total)}</strong>`}</span><div>${CK.state.demoMode && order.status === "Pending" && order.paymentMethod !== "cod" && order.paymentStatus !== "Paid" ? `<button class="button button-outline" data-pay-order="${html(order.id)}" data-pay-method="${html(order.paymentMethod)}" data-pay-total="${Number(order.total)}">Complete simulated payment</button>` : ""}${!params.get("id") ? `<a class="text-link" href="orders.html?id=${encodeURIComponent(order.id)}">View order →</a>` : '<a class="text-link" href="orders.html">All orders →</a>'}</div></div></article>`;
  }

  function initializeOrders() {
    if (CK.state.user) {
      document.getElementById("account-summary").innerHTML =
        `<div class="account-summary panel"><span class="account-avatar">${html(CK.state.user.name[0])}</span><div><strong>${html(CK.state.user.name)}</strong><small>${html(CK.state.user.email)}</small></div><span class="tag">${html(CK.state.user.role === "admin" ? "Administrator" : CK.state.user.sellerStatus === "approved" ? "Buyer + seller" : "Buyer")}</span><a class="button button-outline" href="account.html">Manage account</a><button class="button button-outline" id="sign-out">Sign out</button></div>`;
      document
        .getElementById("sign-out")
        .addEventListener("click", async () => {
          try {
            await api("/api/auth/logout", { method: "POST" });
            window.location.href = "login.html";
          } catch (error) {
            notify(error.message, "error");
          }
        });
    }
    document
      .getElementById("refresh-orders")
      .addEventListener("click", loadOrders);
    loadOrders({ initial: true });
    if (CK.state.user?.membershipStatus === "approved") {
      const timer = setInterval(() => loadOrders({ background: true }), 15000);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) loadOrders({ background: true });
      });
      document.addEventListener("input", (event) => {
        const form = event.target.closest("#buyer-requests form");
        if (form) form.dataset.dirty = "true";
      });
      window.addEventListener("pagehide", () => clearInterval(timer), {
        once: true,
      });
    }
  }

  /* Delegated clicks keep dynamically rendered product/cart buttons working. */
  document.addEventListener("click", async (event) => {
    const add = event.target.closest("[data-add]");
    const save = event.target.closest("[data-save]");
    const product = event.target.closest("[data-product]");
    const remove = event.target.closest("[data-remove]");
    const quantity = event.target.closest("[data-quantity]");
    const pay = event.target.closest("[data-pay-order]");
    try {
      if (add) await CK.addToCart(add.dataset.add);
      if (save) {
        await CK.toggleWishlist(save.dataset.save);
        if (save.hasAttribute("data-detail-save")) {
          const saved = CK.state.wishlist.includes(save.dataset.save);
          save.setAttribute("aria-pressed", String(saved));
          save.querySelector("span").textContent = saved ? "Saved" : "Save item";
        }
      }
      if (product) await showProduct(product.dataset.product);
      if (remove) await CK.setCart((items) => items.filter((item) => item.productId !== remove.dataset.remove));
      if (quantity) await CK.changeCartQuantity(quantity.dataset.quantity, Number(quantity.dataset.change));
      if (pay) {
        const approved = await paymentDemo.open(pay.dataset.payMethod, Number(pay.dataset.payTotal), pay);
        if (!approved) return;
        pay.disabled = true;
        await api(
          `/api/orders/${encodeURIComponent(pay.dataset.payOrder)}/pay`,
          { method: "POST", body: { scenario: "success" } },
        );
        notify("Simulated payment completed. No money was charged.");
        await loadOrders();
      }
    } catch (error) {
      notify(error.message, "error");
      if (pay) pay.disabled = false;
    }
  });
  const dialog = document.getElementById("product-dialog");
  document
    .querySelector("[data-close-dialog]")
    ?.addEventListener("click", () => dialog.close());
  dialog?.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });

  CK.ready
    .then(() => {
      if (page === "shop") initializeShop();
      if (page === "product") {
        if (params.get("id")) return showProduct(params.get("id"));
        document.getElementById("product-details").innerHTML = emptyState(
          "Choose a listing", "Browse the marketplace to see available products.",
        );
      }
      if (page === "cart") initializeCart();
      if (page === "orders") initializeOrders();
    })
    .catch(showPageError);
})();
