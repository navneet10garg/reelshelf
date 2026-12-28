// The owner's profile: what they save (taste), what is waiting (backlog) and a playful persona card.
// Everything is computed from the local database. Only the persona step calls the AI engine, and it sees
// note titles, fields and topics that passed the sensitive-topic filter below, never captions or media.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config, paths } from './config.mjs';
import { displayKind } from './interests.mjs';

// Topics that never appear in the profile or reach the persona prompt: violence, sex, health distress,
// substances, politics, religion and tragedy. The profile is the aspirational, funny side people show off.
export const SENSITIVE = /\b(kill\w*|murder\w*|violen\w*|weapon\w*|guns?|shoot\w*|blood\w*|gore|war|terror\w*|abuse\w*|assault\w*|crime\w*|criminal|death|dead|dying|die[sd]?|suicid\w*|self[- ]?harm\w*|sex\w*|erotic\w*|nsfw|nud\w*|porn\w*|onlyfans|fetish\w*|lingerie|drug\w*|alcohol\w*|drunk|cocaine|weed|vape\w*|cancer|tumou?r\w*|disease\w*|illness\w*|sick\w*|hospital\w*|surgery|injur\w*|pain|disorder\w*|depress\w*|anxiety|panic|trauma\w*|grief|mental health|diagnos\w*|symptom\w*|medic\w*|therapy|rehab|accident\w*|disaster\w*|politic\w*|election\w*|religio\w*|gambl\w*|betting|diet pills?|weight loss)\b/i;
export const isSafe = s => !SENSITIVE.test(String(s || ''));

const monthKey = d => (/^\d{4}-\d\d/.test(d || '') ? d.slice(0, 7) : null);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = k => (k ? `${MONTHS[+k.slice(5, 7) - 1]}${k.slice(0, 4) === String(new Date().getFullYear()) ? '' : ` ${k.slice(0, 4)}`}` : '');

const fieldName = e => String(e.field || '').trim() || { 'how-to': 'How-tos', recipe: 'Recipes', workout: 'Workouts', tool: 'Tools', place: 'Places', idea: 'Ideas', reading: 'Reading', design: 'Design', money: 'Money', news: 'News', deal: 'Deals', fun: 'Fun', other: 'Other' }[displayKind(e.kind)];

// Notes the profile may use: written, and neither the title nor any topic is sensitive.
export const safeNotes = rows => rows.filter(r => r.status === 'done' && r.entry && isSafe(r.entry.title) && isSafe(r.entry.one_line) && (r.entry.topics || []).every(isSafe));

export function taste(rows) {
  const notes = safeNotes(rows);
  const count = (xs) => { const m = new Map(); for (const x of xs) if (x) m.set(x, (m.get(x) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  const fields = count(notes.map(r => fieldName(r.entry))).slice(0, 6).map(([name, n]) => ({ name, n, pct: Math.round((n / notes.length) * 100) }));
  const topics = count(notes.flatMap(r => (r.entry.topics || []).map(t => t.toLowerCase().trim())).filter(isSafe)).slice(0, 14).map(([name, n]) => ({ name, n }));
  const kinds = count(notes.map(r => displayKind(r.entry.kind))).map(([name, n]) => ({ name, n }));
  const creators = count(notes.map(r => r.entry.creator?.name || r.creator)).slice(0, 5).map(([name, n]) => ({ name, n }));
  const months = count(rows.map(r => monthKey(r.upload_date))).sort((a, b) => a[0].localeCompare(b[0])).slice(-12).map(([month, n]) => ({ month, label: monthName(month), n }));
  const formats = { reels: rows.filter(r => r.media === 'video').length, carousels: rows.filter(r => r.media === 'images').length };
  const links = notes.reduce((a, r) => a + r.entry.resources.filter(x => x.url).length, 0);
  return { notes: notes.length, fields, topics, kinds, creators, months, formats, links };
}

export function backlog(rows) {
  const waiting = rows.filter(r => r.status === 'queued' || r.status === 'working');
  const byMonth = new Map();
  for (const r of waiting) { const k = monthKey(r.upload_date); if (k) byMonth.set(k, (byMonth.get(k) || 0) + 1); }
  const top = [...byMonth].sort((a, b) => b[1] - a[1])[0];
  return {
    waiting: waiting.length, skipped: rows.filter(r => r.status === 'skipped').length, failed: rows.filter(r => r.status === 'failed').length,
    saved: rows.length, topMonth: top ? { month: top[0], label: monthName(top[0]), n: top[1] } : null,
  };
}

// ---- Persona card ---------------------------------------------------------------------------------

export const PERSONA_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['title', 'bio', 'prompts', 'vibes'],
  properties: {
    title: { type: 'string', description: '2 to 6 words, a playful archetype' },
    bio: { type: 'string', description: 'one or two short sentences, under 200 characters' },
    prompts: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'object', additionalProperties: false, required: ['q', 'a'], properties: { q: { type: 'string' }, a: { type: 'string' } } } },
    vibes: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string' } },
  },
};

export const PERSONA_QUESTIONS = ['My ideal Sunday', 'Most likely to', 'Green flag'];

export function personaPrompt(t, notes) {
  const titles = notes.slice(0, 40).map(r => `- ${r.entry.title} (${fieldName(r.entry)})`).join('\n');
  return `You write a playful dating-app style profile card for someone, based only on the posts they saved on Instagram. It describes who they want to be: the ambitious, curious, funny side people like to show. It is for them to enjoy and share.

Their saved notes (title and field):
${titles}

Top fields: ${t.fields.map(f => `${f.name} ${f.pct}%`).join(', ')}
Top topics: ${t.topics.slice(0, 10).map(x => x.name).join(', ')}

Write:
- title: a 2 to 6 word archetype, warm and witty ("The Weekend Chef With Startup Dreams").
- bio: one or two short sentences in second person, under 200 characters, affectionate teasing, specific to the notes.
- prompts: answer exactly these three, in this order, each answer under 90 characters: ${PERSONA_QUESTIONS.map(q => `"${q}"`).join(', ')}.
- vibes: three single words or short phrases.

Rules: flattering and kind; never mention health, body, weight, appearance, money troubles, relationships, sexuality, religion, politics, violence or anything sad; never name real people, creators or brands; never claim facts about their life beyond what they save; no hashtags; at most one emoji in total.`;
}

const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
// Returns a cleaned persona, or null if anything in it trips the filter or the shape is wrong.
export function checkPersona(p) {
  if (!p || typeof p !== 'object') return null;
  const out = {
    title: clip(p.title, 60), bio: clip(p.bio, 220),
    prompts: (Array.isArray(p.prompts) ? p.prompts : []).slice(0, 3).map((x, i) => ({ q: PERSONA_QUESTIONS[i], a: clip(x?.a, 110) })),
    vibes: (Array.isArray(p.vibes) ? p.vibes : []).slice(0, 3).map(v => clip(v, 24)).filter(Boolean),
  };
  if (!out.title || !out.bio || out.prompts.length !== 3 || out.prompts.some(x => !x.a)) return null;
  const all = [out.title, out.bio, ...out.prompts.map(x => x.a), ...out.vibes].join(' ');
  if (!isSafe(all) || /https?:|@\w/.test(all)) return null;
  return out;
}

// A persona written from templates, used before the AI has run, if it fails, or if it said something off.
export function fallbackPersona(t) {
  const f = t.fields.map(x => x.name), top = f[0] || 'Good ideas', second = f[1];
  const topic = t.topics[0]?.name || top.toLowerCase();
  const titleBy = { fun: 'Professional Joy Collector', recipes: 'The Weekend Chef', 'cooking & recipes': 'The Weekend Chef', travel: 'The Itinerary Architect', 'fitness & health': 'The Morning Routine Optimist', 'tech & ai': 'The Tab-Hoarding Builder', 'design & creativity': 'The Moodboard Maximalist', 'money & investing': 'The Spreadsheet Romantic' };
  const title = titleBy[top.toLowerCase()] || `The ${top.replace(/\b([a-z])/g, c => c.toUpperCase())} Enthusiast`;
  return {
    title,
    bio: `Saves ${topic} like it's a personality trait${second ? `, with a soft spot for ${second.toLowerCase()}` : ''}. Will absolutely get to them all this weekend.`,
    prompts: [
      { q: PERSONA_QUESTIONS[0], a: `Coffee, zero plans and a fresh batch of ${topic}.` },
      { q: PERSONA_QUESTIONS[1], a: `Send you something about ${topic} with no context.` },
      { q: PERSONA_QUESTIONS[2], a: `Actually opens the things they save. Mostly.` },
    ],
    vibes: ['Curious', 'Ambitious', 'Professional saver'],
    fallback: true,
  };
}

export async function writePersona(rows, ask) {
  const t = taste(rows), notes = safeNotes(rows);
  if (notes.length < 3) return { ...fallbackPersona(t), basis: notes.length };
  const dir = join(paths.work, '_profile'); mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    const raw = await ask({ task: 'triage', prompt: personaPrompt(t, notes), schema: PERSONA_SCHEMA, model: config.triageModel, cwd: dir, timeoutMs: 3 * 60 * 1000 });
    const ok = checkPersona(raw);
    if (ok) return { ...ok, basis: notes.length, at: new Date().toISOString() };
  } catch { /* fall through to the template */ }
  return { ...fallbackPersona(t), basis: notes.length };
}
