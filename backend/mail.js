import { fail } from "./services.js";
export function createMailer(config, injectedSender) {
  const available = Boolean(
    injectedSender || (config.smtpHost && config.smtpFrom),
  );
  let transport;
  return {
    available,
    requireAvailable() {
      if (!available)
        fail(
          503,
          "Email delivery is unavailable. The administrator must configure SMTP_HOST and SMTP_FROM before registration, verification or password reset can continue.",
        );
    },
    async send(message) {
      this.requireAvailable();
      try {
        let result;
        if (injectedSender) result = await injectedSender(message);
        else {
          if (!transport) {
            const nodemailer = (await import("nodemailer")).default;
            transport = nodemailer.createTransport({
              host: config.smtpHost,
              port: config.smtpPort,
              secure: config.smtpSecure,
              // STARTTLS is mandatory on non-TLS SMTP ports; never disable certificate checks.
              requireTLS: !config.smtpSecure,
              ...(config.smtpUser
                ? { auth: { user: config.smtpUser, pass: config.smtpPassword } }
                : {}),
              connectionTimeout: 10000,
              greetingTimeout: 10000,
              socketTimeout: 15000,
            });
          }
          result = await transport.sendMail({
            from: config.smtpFrom,
            ...message,
          });
        }
        const recipient = String(message.to || "")
          .trim()
          .toLowerCase();
        if (
          !Array.isArray(result?.accepted) ||
          !result.accepted.some(
            (value) => String(value).trim().toLowerCase() === recipient,
          )
        )
          throw new Error("SMTP recipient was not accepted");
        return result;
      } catch {
        fail(
          503,
          "Email delivery failed. No delivery is confirmed. Check the address or ask the administrator to check SMTP configuration, then request another email.",
        );
      }
    },
  };
}
