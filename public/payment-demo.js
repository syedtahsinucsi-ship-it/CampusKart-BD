(function () {
  "use strict";

  const CK = window.CampusKart;
  const wallets = {
    bkash: { name: "bKash", mark: "bkash.png", account: "0042" },
    nagad: { name: "Nagad", mark: "nagad.png", account: "0057" },
  };
  const cardFields = [
    { label: "Name on card", value: "CAMPUSKART DEMO", inputMode: "text" },
    { label: "Card number", value: "4242 4242 4242 4242", inputMode: "numeric" },
    { label: "Expiry date", value: "12/40", inputMode: "numeric" },
    { label: "Security code", value: "123", inputMode: "numeric" },
  ];

  function label(method) {
    return wallets[method]?.name || (method === "card" ? "Card" : "Cash");
  }

  function mark(method) {
    const wallet = wallets[method];
    if (wallet) return `<img src="images/payment/${wallet.mark}" alt="" width="68" height="32">`;
    if (method === "card") return '<span class="payment-card-mark" aria-hidden="true"></span>';
    return '<span aria-hidden="true">৳</span>';
  }

  function open(method, total, trigger) {
    if (!CK.state.demoMode || (!wallets[method] && method !== "card")) {
      return Promise.reject(new Error("This payment option is available in the CampusKart demo."));
    }

    const dialog = document.createElement("dialog");
    dialog.className = "payment-dialog";
    dialog.setAttribute("aria-labelledby", "payment-dialog-title");
    const wallet = wallets[method];
    const amount = CK.money(total);

    return new Promise((resolve) => {
      function render(title, step, content) {
        dialog.innerHTML = `
          <header class="payment-dialog-header">
            <span class="payment-dialog-badge">CampusKart demo checkout</span>
            <button type="button" class="icon-button" data-close-payment aria-label="Cancel demo payment">${CK.icon("close", 20)}</button>
          </header>
          <div class="payment-dialog-method"><span class="payment-symbol ${method}">${mark(method)}</span><strong>${label(method)}</strong><span>${amount}</span></div>
          <p class="payment-demo-notice">Simulation only. Use the supplied test details.</p>
          <p class="payment-progress">${step}</p>
          <h2 id="payment-dialog-title" tabindex="-1">${title}</h2>
          ${content}
        `;
        dialog.querySelector("[data-close-payment]").addEventListener("click", () => dialog.close());
        if (dialog.open) dialog.querySelector("#payment-dialog-title").focus();
      }

      function card() {
        render("Enter test card details", "Card payment", `
          <form class="payment-card-form" autocomplete="off">
            <button type="button" class="button button-outline" data-fill-test>Use test card</button>
            <div class="payment-card-fields">${cardFields.map(({ label, value, inputMode }) => `
              <label class="field">${label}<input autocomplete="off" inputmode="${inputMode}" spellcheck="false"
                placeholder="${value}" required maxlength="${value.length}" data-test-value="${value}"></label>
            `).join("")}</div>
            <p class="error-message" role="alert" hidden></p>
            <button type="submit" class="button button-primary full-width">Pay ${amount} in demo</button>
          </form>`);

        const form = dialog.querySelector("form");
        const fields = [...form.querySelectorAll("input")];
        const error = form.querySelector("[role=alert]");
        fields.forEach((field) => {
          field.addEventListener("input", () => {
            let value = field.value.toUpperCase();
            if (field === fields[1]) value = value.replace(/\s/g, "").replace(/(\d{4})(?=\d)/g, "$1 ");
            if (field === fields[2]) value = value.replace(/\//g, "").replace(/(\d{2})(?=\d)/, "$1/");
            const matches = field.dataset.testValue.startsWith(value);
            field.value = matches ? value : "";
            if (matches) field.removeAttribute("aria-invalid");
            else field.setAttribute("aria-invalid", "true");
            error.hidden = matches;
            error.textContent = "Use only the example shown in this field, or select Use test card.";
          });
        });
        form.querySelector("[data-fill-test]").addEventListener("click", () => {
          fields.forEach((field) => {
            field.value = field.dataset.testValue;
            field.removeAttribute("aria-invalid");
          });
          error.hidden = true;
          form.querySelector('[type="submit"]').focus();
        });
        form.addEventListener("submit", (event) => {
          event.preventDefault();
          const incomplete = fields.find((field) => field.value !== field.dataset.testValue);
          if (incomplete) {
            error.textContent = "Complete the supplied test card details to continue.";
            error.hidden = false;
            incomplete.focus();
            return;
          }
          dialog.close("approved");
        });
      }

      function approveWallet() {
        render("Approve the payment", "3 of 3 · Approval", `
          <p class="payment-dialog-copy">Your test wallet ending in ${wallet.account} is connected. Review the amount and return to CampusKart to finish.</p>
          <button type="button" class="button button-primary full-width" data-approve-wallet>Approve ${amount} in demo</button>`);
        dialog.querySelector("[data-approve-wallet]").addEventListener("click", () => dialog.close("approved"));
      }

      function verifyWallet() {
        render("Verify the demo account", "2 of 3 · Verification", `
          <p class="payment-dialog-copy">A live handoff would verify you in the provider’s own checkout. Continue here with the supplied demo code.</p>
          <label class="field demo-wallet-code">Demo verification code<input readonly value="602943" inputmode="none" autocomplete="off"></label>
          <button type="button" class="button button-primary full-width" data-verify-wallet>Verify demo code</button>`);
        dialog.querySelector("[data-verify-wallet]").addEventListener("click", approveWallet);
      }

      dialog.addEventListener("close", () => {
        const approved = dialog.returnValue === "approved";
        dialog.remove();
        trigger?.focus();
        resolve(approved);
      }, { once: true });
      if (wallet) {
        render(`Connect your ${wallet.name} demo wallet`, "1 of 3 · Wallet connection", `
          <p class="payment-dialog-copy">Use the prefilled test account to practice the wallet connection step.</p>
          <label class="field demo-wallet-code">Demo wallet number<input readonly value="01••• ••${wallet.account}" inputmode="none" autocomplete="off"></label>
          <button type="button" class="button button-primary full-width" data-connect-wallet>Connect demo wallet</button>`);
        dialog.querySelector("[data-connect-wallet]").addEventListener("click", verifyWallet);
      } else {
        card();
      }
      document.body.append(dialog);
      dialog.showModal();
      dialog.querySelector("#payment-dialog-title").focus();
    });
  }

  window.CampusKartPaymentDemo = { label, mark, open };
})();
