/* Catalogue controls retain search, filters and view when the URL is shared. */
(function () {
  "use strict";
  const CK = window.CampusKart;
  const shop = document.getElementById("shop");
  if (!shop) return;
  const byId = (id) => document.getElementById(id);
  const clear = (input, value) => input.type === "checkbox" ? input.checked = false : input.value = value;

  CK.ready.then(() => {
    const controls = [
      { key: "q", input: byId("product-search"), empty: "", label: (value) => `Search: ${value}` },
      { key: "category", input: byId("category-filter"), empty: "", label: (value) => value },
      { key: "rating", input: byId("rating-filter"), empty: "0", label: (value) => `${value}+ stars` },
      { key: "min", input: byId("price-min"), empty: "", label: (value) => `From ${CK.money(value)}` },
      { key: "max", input: byId("price-max"), empty: "", label: (value) => `Up to ${CK.money(value)}` },
      { key: "condition", input: byId("condition-filter"), empty: "", label: (value, input) => input.selectedOptions[0].text },
      { key: "fulfilment", input: byId("fulfilment-filter"), empty: "", label: (value, input) => input.selectedOptions[0].text },
      { key: "stock", input: byId("stock-only"), empty: "", label: () => "In stock" },
      { key: "sort", input: byId("sort-products"), empty: "featured" },
    ];
    const chips = byId("applied-filters");
    const details = byId("catalogue-filters");
    let view = new URLSearchParams(location.search).get("layout") === "list" ? "list" : "grid";
    const category = byId("category-filter");
    const viewButtons = shop.querySelectorAll("[data-catalogue-view]");
    const categoryButtons = shop.querySelectorAll("[data-shop-category]");
    let chipMarkup = "";

    function syncControls() {
      const url = new URL(location.href);
      const active = [];
      for (const { key, input, empty, label } of controls) {
        const value = input.type === "checkbox" ? (input.checked ? "1" : "") : input.value.trim();
        if (value === empty) url.searchParams.delete(key);
        else {
          url.searchParams.set(key, value);
          if (label) active.push({ key, label: label(value, input) });
        }
      }
      if (view === "list") url.searchParams.set("layout", "list");
      else url.searchParams.delete("layout");
      if (url.href !== location.href) history.replaceState(null, "", url);
      chips.hidden = active.length === 0;
      const nextMarkup = active.map(({ key, label }) => `<button type="button" data-remove-filter="${key}" aria-label="Remove ${CK.escapeHtml(label)}">${CK.escapeHtml(label)} ${CK.icon("close", 13)}</button>`).join("");
      if (nextMarkup !== chipMarkup) {
        chipMarkup = nextMarkup;
        chips.innerHTML = chipMarkup;
      }
      const badge = byId("active-filter-count");
      badge.textContent = active.length;
      badge.hidden = active.length === 0;
      categoryButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.shopCategory === category.value)));
      viewButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.catalogueView === view)));
      byId("product-grid").classList.toggle("catalogue-list", view === "list");
    }

    function update() {
      category.dispatchEvent(new Event("change", { bubbles: true }));
    }
    categoryButtons.forEach((button) => {
      button.hidden = !Array.from(category.options).some((option) => option.value === button.dataset.shopCategory);
      button.addEventListener("click", () => {
        category.value = button.dataset.shopCategory;
        update();
      });
    });
    viewButtons.forEach((button) => button.addEventListener("click", () => {
      view = button.dataset.catalogueView;
      syncControls();
    }));
    chips.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-filter]");
      if (!button) return;
      const control = controls.find(({ key }) => key === button.dataset.removeFilter);
      clear(control.input, control.empty);
      update();
      (chips.querySelector("button") || byId("product-search")).focus();
    });
    shop.querySelector("[data-clear-filters]").addEventListener("click", () => {
      controls.forEach(({ input, empty }) => clear(input, empty));
      update();
      byId("product-search").focus();
    });
    shop.addEventListener("input", syncControls);
    shop.addEventListener("change", syncControls);
    const compact = matchMedia("(max-width: 850px)");
    details.open = !compact.matches;
    compact.addEventListener("change", (event) => { details.open = !event.matches; });
    syncControls();
  }).catch(() => {});
})();
