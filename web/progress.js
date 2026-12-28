// Progress: one bar for the whole batch, the four steps each post goes through, and every post as a tile.
// A tile whose note is ready opens it in the reader, over this page.
const Q_STEPS = [['triage', 'Check topic'], ['download', 'Download'], ['perceive', 'Read & listen'], ['analyze', 'Write note']];
const stepIndex = r => (r.status === 'done' ? 4 : Math.max(0, Q_STEPS.findIndex(s => s[0] === (r.step || 'triage'))));
const Q_FILTERS = [['all', 'All'], ['ready', 'Ready to read'], ['moving', 'In progress'], ['skipped', 'Skipped'], ['failed', "Couldn't read"], ['deal', 'Deals']];
const qMatch = (r, f) => f === 'all' || (f === 'ready' && r.status === 'done') || (f === 'moving' && (r.status === 'queued' || r.status === 'processing'))
  || (f === 'skipped' && r.status === 'skipped') || (f === 'failed' && r.status === 'failed') || (f === 'deal' && r.entry?.kind === 'deal');
const Q_LABEL = { done: 'Ready', processing: 'Working', queued: 'Waiting', skipped: 'Skipped', failed: "Couldn't read" };
// The newest saves are read first, so the grid follows that order: working, then waiting, then finished ones.
const Q_ORDER = { processing: 0, queued: 1, done: 2, failed: 3, skipped: 4 };
let qLimit = 60;

function progressReady() {
  return [...state.reels.values()].filter(r => r.status === 'done' && r.entry).sort((a, b) => (b.added_at || '').localeCompare(a.added_at || ''));
}
function qThumb(r) {
  const f = r.entry?.key_frames?.[0];
  if (f) return `<img alt="" loading="lazy" src="${mediaSrc(r, f)}">`;
  if (r.account && r.code) return `<img alt="" loading="lazy" class="qsaved" src="/thumbs/${r.account}/${encodeURIComponent(r.code)}.jpg">`;
  return '';
}
function qTile(r) {
  const i = stepIndex(r), ready = r.status === 'done' && r.entry, deal = r.entry?.kind === 'deal';
  const title = r.entry?.title || r.title || (r.caption || '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Saved post';
  const who = r.entry?.creator?.name || r.creator || (r.handle ? '@' + r.handle : '');
  const now = r.status === 'processing' ? `${STAGE_LABEL[r.step] || 'Working'}…` : r.status === 'queued' ? `Next: ${Q_STEPS[i][1].toLowerCase()}`
    : r.status === 'skipped' ? (r.skip_reason || 'Not worth a note') : r.status === 'failed' ? (r.error || 'Something went wrong') : `${(r.entry?.resources || []).filter(x => x.url).length} links`;
  const act = ready ? `<span class="qact">Read note</span>` : r.status === 'failed' ? `<button class="link" type="button" data-retry="${esc(r.id)}">Try again</button>`
    : r.status === 'skipped' ? `<button class="link" type="button" data-force="${esc(r.id)}">Read it anyway</button>` : '';
  return `<article class="qtile s-${r.status}${ready ? ' ready' : ''}${deal ? ' is-deal' : ''}${ready && !opened.has(r.id) ? ' unseen' : ''}"${ready ? ` data-q="${esc(r.id)}" tabindex="0" role="button" aria-label="Read the note: ${esc(title)}"` : ''}>
    <div class="qthumb"><span class="qcap">${esc((r.caption || r.entry?.one_line || title).replace(/\s+/g, ' ').slice(0, 160))}</span>${qThumb(r)}<span class="qstat">${Q_LABEL[r.status] || r.status}</span>${deal ? '<span class="qdeal">Deal</span>' : ''}</div>
    <div class="qbody"><b>${esc(title)}</b><small>${esc(who)}</small>
      <div class="qsteps" aria-label="Step ${Math.min(i + 1, 4)} of 4">${Q_STEPS.map((s, k) => `<i class="${k < i ? 'on' : k === i && r.status === 'processing' ? 'now' : ''}${r.status === 'failed' && k === i ? ' bad' : ''}"></i>`).join('')}</div>
      <p class="qnow">${esc(now)}</p>${act}</div>
  </article>`;
}
function viewProgress() {
  const all = [...state.reels.values()];
  const n = s => all.filter(r => r.status === s).length;
  const done = n('done'), working = n('processing'), waiting = n('queued'), skipped = n('skipped'), failed = n('failed');
  const total = all.length || 1, togo = working + waiting, finished = done + skipped + failed;
  const pct = x => (x / total * 100).toFixed(2);
  const cur = all.find(r => r.status === 'processing');
  const sy = state.sync || {}, q = state.queue || {};
  const line = sy.running ? `Reading your Saved list on Instagram: ${sy.found} found, ${sy.added} new.`
    : q.holdUntil > Date.now() ? `Instagram asked us to slow down. Reading resumes at ${new Date(q.holdUntil).toLocaleTimeString([], { timeStyle: 'short' })}.`
    : isDraft() && togo ? `This account is a draft, so ${togo} waiting ${togo === 1 ? 'save is' : 'saves are'} on hold. Resume it on the Accounts page to keep reading.`
    : q.paused && togo ? `Paused with ${togo} to go. Pausing is remembered, even after a restart.`
    : q.aiHold && togo ? 'Waiting for the AI.'
    : cur ? `Now: ${(STAGE_LABEL[cur.step] || 'working').toLowerCase()} for ${esc(cur.creator || (cur.handle ? '@' + cur.handle : 'a post'))}.`
    : togo ? 'Starting the next post…' : 'Everything you chose has been read.';
  // How many posts sit at each step right now, and which step is busy.
  const atStep = k => all.filter(r => (r.status === 'queued' || r.status === 'processing') && stepIndex(r) === k).length;
  const busyStep = cur ? stepIndex(cur) : -1;
  const ready = progressReady(), fresh = ready.filter(r => !opened.has(r.id));
  const f = state.qf || 'all';
  const list = all.filter(r => qMatch(r, f) && (f !== 'all' || r.status !== 'skipped')).sort((a, b) => (Q_ORDER[a.status] - Q_ORDER[b.status]) || (b.added_at || '').localeCompare(a.added_at || ''));
  const filters = Q_FILTERS.filter(([k]) => k !== 'deal' || all.some(r => r.entry?.kind === 'deal'))
    .map(([k, label]) => { const c = all.filter(r => qMatch(r, k)).length; return `<button type="button" class="lens" data-qf="${k}" aria-pressed="${f === k}">${label}<span>${c}</span></button>`; }).join('');
  return `<section class="prog">
    <div class="prog-head">
      <h1 class="stack small"><span>${done} ${done === 1 ? 'note' : 'notes'} from ${all.length} ${all.length === 1 ? 'save' : 'saves'}.</span><span>${togo ? `${togo} to go.` : 'All done.'}</span>${skipped + failed ? `<span>${[skipped && `${skipped} skipped`, failed && `${failed} couldn't be read`].filter(Boolean).join(', ')}.</span>` : ''}</h1>
      <p class="sub prog-line">${togo && !q.paused && !q.aiHold ? '<span class="spin"></span>' : ''}${line}</p>
    </div>
    ${brakeBanner()}
    <div class="pbar" role="progressbar" aria-valuemin="0" aria-valuemax="${all.length}" aria-valuenow="${finished}" aria-label="${finished} of ${all.length} posts finished">
      <i class="seg ok" data-w="${pct(done)}"></i><i class="seg skip" data-w="${pct(skipped)}"></i><i class="seg bad" data-w="${pct(failed)}"></i><i class="seg run" data-w="${pct(working)}"></i>
    </div>
    <ul class="plegend"><li class="ok">${done} ready</li><li class="run">${working} working</li><li class="wait">${waiting} waiting</li><li class="skip">${skipped} skipped</li>${failed ? `<li class="bad">${failed} couldn't read</li>` : ''}</ul>
    <ol class="psteps" aria-label="The four steps every post goes through">${Q_STEPS.map(([k, label], i) => `<li class="${i === busyStep ? 'busy' : ''}"><b>${label}</b><span>${atStep(i) ? `${atStep(i)} here` : '—'}</span></li>`).join('')}<li class="end"><b>In your library</b><span>${done}</span></li></ol>
    <div class="btns">
      <button class="btn small" type="button" data-sync${sy.running ? ' disabled' : ''}>Check for new saves</button>
      <button class="btn ghost small" type="button" data-more>Choose more saves</button>
      ${togo ? `<button class="btn ghost small" id="pauseBtn" type="button">${q.paused ? 'Resume' : 'Pause'}</button>` : ''}
      ${failed ? '<button class="btn ghost small" id="retryAll" type="button">Try the failed ones again</button>' : ''}
    </div>
    ${otherAccountsLine()}
  </section>
  ${ready.length >= 2 ? `<section class="ready-band">
    <div class="rb-stack" aria-hidden="true">${ready.slice(0, 3).map(r => `<span>${qThumb(r)}</span>`).join('')}</div>
    <div><h2>${fresh.length ? `${fresh.length} new ${fresh.length === 1 ? 'note is' : 'notes are'} ready.` : `${ready.length} notes are ready.`}</h2><p class="sub">Read them one after another here, without leaving this page.</p></div>
    <button class="btn" type="button" data-read-ready>${fresh.length ? `Read the ${fresh.length} new ${fresh.length === 1 ? 'note' : 'notes'}` : 'Read the notes'}</button>
  </section>` : ''}
  <div class="lenses qfilters" role="group" aria-label="Show">${filters}</div>
  ${f === 'skipped' ? skippedGroups(list) : list.length ? `<div class="qgrid">${list.slice(0, qLimit).map(qTile).join('')}</div>${list.length > qLimit ? `<div class="btns center"><button class="btn ghost" type="button" data-qmore>Show ${Math.min(60, list.length - qLimit)} more</button></div>` : ''}`
    : `<div class="nomatch"><h2>Nothing here</h2><p class="sub">No posts match this filter.</p></div>`}`;
}

// The reader's next/previous follow what this page shows.
function progressReaderList() {
  const f = state.qf || 'all', fresh = state.readFresh;
  const l = progressReady().filter(r => (fresh ? fresh.includes(r.id) : qMatch(r, f)));
  return l.length ? l : progressReady();
}
document.addEventListener('click', e => {
  const t = e.target;
  if (t.closest('[data-qf]')) { state.qf = t.closest('[data-qf]').dataset.qf; state.readFresh = null; qLimit = 60; render(); return; }
  if (t.closest('[data-qmore]')) { qLimit += 60; render(); return; }
  if (t.closest('[data-read-ready]')) {
    const ready = progressReady(), fresh = ready.filter(r => !opened.has(r.id));
    state.readFresh = (fresh.length ? fresh : ready).map(r => r.id);
    openReader(state.readFresh[0]); return;
  }
  const tile = t.closest('[data-q]');
  if (tile && !t.closest('button, a')) { state.readFresh = null; openReader(tile.dataset.q); }
});
document.addEventListener('keydown', e => { const tile = e.target.closest?.('[data-q]'); if (tile && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openReader(tile.dataset.q); } });
// A saved post's picture may be gone from Instagram's servers: show the blank tile instead of a broken image.
document.addEventListener('error', e => { if (e.target.matches?.('.qthumb img, .rb-stack img, .sthumb img')) e.target.remove(); }, true);

// The two brakes, explained in plain words with the one action that fixes each. Shown on Progress, Home and Library.
function brakeBanner() {
  const q = state.queue || {}, c = q.counts || {}, waiting = (c.waiting || 0) + (c.working || 0);
  const at = t => new Date(t).toLocaleTimeString([], { timeStyle: 'short' });
  const out = [];
  for (const h of q.igHold || []) out.push(`<div class="brake b-ig" role="status"><span class="brake-ic" aria-hidden="true"></span>
    <div><b>Downloads for @${esc(h.handle)} are waiting for you.</b><p>${esc(h.reason || 'The browser is no longer logged in to Instagram.')} Nothing failed: those saves stay in line.</p></div>
    <div class="brake-act"><button class="btn small" type="button" data-ig-retry="${h.account}">I've logged in, resume</button></div></div>`);
  if (q.aiHold) out.push(`<div class="brake b-ai" role="status"><span class="brake-ic" aria-hidden="true"></span>
    <div><b>Reading is paused. ${esc(q.aiHold.reason)}</b><p>Nothing failed. ${waiting ? `${waiting} ${waiting === 1 ? 'save is' : 'saves are'} waiting and` : 'Reading'} will try again ${q.aiHold.until > Date.now() ? `at ${at(q.aiHold.until)}` : 'now'}.</p></div>
    <div class="brake-act"><button class="btn small" type="button" data-ai-retry>Try now</button><button class="btn ghost small" type="button" data-open-sec="system">Change AI</button></div></div>`);
  return out.join('');
}
document.addEventListener('click', async e => {
  const ai = e.target.closest('[data-ai-retry]'), ig = e.target.closest('[data-ig-retry]'), sec = e.target.closest('[data-open-sec]');
  if (sec) { openSettings(sec.dataset.openSec); return; }
  if (!ai && !ig) return;
  const b = ai || ig; b.disabled = true;
  try { state.queue = await api('/api/queue', { method: 'POST', body: JSON.stringify(ai ? { aiRetry: true } : { igRetry: +ig.dataset.igRetry }) }); toast(ai ? 'Trying the AI again' : 'Logged in. Downloads resume.'); render(); }
  catch (err) { toast(err.message); b.disabled = false; }
});

// Skipped posts, grouped by why, as compact rows: hundreds of skips stay readable, and each group has one clear action.
const SKIP_GROUPS = [
  ['meme', 'Memes and jokes', r => /meme|joke/i.test(r)],
  ['topic', 'Not one of your topics', r => /interest|topic|off.?topic|not useful|not a match|not one of/i.test(r)],
  ['ad', 'Ads and giveaways', r => /advert|sponsor|giveaway|promotion/i.test(r)],
  ['quiet', 'Nothing said or written', r => /nothing (said|to read)|silent|no speech|visual/i.test(r)],
  ['old', 'Older than your window', r => /^posted /i.test(r)],
  ['gone', 'Deleted or private', r => /unavailable|deleted|private/i.test(r)],
  ['other', 'Other reasons', () => true],
];
let skipOpen = {};
function skippedGroups(list) {
  if (!list.length) return `<div class="nomatch"><h2>Nothing skipped</h2><p class="sub">Every save you chose was worth a note.</p></div>`;
  const groups = SKIP_GROUPS.map(([k, label, test]) => [k, label, []]);
  for (const r of list) groups[SKIP_GROUPS.findIndex(([, , t]) => t(r.skip_reason || ''))][2].push(r);
  return `<div class="skipgroups">${groups.filter(g => g[2].length).map(([k, label, rows]) => {
    const open = skipOpen[k], shown = open ? rows : rows.slice(0, 6);
    const act = k === 'topic' ? `<button class="btn ghost small" type="button" data-open-sec="topics">Change topics</button>` : '';
    return `<section class="skipgroup"><header><h3>${label}</h3><span class="count">${rows.length}</span>${act}</header>
      <ul class="skiprows">${shown.map(r => `<li><span class="sthumb">${qThumb(r)}</span><span class="stext"><b>${esc((r.caption || r.title || 'A saved post').replace(/\s+/g, ' ').slice(0, 110))}</b><small>${esc(r.creator || (r.handle ? '@' + r.handle : ''))}${r.skip_reason && k === 'other' ? ` · ${esc(r.skip_reason)}` : ''}</small></span><button class="link" type="button" data-force="${esc(r.id)}">Read it anyway</button></li>`).join('')}</ul>
      ${rows.length > 6 ? `<button class="link more" type="button" data-skipopen="${k}">${open ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}</section>`;
  }).join('')}</div>`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-skipopen]'); if (b) { skipOpen[b.dataset.skipopen] = !skipOpen[b.dataset.skipopen]; render(); } });
