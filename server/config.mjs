// All settings come from environment variables (see .env.example).
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = (k, d) => (process.env[k] ?? '').trim() || d;
const num = (k, d) => { const v = Number(env(k, '')); return env(k, '') !== '' && Number.isFinite(v) ? v : d; };

export const config = {
  host: env('HOST', '127.0.0.1'),
  port: num('PORT', 4747),
  accessToken: env('ACCESS_TOKEN', ''),
  dataDir: resolve(ROOT, env('DATA_DIR', 'data')),
  modelsDir: resolve(ROOT, env('MODELS_DIR', 'models')),

  maxAgeDays: num('MAX_AGE_DAYS', 0),          // 0 = whole backlog
  pauseSeconds: num('PAUSE_SECONDS', 15),      // between Instagram downloads (randomised)
  analyzeConcurrency: num('ANALYZE_CONCURRENCY', 3),

  cookiesFromBrowser: env('COOKIES_FROM_BROWSER', ''),
  gallerydl: env('GALLERY_DL_BIN', 'gallery-dl'),
  ytdlp: env('YTDLP_BIN', 'yt-dlp'),
  python: resolve(ROOT, env('PYTHON_BIN', '.venv/bin/python')),

  claude: env('CLAUDE_BIN', 'claude'),
  triageModel: env('TRIAGE_MODEL', 'haiku'),
  entryModel: env('ENTRY_MODEL', 'sonnet'),

  // Daily digest and its delivery channels (each optional).
  digestTime: env('DIGEST_TIME', '08:00'),             // HH:MM local: send the digest
  digestProcessTime: env('DIGEST_PROCESS_TIME', '02:00'), // HH:MM local: work through the queue
  slackWebhookUrl: env('SLACK_WEBHOOK_URL', ''),
  twilioAccountSid: env('TWILIO_ACCOUNT_SID', ''),
  twilioAuthToken: env('TWILIO_AUTH_TOKEN', ''),
  whatsappFrom: env('TWILIO_WHATSAPP_FROM', ''),
  whatsappTo: env('WHATSAPP_TO', ''),                   // one number, or several separated by commas
  whatsappMaxMessages: num('WHATSAPP_MAX_MESSAGES', 10),
};

export const paths = {
  db: join(config.dataDir, 'reelshelf.db'),
  media: join(config.dataDir, 'media'),   // kept: a few key frames per entry
  work: join(config.dataDir, 'work'),     // temporary: video, frames, transcript
  digests: join(config.dataDir, 'digests'), // daily digest documents
  logs: join(config.dataDir, 'logs'),       // scheduled job output
};
