'use strict';
// Unsavely home: the personal page a connected owner lands on. Loaded before app.js and uses its helpers
// (esc, entries, state, opened, ...) at call time. Everything here is computed on this machine; the
// persona card text comes from /api/profile, which filters sensitive topics before and after the AI.

// Field colours, matching the k-* classes in app.css, for the avatar and charts.
const KIND_COLOR = { 'how-to': '#8A6440', recipe: '#E4692E', workout: '#1E9E62', tool: '#2B5BE6', place: '#1E86C8', idea: '#C2410C', reading: '#B8860B', design: '#D9407D', money: '#7B5BD6', news: '#0F766E', fun: '#DB2777', other: '#738196' };

// ---------- Habits kept in this browser only ----------
const today = () => new Date().toLocaleDateString('en-CA');
function readDays() { try { return JSON.parse(localStorage.getItem('rs.days') || '[]'); } catch { return []; } }
function noteReadToday() { const d = readDays(); if (d[d.length - 1] !== today()) { d.push(today()); try { localStorage.setItem('rs.days', JSON.stringify(d.slice(-400))); } catch {} } }
function streak() {
  const set = new Set(readDays()); let n = 0; const d = new Date();
  if (!set.has(today())) d.setDate(d.getDate() - 1);
  while (set.has(d.toLocaleDateString('en-CA'))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

// ---------- Avatar: a generated mark from the owner's top fields, nothing fetched ----------
function hashStr(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function topColors() {
  const m = new Map(); for (const r of entries()) { const k = kindOf(r.entry); m.set(k, (m.get(k) || 0) + 1); }
  const cs = [...m].sort((a, b) => b[1] - a[1]).map(([k]) => KIND_COLOR[k]);
  return [cs[0] || '#2B5BE6', cs[1] || '#F5C84C', cs[2] || '#7B5BD6'];
}
function avatarSvg(name, size = 88) {
  const [a, b, c] = topColors(), h = hashStr(name || 'you'), rot = h % 360, r1 = 26 + (h % 9), r2 = 18 + ((h >> 4) % 10);
  const letter = esc((String(name || '?').replace(/^@/, '').match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase());
  return `<svg class="me-avatar" width="${size}" height="${size}" viewBox="0 0 100 100" role="img" aria-label="Your avatar">
    <defs><linearGradient id="ag${h}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${c}"/></linearGradient>
    <clipPath id="ac${h}"><circle cx="50" cy="50" r="50"/></clipPath></defs>
    <g clip-path="url(#ac${h})"><rect width="100" height="100" fill="url(#ag${h})"/>
    <g class="orbit" transform="rotate(${rot} 50 50)"><circle cx="${22 + (h % 20)}" cy="${24 + ((h >> 3) % 18)}" r="${r1}" fill="${b}" opacity=".85"/><circle cx="${72 - ((h >> 5) % 14)}" cy="${76 - ((h >> 7) % 14)}" r="${r2}" fill="#fff" opacity=".22"/></g></g>
    <text x="50" y="50" dy=".35em" text-anchor="middle" font-family="-apple-system,Helvetica,Arial" font-weight="700" font-size="40" fill="#fff">${letter}</text></svg>`;
}

// ---------- Recommendations ----------
function recommended(limit = 10) {
  const all = entries(), byCreator = new Map();
  for (const r of all) { const k = (r.handle || r.entry.creator?.name || '').toLowerCase(); byCreator.set(k, (byCreator.get(k) || 0) + 1); }
  const hasLikes = all.some(r => r.likes > 0);
  const score = r => (hasLikes ? Math.log10((r.likes || 0) + 1) * 2 : 0) + (opened.has(r.id) ? 0 : 3)
    + r.entry.resources.filter(x => x.url).length * 0.6 + Math.min(r.entry.takeaways.length, 8) * 0.25
    + ((byCreator.get((r.handle || r.entry.creator?.name || '').toLowerCase()) || 1) - 1) * 0.8;
  return { hasLikes, list: all.slice().sort((a, b) => score(b) - score(a)).slice(0, limit) };
}
const fmtLikes = n => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K` : String(n));
const fmtDur = s => (s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');

// ---------- Lenses: quick ways into the library ----------
const READ_KINDS = ['book', 'article', 'newsletter', 'paper', 'course'];
const COMPUTER_KINDS = ['tool', 'repo', 'website', 'app', 'model', 'design'];
const LENSES = [
  ['new', 'New to you', r => !opened.has(r.id)],
  ['quick', 'Quick watch', r => (r.media === 'video' && r.duration > 0 && r.duration <= 40) || r.entry.takeaways.length <= 3],
  ['computer', 'Computer time', r => r.entry.resources.some(x => x.url && COMPUTER_KINDS.includes(x.kind)) || ['tool', 'design'].includes(kindOf(r.entry))],
  ['reading', 'Reading list', r => r.entry.resources.some(x => READ_KINDS.includes(x.kind)) || kindOf(r.entry) === 'reading'],
  ['project', 'Weekend projects', r => ['recipe', 'workout', 'how-to'].includes(kindOf(r.entry)) && r.entry.takeaways.length >= 5],
  ['liked', 'Most liked', r => r.likes > 0],
  ['carousel', 'Carousels', r => r.media === 'images'],
  ['links', 'Has links', r => r.entry.resources.some(x => x.url)],
];
const lensFn = k => (LENSES.find(l => l[0] === k) || [])[2];
function lensRow() {
  const all = entries().filter(inColl);
  const items = LENSES.map(([k, label, fn]) => [k, label, all.filter(fn).length]).filter(([k, , n]) => n > 0 && (n < all.length || k === 'new' || state.lens === k));
  if (!items.length) return '';
  return `<div class="lenses" role="group" aria-label="Quick filters">${items.map(([k, label, n]) => `<button type="button" class="lens l-${k}" data-lens="${k}" aria-pressed="${state.lens === k}"><i></i>${label}<span>${n}</span></button>`).join('')}</div>`;
}

// ---------- Side shelf: books, reads, study and tools pulled out of every note ----------
const SHELF_GROUPS = [['Books', ['book']], ['Articles & blogs', ['article', 'newsletter']], ['Study & courses', ['course', 'paper', 'video', 'channel']], ['Tools & sites', ['tool', 'app', 'website', 'repo', 'model', 'product']], ['Places', ['place']]];
function shelfRail(list) {
  const res = allResources(list);
  const groups = SHELF_GROUPS.map(([t, ks]) => [t, res.filter(x => ks.includes(x.kind))]).filter(([, xs]) => xs.length);
  if (!groups.length) return '';
  return `<aside class="rail-shelf" aria-label="Your shelf">
    <h2>Your shelf</h2><p>Everything your saves point to, in one place.</p>
    ${groups.map(([t, xs]) => `<section><h3>${t} <span>${xs.length}</span></h3><ul>${xs.slice(0, 5).map(x => `<li>${x.url ? ext(x.url, x.name) : esc(x.name)}<small>from <a href="#" data-id="${esc(x.from[0].id)}">${esc(x.from[0].entry.title)}</a></small></li>`).join('')}</ul>
      ${xs.length > 5 ? `<button class="link" type="button" data-goto="resources">All ${xs.length}</button>` : ''}</section>`).join('')}
  </aside>`;
}

// ---------- Smart lines ----------
function greeting() { const h = new Date().getHours(); return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }
function smartLines() {
  const p = state.profile, b = p?.backlog || {}, all = entries(), unread = all.filter(r => !opened.has(r.id));
  const week = all.filter(r => unread.includes(r) && Date.now() - Date.parse(r.added_at || 0) < 7 * 864e5).length;
  const lines = [], ctas = [];
  if (b.waiting && !isDraft() && b.topMonth && b.topMonth.n >= 3) lines.push(`${b.topMonth.n} saved ${b.topMonth.n === 1 ? 'post' : 'posts'} from ${b.topMonth.label} ${b.topMonth.n === 1 ? 'is' : 'are'} still being read.`);
  else if (b.waiting && isDraft()) lines.push(`${b.waiting} ${b.waiting === 1 ? 'save waits' : 'saves wait'} until you resume this account.`);
  else if (b.waiting) lines.push(`${b.waiting} more ${b.waiting === 1 ? 'save is' : 'saves are'} being read right now.`);
  if (unread.length) lines.push(week && week < unread.length ? `${week} of your ${unread.length} new notes arrived this week.` : `${unread.length} ${unread.length === 1 ? 'note is' : 'notes are'} waiting for you to open.`);
  else lines.push("You've opened every note. That's rarer than you'd think.");
  if (unread.length) ctas.push(`<button class="btn" type="button" data-backlog>${unread.length > 5 ? 'Clear your backlog' : 'Read what\'s new'}</button>`);
  else ctas.push('<button class="btn" type="button" data-sync>Check for new saves</button>');
  ctas.push('<button class="btn ghost" type="button" data-goto="library">Browse everything</button>');
  const head = unread.length ? [`${unread.length} new to you.`, `${all.length} on your shelf.`] : ['All caught up.', `${all.length} on your shelf.`];
  return { head, lines, ctas };
}

// ---------- Persona card ----------
function personaCard() {
  const p = state.profile; if (!p) return '<article class="persona loading"><div class="shimmer"></div></article>';
  const per = p.persona || {}, user = p.user || 'you';
  const top = p.taste.fields.slice(0, 3);
  return `<article class="persona" id="personaCard">
    <div class="persona-top">${avatarSvg(user, 76)}<div><b>@${esc(user)}</b><span>${esc(per.title || '')}</span></div></div>
    <p class="bio">${esc(per.bio || '')}</p>
    <div class="prompts">${(per.prompts || []).map(x => `<div class="prompt"><small>${esc(x.q)}</small><p>${esc(x.a)}</p></div>`).join('')}</div>
    <div class="vibes">${(per.vibes || []).map(v => `<span>${esc(v)}</span>`).join('')}${top.map(f => `<span class="pct">${esc(f.name)} ${f.pct}%</span>`).join('')}</div>
    <footer>${p.writing ? '<span class="writing"><span class="spin"></span>Writing your card…</span>'
      : per.enabled ? `<span>Written by AI from your note titles.</span><button class="link" type="button" data-persona="rewrite">Rewrite</button><button class="link" type="button" data-persona="off">Turn off</button>`
      : `<span>A starter card. Want one written about you?</span><button class="link" type="button" data-persona="write">Write my card with AI</button>`}
      <button class="btn ghost small" type="button" data-share>Save as image</button></footer>
  </article>`;
}

// ---------- Taste view ----------
function tasteView() {
  const t = state.profile?.taste; if (!t || !t.notes) return '';
  const max = Math.max(...t.months.map(m => m.n), 1);
  const fmt = t.formats, totalF = (fmt.reels + fmt.carousels) || 1;
  return `<section class="taste"><div class="sechead"><h2>What you save</h2><p>Built from ${t.notes} notes. Some topics are left out on purpose.</p></div>
    <div class="taste-grid">
      <div class="tcard t-fields"><h3>Your top fields</h3>${t.fields.map((f, i) => `<div class="fbar"><span>${esc(f.name)}</span><i data-w="${f.pct}" data-i="${i}"></i><b>${f.pct}%</b></div>`).join('')}${t.creators?.length ? `<h3>Creators you save most</h3><ol class="topc">${t.creators.map(c => `<li><span class="mono">${monogram(c.name)}</span>${esc(c.name)}<small>${c.n}</small></li>`).join('')}</ol>` : ''}</div>
      <div class="tcard t-topics"><h3>Topics you keep coming back to</h3><div class="bubbles">${t.topics.map((x, i) => `<button type="button" class="bubble" data-topic="${esc(x.name)}" data-s="${Math.min(3, Math.ceil(x.n / Math.max(1, t.topics[0].n / 3)))}">${esc(x.name)}<span>${x.n}</span></button>`).join('')}</div></div>
      <div class="tcard t-formats"><h3>How it arrives</h3><div class="split-bar"><i data-w="${Math.round((fmt.reels / totalF) * 100)}"></i></div>
        <div class="legend"><span><b>${fmt.reels}</b> reels</span><span><b>${fmt.carousels}</b> photo posts and carousels</span></div>
        <h3>Links found</h3><p class="bignum">${t.links}</p></div>
      <div class="tcard t-months"><h3>When those posts were made</h3><div class="spark">${t.months.map(m => `<div class="col" title="${esc(m.label)}: ${m.n}"><i data-h="${Math.round((m.n / max) * 100)}"></i><small>${esc(m.label.slice(0, 3))}</small></div>`).join('')}</div></div>
    </div></section>`;
}

// ---------- The home view ----------
function viewHome(list) {
  if (!entries().length) return viewLibrary(list);
  const s = smartLines(), rec = recommended(), st = streak(), all = entries(), read = all.filter(r => opened.has(r.id)).length;
  const pct = Math.round((read / all.length) * 100);
  return `<div class="home">
  <section class="home-hero">
    <div class="hello">
      <p class="greet">${greeting()}${state.profile?.user ? `, @${esc(state.profile.user)}` : ''}</p>
      <h1 class="stack small"><span>${esc(s.head[0])}</span><span>${esc(s.head[1])}</span></h1>
      <ul class="smart">${s.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>
      <div class="btns">${s.ctas.join('')}</div>
    </div>
    ${personaCard()}
  </section>

  <section class="loop">
    <div class="tile backlog-tile"><svg viewBox="0 0 120 120" class="meter" aria-hidden="true"><circle cx="60" cy="60" r="50"/><circle class="fill" cx="60" cy="60" r="50" pathLength="100" data-p="${pct}"/></svg>
      <div><b>${read} of ${all.length}</b><span>notes opened</span>${read < all.length ? '<button class="link" type="button" data-backlog>Keep going</button>' : ''}</div></div>
    <div class="tile"><b class="big">${st}</b><div><b>${st === 1 ? 'day' : 'days'} in a row</b><span>${st ? 'Open one note a day to keep it.' : 'Open a note today to start a streak.'}</span></div></div>
    <div class="tile"><b class="big">${state.profile?.backlog?.waiting ?? 0}</b><div><b>being read</b><span>${state.profile?.backlog?.skipped ? `${state.profile.backlog.skipped} skipped as off-topic.` : 'New saves are picked up automatically.'}</span><button class="link" type="button" data-goto="queue">See progress</button></div></div>
  </section>

  ${shelfTiles()}

  <section class="recs"><div class="sechead"><h2>${rec.hasLikes ? 'Most liked in your saves' : 'Picked for you'}</h2><p>${rec.hasLikes ? 'The posts other people loved most, unopened ones first.' : 'Unopened notes with the most to take away, from creators you save often.'}</p></div>
    <div class="rec-rail">${rec.list.map((r, i) => { const e = r.entry, f = e.key_frames?.[0];
      return `<article class="rec k-${kindOf(e)}" data-open="${esc(r.id)}" tabindex="0" role="button">
        <div class="rthumb${f ? ' has-img' : ''}" data-tone-host>${f ? `<img alt="" loading="lazy" data-tone src="${mediaSrc(r, f)}">` : `<span>${esc(e.takeaways[0]?.point || e.one_line)}</span>`}<em>${i + 1}</em>
          <span class="badges">${r.likes > 0 ? `<span>♥ ${fmtLikes(r.likes)}</span>` : ''}<span>${r.media === 'images' ? 'Carousel' : fmtDur(r.duration) || 'Reel'}</span></span>${opened.has(r.id) ? '' : '<span class="new"></span>'}</div>
        <h3>${esc(e.title)}</h3><small>${esc(fieldOf(e))}</small></article>`; }).join('')}</div></section>

  ${tasteView()}

  <section class="home-actions"><div class="sechead"><h2>Keep your shelf growing</h2></div><div class="action-grid">
    <button type="button" class="action" data-sync><b>Check for new saves</b><span>Look at your newest saves on ${siteName()} now.</span></button>
    <button type="button" class="action" data-more><b>Read older saves</b><span>Go further back in your saved list, as many as you like.</span></button>
    <button type="button" class="action" data-topics><b>Change your topics</b><span>${esc((state.settings?.interests || []).join(', ') || 'Keeping anything useful')}</span></button>
    <button type="button" class="action" data-digest><b>${state.settings?.digestEnabled ? 'Your digest' : 'Get a digest'}</b><span>New notes from every account, by collection: daily, weekly or every two weeks.</span></button>
    <button type="button" class="action" data-goto="about"><b>How Unsavely works</b><span>The tour, the privacy promise and the install command.</span></button>
  </div></section>
  </div>`;
}

// Runs after the home view is in the page: animates numbers and bars, and wires its buttons.
function bindHome() {
  const root = $('#main .home'); if (!root) return;
  requestAnimationFrame(() => {
    root.querySelectorAll('[data-w]').forEach(el => el.style.setProperty('--w', `${el.dataset.w}%`));
    root.querySelectorAll('[data-h]').forEach((el, i) => { el.style.setProperty('--h', `${Math.max(4, el.dataset.h)}%`); el.style.setProperty('--i', i); });
    root.querySelectorAll('[data-i]').forEach(el => el.style.setProperty('--i', el.dataset.i));
    root.querySelectorAll('.meter .fill').forEach(el => el.style.setProperty('--p', el.dataset.p));
    root.classList.add('in');
  });
  toneImages(root);
}

// Text laid over a picture must stay readable on any picture: measure how bright the lower part of
// each image is (where the overlays sit) and let CSS pick light or dark ink for that card.
function toneImages(root) {
  root.querySelectorAll('img[data-tone]').forEach(img => {
    const host = img.closest('[data-tone-host]'); if (!host) return;
    const go = () => { const L = brightness(img); if (L != null) host.dataset.tone = L > .62 ? 'light' : L < .38 ? 'dark' : 'mid'; };
    img.complete && img.naturalWidth ? go() : img.addEventListener('load', go, { once: true });
  });
}
function brightness(img) {
  try {
    const c = document.createElement('canvas'); c.width = c.height = 16;
    const g = c.getContext('2d', { willReadFrequently: true }), w = img.naturalWidth, h = img.naturalHeight;
    g.drawImage(img, 0, h * .55, w, h * .45, 0, 0, 16, 16);
    const d = g.getImageData(0, 0, 16, 16).data; let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += .2126 * d[i] + .7152 * d[i + 1] + .0722 * d[i + 2];
    return sum / (d.length / 4) / 255;
  } catch { return null; }
}

async function loadProfile() {
  try { state.profile = await api('/api/profile'); state.profileStamp = Date.now(); } catch { /* the home page still works without it */ }
  if (state.view === 'home' && state.step == null) { lastSig = ''; render(); }
}

// A shareable image of the persona card, drawn locally. Nothing is uploaded.
async function sharePersona() {
  const p = state.profile; if (!p) return;
  const per = p.persona, W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), [a, b, cc] = topColors();
  const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0A1322'); bg.addColorStop(1, '#173055'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const blob = (x, y, r, col, al) => { g.globalAlpha = al; g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.globalAlpha = 1; };
  blob(900, 160, 260, a, .35); blob(160, 1180, 300, cc, .3);
  const av = g.createLinearGradient(80, 90, 240, 250); av.addColorStop(0, a); av.addColorStop(1, cc); g.fillStyle = av; g.beginPath(); g.arc(160, 170, 80, 0, 7); g.fill();
  blob(130, 140, 34, b, .9);
  g.fillStyle = '#fff'; g.font = '700 72px -apple-system,Helvetica,Arial'; g.textAlign = 'center'; g.fillText((p.user || '?')[0].toUpperCase(), 160, 196);
  g.textAlign = 'left'; g.font = '600 36px -apple-system,Helvetica,Arial'; g.fillStyle = '#B3C0D4'; g.fillText(`@${p.user || 'me'}`, 280, 150);
  const wrap = (text, x, y, max, lh) => { const words = String(text).split(' '); let line = ''; for (const w of words) { const t = line ? `${line} ${w}` : w; if (g.measureText(t).width > max && line) { g.fillText(line, x, y); y += lh; line = w; } else line = t; } g.fillText(line, x, y); return y + lh; };
  g.fillStyle = '#fff'; g.font = '700 54px -apple-system,Helvetica,Arial'; let y = wrap(per.title, 280, 215, 720, 62);
  g.font = '400 40px Georgia,serif'; g.fillStyle = '#E8EEF8'; y = wrap(per.bio, 80, Math.max(y + 60, 380), 920, 54) + 30;
  for (const pr of per.prompts) {
    g.fillStyle = 'rgba(255,255,255,.08)'; g.beginPath(); g.roundRect(70, y - 10, 940, 190, 30); g.fill();
    g.fillStyle = '#8392A9'; g.font = '600 28px -apple-system,Helvetica,Arial'; g.fillText(pr.q, 110, y + 40);
    g.fillStyle = '#fff'; g.font = '600 40px -apple-system,Helvetica,Arial'; wrap(pr.a, 110, y + 100, 860, 48); y += 220;
  }
  g.fillStyle = '#F5C84C'; g.font = '700 32px -apple-system,Helvetica,Arial'; g.fillText('Unsavely', 80, H - 70);
  g.fillStyle = '#8392A9'; g.font = '500 28px -apple-system,Helvetica,Arial'; g.fillText('what my saved posts say about me', 260, H - 70);
  c.toBlob(bl => { const u = URL.createObjectURL(bl), l = document.createElement('a'); l.href = u; l.download = `reelshelf-${p.user || 'me'}.png`; l.click(); setTimeout(() => URL.revokeObjectURL(u), 4000); toast('Image saved to your Downloads'); });
}
