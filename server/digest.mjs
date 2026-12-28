// Daily digest: pure builders (no I/O), shared by scripts/digest.mjs and the tests.
// Input is a list of library rows (as returned by db.publicRow); output is a Markdown document,
// a self-contained HTML page, and message chunks sized for Slack and WhatsApp.

import { soften } from './clean.mjs';
import { KINDS, displayKind } from './interests.mjs';

const KIND_ORDER = KINDS;
const KIND_LABEL = { 'how-to': 'How-tos', recipe: 'Recipes', workout: 'Workouts', tool: 'Tools', fun: 'Fun', place: 'Places', idea: 'Ideas',
  reading: 'Reading', design: 'Design', money: 'Money', news: 'News', other: 'Other' };

export const SLACK_LIMIT = 3500;     // Slack truncates long webhook messages; stay well under its 4,000-char guidance
export const WHATSAPP_LIMIT = 1600;  // Twilio rejects WhatsApp bodies longer than 1,600 characters

const isWebUrl = u => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } };
// Key for deduplication: same page with or without www, a trailing slash or a #fragment.
export function urlKey(u) {
  const x = new URL(u);
  x.hash = '';
  return `${x.host.replace(/^www\./, '').toLowerCase()}${x.pathname.replace(/\/+$/, '')}${x.search}`;
}

// Everything the digest needs from one entry: note, creator, reel link and its resource links.
export function digestItem(r) {
  const e = r.entry || {};
  const links = [];
  for (const x of e.resources || []) if (isWebUrl(x.url)) links.push({ name: x.name, url: x.url, note: x.note || '' });
  for (const x of e.inspiration || []) if (isWebUrl(x.url)) links.push({ name: x.title, url: x.url, note: x.by ? `by ${x.by}` : '' });
  if (isWebUrl(e.creator?.url)) links.push({ name: `${e.creator.name || 'Creator'} (site)`, url: e.creator.url, note: 'creator' });
  const seen = new Set();
  const handle = (e.creator?.handle || r.handle || '').replace(/^@/, '');
  return {
    id: r.id, url: r.url, kind: displayKind(e.kind || r.kind), field: (e.field || '').trim(),
    title: soften(e.title || r.title || 'Untitled reel'),
    note: soften((e.one_line || '').trim()),
    creator: e.creator?.name || r.creator || '', handle,
    links: links.filter(l => { const k = urlKey(l.url); return seen.has(k) ? false : seen.add(k); }),
  };
}

export function buildDigest(rows, { date = new Date() } = {}) {
  const items = rows.map(digestItem)
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  const all = new Map();
  for (const it of items) for (const l of it.links) {
    const k = urlKey(l.url);
    if (all.has(k)) all.get(k).reels++; else all.set(k, { ...l, reels: 1 });
  }
  const links = [...all.values()].sort((a, b) => b.reels - a.reels || a.name.localeCompare(b.name));
  const day = localDate(date);
  const d = { day, items, links };
  return { ...d, markdown: toMarkdown(d), html: toHtml(d), slack: toSlack(d), whatsapp: toWhatsApp(d) };
}

export function localDate(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const groups = items => KIND_ORDER.map(k => [k, items.filter(i => i.kind === k)]).filter(([, xs]) => xs.length);
const who = it => [it.creator, it.handle && `@${it.handle}`].filter(Boolean).join(' ');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const summary = d => `${plural(d.items.length, 'reel')}, ${plural(d.links.length, 'link')}`;

// ---------- Markdown ----------
const mdText = s => String(s).replace(/([\\`*_[\]<>|])/g, '\\$1');
const mdLink = (label, url) => `[${mdText(label)}](${url.replace(/[()\s]/g, c => encodeURIComponent(c))})`;

function toMarkdown(d) {
  const out = [`# ReelShelf digest, ${d.day}`, '', `${summary(d)}.`, ''];
  for (const [kind, xs] of groups(d.items)) {
    out.push(`## ${KIND_LABEL[kind]}`, '');
    for (const it of xs) {
      out.push(`### ${mdLink(it.title, it.url)}`, '');
      if (it.note) out.push(mdText(it.note), '');
      out.push(`${who(it) ? `${mdText(who(it))} · ` : ''}${mdLink('Watch the reel', it.url)}`, '');
      for (const l of it.links) out.push(`- ${mdLink(l.name, l.url)}${l.note ? ` — ${mdText(l.note)}` : ''}`);
      if (it.links.length) out.push('');
    }
  }
  out.push('## All links', '');
  if (!d.links.length) out.push('No links in these reels.');
  for (const l of d.links) out.push(`- ${mdLink(l.name, l.url)}${l.reels > 1 ? ` (${l.reels} reels)` : ''}`);
  return out.join('\n').trimEnd() + '\n';
}

// ---------- HTML (one file, no external assets) ----------
const h = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const a = (label, url) => `<a href="${h(url)}" target="_blank" rel="noopener noreferrer">${h(label)}</a>`;

function toHtml(d) {
  const body = [];
  for (const [kind, xs] of groups(d.items)) {
    body.push(`<h2>${KIND_LABEL[kind]}</h2>`);
    for (const it of xs) {
      body.push(`<article><h3>${a(it.title, it.url)}</h3>`);
      if (it.note) body.push(`<p>${h(it.note)}</p>`);
      body.push(`<p class="meta">${who(it) ? `${h(who(it))} · ` : ''}${a('Watch the reel', it.url)}</p>`);
      if (it.links.length) body.push(`<ul>${it.links.map(l => `<li>${a(l.name, l.url)}${l.note ? ` <span>${h(l.note)}</span>` : ''}</li>`).join('')}</ul>`);
      body.push('</article>');
    }
  }
  body.push('<h2>All links</h2>', d.links.length
    ? `<ul class="all">${d.links.map(l => `<li>${a(l.name, l.url)}${l.reels > 1 ? ` <span>${l.reels} reels</span>` : ''}</li>`).join('')}</ul>`
    : '<p>No links in these reels.</p>');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>ReelShelf digest, ${h(d.day)}</title>
<style>
body{font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1d1d1f;background:#fff}
h1{font-size:1.6rem;margin-bottom:.2rem}h2{font-size:1.1rem;text-transform:uppercase;letter-spacing:.06em;color:#6e6e73;margin-top:2.2rem;border-bottom:1px solid #e5e5ea;padding-bottom:.3rem}
h3{font-size:1.05rem;margin:0 0 .3rem}article{margin:1.2rem 0}p{margin:.2rem 0}.meta{color:#6e6e73;font-size:.9rem}
ul{margin:.4rem 0;padding-left:1.2rem}li{margin:.15rem 0}li span{color:#6e6e73;font-size:.9rem}a{color:#0a63c9}
@media (prefers-color-scheme:dark){body{background:#111;color:#eee}h2{border-color:#333}a{color:#6cb2ff}}
</style></head><body>
<h1>ReelShelf digest, ${h(d.day)}</h1><p class="meta">${h(summary(d))}</p>
${body.join('\n')}
</body></html>
`;
}

// ---------- Messages ----------
// Packs blocks into messages of at most `limit` characters, splitting an oversized block by lines.
export function chunk(blocks, limit, sep = '\n\n') {
  const out = [];
  let cur = '';
  const pieces = [];
  for (const b of blocks) {
    if (b.length <= limit) { pieces.push(b); continue; }
    let part = '';
    for (const line of b.split('\n')) {
      const l = line.length > limit ? line.slice(0, limit - 1) + '…' : line;
      if (part && part.length + 1 + l.length > limit) { pieces.push(part); part = l; } else part = part ? `${part}\n${l}` : l;
    }
    if (part) pieces.push(part);
  }
  for (const p of pieces) {
    if (cur && cur.length + sep.length + p.length > limit) { out.push(cur); cur = p; } else cur = cur ? cur + sep + p : p;
  }
  if (cur) out.push(cur);
  return out;
}

const slackText = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const slackLink = (label, url) => `<${url.replace(/[<>|]/g, c => encodeURIComponent(c))}|${slackText(label).replace(/\|/g, '¦')}>`;

function toSlack(d) {
  const blocks = [`*ReelShelf digest, ${d.day}* · ${summary(d)}`];
  for (const it of d.items) {
    const lines = [`*${slackLink(it.title, it.url)}*${it.handle ? ` · @${slackText(it.handle)}` : ''}`];
    if (it.note) lines.push(slackText(it.note));
    if (it.links.length) lines.push(it.links.map(l => slackLink(l.name, l.url)).join(' · '));
    blocks.push(lines.join('\n'));
  }
  return chunk(blocks, SLACK_LIMIT);
}

// WhatsApp shows bare URLs as links; keep each reel to a few short lines.
function toWhatsApp(d) {
  const blocks = [`*ReelShelf digest, ${d.day}*\n${summary(d)}`];
  d.items.forEach((it, i) => {
    const lines = [`*${i + 1}. ${it.title}*${it.handle ? ` (@${it.handle})` : ''}`];
    if (it.note) lines.push(it.note);
    lines.push(`Reel: ${it.url}`);
    for (const l of it.links) lines.push(`• ${l.name}: ${l.url}`);
    blocks.push(lines.join('\n'));
  });
  return chunk(blocks, WHATSAPP_LIMIT);
}

// Caps the number of messages; the last one says how much is left in the document.
export function capMessages(msgs, max, rest) {
  if (!max || msgs.length <= max) return msgs;
  return [...msgs.slice(0, max - 1), `…${msgs.length - max + 1} more message(s) not sent. ${rest}`];
}
