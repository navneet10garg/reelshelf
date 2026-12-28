// Several Instagram accounts: the switcher in the header, the accounts page with its cross-account report,
// the "which saves?" chooser used everywhere posts are imported, and the post picker (tiles from the Saved list).
// Shares the page's global scope with app.js and home.js, so every top-level name here is unique.
const acctList = () => state.accts?.accounts || [];
const curAcct = () => acctList().find(a => a.id === state.account) || null;
// A draft account keeps its queue but nothing runs, so no screen may say it is being read.
const isDraft = () => curAcct()?.status === 'draft';
// Which site an account is on, shown next to its handle (Instagram needs no label: it was the first).
const pbadge = a => (a?.platform === 'x' ? '<span class="pbadge">X</span>' : a?.platform === 'reddit' ? '<span class="pbadge">Reddit</span>' : '');
const acctById = id => acctList().find(a => a.id === id);
const togoOf = c => (c?.waiting || 0) + (c?.working || 0);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const when = iso => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
const acctMono = a => `<span class="acct-av" aria-hidden="true">${monogram(a.fullName || a.handle)}</span>`;

// ---------- Header switcher ----------
function renderAcctBtn() {
  const a = curAcct(), wrap = $('#acctWrap');
  if (!wrap) return;
  wrap.hidden = !a || state.step != null;
  if (!a) return;
  $('#acctAv').textContent = monogram(a.fullName || a.handle).replace(/&[^;]+;/g, '?');
  $('#acctName').textContent = `@${a.handle}`;
  $('#acctPop').innerHTML = `<p class="acct-pop-h">Your Instagram accounts</p>
    ${acctList().map(x => `<button class="acct-row" type="button" role="menuitemradio" aria-checked="${x.id === state.account}" data-switch="${x.id}">
      ${acctMono(x)}<span><b>@${esc(x.handle)}${pbadge(x)}</b><small>${plural(x.counts?.done || 0, 'note')}${togoOf(x.counts) ? ` · ${togoOf(x.counts)} to go` : ''}</small></span>
      <span class="acct-state ${x.status}">${x.status === 'draft' ? 'Draft' : x.sync?.running || togoOf(x.counts) ? 'Working' : 'Running'}</span></button>`).join('')}
    <div class="acct-pop-foot"><button class="btn ghost small" type="button" data-goto-accounts>All accounts</button><button class="btn small" type="button" data-add-account>Add account</button></div>`;
}
function toggleAcctPop(open) {
  const pop = $('#acctPop'), btn = $('#acctBtn');
  const show = open ?? pop.hidden;
  pop.hidden = !show; btn.setAttribute('aria-expanded', show);
  if (show) pop.querySelector('[aria-checked="true"]')?.focus();
}
async function switchAccount(id) {
  toggleAcctPop(false);
  if (id === state.account) return;
  try {
    await api(`/api/accounts/${id}/switch`, { method: 'POST', body: '{}' });
    state.kind.clear(); state.topic.clear(); state.q = ''; state.lens = null; $('#q').value = '';
    state.pick = freshPick(); state.profile = null; state.check = null; state.interests = undefined;
    await load(); loadProfile();
    goView('home');
    toast(`Showing @${curAcct()?.handle || ''}`);
  } catch (e) { toast(e.message); }
}
function startAddAccount() {
  toggleAcctPop(false);
  state.adding = true; state.check = null; state.previous = 'draft'; state.interests = undefined;
  turn(() => { state.step = 1; render(); window.scrollTo(0, 0); });
}
document.addEventListener('click', e => {
  if (e.target.closest('#acctBtn')) { toggleAcctPop(); return; }
  const sw = e.target.closest('[data-switch]'); if (sw) { switchAccount(Number(sw.dataset.switch)); return; }
  if (e.target.closest('[data-add-account]')) { $('#settings').open && $('#settings').close(); startAddAccount(); return; }
  if (e.target.closest('[data-goto-accounts]')) { toggleAcctPop(false); $('#settings').open && $('#settings').close(); goView('accounts'); return; }
  if (!e.target.closest('#acctWrap') && $('#acctPop') && !$('#acctPop').hidden) toggleAcctPop(false);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#acctPop') && !$('#acctPop').hidden) { toggleAcctPop(false); $('#acctBtn').focus(); } });

// ---------- In-app confirm (never the browser's own dialog) ----------
function confirmBox({ title, body, yes, danger = false }) {
  const d = $('#confirm');
  $('#confirmTitle').textContent = title; $('#confirmBody').innerHTML = body;
  $('#confirmYes').textContent = yes; $('#confirmYes').classList.toggle('danger', danger);
  return new Promise(res => {
    const done = v => { d.close(); res(v); };
    $('#confirmYes').onclick = () => done(true); $('#confirmNo').onclick = () => done(false);
    d.onclose = () => res(false);
    d.showModal();
  });
}

// ---------- Connecting an account: what happens to the one that was open ----------
const PREVIOUS = [
  ['draft', 'Save it as a draft', 'Its library stays on this computer exactly as it is. Nothing runs until you resume it. Switch back any time.'],
  ['running', 'Keep it running too', 'Both libraries keep checking for new saves and reading them, taking turns.'],
  ['clear', 'Clear it from this computer', 'Deletes its notes, frames and saved-list copy. This cannot be undone.'],
];
function previousChoice(prev) {
  return `<div class="explain prev-choice"><p><b>You're adding a new account. What should happen to @${esc(prev.handle)}?</b></p>
    <p class="hint">@${esc(prev.handle)} has ${plural(prev.counts?.done || 0, 'note')}. The new account starts with an empty library of its own; nothing from @${esc(prev.handle)} is carried over.</p>
    <div class="choices" role="radiogroup" aria-label="What happens to @${esc(prev.handle)}">${PREVIOUS.map(([v, b, s]) => `<button class="choice-card${v === 'clear' ? ' danger' : ''}" role="radio" type="button" aria-checked="${state.previous === v}" data-previous="${v}"><span class="radio"></span><div><b>${b}</b><span>${s}</span></div></button>`).join('')}</div></div>`;
}
async function connectAccount(btn) {
  const c = state.check, prev = curAcct();
  if (!c?.ok) return;
  const isNew = !c.existing && prev && (c.handle.toLowerCase() !== prev.handle.toLowerCase() || (c.platform || 'instagram') !== prev.platform);
  if (isNew && state.previous === 'clear' && !(await confirmBox({ title: `Clear @${prev.handle}?`, danger: true, yes: `Clear @${prev.handle}`,
    body: `<p>This deletes @${esc(prev.handle)}'s ${plural(prev.counts?.done || 0, 'note')}, their frames and its copy of the saved list from this computer. It cannot be undone. Instagram itself is not touched.</p>` }))) return;
  btn.disabled = true;
  try {
    const r = await api('/api/accounts', { method: 'POST', body: JSON.stringify({ platform: c.platform || 'instagram', handle: c.handle, browser: c.browser, profile: c.profile, previous: isNew ? state.previous : undefined }) });
    const lists = (val('xLists') || '').split(/\s+/).filter(Boolean);
    if (c.platform === 'x' && lists.length) await api('/api/x/sources', { method: 'POST', body: JSON.stringify({ sources: ['bookmarks', ...lists] }) }).catch(e => toast(e.message));
    state.kind.clear(); state.topic.clear(); state.q = ''; state.lens = null; state.pick = freshPick(); state.profile = null; state.interests = undefined;
    await load(); loadProfile();
    if (r.existing && state.reels.size) { state.adding = false; state.step = null; goView('home'); toast(`Showing @${c.handle}`); return; }
    turn(() => { state.step = 3; render(); window.scrollTo(0, 0); });
  } catch (e) { btn.disabled = false; toast(e.message); }
}
$('#main').addEventListener('click', e => {
  const pv = e.target.closest('[data-previous]');
  if (pv) { state.previous = pv.dataset.previous; $('#main').querySelectorAll('[data-previous]').forEach(b => b.setAttribute('aria-checked', b === pv)); return; }
  const cg = e.target.closest('#connectGo'); if (cg) connectAccount(cg);
});

// Browser profiles: each Chrome profile can be logged in to a different Instagram account.
const profileCache = {};
async function loadProfiles(prefix) {
  const sel = document.getElementById(prefix + 'Profile'), wrap = document.getElementById(prefix + 'ProfWrap'), b = val(prefix + 'Browser');
  if (!sel || !b) return;
  try { profileCache[b] ??= (await api(`/api/browsers/${encodeURIComponent(b)}/profiles`)).profiles || []; } catch { profileCache[b] = []; }
  const list = profileCache[b], want = state.check?.profile ?? curAcct()?.profile ?? '';
  wrap.hidden = list.length < 2;
  sel.innerHTML = list.map(p => `<option value="${esc(p.dir)}"${p.dir === want || (!want && p.dir === 'Default') ? ' selected' : ''}>${esc(p.name)}${p.name !== p.dir ? ` (${esc(p.dir)})` : ''}</option>`).join('');
}
document.addEventListener('change', e => { const m = e.target.id?.match(/^(\w+)Browser$/); if (m) loadProfiles(m[1]); });

// ---------- Which saves to read ----------
const CHOOSER_MODES = [
  ['newest', 'Newest saves', 'The ones you saved most recently'],
  ['oldest', 'Oldest saves', 'From the bottom of your saved list'],
  ['pick', 'Pick them myself', 'See your saves as tiles and tick the ones you want'],
  ['all', 'Everything', 'Your whole saved list, newest first'],
];
const COUNTS = [15, 30, 50, 100];
function chooserCount() { const n = parseInt(state.chooser.n, 10); return n >= 1 && n <= MAX_POSTS ? n : null; }
function chooserHint() {
  const { mode } = state.chooser, n = chooserCount();
  if (mode === 'newest') return n ? `Reads your ${plural(n, 'most recent save')}, newest first.` : 'Type how many, digits only.';
  if (mode === 'oldest') return n ? `Finds the ${plural(n, 'oldest save')} first by reading your whole saved list first (slower for long lists), then reads them from the most recent of those to the oldest.` : 'Type how many, digits only.';
  if (mode === 'pick') return 'Shows your saved list as tiles with their captions, with quick filters. Only the posts you tick are read.';
  return 'Reads everything, newest first. A large saved list takes a few hours; notes appear as each one is ready.';
}
function chooser(id) {
  const ch = state.chooser, counted = ch.mode === 'newest' || ch.mode === 'oldest', preset = COUNTS.includes(+ch.n);
  return `<div class="chooser" data-chooser="${id}">
    <div class="seg" role="radiogroup" aria-label="Which saves to read">${CHOOSER_MODES.map(([m, b, s]) => `<button class="seg-opt" type="button" role="radio" aria-checked="${ch.mode === m}" data-cmode="${m}"><b>${b}</b><span>${s}</span></button>`).join('')}</div>
    ${counted ? `<div class="countrow" role="group" aria-label="How many">${COUNTS.map(n => `<button class="chip-n" type="button" aria-pressed="${+ch.n === n}" data-cn="${n}">${n}</button>`).join('')}
      <label class="customn"><span>Custom</span><input class="num" id="${id}N" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" aria-label="Custom number of posts" placeholder="25" value="${preset ? '' : esc(ch.n)}"></label>
      <small class="err" id="${id}NErr" role="alert"></small></div>` : ''}
    <p class="hint chooser-hint" id="${id}Hint">${chooserHint()}</p></div>`;
}
function bindChooser(root, onChange) {
  root.querySelectorAll('.chooser').forEach(box => {
    const id = box.dataset.chooser;
    const redraw = () => { box.outerHTML = chooser(id); bindChooser(root, onChange); onChange?.(); };
    box.querySelectorAll('[data-cmode]').forEach(b => { b.onclick = () => { state.chooser.mode = b.dataset.cmode; redraw(); }; });
    box.querySelectorAll('[data-cn]').forEach(b => { b.onclick = () => { state.chooser.n = b.dataset.cn; redraw(); }; });
    const inp = document.getElementById(id + 'N');
    if (inp) {
      digitsOnly(inp, document.getElementById(id + 'NErr'));
      inp.oninput2 = v => { state.chooser.n = v; box.querySelectorAll('[data-cn]').forEach(b => b.setAttribute('aria-pressed', b.dataset.cn === v)); document.getElementById(id + 'Hint').innerHTML = chooserHint(); onChange?.(); };
    }
  });
}
// Start what the chooser says. Returns 'pick' when the picker opens instead, true when reading started.
async function runChooser(id) {
  const { mode } = state.chooser;
  if (mode === 'pick') { await openPicker(); return 'pick'; }
  let limit;
  if (mode === 'newest' || mode === 'oldest') {
    limit = chooserCount();
    if (!limit) { const e = document.getElementById(id + 'NErr'); if (e) e.textContent = `Type a number from 1 to ${MAX_POSTS}.`; document.getElementById(id + 'N')?.focus(); return false; }
  }
  return startImport({ mode, limit });
}

// ---------- The post picker ----------
const freshPick = () => ({ posts: null, sel: new Set(), q: '', type: 'all', status: 'new', fit: false, fromWizard: false });
async function loadSaved() {
  try { const d = await api('/api/saved'); state.pick.posts = d.posts; } catch (e) { state.pick.posts = []; toast(e.message); }
}
async function openPicker() {
  state.pick.fromWizard = state.step != null;
  await loadSaved();
  if (!state.pick.posts.length && !state.sync?.running) await startImport({ mode: 'browse', limit: 60 });
  // Everything loaded is already read: show it all rather than an empty grid.
  if (state.pick.posts.length && !state.pick.posts.some(p => !p.reel)) state.pick.status = 'any';
  state.step = null; goView('pick');
}
// A rough, free guess from the caption alone: names books, videos, newsletters, tools or sites (likely to give real links),
// or reads like a sponsored post or a workout demo (little to write down).
const FIT_GOOD = /\b(book|books|read(ing)?|author|novel|youtube|podcast|substack|newsletter|behance|dribbble|figma|github|course|tool|tools|app|website|link in (bio|comments)|framework|guide|tips?|steps?|how to|lesson|explained|law|legal|startup|founder|ai|chatgpt|claude|prompt)\b|https?:\/\//i;
const FIT_LOW = /(#ad\b|#sponsored|paid partnership|use (my )?code|discount code|shop now|#gymmotivation|#fitnessmotivation|#gymlife|#workout\b|#dance|#edit\b|#aesthetic|#asmr)/i;
// For someone who shops from reels, a promo code or "link in bio" is exactly what they want.
const FIT_DEAL = /(#ad\b|#sponsored|paid partnership|use (my )?code|discount code|promo code|coupon|link in (my )?bio|shop now|\d{1,2}% off|haul|amazon finds|ltk)/i;
const shopper = () => (state.settings?.interests || []).some(x => /shop|deal|discount|coupon|haul|product|sale|fashion|beauty|skincare|makeup|style|gadget/i.test(x));
const fitOf = p => (shopper() && FIT_DEAL.test(p.caption || '') ? 'deal' : FIT_LOW.test(p.caption || '') ? 'low' : FIT_GOOD.test(p.caption || '') ? 'good' : '');
function pickVisible() {
  const P = state.pick, q = P.q.toLowerCase();
  return (P.posts || []).filter(p => {
    if (P.type !== 'all' && p.media !== P.type) return false;
    if (P.status === 'new' && p.reel) return false;
    if (P.status === 'in' && !p.reel) return false;
    if (P.fit && !['good', 'deal'].includes(fitOf(p))) return false;
    return !q || `${p.caption} ${p.creator} ${p.handle}`.toLowerCase().includes(q);
  });
}
const PICK_STATUS = { done: 'In library', skipped: 'Skipped', failed: "Couldn't read", queued: 'Waiting', processing: 'Reading now' };
function pickTile(p) {
  const sel = state.pick.sel.has(p.code), taken = !!p.reel, fit = fitOf(p);
  const cap = (p.caption || '').replace(/\s+/g, ' ').trim();
  return `<button class="ptile${taken ? ' taken' : ''}" type="button" data-pick="${esc(p.code)}" aria-pressed="${sel}"${taken ? ' aria-disabled="true"' : ''}>
    <span class="pthumb">${p.has_thumb ? `<img loading="lazy" alt="" src="/thumbs/${state.account}/${encodeURIComponent(p.code)}.jpg">` : ''}<span class="pmono" aria-hidden="true">${monogram(p.creator || p.handle)}</span>
      <span class="pmedia">${p.media === 'video' ? 'Reel' : 'Post'}</span>${taken ? `<span class="pstate">${PICK_STATUS[p.status] || 'Added'}</span>` : '<span class="pcheck" aria-hidden="true"></span>'}</span>
    <span class="pbody"><b class="pby">@${esc(p.handle || p.creator || '')}</b>
      <span class="pcap">${cap ? esc(cap.slice(0, 180)) : '<i>No caption</i>'}</span>
      <span class="pmeta">${p.date ? esc(new Date(p.date).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })) : ''}${fit === 'deal' ? '<em class="fit good">Deal or promo code</em>' : fit === 'good' ? '<em class="fit good">Names links or resources</em>' : fit === 'low' ? '<em class="fit low">Likely ad or visual only</em>' : ''}</span></span></button>`;
}
function pickBar() {
  const n = state.pick.sel.size;
  return `<span><b>${n}</b> selected</span><span class="btns"><button class="btn ghost small" type="button" data-pick-clear${n ? '' : ' disabled'}>Clear</button>
    <button class="btn" type="button" id="pickGo"${n ? '' : ' disabled'}>${n ? `Read ${plural(n, 'post')}` : 'Tick posts to read'}</button></span>`;
}
function viewPick() {
  const P = state.pick, posts = P.posts || [], sy = state.sync || {}, a = curAcct();
  const chip = (key, v, label) => `<button class="chip-f" type="button" aria-pressed="${P[key] === v}" data-pf="${key}" data-pv="${v}">${label}</button>`;
  const newCount = posts.filter(p => !p.reel).length;
  return `<section class="picker">
    <div class="tabhead"><h1 class="stack small"><span>Pick your saves</span><span>${posts.length ? `${plural(posts.length, 'post')} from @${esc(a?.handle || '')}` : 'Reading your saved list'}</span></h1></div>
    <p class="sub">Captions come from your saved list. Nothing is downloaded or sent to an AI until you tick a post and press Read. Posts that name a book, video, newsletter, tool or site make the most useful notes.</p>
    <div class="pick-tools">
      <input class="search" id="pickQ" type="search" placeholder="Search captions and creators" aria-label="Search your saves" autocomplete="off" value="${esc(P.q)}">
      <div class="row" role="group" aria-label="Type">${chip('type', 'all', 'All')}${chip('type', 'video', 'Reels')}${chip('type', 'images', 'Photos and carousels')}</div>
      <div class="row" role="group" aria-label="Status">${chip('status', 'new', `Not read yet <span class="n">${newCount}</span>`)}${chip('status', 'in', 'Already in library')}${chip('status', 'any', 'Everything')}
        <button class="chip-f" type="button" aria-pressed="${P.fit}" data-pfit>Best fit only</button></div>
      <div class="row quick"><button class="link" type="button" data-pick-top="15">Tick the newest 15</button><button class="link" type="button" data-pick-all>Tick all shown</button></div>
    </div>
    ${sy.running ? `<p class="hint"><span class="spin"></span> Reading your saved list: ${sy.found} found so far.</p>` : sy.error ? `<p class="hint bad">${esc(sy.error)}</p>` : ''}
    <div class="pgrid" id="pickGrid">${pickGrid()}</div>
    ${posts.length ? `<div class="btns center"><button class="btn ghost" type="button" data-pick-more${sy.running ? ' disabled' : ''}>Show 60 older saves</button></div>` : ''}
    <div class="pickbar glass" id="pickBar">${pickBar()}</div>
  </section>`;
}
function pickGrid() {
  const list = pickVisible(), posts = state.pick.posts || [];
  if (!posts.length) return state.sync?.running ? '<p class="empty">Your saves appear here in a moment.</p>' : '<p class="empty">No saves loaded yet. <button class="link" type="button" data-pick-more>Read my saved list</button></p>';
  if (!list.length) return state.pick.status === 'new' && !posts.some(p => !p.reel)
    ? `<p class="empty">All ${posts.length} saves loaded so far are already in your library. <button class="link" type="button" data-pick-more>Show 60 older saves</button></p>`
    : '<p class="empty">No saves match these filters. <button class="link" type="button" data-pick-reset>Show everything</button></p>';
  return list.map(pickTile).join('');
}
function drawPick() {
  const g = $('#pickGrid'); if (!g) return;
  g.innerHTML = pickGrid(); $('#pickBar').innerHTML = pickBar();
  g.querySelectorAll('.pthumb img').forEach(i => { i.onerror = () => i.remove(); });
}
function bindPick() {
  const root = $('#main .picker'); if (!root) return;
  root.querySelectorAll('.pthumb img').forEach(i => { i.onerror = () => i.remove(); });
  const q = $('#pickQ'); if (q) q.oninput = () => { state.pick.q = q.value.trim(); drawPick(); };
}
$('#main').addEventListener('click', async e => {
  if (!$('#main .picker')) return;
  const P = state.pick;
  const t = e.target.closest('[data-pick]');
  if (t) { if (t.getAttribute('aria-disabled')) return; const c = t.dataset.pick; P.sel.has(c) ? P.sel.delete(c) : P.sel.add(c); t.setAttribute('aria-pressed', P.sel.has(c)); $('#pickBar').innerHTML = pickBar(); return; }
  const f = e.target.closest('[data-pf]');
  if (f) { P[f.dataset.pf] = f.dataset.pv; e.target.closest('.row').querySelectorAll(`[data-pf="${f.dataset.pf}"]`).forEach(b => b.setAttribute('aria-pressed', b === f)); drawPick(); return; }
  if (e.target.closest('[data-pfit]')) { P.fit = !P.fit; e.target.closest('[data-pfit]').setAttribute('aria-pressed', P.fit); drawPick(); return; }
  if (e.target.closest('[data-pick-reset]')) { Object.assign(P, { q: '', type: 'all', status: 'any', fit: false }); state.pick.redraw = true; render(); return; }
  const top = e.target.closest('[data-pick-top]');
  if (top) { (P.posts || []).filter(p => !p.reel).slice(0, +top.dataset.pickTop).forEach(p => P.sel.add(p.code)); drawPick(); return; }
  if (e.target.closest('[data-pick-all]')) { pickVisible().filter(p => !p.reel).forEach(p => P.sel.add(p.code)); drawPick(); return; }
  if (e.target.closest('[data-pick-clear]')) { P.sel.clear(); drawPick(); return; }
  if (e.target.closest('[data-pick-more]')) { const n = (P.posts?.length || 0) + 60; if (await startImport({ mode: 'browse', limit: n })) { state.pick.redraw = true; render(); } return; }
  const go = e.target.closest('#pickGo');
  if (go) {
    go.disabled = true;
    try {
      const r = await api('/api/instagram/sync', { method: 'POST', body: JSON.stringify({ mode: 'pick', codes: [...P.sel] }) });
      toast(`${plural(r.added, 'post')} added, newest first`);
      P.sel.clear(); await load(); await loadSaved();
      if (P.fromWizard) { P.fromWizard = false; turn(() => { state.step = 5; render(); }); } else goView('queue');
    } catch (err) { go.disabled = false; toast(err.message); }
  }
});

// ---------- An account with an empty library ----------
function viewFreshAccount() {
  const a = curAcct(), sy = state.sync || {};
  return `<section class="panel freshacct">
    <div class="fresh-head">${acctMono(a)}<div><h2>@${esc(a.handle)} has an empty library</h2><p class="sub">Choose which saves to read first. Everything here belongs to this account only.</p></div></div>
    ${sy.running ? `<p class="hint"><span class="spin"></span> Reading the saved list: ${sy.found} found.</p>` : sy.error ? `<p class="hint bad">${esc(sy.error)}</p>` : ''}
    ${chooser('fresh')}
    ${bestFit()}
    <div class="btns"><button class="btn" id="freshGo" type="button">Start reading</button><button class="btn ghost" type="button" data-topics>Change topics</button><button class="btn ghost" type="button" data-goto-accounts>All accounts</button></div></section>`;
}

// ---------- What works best (shown before reading starts) ----------
function bestFit() {
  return `<details class="explain bestfit"><summary><b>What makes a good note</b></summary>
    <div class="fitcols"><div><p class="ok">Works best</p><ul>
      <li>Someone talking fast and dropping points: tech news, startups, law, money, study tips, health habits</li>
      <li>Posts that name a book, YouTube video, Substack, Behance project, tool or website. You get the link: Amazon for books, the video, the newsletter, the page</li>
      <li>Carousels and slides with text on them</li></ul></div>
    <div><p class="bad">Skipped to save time and AI usage</p><ul>
      <li>Ads and sponsored posts, unless one of your topics is about shopping, deals, fashion or beauty. Then they're kept with the creator's promo code and their own link, so the creator still gets credit</li>
      <li>Workout demos, dance, edits and other visual-only reels with nothing said or written. A trainer explaining a habit is kept</li>
      <li>Memes and jokes, unless one of your topics asks for them</li></ul></div></div>
    <p class="hint">Skipped posts are listed under Progress with the reason, and you can still read any of them with "Process anyway".</p></details>`;
}

// ---------- Accounts page and the cross-account report ----------
function viewAccounts() {
  const list = acctList(), A = state.accts || {};
  const sum = k => list.reduce((n, a) => n + (a.counts?.[k] || 0), 0);
  const running = list.filter(a => a.status === 'running').length;
  return `<section class="accounts">
    <div class="tabhead"><h1 class="stack small"><span>Your accounts</span><span>${plural(list.length, 'library', 'libraries')}, ${plural(sum('done'), 'note')}</span></h1></div>
    <p class="sub">Each Instagram account has its own library, topics and saved-list copy. Nothing is shared between them unless you open the report below. Running accounts keep checking for new saves; drafts stay exactly as they are.</p>
    <div class="stats acct-stats">
      <div class="stat"><b>${list.length}</b><span>${list.length === 1 ? 'account' : 'accounts'}</span></div>
      <div class="stat"><b>${sum('done')}</b><span>notes in all</span></div>
      <div class="stat"><b>${sum('waiting') + sum('working')}</b><span>still to read</span></div>
      <div class="stat"><b>${running}<small> / ${list.length - running}</small></b><span>running / drafts</span></div></div>
    <div class="acct-grid">${list.map(acctCard).join('')}
      <button class="acard add" type="button" data-add-account><span class="plus" aria-hidden="true">+</span><b>Add another Instagram account</b>
        <span>To run two accounts at once, log in to each in its own Chrome profile. One browser profile holds one Instagram login at a time.</span></button></div>
    ${list.length > 1 ? acctReport(list, A) : ''}
  </section>`;
}
function acctCard(a) {
  const c = a.counts || {}, cur = a.id === state.account, sy = a.sync || {};
  const kinds = a.taste?.kinds || [], max = Math.max(1, ...kinds.map(k => k.n));
  const line = sy.running ? `<span class="spin"></span> Reading the saved list: ${sy.found} found`
    : sy.error ? `<span class="bad">${esc(sy.error)}</span>` : a.lastSyncAt ? `Saved list checked ${esc(when(a.lastSyncAt))}` : 'Saved list not read yet';
  return `<article class="acard${cur ? ' current' : ''}${a.status === 'draft' ? ' draft' : ''}">
    <div class="acard-head">${acctMono(a)}<div><b>@${esc(a.handle)}${pbadge(a)}</b><small>${esc(a.fullName || '')}${a.profile ? ` · ${esc(a.profile)}` : ''}</small></div>
      <span class="acct-state ${a.status}">${a.status === 'draft' ? 'Draft' : 'Running'}</span></div>
    ${a.persona ? `<p class="acard-persona">${esc(a.persona)}</p>` : ''}
    <div class="acard-nums"><span><b>${c.done || 0}</b> notes</span><span><b>${togoOf(c)}</b> to go</span><span><b>${c.skipped || 0}</b> skipped</span>${c.failed ? `<span><b>${c.failed}</b> failed</span>` : ''}</div>
    ${kinds.length ? `<ul class="kbars">${kinds.slice(0, 4).map(k => `<li class="k-${esc(k.name)}"><span>${esc(KIND_LABEL[k.name] || k.name)}</span><i data-w="${Math.round((k.n / max) * 100)}"></i><b>${k.n}</b></li>`).join('')}</ul>` : '<p class="hint">No notes yet.</p>'}
    <p class="hint acard-sync">${line}</p>
    <div class="btns">${cur ? '<button class="btn small" type="button" data-goto="home">Showing now</button>' : `<button class="btn small" type="button" data-switch="${a.id}">Open library</button>`}
      <button class="btn ghost small" type="button" data-acct-sync="${a.id}"${sy.running ? ' disabled' : ''}>Check for new saves</button>
      <button class="btn ghost small" type="button" data-acct-status="${a.id}" data-to="${a.status === 'draft' ? 'running' : 'draft'}">${a.status === 'draft' ? 'Resume' : 'Save as draft'}</button>
      <button class="btn ghost small danger" type="button" data-acct-clear="${a.id}">Clear library</button>
      <button class="link danger" type="button" data-acct-remove="${a.id}">Remove account</button></div></article>`;
}
function acctReport(list, A) {
  const names = new Map(list.map(a => [a.id, a.handle]));
  const kinds = [...new Set(list.flatMap(a => (a.taste?.kinds || []).map(k => k.name)))];
  const n = (a, k) => (a.taste?.kinds || []).find(x => x.name === k)?.n || 0;
  const max = Math.max(1, ...list.flatMap(a => kinds.map(k => n(a, k))));
  const who = ids => ids.map(id => `@${esc(names.get(id) || '?')}`).join(', ');
  return `<section class="report">
    <h2>Across your accounts</h2>
    <p class="sub">Built from notes on this computer. Nothing is combined or sent anywhere.</p>
    ${kinds.length ? `<div class="xtable" role="table" aria-label="Notes by kind and account">
      <div class="xrow xhead" role="row"><span role="columnheader">Kind</span>${list.map(a => `<span role="columnheader">@${esc(a.handle)}</span>`).join('')}</div>
      ${kinds.map(k => `<div class="xrow k-${esc(k)}" role="row"><span role="rowheader">${esc(KIND_LABEL[k] || k)}</span>${list.map(a => `<span role="cell"><i data-w="${Math.round((n(a, k) / max) * 100)}"></i><b>${n(a, k) || '–'}</b></span>`).join('')}</div>`).join('')}</div>` : ''}
    <div class="report-cols">
      <div><h3>Top creators per account</h3>${list.map(a => `<p class="hint"><b>@${esc(a.handle)}</b>: ${(a.taste?.creators || []).slice(0, 4).map(c => esc(c.name)).join(', ') || 'none yet'}</p>`).join('')}</div>
      <div><h3>Creators more than one account saves</h3>${A.sharedCreators?.length ? `<ul class="plain">${A.sharedCreators.map(c => `<li><b>${esc(c.creator || c.handle)}</b> <span class="hint">${who(c.accounts)}</span></li>`).join('')}</ul>` : '<p class="hint">None yet. Each account saves different creators.</p>'}</div>
      <div><h3>Posts saved by more than one account</h3>${A.sharedPosts?.length ? `<ul class="plain">${A.sharedPosts.map(p => `<li>${ext(`https://www.instagram.com/p/${p.code}/`, p.title || p.creator || p.code)} <span class="hint">${who(p.accounts)}</span></li>`).join('')}</ul>` : '<p class="hint">None. No post is in two libraries.</p>'}</div>
    </div></section>`;
}
function bindAccounts() {
  const root = $('#main .accounts'); if (!root) return;
  root.querySelectorAll('[data-w]').forEach(i => i.style.setProperty('--w', `${i.dataset.w}%`));
}
$('#main').addEventListener('click', async e => {
  const b = e.target.closest('[data-acct-sync],[data-acct-status],[data-acct-clear],[data-acct-remove]');
  if (!b) return;
  const id = Number(b.dataset.acctSync || b.dataset.acctStatus || b.dataset.acctClear || b.dataset.acctRemove), a = acctById(id);
  if (!a) return;
  try {
    if (b.dataset.acctSync) { await api('/api/instagram/sync', { method: 'POST', body: JSON.stringify({ account: id, mode: 'recent' }) }); toast(`Checking @${a.handle} for new saves`); }
    else if (b.dataset.acctStatus) {
      state.accts = await api(`/api/accounts/${id}`, { method: 'POST', body: JSON.stringify({ status: b.dataset.to }) });
      toast(b.dataset.to === 'draft' ? `@${a.handle} saved as a draft. Nothing runs until you resume it.` : `@${a.handle} is running again`);
    } else if (b.dataset.acctClear) {
      if (!(await confirmBox({ title: `Clear @${a.handle}'s library?`, danger: true, yes: 'Clear library',
        body: `<p>Deletes ${plural(a.counts?.done || 0, 'note')}, their frames and the saved-list copy for @${esc(a.handle)} from this computer. The account stays connected, so you can read its saves again from scratch. This cannot be undone.</p>` }))) return;
      state.accts = await api(`/api/accounts/${id}/clear`, { method: 'POST', body: '{}' }); toast(`@${a.handle}'s library cleared`);
      if (id === state.account) await load();
    } else {
      if (!(await confirmBox({ title: `Remove @${a.handle}?`, danger: true, yes: 'Remove account',
        body: `<p>Deletes @${esc(a.handle)}'s library from this computer and disconnects the account. This cannot be undone. Instagram itself is not touched.</p>` }))) return;
      state.accts = await api(`/api/accounts/${id}`, { method: 'DELETE' }); toast(`@${a.handle} removed`);
      state.account = state.accts.current; await load();
    }
  } catch (err) { toast(err.message); }
  render();
});

// ---------- Getting more saves, from inside the library ----------
// The library always says where the notes came from and how to get more: check Instagram for new saves,
// or open the picker and choose older ones.
function agoText(t) {
  if (!t) return 'not checked yet';
  const m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
  if (m < 1) return 'checked just now';
  if (m < 60) return `checked ${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `checked ${h} ${h === 1 ? 'hour' : 'hours'} ago`;
  const d = Math.round(h / 24);
  return `checked ${d} ${d === 1 ? 'day' : 'days'} ago`;
}
function savesNumbers() {
  const a = curAcct();
  if (!a) return null;
  const inLib = Object.values(a.counts || {}).reduce((n, v) => n + (typeof v === 'number' ? v : 0), 0);
  return { a, inLib, unread: Math.max(0, (a.savedListed || 0) - inLib), busy: !!(a.sync?.running || state.sync?.running) };
}
function savesButtons(n) {
  return `<button class="btn" type="button" data-get="new"${n.busy ? ' disabled' : ''}>${n.busy ? 'Checking Instagram…' : 'Check for new saves'}</button>
    <button class="btn ghost" type="button" data-get="pick">Choose saves to read</button>`;
}
function savesStrip() {
  if (state.settings?.demo) return '';
  const n = savesNumbers();
  if (!n) return '';
  const line = n.unread
    ? `<b>${n.unread} more ${n.unread === 1 ? 'save' : 'saves'}</b> listed from Instagram and not read yet.`
    : `Saved something new on ${siteName()}? Bring it in here.`;
  return `<section class="saves-strip" aria-label="Get more saves">
    <span class="ig-mark" aria-hidden="true"></span>
    <div class="ss-text"><p>${line}</p><small>@${esc(n.a.handle)}, ${agoText(n.a.lastSyncAt)}</small></div>
    <div class="ss-btns">${savesButtons(n)}</div>
  </section>`;
}
function savesEnd() {
  if (state.settings?.demo) return '';
  const n = savesNumbers();
  if (!n) return '';
  return `<section class="saves-end">
    <h2>That's every note so far.</h2>
    <p class="sub">${n.unread ? `${n.unread} more of your saves are listed and waiting. Pick the ones worth reading, or check Instagram for anything newer.` : 'Check Instagram for anything you saved since, or pick older saves to read.'}</p>
    <div class="btns">${savesButtons(n)}</div>
  </section>`;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-get]');
  if (!b) return;
  if (b.dataset.get === 'pick') { await openPicker(); return; }
  b.disabled = true; b.textContent = 'Checking Instagram…';
  try { await api('/api/instagram/sync', { method: 'POST', body: JSON.stringify({ account: state.account, mode: 'recent' }) }); toast('Checking Instagram for new saves. New ones are read newest first.'); }
  catch (err) { toast(err.message); b.disabled = false; b.textContent = 'Check for new saves'; }
});
