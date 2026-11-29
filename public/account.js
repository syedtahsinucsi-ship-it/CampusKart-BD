/* Buyer/seller mode changes are checked on the server; a UI mode grants no role. */
(function () {
  "use strict";
  const CK = window.CampusKart,
    { api, escapeHtml: h } = CK;
  async function initializeAccount() {
    const target = document.getElementById("account-content"),
      user = CK.state.user;
    if (!user) {
      target.innerHTML =
        '<div class="panel workspace-panel"><h2>Sign in to manage your account.</h2><a class="button button-primary" href="login.html?next=account.html">Sign in</a></div>';
      return;
    }
    const usesEmail = CK.state.registration?.emailVerificationRequired !== false;
    const needsVerification = usesEmail && !user.emailVerified;
    const approved = user.membershipStatus === "approved",
      isAdmin = user.role === "admin",
      isLegacyOperator = user.role === "staff",
      canSell = approved && user.sellerStatus === "approved" && !isLegacyOperator,
      access = isAdmin ? "Administrator" : isLegacyOperator ? "Restricted operations" : canSell ? "Seller" : "Buyer",
      membership = user.classification === "staff" ? "University staff" : "Student",
      initials = String(user.name || "Campus member").trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase(),
      membershipLabel = { approved: "Approved", rejected: "Not approved", pending: "Review pending" }[user.membershipStatus] || "Review pending",
      sellerLabel = { approved: "Approved", pending: "Application in review", rejected: "Application not approved", suspended: "Selling temporarily paused", not_applied: "Not applied" }[user.sellerStatus] || "Not applied";
    const onboarding = approved ? "" : `<section class="panel account-onboarding"><div class="account-section-heading"><div><span class="overline">GETTING STARTED</span><h2>${needsVerification ? "Verify your university email" : user.membershipStatus === "rejected" ? "Review your membership decision" : "Campus review pending"}</h2></div></div><ol class="account-progress">${usesEmail ? `<li class="${user.emailVerified ? "is-complete" : "is-current"}"><span>${user.emailVerified ? "✓" : "1"}</span><div><strong>Email verification</strong><small>${user.emailVerified ? "Your university mailbox is verified" : "Open the link in your university Outlook inbox"}</small></div></li>` : ""}<li class="${needsVerification ? "" : "is-current"}"><span>${usesEmail ? "2" : "1"}</span><div><strong>Campus membership review</strong><small>${user.membershipStatus === "rejected" ? "A review decision is available in your updates" : "An administrator confirms Bangladesh Campus eligibility"}</small></div></li></ol><p class="muted">${user.membershipStatus === "rejected" ? "Your Bangladesh Campus membership was not approved. Review the decision in your updates and contact an administrator if it needs correction." : "An administrator must confirm your UCSI Bangladesh Campus membership before marketplace access is enabled."} You can keep your personal details up to date while you wait.</p><div class="workspace-actions">${needsVerification ? '<a href="login.html?resend" class="button button-primary">Resend verification link</a>' : '<a href="#account-updates" class="button button-outline">View updates</a>'}<a href="contact.html" class="text-link">Account help →</a></div></section>`;
    const workspace = isAdmin
      ? '<h2>Manage your marketplace</h2><p class="muted">Review campus access, approve sellers and resolve marketplace issues.</p><a class="button button-primary" href="admin.html">Open administrator dashboard →</a>'
      : isLegacyOperator
        ? '<h2>Collection operations</h2><p class="muted">Your existing management access is limited to order collection.</p><a class="button button-primary" href="store-admin.html?tab=pickup">Open collection workspace →</a>'
        : canSell
          ? `<h2>Your seller workspace</h2><p class="muted">Your selling access is approved. Manage listings and orders, or continue shopping with the same account.</p><div class="workspace-actions"><button class="button button-primary" id="switch-mode">${user.activeMode === "seller" ? "Continue shopping" : "Open seller dashboard"} →</button><a class="button button-outline" href="${user.activeMode === "seller" ? "seller.html" : "shop.html"}">${user.activeMode === "seller" ? "Seller dashboard" : "Browse products"}</a></div>`
          : `<h2>${user.sellerStatus === "pending" ? "Your seller application" : user.sellerStatus === "suspended" ? "Your selling access" : "Ready to sell something?"}</h2><p class="muted">${user.sellerStatus === "pending" ? "Your application is awaiting review. Your approved buyer access remains available." : user.sellerStatus === "suspended" ? "Selling is currently paused. Review your notifications for the reason and contact an administrator if needed." : "Apply to become a seller using this account. Once approved, you can list products and handle your own orders."}</p><div class="account-access-detail"><span>Selling access</span><strong>${h(sellerLabel)}</strong></div>${approved ? `<a class="button button-outline" href="seller.html">${["pending", "rejected", "suspended"].includes(user.sellerStatus) ? "View seller application" : "Apply to sell"} →</a>` : '<p class="small muted">Seller applications open after your campus membership is approved.</p>'}`;
    target.innerHTML = `<section class="panel account-identity" id="account-overview"><div class="account-person"><span class="account-avatar" aria-hidden="true">${h(initials)}</span><div><div class="account-person-heading"><h2>${h(user.name)}</h2><span class="account-access-badge">${h(access)}</span></div><p class="muted account-email">${h(user.email)}</p><div class="account-membership"><span>University membership: <strong>${h(membership)}</strong></span>${usesEmail ? `<span>${user.emailVerified ? "✓ Email verified" : "Email verification pending"}</span>` : ""}<span>Campus access: <strong>${h(membershipLabel)}</strong></span></div></div></div><button class="button button-outline" id="logout">Sign out</button></section>${onboarding}<nav class="account-page-nav" aria-label="Account sections"><a href="#account-overview">Overview</a><a href="#account-profile">Profile</a><a href="#account-delivery">Addresses</a><a href="#account-updates">Updates</a></nav><div class="account-main-grid"><section class="panel account-workspace"><span class="overline">YOUR ACCESS · ${h(access)}</span>${workspace}${approved && !isLegacyOperator ? '<a class="text-link account-purchases-link" href="orders.html">View your purchases →</a>' : ""}</section><section class="panel account-profile" id="account-profile"><div class="account-section-heading"><div><span class="overline">PERSONAL DETAILS</span><h2>Your profile</h2></div></div><form id="profile-form" class="compact-form"><label class="field">Full name<input name="name" autocomplete="name" minlength="2" maxlength="100" required value="${h(user.name)}"></label><label class="field">Phone number<input name="phone" type="tel" autocomplete="tel" value="${h(user.phone)}" placeholder="A number your seller can reach"></label><button class="button button-primary">Save profile</button></form></section><section class="panel account-updates" id="account-updates"><div class="account-section-heading"><div><span class="overline">LATEST ACTIVITY</span><h2>Your updates</h2></div></div><div id="inbox">Loading updates…</div></section><section class="panel account-addresses" id="account-delivery"><div class="account-section-heading"><div><span class="overline">HOME DELIVERY</span><h2>Saved addresses</h2></div></div><p class="small muted">Save your delivery details for a faster checkout.</p><div id="saved-addresses">Loading saved addresses…</div></section></div>`;
    if (approved && !isLegacyOperator) await renderSavedAddresses();
    else
      document.getElementById("saved-addresses").textContent =
        "Saved addresses become available after campus membership approval.";
    document.getElementById("logout").onclick = async () => {
      try {
        await api("/api/auth/logout", { method: "POST" });
        location.href = "login.html";
      } catch (error) {
        CK.notify(error.message, "error");
      }
    };
    document
      .getElementById("switch-mode")
      ?.addEventListener("click", async () => {
        try {
          const mode = user.activeMode === "seller" ? "buyer" : "seller";
          await api("/api/account/mode", { method: "POST", body: { mode } });
          location.href = mode === "seller" ? "seller.html" : "shop.html";
        } catch (e) {
          CK.notify(e.message, "error");
        }
      });
    document.getElementById("profile-form").onsubmit = async (event) => {
      event.preventDefault();
      const form = event.currentTarget,
        button = form.querySelector("button");
      if (button.disabled) return;
      button.disabled = true;
      button.textContent = "Saving…";
      try {
        await api("/api/profile", {
          method: "PATCH",
          body: Object.fromEntries(new FormData(form)),
        });
        CK.notify("Profile saved.");
      } catch (e) {
        CK.notify(e.message, "error");
      } finally {
        button.disabled = false;
        button.textContent = "Save profile";
      }
    };
    try {
      const r = await api("/api/notifications");
      document.getElementById("inbox").innerHTML = r.notifications?.length
        ? r.notifications
            .map(
              (n) =>
                `<article class="inbox-item"><strong>${h(n.title)}</strong><p>${h(n.message)}</p><small class="muted">${h(n.createdAt || n.created_at)}</small>${!(n.read || n.isRead || n.is_read) ? `<button class="text-link" data-read="${h(n.id)}">Mark read</button>` : ""}</article>`,
            )
            .join("")
        : '<p class="muted">You\'re all caught up.</p>';
      document.querySelectorAll("[data-read]").forEach(
        (b) =>
          (b.onclick = async () => {
            b.disabled = true;
            try {
              await api(
                "/api/notifications/" + encodeURIComponent(b.dataset.read),
                { method: "PATCH", body: { read: true } },
              );
              b.remove();
            } catch (error) {
              b.disabled = false;
              CK.notify(error.message, "error");
            }
          }),
      );
    } catch (e) {
      document.getElementById("inbox").textContent = e.message;
    }
  }
  async function renderSavedAddresses(editId) {
    const target = document.getElementById("saved-addresses");
    if (!target) return;
    try {
      const { addresses = [] } = await api("/api/addresses"),
        editing = addresses.find((a) => a.id === editId);
      target.innerHTML = `${addresses.length ? addresses.map((a) => `<article class="inbox-item"><h3>${h(a.label)}</h3><p>${h(a.address)}</p><small>${h(a.phone)}</small><div class="workspace-actions"><button class="text-link" data-edit-address="${h(a.id)}">Edit address</button><button class="text-link" data-delete-address="${h(a.id)}">Delete address</button></div></article>`).join("") : '<p class="muted">No saved addresses yet.</p>'}<form id="address-form" class="compact-form account-address-form" data-id="${h(editing?.id || "")}"><h3>${editing ? "Edit" : "Add"} address</h3><label class="field">Label<input name="label" required maxlength="80" value="${h(editing?.label || "")}" placeholder="Home or dorm"></label><label class="field">Address<textarea name="address" required minlength="8" maxlength="400">${h(editing?.address || "")}</textarea></label><label class="field">Phone number<input type="tel" autocomplete="tel" name="phone" required minlength="7" maxlength="30" value="${h(editing?.phone || "")}"></label><div class="workspace-actions"><button class="button button-primary">Save address</button>${editing ? '<button type="button" id="cancel-address-edit" class="button button-outline">Cancel edit</button>' : ""}</div></form>`;
      document.getElementById("address-form").onsubmit = async (event) => {
        event.preventDefault();
        const form = event.currentTarget,
          button = form.querySelector("button");
        button.disabled = true;
        try {
          await api(
            "/api/addresses" +
              (form.dataset.id
                ? "/" + encodeURIComponent(form.dataset.id)
                : ""),
            {
              method: form.dataset.id ? "PATCH" : "POST",
              body: Object.fromEntries(new FormData(form)),
            },
          );
          CK.notify("Address saved.");
          await renderSavedAddresses();
        } catch (error) {
          CK.notify(error.message, "error");
        } finally {
          button.disabled = false;
        }
      };
      target
        .querySelectorAll("[data-edit-address]")
        .forEach(
          (b) =>
            (b.onclick = () => renderSavedAddresses(b.dataset.editAddress)),
        );
      target.querySelectorAll("[data-delete-address]").forEach(
        (b) =>
          (b.onclick = async () => {
            if (
              !confirm(
                "Delete this saved address? Existing order details stay unchanged.",
              )
            )
              return;
            try {
              await api(
                "/api/addresses/" + encodeURIComponent(b.dataset.deleteAddress),
                { method: "DELETE" },
              );
              CK.notify("Address deleted.");
              await renderSavedAddresses();
            } catch (error) {
              CK.notify(error.message, "error");
            }
          }),
      );
      document
        .getElementById("cancel-address-edit")
        ?.addEventListener("click", () => renderSavedAddresses());
    } catch (error) {
      target.innerHTML = `<p class="error-message">${h(error.message)}</p><button type="button" class="button button-outline" id="retry-addresses">Retry addresses</button>`;
      document.getElementById("retry-addresses").onclick = () =>
        renderSavedAddresses();
    }
  }
  CK.ready
    .then(async () => {
      await initializeAccount();
      if (location.hash) CK.revealSection?.(document.getElementById(location.hash.slice(1)));
      try {
        const r = await api("/api/announcements");
        document.getElementById("announcements").innerHTML = r.announcements
          ?.length
          ? r.announcements
              .map(
                (a) =>
                  `<article class="inbox-item"><h3>${h(a.title)}</h3><p>${h(a.message)}</p></article>`,
              )
              .join("")
          : '<p class="muted">No announcements at the moment.</p>';
      } catch (e) {
        document.getElementById("announcements").textContent = e.message;
      }
    })
    .catch((error) => {
      document.getElementById("account-content").innerHTML =
        `<div class="empty-state"><h2>We couldn’t open your account.</h2><p>${h(error.message)}</p><a class="button button-primary" href="account.html">Try again</a></div>`;
    });
})();
