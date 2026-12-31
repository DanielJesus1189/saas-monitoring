import nodemailer from 'nodemailer';
import type { AlertSender } from './alerts.ts';

const addressPattern = /^[^\s@,;<>()"\\]+@[a-z\d.-]+$/i;

function parseSmtpUrl(value: string) {
  const invalid = 'ALERT_SMTP_URL must be an smtp:// or smtps:// server URL with optional credentials and port.';
  try {
    const url = new URL(value);
    if (!['smtp:', 'smtps:'].includes(url.protocol) || !url.hostname ||
        (url.pathname !== '' && url.pathname !== '/') || url.search || url.hash) {
      throw new Error(invalid);
    }
    const user = decodeURIComponent(url.username);
    const pass = decodeURIComponent(url.password);
    if (Boolean(user) !== Boolean(pass)) throw new Error(invalid);
    return { url, auth: user ? { user, pass } : undefined };
  } catch {
    throw new Error(invalid);
  }
}

export function configureEmailSender(env: NodeJS.ProcessEnv): AlertSender | undefined {
  const { ALERT_SMTP_URL: smtp, ALERT_EMAIL_FROM: from, ALERT_EMAIL_TO: to } = env;
  if (!smtp && !from && !to) return;
  if (!smtp || !from || !to || !addressPattern.test(from) || !addressPattern.test(to)) {
    throw new Error('Set ALERT_SMTP_URL, ALERT_EMAIL_FROM and ALERT_EMAIL_TO with one address per field.');
  }

  const { url, auth } = parseSmtpUrl(smtp);
  const secure = url.protocol === 'smtps:';
  const transport = nodemailer.createTransport({
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port ? Number(url.port) : secure ? 465 : 587,
    secure,
    requireTLS: !secure,
    auth,
    connectionTimeout: 10_000,
  });
  const messageDomain = from.slice(from.lastIndexOf('@') + 1);

  return async ({ id, incidentId, event, monitorName, occurredAt }) => {
    const action = event === 'OPENED' ? 'opened' : 'resolved';
    await transport.sendMail({
      from: { name: 'IncidentHub', address: from },
      to: { name: '', address: to },
      messageId: `<${id}@${messageDomain}>`,
      subject: `Incident ${action}: ${monitorName}`,
      text: `Incident #${incidentId} for ${monitorName} ${action} at ${occurredAt.toISOString()}.`,
      signal: AbortSignal.timeout(20_000),
    });
  };
}
