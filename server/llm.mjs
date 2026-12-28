// One entry point for the two AI steps (triage, entry). `config.llm` picks the engine:
//   'claude' (default): Claude Code CLI on the user's Claude plan, unchanged (server/claude.mjs).
//   'local': free mode. An open model in Ollama on this machine, and a free keyless web search for links.
//   'api': any OpenAI-compatible server (LM Studio, llama.cpp, OpenRouter, OpenAI, Gemini, Groq, Mistral...).
//          It gets the same text-only prompts as free mode.
// All return the same JSON shapes, so the rest of the app does not know which one ran.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { config, ROOT } from './config.mjs';
import { askClaude } from './claude.mjs';
import { resolveLinks } from './freesearch.mjs';
import { KINDS, interestsBlock, fillPrompt } from './interests.mjs';
import { isLocalHost } from './settings.mjs';

export function ask({ prompt, schema, model, cwd, web = false, timeoutMs, task = 'triage', interests = config.interests }) {
  if (config.llm !== 'local' && config.llm !== 'api') return askClaude({ prompt, schema, model, cwd, web, timeoutMs });
  return task === 'entry' ? localEntry({ schema, cwd, web, timeoutMs, interests }) : localJson({ prompt, schema, timeoutMs });
}

// ---- Is the AI itself unavailable? ------------------------------------------------------------
// The queue uses this to pause AI steps instead of failing every post when the engine is down or out of quota.
// Returns { kind: 'limit' | 'down' | 'auth', reason, until? } or null for an ordinary, per-post error.
export function engineTrouble(message) {
  const m = String(message || '');
  if (/usage limit|limit reached|rate.?limit|too many requests|\b429\b|insufficient_quota|quota|credit balance|out of credits|overloaded|\b529\b/i.test(m)) {
    const epoch = m.match(/\|(\d{10})\b/); // Claude Code's "usage limit reached|<reset time>"
    const until = epoch ? Number(epoch[1]) * 1000 : null;
    return { kind: 'limit', reason: 'Your AI plan has hit its usage limit.', until: until && until > Date.now() && until < Date.now() + 864e5 ? until : null };
  }
  if (/Ollama is not reachable|is not downloaded \(run: ollama pull/i.test(m)) return { kind: 'down', reason: 'The free local model is not running. Start Ollama (brew services start ollama).' };
  if (/claude CLI: not installed/i.test(m)) return { kind: 'down', reason: 'Claude Code is not installed on this computer.' };
  if (/not logged in|please run \/login|invalid api key|authentication_error|did not accept the API key/i.test(m)) return { kind: 'auth', reason: 'The AI did not accept the login or API key. Check it in Settings.' };
  if (/could not reach .* \(is the server running|ECONNREFUSED|fetch failed|ENOTFOUND/i.test(m)) return { kind: 'down', reason: 'The AI server is not reachable. Is it running, and is the address right?' };
  if (/has no model called|Other model is not set up/i.test(m)) return { kind: 'auth', reason: 'The AI model is not set up. Check the model name in Settings.' };
  return null;
}

// ---- Ollama ----------------------------------------------------------------------------------

// One local request at a time: a 7B model uses most of the machine, and parallel calls only queue
// inside Ollama while their timeouts run. The timeout starts when this call's turn comes.
let turn = Promise.resolve();
// The text engines (free mode and "other model") share the same prompts; only the transport differs.
export const chat = opts => (config.llm === 'api' ? apiChat(opts) : ollamaChat(opts));
const parseLoose = content => {
  try { return JSON.parse(content); }
  catch { // Small models sometimes wrap the JSON in prose or a code fence: take the outermost object.
    const m = String(content).match(/\{[\s\S]*\}/);
    try { return m ? JSON.parse(m[0]) : {}; } catch { return {}; }
  }
};
function serial(fn) { const next = turn.then(fn); turn = next.catch(() => {}); return next; }

export async function ollamaChat({ prompt, schema, timeoutMs = 10 * 60 * 1000, numCtx = 8192 }) {
  return serial(async () => {
    let res;
    try {
      res = await fetch(`${config.ollamaUrl.replace(/\/$/, '')}/api/chat`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({ model: config.localModel, messages: [{ role: 'user', content: prompt }], format: schema,
          stream: false, keep_alive: '10m', options: { temperature: 0.1, num_ctx: numCtx } }),
      });
    } catch (e) {
      if (e.name === 'TimeoutError') throw new Error(`local model timed out after ${Math.round(timeoutMs / 1000)}s`);
      throw new Error(`Ollama is not reachable at ${config.ollamaUrl} (start it with: brew services start ollama)`);
    }
    const body = await res.text();
    if (!res.ok) {
      if (/not found/i.test(body)) throw new Error(`local model ${config.localModel} is not downloaded (run: ollama pull ${config.localModel})`);
      throw new Error(`Ollama ${res.status}: ${body.slice(0, 300)}`);
    }
    return parseLoose(JSON.parse(body).message?.content || '');
  });
}

// ---- Any OpenAI-compatible server -------------------------------------------------------------

// Servers differ in how they enforce JSON: try a JSON schema, then plain JSON mode, then nothing.
// The schema is also written into the prompt, and repair() tidies whatever comes back.
const FORMATS = schema => [{ type: 'json_schema', json_schema: { name: 'answer', schema, strict: false } }, { type: 'json_object' }, null];
let formatAt = 0, formatFor = ''; // remember what this server accepted
export async function apiChat({ prompt, schema, timeoutMs = 10 * 60 * 1000 }) {
  const base = String(config.apiBaseUrl || '').replace(/\/$/, '');
  if (formatFor !== base + config.apiModel) { formatFor = base + config.apiModel; formatAt = 0; }
  if (!base || !config.apiModel) throw new Error('Other model is not set up: add its address and model name in Settings');
  const host = new URL(base).hostname;
  const run = async () => {
    const content = `${prompt}\n\nReply with one JSON object only, no prose, matching this JSON schema:\n${JSON.stringify(schema)}`;
    for (let i = formatAt; i < 3; i++) {
      const format = FORMATS(schema)[i];
      let res;
      try {
        res = await fetch(`${base}/chat/completions`, {
          method: 'POST', signal: AbortSignal.timeout(timeoutMs), redirect: 'error',
          headers: { 'content-type': 'application/json', ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}) },
          body: JSON.stringify({ model: config.apiModel, messages: [{ role: 'user', content }], temperature: 0.1, ...(format ? { response_format: format } : {}) }),
        });
      } catch (e) {
        if (e.name === 'TimeoutError') throw new Error(`the model at ${host} timed out after ${Math.round(timeoutMs / 1000)}s`);
        throw new Error(`could not reach ${host} (is the server running, and is the address right?)`);
      }
      const body = await res.text();
      if (res.status === 401 || res.status === 403) throw new Error(`${host} did not accept the API key`);
      if (res.status === 404 && /model/i.test(body)) throw new Error(`${host} has no model called ${config.apiModel}`);
      if (res.status === 400 && format && i < 2) { formatAt = i + 1; continue; } // this server does not take that JSON mode
      if (!res.ok) throw new Error(`${host} answered ${res.status}: ${body.replace(/\s+/g, ' ').slice(0, 200)}`);
      let msg; try { msg = JSON.parse(body).choices?.[0]?.message?.content; } catch {}
      return parseLoose(msg || '');
    }
    return {};
  };
  // A server on this computer gets one request at a time, like Ollama; a hosted API can take a few.
  return isLocalHost(host) ? serial(run) : run();
}

async function localJson({ prompt, schema, timeoutMs }) {
  return repair(await chat({ prompt, schema, timeoutMs: Math.max(timeoutMs || 0, 3 * 60 * 1000) }), schema);
}

// ---- Minimal schema repair: a sloppy local answer must never crash the pipeline ----------------

const typesOf = s => (Array.isArray(s.type) ? s.type : [s.type]);
export function repair(v, s) {
  if (!s || typeof s !== 'object') return v;
  const types = typesOf(s);
  if (v == null && types.includes('null')) return null;
  if (s.enum) {
    const hit = s.enum.find(e => String(e).toLowerCase() === String(v ?? '').trim().toLowerCase());
    return hit ?? (s.enum.includes('other') ? 'other' : s.enum[s.enum.length - 1]);
  }
  if (types.includes('object')) {
    const obj = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    const out = {};
    for (const [k, ps] of Object.entries(s.properties || {})) {
      if (k in obj || (s.required || []).includes(k)) out[k] = repair(obj[k], ps);
    }
    return out;
  }
  if (types.includes('array')) return (Array.isArray(v) ? v : []).map(x => repair(x, s.items)).filter(x => x !== undefined);
  if (types.includes('boolean')) return typeof v === 'boolean' ? v : /^(true|yes|1)$/i.test(String(v ?? ''));
  if (types.includes('number') || types.includes('integer')) return Number.isFinite(+v) ? +v : 0;
  if (types.includes('string')) return v == null ? (types.includes('null') ? null : '') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return v;
}

// ---- Local entry writing ------------------------------------------------------------------------

const read = (dir, f) => { try { return readFileSync(join(dir, f), 'utf8'); } catch { return ''; } };
const clip = (s, n) => (s.length > n ? s.slice(0, n) + '\n[...cut]' : s);

// ocr.txt as [{frame, text}], from "--- NAME ---" sections.
export function parseOcr(txt) {
  const parts = String(txt || '').split(/^--- (.+?) ---$/m); // ['', name, text, name, text, ...]
  const out = [];
  for (let i = 1; i < parts.length; i += 2) {
    const text = (parts[i + 1] || '').trim();
    if (text) out.push({ frame: parts[i].trim(), text });
  }
  return out;
}

// Screen text for the prompt: frames of one reel repeat the same lines, so keep each line once.
export function ocrForPrompt(sections) {
  const seen = new Set(), lines = [];
  for (const s of sections) for (const l of s.text.split('\n')) {
    const k = l.trim().toLowerCase();
    if (k.length < 2 || seen.has(k)) continue;
    seen.add(k); lines.push(l.trim());
  }
  return lines.join('\n');
}

// The model only writes what a text model can: no inspiration, key frames or creator (filled here).
function modelSchema(schema) {
  const drop = ['inspiration', 'key_frames', 'creator'];
  const properties = Object.fromEntries(Object.entries(schema.properties).filter(([k]) => !drop.includes(k)));
  return { ...schema, properties, required: schema.required.filter(k => !drop.includes(k)) };
}

async function localEntry({ schema, cwd, web, timeoutMs, interests }) {
  const info = (() => { try { return JSON.parse(read(cwd, 'info.json')); } catch { return {}; } })();
  const palette = (() => { try { return JSON.parse(read(cwd, 'palette.json')).overall || []; } catch { return []; } })();
  const ocr = parseOcr(read(cwd, 'ocr.txt'));
  const transcript = read(cwd, 'transcript.txt').trim();
  const prompt = fillPrompt(readFileSync(join(ROOT, 'prompts', 'entry-local.md'), 'utf8'), {
    INTERESTS: interestsBlock(interests),
    CREATOR: `${info.creator || ''} (@${info.handle || ''})`,
    MEDIA: info.text ? (info.platform === 'reddit' ? 'Reddit post or comment (text)' : 'X post (text)') : info.images ? 'photo or carousel post (slides)' : 'video reel',
    CAPTION: clip(info.caption || '(no caption)', info.text ? 12000 : 3000),
    TRANSCRIPT: clip(transcript || '(none)', 9000),
    OCR: clip(ocrForPrompt(ocr) || '(none)', 7000),
    PALETTE: palette.join(', ') || '(none)',
  });

  const raw = await chat({ prompt, schema: modelSchema(schema), timeoutMs: timeoutMs || 15 * 60 * 1000, numCtx: 12288 });
  const entry = repair({ ...raw, inspiration: [], key_frames: [], creator: { name: info.creator || '', handle: info.handle || '', url: null } }, schema);

  if (!KINDS.includes(entry.kind)) entry.kind = 'other'; // repair already maps unknown kinds; keep it explicit
  entry.field = String(entry.field || '').trim().slice(0, 60);
  entry.topics = [...new Set(entry.topics.map(t => t.trim().toLowerCase()).filter(Boolean))].slice(0, 6);
  // A URL counts only if it is written in the post itself; anything else a small model "remembers" is looked up.
  const source = `${info.caption || ''}\n${transcript}\n${ocr.map(s => s.text).join('\n')}`;
  for (const r of entry.resources) if (r.url && !source.includes(r.url.replace(/^https?:\/\//, '').replace(/\/$/, ''))) r.url = null;
  // A deal's product links come from the creator (caption, bio), never a search: that keeps their code and commission.
  if (entry.relevant && web) await resolveLinks(entry.kind === 'deal' ? entry.resources.filter(r => !['product', 'website', 'other', 'app'].includes(r.kind)) : entry.resources);

  // Thumbnails: the frames with the most text on screen (a text model cannot look at them).
  const frames = existsSync(join(cwd, 'frames')) ? readdirSync(join(cwd, 'frames')) : [];
  entry.key_frames = ocr.filter(s => frames.includes(s.frame)).sort((a, b) => b.text.length - a.text.length).slice(0, 3).map(s => s.frame);
  return entry;
}

// For the setup screen: can we reach the server, does the key work, and does it list the model?
export async function apiState() {
  const base = String(config.apiBaseUrl || '').replace(/\/$/, '');
  if (!base || !config.apiModel) return { up: false, model: false, models: [], error: 'Add the address and model name' };
  try {
    const res = await fetch(`${base}/models`, { signal: AbortSignal.timeout(5000), redirect: 'error',
      headers: config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {} });
    if (res.status === 401 || res.status === 403) return { up: true, model: false, models: [], error: 'The server did not accept the API key' };
    if (!res.ok) return { up: true, model: true, models: [] }; // some servers have no model list; the first note will tell
    const ids = ((await res.json()).data || []).map(m => String(m.id)).slice(0, 500);
    const want = config.apiModel;
    const ok = !ids.length || ids.some(i => i === want || i === `models/${want}` || i.endsWith(`/${want}`));
    return { up: true, model: ok, models: ids.slice(0, 200), error: ok ? null : `This server has no model called ${want}` };
  } catch { return { up: false, model: false, models: [], error: 'Could not reach that address' }; }
}
