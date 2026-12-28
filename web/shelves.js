// Collections ("shelves") and the all-accounts library. Classic script sharing app.js's globals.
// The server files every note into a collection (server/collections.mjs); this draws them: a shelf of
// collections on Home, a collection bar over the Library, and "everything from every account" in one place.

// Reading every account together: kept in this browser only, and only offered when there is more than one account.
const allScope = () => acctList().length > 1 && localStorage.getItem('rs.scope') === 'all';
const reelsPath = () => `/api/reels${allScope() ? '?scope=all' : ''}`;
async function setScope(all) {
  localStorage.setItem('rs.scope', all ? 'all' : 'one');
  state.coll = null;
  const d = await api(reelsPath());
  state.reels = new Map(d.reels.map(r => [r.id, r]));
  state.collections = d.collections;
  lastSig = ''; render();
  toast(all ? `Showing all ${acctList().length} accounts together` : `Showing @${curAcct()?.handle} only`);
}

// Where a note came from, shown on cards when every account is in one library.
const SITE_SHORT = { instagram: 'Instagram', x: 'X', reddit: 'Reddit' };
function sourceTag(r) {
  if (!allScope()) return '';
  const a = acctById(r.account);
  return a ? `<span class="src-tag glass" title="Saved on ${SITE_SHORT[a.platform] || 'Instagram'} by @${esc(a.handle)}"><b>${SITE_SHORT[a.platform] || 'Instagram'}</b>@${esc(a.handle)}</span>` : '';
}

// The collections that hold something in what is shown now, with their notes (newest first).
function shelves() {
  const names = new Map((state.collections?.items || []).map(c => [c.id, c]));
  const by = new Map();
  for (const r of entries()) {
    const c = names.get(r.collection);
    if (!c) continue;
    if (!by.has(c.id)) by.set(c.id, { ...c, notes: [] });
    by.get(c.id).notes.push(r);
  }
  const list = [...by.values()].sort((a, b) => b.notes.length - a.notes.length);
  for (const s of list) {
    s.notes.sort((a, b) => (b.upload_date || '').localeCompare(a.upload_date || ''));
    s.fresh = s.notes.filter(r => !opened.has(r.id)).length;
  }
  return list;
}
const collName = id => (state.collections?.items || []).find(c => c.id === id)?.name || '';
const looseCount = () => entries().filter(r => !collName(r.collection)).length;

// Home: one tile per collection, with the covers of its newest notes and how many are new.
function shelfTiles() {
  const list = shelves();
  if (state.collections?.busy && !list.length) return `<section class="shelves"><div class="sechead"><h2>Your collections</h2><p><span class="spin"></span>Sorting your notes into collections…</p></div></section>`;
  if (list.length < 2) return '';
  return `<section class="shelves"><div class="sechead"><h2>Your collections</h2><p>Every note sorted into a shelf${allScope() ? ', from all your accounts' : ''}. Pick one when the whole library feels like too much.</p></div>
    <div class="shelf-grid">${list.map(s => {
      const covers = s.notes.slice(0, 3).map(r => { const f = r.entry.key_frames?.[0]; return f ? `<img alt="" loading="lazy" src="${mediaSrc(r, f)}">` : `<span class="cover-text">${esc(r.entry.title)}</span>`; }).join('');
      return `<button type="button" class="shelf-tile" data-coll="${esc(s.id)}">
        <span class="covers" data-n="${Math.min(s.notes.length, 3)}">${covers}</span>
        <span class="shelf-meta"><b>${esc(s.name)}</b><small>${esc(s.blurb || `${s.notes.length} notes`)}</small>
        <span class="shelf-count">${plural(s.notes.length, 'note')}${s.fresh ? ` · <em>${s.fresh} new</em>` : ''}</span></span></button>`;
    }).join('')}</div></section>`;
}

// Library: a bar of collections over the notes. The open one gets a heading with its blurb and a rename.
function collBar() {
  const list = shelves();
  if (list.length < 2) return '';
  const loose = looseCount();
  const items = [`<button type="button" class="coll" data-coll="" aria-pressed="${!state.coll}">All<span class="n">${entries().length}</span></button>`,
    ...list.map(s => `<button type="button" class="coll" data-coll="${esc(s.id)}" aria-pressed="${state.coll === s.id}">${esc(s.name)}<span class="n">${s.notes.length}</span>${s.fresh ? '<i class="dot" title="Has notes you haven\'t opened"></i>' : ''}</button>`),
    ...(loose ? [`<button type="button" class="coll" data-coll="_loose" aria-pressed="${state.coll === '_loose'}">Not sorted yet<span class="n">${loose}</span></button>`] : [])];
  const cur = list.find(s => s.id === state.coll);
  const head = cur ? `<div class="coll-head"><div><h2>${esc(cur.name)}</h2>${cur.blurb ? `<p class="sub">${esc(cur.blurb)}</p>` : ''}</div>
      <div class="btns"><button class="btn ghost small" type="button" data-coll-rename="${esc(cur.id)}">Rename</button></div></div>` : '';
  return `<nav class="coll-bar" aria-label="Collections">${items.join('')}<button type="button" class="coll ghost" data-reshelf title="Sort every note into collections again">${state.collections?.busy ? '<span class="spin"></span>Sorting…' : 'Re-sort'}</button></nav>${head}`;
}
const inColl = r => !state.coll || (state.coll === '_loose' ? !collName(r.collection) : r.collection === state.coll);

// The all-accounts switch, shown at the top of the Library when there is more than one account.
function scopeSwitch() {
  if (acctList().length < 2) return '';
  const sites = new Set(acctList().map(a => SITE_SHORT[a.platform] || 'Instagram'));
  return `<div class="scope"><button type="button" class="scope-opt" data-scope="one" aria-pressed="${!allScope()}">@${esc(curAcct()?.handle || '')}</button><button type="button" class="scope-opt" data-scope="all" aria-pressed="${allScope()}">All ${acctList().length} accounts<small>${[...sites].join(', ')}</small></button></div>`;
}

function renameColl(id) {
  const head = $('#main .coll-head h2');
  if (!head || head.querySelector('input')) return;
  const was = collName(id);
  head.innerHTML = `<input class="coll-input" value="${esc(was)}" maxlength="32" aria-label="Collection name">`;
  const inp = head.querySelector('input'); inp.focus(); inp.select();
  let done = false;
  const save = async keep => {
    if (done) return; done = true;
    const name = inp.value.trim();
    if (!keep || name === was) { lastSig = ''; render(); return; }
    try { state.collections = await api(`/api/collections/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ name }) }); toast(name ? `Renamed to ${name}` : 'Back to the automatic name'); }
    catch (err) { toast(err.message); }
    lastSig = ''; render();
  };
  inp.onkeydown = e => { if (e.key === 'Enter') save(true); if (e.key === 'Escape') save(false); };
  inp.onblur = () => save(true);
}

document.getElementById('main').addEventListener('click', async e => {
  const c = e.target.closest('[data-coll]');
  if (c) { state.coll = c.dataset.coll || null; state.lens = null; if (state.view !== 'library') goView('library'); else { lastSig = ''; render(); } window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' }); return; }
  const rn = e.target.closest('[data-coll-rename]'); if (rn) { renameColl(rn.dataset.collRename); return; }
  if (e.target.closest('[data-reshelf]')) {
    try { await api('/api/collections/organize', { method: 'POST', body: '{}' }); state.collections = { ...(state.collections || {}), busy: true }; lastSig = ''; render(); } catch (err) { toast(err.message); }
    return;
  }
  const sc = e.target.closest('[data-scope]'); if (sc) { const all = sc.dataset.scope === 'all'; if (all !== allScope()) setScope(all).catch(err => toast(err.message)); }
});

// Collections change on the server (drawn again, renamed): reload the notes so each knows its collection.
async function onCollections(d) {
  const wasBusy = state.collections?.busy;
  state.collections = d;
  if (wasBusy && !d.busy) {
    const r = await api(reelsPath()).catch(() => null);
    if (r) state.reels = new Map(r.reels.map(x => [x.id, x]));
    if (state.coll && state.coll !== '_loose' && !collName(state.coll)) state.coll = null;
    if (d.items?.length) toast(`Sorted into ${plural(d.items.length, 'collection')}`);
  }
  lastSig = ''; renderSoon();
}

// Settings → Digest: the weekday only matters for weekly and fortnightly digests.
document.addEventListener('change', e => { if (e.target.id === 'dgEvery') { const w = document.getElementById('dgDayWrap'); if (w) w.hidden = e.target.value === 'day'; } });
