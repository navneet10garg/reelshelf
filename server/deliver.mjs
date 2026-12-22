// Delivery channels for the daily digest. Each is optional; set them in the app (Settings) or in .env.
// Slack and email are free. WhatsApp goes through Twilio, which charges per message.
// Plain fetch and a small SMTP client, no SDKs.
import { config } from './config.mjs';
import { sendMail } from './mail.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

export function channels() {
  const out = [];
  if (config.slackWebhookUrl) out.push('slack');
  if (config.smtpHost && config.smtpUser && config.smtpPass && config.mailTo) out.push('email');
  const twilio = [config.twilioAccountSid, config.twilioAuthToken, config.whatsappFrom, config.whatsappTo];
  if (twilio.every(Boolean)) out.push('whatsapp');
  else if (twilio.some(Boolean)) console.warn('[digest] WhatsApp needs all of TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_FROM and WHATSAPP_TO; skipping it');
  return out;
}

// Slack incoming webhook: one POST per message, in order.
export async function sendSlack(messages) {
  for (const text of messages) {
    const res = await fetch(config.slackWebhookUrl, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, mrkdwn: true, unfurl_links: false, unfurl_media: false }),
    });
    if (!res.ok) throw new Error(`Slack webhook answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    await sleep(1100); // webhooks allow about one message per second
  }
}

const wa = n => (n.startsWith('whatsapp:') ? n : `whatsapp:${n}`);

// Twilio Messages API. Sent one at a time with a pause, so they arrive in order.
export async function sendWhatsApp(messages) {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.twilioAccountSid)}/Messages.json`;
  const auth = 'Basic ' + Buffer.from(`${config.twilioAccountSid}:${config.twilioAuthToken}`).toString('base64');
  for (const to of config.whatsappTo.split(',').map(s => s.trim()).filter(Boolean)) {
    for (const body of messages) {
      const res = await fetch(url, {
        method: 'POST', headers: { authorization: auth, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ From: wa(config.whatsappFrom), To: wa(to), Body: body }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(`Twilio answered ${res.status}${err.code ? ` (error ${err.code})` : ''}: ${err.message || ''}`.trim());
      }
      await sleep(1500);
    }
  }
}

// One email per digest: the full document as HTML, with a plain-text copy.
export async function sendEmail({ subject, text, html }) {
  await sendMail({ host: config.smtpHost, port: config.smtpPort, user: config.smtpUser, pass: config.smtpPass,
    from: config.mailFrom || config.smtpUser, to: config.mailTo, subject, text, html });
}
