// A campus email confirms mailbox ownership, not enrollment or employment.
export const CAMPUS_ADDRESS =
  "UCSI Bangladesh Campus, 26 Kamal Ataturk Avenue, 1213, Dhaka Bangladesh.";
const domains = (value) =>
  String(value || "")
    .split(",")
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean);
export function authConfiguration(overrides = {}) {
  return {
    studentDomains: domains(
      process.env.STUDENT_EMAIL_DOMAINS || "ucsiuniversity.edu.my",
    ),
    // The owner confirmed university staff use the same UCSI email domain.
    // Empty older .env entries also use this confirmed default.
    staffDomains: domains(
      process.env.STAFF_EMAIL_DOMAINS || "ucsiuniversity.edu.my",
    ),
    appUrl: process.env.APP_URL || "",
    demoSendEmail: process.env.DEMO_SEND_EMAIL === "true",
    smtpHost: process.env.SMTP_HOST || "",
    smtpPort: Number(process.env.SMTP_PORT || 587),
    smtpSecure: process.env.SMTP_SECURE === "true",
    smtpUser: process.env.SMTP_USER || "",
    smtpPassword: process.env.SMTP_PASSWORD || "",
    smtpFrom: process.env.SMTP_FROM || "",
    orderEmailPollSeconds: Number(process.env.ORDER_EMAIL_POLL_SECONDS || 30),
    orderEmailMaxAttempts: Number(process.env.ORDER_EMAIL_MAX_ATTEMPTS || 5),
    ...overrides,
  };
}
