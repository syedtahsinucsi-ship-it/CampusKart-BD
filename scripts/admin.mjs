// Run locally on the trusted server; no public endpoint grants administrator access.
import { createLocalDb } from "../backend/database.js";
import { createApi } from "../backend/api.js";
import { authConfiguration } from "../backend/config.js";
try {
  process.loadEnvFile();
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const config = authConfiguration();
const email = String(process.env.ADMIN_EMAIL || "")
  .trim()
  .toLowerCase();
if (
  !email ||
  ![...config.studentDomains, ...config.staffDomains].includes(
    email.split("@")[1],
  )
)
  throw new Error(
    "Set ADMIN_EMAIL to an approved official university address. Configure the confirmed staff domain if necessary.",
  );
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
  throw new Error("Set a strong JWT_SECRET before creating an administrator.");
const db = await createLocalDb();
try {
  let person = (
    await db.query("SELECT * FROM users WHERE email=?", [email])
  )[0];
  if (!person) {
    const api = createApi({ db, secret: process.env.JWT_SECRET });
    const response = await api(
      new Request(
        `${config.appUrl || "http://localhost:3002"}/api/auth/register`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email,
            name: process.env.ADMIN_NAME || "Marketplace administrator",
            password: process.env.ADMIN_PASSWORD,
            classification: config.staffDomains.includes(email.split("@")[1])
              ? "staff"
              : "student",
            consent: true,
          }),
        },
      ),
    );
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    person = (await db.query("SELECT * FROM users WHERE email=?", [email]))[0];
    console.log(
      "Administrator account created. Verify the email using the link accepted by SMTP before signing in.",
    );
  } else if (!person.email_verified) {
    throw new Error(
      "Existing account must verify its email first. Request another verification email on the sign-in page.",
    );
  }
  await db.batch([
    {
      sql: "UPDATE users SET role='admin',membership_status='approved',session_version=session_version+1 WHERE id=?",
      params: [person.id],
    },
    {
      sql: "INSERT INTO audit_logs(id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)",
      params: [
        `audit-${crypto.randomUUID()}`,
        person.id,
        "admin_bootstrap",
        person.id,
        "Administrator role assigned using the local trusted maintenance command.",
        new Date().toISOString(),
      ],
    },
  ]);
  console.log(
    "Administrator role assigned by local operator. Existing sessions were revoked.",
  );
} finally {
  await db.close();
}
