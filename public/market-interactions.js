/* Progressive enhancement for live suggestions and the shared bag preview. */
(function () {
  "use strict";

  const CK = window.CampusKart;
  const { escapeHtml: html, icon, money } = CK;

  function connectSearch(form, index) {
    const input = form.querySelector('input[name="q"]');
    const list = document.createElement("ul");
    list.id = `search-suggestions-${index}`;
    list.className = "search-suggestions";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Search suggestions");
    list.hidden = true;
    form.append(list);
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-controls", list.id);
    input.autocomplete = "off";
    let matches = [];
    let active = -1;

    function select(index) {
      active = index;
      Array.from(list.children).forEach((item, itemIndex) => {
        item.setAttribute("aria-selected", String(itemIndex === index));
      });
      if (index < 0) input.removeAttribute("aria-activedescendant");
      else {
        input.setAttribute("aria-activedescendant", list.children[index].id);
        list.children[index].scrollIntoView({ block: "nearest" });
      }
    }

    function hide() {
      list.hidden = true;
      input.setAttribute("aria-expanded", "false");
      select(-1);
    }

    function show() {
      const query = input.value.trim().toLowerCase();
      if (query.length < 2) return hide();
      const words = query.split(/\s+/);
      const products = CK.state.products.filter((product) => {
        const label = `${product.name} ${product.category}`.toLowerCase();
        return words.every((word) => label.includes(word));
      }).slice(0, 4);
      const categories = CK.state.categories
        .filter((category) => category.name.toLowerCase().includes(query))
        .slice(0, 2);
      matches = [
        ...products.map((product) => ({
          label: product.name, detail: money(product.price), image: product.image,
          path: "/product.html?id=" + encodeURIComponent(product.id),
        })),
        ...categories.map((category) => ({
          label: category.name, detail: "Category",
          path: "/shop.html?category=" + encodeURIComponent(category.name),
        })),
      ];
      if (!matches.length) return hide();
      list.innerHTML = matches.map(({ label, detail, image }, itemIndex) =>
        `<li id="${list.id}-${itemIndex}" role="option" data-suggestion="${itemIndex}" aria-selected="false">
          ${image ? `<img src="${html(image)}" alt="" width="36" height="36">` : icon("search", 18)}
          <span><strong>${html(label)}</strong><small>${html(detail)}</small></span>
        </li>`,
      ).join("");
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      select(-1);
    }

    input.addEventListener("input", show);
    input.addEventListener("focus", show);
    form.addEventListener("focusout", (event) => {
      if (!form.contains(event.relatedTarget)) hide();
    });
    list.addEventListener("mousedown", (event) => event.preventDefault());
    list.addEventListener("click", (event) => {
      const option = event.target.closest("[data-suggestion]");
      if (option) location.assign(matches[option.dataset.suggestion].path);
    });
    input.addEventListener("keydown", (event) => {
      if (list.hidden) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        event.preventDefault();
        hide();
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (active < 0) select(event.key === "ArrowDown" ? 0 : matches.length - 1);
        else select((active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
      }
      if (event.key === "Enter" && active >= 0) {
        event.preventDefault();
        location.assign(matches[active].path);
      }
    });
  }

  function connectBag() {
    if (typeof HTMLDialogElement.prototype.showModal !== "function") return;
    const bag = document.createElement("dialog");
    bag.className = "bag-drawer";
    bag.setAttribute("aria-labelledby", "bag-preview-title");
    bag.innerHTML = `
      <div class="bag-drawer-heading">
        <h2 id="bag-preview-title">Your bag</h2>
        <button type="button" class="icon-button" data-close-bag aria-label="Close bag preview">${icon("close")}</button>
      </div>
      <div class="bag-drawer-items"></div>
      <div class="bag-drawer-footer"></div>`;
    document.body.append(bag);
    const rows = bag.querySelector(".bag-drawer-items");
    const footer = bag.querySelector(".bag-drawer-footer");
    let trigger;
    let updating = false;

    function render() {
      const items = CK.getCartItems();
      rows.innerHTML = items.length
        ? items.map(({ quantity, product }) => `<article class="bag-drawer-item">
            <a href="/product.html?id=${encodeURIComponent(product.id)}"><img src="${html(product.image)}" alt="" width="68" height="68"><span>${html(product.name)}<small>${money(product.price)} each</small></span></a>
            <div class="bag-quantity" aria-label="Quantity">
              <button type="button" data-bag-product="${html(product.id)}" data-bag-delta="-1" aria-label="Decrease quantity for ${html(product.name)}">${icon("minus", 16)}</button>
              <span>${quantity}</span>
              <button type="button" data-bag-product="${html(product.id)}" data-bag-delta="1" aria-label="Increase quantity for ${html(product.name)}" ${quantity >= product.stock ? "disabled" : ""}>${icon("plus", 16)}</button>
            </div>
          </article>`).join("")
        : '<p class="bag-empty">Your bag is empty. Browse the marketplace to find something for campus.</p>';
      footer.innerHTML = items.length
        ? `<p><span>Subtotal</span><strong>${money(CK.subtotal())}</strong></p><small>Delivery fees are calculated at checkout.</small>
           <a class="button button-primary" href="/cart.html">View bag and checkout</a>
           <button type="button" class="button button-outline" data-close-bag>Keep browsing</button>`
        : '<a class="button button-primary" href="/shop.html">Browse listings</a>';
    }

    document.querySelector(".cart-icon")?.setAttribute("aria-haspopup", "dialog");
    document.addEventListener("click", (event) => {
      const link = event.target.closest(".cart-icon, [data-preview-bag]");
      if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (document.body.dataset.page === "cart") return;
      event.preventDefault();
      trigger = link;
      render();
      if (!bag.open) bag.showModal();
    });
    document.addEventListener("cartchange", () => { if (bag.open) render(); });
    bag.addEventListener("close", () => { if (trigger?.isConnected) trigger.focus(); });
    bag.addEventListener("click", async (event) => {
      if (event.target === bag || event.target.closest("[data-close-bag]")) bag.close();
      const control = event.target.closest("[data-bag-delta]");
      if (!control || updating) return;
      updating = true;
      const { bagProduct, bagDelta } = control.dataset;
      try {
        await CK.changeCartQuantity(bagProduct, Number(bagDelta));
      } catch (error) {
        CK.notify(error.message, "error");
      } finally {
        updating = false;
        if (!bag.open) return;
        const replacement = Array.from(rows.querySelectorAll("[data-bag-delta]")).find((button) =>
          button.dataset.bagProduct === bagProduct && button.dataset.bagDelta === bagDelta && !button.disabled,
        );
        (replacement || bag.querySelector("[data-close-bag]")).focus();
      }
    });
  }

  document.querySelectorAll("[data-icon]").forEach((element) => {
    element.innerHTML = icon(element.dataset.icon, 20);
  });

  if ("IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const reveal = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        reveal.unobserve(entry.target);
        entry.target.animate(
          [{ opacity: .76, transform: "translateY(9px)" }, { opacity: 1, transform: "translateY(0)" }],
          { duration: 260, easing: "ease-out" },
        );
      }
    }, { threshold: 0.08 });
    document.querySelectorAll(".market-section, .guide-content > section, .auth-card").forEach((section) => reveal.observe(section));
  }

  CK.ready.then(() => {
    document.querySelectorAll("[data-market-search]").forEach(connectSearch);
    connectBag();
  }).catch(() => {});
})();
