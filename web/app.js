'use strict';
// ReelShelf web app. Plain JavaScript, no build step, no third-party code.
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const href = u => (/^https?:\/\//i.test(u || '') ? esc(u) : '');
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const ext = (u, text) => (href(u) ? `<a href="${href(u)}" target="_blank" rel="noopener noreferrer">${esc(text || hostOf(u))}</a>` : esc(text || ''));
const KINDS = [['ai', 'AI'], ['tech', 'Tech'], ['product', 'Product'], ['design', 'Design'], ['article', 'Articles'], ['other', 'Other']];
const KIND_LABEL = Object.fromEntries(KINDS);
const STAGE_LABEL = { triage: 'Checking topic', download: 'Downloading', perceive: 'Reading frames, slides and speech', analyze: 'Writing the entry and finding links' };

const state = { reels: new Map(), queue: null, sync: null, settings: null, view: 'library', kind: new Set(), topic: new Set(), q: '', check: null };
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

function viewStart() {
  const st = state.settings || {}, sy = state.sync || {};
  const connected = state.check?.ok || (!!st.instagramUser && !!sy.lastSyncAt);
  const importing = sy.running;
  const s2 = importing ? `<div class="progress-line"><span class="spin"></span> Reading your Saved list: <b>${sy.found}</b> posts found, <b>${sy.added}</b> new. Processing starts right away.</div>`
    : sy.error ? `<p class="result"><span class="bad">✗ ${esc(sy.error)}</span></p>` : '';
  return `<section class="start">
    <h2>Turn your saved posts into a library you'll actually use</h2>
    <p class="lede">ReelShelf reads every reel and carousel you saved on Instagram, keeps the AI, tech, product and design ones, and writes each as a short entry: the key points, every tool, video and article it mentions (with links), and design details. Off-topic saves are skipped.</p>
    <ol class="stepper">
      <li class="step${connected ? ' done' : ' current'}"><div class="num">${connected ? '✓' : '1'}</div><div class="body">
        <h3>Connect Instagram</h3>
        <p class="hint">Log in to Instagram in your browser on this computer, as you normally would. ReelShelf uses that login. You never type your Instagram password here.</p>
        ${connectForm('start')}</div></li>
      <li class="step${connected ? ' current' : ''}"><div class="num">2</div><div class="body">
        <h3>Import your saved posts</h3>
        <p class="hint">Reads your whole Saved list in a few minutes, then processes the relevant posts one by one, about a minute each. Entries appear as they're ready.</p>
        <div class="btns"><button class="btn" id="importAll" type="button"${connected && !importing ? '' : ' disabled'}>Import all saved posts</button>
          <button class="btn ghost" id="importRecent" type="button"${connected && !importing ? '' : ' disabled'}>Just my newest 48</button></div>${s2}</div></li>
      <li class="step"><div class="num">3</div><div class="body">
        <h3>Get it on your phone every morning</h3>
        <p class="hint">New saves are picked up automatically, and a daily digest goes to Slack or email (free) or WhatsApp (paid, through Twilio).</p>
        <div class="btns"><button class="btn ghost" id="setupDigest" type="button">Set up the daily digest</button><button class="link" id="howPhone" type="button">How it works on Android</button></div></div></li>
    </ol></section>`;
}
function viewWorking() {
  const c = state.queue?.counts || {}, sy = state.sync || {};
  return `<section class="start working"><h2>Building your library</h2>
    ${sy.running ? `<div class="progress-line"><span class="spin"></span> Reading your Saved list: <b>${sy.found}</b> posts found, <b>${sy.added}</b> new.</div>` : ''}
    <p class="lede">${(c.waiting || 0) + (c.working || 0)} posts to go, ${c.skipped || 0} skipped as off-topic so far. The first entries appear here in a minute or two.</p>
    <button class="btn ghost" data-goto="queue" type="button">See progress</button></section>`;
}
function viewLibrary(list) {
  if (!entries().length) return state.reels.size ? viewWorking() : viewStart();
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
  const stageCount = st => waiting.filter(r => (r.step || 'triage') === st).length;
  const held = state.queue?.holdUntil > Date.now() ? `<p class="hint">Instagram asked us to slow down. Downloads resume at ${new Date(state.queue.holdUntil).toLocaleTimeString()}.</p>` : '';
  return `<section class="panel"><h2>Progress</h2><div class="stats">
      <div class="stat"><b>${c.done || 0}</b><span>in library</span></div>
      <div class="stat"><b>${(c.waiting || 0) + (c.working || 0)}</b><span>to go</span></div>
      <div class="stat"><b>${c.skipped || 0}</b><span>skipped</span></div>
      <div class="stat"><b>${c.failed || 0}</b><span>failed</span></div></div>
      <p class="hint">Waiting: ${stageCount('triage')} to check · ${stageCount('download')} to download · ${stageCount('perceive')} to read · ${stageCount('analyze')} to write up</p>${held}
      ${state.sync?.running ? `<p class="hint"><span class="spin"></span> Reading your Saved list: ${state.sync.found} found, ${state.sync.added} new.</p>` : state.sync?.error ? `<p class="hint bad">Last sync: ${esc(state.sync.error)}</p>` : ''}
      <button class="btn ghost small" id="pauseBtn" type="button">${state.queue?.paused ? 'Resume' : 'Pause'}</button>
      ${failed.length ? '<button class="btn ghost small" id="retryAll" type="button">Retry failed</button>' : ''}</section>
    ${working.length ? `<section class="panel"><h2>Working on</h2>${working.map(r => `<div class="qrow"><span>${esc(r.title || r.creator || r.id)}</span><span class="why">${esc(STAGE_LABEL[r.step] || r.step)}…</span></div>`).join('')}</section>` : ''}
    ${failed.length ? `<section class="panel"><h2>Failed</h2>${failed.map(r => `<div class="qrow"><span>${ext(r.url, r.creator || r.id)} <span class="why">${esc(r.error || '')}</span></span><button class="link" data-retry="${esc(r.id)}">Retry</button></div>`).join('')}</section>` : ''}
    ${skipped.length ? `<section class="panel"><details><summary>Skipped (${skipped.length})</summary>${skipped.slice().reverse().map(r => `<div class="qrow"><span>${ext(r.url, r.creator || r.id)} <span class="why">${esc(r.skip_reason || '')}</span></span><button class="link" data-force="${esc(r.id)}">Process anyway</button></div>`).join('')}</details></section>` : ''}`;
}

function statusPill() {
  const c = state.queue?.counts || {}, sy = state.sync || {};
  const togo = (c.waiting || 0) + (c.working || 0);
  let text = '', busy = false;
  if (sy.running) { text = `Importing: ${sy.found} found`; busy = true; }
  else if (state.queue?.paused && togo) text = `Paused · ${togo} to go`;
  else if (state.queue?.holdUntil > Date.now()) text = `Instagram cool-down · ${togo} to go`;
  else if (togo) { text = `Working · ${togo} to go`; busy = true; }
  else if (state.reels.size) text = `Up to date · ${entries().length} entries`;
  $('#statusPill').hidden = !text;
  $('#statusText').textContent = text;
  $('#statusPill').classList.toggle('idle', !busy);
}
function render() {
  const started = state.reels.size > 0;
  $('#tabs').hidden = !started; $('#openAdd').hidden = !started;
  if (!started && state.view !== 'library') state.view = 'library';
  statusPill();
  document.querySelectorAll('.tabs button').forEach(b => b.toggleAttribute('aria-current', b.dataset.view === state.view));
  const showControls = state.view !== 'queue' && entries().length > 0;
  $('#controls').hidden = !showControls;
  if (showControls) buildFilters();
  const list = entries().filter(matches).sort((a, b) => (b.upload_date || '').localeCompare(a.upload_date || ''));
  const v = { library: viewLibrary, resources: viewResources, inspiration: viewInspiration, creators: viewCreators, queue: viewQueue }[state.view];
  $('#main').innerHTML = v(list);
  $('#count').textContent = `${list.length} of ${entries().length} entries`;
  const c = state.queue?.counts || {};
  const togo = (c.waiting || 0) + (c.working || 0);
  $('#queueBadge').hidden = !togo; $('#queueBadge').textContent = togo;
  bindView();
}
let renderTimer;
const renderSoon = () => { clearTimeout(renderTimer); renderTimer = setTimeout(render, 250); };

function goView(v) { state.view = v; history.replaceState(null, '', v === 'library' ? '/' : `/#${v}`); render(); window.scrollTo(0, 0); }
function bindView() {
  $('#main').querySelectorAll('[data-goto]').forEach(b => { b.onclick = () => goView(b.dataset.goto); });
  const ia = $('#importAll'); if (ia) ia.onclick = () => startImport(true);
  const ir = $('#importRecent'); if (ir) ir.onclick = () => startImport(false);
  const sd = $('#setupDigest'); if (sd) sd.onclick = () => openSettings('digest');
  const hp = $('#howPhone'); if (hp) hp.onclick = () => openSettings('phone');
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
document.querySelectorAll('.tabs button').forEach(b => { b.onclick = () => goView(b.dataset.view); });
$('#statusPill').onclick = () => goView('queue');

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

// ---------- Adding posts ----------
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
$('#addSync').onclick = async () => {
  try { state.sync = await api('/api/instagram/sync', { method: 'POST', body: '{}' }); $('#add').close(); render(); toast('Checking your Saved list…'); }
  catch (e) { toast(e.message); }
};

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
  es.addEventListener('sync', e => { const was = state.sync?.running; state.sync = JSON.parse(e.data); if (was && !state.sync.running && !state.sync.error) toast(`Saved list read: ${state.sync.added} new posts`); renderSoon(); });
  es.addEventListener('removed', e => { state.reels.delete(JSON.parse(e.data).id); renderSoon(); });
  es.onerror = () => { es.close(); setTimeout(() => load().then(connect), 4000); };
}

// ---------- Settings ----------
const BROWSER_LABEL = { chrome: 'Chrome', chromium: 'Chromium', brave: 'Brave', edge: 'Edge', firefox: 'Firefox', safari: 'Safari', opera: 'Opera', vivaldi: 'Vivaldi', arc: 'Arc' };
const field = (id, label, value, { type = 'text', placeholder = '', hint = '', secretSet = false } = {}) => `<label class="field"><span>${esc(label)}</span>
  <input id="${id}" type="${type}" value="${esc(value ?? '')}" placeholder="${esc(secretSet ? 'Saved. Type to replace' : placeholder)}" autocomplete="off" spellcheck="false">
  ${hint ? `<small>${hint}</small>` : ''}</label>`;
const val = id => { const el = document.getElementById(id); return el ? (el.type === 'checkbox' ? el.checked : el.value.trim()) : undefined; };

function connectForm(prefix) {
  const st = state.settings || {};
  return `<div class="form-grid">
      <label class="field"><span>Browser you use for Instagram</span><select id="${prefix}Browser">${(st.browsers || ['chrome']).map(b => `<option value="${b}"${b === st.cookiesFromBrowser ? ' selected' : ''}>${BROWSER_LABEL[b] || b}</option>`).join('')}</select></label>
      ${field(prefix + 'User', 'Your Instagram username', st.instagramUser, { placeholder: 'yourname' })}
    </div>
    <div class="btns"><a class="btn ghost" href="https://www.instagram.com/accounts/login/" target="_blank" rel="noopener noreferrer">1. Log in to Instagram ↗</a>
      <button class="btn" data-check="${prefix}" type="button">2. Check connection</button></div>
    <p class="result" id="${prefix}Result" role="status">${checkText()}</p>`;
}
function checkText() {
  const c = state.check;
  if (!c) return '';
  if (c.busy) return '<span class="spin"></span> Checking. This can take a few seconds…';
  return c.ok ? `<span class="ok">✓ Connected.</span> ReelShelf can see your Saved posts (latest from @${esc(c.latest?.by || '')}).`
    : `<span class="bad">✗ ${esc(c.error)}</span>`;
}
async function runCheck(prefix) {
  state.check = { busy: true }; updateCheck(prefix);
  try {
    state.check = await api('/api/instagram/check', { method: 'POST', body: JSON.stringify({ instagramUser: val(prefix + 'User').replace(/^@/, ''), cookiesFromBrowser: val(prefix + 'Browser') }) });
    state.settings = { ...state.settings, ...(await api('/api/settings')) };
  } catch (e) { state.check = { ok: false, error: e.message }; }
  updateCheck(prefix);
  if (state.check.ok && prefix === 'start') render();
}
function updateCheck(prefix) { const el = document.getElementById(prefix + 'Result'); if (el) el.innerHTML = checkText(); }
document.addEventListener('click', e => { const p = e.target.closest('[data-check]'); if (p) runCheck(p.dataset.check); });

async function startImport(full) {
  try { state.sync = await api('/api/instagram/sync', { method: 'POST', body: JSON.stringify({ full }) }); render(); }
  catch (e) { toast(e.message); }
}

let settingsSec = 'instagram';
function renderSettings() {
  const st = state.settings || {};
  document.querySelectorAll('#settingsTabs button').forEach(b => b.toggleAttribute('aria-current', b.dataset.sec === settingsSec));
  const body = $('#settingsBody');
  const ch = st.channels || [];
  const on = c => (ch.includes(c) ? '<span class="tagok">Set up</span>' : '<span class="tagoff">Not set up</span>');
  const sections = {
    instagram: () => `<h3>Instagram</h3>
      <p class="hint">ReelShelf uses the Instagram login already in your browser on this computer. It never asks for, sees or stores your Instagram password.</p>
      ${connectForm('set')}
      <h3>Keep in sync</h3>
      <label class="field"><span>Check for new saved posts</span><select id="setSync">${[[0, 'Never (manual only)'], [1, 'Every hour'], [3, 'Every 3 hours'], [6, 'Every 6 hours'], [12, 'Every 12 hours'], [24, 'Once a day']].map(([v, l]) => `<option value="${v}"${Number(st.autoSyncHours) === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <small>While this computer is on and ReelShelf is running. ${state.sync?.lastSyncAt ? `Last checked ${new Date(state.sync.lastSyncAt).toLocaleString()}.` : ''}</small></label>
      <div class="btns"><button class="btn" data-save="instagram" type="button">Save</button><button class="btn ghost" id="setImportAll" type="button">Import all saved posts</button></div>`,
    digest: () => `<h3>Daily digest</h3>
      <p class="hint">Every morning, one message with each post that finished since the last digest: its one-line takeaway, the creator, the link to the post and every tool, video or article it mentions.</p>
      <div class="form-grid">
        <label class="field check"><input id="dgOn" type="checkbox"${st.digestEnabled ? ' checked' : ''}><span>Send a digest every day</span></label>
        ${field('dgTime', 'At', st.digestTime || '08:00', { type: 'time' })}
      </div>
      <div class="channel"><div class="chhead"><strong>Slack</strong> <em>free</em> ${on('slack')}</div>
        ${field('slackUrl', 'Incoming webhook URL', '', { type: 'password', placeholder: 'https://hooks.slack.com/services/…', secretSet: st.slackWebhookUrlSet,
          hint: 'In Slack: <a href="https://api.slack.com/messaging/webhooks" target="_blank" rel="noopener noreferrer">create an incoming webhook ↗</a> for a channel or your own DMs, then paste its URL here.' })}
        <button class="btn ghost small" data-test="slack" type="button">Send test</button></div>
      <div class="channel"><div class="chhead"><strong>Email</strong> <em>free</em> ${on('email')}</div>
        <div class="form-grid">
          ${field('mailTo', 'Send to', st.mailTo, { placeholder: 'you@example.com' })}
          ${field('smtpUser', 'Send from (your email)', st.smtpUser, { placeholder: 'you@gmail.com' })}
          ${field('smtpPass', 'App password', '', { type: 'password', placeholder: '16-character app password', secretSet: st.smtpPassSet,
            hint: 'Gmail: turn on 2-Step Verification, then <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">create an app password ↗</a>. Not your normal password.' })}
          ${field('smtpHost', 'Mail server', st.smtpHost || 'smtp.gmail.com', { hint: 'Gmail: smtp.gmail.com · Outlook: smtp.office365.com (port 587)' })}
          ${field('smtpPort', 'Port', st.smtpPort || 465, { type: 'number' })}
        </div>
        <button class="btn ghost small" data-test="email" type="button">Send test</button></div>
      <details class="channel"><summary><strong>WhatsApp</strong> <em class="paid">Twilio charges per message</em> ${on('whatsapp')}</summary>
        <p class="hint">Uses a <a href="https://www.twilio.com/docs/whatsapp/sandbox" target="_blank" rel="noopener noreferrer">Twilio WhatsApp sender ↗</a>. Free to try with the Sandbox; regular use is billed by Twilio and Meta. Long digests are split into several messages.</p>
        <div class="form-grid">
          ${field('twSid', 'Twilio Account SID', st.twilioAccountSid, { placeholder: 'AC…' })}
          ${field('twTok', 'Twilio Auth Token', '', { type: 'password', secretSet: st.twilioAuthTokenSet })}
          ${field('waFrom', 'WhatsApp sender number', st.whatsappFrom, { placeholder: '+14155238886' })}
          ${field('waTo', 'Your WhatsApp number', st.whatsappTo, { placeholder: '+15551234567' })}
        </div>
        <button class="btn ghost small" data-test="whatsapp" type="button">Send test</button></details>
      <div class="btns"><button class="btn" data-save="digest" type="button">Save</button><button class="btn ghost" id="dgNow" type="button">Send today's digest now</button></div>
      <p class="result" id="dgResult" role="status"></p>`,
    phone: () => `<h3>Use it from your Android phone</h3>
      <div class="option"><b>Easiest: just keep saving on Instagram</b>
        <ol><li>Save reels and posts in the Instagram app, as you do now.</li>
        <li>This computer checks your Saved list ${Number(st.autoSyncHours) ? `every ${st.autoSyncHours} hour${st.autoSyncHours == 1 ? '' : 's'}` : '(turn on <em>Keep in sync</em> under Instagram)'} and processes anything new.</li>
        <li>Read the results on your phone in the <b>daily digest</b> on Slack or email (set it up under Daily digest). Every item links to the post and to each resource.</li></ol>
        <p class="hint">Needs this computer switched on with ReelShelf running. Nothing to install on the phone.</p></div>
      <div class="option"><b>Also possible: the full library on your phone, and “Share → ReelShelf”</b>
        <ol><li>Install <a href="https://tailscale.com/download" target="_blank" rel="noopener noreferrer">Tailscale ↗</a> (free) on this computer and on your phone, signed in to the same account.</li>
        <li>On this computer, in the ReelShelf folder: set <code>HOST=0.0.0.0</code> and a long random <code>ACCESS_TOKEN</code> in <code>.env</code>, restart, then run <code>tailscale serve ${location.port || 4747}</code>.</li>
        <li>On the phone, open the https address Tailscale shows, followed by <code>/login?token=YOUR_TOKEN</code>, in Chrome.</li>
        <li>Chrome menu (⋮) → <b>Install app</b>. ReelShelf now appears in Instagram's <b>Share</b> sheet: Share → ReelShelf adds that reel and it is summarised automatically.</li></ol>
        <p class="hint">Only your own devices can reach it. Never open it to the public internet.</p></div>`,
    system: () => `<h3>Components</h3><ul class="checks" id="sysChecks"><li><span>Checking…</span></li></ul>
      <h3>How your data is handled</h3><p class="hint">Your library, Saved list and thumbnails stay on this computer. Off-topic posts are dropped after a caption check. For each post that is kept, its frames or slides and transcript go to Claude through your Claude Code login to write the entry and look up links. Videos are deleted once processed. Settings are stored in <code>data/settings.json</code>, readable only by your user account.</p>`,
  };
  body.innerHTML = sections[settingsSec]();
  if (settingsSec === 'system') api('/api/status').then(s => {
    $('#sysChecks').innerHTML = Object.entries(s.tools).map(([k, v]) => `<li><span>${esc(k)}</span><span class="${v ? 'ok' : 'bad'}">${v ? 'Ready' : 'Missing: run npm run setup'}</span></li>`).join('');
  }).catch(e => { $('#sysChecks').innerHTML = `<li class="bad">${esc(e.message)}</li>`; });
  const imp = $('#setImportAll'); if (imp) imp.onclick = () => { $('#settings').close(); startImport(true); };
  const now = $('#dgNow'); if (now) now.onclick = () => digestCall('/api/digest/now', {});
}
function digestPatch() {
  return { digestEnabled: val('dgOn'), digestTime: val('dgTime'), slackWebhookUrl: val('slackUrl'), mailTo: val('mailTo'), smtpUser: val('smtpUser'),
    smtpPass: val('smtpPass'), smtpHost: val('smtpHost'), smtpPort: val('smtpPort'), twilioAccountSid: val('twSid'), twilioAuthToken: val('twTok'),
    whatsappFrom: val('waFrom'), whatsappTo: val('waTo') };
}
async function saveSection(sec, quiet) {
  const patch = sec === 'instagram'
    ? { instagramUser: val('setUser').replace(/^@/, ''), cookiesFromBrowser: val('setBrowser'), autoSyncHours: val('setSync') }
    : digestPatch();
  state.settings = { ...state.settings, ...(await api('/api/settings', { method: 'POST', body: JSON.stringify(patch) })) };
  if (!quiet) toast('Saved');
}
async function digestCall(path, body) {
  const out = $('#dgResult');
  out.innerHTML = '<span class="spin"></span> Saving and sending…';
  try {
    await saveSection('digest', true);
    const r = await api(path, { method: 'POST', body: JSON.stringify(body) });
    const errs = Object.entries(r.errors || {});
    out.innerHTML = (r.sent.length ? `<span class="ok">✓ Sent to ${esc(r.sent.join(', '))}</span> (${r.count} posts, ${r.links} links). ` : r.channels.length ? '' : 'No channel is set up yet, so the digest was only saved on this computer. ')
      + errs.map(([c, m]) => `<span class="bad">✗ ${esc(c)}: ${esc(m)}</span>`).join(' ');
    renderSettings(); $('#dgResult').innerHTML = out.innerHTML;
  } catch (e) { out.innerHTML = `<span class="bad">✗ ${esc(e.message)}</span>`; }
}
$('#settingsBody').addEventListener('click', async e => {
  const sv = e.target.closest('[data-save]');
  if (sv) { try { await saveSection(sv.dataset.save); renderSettings(); render(); } catch (err) { toast(err.message); } return; }
  const t = e.target.closest('[data-test]');
  if (t) digestCall('/api/digest/test', { channel: t.dataset.test });
});
document.querySelectorAll('#settingsTabs button').forEach(b => { b.onclick = () => { settingsSec = b.dataset.sec; renderSettings(); }; });
function openSettings(sec) { if (sec) settingsSec = sec; renderSettings(); if (!$('#settings').open) $('#settings').showModal(); }
$('#openSettings').onclick = () => openSettings();

$('#q').addEventListener('input', e => { state.q = e.target.value.trim(); render(); });
$('#clear').onclick = () => { state.kind.clear(); state.topic.clear(); state.q = ''; $('#q').value = ''; render(); };
document.addEventListener('keydown', e => { if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName) && !document.querySelector('dialog[open]')) { e.preventDefault(); $('#q').focus(); } });
window.addEventListener('hashchange', handleIncoming);

async function load() {
  const d = await api('/api/reels');
  state.queue = d.queue;
  state.sync = d.sync;
  state.settings = { ...(state.settings || {}), ...d.settings };
  state.reels = new Map(d.reels.map(r => [r.id, r]));
  render();
}
load().then(() => { handleIncoming(); connect(); }).catch(e => { $('#main').innerHTML = `<p class="empty">${esc(e.message)}</p>`; });
