import bcrypt from "bcryptjs";
import { randomBytes, createHash } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { fail, uid, iso, safeUser, textValue } from "./services.js";
import { authConfiguration } from "./config.js";
import { createMailer } from "./mail.js";
const cookieName = "campuskart_simple_session";
const digest = (value) => createHash("sha256").update(value).digest("hex");
const emailValue = (value) => {
  const email = textValue(value, "Email", 5, 180).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    fail(400, "Enter a valid email address.");
  return email;
};
const passwordValue = (value) => {
  if (
    typeof value !== "string" ||
    value.length < 8 ||
    Buffer.byteLength(value) > 72
  )
    fail(
      400,
      "Password must contain at least 8 characters and at most 72 UTF-8 bytes.",
    );
  return value;
};

export function createAuthentication({
  db,
  secret,
  demoMode,
  json,
  config: overrides,
  sendMail,
}) {
  if (demoMode && process.env.NODE_ENV === "production")
    throw new Error("Demo mode cannot be enabled in production.");
  const config = authConfiguration(overrides),
    mailer = createMailer(config, sendMail);
  const emailVerificationRequired = !demoMode || config.demoSendEmail;
  const satisfiesEmailRequirement = (person) =>
    !emailVerificationRequired || Boolean(person.email_verified);
  const secretKey = new TextEncoder().encode(secret),
    attempts = new Map();
  const demoIdentity = (person) =>
    /^demo-|^sample-/.test(person.id) ||
    person.email.endsWith("@campuskart.demo");
  function limit(key, maximum = 5, window = 15 * 60000) {
    const now = Date.now();
    for (const [id, record] of attempts)
      if (record.until < now) attempts.delete(id);
    const record = attempts.get(key) || { count: 0, until: now + window };
    if (record.count >= maximum)
      fail(429, "Too many requests. Try again in 15 minutes.");
    record.count++;
    if (attempts.size >= 10000 && !attempts.has(key))
      attempts.delete(attempts.keys().next().value);
    attempts.set(key, record);
  }
  const cookies = (request, value, maxAge) => {
    const secure =
      process.env.NODE_ENV === "production" ||
      new URL(request.url).protocol === "https:";
    return `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  };
  async function currentUser(request) {
    const token = (request.headers.get("cookie") || "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(cookieName + "="))
      ?.slice(cookieName.length + 1);
    if (!token) return null;
    let payload;
    try {
      ({ payload } = await jwtVerify(token, secretKey, {
        algorithms: ["HS256"],
        issuer: "campuskart-bd",
        audience: "campuskart-web",
      }));
    } catch {
      return null;
    }
    // Reload permissions on every request; stale JWT role claims grant no authority.
    const user = (
      await db.query("SELECT * FROM users WHERE id=?", [payload.sub])
    )[0];
    return user &&
      (demoMode || !demoIdentity(user)) &&
      satisfiesEmailRequirement(user) &&
      user.account_status === "active" &&
      Number(payload.version) === Number(user.session_version)
      ? user
      : null;
  }
  async function loginResponse(user, request, status = 200) {
    const token = await new SignJWT({
      version: Number(user.session_version || 0),
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuer("campuskart-bd")
      .setAudience("campuskart-web")
      .setIssuedAt()
      .setExpirationTime("8h")
      .sign(secretKey);
    return json({ user: safeUser(user) }, status, {
      "set-cookie": cookies(request, token, 28800),
    });
  }
  function baseUrl(request) {
    const base =
      config.appUrl ||
      (demoMode || process.env.NODE_ENV !== "production"
        ? new URL(request.url).origin
        : "");
    if (!base)
      fail(503, "APP_URL must be configured before sending account emails.");
    const parsed = new URL(base);
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password
    )
      fail(503, "APP_URL must be a valid HTTP(S) website URL.");
    if (process.env.NODE_ENV === "production" && parsed.protocol !== "https:")
      fail(503, "Production APP_URL must use HTTPS.");
    return parsed.origin;
  }
  async function sendToken(person, kind, request) {
    if (demoIdentity(person))
      fail(
        400,
        "Sample accounts do not receive account emails. Use the sample sign-in or sample password.",
      );
    mailer.requireAvailable();
    const token = randomBytes(32).toString("hex"),
      table =
        kind === "verification"
          ? "email_verification_tokens"
          : "password_reset_tokens";
    const id = uid(kind),
      expires = new Date(
        Date.now() + (kind === "verification" ? 24 * 60 : 30) * 60000,
      ).toISOString();
    const link = `${baseUrl(request)}/login.html?${kind === "verification" ? "verify" : "reset"}=${token}`;
    await db.query(
      `INSERT INTO ${table}(id,user_id,token_hash,expires_at) VALUES(?,?,?,?)`,
      [id, person.id, digest(token), expires],
    );
    try {
      await mailer.send({
        to: person.email,
        subject:
          kind === "verification"
            ? "Verify your CampusKart BD email"
            : "Reset your CampusKart BD password",
        text: `${kind === "verification" ? "Confirm ownership of your university email" : "Reset your password"}:\n${link}\n\nThis link expires ${kind === "verification" ? "in 24 hours" : "in 30 minutes"}. If you did not request it, ignore this email. We never ask for your university portal password.`,
      });
    } catch (error) {
      await db.query(`DELETE FROM ${table} WHERE id=?`, [id]);
      throw error;
    }
  }
  async function consumeToken(table, raw, updates) {
    const hash = digest(textValue(raw, "Token", 32, 200));
    // The conditional UPDATE is an atomic claim: concurrent requests cannot reuse
    // one token, even on a PostgreSQL server handling multiple connections.
    const token = (
      await db.query(
        `UPDATE ${table} SET used=1 WHERE token_hash=? AND used=0 AND expires_at>? RETURNING *`,
        [hash, iso()],
      )
    )[0];
    if (!token)
      fail(
        400,
        "This link is invalid, expired or already used. Request another email.",
      );
    await db.batch([
      ...updates(token.user_id),
      {
        sql: `UPDATE ${table} SET used=1 WHERE user_id=?`,
        params: [token.user_id],
      },
    ]);
    return token;
  }
  async function handle(ctx) {
    const { path, method, request, body, user, needAccount } = ctx;
    if (!path.startsWith("/api/auth/")) return null;
    if (path === "/api/auth/me" && method === "GET")
      return json({ user: safeUser(user) });
    if (path === "/api/auth/logout" && method === "POST") {
      if (user)
        await db.query(
          "UPDATE users SET session_version=session_version+1 WHERE id=?",
          [user.id],
        );
      return json({ ok: true }, 200, { "set-cookie": cookies(request, "", 0) });
    }
    if (path === "/api/auth/demo" && method === "POST") {
      if (!demoMode) fail(404, "Demo sign-in is disabled.");
      const data = await body();
      const id = {
        buyer: "demo-buyer",
        customer: "demo-buyer",
        seller: "demo-seller",
        admin: "demo-admin",
        staff: "demo-staff", // Legacy staff role is the restricted pickup desk.
        universityStaff: "demo-university-staff-buyer",
        staffSeller: "demo-university-staff-seller",
        maliyat: "demo-seller-two",
        tahsin: "demo-seller-two", // Compatibility for earlier demo clients.
      }[data.role];
      if (!id) fail(400, "Choose a demo role.");
      const person = (
        await db.query("SELECT * FROM users WHERE id=?", [id])
      )[0];
      if (!person) fail(503, "Demo accounts are not initialized.");
      if (person.account_status !== "active")
        fail(403, "This account is suspended.");
      return loginResponse(person, request);
    }
    if (path === "/api/auth/login" && method === "POST") {
      const data = await body(),
        email = emailValue(data.email),
        password = passwordValue(data.password);
      limit(`login:${email}`, 10);
      const person = (
        await db.query("SELECT * FROM users WHERE email=?", [email])
      )[0];
      if (!person || !(await bcrypt.compare(password, person.password_hash)))
        fail(401, "Email or password is incorrect.");
      if (!demoMode && demoIdentity(person))
        fail(403, "Fictional demo accounts are disabled outside demo mode.");
      if (!satisfiesEmailRequirement(person))
        fail(
          403,
          "Verify your university email before signing in. You can request another verification email.",
        );
      if (person.account_status !== "active")
        fail(403, "This account is suspended. Contact the administrator.");
      attempts.delete(`login:${email}`);
      return loginResponse(person, request);
    }
    if (path === "/api/auth/register-seller")
      fail(
        403,
        "Create one university account, complete campus membership review, then apply to sell from your account page.",
      );
    if (path === "/api/auth/register" && method === "POST") {
      const data = await body(),
        email = emailValue(data.email),
        name = textValue(data.name, "Name", 2, 100),
        password = passwordValue(data.password);
      const classification = data.classification || "student";
      if (!["student", "staff"].includes(classification))
        fail(400, "Choose student or staff membership.");
      const allowed =
        classification === "student"
          ? config.studentDomains
          : config.staffDomains;
      if (!allowed.length)
        fail(
          403,
          "Staff registration is unavailable until an official staff email domain is configured.",
        );
      if (!allowed.includes(email.split("@")[1]))
        fail(
          403,
          "Registration requires an approved official UCSI university email address.",
        );
      if (data.consent !== true)
        fail(400, "Please agree to the marketplace account and privacy terms.");
      limit(`register:${email}`);
      if (
        (await db.query("SELECT id FROM users WHERE email=?", [email])).length
      )
        fail(
          409,
          emailVerificationRequired
            ? "An account with this email already exists. Sign in or request verification again."
            : "An account with this email already exists. Sign in with your CampusKart password.",
        );
      if (emailVerificationRequired) {
        mailer.requireAvailable();
        baseUrl(request);
      }
      const id = uid("user");
      await db.query(
        "INSERT INTO users(id,name,email,password_hash,role,classification,email_verified,consent,created_at) VALUES(?,?,?,?,?,?,0,1,?)",
        [
          id,
          name,
          email,
          await bcrypt.hash(password, 12),
          "buyer",
          classification,
          iso(),
        ],
      );
      if (!emailVerificationRequired) {
        await db.query(
          "INSERT INTO notifications(id,user_id,title,message,link,created_at) SELECT ?||id,id,?,?,?,? FROM users WHERE role='admin' AND account_status='active' AND membership_status='approved'",
          [uid("membership-notice"), "Campus membership review needed",
            "A university account is awaiting UCSI Bangladesh Campus membership review.",
            "admin.html?tab=users", iso()],
        );
        return json({
          message: "Account created. Sign in with your CampusKart password to see your campus membership review status.",
          verificationRequired: false,
        }, 201);
      }
      await sendToken({ id, email }, "verification", request);
      return json(
        {
          message:
            "A verification email was accepted by the mail server. Check your university inbox before signing in.",
          verificationRequired: true,
          email,
        },
        201,
      );
    }
    if (path === "/api/auth/resend-verification" && method === "POST") {
      if (!emailVerificationRequired)
        fail(403, "Your local demo account uses campus review. You can sign in with your CampusKart password.");
      const data = await body(),
        email = emailValue(data.email);
      limit(`verify:${email}`, 3);
      mailer.requireAvailable();
      baseUrl(request);
      const person = (
        await db.query("SELECT * FROM users WHERE email=?", [email])
      )[0];
      if (person && !person.email_verified)
        await sendToken(person, "verification", request);
      return json({
        message:
          "If an unverified account exists, a verification email was accepted by the mail server. Check your inbox and spam folder.",
      });
    }
    if (path === "/api/auth/verify-email" && method === "POST") {
      const data = await body();
      const token = await consumeToken(
        "email_verification_tokens",
        data.token,
        (userId) => [
          {
            sql: "UPDATE users SET email_verified=1 WHERE id=?",
            params: [userId],
          },
        ],
      );
      const verifiedPerson = (
        await db.query("SELECT membership_status FROM users WHERE id=?", [
          token.user_id,
        ])
      )[0];
      const reviewRequired = verifiedPerson.membership_status !== "approved";
      await db.query(
        "INSERT INTO notifications(id,user_id,title,message,link,created_at) VALUES(?,?,?,?,?,?)",
        [
          uid("notice"),
          token.user_id,
          "Email verified",
          reviewRequired
            ? "Your university mailbox is verified. An administrator must confirm your UCSI Bangladesh Campus membership before marketplace access."
            : "Your university mailbox is verified and your campus membership is approved.",
          "orders.html",
          iso(),
        ],
      );
      if (reviewRequired)
        await db.query(
          "INSERT INTO notifications(id,user_id,title,message,link,created_at) SELECT ?||id,id,?,?,?,? FROM users WHERE role='admin' AND email_verified=1 AND account_status='active' AND membership_status='approved'",
          [
            uid("membership-notice"),
            "Campus membership review needed",
            "A verified university account is awaiting UCSI Bangladesh Campus membership review.",
            "admin.html",
            iso(),
          ],
        );
      return json({
        message: reviewRequired
          ? "Email verified. Sign in to see your campus membership review status. Marketplace access starts after administrator approval."
          : "Email verified. Your campus membership is approved; you can sign in.",
      });
    }
    if (path === "/api/auth/forgot-password" && method === "POST") {
      if (!emailVerificationRequired)
        fail(403, "Password reset emails are disabled in the local demo. Contact the demo administrator.");
      const data = await body(),
        email = emailValue(data.email);
      limit(`reset:${email}`, 3);
      mailer.requireAvailable();
      baseUrl(request);
      const person = (
        await db.query("SELECT * FROM users WHERE email=?", [email])
      )[0];
      if (person) await sendToken(person, "reset", request);
      return json({
        message:
          "If the account exists, a password reset email was accepted by the mail server.",
      });
    }
    if (path === "/api/auth/reset-password" && method === "POST") {
      const data = await body(),
        password = passwordValue(data.password),
        hash = await bcrypt.hash(password, 12);
      await consumeToken("password_reset_tokens", data.token, (userId) => [
        {
          sql: "UPDATE users SET password_hash=?,session_version=session_version+1 WHERE id=?",
          params: [hash, userId],
        },
      ]);
      return json({
        message: "Password updated. Sign in with your new password.",
      });
    }
    if (path === "/api/auth/change-password" && method === "POST") {
      needAccount();
      const data = await body();
      if (
        !(await bcrypt.compare(
          String(data.currentPassword || ""),
          user.password_hash,
        ))
      )
        fail(400, "Your current password is incorrect.");
      await db.query(
        "UPDATE users SET password_hash=?,session_version=session_version+1 WHERE id=?",
        [await bcrypt.hash(passwordValue(data.newPassword), 12), user.id],
      );
      return json(
        { ok: true, message: "Password updated. Sign in again." },
        200,
        { "set-cookie": cookies(request, "", 0) },
      );
    }
    return null;
  }
  return {
    currentUser,
    handle,
    satisfiesEmailRequirement,
    registration: {
      emailVerificationRequired,
      studentDomains: config.studentDomains,
      staffDomains: config.staffDomains,
      staffAvailable: config.staffDomains.length > 0,
    },
  };
}
