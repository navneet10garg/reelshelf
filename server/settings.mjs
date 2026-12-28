// Settings saved from the app (data/settings.json, readable only by you). config.mjs loads them at start;
// save() applies changes to the running app at once.
import { REPO } from './repo.mjs';
import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { config, EDITABLE, SECRETS, settingsFile } from './config.mjs';
import { INTEREST_PRESETS, normalizeInterests, checkInterests } from './interests.mjs';

// A key must never travel in clear text: plain http is allowed only to this computer.
export function isApiUrl(v) {
  try { const u = new URL(v); return u.protocol === 'https:' || (u.protocol === 'http:' && isLocalHost(u.hostname)); } catch { return false; }
}
export const isLocalHost = h => /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/i.test(h);

const BROWSERS = ['chrome', 'chromium', 'brave', 'edge', 'firefox', 'safari', 'opera', 'vivaldi'];
const readFile = () => { try { return existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8')) : {}; } catch { return {}; } };

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export function check(k, v) {
  if (k === 'interests') return checkInterests(v);
  if (k === 'instagramUser' && v && !/^[A-Za-z0-9._]{1,30}$/.test(v)) return 'That does not look like an Instagram username';
  if (k === 'cookiesFromBrowser' && !BROWSERS.includes(v)) return `Browser must be one of ${BROWSERS.join(', ')}`;
  if (k === 'llm' && !['claude', 'local', 'api'].includes(v)) return 'AI engine must be claude, local or api';
  if (k === 'apiBaseUrl' && v && !isApiUrl(v)) return 'Use an https:// address, or http:// only for a server on this computer';
  if (k === 'apiModel' && v && !/^[\w.:/@-]{1,120}$/.test(v)) return 'Model names look like gpt-4o-mini or meta-llama/llama-3.1-8b-instruct';
  if (k === 'apiKey' && v && !/^[\x21-\x7e]{8,300}$/.test(v)) return 'That does not look like an API key';
  if (k === 'localModel' && !/^[\w.:-]{1,60}$/.test(v)) return 'Local model names look like qwen2.5:7b';
  if (k === 'autoSyncHours' && !(v >= 0 && v <= 168)) return 'Sync interval must be between 0 and 168 hours';
  if (k === 'digestEvery' && !['day', 'week', 'fortnight'].includes(v)) return 'Send the digest every day, week or fortnight';
  if (k === 'digestDay' && !DAYS.includes(v)) return 'Pick a day of the week';
  if (k === 'digestTime' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return 'Digest time must look like 08:00';
  if (k === 'smtpPort' && ![25, 465, 587, 2525].includes(v)) return 'Mail port is usually 465 or 587';
  if (k === 'slackWebhookUrl' && v && !/^https:\/\/hooks\.slack\.com\//.test(v)) return 'A Slack webhook URL starts with https://hooks.slack.com/';
  if (/^(mailTo|mailFrom|smtpUser)$/.test(k) && v && !v.split(',').every(a => /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/.test(a.trim()))) return 'Check the email address';
  if (/^(whatsappTo|whatsappFrom)$/.test(k) && v && !v.split(',').every(n => /^\+\d{8,15}$/.test(n.trim()))) return 'Phone numbers look like +15551234567';
  return null;
}

// Apply a partial update. An empty string for a secret means "keep the saved one".
export function save(patch) {
  const next = {};
  for (const [k, t] of Object.entries(EDITABLE)) {
    if (!(k in patch)) continue;
    let v = patch[k];
    if (t === 'number') v = Number(v);
    if (t === 'boolean') v = !!v;
    if (t === 'string') v = String(v ?? '').trim();
    if (t === 'list') v = normalizeInterests(v);
    if (SECRETS.includes(k) && v === '') continue;
    if (t === 'number' && !Number.isFinite(v)) throw Object.assign(new Error(`${k} must be a number`), { code: 400 });
    const err = check(k, v);
    if (err) throw Object.assign(new Error(err), { code: 400 });
    next[k] = v;
  }
  const merged = { ...readFile(), ...next };
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  writeFileSync(settingsFile, JSON.stringify(merged, null, 1), { mode: 0o600 });
  chmodSync(settingsFile, 0o600);
  Object.assign(config, next);
  return publicSettings();
}

// What the browser may see: secrets are reported as set or not, never sent back.
export function publicSettings() {
  const out = {};
  for (const k of Object.keys(EDITABLE)) out[k] = SECRETS.includes(k) ? '' : EDITABLE[k] === 'list' ? [...(config[k] || [])] : config[k];
  for (const k of SECRETS) out[`${k}Set`] = !!config[k];
  out.demo = config.demo;
  out.repo = REPO;
  out.os = process.platform;
  // Windows: Firefox first, and Chromium browsers last (their cookies can't be read there; see accounts.browserWorks).
  out.browsers = process.platform === 'win32' ? ['firefox', ...BROWSERS.filter(b => b !== 'firefox' && b !== 'safari')] : BROWSERS.filter(b => process.platform === 'darwin' || b !== 'safari');
  out.interestPresets = INTEREST_PRESETS;
  return out;
}

// Small internal state that survives restarts (last sync, last digest day).
export function getState(key) { return readFile()[`_${key}`]; }
export function setState(key, value) {
  const merged = { ...readFile(), [`_${key}`]: value };
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  writeFileSync(settingsFile, JSON.stringify(merged, null, 1), { mode: 0o600 });
}
