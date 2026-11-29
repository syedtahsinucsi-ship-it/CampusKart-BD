/* Shared helpers used by the buyer pages and seller dashboard. */
(function () {
  "use strict";

  const state = {
    products: [],
    categories: [],
    pickupPoints: [],
    user: null,
    cart: [],
    wishlist: [],
    demoMode: false,
  };

  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: "same-origin",
      ...options,
      headers: { "Content-Type": "application/json", ...options.headers },
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    let data = {};
    try {
      data = await response.json();
    } catch {
      if (response.ok)
        throw new Error("The server returned an unexpected response.");
    }
    if (!response.ok) {
      const message =
        typeof data.error === "string" ? data.error : data.error?.message;
      throw new Error(message || data.message || "Please try again.");
    }
    return data.data ?? data;
  }

  function money(amount) {
    return "৳" + Number(amount || 0).toLocaleString("en-BD");
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, function (character) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      }[character];
    });
  }

  function icon(name, size = 20) {
    const paths = {
      grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
      list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.1M3 12h.1M3 19h.1"/>',
      link: '<path d="M10 13a4 4 0 0 0 6 1l4-4a4 4 0 0 0-6-6l-2 2m2 5a4 4 0 0 0-6-1l-4 4a4 4 0 0 0 6 6l2-2"/>',
      home: '<path d="m3 10 9-7 9 7v10H3zM10 20v-6h4v6"/>',
      chevron: '<path d="m6 9 6 6 6-6"/>',
      bag: '<path d="M6 7h12l2 14H4L6 7Z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/>',
      search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
      heart:
        '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',
      user: '<circle cx="12" cy="8" r="4"/><path d="M5 22v-2a7 7 0 0 1 14 0v2"/>',
      arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
      diagonal: '<path d="M6 18 18 6M6 6h12v12"/>',
      pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
      shield:
        '<path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6l8-4Z"/><path d="m8 12 3 3 5-6"/>',
      box: '<path d="m12 2 9 5v10l-9 5-9-5V7l9-5Z"/><path d="m3 7 9 5 9-5M12 12v10M7.5 4.5l9 5"/>',
      book: '<path d="M12 5c-3-3-7-3-10-2v16c3-1 7-1 10 2 3-3 7-3 10-2V3c-3-1-7-1-10 2Zm0 0v16"/>',
      gift: '<path d="M3 8h18v5H3zM5 13v9h14v-9M12 8v14"/><path d="M12 8H7a3 3 0 1 1 3-3l2 3Zm0 0h5a3 3 0 1 0-3-3l-2 3Z"/>',
      headphones:
        '<path d="M3 14v-3a9 9 0 0 1 18 0v3M3 12h4v9H3zM17 12h4v9h-4z"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      minus: '<path d="M5 12h14"/>',
      close: '<path d="m6 6 12 12M6 18 18 6"/>',
      check: '<path d="m5 12 4 4L19 6"/>',
      menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
      trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      truck:
        '<path d="M1 3h13v14H1zM14 8h4l4 5v4h-8"/><circle cx="5" cy="18" r="3"/><circle cx="18" cy="18" r="3"/>',
      logout: '<path d="M9 4H4v16h5M10 12h11m-4-4 4 4-4 4"/>',
    };
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.box}</svg>`;
  }

  function notify(message, type = "success", bagAction = false) {
    let container = document.getElementById("notifications");
    if (!container) {
      container = document.createElement("div");
      container.id = "notifications";
      container.setAttribute("aria-live", "polite");
      document.body.appendChild(container);
    }
    const notice = document.createElement("div");
    notice.className = "notification " + (type === "error" ? "error" : "");
    notice.textContent = message;
    notice.setAttribute("role", type === "error" ? "alert" : "status");
    if (bagAction) {
      const link = document.createElement("a");
      link.href = "/cart.html";
      link.dataset.previewBag = "";
      link.textContent = "View bag";
      notice.append(link);
    }
    if (type !== "error") container.querySelectorAll(".notification:not(.error)").forEach((previous) => previous.remove());
    container.appendChild(notice);
    while (container.children.length > 3) container.firstElementChild.remove();
    setTimeout(() => notice.remove(), type === "error" ? 6500 : 4000);
  }

  function readGuestCart() {
    try {
      const saved = JSON.parse(
        localStorage.getItem("campuskart-guest-cart") || "[]",
      );
      return Array.isArray(saved)
        ? saved.filter(
            (item) =>
              typeof item.productId === "string" &&
              Number.isInteger(item.quantity) &&
              item.quantity > 0,
          )
        : [];
    } catch {
      return [];
    }
  }

  function saveGuestCart(items) {
    try {
      localStorage.setItem("campuskart-guest-cart", JSON.stringify(items));
    } catch {
      // The page still works if a private browser disables local storage.
    }
  }

  function getCartItems() {
    return state.cart
      .map((item) => ({
        ...item,
        product: state.products.find(
          (product) => product.id === item.productId,
        ),
      }))
      .filter((item) => item.product);
  }

  function subtotal() {
    return getCartItems().reduce(
      (sum, item) => sum + item.product.price * item.quantity,
      0,
    );
  }

  let pendingCartSave = Promise.resolve();

  function setCart(next) {
    const save = pendingCartSave.then(async () => {
      const items = typeof next === "function" ? next(state.cart) : next;
      if (state.user) await api("/api/cart", { method: "PUT", body: { items } });
      else saveGuestCart(items);
      state.cart = items;
      document.dispatchEvent(new CustomEvent("cartchange"));
    });
    pendingCartSave = save.catch(() => {});
    return save;
  }

  function changeCartQuantity(productId, delta) {
    return setCart((items) => {
      const product = state.products.find((item) => item.id === productId);
      if (!product) throw new Error("This listing is unavailable.");
      const current = items.find((item) => item.productId === productId);
      const quantity = (current?.quantity || 0) + delta;
      if (quantity > product.stock) throw new Error("That quantity is not in stock.");
      const rest = items.filter((item) => item.productId !== productId);
      if (quantity <= 0) return rest;
      return current
        ? items.map((item) => item === current ? { ...item, quantity } : item)
        : [...rest, { productId, quantity }];
    });
  }

  async function addToCart(productId, quantity = 1) {
    if (!Number.isInteger(quantity) || quantity < 1) throw new Error("Choose a valid quantity.");
    await changeCartQuantity(productId, quantity);
    const product = state.products.find((item) => item.id === productId);
    notify(product.name + " added to your bag", "success", true);
  }

  async function toggleWishlist(productId) {
    if (!state.user) {
      notify("Please sign in to save your favourites.", "error");
      return;
    }
    await api("/api/wishlist", { method: "POST", body: { productId } });
    state.wishlist = state.wishlist.includes(productId)
      ? state.wishlist.filter((id) => id !== productId)
      : [...state.wishlist, productId];
    document.dispatchEvent(new CustomEvent("wishlistchange"));
  }

  async function mergeGuestCart() {
    const guest = readGuestCart();
    if (!guest.length) return;
    const saved = await api("/api/cart");
    const quantities = new Map(
      (saved.items || []).map((item) => [item.productId, item.quantity]),
    );
    let adjusted = false;
    for (const item of guest) {
      const product = state.products.find(
        (product) => product.id === item.productId,
      );
      if (!product || product.stock < 1) {
        adjusted = true;
        continue;
      }
      const requested = (quantities.get(item.productId) || 0) + item.quantity;
      quantities.set(item.productId, Math.min(requested, product.stock));
      if (requested > product.stock) adjusted = true;
    }
    const items = Array.from(quantities, ([productId, quantity]) => ({
      productId,
      quantity,
    }));
    await api("/api/cart", { method: "PUT", body: { items } });
    saveGuestCart([]);
    if (adjusted) notify("Your bag was adjusted to the available stock.");
  }

  async function signInDemo(role) {
    const shouldMergeGuest = !state.user && role === "buyer";
    const result = await api("/api/auth/demo", {
      method: "POST",
      body: { role },
    });
    state.user = result.user;
    if (shouldMergeGuest) await mergeGuestCart();
    return result.user;
  }

  function brand() {
    return '<a class="logo" href="/index.html" aria-label="CampusKart BD home"><img src="/images/campuskart-scene-mark.svg" alt="" width="42" height="42"><span class="logo-wordmark">Campus<span>Kart</span><small>BD</small></span></a>';
  }

  function bindSearchDialog(header) {
    const search = header.querySelector(".scene-search-trigger");
    const dialog = header.querySelector(".scene-search");
    const drawerForm = dialog.querySelector("form");
    search.addEventListener("click", () => {
      if (typeof dialog.showModal !== "function") {
        location.assign(drawerForm.action);
        return;
      }
      dialog.showModal();
      drawerForm.querySelector("input").focus();
    });
    dialog.querySelector("header button").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => search.focus());
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  }

  function renderHeader() {
    const header = document.getElementById("site-header");
    if (!header) return;
    const user = state.user;
    const current = location.pathname.split("/").pop() || "index.html";
    const active = (file) => current === file ? ' aria-current="page"' : "";
    const isAdmin = user?.role === "admin";
    const isSeller = user?.sellerStatus === "approved";
    const workspace = isAdmin ? "/admin.html" : "/seller.html";
    const workspaceLabel = isAdmin ? "Manage marketplace" : isSeller ? "Seller dashboard" : "Sell an item";
    const main = document.querySelector("main");
    if (main && !main.id) main.id = "main-content";

    header.innerHTML = `
      <a class="skip-link" href="#${escapeHtml(main?.id || "main-content")}">Skip to content</a>
      <div class="container header-inner">
        <nav class="scene-nav-links" aria-label="Main navigation">
          <button type="button" class="icon-button mobile-menu-button" id="mobile-menu-button" aria-label="Open navigation menu" aria-controls="mobile-nav" aria-expanded="false">${icon("menu", 22)}</button>
          <a href="/shop.html"${active("shop.html")}>Browse</a>
          <a href="${workspace}"${active(isAdmin ? "admin.html" : "seller.html")}>${workspaceLabel}</a>
          <a href="/contact.html"${active("contact.html")}>Help</a>
        </nav>
        ${brand()}
        <div class="header-actions">
          <button type="button" class="icon-button scene-search-trigger" aria-label="Search listings" aria-haspopup="dialog">${icon("search", 21)}</button>
          <a class="icon-button cart-icon" href="/cart.html" aria-label="Shopping bag, 0 items"${active("cart.html")}>${icon("bag", 22)}<span id="header-cart-count" hidden></span></a>
          ${user ? `<details class="header-account-menu">
            <summary class="header-account" aria-label="Account menu"><span class="account-avatar">${escapeHtml((user.name || "U").slice(0, 1).toUpperCase())}</span><span class="account-name">${escapeHtml(user.name?.split(" ")[0] || "Account")}</span>${icon("chevron", 15)}</summary>
            <div class="account-menu-links">
              <p><strong>${escapeHtml(user.name || "Your account")}</strong><small>${isAdmin ? "Administrator" : isSeller ? "Buyer and seller" : "Buyer"}</small></p>
              <a href="/orders.html">My orders</a>
              <a href="/shop.html?view=wishlist">Saved favourites</a>
              <a href="/account.html#account-updates">Notifications</a>
              ${isSeller || isAdmin ? `<a href="${workspace}">${workspaceLabel}</a>` : ""}
              <a href="/account.html">Account settings</a>
              <button type="button" id="header-sign-out">Sign out</button>
            </div>
          </details>` : `<a class="header-account" href="/login.html" aria-label="Sign in"${active("login.html")}>${icon("user", 20)}<span class="account-name">Sign in</span></a>`}
        </div>
      </div>
      <nav class="mobile-nav" id="mobile-nav" aria-label="More navigation" hidden>
        <a href="/shop.html">Browse marketplace</a>
        <a href="/shop.html#categories">Shop by category</a>
        <a href="${workspace}">${workspaceLabel}</a>
        <a href="/contact.html">Contact &amp; help</a>
        <a href="/shop.html?view=wishlist">Saved favourites</a>
      </nav>
      <dialog class="scene-search" aria-labelledby="scene-search-title">
        <header><h2 id="scene-search-title">Search the marketplace</h2><button type="button" class="icon-button" aria-label="Close search">${icon("close", 20)}</button></header>
        <form class="scene-search-form" action="/shop.html" method="get" role="search" data-market-search>
          ${icon("search", 19)}<input name="q" type="search" maxlength="100" placeholder="Search listings" aria-label="Search listings">
          <button type="submit" aria-label="Submit search results">Search</button>
        </form>
      </dialog>`;

    bindSearchDialog(header);
    const mobileToggle = header.querySelector("#mobile-menu-button");
    const mobileMenu = header.querySelector("#mobile-nav");
    const accountMenu = header.querySelector(".header-account-menu");
    const setMobileMenu = (open) => {
      mobileMenu.hidden = !open;
      mobileToggle.setAttribute("aria-expanded", String(open));
      mobileToggle.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
      if (open && accountMenu) accountMenu.open = false;
    };
    mobileToggle.addEventListener("click", () => setMobileMenu(mobileMenu.hidden));
    mobileMenu.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => setMobileMenu(false)));
    accountMenu?.addEventListener("toggle", () => { if (accountMenu.open) setMobileMenu(false); });
    header.onkeydown = (event) => {
      if (event.key !== "Escape") return;
      if (accountMenu?.open) {
        accountMenu.open = false;
        accountMenu.querySelector("summary").focus();
      } else if (!mobileMenu.hidden) {
        setMobileMenu(false);
        mobileToggle.focus();
      }
    };
    header.querySelector("#header-sign-out")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await api("/api/auth/logout", { method: "POST" });
        location.assign("/login.html");
      } catch (error) {
        notify(error.message, "error");
        button.disabled = false;
      }
    });

    let bottom = document.getElementById("mobile-bottom-nav");
    if (!bottom) {
      bottom = document.createElement("nav");
      bottom.id = "mobile-bottom-nav";
      bottom.setAttribute("aria-label", "Mobile shortcuts");
      document.body.appendChild(bottom);
    }
    const shortcuts = [
      ["/index.html", "index.html", "home", "Home"],
      ["/shop.html", "shop.html", "search", "Browse"],
      [workspace, isAdmin ? "admin.html" : "seller.html", "plus", isAdmin ? "Manage" : "Sell"],
      ["/cart.html", "cart.html", "bag", "Bag"],
      [user ? "/account.html" : "/login.html", user ? "account.html" : "login.html", "user", "Account"],
    ];
    bottom.innerHTML = shortcuts.map(([url, file, image, label]) => `<a href="${url}"${active(file)}>${icon(image, 20)}<span>${label}</span></a>`).join("");
    updateCartBadge();
  }

  function updateCartBadge() {
    const count = state.cart.reduce((sum, item) => sum + item.quantity, 0);
    const badge = document.getElementById("header-cart-count");
    if (badge) {
      badge.hidden = count === 0;
      badge.textContent = count;
      badge.closest("a").setAttribute("aria-label", `Shopping bag, ${count} ${count === 1 ? "item" : "items"}`);
    }
    const shortcut = document.querySelector('#mobile-bottom-nav a[href="/cart.html"] span');
    if (shortcut) shortcut.textContent = count ? `Bag (${count})` : "Bag";
  }

  function renderFooter() {
    const footer = document.getElementById("site-footer");
    if (!footer) return;
    footer.innerHTML = `
      <div class="container">
        <div class="footer-grid">
          <div class="footer-brand">
            ${brand()}
            <p>A marketplace for UCSI Bangladesh Campus students and staff.</p>
          </div>
          <div><h3>Marketplace</h3>
            <a href="/shop.html">Browse listings</a>
            <a href="/shop.html#categories">Shop by category</a>
            <a href="/seller.html">Sell on CampusKart</a>
          </div>
          <div><h3>Customer care</h3>
            <a href="/contact.html">Help centre</a>
            <a href="/contact.html#pickup">Pickup &amp; delivery</a>
            <a href="/policy.html">Returns &amp; refunds</a>
            <a href="/policy.html#payments">Payment information</a>
          </div>
          <div><h3>CampusKart BD</h3>
            <a href="/about.html">About CampusKart</a>
            <a href="/policy.html#membership">Marketplace policy</a>
            <a href="/policy.html#privacy">Privacy &amp; account data</a>
            <a href="/photo-credits.html">Photo credits</a>
            <address class="footer-address">UCSI Bangladesh Campus<br>26 Kamal Ataturk Avenue<br>Dhaka 1213, Bangladesh</address>
          </div>
        </div>
        <div class="footer-bottom"><span>© ${new Date().getFullYear()} CampusKart BD</span><span>Independent academic marketplace prototype</span></div>
      </div>`;
  }

  function productCard(product) {
    const saved = state.wishlist.includes(product.id),
      condition = String(product.condition || "See description").replaceAll("_", " "),
      rating = Number(product.rating || 0);
    const name = escapeHtml(product.name);
    const id = escapeHtml(product.id);
    const url = `product.html?id=${encodeURIComponent(product.id)}`;
    return `<article class="product-card" data-category="${escapeHtml(product.category)}">
      <div class="product-image">
        <a class="product-image-link" href="${url}" aria-label="View ${name}"><img src="${escapeHtml(product.image)}" alt="" loading="lazy"></a>
        <span class="product-badge">${escapeHtml(condition)}</span>
        <button class="save-button ${saved ? "saved" : ""}" type="button" data-save="${id}" aria-label="Save ${name}" aria-pressed="${saved}">${icon("heart", 18)}</button>
        ${document.body.dataset.page === "shop" ? `<button type="button" class="quick-view-label" data-product="${id}" aria-label="Quick view ${name}">Quick view</button>` : ""}
      </div>
      <div class="product-copy">
        <div class="product-meta"><span>${escapeHtml(product.category)}</span><span class="rating">${rating > 0 ? "★ " + rating.toFixed(1) : ""}</span></div>
        <a class="product-name" href="${url}">${name}</a>
        <p class="small muted product-seller">${escapeHtml(product.sellerName || "Campus seller")}</p>
        <div class="product-bottom">
          <div><strong>${money(product.price)}</strong>${product.originalPrice > product.price ? `<del>${money(product.originalPrice)}</del>` : ""}</div>
          <button class="add-button" data-add="${id}" ${product.stock < 1 ? "disabled" : ""} aria-label="Add ${name} to bag">${product.stock < 1 ? "Sold out" : icon("plus", 15) + " Add"}</button>
        </div>
      </div>
    </article>`;
  }

  async function initialize() {
    renderHeader();
    renderFooter();
    try {
      const data = await api("/api/bootstrap");
      Object.assign(state, data);
      if (
        state.user && (state.registration?.emailVerificationRequired === false || state.user.emailVerified) &&
        state.user.accountStatus === "active" &&
        state.user.membershipStatus === "approved"
      ) {
        const [cart, wishlist] = await Promise.all([
          api("/api/cart"),
          api("/api/wishlist"),
        ]);
        state.cart = cart.items || [];
        state.wishlist = (wishlist.products || []).map((product) => product.id);
      } else state.cart = readGuestCart();
      renderHeader();
      return state;
    } catch (error) {
      notify(error.message, "error");
      throw error;
    }
  }

  document.addEventListener("cartchange", updateCartBadge);
  document.addEventListener("click", (event) => {
    const menu = document.querySelector(".header-account-menu[open]");
    if (menu && !menu.contains(event.target)) menu.open = false;
  });
  function revealSection(element) {
    if (!element) return;
    element.tabIndex = -1;
    element.focus({ preventScroll: true });
    element.scrollIntoView({
      block: "start",
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }

  window.CampusKart = {
    state,
    api,
    money,
    escapeHtml,
    icon,
    notify,
    getCartItems,
    subtotal,
    setCart,
    addToCart,
    changeCartQuantity,
    toggleWishlist,
    signInDemo,
    mergeGuestCart,
    productCard,
    revealSection,
    readGuestCart,
    saveGuestCart,
  };
  window.CampusKart.ready = initialize();
})();
