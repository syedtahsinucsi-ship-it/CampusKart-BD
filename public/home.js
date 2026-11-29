/* Both the collection switcher and its browse link use the live catalogue. */
(function () {
  "use strict";

  const CK = window.CampusKart;
  const grid = document.getElementById("home-products");
  const links = { featured: "shop.html", budget: "shop.html?max=499&stock=1", newest: "shop.html?sort=newest" };
  let collection = "featured";

  if ("IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const reveal = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-revealed");
        reveal.unobserve(entry.target);
      }
    }, { threshold: .15 });
    document.querySelectorAll("[data-reveal]").forEach((section) => reveal.observe(section));
  }

  function renderPicks() {
    const available = CK.state.products.filter((product) => product.stock > 0);
    let items = available;
    if (collection === "budget") items = available.filter((product) => product.price < 500);
    if (collection === "newest") {
      items = available.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
    }
    if (collection === "featured") {
      const ids = ["backpack", "headphones", "calculator", "bottle"];
      const picks = ids.map((id) => available.find((product) => product.id === id)).filter(Boolean);
      items = [...picks, ...available.filter((product) => !picks.includes(product))];
    }
    grid.innerHTML = items.length
      ? items.slice(0, 4).map(CK.productCard).join("")
      : '<p class="muted">No available listings in this collection yet.</p>';
  }

  const params = new URLSearchParams(location.search);
  if (["q", "category", "view"].some((key) => params.has(key)) || location.hash === "#shop") {
    location.replace("shop.html" + location.search);
    return;
  }

  CK.ready.then(() => {
    const tabs = document.querySelectorAll("[data-collection]");
    tabs.forEach((button) => button.addEventListener("click", () => {
      collection = button.dataset.collection;
      tabs.forEach((tab) => tab.setAttribute("aria-pressed", String(tab === button)));
      document.getElementById("home-browse-picks").href = links[collection];
      renderPicks();
    }));
    renderPicks();
    document.addEventListener("wishlistchange", renderPicks);
  }).catch(() => {
    grid.innerHTML = '<p class="muted">Listings are temporarily unavailable. <a class="market-link" href="shop.html">Try the marketplace</a>.</p>';
  });
})();
