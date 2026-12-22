// Minimal SMTP client for the daily digest email (no dependencies). Port 465 uses TLS from the start;
// 587 and others upgrade with STARTTLS. Logs in with AUTH LOGIN (for Gmail, use an app password).
import net from 'node:net';
import tls from 'node:tls';
import { randomBytes } from 'node:crypto';

const clean = s => String(s || '').replace(/[\r\n]+/g, ' ').trim();
const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const wrap = s => s.replace(/.{1,76}/g, '$&\r\n');
const encodeHeader = s => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

export function buildMessage({ from, to, subject, text, html }) {
  const boundary = 'rs_' + randomBytes(12).toString('hex');
  const domain = (from.split('@')[1] || 'reelshelf.local').replace(/[^A-Za-z0-9.-]/g, '');
  return [
    `From: ReelShelf <${clean(from)}>`,
    `To: ${to.map(clean).join(', ')}`,
    `Subject: ${encodeHeader(clean(subject))}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomBytes(10).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap(b64(text)),
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap(b64(html)),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

// Reads SMTP replies (multi-line replies end with "NNN text").
function replies(sock) {
  let buf = '';
  const waiting = [];
  const lines = [];
  const pump = () => {
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      lines.push(line);
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
        const reply = { code: Number(line.slice(0, 3)), text: lines.splice(0).join('\n') };
        const w = waiting.shift();
        if (w) w.resolve(reply);
      }
    }
  };
  const onData = d => { buf += d.toString('utf8'); pump(); };
  const onError = e => { while (waiting.length) waiting.shift().reject(e); };
  sock.on('data', onData); sock.on('error', onError);
  return {
    next: () => new Promise((resolve, reject) => waiting.push({ resolve, reject })),
    detach: () => { sock.off('data', onData); sock.off('error', onError); },
  };
}

export async function sendMail({ host, port = 465, user, pass, from, to, subject, text, html, timeoutMs = 30000 }) {
  const recipients = String(to).split(',').map(s => s.trim()).filter(Boolean);
  if (!host || !user || !pass || !recipients.length) throw new Error('Email needs a mail server, username, password and at least one recipient');
  from = from || user;
  let sock = port === 465 ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
  const timer = setTimeout(() => sock.destroy(new Error(`No answer from ${host}:${port} within ${timeoutMs / 1000}s`)), timeoutMs);
  let r = replies(sock);
  const step = async (line, ok) => {
    if (line != null) sock.write(line + '\r\n');
    const res = await r.next();
    if (!ok.includes(res.code)) throw new Error(`Mail server: ${res.text.split('\n').pop().slice(0, 200)}`);
    return res;
  };
  try {
    await step(null, [220]);
    let ehlo = await step('EHLO reelshelf.local', [250]);
    if (port !== 465) {
      if (!/STARTTLS/i.test(ehlo.text)) throw new Error('Mail server does not offer STARTTLS; use port 465');
      await step('STARTTLS', [220]);
      r.detach();
      sock = await new Promise((resolve, reject) => {
        const s = tls.connect({ socket: sock, servername: host }, () => resolve(s));
        s.once('error', reject);
      });
      r = replies(sock);
      ehlo = await step('EHLO reelshelf.local', [250]);
    }
    await step('AUTH LOGIN', [334]);
    await step(b64(user), [334]);
    await step(b64(pass), [235]).catch(e => { throw new Error(`Login refused by ${host}. For Gmail, use an app password. (${e.message})`); });
    await step(`MAIL FROM:<${clean(from)}>`, [250]);
    for (const rcpt of recipients) await step(`RCPT TO:<${clean(rcpt)}>`, [250, 251]);
    await step('DATA', [354]);
    const body = buildMessage({ from, to: recipients, subject, text, html }).replace(/^\./gm, '..');
    await step(body + '\r\n.', [250]);
    sock.write('QUIT\r\n');
  } finally {
    clearTimeout(timer);
    setTimeout(() => sock.destroy(), 500).unref();
  }
}
