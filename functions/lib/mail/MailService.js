const nodemailer = require("nodemailer");
const { MAIL_CONFIG } = require("./config");
const { templates } = require("./templates");

function createTransporter() {
  const { host, port, secure, user, pass } = MAIL_CONFIG;
  return nodemailer.createTransport({
    host,
    port,
    secure,
    // The local MailDev catcher has no accounts, so only authenticate when we
    // actually hold credentials.
    ...(user && pass ? { auth: { user, pass } } : {}),
  });
}

const from = () => `"${MAIL_CONFIG.fromName}" <${MAIL_CONFIG.fromAddress}>`;

class MailService {
  async sendEmail({ to, subject, html, headers }) {
    const transporter = createTransporter();
    return transporter.sendMail({ from: from(), to, subject, html, headers });
  }

  async sendWelcomeEmail({ to, firstName }) {
    const { subject, html } = templates.welcome({ firstName });
    return this.sendEmail({ to, subject, html });
  }

  async sendBookingConfirmation({ to, booking }) {
    const { subject, html } = templates.bookingConfirmation(booking);
    return this.sendEmail({ to, subject, html });
  }

  async sendOwnerNotification(booking) {
    const { subject, html } = templates.ownerNotification(booking);
    return this.sendEmail({ to: MAIL_CONFIG.ownerEmail, subject, html });
  }

  async sendPasswordResetEmail({ to, firstName, resetLink, expiresIn }) {
    const { subject, html } = templates.passwordReset({ firstName, resetLink, expiresIn });
    return this.sendEmail({ to, subject, html });
  }

  /** `unsubscribeUrl` is only given for someone who joined the newsletter. */
  async sendGuide({ to, firstName, downloadUrl, unsubscribeUrl }) {
    const { subject, html } = templates.guide({ firstName, downloadUrl, unsubscribeUrl });
    return this.sendEmail({
      to,
      subject,
      html,
      headers: unsubscribeUrl
        ? { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
        : undefined,
    });
  }

  async sendAdminDailyDigest({ dateLabel, bookings }) {
    const { subject, html } = templates.adminDailyDigest({ dateLabel, bookings });
    return this.sendEmail({ to: MAIL_CONFIG.ownerEmail, subject, html });
  }

  async sendAppointmentReminder({ to, booking }) {
    const { subject, html } = templates.appointmentReminder(booking);
    return this.sendEmail({ to, subject, html });
  }

  async sendBookingReminder({ to, booking }) {
    const { subject, html } = templates.bookingReminder(booking);
    return this.sendEmail({ to, subject, html });
  }

  async sendServiceComplete({ to, booking }) {
    const { subject, html } = templates.serviceComplete(booking);
    return this.sendEmail({ to, subject, html });
  }

  async sendServiceCompleteWithReview({ to, booking }) {
    const { subject, html } = templates.serviceCompleteWithReview(booking);
    return this.sendEmail({ to, subject, html });
  }

  async sendBookingCancelled({ to, booking }) {
    const { subject, html } = templates.bookingCancelled(booking);
    return this.sendEmail({ to, subject, html });
  }

  async sendBookingRescheduled({ to, booking }) {
    const { subject, html } = templates.bookingRescheduled(booking);
    return this.sendEmail({ to, subject, html });
  }

  /** Tells the owner a client cancelled or moved an appointment. */
  async sendOwnerBookingChanged(booking) {
    const { subject, html } = templates.ownerBookingChanged(booking);
    return this.sendEmail({ to: MAIL_CONFIG.ownerEmail, subject, html });
  }
}

module.exports = new MailService();