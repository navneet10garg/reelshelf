// Settings come from environment variables (see .env.example), then from data/settings.json, which the
// app's Settings screen writes. Values saved in the app win, so most people never need to edit .env.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeInterests, checkInterests } from './interests.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = (k, d) => (process.env[k] ?? '').trim() || d;
const num = (k, d) => { const v = Number(env(k, '')); return env(k, '') !== '' && Number.isFinite(v) ? v : d; };

export const config = {
  host: env('HOST', '127.0.0.1'),
  port: num('PORT', 4747),
  accessToken: env('ACCESS_TOKEN', ''),
  dataDir: resolve(ROOT, env('DATA_DIR', 'data')),
  demo: env('DEMO', '') === '1',                         // the example library: read-only, never touches Instagram or an AI
  modelsDir: resolve(ROOT, env('MODELS_DIR', 'models')),

  // What to keep: a list of interests (Settings, or INTERESTS="Cooking & recipes, Travel"). Empty = anything practical.
  interests: (l => { const e = checkInterests(l); if (e) console.warn(`[config] INTERESTS ignored: ${e}`); return e ? [] : l; })(normalizeInterests(env('INTERESTS', ''))),

  maxAgeDays: num('MAX_AGE_DAYS', 0),          // 0 = whole backlog
  pauseSeconds: num('PAUSE_SECONDS', 15),      // between Instagram downloads (randomised)
  analyzeConcurrency: num('ANALYZE_CONCURRENCY', 3),

  cookiesFromBrowser: env('COOKIES_FROM_BROWSER', process.platform === 'win32' ? 'firefox' : 'chrome'), // browser on this machine that is logged in to Instagram
  instagramUser: env('INSTAGRAM_USER', ''),         // whose Saved list to import
  autoSyncHours: num('AUTO_SYNC_HOURS', 6),          // check Saved for new posts this often (0 = off)
  gallerydl: env('GALLERY_DL_BIN', 'gallery-dl'),
  ytdlp: env('YTDLP_BIN', 'yt-dlp'),
  python: resolve(ROOT, env('PYTHON_BIN', process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python')),

  claude: env('CLAUDE_BIN', 'claude'),
  triageModel: env('TRIAGE_MODEL', 'haiku'),
  entryModel: env('ENTRY_MODEL', 'sonnet'),

  // Free mode: LLM=local runs both AI steps on an open model in Ollama on this machine ($0, slower, less precise).
  llm: env('LLM', 'claude'),                            // claude | local | api
  ollamaUrl: env('OLLAMA_URL', 'http://127.0.0.1:11434'),
  localModel: env('LOCAL_MODEL', 'qwen2.5:7b'),
  // Any other model: LLM=api talks to an OpenAI-compatible server (LM Studio, OpenRouter, OpenAI, Gemini, Groq, Mistral...).
  apiBaseUrl: env('LLM_BASE_URL', ''),                 // e.g. http://127.0.0.1:1234/v1 or https://openrouter.ai/api/v1
  apiModel: env('LLM_MODEL', ''),
  apiKey: env('LLM_API_KEY', ''),                       // not needed for servers on this computer

  // The digest (daily, weekly or fortnightly) and its delivery channels (each optional).
  digestEnabled: env('DIGEST_ENABLED', '') === '1', // the running app sends the digest daily at digestTime
  digestTime: env('DIGEST_TIME', '08:00'),             // HH:MM local: send the digest
  digestEvery: env('DIGEST_EVERY', 'day'),             // day, week or fortnight
  digestDay: env('DIGEST_DAY', 'sun'),                 // for week and fortnight: mon, tue, wed, thu, fri, sat or sun
  digestProcessTime: env('DIGEST_PROCESS_TIME', '02:00'), // HH:MM local: work through the queue
  slackWebhookUrl: env('SLACK_WEBHOOK_URL', ''),
  twilioAccountSid: env('TWILIO_ACCOUNT_SID', ''),
  twilioAuthToken: env('TWILIO_AUTH_TOKEN', ''),
  whatsappFrom: env('TWILIO_WHATSAPP_FROM', ''),
  whatsappTo: env('WHATSAPP_TO', ''),                   // one number, or several separated by commas
  whatsappMaxMessages: num('WHATSAPP_MAX_MESSAGES', 10),
  smtpHost: env('SMTP_HOST', ''),                       // e.g. smtp.gmail.com
  smtpPort: num('SMTP_PORT', 465),                      // 465 (TLS) or 587 (STARTTLS)
  smtpUser: env('SMTP_USER', ''),
  smtpPass: env('SMTP_PASS', ''),                       // for Gmail, an app password
  mailFrom: env('MAIL_FROM', ''),                       // defaults to SMTP_USER
  mailTo: env('MAIL_TO', ''),                           // one address, or several separated by commas
};

// Keys the Settings screen may change (and that data/settings.json may hold).
// Types: string, number, boolean, list (an array of short strings).
export const EDITABLE = {
  interests: 'list',
  instagramUser: 'string', cookiesFromBrowser: 'string', autoSyncHours: 'number',
  llm: 'string', localModel: 'string', apiBaseUrl: 'string', apiModel: 'string', apiKey: 'string',
  digestEnabled: 'boolean', digestTime: 'string', digestEvery: 'string', digestDay: 'string',
  slackWebhookUrl: 'string', smtpHost: 'string', smtpPort: 'number', smtpUser: 'string', smtpPass: 'string',
  mailFrom: 'string', mailTo: 'string',
  twilioAccountSid: 'string', twilioAuthToken: 'string', whatsappFrom: 'string', whatsappTo: 'string',
};
export const SECRETS = ['slackWebhookUrl', 'smtpPass', 'twilioAuthToken', 'apiKey'];
export const settingsFile = join(config.dataDir, 'settings.json');
if (existsSync(settingsFile)) {
  try {
    const saved = JSON.parse(readFileSync(settingsFile, 'utf8'));
    for (const [k, t] of Object.entries(EDITABLE)) {
      if (t === 'list') { if (Array.isArray(saved[k]) && !checkInterests(saved[k])) config[k] = saved[k]; }
      else if (typeof saved[k] === t) config[k] = saved[k];
    }
  } catch (e) { console.warn(`[settings] could not read ${settingsFile}: ${e.message}`); }
}

export const paths = {
  db: join(config.dataDir, 'reelshelf.db'),
  media: join(config.dataDir, 'media'),   // kept: a few key frames per entry
  work: join(config.dataDir, 'work'),     // temporary: video, frames, transcript
  digests: join(config.dataDir, 'digests'), // daily digest documents
  logs: join(config.dataDir, 'logs'),       // scheduled job output
  thumbs: join(config.dataDir, 'thumbs'),   // small covers for the post picker, one folder per account
};
