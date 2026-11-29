import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM, VirtualConsole } from "jsdom";

const publicDirectory = new URL("../public/", import.meta.url);
const flush = () => new Promise((resolve) => setImmediate(resolve));

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => structuredClone(body),
  };
}

async function loginPage(
  t,
  {
    demoMode = true,
    registration = {
      studentDomains: ["ucsiuniversity.edu.my"],
      staffDomains: [],
      staffAvailable: false,
    },
    respond,
  } = {},
) {
  const console = new VirtualConsole();
  const errors = [];
  console.on("jsdomError", (error) => {
    if (!error.message.includes("Not implemented: navigation")) {
      errors.push(error);
    }
  });
  const dom = new JSDOM(
    await readFile(new URL("login.html", publicDirectory), "utf8"),
    {
      url: "http://localhost:3002/login.html",
      runScripts: "outside-only",
      virtualConsole: console,
    },
  );
  t.after(() => dom.window.close());
  const calls = [];
  dom.window.fetch = async (path, options = {}) => {
    const call = {
      path,
      ...options,
      body: options.body ? JSON.parse(options.body) : undefined,
    };
    calls.push(call);
    const custom = await respond?.(call);
    if (custom) return custom;
    if (path === "/api/bootstrap") {
      return response({
        user: null,
        products: [],
        categories: [],
        pickupPoints: [],
        demoMode,
        registration,
      });
    }
    throw new Error("Unexpected login request: " + path);
  };
  dom.window.eval(
    await readFile(new URL("common.js", publicDirectory), "utf8"),
  );
  await dom.window.CampusKart.ready;
  dom.window.eval(
    await readFile(new URL("auth-ui.js", publicDirectory), "utf8"),
  );
  await flush();
  return {
    window: dom.window,
    document: dom.window.document,
    shop: dom.window.CampusKart,
    calls,
    errors,
  };
}

function fillRegistration(document) {
  const form = document.getElementById("auth-form");
  form.elements.name.value = "Campus Seller";
  form.elements.email.value = "1702500000@ucsiuniversity.edu.my";
  form.elements.password.value = "Campus123!";
  form.elements.consent.checked = true;
  return form;
}

async function submit(window, form) {
  form.dispatchEvent(
    new window.Event("submit", { bubbles: true, cancelable: true }),
  );
  await flush();
}

test("unified registration requests verification without granting a session or seller role", async (t) => {
  const { document, window, shop, calls, errors } = await loginPage(t, {
    respond: (call) =>
      call.path === "/api/auth/register"
        ? response(
            {
              verificationRequired: true,
              message: "Verification email accepted by SMTP.",
            },
            201,
          )
        : undefined,
  });
  document.querySelector('[data-auth-mode="register"]').click();
  await submit(window, fillRegistration(document));
  const r = calls.find((c) => c.path === "/api/auth/register");
  assert.equal(r.body.classification, "student");
  assert.equal(r.body.consent, true);
  assert.equal(Object.hasOwn(r.body, "role"), false);
  assert.equal(shop.state.user, null);
  assert.equal(document.getElementById("auth-message").hidden, false);
  assert.match(
    document.getElementById("auth-message").textContent,
    /Verification/,
  );
  assert.equal(
    calls.some((c) => c.path.includes("register-seller")),
    false,
  );
  assert.equal(errors.length, 0, errors.map((e) => e.message).join("; "));
});
test("unconfigured staff membership is disabled and explained", async (t) => {
  const { document } = await loginPage(t);
  assert.equal(document.getElementById("staff-option").disabled, true);
  assert.match(
    document.getElementById("registration-domains").textContent,
    /unavailable/,
  );
});
test("configured staff membership is selectable without inventing a domain", async (t) => {
  const { document } = await loginPage(t, {
    registration: {
      studentDomains: ["ucsiuniversity.edu.my"],
      staffDomains: ["staff.example.test"],
      staffAvailable: true,
    },
  });
  assert.equal(document.getElementById("staff-option").disabled, false);
});
test("SMTP failure is shown as an error and allows a corrected request", async (t) => {
  const { document, window, shop } = await loginPage(t, {
    respond: (call) =>
      call.path === "/api/auth/register"
        ? response(
            { error: "Email delivery is unavailable. Configure SMTP." },
            503,
          )
        : undefined,
  });
  document.querySelector('[data-auth-mode="register"]').click();
  await submit(window, fillRegistration(document));
  assert.equal(document.getElementById("auth-error").hidden, false);
  assert.match(document.getElementById("auth-error").textContent, /SMTP/);
  assert.equal(document.getElementById("auth-message").hidden, true);
  assert.equal(document.getElementById("auth-submit").disabled, false);
  assert.equal(shop.state.user, null);
});
test("switching to login removes registration-only requirements", async (t) => {
  const { document, window, calls } = await loginPage(t, {
    respond: (call) =>
      call.path === "/api/auth/login"
        ? response({ error: "Email or password is incorrect." }, 401)
        : undefined,
  });
  document.querySelector('[data-auth-mode="register"]').click();
  const form = fillRegistration(document);
  document.querySelector('[data-auth-mode="login"]').click();
  assert.equal(document.getElementById("name-field").hidden, true);
  assert.equal(form.elements.name.required, false);
  assert.equal(form.elements.consent.required, false);
  assert.equal(form.elements.password.autocomplete, "current-password");
  await submit(window, form);
  const login = calls.find((c) => c.path === "/api/auth/login");
  assert.equal(login.body.email, "1702500000@ucsiuniversity.edu.my");
  assert.equal(Object.hasOwn(login.body, "role"), false);
});
test("verification resend sends only an email workflow and does not sign in", async (t) => {
  const { document, window, shop, calls } = await loginPage(t, {
    respond: (call) =>
      call.path === "/api/auth/resend-verification"
        ? response({ message: "Verification request accepted." })
        : undefined,
  });
  document.querySelector('[data-auth-mode="resend"]').click();
  const form = document.getElementById("auth-form");
  form.elements.email.value = "1702500000@ucsiuniversity.edu.my";
  assert.equal(form.elements.password.required, false);
  await submit(window, form);
  assert.ok(calls.find((c) => c.path === "/api/auth/resend-verification"));
  assert.equal(shop.state.user, null);
});
test("production login does not reveal demo sign-in buttons", async (t) => {
  const { document } = await loginPage(t, { demoMode: false });
  assert.equal(document.getElementById("demo-options").hidden, true);
});
