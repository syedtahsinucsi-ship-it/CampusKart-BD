/* Admin privileges are read from the session and enforced by every backend route. */
(function () {
  "use strict";
  const CK = window.CampusKart,
    { api, escapeHtml: h, notify } = CK;
  const target = document.getElementById("admin-content");
  let tab = new URLSearchParams(location.search).get("tab") || "applications";
  if (
    ![
      "applications",
      "users",
      "requests",
      "categories",
      "reviews",
      "suppliers",
      "settings",
      "audit",
    ].includes(tab)
  )
    tab = "applications";
  function memberLabel(classification) {
    return classification === "staff" ? "University staff" : "Student";
  }
  function accessLabel(user) {
    if (user.role === "admin") return "Administrator";
    if (user.role === "staff") return "Restricted collection access (legacy)";
    return user.sellerStatus === "approved" ? "Buyer & Seller" : "Buyer";
  }
  function sellerLabel(status) {
    return status === "not_applied" ? "not applied" : status || "not applied";
  }
  function syncNavigation() {
    document.querySelectorAll("[data-admin-tab]").forEach((button) => {
      const active = button.dataset.adminTab === tab;
      button.classList.toggle("button-primary", active);
      button.classList.toggle("button-outline", !active);
      button.setAttribute("aria-pressed", String(active));
    });
  }
  async function renderAdmin() {
    syncNavigation();
    target.innerHTML = '<p class="muted">Loading…</p>';
    try {
      if (CK.state.user?.role !== "admin") {
        target.innerHTML =
          '<h2>Administrator access required.</h2><p>Your buyer or seller account does not grant administration privileges.</p><a class="button button-primary" href="login.html?next=admin.html">Sign in</a>';
        return;
      }
      if (tab === "applications") {
        const { applications = [] } = await api(
          "/api/admin/seller-applications",
        );
        const sorted = [...applications].sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending"));
        target.innerHTML = `<div class="workspace-actions"><div><h2>Seller applications</h2><p class="muted">Review what each member plans to sell, then record your decision.</p></div><span class="tag">${applications.filter((a) => a.status === "pending").length} awaiting review</span></div>${sorted.length ? sorted.map((a) => `<article class="request-card"><div class="workspace-actions"><h3>${h(a.fullName || a.name)}</h3><span class="tag">${h(a.status)}</span></div><p class="muted">${h(a.email)} · ${h(memberLabel(a.classification))}</p><p>${h(a.reason)}</p><p class="small muted">Categories: ${h((a.categories || []).map((id) => CK.state.categories.find((c) => c.id === id)?.name || id).join(", "))}</p>${a.identificationReference ? `<details class="admin-record-details"><summary>Additional application details</summary><p>Campus reference: ${h(a.identificationReference)}</p></details>` : ""}${a.decisionReason ? `<p class="info-note">Decision: ${h(a.decisionReason)}</p>` : ""}${a.status === "pending" ? `<form class="compact-form" data-review-application="${h(a.id)}"><label class="field">Decision<select name="status"><option value="approved">Approve seller</option><option value="rejected">Reject application</option></select></label><label class="field">Decision reason<input name="reason" required minlength="5" maxlength="1500" placeholder="Record why you approve or reject this application"></label><button class="button button-primary">Save seller decision</button></form>` : ""}</article>`).join("") : '<div class="seller-empty-state"><h3>No applications to review.</h3><p class="muted">New seller applications will appear here.</p></div>'}`;
      }
      if (tab === "users") {
        const { users = [] } = await api("/api/admin/users");
        target.innerHTML = `<h2>Members & access</h2><p class="muted">Student or university staff describes membership. Buyer, Seller, and Administrator describe marketplace access.</p><label class="admin-search"><input id="admin-user-search" type="search" aria-label="Find a member" placeholder="Find a member by name or university email"></label><p class="small muted">Suspending an account stops all access. Suspending selling keeps the member's buyer access.</p>${users.map((u) => `<article class="request-card" data-admin-person="${h(u.id)}" data-search="${h((u.name + " " + u.email).toLowerCase())}"><div class="workspace-actions"><h3>${h(u.name)}</h3><span class="tag">${h(accessLabel(u))}</span></div><p class="muted">${h(u.email)}</p><div class="admin-person-summary"><span>Membership: <strong>${h(memberLabel(u.classification))}</strong></span><span>${CK.state.registration?.emailVerificationRequired === false ? "Campus review" : u.emailVerified ? "Email verified" : "Email not verified"}</span></div><p class="small">Account: ${h(u.accountStatus)} · Campus membership: ${h(u.membershipStatus || "pending")} · Seller: ${h(sellerLabel(u.sellerStatus))}</p>${u.role !== "admin" ? `<form class="inline-form" data-update-user="${h(u.id)}"><label class="field">Campus membership<select name="membershipStatus"><option value="">Keep ${h(u.membershipStatus || "pending")}</option><option value="approved">Approve Bangladesh Campus member</option><option value="rejected">Reject membership</option></select></label><label class="field">Account status<select name="accountStatus"><option value="active" ${u.accountStatus === "active" ? "selected" : ""}>Active</option><option value="suspended" ${u.accountStatus === "suspended" ? "selected" : ""}>Suspended</option></select></label><label class="check-label"><input type="checkbox" name="membershipConfirmed"> I checked authorized UCSI Bangladesh Campus records before approving membership.</label>${["approved", "suspended"].includes(u.sellerStatus) ? `<label class="field">Selling access<select name="sellerStatus"><option value="approved" ${u.sellerStatus === "approved" ? "selected" : ""}>Approved</option><option value="suspended" ${u.sellerStatus === "suspended" ? "selected" : ""}>Suspended</option></select></label>` : ""}<label class="field">Reason for this change<input name="reason" required minlength="5" maxlength="1500" placeholder="Record the review or access decision"></label><button class="button button-outline">Save access changes</button></form>` : ""}</article>`).join("")}`;
        document.getElementById("admin-user-search").oninput = (event) => {
          const query = event.currentTarget.value.trim().toLowerCase();
          target.querySelectorAll("[data-admin-person]").forEach((card) => {
            card.hidden = !card.dataset.search.includes(query);
          });
        };
      }
      if (tab === "requests")
        await window.CampusKartReturns.renderRequests(target, "admin");
      if (tab === "audit") {
        const data = await api("/api/admin/audit"),
          logs = data.logs || data.audit || [];
        target.innerHTML = `<h2>System activity</h2><div class="table-scroll"><table class="workspace-table"><thead><tr><th>Time</th><th>Action</th><th>Actor</th><th>Target / detail</th></tr></thead><tbody>${logs.map((l) => `<tr><td>${h(l.createdAt || l.created_at)}</td><td>${h(l.action)}</td><td>${h(l.actorId || l.actor_id)}</td><td>${h(l.targetId || l.target_id)}<br>${h(l.details)}</td></tr>`).join("")}</tbody></table></div>`;
      }
      if (["categories", "reviews", "suppliers"].includes(tab))
        await window.CampusKartAdminTools.render(tab, target);
      if (tab === "settings") {
        const [policy, announcements] = await Promise.all([
          api("/api/policies"),
          api("/api/admin/announcements"),
        ]);
        target.innerHTML = `<h2>Marketplace policy settings</h2><p class="small muted">The reporting period is guidance, not an invented statutory deadline. Applicable rights remain unaffected.</p><form class="compact-form" id="policy-form"><label class="field">Suggested reporting period (days)<input name="refundWindowDays" type="number" min="1" max="365" required value="${policy.policies.refundWindowDays}"></label><label class="field">Current policy notice<textarea name="content" required minlength="20" maxlength="12000">${h(policy.policies.content)}</textarea></label><button class="button button-primary">Save policy notice</button></form><h2>Make an announcement</h2><form class="compact-form" id="announcement-form"><label class="field">Title<input name="title" required minlength="3" maxlength="120"></label><label class="field">Message<textarea name="message" required minlength="5" maxlength="2000"></textarea></label><button class="button button-primary">Publish in-app announcement</button></form>${announcements.announcements.map((a) => `<article class="request-card"><h3>${h(a.title)}</h3><p>${h(a.message)}</p><button class="text-link" data-hide-announcement="${h(a.id)}" data-announcement-active="${a.active ? "false" : "true"}">${a.active ? "Archive" : "Restore"} announcement</button></article>`).join("")}`;
      }
      if (tab === "settings") {
        const diagnostic = document.createElement("section");
        diagnostic.id = "email-delivery-diagnostics";
        diagnostic.className = "workspace-panel";
        target.appendChild(diagnostic);
        await window.CampusKartAdminTools.renderEmailStatus(diagnostic);
      }
      bindAdminForms();
    } catch (e) {
      target.innerHTML = `<h2>Could not load this section.</h2><p class="error-message">${h(e.message)}</p><button class="button button-outline" id="admin-retry">Retry</button>`;
      document.getElementById("admin-retry").onclick = renderAdmin;
    }
  }
  function bindAdminForms() {
    target
      .querySelectorAll(
        "[data-review-application],[data-update-user],#policy-form,#announcement-form",
      )
      .forEach(
        (form) =>
          (form.onsubmit = async (event) => {
            event.preventDefault();
            const submitButton = event.submitter || form.querySelector("button");
            if (submitButton?.disabled) return;
            if (submitButton) submitButton.disabled = true;
            const body = Object.fromEntries(new FormData(form));
            if (body.membershipStatus === "") delete body.membershipStatus;
            if (form.dataset.updateUser)
              body.membershipConfirmed =
                !!form.elements.membershipConfirmed?.checked;
            let path,
              method = "PATCH";
            if (form.dataset.reviewApplication)
              path =
                "/api/admin/seller-applications/" +
                encodeURIComponent(form.dataset.reviewApplication);
            if (form.dataset.updateUser)
              path =
                "/api/admin/users/" +
                encodeURIComponent(form.dataset.updateUser);
            if (form.id === "policy-form") {
              path = "/api/admin/policies";
              body.refundWindowDays = Number(body.refundWindowDays);
            }
            if (form.id === "announcement-form") {
              path = "/api/admin/announcements";
              method = "POST";
            }
            try {
              await api(path, { method, body });
              notify("Change recorded.");
              await renderAdmin();
            } catch (e) {
              notify(e.message, "error");
            } finally {
              if (submitButton) submitButton.disabled = false;
            }
          }),
      );
    target.querySelectorAll("[data-hide-announcement]").forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            await api(
              "/api/admin/announcements/" +
                encodeURIComponent(b.dataset.hideAnnouncement),
              {
                method: "PATCH",
                body: { active: b.dataset.announcementActive === "true" },
              },
            );
            await renderAdmin();
          } catch (e) {
            notify(e.message, "error");
          }
        }),
    );
  }
  document.querySelectorAll("[data-admin-tab]").forEach(
    (button) =>
      (button.onclick = async () => {
        tab = button.dataset.adminTab;
        document.querySelectorAll("[data-admin-tab]").forEach((b) => {
          b.classList.toggle("button-primary", b === button);
          b.classList.toggle("button-outline", b !== button);
        });
        history.replaceState(null, "", "admin.html?tab=" + encodeURIComponent(tab));
        await renderAdmin();
        CK.revealSection?.(target.querySelector("h2"));
      }),
  );
  CK.ready.then(renderAdmin).catch((e) => {
    target.textContent = e.message;
  });
})();
