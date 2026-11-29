(function () {
  "use strict";
  const CK = window.CampusKart;
  CK.ready.then(async () => {
    try {
      const r = await CK.api("/api/policies");
      const el = document.getElementById("policy-notice");
      el.textContent =
        "Suggested reporting period: " +
        r.policies.refundWindowDays +
        " days. " +
        r.policies.content;
    } catch (e) {
      document.getElementById("policy-notice").textContent = e.message;
    }
  });
})();
