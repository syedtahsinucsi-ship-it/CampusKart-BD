/* Registration supports mailbox verification or local campus review. */
(function () {
  "use strict";
  const CK = window.CampusKart,
    { api } = CK;
  const params = new URLSearchParams(location.search);
  let mode = params.has("reset")
    ? "reset"
    : params.has("signup")
      ? "register"
      : params.has("resend")
        ? "resend"
        : "login";
  const form = document.getElementById("auth-form");
  const error = document.getElementById("auth-error"),
    message = document.getElementById("auth-message");
  function setMode(value) {
    mode = value;
    error.hidden = true;
    message.hidden = true;
    document.getElementById("auth-next-step").hidden = true;
    const registering = mode === "register",
      emailOnly = ["resend", "forgot"].includes(mode),
      resetting = mode === "reset";
    document.getElementById("name-field").hidden = !registering;
    form.elements.name.required = registering;
    document.getElementById("classification-field").hidden = !registering;
    document.getElementById("consent-field").hidden = !registering;
    form.elements.consent.required = registering;
    document.getElementById("email-field").hidden = resetting;
    form.elements.email.required = !resetting;
    document.getElementById("password-field").hidden = emailOnly;
    form.elements.password.required = !emailOnly;
    document.getElementById("password-hint").hidden = !(registering || resetting);
    form.elements.password.type = "password";
    const passwordToggle = document.getElementById("password-toggle");
    passwordToggle.textContent = "Show";
    passwordToggle.setAttribute("aria-label", "Show password");
    passwordToggle.setAttribute("aria-pressed", "false");
    form.elements.password.autocomplete =
      registering || resetting ? "new-password" : "current-password";
    const titles = {
      login: "Welcome back.",
      register: "Join your campus community.",
      resend: "Verify your university email.",
      forgot: "Reset your password.",
      reset: "Choose a new password.",
    };
    const labels = {
      login: "Sign in",
      register: "Create account",
      resend: "Send verification email",
      forgot: "Send password reset email",
      reset: "Save new password",
    };
    const subtitles = {
      login: "Sign in to continue shopping or open your workspace.",
      register: "Use your existing university email. One account lets you buy and apply to sell.",
      resend: "We’ll send a fresh link to your account’s university mailbox.",
      forgot: "Enter your university email to request a password reset link.",
      reset: "Choose a new CampusKart password to secure your account.",
    };
    document.getElementById("auth-subtitle").textContent = subtitles[mode];
    document.getElementById("auth-title").textContent = titles[mode];
    document.getElementById("auth-submit").textContent = labels[mode] + " →";
    document.querySelectorAll("[data-auth-mode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.authMode === mode);
      b.setAttribute("aria-pressed", String(b.dataset.authMode === mode));
    });
  }
  function nextPage(user) {
    if (user.membershipStatus !== "approved") return "account.html";
    const next = params.get("next");
    if (
      next &&
      /^(index|shop|product|cart|orders|seller|admin|account|store-admin)\.html(?:[?#].*)?$/.test(
        next,
      )
    )
      return next;
    return user.role === "admin"
      ? "admin.html"
      : user.role === "staff"
        ? "store-admin.html?tab=pickup"
        : user.activeMode === "seller"
          ? "seller.html"
          : "orders.html";
  }
  CK.ready
    .then(async () => {
      const registration = CK.state.registration || {};
      const usesEmail = registration.emailVerificationRequired !== false;
      if (!usesEmail) {
        for (const action of document.querySelectorAll(".auth-help button")) action.hidden = true;
        if (["forgot", "resend"].includes(mode)) mode = "login";
      }
      setMode(mode);
      document.getElementById("staff-option").disabled =
        !registration.staffAvailable;
      document.getElementById("registration-domains").textContent =
        registration.staffAvailable
          ? "Use your student ID or staff ID followed by @ucsiuniversity.edu.my."
          : "Staff registration is currently unavailable.";
      document.getElementById("demo-options").hidden = !CK.state.demoMode;
      if (params.has("verify")) {
        try {
          const r = await api("/api/auth/verify-email", {
            method: "POST",
            body: { token: params.get("verify") },
          });
          message.textContent =
            r.message || "Email verified. You can now sign in.";
          message.hidden = false;
          history.replaceState(null, "", location.pathname);
        } catch (e) {
          error.textContent = e.message;
          error.hidden = false;
        }
      }
    })
    .catch((e) => {
      error.textContent = e.message;
      error.hidden = false;
    });
  document.getElementById("password-toggle").addEventListener("click", function () {
    const visible = form.elements.password.type === "password";
    form.elements.password.type = visible ? "text" : "password";
    this.textContent = visible ? "Hide" : "Show";
    this.setAttribute("aria-label", visible ? "Hide password" : "Show password");
    this.setAttribute("aria-pressed", String(visible));
  });
  document
    .querySelectorAll("[data-auth-mode]")
    .forEach((b) =>
      b.addEventListener("click", () => setMode(b.dataset.authMode)),
    );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.hidden = true;
    message.hidden = true;
    document.getElementById("auth-next-step").hidden = true;
    const submit = document.getElementById("auth-submit");
    submit.disabled = true;
    const data = Object.fromEntries(new FormData(form));
    data.consent = form.elements.consent.checked;
    const routes = {
      login: "login",
      register: "register",
      resend: "resend-verification",
      forgot: "forgot-password",
      reset: "reset-password",
    };
    if (mode === "reset") data.token = params.get("reset");
    try {
      const result = await api("/api/auth/" + routes[mode], {
        method: "POST",
        body: data,
      });
      if (result.user) {
        CK.state.user = result.user;
        if (
          result.user.membershipStatus === "approved" &&
          result.user.role !== "staff"
        )
          await CK.mergeGuestCart();
        location.href = nextPage(result.user);
      } else {
        message.textContent =
          result.message || "Request completed. Check your university email.";
        message.hidden = false;
        const nextStep = document.getElementById("auth-next-step");
        if (mode === "register" && result.verificationRequired === false) {
          setMode("login");
          message.textContent = result.message;
          message.hidden = false;
          form.elements.password.value = "";
          CK.revealSection?.(document.getElementById("auth-title"));
        } else if (["register", "resend"].includes(mode)) {
          nextStep.textContent = "Open the verification link in that university Outlook mailbox. After verification, your campus membership is reviewed before you can buy or sell.";
          nextStep.hidden = false;
        }
        if (mode === "register") form.elements.password.value = "";
      }
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });
  document.querySelectorAll("[data-demo]").forEach((b) =>
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        const user = await CK.signInDemo(b.dataset.demo);
        location.href = nextPage(user);
      } catch (e) {
        error.textContent = e.message;
        error.hidden = false;
        b.disabled = false;
      }
    }),
  );
})();
