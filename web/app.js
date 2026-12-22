'use strict';
// ReelShelf web app. Plain JavaScript, no build step, no third-party code.
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const href = u => (/^https?:\/\//i.test(u || '') ? esc(u) : '');
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const ext = (u, text) => (href(u) ? `<a href="${href(u)}" target="_blank" rel="noopener noreferrer">${esc(text || hostOf(u))}</a>` : esc(text || ''));
const KINDS = [['ai', 'AI'], ['tech', 'Tech'], ['product', 'Product'], ['design', 'Design'], ['article', 'Articles'], ['other', 'Other']];
const KIND_LABEL = Object.fromEntries(KINDS);
const STAGE_LABEL = { download: 'Downloading', triage: 'Checking topic', perceive: 'Reading frames and speech', analyze: 'Researching links' };

const state = { reels: new Map(), queue: null, view: 'library', kind: new Set(), topic: new Set(), q: '' };
const entries = () => [...state.reels.values()].filter(r => r.status === 'done' && r.entry);

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}
function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), 3200); }

// ---------- Filtering shared by all views ----------
function hay(r) {
  if (!r._hay) {
    const e = r.entry;
    r._hay = [e.title, e.one_line, e.creator?.name, e.creator?.handle, e.kind, ...(e.topics || []),
      ...e.takeaways.map(t => `${t.point} ${t.detail || ''}`), ...e.resources.map(x => `${x.name} ${x.note || ''}`),
      ...(e.inspiration || []).map(i => `${i.title} ${i.by} ${i.borrow}`)].join(' ').toLowerCase();
  }
  return r._hay;
}
function matches(r) {
  const e = r.entry;
  if (state.kind.size && !state.kind.has(e.kind)) return false;
  if (state.topic.size && !(e.topics || []).some(t => state.topic.has(t.toLowerCase()))) return false;
  if (state.q && !state.q.toLowerCase().split(/\s+/).every(w => hay(r).includes(w))) return false;
  return true;
}
function chipRow(rowSel, items, set) {
  const row = $(rowSel); row.querySelectorAll('.chip').forEach(n => n.remove());
  for (const [value, label, n] of items) {
    const b = document.createElement('button');
    b.className = 'chip'; b.type = 'button'; b.setAttribute('aria-pressed', set.has(value));
    b.innerHTML = `${esc(label)}<span class="n">${n}</span>`;
    b.onclick = () => { set.has(value) ? set.delete(value) : set.add(value); render(); };
    row.append(b);
  }
}
function buildFilters() {
  const all = entries();
  const kc = new Map(), tc = new Map();
  for (const r of all) {
    kc.set(r.entry.kind, (kc.get(r.entry.kind) || 0) + 1);
    for (const t of r.entry.topics || []) { const k = t.toLowerCase(); tc.set(k, (tc.get(k) || 0) + 1); }
  }
  chipRow('#rowKind', KINDS.filter(([k]) => kc.get(k)).map(([k, l]) => [k, l, kc.get(k)]), state.kind);
  const min = all.length < 40 ? 1 : 2;
  chipRow('#rowTopic', [...tc].filter(([t, n]) => n >= min || state.topic.has(t)).sort((a, b) => b[1] - a[1]).slice(0, 28).map(([t, n]) => [t, t, n]), state.topic);
}

// ---------- Views ----------
const thumb = (r, n = 2) => (r.entry.key_frames || []).slice(0, n).map(f => `<img loading="lazy" alt="" src="/media/${encodeURIComponent(r.id)}/${encodeURIComponent(f)}">`).join('');

function viewLibrary(list) {
  if (!state.reels.size) return `<section class="welcome"><h2>Turn your saved reels into a library you can use</h2>
    <p>Import your Instagram Saved list. Each tech, AI, product or design reel becomes a short entry with its key points, every tool, model, video and article it recommends (with links), and design details. Everything else is skipped.</p>
    <button class="btn" data-open-add type="button">Import saved reels</button></section>`;
  if (!list.length) return `<p class="empty">${entries().length ? 'Nothing matches these filters.' : 'No entries yet. Reels are being processed: see Queue.'}</p>`;
  return `<div class="grid">${list.map(r => {
    const e = r.entry;
    return `<article class="card" data-id="${esc(r.id)}" tabindex="0" role="button">
      ${e.key_frames?.length ? `<div class="thumb">${thumb(r)}</div>` : ''}
      <span class="kindtag">${esc(KIND_LABEL[e.kind] || e.kind)}</span>
      <h2>${esc(e.title)}</h2>
      <p class="one">${esc(e.one_line)}</p>
      <div class="meta">${esc(e.creator?.name || r.creator || '')}${e.resources.length ? ` · ${e.resources.length} links` : ''}${e.inspiration?.length ? ` · ${e.inspiration.length} inspiration` : ''}</div>
    </article>`;
  }).join('')}</div>`;
}

function allResources(list) {
  const byKey = new Map();
  for (const r of list) for (const x of r.entry.resources) {
    const key = (x.url || x.name).toLowerCase().replace(/\/$/, '');
    if (!byKey.has(key)) byKey.set(key, { ...x, from: [] });
    byKey.get(key).from.push(r);
  }
  return [...byKey.values()].sort((a, b) => b.from.length - a.from.length || a.name.localeCompare(b.name));
}
function viewResources(list) {
  const res = allResources(list);
  if (!res.length) return '<p class="empty">No resources yet.</p>';
  const groups = new Map();
  for (const x of res) { if (!groups.has(x.kind)) groups.set(x.kind, []); groups.get(x.kind).push(x); }
  const order = ['tool', 'model', 'repo', 'website', 'video', 'channel', 'course', 'article', 'newsletter', 'paper', 'book', 'design', 'person', 'other'];
  return [...groups].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([k, xs]) => `<section class="panel"><h2>${esc(k[0].toUpperCase() + k.slice(1))}s <span class="badge">${xs.length}</span></h2><ul class="res">${xs.map(x => `<li>
    <span class="rn">${x.url ? ext(x.url, x.name) : esc(x.name)}</span><span class="from">${x.url ? esc(hostOf(x.url)) : 'no link found'}</span>
    <span class="from">from ${x.from.slice(0, 3).map(r => `<a href="#" data-id="${esc(r.id)}">${esc(r.entry.title)}</a>`).join(', ')}${x.from.length > 3 ? ` +${x.from.length - 3}` : ''}</span>
    ${x.note ? `<span class="rnote">${esc(x.note)}</span>` : ''}</li>`).join('')}</ul></section>`).join('');
}

function viewInspiration(list) {
  const items = list.flatMap(r => (r.entry.inspiration || []).map(i => ({ ...i, r })));
  if (!items.length) return '<p class="empty">Inspiration links appear here from design reels.</p>';
  return `<div class="insp">${items.map(i => `<div class="ic"><small>${esc(i.platform || hostOf(i.url))} · ${esc(i.by)}</small>${ext(i.url, i.title)}<p>${esc(i.borrow)}</p>
    <small>from <a href="#" data-id="${esc(i.r.id)}">${esc(i.r.entry.title)}</a></small></div>`).join('')}</div>`;
}

function viewCreators(list) {
  const by = new Map();
  for (const r of list) {
    const c = r.entry.creator || {}; const key = (c.handle || r.handle || c.name || '?').replace(/^@/, '').toLowerCase();
    if (!by.has(key)) by.set(key, { c, handle: key, items: [] });
    by.get(key).items.push(r);
  }
  const rows = [...by.values()].sort((a, b) => b.items.length - a.items.length);
  if (!rows.length) return '<p class="empty">No creators yet.</p>';
  return `<div class="insp">${rows.map(x => `<div class="ic"><div class="creator"><strong>${esc(x.c.name || x.handle)}</strong><small>${x.items.length} saved</small></div>
    <small>${ext(`https://www.instagram.com/${encodeURIComponent(x.handle)}/`, '@' + x.handle)}${x.c.url ? ' · ' + ext(x.c.url) : ''}</small>
    <ul>${x.items.map(r => `<li><a href="#" data-id="${esc(r.id)}">${esc(r.entry.title)}</a></li>`).join('')}</ul></div>`).join('')}</div>`;
}

function viewQueue() {
  const all = [...state.reels.values()];
  const c = state.queue?.counts || {};
  const by = s => all.filter(r => r.status === s);
  const working = by('processing'), waiting = by('queued'), failed = by('failed'), skipped = by('skipped');
  const stageCount = st => waiting.filter(r => (r.step || 'download') === st).length;
  const held = state.queue?.holdUntil > Date.now() ? `<p class="hint">Instagram asked us to slow down. Downloads resume at ${new Date(state.queue.holdUntil).toLocaleTimeString()}.</p>` : '';
  return `<section class="panel"><h2>Progress</h2><div class="stats">
      <div class="stat"><b>${c.done || 0}</b><span>in library</span></div>
      <div class="stat"><b>${(c.waiting || 0) + (c.working || 0)}</b><span>to go</span></div>
      <div class="stat"><b>${c.skipped || 0}</b><span>skipped</span></div>
      <div class="stat"><b>${c.failed || 0}</b><span>failed</span></div></div>
      <p class="hint">Waiting: ${stageCount('download')} to download · ${stageCount('triage')} to check · ${stageCount('perceive')} to read · ${stageCount('analyze')} to research</p>${held}
      <button class="btn ghost small" id="pauseBtn" type="button">${state.queue?.paused ? 'Resume' : 'Pause'}</button>
      ${failed.length ? '<button class="btn ghost small" id="retryAll" type="button">Retry failed</button>' : ''}</section>
    ${working.length ? `<section class="panel"><h2>Working on</h2>${working.map(r => `<div class="qrow"><span>${esc(r.title || r.creator || r.id)}</span><span class="why">${esc(STAGE_LABEL[r.step] || r.step)}…</span></div>`).join('')}</section>` : ''}
    ${failed.length ? `<section class="panel"><h2>Failed</h2>${failed.map(r => `<div class="qrow"><span>${ext(r.url, r.creator || r.id)} <span class="why">${esc(r.error || '')}</span></span><button class="link" data-retry="${esc(r.id)}">Retry</button></div>`).join('')}</section>` : ''}
    ${skipped.length ? `<section class="panel"><details><summary>Skipped (${skipped.length})</summary>${skipped.slice().reverse().map(r => `<div class="qrow"><span>${ext(r.url, r.creator || r.id)} <span class="why">${esc(r.skip_reason || '')}</span></span><button class="link" data-force="${esc(r.id)}">Process anyway</button></div>`).join('')}</details></section>` : ''}`;
}

function render() {
  document.querySelectorAll('.tabs button').forEach(b => b.toggleAttribute('aria-current', b.dataset.view === state.view));
  const showControls = state.view !== 'queue' && entries().length > 0;
  $('#controls').hidden = !showControls;
  if (showControls) buildFilters();
  const list = entries().filter(matches).sort((a, b) => (b.upload_date || '').localeCompare(a.upload_date || ''));
  const v = { library: viewLibrary, resources: viewResources, inspiration: viewInspiration, creators: viewCreators, queue: viewQueue }[state.view];
  $('#main').innerHTML = v(list);
  $('#count').textContent = `${list.length} of ${entries().length} entries`;
  const c = state.queue?.counts || {};
  $('#total').textContent = entries().length ? `${entries().length} entries` : '';
  const togo = (c.waiting || 0) + (c.working || 0);
  $('#queueBadge').hidden = !togo; $('#queueBadge').textContent = togo;
  bindView();
}
let renderTimer;
const renderSoon = () => { clearTimeout(renderTimer); renderTimer = setTimeout(render, 250); };

function bindView() {
  $('#main').querySelectorAll('[data-open-add]').forEach(b => { b.onclick = openAdd; });
  const p = $('#pauseBtn'); if (p) p.onclick = async () => { state.queue = await api('/api/queue', { method: 'POST', body: JSON.stringify({ paused: !state.queue.paused }) }); render(); };
  const ra = $('#retryAll'); if (ra) ra.onclick = async () => { await api('/api/queue', { method: 'POST', body: JSON.stringify({ retryFailed: true }) }); await load(); };
}
$('#main').addEventListener('click', async e => {
  const retry = e.target.dataset.retry || e.target.dataset.force;
  if (retry) {
    e.preventDefault();
    try { await api(`/api/reels/${retry}/retry`, { method: 'POST', body: JSON.stringify({ force: !!e.target.dataset.force }) }); toast('Queued'); } catch (err) { toast(err.message); }
    return;
  }
  const link = e.target.closest('a[data-id]');
  if (link) { e.preventDefault(); openReader(link.dataset.id); return; }
  if (e.target.closest('a')) return;
  const card = e.target.closest('.card');
  if (card) openReader(card.dataset.id);
});
$('#main').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('card')) { e.preventDefault(); openReader(e.target.dataset.id); } });
document.querySelectorAll('.tabs button').forEach(b => { b.onclick = () => { state.view = b.dataset.view; history.replaceState(null, '', b.dataset.view === 'library' ? '/' : `/#${b.dataset.view}`); render(); window.scrollTo(0, 0); }; });

// ---------- Entry reader ----------
function openReader(id) {
  const r = state.reels.get(id); if (!r || !r.entry) return;
  const e = r.entry, d = e.design || {};
  $('#readerMeta').textContent = [KIND_LABEL[e.kind], e.creator?.name, r.upload_date].filter(Boolean).join(' · ');
  $('#readerDelete').dataset.id = id;
  const sec = (t, body) => (body ? `<h2>${t}</h2>${body}` : '');
  const resources = e.resources.length ? `<ul class="res">${e.resources.map(x => `<li><span class="rk">${esc(x.kind)}</span><span class="rn">${x.url ? ext(x.url, x.name) : esc(x.name)}</span>${x.url ? '' : '<span class="from">no link found</span>'}${x.note ? `<span class="rnote">${esc(x.note)}</span>` : ''}</li>`).join('')}</ul>` : '';
  const design = [
    d.palette?.length && `<div class="swatches">${d.palette.map(c => `<div class="sw"><i data-color="${esc(c.hex)}"></i><code>${esc(c.hex)}</code><small>${esc(c.role)}</small></div>`).join('')}</div>`,
    d.typography?.length && `<h3>Typography</h3><ul>${d.typography.map(t => `<li><strong>${esc(t.typeface)}</strong>: ${esc(t.role)}</li>`).join('')}</ul>`,
    d.techniques?.length && `<h3>Techniques</h3><ul>${d.techniques.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`,
    d.tools?.length && `<h3>Tools</h3><p>${d.tools.map(esc).join(' · ')}</p>`].filter(Boolean).join('');
  const insp = e.inspiration?.length ? `<div class="insp">${e.inspiration.map(i => `<div class="ic"><small>${esc(i.platform || hostOf(i.url))} · ${esc(i.by)}</small>${ext(i.url, i.title)}<p>${esc(i.borrow)}</p></div>`).join('')}</div>` : '';
  $('#readerBody').innerHTML = `<div class="prose">
    ${e.key_frames?.length ? `<div class="frames">${thumb(r, 4)}</div>` : ''}
    <h1>${esc(e.title)}</h1><p class="one">${esc(e.one_line)}</p>
    ${sec('Key points', `<ol class="takeaways">${e.takeaways.map(t => `<li><strong>${esc(t.point)}</strong>${t.detail ? `<span>${esc(t.detail)}</span>` : ''}</li>`).join('')}</ol>`)}
    ${sec('Links and resources', resources)}
    ${sec('Design details', design)}
    ${sec('Inspiration', insp)}
    <p class="links">${ext(r.url, 'Original reel on Instagram ↗')}${e.creator?.url ? ' · ' + ext(e.creator.url, `${e.creator.name || 'Creator'}'s site ↗`) : ''}</p></div>`;
  // Colour swatches are set through the DOM (inline style attributes are blocked by the page's CSP).
  $('#readerBody').querySelectorAll('[data-color]').forEach(el => { if (/^#[0-9a-f]{3,8}$/i.test(el.dataset.color)) el.style.background = el.dataset.color; });
  const dlg = $('#reader'); if (!dlg.open) dlg.showModal(); dlg.querySelector('.sheet').scrollTop = 0;
}
$('#readerDelete').onclick = async e => {
  const id = e.target.dataset.id;
  if (e.target.dataset.armed !== id) { e.target.dataset.armed = id; e.target.textContent = 'Click again to remove'; return; }
  try { await api(`/api/reels/${id}`, { method: 'DELETE' }); state.reels.delete(id); $('#reader').close(); render(); toast('Removed'); } catch (err) { toast(err.message); }
};
$('#reader').addEventListener('close', () => { $('#readerBody').innerHTML = ''; const d = $('#readerDelete'); d.dataset.armed = ''; d.textContent = 'Remove'; });
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d || e.target.hasAttribute('data-close')) d.close(); }));

// ---------- Adding reels ----------
async function addUrls(text) {
  const r = await api('/api/reels', { method: 'POST', body: JSON.stringify({ urls: text }) });
  await load();
  return [`${r.added} added`, r.existing && `${r.existing} already here`, r.invalid && `${r.invalid} not recognised`].filter(Boolean).join(', ');
}
function openAdd() { $('#addResult').textContent = ''; $('#add').showModal(); }
$('#openAdd').onclick = openAdd;
$('#addSubmit').onclick = async () => {
  const text = $('#addUrls').value.trim(); if (!text) return;
  $('#addSubmit').disabled = true;
  try { $('#addResult').textContent = await addUrls(text); $('#addUrls').value = ''; } catch (err) { $('#addResult').textContent = err.message; }
  finally { $('#addSubmit').disabled = false; }
};

// Bookmarklet: runs on instagram.com, scrolls the Saved grid, collects reel shortcodes and opens this app
// with them in the URL fragment (fragments are never sent to any server).
function bookmarkletSource(origin) {
  const fn = function () {
    if (!/(^|\.)instagram\.com$/.test(location.hostname) || !/\/saved\//.test(location.pathname)) {
      alert('Open Instagram → your profile → Saved → All posts, then click this bookmark again.'); return;
    }
    if (window.__rsBox) return;
    const found = new Map();
    const kindOf = a => { const l = [...a.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label')); return l.find(x => ['Clip', 'Video', 'Carousel'].includes(x)) || 'Other'; };
    const grab = () => document.querySelectorAll('a[href*="/p/"],a[href*="/reel/"]').forEach(a => {
      const m = a.getAttribute('href').match(/\/(?:p|reel)\/([A-Za-z0-9_-]+)/); if (!m) return;
      const k = kindOf(a); if (!found.has(m[1]) || found.get(m[1]) === 'Other') found.set(m[1], k);
    });
    const box = document.createElement('div'); window.__rsBox = box;
    box.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;width:300px;background:#1c1e22;color:#fff;font:14px/1.5 system-ui,sans-serif;border-radius:14px;padding:14px 16px;box-shadow:0 20px 50px rgba(0,0,0,.4)';
    box.innerHTML = '<b>ReelShelf</b><div id="rs-n" style="margin:6px 0 10px">Scrolling your saved posts…</div><button id="rs-send" style="background:#a6a1f0;color:#14122b;border:0;border-radius:8px;padding:7px 12px;font-weight:700;cursor:pointer">Send to ReelShelf</button> <button id="rs-x" style="background:none;color:#bbb;border:0;cursor:pointer">Cancel</button>';
    document.body.append(box);
    let stop = false;
    const pick = () => [...found].map(([id, k]) => (k === 'Clip' || k === 'Video' ? id : 'p.' + id));
    box.querySelector('#rs-x').onclick = () => { stop = true; box.remove(); window.__rsBox = null; };
    box.querySelector('#rs-send').onclick = () => {
      stop = true; grab();
      const ids = pick();
      window.open('__ORIGIN__/#import=' + ids.join(','), '_blank');
      box.querySelector('#rs-n').textContent = 'Sent ' + ids.length + ' links.';
      setTimeout(() => { box.remove(); window.__rsBox = null; }, 4000);
    };
    (async () => {
      let last = -1, idle = 0;
      while (!stop && idle < 10) {
        grab();
        box.querySelector('#rs-n').textContent = 'Found ' + pick().length + ' posts. Scrolling…';
        window.scrollBy(0, innerHeight * 0.85);
        await new Promise(r => setTimeout(r, 900));
        if (found.size === last) idle++; else { idle = 0; last = found.size; }
      }
      if (!stop) box.querySelector('#rs-n').textContent = 'Reached the end: ' + pick().length + ' reels ready.';
    })();
  };
  return 'javascript:' + encodeURIComponent('(' + fn.toString().replace('__ORIGIN__', origin) + ')()');
}
$('#bookmarklet').href = bookmarkletSource(location.origin);
$('#bookmarklet').addEventListener('click', e => { e.preventDefault(); toast('Drag this to your bookmarks bar, then click it on Instagram.'); });

function incoming() {
  const hash = new URLSearchParams(location.hash.slice(1));
  // Bookmarklet ids: "ID" for reels, "p.ID" for photo and carousel posts.
  if (hash.get('import')) return hash.get('import').split(',').map(s => s.match(/^(p\.)?([A-Za-z0-9_-]{5,})$/)).filter(Boolean).map(m => `https://www.instagram.com/${m[1] ? 'p' : 'reel'}/${m[2]}/`);
  const q = new URLSearchParams(location.search);
  return [q.get('url'), q.get('text'), q.get('title')].filter(Boolean).join(' ').match(/https?:\/\/\S*instagram\.com\/\S+/g) || [];
}
function handleIncoming() {
  const view = location.hash.slice(1);
  if (['resources', 'inspiration', 'creators', 'queue'].includes(view)) { state.view = view; render(); return; }
  const urls = incoming();
  if (!urls.length) return;
  history.replaceState(null, '', '/');
  const fresh = urls.filter(u => !state.reels.has((u.match(/\/(?:reels?|p|tv)\/([A-Za-z0-9_-]+)/) || [])[1]));
  if (urls.length === 1 && fresh.length === 1) { addUrls(urls[0]).then(toast).catch(e => toast(e.message)); return; }
  $('#importText').textContent = fresh.length ? `${urls.length} reels received from Instagram, ${fresh.length} new. Add them?` : `All ${urls.length} reels are already here.`;
  $('#importYes').hidden = !fresh.length;
  $('#importBanner').hidden = false;
  $('#importYes').onclick = async () => { $('#importYes').disabled = true; try { toast(await addUrls(fresh.join(' '))); } catch (e) { toast(e.message); } $('#importBanner').hidden = true; $('#importYes').disabled = false; };
  $('#importNo').onclick = () => { $('#importBanner').hidden = true; };
}

// ---------- Live updates ----------
function connect() {
  const es = new EventSource('/api/events');
  es.addEventListener('reel', e => { const d = JSON.parse(e.data); if (d.reel) state.reels.set(d.reel.id, d.reel); state.queue = d.queue; renderSoon(); });
  es.addEventListener('queue', e => {
    state.queue = JSON.parse(e.data);
    if (state.view === 'queue') renderSoon();
    else { const c = state.queue.counts; const n = c.waiting + c.working; $('#queueBadge').hidden = !n; $('#queueBadge').textContent = n; }
  });
  es.addEventListener('removed', e => { state.reels.delete(JSON.parse(e.data).id); renderSoon(); });
  es.onerror = () => { es.close(); setTimeout(() => load().then(connect), 4000); };
}

// ---------- Setup ----------
$('#openSetup').onclick = async () => {
  $('#setup').showModal();
  try {
    const s = await api('/api/status');
    $('#setupBody').innerHTML = `<h3>Components</h3><ul class="checks">${Object.entries(s.tools).map(([k, v]) => `<li><span>${esc(k)}</span><span class="${v ? 'ok' : 'bad'}">${v ? 'Ready' : 'Missing'}</span></li>`).join('')}</ul>
      <h3>How your data is handled</h3><p class="hint">Videos are downloaded from Instagram one at a time and deleted once processed. Frames, colours and speech are extracted on this machine. Entries are written by Claude (${esc(s.settings.entryModel)}) through your Claude Code CLI, which sees the frames and transcript of each relevant reel and searches the web for links. Off-topic reels are dropped after a caption check (${esc(s.settings.triageModel)}). Nothing is published.</p>
      <h3>Settings</h3><ul class="checks"><li><span>Date window</span><span>${s.settings.maxAgeDays ? s.settings.maxAgeDays + ' days' : 'whole backlog'}</span></li>
      <li><span>Instagram login from</span><span>${esc(s.settings.cookies || 'not set')}</span></li><li><span>Pause between downloads</span><span>~${s.settings.pauseSeconds} s</span></li></ul>
      <p class="hint">Edit <code>.env</code> and restart to change these.</p>`;
  } catch (e) { $('#setupBody').innerHTML = `<p class="bad">${esc(e.message)}</p>`; }
};

$('#q').addEventListener('input', e => { state.q = e.target.value.trim(); render(); });
$('#clear').onclick = () => { state.kind.clear(); state.topic.clear(); state.q = ''; $('#q').value = ''; render(); };
document.addEventListener('keydown', e => { if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName) && !document.querySelector('dialog[open]')) { e.preventDefault(); $('#q').focus(); } });
window.addEventListener('hashchange', handleIncoming);

async function load() {
  const d = await api('/api/reels');
  state.queue = d.queue;
  state.reels = new Map(d.reels.map(r => [r.id, r]));
  render();
}
load().then(() => { handleIncoming(); connect(); }).catch(e => { $('#main').innerHTML = `<p class="empty">${esc(e.message)}</p>`; });
