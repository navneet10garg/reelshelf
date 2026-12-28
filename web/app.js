'use strict';
// Unsavely web app. Plain JavaScript, no build step, no third-party code.
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const href = u => (/^https?:\/\//i.test(u || '') ? esc(u) : '');
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const ext = (u, text) => (href(u) ? `<a href="${href(u)}" target="_blank" rel="noopener noreferrer">${esc(text || hostOf(u))}</a>` : esc(text || ''));
const KINDS = [['how-to', 'How-tos'], ['recipe', 'Recipes'], ['workout', 'Workouts'], ['tool', 'Tools'], ['place', 'Places'], ['idea', 'Ideas'], ['reading', 'Reading'], ['design', 'Design'], ['money', 'Money'], ['news', 'News'], ['deal', 'Deals'], ['fun', 'Fun'], ['other', 'Other']];
const LEGACY_KIND = { ai: 'tool', tech: 'tool', product: 'idea', article: 'reading' };
const kindOf = e => { const k = LEGACY_KIND[e.kind] || e.kind; return KINDS.some(([x]) => x === k) ? k : 'other'; };
const KIND_LABEL = Object.fromEntries(KINDS);
const STAGE_LABEL = { triage: 'Checking topic', download: 'Downloading', perceive: 'Reading frames, slides and speech', analyze: 'Writing the entry and finding links' };

const state = { reels: new Map(), queue: null, sync: null, settings: null, view: 'home', kind: new Set(), topic: new Set(), q: '', check: null, step: null, amount: 'all', howMany: '20', tools: null,
  account: null, accts: null, coll: null, collections: null, adding: false, previous: 'draft', chooser: { mode: 'newest', n: '15' }, pick: null };
// Which notes have been opened: kept in this browser only, to show what is new to you.
const opened = new Set((() => { try { return JSON.parse(localStorage.getItem('rs.opened') || '[]'); } catch { return []; } })());
const markOpened = id => { noteReadToday(); if (opened.has(id)) return; opened.add(id); try { localStorage.setItem('rs.opened', JSON.stringify([...opened])); } catch {} };
const seen = new Set();
state.lens = null; state.moreTopics = false; state.profile = null;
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
  if (state.kind.size && !state.kind.has(kindOf(e))) return false;
  if (state.topic.size && !(e.topics || []).some(t => state.topic.has(t.toLowerCase()))) return false;
  if (state.lens && !lensFn(state.lens)?.(r)) return false;
  if (!inColl(r)) return false;
  if (state.q && !state.q.toLowerCase().split(/\s+/).every(w => hay(r).includes(w))) return false;
  return true;
}
function chipRow(rowSel, items, set) {
  const row = $(rowSel); row.querySelectorAll('.chip-f').forEach(n => n.remove());
  for (const [value, label, n] of items) {
    const b = document.createElement('button');
    b.className = `chip-f${rowSel === '#rowKind' ? ` k-${value}` : ''}`; b.type = 'button'; b.setAttribute('aria-pressed', set.has(value));
    b.innerHTML = `${esc(label)}<span class="n">${n}</span>`;
    b.onclick = () => { set.has(value) ? set.delete(value) : set.add(value); render(); };
    row.append(b);
  }
}
function buildFilters() {
  const all = entries().filter(inColl);
  const kc = new Map(), tc = new Map();
  for (const r of all) {
    kc.set(kindOf(r.entry), (kc.get(kindOf(r.entry)) || 0) + 1);
    for (const t of r.entry.topics || []) { const k = t.toLowerCase(); tc.set(k, (tc.get(k) || 0) + 1); }
  }
  const kinds = KINDS.filter(([k]) => kc.get(k));
  chipRow('#rowKind', kinds.length > 1 || state.kind.size ? kinds.map(([k, l]) => [k, l, kc.get(k)]) : [], state.kind);
  const min = all.length < 40 ? 1 : 2;
  const topics = [...tc].filter(([t, n]) => n >= min || state.topic.has(t)).sort((a, b) => b[1] - a[1]).slice(0, 28);
  const shown = state.moreTopics ? topics : topics.filter(([t], i) => i < 8 || state.topic.has(t));
  chipRow('#rowTopic', shown.map(([t, n]) => [t, t, n]), state.topic);
  if (topics.length > 8) {
    const m = document.createElement('button'); m.type = 'button'; m.className = 'chip-f more';
    m.textContent = state.moreTopics ? 'Fewer topics' : `${topics.length - 8} more topics`;
    m.onclick = () => { state.moreTopics = !state.moreTopics; buildFilters(); };
    $('#rowTopic').append(m);
  }

}

// ---------- Views ----------
const thumb = (r, n = 2) => (r.entry.key_frames || []).slice(0, n).map(f => `<img loading="lazy" alt="" src="/media/${encodeURIComponent(r.id)}/${encodeURIComponent(f)}">`).join('');

// ---------- Welcome, setup and the reading ring ----------
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const turn = fn => (document.startViewTransition && !reduced ? document.startViewTransition(fn) : fn());
// Before setup the app shows the website itself at /welcome/; this is only a fallback while that loads.
function viewWelcome() { return `<section class="page solo"><h2>Welcome to Unsavely</h2><p class="sub">Set up your library in three short steps.</p><div class="btns"><button class="btn" id="beginSetup" type="button">Set up my library</button></div></section>`; }
function viewAbout() { return `${viewWelcome()}<div class="backbar"><button class="btn" type="button" data-goto="home">Back to my shelf</button></div>`; }

const STEPS = ['Choose your AI', 'Where your saves are', 'Connect your saves', 'Pick your topics', 'Choose how many', 'Your first notes'];
function wizard(body) {
  return `<div class="wizard"><ol class="rail">${STEPS.map((t, i) => `<li class="${i < state.step ? 'done' : i === state.step ? 'now' : ''}">${esc(t)}</li>`).join('')}</ol>
    <section class="page" aria-live="polite">${body}</section></div>`;
}
const navRow = (next, nextLabel = 'Continue', disabled = false) => `<div class="nav"><button class="btn ghost" data-back type="button">Back</button>
  ${next ? `<button class="btn" data-next="${next}" type="button"${disabled ? ' disabled' : ''}>${esc(nextLabel)}</button>` : ''}</div>`;

// The AI engine: Claude, a free model in Ollama, or any other model through an OpenAI-compatible server.
const PROVIDERS = [
  { id: 'lmstudio', name: 'LM Studio', base: 'http://127.0.0.1:1234/v1', model: 'qwen2.5-7b-instruct', key: false, where: 'Free app, runs on this computer', learn: 'https://lmstudio.ai/docs/developer', get: 'https://lmstudio.ai' },
  { id: 'anthropic', name: 'Anthropic', base: 'https://api.anthropic.com/v1', model: 'claude-haiku-5-5', key: true, where: 'Claude models with an API key, paid per use', learn: 'https://platform.claude.com/docs/en/api/openai-sdk', get: 'https://platform.claude.com/keys/api-keys' },
  { id: 'openrouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', model: 'meta-llama/llama-3.3-70b-instruct', key: true, where: 'Hundreds of models, one key', learn: 'https://openrouter.ai/docs/quickstart', get: 'https://openrouter.ai/keys' },
  { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', key: true, where: 'GPT models, paid per use', learn: 'https://platform.openai.com/docs/quickstart', get: 'https://platform.openai.com/api-keys' },
  { id: 'gemini', name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', key: true, where: 'Has a free tier', learn: 'https://ai.google.dev/gemini-api/docs/openai', get: 'https://aistudio.google.com/apikey' },
  { id: 'groq', name: 'Groq', base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', key: true, where: 'Very fast open models', learn: 'https://console.groq.com/docs/openai', get: 'https://console.groq.com/keys' },
  { id: 'mistral', name: 'Mistral', base: 'https://api.mistral.ai/v1', model: 'mistral-small-latest', key: true, where: 'European open-weight models', learn: 'https://docs.mistral.ai/getting-started/quickstart', get: 'https://console.mistral.ai/api-keys' },
  { id: 'custom', name: 'Something else', base: '', model: '', key: false, where: 'llama.cpp, vLLM, Jan, any OpenAI-compatible address', learn: 'https://github.com/ggml-org/llama.cpp/tree/master/tools/server', get: '' },
];
const OLLAMA_PICKS = [['qwen2.5:7b', 'Recommended. Good at JSON, ~4.7 GB'], ['llama3.1:8b', 'Meta, ~4.9 GB'], ['gemma2:9b', 'Google, ~5.4 GB'], ['mistral:7b', 'Mistral, ~4.1 GB']];
const providerOf = base => PROVIDERS.find(p => p.base && base && base.replace(/\/$/, '') === p.base) || (base ? PROVIDERS.at(-1) : null);
const isLocalUrl = u => { try { return /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(new URL(u).hostname); } catch { return false; } };

function enginePanel() {
  const st = state.settings || {}, eng = state.engine, mode = st.llm || 'claude';
  const card = (v, title, text, tag) => `<button class="choice-card" role="radio" aria-checked="${mode === v}" data-engine="${v}" type="button"><span class="radio"></span><div><b>${title}${tag ? ` <i class="tag">${tag}</i>` : ''}</b><span>${text}</span></div></button>`;
  const status = !eng || eng.mode !== mode ? '<div class="status-line busy"><span class="spin"></span> Checking this computer…</div>'
    : mode === 'api' && !st.apiBaseUrl ? '<div class="status-line"><span>Pick a provider below, fill in the model, then press <b>Save and check</b>.</span></div>'
    : eng.ready ? `<div class="status-line good"><span class="ok">✓</span> Ready${mode === 'api' ? `: ${esc(st.apiModel)} at ${esc(hostOf(st.apiBaseUrl))}` : mode === 'local' ? `: ${esc(st.localModel)} on this computer` : eng.signedIn === null ? '. Claude Code is installed; update it to let Unsavely confirm you are signed in' : ': Claude Code is installed and signed in'}.</div>`
    : `<div class="status-line badl"><span class="bad">✗</span><span>${engineHelp(mode, eng)}</span></div>`;
  let detail = '';
  if (mode === 'claude' && eng?.ready) detail = `<p class="hint">Claude reads each kept post's frames, slides and transcript, and searches the web for the real links. ${ext('https://claude.com/claude-code', 'About Claude Code')}</p>`;
  else if (mode === 'claude') detail = `<div class="explain"><p><b>Set up once</b></p><ol>
      <li>Install Claude Code: ${ext('https://code.claude.com/docs/en/setup', 'install guide')}. One command in ${termName()}.</li>
      <li>Run <code>claude</code> once in ${termName()} and sign in with your Claude Pro or Max plan.</li>
      <li>Come back and press <b>Check again</b>.</li></ol>
      <p class="hint">Claude reads each kept post's frames, slides and transcript, and searches the web for the real links. ${ext('https://claude.com/claude-code', 'About Claude Code')}</p></div>`;
  if (mode === 'local') {
    const have = new Set(eng?.models || []), picks = [...OLLAMA_PICKS.map(p => p[0]), ...have].filter((v, i, a) => a.indexOf(v) === i);
    detail = `<div class="explain"><p><b>Which free model</b></p>
      <div class="model-picks" role="radiogroup" aria-label="Local model">${picks.map(m => { const info = OLLAMA_PICKS.find(p => p[0] === m)?.[1] || 'Installed';
        return `<button type="button" class="mpick" role="radio" aria-checked="${st.localModel === m}" data-local-model="${esc(m)}"><b>${esc(m)}</b><span>${esc(info)}</span><i>${have.has(m) ? 'Installed' : 'Not downloaded'}</i></button>`; }).join('')}</div>
      ${have.has(st.localModel) ? '' : `<p>To download <b>${esc(st.localModel)}</b>, run in ${termName()}: <code>ollama pull ${esc(st.localModel)}</code>, then press <b>Check again</b>.</p>`}
      <p class="hint">No Ollama yet? ${ext('https://ollama.com/download', 'Download Ollama')}, or run <code>npm run setup -- --free</code> in the Unsavely folder. Browse every model in the ${ext('https://ollama.com/library', 'Ollama library')}. Pick one under 10B parameters unless your computer has lots of memory.</p></div>`;
  }
  if (mode === 'api') {
    const pv = providerOf(st.apiBaseUrl) || PROVIDERS.find(p => p.id === state.provider) || PROVIDERS[0];
    const chosen = state.provider ? PROVIDERS.find(p => p.id === state.provider) : pv;
    const remote = chosen.base ? !isLocalUrl(chosen.base) : (st.apiBaseUrl && !isLocalUrl(st.apiBaseUrl));
    detail = `<div class="explain"><p><b>Pick a provider</b></p>
      <div class="model-picks providers" role="radiogroup" aria-label="Provider">${PROVIDERS.map(p => `<button type="button" class="mpick" role="radio" aria-checked="${chosen.id === p.id}" data-provider="${p.id}"><b>${esc(p.name)}</b><span>${esc(p.where)}</span></button>`).join('')}</div>
      <div class="form-grid api-form">
        <label class="field"><span>Address</span><input id="apiBase" type="url" spellcheck="false" autocomplete="off" placeholder="https://…/v1" value="${esc(state.provider && chosen.base ? chosen.base : st.apiBaseUrl || chosen.base)}"></label>
        <label class="field"><span>Model name</span><input id="apiModel" spellcheck="false" autocomplete="off" placeholder="${esc(chosen.model || 'model-name')}" value="${esc(state.provider && state.provider !== pv.id ? chosen.model : st.apiModel || chosen.model)}"></label>
        <label class="field"><span>API key${chosen.key ? '' : ' (if it needs one)'}</span><input id="apiKey" type="password" autocomplete="off" spellcheck="false" placeholder="${st.apiKeySet ? 'Saved. Leave empty to keep it' : chosen.key ? 'Paste your key' : 'Not needed on this computer'}"></label>
      </div>
      <div class="btns"><button class="btn" type="button" id="apiSave">Save and check</button>${chosen.get ? ext(chosen.get, chosen.key ? `Get a ${chosen.name} key` : `Get ${chosen.name}`) : ''} ${ext(chosen.learn, 'How to set it up')}</div>
      <p class="hint">${remote ? `<b>Privacy:</b> ${esc(chosen.id === 'custom' ? 'That service' : chosen.name)} receives the caption, transcript and on-screen text of each post that passes the topic check, under its own privacy terms. Your library still stays on this computer.`
        : chosen.id === 'custom' && !st.apiBaseUrl ? '<b>Privacy:</b> a server on this computer (an address starting http://127.0.0.1 or http://localhost) keeps everything here. A hosted service receives the text of each kept post.'
        : 'This server runs on this computer, so nothing leaves it.'} The key is stored only in <code>data/settings.json</code> and is never shown again.</p></div>`;
  }
  return `<div class="choices three" role="radiogroup" aria-label="AI engine">
      ${card('local', 'Free, on this computer', 'Open-source models in Ollama. No account and no cost. Reads the transcript and on-screen text. Slower, and its notes are simpler.', 'Private')}
      ${card('claude', 'With my Claude plan', 'Claude Code on a Claude subscription you already have. Also looks at frames and slides as images, and searches the web for links. Uses your plan’s limits.')}
      ${card('api', 'Another AI model', 'Anthropic, OpenAI, Gemini, OpenRouter, Groq, Mistral, LM Studio or any OpenAI-compatible server. Reads the transcript and on-screen text.')}
    </div>${status}${detail}`;
}
function engineHelp(mode, eng) {
  if (mode === 'claude') return eng.installed ? 'Claude Code is installed but not signed in. Run <code>claude</code> in ${termName()} once, sign in, then press <b>Check again</b>.'
    : 'Claude Code is not installed on this computer. Follow the steps below, or pick <b>Free</b>.';
  if (mode === 'local') return eng.models?.length || eng.error ? `The model <b>${esc(state.settings.localModel)}</b> is not downloaded yet.` : 'Ollama is not running on this computer. Install or start it, then press Check again.';
  return esc(eng.error || 'That model server is not answering.');
}
function bindEngine(root) {
  root.querySelectorAll('[data-engine]').forEach(b => { b.onclick = async () => {
    try { state.settings = { ...state.settings, ...(await api('/api/settings', { method: 'POST', body: JSON.stringify({ llm: b.dataset.engine }) })) }; } catch (e) { toast(e.message); }
    state.settings.llm = b.dataset.engine; state.engine = null; state.provider = null; rerenderEngine(); loadTools(); }; });
  root.querySelectorAll('[data-local-model]').forEach(b => { b.onclick = async () => {
    try { state.settings = { ...state.settings, ...(await api('/api/settings', { method: 'POST', body: JSON.stringify({ localModel: b.dataset.localModel }) })) }; } catch (e) { return toast(e.message); }
    state.engine = null; rerenderEngine(); loadTools(); }; });
  root.querySelectorAll('[data-provider]').forEach(b => { b.onclick = () => { state.provider = b.dataset.provider; rerenderEngine(); }; });
  const sv = root.querySelector('#apiSave'); if (sv) sv.onclick = async () => {
    const patch = { llm: 'api', apiBaseUrl: $('#apiBase').value.trim(), apiModel: $('#apiModel').value.trim(), apiKey: $('#apiKey').value.trim() };
    try { state.settings = { ...state.settings, ...(await api('/api/settings', { method: 'POST', body: JSON.stringify(patch) })) }; } catch (e) { return toast(e.message); }
    state.provider = null; state.engine = null; rerenderEngine(); loadTools(); };
  const rc = root.querySelector('#recheck'); if (rc) rc.onclick = () => { state.engine = null; rerenderEngine(); loadTools(); };
}
// The engine panel lives on the first setup step and in Settings; redraw whichever is showing.
function rerenderEngine() { if ($('#settings').open && settingsSec === 'system') renderSettings(); else render(); }

function stepEngine() {
  const ready = state.engine?.mode === (state.settings?.llm || 'claude') && state.engine.ready;
  return `<h2>Pick who writes your notes</h2>
    <p class="sub">An AI reads each saved reel and writes its short note. Pick the one that suits you. You can switch any time in Settings.</p>
    ${enginePanel()}
    ${navRow(1, 'Continue', !ready)}<p class="hint"><button class="link" id="recheck" type="button">Check again</button></p>`;
}
// Where the saves come from. Instagram and X read through the browser's own login; Reddit starts from its data export.
const PLAT = {
  instagram: { name: 'Instagram', open: 'https://www.instagram.com/', login: 'https://www.instagram.com/accounts/login/', saved: 'Saved list', what: 'Saved reels and posts' },
  x: { name: 'X', open: 'https://x.com/i/bookmarks', login: 'https://x.com/login', saved: 'bookmarks', what: 'Bookmarks and Lists' },
  reddit: { name: 'Reddit', open: 'https://www.reddit.com/user/me/saved/', login: 'https://www.reddit.com/login', saved: 'saved posts', what: 'Saved posts' },
};
// The open account's site, for wording ('Instagram', 'X', 'Reddit'), and the right verb for a post's link.
// The computer's own words: Terminal on a Mac, PowerShell on Windows.
const isWinOS = () => state.settings?.os === 'win32';
const termName = () => (isWinOS() ? 'PowerShell' : 'Terminal');
const siteName = () => PLAT[curAcct()?.platform || 'instagram'].name;
const openLabel = u => (/^https:\/\/(www\.)?reddit\.com\//.test(u || '') ? 'Open on Reddit' : /^https:\/\/(x|twitter)\.com\//.test(u || '') ? 'Open on X' : 'Watch on Instagram');
const platform = () => (PLAT[state.platform] ? state.platform : PLAT[localStorage.getItem('rs.platform')] ? localStorage.getItem('rs.platform') : 'instagram');
const riskKey = (p = platform()) => (p === 'instagram' ? 'rs.riskAck' : `rs.riskAck.${p}`);
const riskOk = (p = platform()) => localStorage.getItem(riskKey(p)) === '1';
function platformPicker() {
  const p = platform();
  return `<div class="choices plat-pick" role="radiogroup" aria-label="Where your saves are">${Object.entries(PLAT).map(([k, v]) =>
    `<button class="choice-card" role="radio" type="button" aria-checked="${p === k}" data-platform="${k}"><span class="radio"></span><div><b>${v.name}</b><span>${v.what}</span></div></button>`).join('')}</div>`;
}
// Said plainly before anything touches the site, and acknowledged once per site.
const RISK = {
  instagram: "Unsavely reads your saved list the way you would scroll it: one post at a time, with pauses between requests. Even so, automated access is against Instagram's Terms of Use, and Instagram can ask you to confirm it's you, or briefly limit an account that makes many requests.",
  x: "Unsavely reads your bookmarks the way you would scroll them: one page at a time, with pauses between requests. Even so, automated access is against X's Terms of Service, and X can ask you to confirm it's you, or briefly limit an account that makes many requests.",
  reddit: "Unsavely reads your saved posts the way you would scroll them: one page at a time, with pauses between requests. Even so, automated access is against Reddit's User Agreement, and Reddit can block it. If Reddit shows its bot check, Unsavely stops and never tries to get past it.",
};
const riskBox = (p = platform()) => `<div class="explain risk"><p><b>About your ${PLAT[p].name} account</b></p>
    <p>${RISK[p]}</p>
    <ul><li>Start with your 15 newest saves.</li><li>Leave the pauses between requests on.</li><li>Don't use an account you couldn't afford to have checked or limited.</li></ul>
    <label class="field check"><input type="checkbox" id="riskAck" data-risk="${p}"${riskOk(p) ? ' checked' : ''}> I understand, and I'm using Unsavely on my own account at my own risk.</label></div>`;
function stepLogin() {
  if (state.adding && platform() === 'instagram') return `<h2>Log in to the account you want to add</h2>${platformPicker()}
    <p class="sub">Unsavely reads each account's saved list through the Instagram login in your browser. One browser profile holds one Instagram login at a time.</p>
    <div class="explain"><ol>
      <li><b>To keep both accounts running:</b> open a separate Chrome profile (click your picture at the top right of Chrome, then <b>Add</b>), and log in to the new Instagram account there.</li>
      <li><b>To switch for now:</b> log in to the new account in your usual browser. The other account's library is kept, but it can't check for new saves until that login is back.</li>
      <li>Come back here and press <b>I'm logged in</b>.</li></ol></div>
    <div class="explain"><p><b>Your accounts stay apart</b></p>Before anything is imported, Unsavely checks which Instagram account the browser is logged in to. If it's not the account you picked, nothing is kept.</div>
    ${riskBox()}
    <div class="btns"><a class="btn ghost" href="https://www.instagram.com/" target="_blank" rel="noopener noreferrer">Open Instagram</a></div>
    ${navRow(2, "I'm logged in", !riskOk())}`;
  const p = platform();
  if (p === 'x') return `<h2>Where are your saves?</h2>${platformPicker()}
    <p class="sub">Unsavely reads your X bookmarks, and any Lists you add, through the X you're already logged in to on this computer. No X developer account, no keys.</p>
    <div class="explain"><ol>
      <li>Press <b>Open X</b>. Your bookmarks open in a new tab.</li>
      <li>If you see them, you're logged in. If not, log in there as usual.</li>
      <li>Come back to this tab and press <b>I'm logged in</b>.</li></ol></div>
    ${riskBox('x')}
    <div class="btns"><a class="btn ghost" href="${PLAT.x.open}" target="_blank" rel="noopener noreferrer">Open X</a></div>
    ${navRow(2, "I'm logged in", !riskOk('x'))}`;
  if (p === 'reddit') return `<h2>Where are your saves?</h2>${platformPicker()}
    <p class="sub">Unsavely reads your saved Reddit posts through the Reddit you're already logged in to on this computer. No password, no keys.</p>
    <div class="explain"><ol>
      <li>Press <b>Open Reddit</b>. Your saved posts open in a new tab.</li>
      <li>If you see them, you're logged in. If not, log in there as usual.</li>
      <li>Come back to this tab and press <b>I'm logged in</b>.</li></ol></div>
    ${riskBox('reddit')}
    <div class="btns"><a class="btn ghost" href="${PLAT.reddit.open}" target="_blank" rel="noopener noreferrer">Open Reddit</a></div>
    ${navRow(2, "I'm logged in", !riskOk('reddit'))}`;
  return `<h2>Where are your saves?</h2>${platformPicker()}<h3 class="plat-sub">First, open Instagram in this browser</h3>
    <p class="sub">Unsavely reads your Saved list the way you would: through the Instagram you're already logged in to, on this computer.</p>
    <div class="explain"><ol>
      <li>Press <b>Open Instagram</b>. It opens in a new tab.</li>
      <li>If you see your feed, you are already logged in. If not, log in there with your username and password.</li>
      <li>Come back to this tab and press <b>I'm logged in</b>.</li></ol></div>
    <div class="explain"><p><b>Why we never ask for your password</b></p>Your password stays between you and Instagram. Unsavely only uses the login your browser already has, and only on this computer. There's no Unsavely server, so nothing is sent to us.</div>
    ${riskBox()}
    <div class="btns"><a class="btn ghost" href="https://www.instagram.com/" target="_blank" rel="noopener noreferrer">Open Instagram</a></div>
    ${navRow(2, "I'm logged in", !riskOk())}`;
}
function stepConnect() {
  const st = state.settings || {}, p = platform();
  return `<h2>Now, connect your ${p === 'x' ? 'bookmarks' : p === 'reddit' ? 'saved posts' : 'saves'}</h2>
    <p class="sub">Tell Unsavely which browser you just used and your ${PLAT[p].name} username. It checks that it can see your ${PLAT[p].saved}.</p>
    ${connectForm('start')}
    ${p === 'x' ? `<label class="field"><span>Lists to read too (optional)</span><textarea id="xLists" rows="2" placeholder="https://x.com/i/lists/123456"></textarea><small>Paste the address of any X List, one per line. Bookmarks are always read.</small></label>` : ''}
    ${isWinOS() ? `<div class="explain"><p><b>On Windows, use Firefox</b></p>Chrome and Edge keep their logins locked to themselves on Windows, so no other app can use them. Log in to ${PLAT[p].name} in Firefox, then choose Firefox above.</div>`
      : `<div class="explain"><p><b>A Mac pop-up may appear</b></p>It says something like "node wants to use your confidential information stored in Chrome Safe Storage". That is Unsavely asking to use your browser's ${PLAT[p].name} login. Type your <b>Mac</b> password (the one you use to unlock this computer) and choose <b>Always Allow</b>, so it doesn't ask every time.</div>`}
    ${connectNext()}`;
}
// Continue adds the account (checked again on the server). If another account was open, say what happens to it first.
function connectNext() {
  const c = state.check, prev = curAcct();
  const isNew = c?.ok && prev && !c.existing && (c.handle.toLowerCase() !== prev.handle.toLowerCase() || (c.platform || 'instagram') !== prev.platform);
  const known = c?.ok && c.existing && c.existing !== state.account ? `<p class="hint">@${esc(c.handle)} is already in Unsavely. Continue opens its library.</p>` : '';
  return `${isNew ? previousChoice(prev) : ''}${known}<div class="nav"><button class="btn ghost" data-back type="button">Back</button>
    <button class="btn" id="connectGo" type="button"${c?.ok ? '' : ' disabled'}>${c?.ok ? `Continue as @${esc(c.handle)}` : 'Continue'}</button></div>`;
}
function stepAmount() {
  return `<h2>How many saves should we start with?</h2>
    <p class="sub">Start with a few and see your first notes soon. You can read the rest any time.</p>
    ${chooser('start')}
    ${bestFit()}
    <div class="explain" id="nextExplain">${nextExplain()}</div>
    <div class="nav"><button class="btn ghost" data-back type="button">Back</button><button class="btn" id="startReading" type="button">${state.chooser.mode === 'pick' ? 'Show my saves' : 'Start reading'}</button></div>`;
}
function topicsPhrase() {
  const t = state.settings?.interests || [];
  if (!t.length) return 'anything with practical value (memes, jokes and dance trends are left out)';
  const q = t.map(x => `“${esc(x)}”`);
  return q.length === 1 ? q[0] : `${q.slice(0, -1).join(', ')} or ${q[q.length - 1]}`;
}
function nextExplain() {
  const { mode } = state.chooser, n = chooserCount() || 0, posts = n === 1 ? 'post' : 'posts';
  const which = mode === 'newest' ? `your <b>${n} most recent</b> saved ${posts}` : mode === 'oldest' ? `your <b>${n} oldest</b> saved ${posts}`
    : mode === 'pick' ? 'the posts <b>you tick</b>' : '<b>every post</b> in your saved list';
  return `<p><b>What happens next</b></p><ol>
    <li>Unsavely looks through ${which} and reads each caption.</li>
    <li>Posts that match ${topicsPhrase()} are kept. The rest are skipped and never downloaded.</li>
    <li>Each match is watched on this computer: the speech is transcribed and the text on screen is read.</li>
    <li>You get a short note for each one in your library, and a summary by email or Slack each morning if you set that up.</li></ol>
    <p>How long each post takes depends on its length and your AI. Keep this computer on; you can close this tab.</p>`;
}
function ring() {
  const c = state.queue?.counts || {}, total = Math.max(1, (c.done || 0) + (c.skipped || 0) + (c.failed || 0) + (c.waiting || 0) + (c.working || 0));
  const N = 60, done = Math.round(((c.done || 0) / total) * N), skipped = Math.round(((c.skipped || 0) / total) * N);
  const busy = (c.waiting || 0) + (c.working || 0) > 0 || state.sync?.running;
  const dots = Array.from({ length: N }, (_, i) => {
    const a = (i / N) * 2 * Math.PI;
    const cls = i < done ? 'on' : i < done + skipped ? 'skip' : i === done + skipped && busy ? 'lead' : '';
    return `<circle class="${cls}" cx="${(115 + 100 * Math.cos(a)).toFixed(1)}" cy="${(115 + 100 * Math.sin(a)).toFixed(1)}" r="${i % 5 === 0 ? 4.2 : 3}"/>`;
  }).join('');
  return `<div class="ring${busy ? "" : " idle"}" role="img" aria-label="${c.done || 0} notes ready"><svg viewBox="0 0 230 230">${dots}</svg>
    <div class="center"><div><b>${c.done || 0}</b><span>notes ready</span></div></div></div>`;
}
function tally() {
  const c = state.queue?.counts || {}, sy = state.sync || {};
  return `<div class="tally">
    ${sy.running ? `<div><span><span class="spin"></span>Reading your saved list</span><b>${sy.found} found</b></div>` : ''}
    <div><span>Notes ready</span><b>${c.done || 0}</b></div>
    <div><span>Still to read</span><b>${(c.waiting || 0) + (c.working || 0)}</b></div>
    <div><span>Skipped, not your topics</span><b>${c.skipped || 0}</b></div>
    ${c.failed ? `<div><span>Couldn't read</span><b>${c.failed}</b></div>` : ''}</div>`;
}
// Where a reading run stands. Every screen that shows progress uses this, so none can get stuck.
function outcome() {
  const c = state.queue?.counts || {}, sy = state.sync || {};
  const busy = (c.waiting || 0) + (c.working || 0) > 0 || !!sy.running;
  const done = c.done || 0;
  let mode = busy ? 'busy' : done ? 'done' : 'empty';
  if (!busy && !done && sy.error) mode = 'error';
  else if (!busy && !done && !state.reels.size) mode = 'none';
  else if (!done && (state.queue?.aiHold || state.queue?.igHold?.length)) mode = 'held';
  else if (!busy && !done && (c.failed || 0) > 0) mode = 'failed';
  return { mode, busy, done, skipped: c.skipped || 0, failed: c.failed || 0 };
}
function skippedReels() { return [...state.reels.values()].filter(r => r.status === 'skipped' && !/^held:/.test(r.skip_reason || '')); }
function emptyView() {
  const o = outcome(), sy = state.sync || {}, n = parseInt(state.howMany, 10), t = state.settings?.interests || [];
  if (o.mode === 'error') return `<div data-mode="error"><h2>Unsavely couldn't read your saved list</h2>
    <p class="sub">${esc(sy.error)}</p>
    <div class="btns"><button class="btn" id="retryImport" type="button">Try again</button><button class="btn ghost" data-jump="2" type="button">Check the connection</button><a class="btn ghost" href="https://www.instagram.com/" target="_blank" rel="noopener noreferrer">Open Instagram</a></div></div>`;
  if (o.mode === 'held') return `<div data-mode="held"><h2>Reading is on hold</h2>${brakeBanner()}</div>`;
  if (o.mode === 'failed') {
    const bad = [...state.reels.values()].filter(r => r.status === 'failed');
    const why = Object.entries(bad.reduce((m, r) => { const k = (r.error || 'Unknown error').split(/[.:]\s/)[0].slice(0, 120); m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 3);
    return `<div data-mode="failed"><h2>${bad.length} ${bad.length === 1 ? "save couldn't" : "saves couldn't"} be read</h2>
    <p class="sub">This is a problem on our side, not with your topics. ${o.skipped ? `${o.skipped} other ${o.skipped === 1 ? 'save was' : 'saves were'} skipped as off-topic.` : ''} Nothing is lost: try again, or switch the AI if it keeps happening.</p>
    <div class="explain"><p><b>What went wrong</b></p><ul class="why-list">${why.map(([k, n]) => `<li><span>${esc(k)}</span><small>${n} ${n === 1 ? 'save' : 'saves'}</small></li>`).join('')}</ul></div>
    <div class="btns"><button class="btn" id="retryAll" type="button">Try them again</button><button class="btn ghost" type="button" data-open-sec="system">Check the AI</button><button class="btn ghost" data-goto="queue" type="button">See each save</button></div></div>`;
  }
  if (o.mode === 'none') return `<div data-mode="none"><h2>No saved posts were found</h2>
    <p class="sub">Instagram returned an empty saved list for this account. Check that the username is right and that you're logged in to that account in your browser.</p>
    <div class="btns"><button class="btn" data-jump="2" type="button">Check the account</button><button class="btn ghost" data-jump="4" type="button">Choose how many again</button></div></div>`;
  const sk = skippedReels(), reasons = sk.slice(0, 4);
  const scope = state.chooser.mode === 'newest' && chooserCount() ? `your last ${chooserCount()} saves` : 'your saves';
  return `<div data-mode="empty"><h2>No matches in ${esc(scope)}</h2>
    <p class="sub">${sk.length} ${sk.length === 1 ? 'save was' : 'saves were'} checked and none ${t.length ? `matched ${topicsPhrase()}` : 'had anything useful to keep'}. Nothing was downloaded. Try one of these:</p>
    <div class="choices fallback">
      <button class="choice-card" data-jump="3" type="button"><span class="radio"></span><div><b>Change or broaden your topics</b><span>For example "Cooking" instead of "Vegan desserts", or add a few more.</span></div></button>
      <button class="choice-card" data-jump="4" type="button"><span class="radio"></span><div><b>Read more saves</b><span>Go further back in your saved list.</span></div></button>
      ${t.length ? `<button class="choice-card" id="keepUseful" type="button"><span class="radio"></span><div><b>Keep anything useful instead</b><span>Clear the topics and check these ${sk.length} saves again.</span></div></button>` : ''}
    </div>
    ${reasons.length ? `<div class="explain"><p><b>Why they were skipped</b></p><ul class="why-list">${reasons.map(r => `<li><span>${esc(r.skip_reason || 'Not a match')}</span><button class="link" data-force="${esc(r.id)}" type="button">Keep this one</button></li>`).join('')}</ul>
      ${sk.length > reasons.length ? `<button class="link" data-review type="button">See all ${sk.length} skipped saves</button>` : ''}</div>` : ''}</div>`;
}
function stepBuild() {
  const o0 = outcome();
  if (o0.mode !== 'busy' && o0.mode !== 'done') return `${emptyView()}<div class="nav"><button class="btn ghost" data-jump="0" type="button">Start setup again</button><button class="btn ghost" data-review type="button">Open my library anyway</button></div>`;
  const c = state.queue?.counts || {}, busy = o0.busy;
  return `<h2 data-mode="${o0.mode}">${busy ? 'Your first notes are on their way' : 'Your library is ready'}</h2>
    <p class="sub">${busy ? 'The yellow dot is the save being read now. Each note appears in your library the moment it\'s ready, so you can start browsing straight away.'
      : `${c.done || 0} ${c.done === 1 ? 'note' : 'notes'}, ready to read. ${c.skipped || 0} ${c.skipped === 1 ? 'save' : 'saves'} didn't match your topics, so Unsavely skipped them. New saves are added on their own.`}</p>
    <div class="ringwrap">${ring()}${tally()}</div>
    ${state.sync?.error ? `<div class="status-line badl"><span class="bad">✗</span><span>${esc(state.sync.error)}</span></div>` : ''}
    <div class="explain"><b>Want it on your phone?</b> Get a short digest each morning on Slack or email with every new note and its links. <button class="link" id="setupDigest" type="button">Set up the morning digest</button></div>
    <div class="nav"><span class="hint">Keep this computer on while it works.</span><button class="btn" id="openLibrary" type="button"${c.done ? '' : ' disabled'}>${c.done ? 'Open my library' : 'Waiting for the first note…'}</button></div>`;
}
// What the chosen topics will and won't keep, in one honest line.
function topicHint(set) {
  const base = set.size ? `${set.size} chosen. Memes and jokes are skipped unless a topic asks for them, like “Memes”.` : 'None chosen: anything with practical value is kept; memes and jokes are skipped.';
  const fit = [...set].some(t => /fit|workout|gym|yoga|mobility|exercise|run/i.test(t));
  return fit ? `${base} Workouts are kept when the creator explains them out loud or on screen; silent demo clips are skipped, because there's nothing to write down.` : base;
}
// Before importing: what would these topics keep? An estimate from captions, free and instant, so a narrow choice
// doesn't end in "everything was skipped".
let previewT;
async function loadPreview() {
  const want = [...(state.interests ?? state.settings?.interests ?? [])];
  try { state.preview = { ...(await api('/api/preview', { method: 'POST', body: JSON.stringify({ interests: want }) })), for: want.join('|') }; }
  catch { state.preview = { error: true }; }
  const box = $('#topicPreview'); if (box) box.innerHTML = previewBox();
  box?.querySelectorAll('[data-w]').forEach(i => i.style.setProperty('--w', `${i.dataset.w}%`));
}
const previewSoon = () => { clearTimeout(previewT); previewT = setTimeout(loadPreview, 350); };
function previewBox() {
  const p = state.preview;
  if (!curAcct()) return '';
  if (!p) return `<p class="pv-line"><span class="spin"></span>Checking your saved list…</p>`;
  if (p.error) return '';
  if (state.sync?.running) return `<p class="pv-line"><span class="spin"></span>Looking at your latest saves on ${siteName()}: ${state.sync.found || 0} so far. Nothing is downloaded.</p>`;
  if (!p.checked) return `<div class="pv-empty"><p><b>Want a preview before importing?</b> Unsavely can look at the captions of your latest 100 saves and estimate what these topics would keep. It reads the list only; nothing is downloaded or sent to an AI.</p>
    <button class="btn ghost small" type="button" id="previewList">Preview my latest saves</button></div>`;
  const pct = Math.round(p.keep / p.checked * 100);
  const tops = Object.entries(p.byTopic || {}).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
  const few = p.keep < Math.max(3, p.checked * 0.1);
  return `<div class="pv ${few ? 'few' : ''}">
    <div class="pv-head"><div class="pv-meter" role="img" aria-label="About ${pct}% kept"><i data-w="${pct}"></i></div>
      <p><b>About ${p.keep} of your latest ${p.checked} saves would be kept.</b> ${tops.length ? tops.map(([t, n]) => `${n} ${esc(t)}`).join(', ') + '.' : ''} ${p.skip} would be skipped${p.noCaption ? `, including ${p.noCaption} with almost no caption (the AI still listens to those)` : ''}.</p></div>
    ${few ? `<p class="pv-warn">That's very few. Add a topic or two, or choose none to keep anything useful.</p>` : ''}
    <div class="pv-cols">${p.keepSample?.length ? `<div><small>Would keep</small><ul>${p.keepSample.slice(0, 3).map(r => `<li><span>${esc(r.caption || 'No caption')}</span><em>${esc(r.topic)}</em></li>`).join('')}</ul></div>` : ''}
    ${p.skipSample?.length ? `<div><small>Would skip</small><ul>${p.skipSample.slice(0, 3).map(r => `<li><span>${esc(r.caption || 'No caption')}</span><em>${esc(r.reason)}</em></li>`).join('')}</ul></div>` : ''}</div>
    <p class="hint">An estimate from captions only. When a post is imported, the AI decides from what is said and shown.</p></div>`;
}
function stepTopics() {
  const st = state.settings || {}, chosen = new Set(state.interests ?? st.interests ?? []);
  const presets = [...new Set([...(st.interestPresets || []), ...chosen])];
  return `<h2>What do you save to come back to?</h2>
    <p class="sub">Books, recipes, travel, money, anything. Unsavely keeps the saves that match and quietly skips the rest. Pick none to keep anything useful.</p>
    <div class="interest-grid" role="group" aria-label="Topics">${presets.map(p => `<button class="interest" type="button" aria-pressed="${chosen.has(p)}" data-interest="${esc(p)}">${esc(p)}</button>`).join('')}</div>
    <div class="addint"><input id="newInterest" type="text" maxlength="40" placeholder="Add your own, like Gardening or Interior design" aria-label="Add a topic"><button class="btn ghost small" id="addInterest" type="button">Add</button></div>
    <p class="hint" id="topicNote" role="status">${topicHint(chosen)}</p>
    <div class="preview" id="topicPreview" aria-live="polite">${previewBox()}</div>
    <div class="nav"><button class="btn ghost" data-back type="button">Back</button><button class="btn" id="saveTopics" type="button">Continue</button></div>`;
}
// The progress screens update in place: only the dots, numbers and labels change, so nothing re-animates or flickers.
function patchProgress() {
  const wrap = $('#main .ringwrap, #main .building, #main [data-mode]');
  const onBuild = state.step === 5, onWorking = state.step == null && state.view === 'library' && state.reels.size && !entries().length;
  if (!wrap || !(onBuild || onWorking)) return false;
  const fresh = document.createElement('div'); fresh.innerHTML = onBuild ? viewSetup() : viewWorking();
  const modeNow = $('#main [data-mode]')?.dataset.mode, modeNew = fresh.querySelector('[data-mode]')?.dataset.mode;
  if (modeNow !== modeNew || !fresh.querySelector('.ringwrap, .building')) return false;
  const swap = sel => { const a = $(`#main ${sel}`), b = fresh.querySelector(sel); if (a && b && a.innerHTML !== b.innerHTML) a.innerHTML = b.innerHTML; };
  const oldDots = $('#main .ring svg'), newDots = fresh.querySelector('.ring svg');
  if (oldDots && newDots) [...newDots.children].forEach((c, i) => { const o = oldDots.children[i]; if (o && o.getAttribute('class') !== c.getAttribute('class')) o.setAttribute('class', c.getAttribute('class')); });
  countTo($('#main .ring .center b'), state.queue?.counts?.done || 0);
  ['.tally', '.page > h2', '.page > .sub', '.status-line', '.building h2'].forEach(swap);
  const ob = $('#openLibrary'), nb = fresh.querySelector('#openLibrary');
  if (ob && nb) { ob.disabled = nb.disabled; ob.textContent = nb.textContent; }
  if (onWorking && entries().length) return false;
  return true;
}
function countTo(el, to) {
  if (!el) return; const from = parseInt(el.textContent, 10) || 0; if (from === to) return;
  if (reduced) { el.textContent = to; return; }
  const t0 = performance.now(), dur = 700;
  const step = t => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = Math.round(from + (to - from) * e); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function viewSetup() { return wizard([stepEngine, stepLogin, stepConnect, stepTopics, stepAmount, stepBuild][state.step]()); }
function viewWorking() {
  if (['empty', 'error', 'none', 'failed', 'held'].includes(outcome().mode)) return `<section class="page solo">${emptyView()}</section>`;
  return `<section class="building">${ring()}<div><h2>Your library is being built</h2><p>Notes appear here as soon as each post is read. Off-topic saves are skipped without being downloaded.</p>${tally()}
    <div class="btns"><button class="btn ghost" data-goto="queue" type="button">See details</button></div></div></section>`;
}
const mediaSrc = (r, f) => `/media/${encodeURIComponent(r.id)}/${encodeURIComponent(f)}`;
// Always three images, repeating when a post has fewer, so the slow crossfade loop has an even rhythm.
const loopFrames = r => { const k = r.entry.key_frames || []; return k.length ? [0, 1, 2].map(i => `<img alt="" loading="lazy" src="${mediaSrc(r, k[i % k.length])}">`).join('') : ''; };
const monogram = name => esc((String(name || '?').replace(/^@/, '').match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase());
const fieldOf = e => e.field || KIND_LABEL[kindOf(e)];
const dayIndex = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);
function pickOfDay() {
  const all = entries(); if (!all.length) return null;
  const fresh = all.filter(r => !opened.has(r.id)), pool = fresh.length ? fresh : all;
  const sorted = pool.slice().sort((a, b) => a.id.localeCompare(b.id));
  return sorted[dayIndex() % sorted.length];
}
function device(r, cls = '') {
  const frames = loopFrames(r);
  return `<div class="device ${cls} k-${kindOf(r.entry)}"><div class="screen">${frames || `<div class="blankscreen"><b>${esc(fieldOf(r.entry))}</b><span>${esc(r.entry.takeaways[0]?.point || r.entry.one_line)}</span></div>`}</div></div>`;
}
function shelfHero() {
  const all = entries(), unread = all.filter(r => !opened.has(r.id)).length;
  const creators = new Set(all.map(r => (r.entry.creator?.handle || r.handle || r.entry.creator?.name || '').toLowerCase()).filter(Boolean)).size;
  const p = pickOfDay(), e = p.entry, fresh = !opened.has(p.id);
  return `<section class="shelf-hero">
    <div class="shelf-head">
      <h1 class="stack small"><span>${all.length} ${all.length === 1 ? 'note' : 'notes'}.</span><span>${unread ? `${unread} new to you.` : 'All caught up.'}</span><span>${creators} ${creators === 1 ? 'creator' : 'creators'}.</span></h1>
      <p class="sub">${allScope() ? `Everything you saved on ${acctList().map(a => `@${esc(a.handle)}`).join(', ')}, in one place.` : 'Your saves, turned into short notes with every link.'} New ones appear here on their own.</p>
      <div class="btns">${unread ? `<button class="btn" type="button" data-only-unread>Show what's new</button>` : ''}<button class="btn ghost" type="button" data-open="${esc(p.id)}">${fresh ? "Read today's pick" : 'Read it again'}</button></div>
    </div>
    <article class="spotlight k-${kindOf(e)}" data-open="${esc(p.id)}" tabindex="0" role="button" aria-label="Today's pick: ${esc(e.title)}">
      ${device(p)}
      <div class="spot-text">
        <span class="pick">${fresh ? "Today's pick, not opened yet" : "Today's pick"}</span>
        <span class="field-tag">${esc(fieldOf(e))}</span>
        <h2>${esc(e.title)}</h2>
        <p>${esc(e.one_line)}</p>
        <span class="by"><span class="mono">${monogram(e.creator?.name || p.handle)}</span>${esc(e.creator?.name || p.creator || '')}</span>
      </div>
    </article>
  </section>`;
}
function card(r) {
  const e = r.entry, k = e.key_frames || [], isNew = !opened.has(r.id), enter = !seen.has(r.id);
  const links = e.resources.filter(x => x.url).length;
  const thumbHtml = k.length
    ? `<img alt="" loading="lazy" src="${mediaSrc(r, k[0])}">${k[1] ? `<img class="alt" alt="" loading="lazy" src="${mediaSrc(r, k[1])}">` : ''}`
    : `<div class="blank"><span>${esc(e.takeaways[0]?.point || e.one_line)}</span></div>`;
  return `<article class="card k-${kindOf(e)}${enter ? ' enter' : ''}" data-id="${esc(r.id)}" tabindex="0" role="button">
      <div class="thumb">${thumbHtml}<span class="field-tag glass">${esc(fieldOf(e))}</span>${isNew ? '<span class="new" title="Not opened yet"></span>' : ''}${sourceTag(r)}</div>
      <div class="body"><h2>${esc(e.title)}</h2><p class="one">${esc(e.one_line)}</p>
      <div class="by"><span class="mono">${monogram(e.creator?.name || r.handle)}</span><span class="who">${esc(e.creator?.name || r.creator || '')}</span>${links ? `<span class="lk">${links} ${links === 1 ? 'link' : 'links'}</span>` : ''}</div></div>
    </article>`;
}
function viewLibrary(list) {
  if (!entries().length) return state.reels.size ? viewWorking() : viewWelcome();
  const filtering = state.kind.size || state.topic.size || state.q || state.lens;
  if (!list.length) return `${lensRow()}<div class="nomatch"><h2>${state.lens === 'new' ? "You've opened everything here" : 'Nothing matches that'}</h2><p class="sub">${state.q ? `No note mentions “${esc(state.q)}” with these filters.` : 'Try fewer filters.'}</p><button class="btn" type="button" data-clear>Show all notes</button></div>`;
  const head = filtering ? `<div class="resultline"><b>${list.length}</b> of ${entries().length} notes</div>` : state.coll ? '' : shelfHero();
  const rail = shelfRail(list);
  return `${head}${scopeSwitch()}${collBar()}${filtering || state.coll ? '' : savesStrip()}${lensRow()}<div class="libwrap${rail ? ' with-rail' : ''}"><div class="grid">${list.map(card).join('')}</div>${rail}</div>${filtering ? '' : savesEnd()}`;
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
const filtering = () => !!(state.kind.size || state.topic.size || state.q || state.lens);
function emptyTab(title, body) {
  if (filtering()) return `<div class="nomatch"><h2>Nothing here matches your filters</h2><p class="sub">Clear them to see everything in this tab.</p><button class="btn" type="button" data-clear>Clear filters</button></div>`;
  return `<div class="nomatch" data-tab-empty><h2>${title}</h2><p class="sub">${body}</p><button class="btn" type="button" data-goto="library">Back to my notes</button></div>`;
}
function tabHead(big, small) { return `<div class="tabhead"><h1 class="stack small"><span>${big}</span><span>${small}</span></h1></div>`; }
function viewResources(list) {
  const res = allResources(list);
  if (!res.length) return emptyTab('No links yet', 'Links show up here when a saved post names a tool, app, book, place or site. Memes and funny clips usually have none.');
  const groups = new Map();
  for (const x of res) { if (!groups.has(x.kind)) groups.set(x.kind, []); groups.get(x.kind).push(x); }
  const order = ['tool', 'app', 'product', 'place', 'website', 'video', 'channel', 'course', 'book', 'article', 'newsletter', 'paper', 'repo', 'model', 'design', 'person', 'other'];
  const linked = res.filter(x => x.url).length;
  return tabHead(`${res.length} links.`, `${linked} ready to open.`) + [...groups].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([k, xs]) => `<section class="linkgroup"><h2>${esc(k[0].toUpperCase() + k.slice(1))}s <span class="badge">${xs.length}</span></h2><div class="linkgrid">${xs.map(x => `
    <div class="linkcard${x.url ? '' : ' nolink'}"><span class="tile">${monogram(x.url ? hostOf(x.url) : x.name)}</span><div>
      <b>${x.url ? ext(x.url, x.name) : esc(x.name)}</b><small>${x.url ? esc(hostOf(x.url)) : 'No link found'}</small>
      ${x.note ? `<p>${esc(x.note)}</p>` : ''}
      <small class="from">From ${x.from.slice(0, 2).map(r => `<a href="#" data-id="${esc(r.id)}">${esc(r.entry.title)}</a>`).join(', ')}${x.from.length > 2 ? ` and ${x.from.length - 2} more` : ''}</small></div></div>`).join('')}</div></section>`).join('');
}

function viewInspiration(list) {
  const items = list.flatMap(r => (r.entry.inspiration || []).map(i => ({ ...i, r })));
  if (!items.length) return emptyTab('No inspiration yet', 'When you save design posts, Unsavely finds a few real projects that use the same idea and lists them here.');
  return tabHead(`${items.length} projects`, 'to borrow ideas from.') + `<div class="insp">${items.map(i => `<div class="ic"><small>${esc(i.platform || hostOf(i.url))}, ${esc(i.by)}</small>${ext(i.url, i.title)}<p>${esc(i.borrow)}</p>
    <small>From <a href="#" data-id="${esc(i.r.id)}">${esc(i.r.entry.title)}</a></small></div>`).join('')}</div>`;
}

function viewCreators(list) {
  const by = new Map();
  for (const r of list) {
    const c = r.entry.creator || {}; const key = (c.handle || r.handle || c.name || '?').replace(/^@/, '').toLowerCase();
    if (!by.has(key)) by.set(key, { c, handle: key, items: [] });
    by.get(key).items.push(r);
  }
  const rows = [...by.values()].sort((a, b) => b.items.length - a.items.length);
  if (!rows.length) return emptyTab('No creators yet', 'The people behind your saved posts appear here once their posts are read.');
  return tabHead(`${rows.length} creators`, 'you keep coming back to.') + `<div class="creators">${rows.map(x => `<article class="creatorcard k-${kindOf(x.items[0].entry)}">
    <header><span class="mono big">${monogram(x.c.name || x.handle)}</span><div><b>${esc(x.c.name || x.handle)}</b>
      <small>${ext(`https://www.instagram.com/${encodeURIComponent(x.handle)}/`, '@' + x.handle)}${x.c.url ? ', ' + ext(x.c.url) : ''}</small></div>
      <span class="count">${x.items.length} saved</span></header>
    <div class="minis">${x.items.slice(0, 4).map(r => { const f = r.entry.key_frames?.[0];
      return `<a href="#" data-id="${esc(r.id)}" class="mini" title="${esc(r.entry.title)}">${f ? `<img alt="" loading="lazy" src="${mediaSrc(r, f)}">` : `<span>${esc(r.entry.title)}</span>`}</a>`; }).join('')}</div>
    <ul>${x.items.slice(0, 3).map(r => `<li><a href="#" data-id="${esc(r.id)}">${esc(r.entry.title)}</a></li>`).join('')}</ul></article>`).join('')}</div>`;
}

// Other accounts' automation, so it's clear several can run at once.
function otherAccountsLine() {
  const others = acctList().filter(a => a.id !== state.account && a.status === 'running' && (togoOf(a.counts) || a.sync?.running));
  return others.length ? `<p class="hint">Also working on ${others.map(a => `@${esc(a.handle)} (${togoOf(a.counts)} to go)`).join(', ')}. Accounts take turns; downloads stay one at a time. <button class="link" type="button" data-goto-accounts>All accounts</button></p>` : '';
}
function statusPill() {
  const c = state.queue?.counts || {}, sy = state.sync || {};
  const togo = (c.waiting || 0) + (c.working || 0);
  let text = '', busy = false;
  if (sy.running) { text = `Importing: ${sy.found} found`; busy = true; }
  else if (isDraft() && togo) text = `Draft · ${togo} waiting`;
  else if (state.queue?.paused && togo) text = `Paused · ${togo} to go`;
  else if (state.queue?.igHold?.length && togo) text = `Instagram logged out · ${togo} waiting`;
  else if (state.queue?.aiHold && togo) text = `AI paused · ${togo} waiting`;
  else if (state.queue?.holdUntil > Date.now()) text = `Instagram cool-down · ${togo} to go`;
  else if (togo) { text = `Working · ${togo} to go`; busy = true; }
  else if (state.reels.size) { const fl = (c.failed || 0); text = entries().length ? `Up to date · ${entries().length} notes` : fl ? `${fl} couldn't be read` : 'Nothing kept yet'; }
  $('#statusPill').hidden = !text;
  $('#statusText').textContent = text;
  $('#statusPill').classList.toggle('idle', !busy);
}
function render() {
  const started = state.reels.size > 0 || acctList().length > 0;
  renderAcctBtn();
  if (state.settings?.demo && !$('#demoBar')) $('.top').insertAdjacentHTML('afterend', '<div class="demobar" id="demoBar" role="note"><b>Example library</b><span>Made-up notes that show what Unsavely writes from saved reels. The creators are fictional.</span><a class="btn small" href="' + esc(state.settings.repo || '/welcome/') + '" target="_blank" rel="noopener noreferrer">Get Unsavely</a></div>');
  $('#tabs').hidden = !started; $('#openAdd').hidden = !started || !!state.settings?.demo;
  if (!started && state.view !== 'library') state.view = 'library';
  state.pick ??= freshPick();
  statusPill();
  document.querySelectorAll('.tabs button').forEach(b => b.toggleAttribute('aria-current', b.dataset.view === state.view));
  const showControls = ['library', 'resources', 'inspiration', 'creators'].includes(state.view) && entries().length > 0;
  $('#controls').hidden = !showControls || state.step != null;
  $('#tabs').hidden = !started || state.step != null;
  const landing = !started && state.step == null; $('#centernav').hidden = !landing; $('#startTop').hidden = !landing;
  if (state.step != null) localStorage.setItem('rs.step', state.step); else localStorage.removeItem('rs.step');
  // Before setup, the welcome is the public site's own page (/welcome/), so both look and move the same.
  if (landing) { location.replace('/welcome/'); return; }
  if (showControls) buildFilters();
  $('#appfoot').hidden = !started || state.step != null || state.view === 'about';
  $('[data-view=inspiration]').hidden = !entries().some(r => r.entry.inspiration?.length);
  if (entries().length !== state.profileFor) { state.profileFor = entries().length; clearTimeout(state.profileT); state.profileT = setTimeout(loadProfile, state.profile ? 1500 : 0); }
  const list = entries().filter(matches).sort((a, b) => (b.upload_date || '').localeCompare(a.upload_date || ''));
  let v = state.step != null ? viewSetup : { home: viewHome, library: viewLibrary, resources: viewResources, inspiration: viewInspiration, creators: viewCreators, queue: viewProgress, about: viewAbout, accounts: viewAccounts, pick: viewPick }[state.view] || viewHome;
  // An account whose library is empty opens on "which saves to read?", never on the landing page or a blank shelf.
  if (state.step == null && curAcct() && !state.reels.size && ['home', 'library', 'resources', 'inspiration', 'creators'].includes(state.view)) v = viewFreshAccount;
  if (v === viewFreshAccount && $('#main .freshacct') && !state.sync?.running === !$('#main .freshacct .spin')) { statusPill(); return; }
  if (v === viewPick && $('#main .picker') && !state.pick.redraw) { const bar = $('#pickBar'); if (bar && !state.pick.sel.size) bar.innerHTML = pickBar(); statusPill(); return; }
  if (v === viewPick) state.pick.redraw = false;
  if (patchProgress()) { statusPill(); return; }
  const sig = [state.step, state.view, list.map(r => r.id).join(), opened.size, [...state.kind, ...state.topic].join(), state.q, state.lens, dayIndex(), state.profileStamp, state.coll, state.collections?.at, state.collections?.busy, allScope()].join('|');
  if ((v === viewLibrary || v === viewHome) && entries().length && sig === lastSig && $('#main .grid, #main .nomatch, #main .home')) { statusPill(); updateBadges(); return; }
  lastSig = sig;
  state.lastList = list;
  // The signature entrance plays once per screen. Live updates to the same screen redraw silently, so nothing twitches while you read.
  const viewKey = [state.step, state.view, state.account, v.name].join('|');
  $('#main').classList.toggle('settled', viewKey === lastViewKey); lastViewKey = viewKey;
  $('#main').innerHTML = v(list);
  if ($('#main [data-tab-empty]')) $('#controls').hidden = true; // nothing to filter in an empty tab
  let d = 0; $('#main').querySelectorAll('.card.enter').forEach(c => { c.style.setProperty('--d', `${Math.min(d++, 12) * 55}ms`); seen.add(c.dataset.id); });
  updateBadges();
  bindView();
  bindChooser($('#main'), () => { const ex = $('#nextExplain'); if (ex) ex.innerHTML = nextExplain(); const sr = $('#startReading'); if (sr) sr.textContent = state.chooser.mode === 'pick' ? 'Show my saves' : 'Start reading'; });
  bindPick(); bindAccounts();
  document.querySelectorAll('#main .pbar [data-w]').forEach(i => i.style.setProperty('--w', `${i.dataset.w}%`));
  if (state.step === 2) loadProfiles('start');
}
let lastSig = '', lastViewKey = '';
function updateBadges() {
  const c = state.queue?.counts || {}, togo = (c.waiting || 0) + (c.working || 0);
  $('#queueBadge').hidden = !togo; $('#queueBadge').textContent = togo;
  $('#count').textContent = `${(state.lastList || []).length} of ${entries().length} notes`;
  // The count and "Clear filters" only mean something while a filter is on.
  $('.top .bar').hidden = !filtering();
}
let renderTimer;
const renderSoon = () => { clearTimeout(renderTimer); renderTimer = setTimeout(render, 250); };

// Addresses use the tab names people see (#links, #progress); a few screens have older internal names.
const HASH_OF = { resources: 'links', queue: 'progress' };
const VIEW_OF = { links: 'resources', progress: 'queue', resources: 'resources', queue: 'queue' };
const viewFromHash = h => VIEW_OF[h] || (['home', 'library', 'inspiration', 'creators', 'about', 'accounts', 'pick'].includes(h) ? h : null);
function goView(v) { state.step = null; turn(() => { state.view = v; history.replaceState(null, '', v === 'home' ? '/' : `/#${HASH_OF[v] || v}`); render(); window.scrollTo(0, 0); }); }
function bindView() {
  $('#main').querySelectorAll('[data-goto]').forEach(b => { b.onclick = () => goView(b.dataset.goto); });
  const bs = $('#beginSetup'); if (bs) bs.onclick = () => { state.step = 0; turn(render); window.scrollTo(0, 0); loadTools(); };
  $('#main').querySelectorAll('[data-back]').forEach(b => { b.onclick = () => turn(() => {
    if (state.adding && state.step <= 1) { state.adding = false; state.step = null; state.view = 'accounts'; } else state.step = state.step ? state.step - 1 : null;
    render(); }); });
  const rk = $('#riskAck'); if (rk) rk.onchange = () => { localStorage.setItem(riskKey(rk.dataset.risk), rk.checked ? '1' : '0'); const nx = $('#main [data-next="2"]'); if (nx) nx.disabled = !rk.checked; };
  $('#main').querySelectorAll('[data-platform]').forEach(b => { b.onclick = () => { state.platform = b.dataset.platform; localStorage.setItem('rs.platform', state.platform); state.check = null; render(); }; });
  $('#main').querySelectorAll('[data-next]').forEach(b => { b.onclick = () => turn(() => { state.step = +b.dataset.next; render(); }); });
  bindEngine($('#main'));
  $('#main').querySelectorAll('[data-amount]').forEach(b => {
    const pick = () => { if (state.amount === b.dataset.amount) return; state.amount = b.dataset.amount; render(); if (state.amount === 'some') $('#howMany')?.focus(); };
    b.onclick = e => { if (e.target.id !== 'howMany') pick(); };
    b.onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === b) { e.preventDefault(); pick(); } };
  });
  const hm = $('#howMany'); if (hm) { digitsOnly(hm, $('#howManyErr')); hm.onfocus = () => { if (state.amount !== 'some') { state.amount = 'some'; $('[data-amount="all"]').setAttribute('aria-checked', 'false'); $('[data-amount="some"]').setAttribute('aria-checked', 'true'); const ex = $('#nextExplain'); if (ex) ex.innerHTML = nextExplain(); } }; hm.oninput2 = v => { state.howMany = v; const ex = $('#nextExplain'); if (ex) ex.innerHTML = nextExplain(); }; }
  $('#main').querySelectorAll('[data-interest]').forEach(b => { b.onclick = () => {
    const set = new Set(state.interests ?? state.settings?.interests ?? []), v = b.dataset.interest;
    set.has(v) ? set.delete(v) : set.add(v); state.interests = [...set];
    b.setAttribute('aria-pressed', set.has(v));
    $('#topicNote').textContent = topicHint(set); previewSoon();
  }; });
  const ai = $('#addInterest'); if (ai) {
    const add = () => { const v = $('#newInterest').value.trim().replace(/\s+/g, ' '); if (!v) return;
      if (!/^[\p{L}\p{N}][\p{L}\p{N} &'-]{0,39}$/u.test(v)) { $('#topicNote').textContent = 'Use letters, numbers, spaces, & or - only.'; return; }
      state.interests = [...new Set([...(state.interests ?? state.settings?.interests ?? []), v])];
      state.settings.interestPresets = [...new Set([...(state.settings.interestPresets || []), v])]; render(); $('#newInterest')?.focus(); };
    ai.onclick = add; $('#newInterest').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  }
  if (state.step === 3) {
    const want = [...(state.interests ?? state.settings?.interests ?? [])].join('|');
    if (!state.preview || (state.preview.for !== want && !state.preview.error)) previewSoon();
    const pl = $('#previewList'); if (pl) pl.onclick = async () => { pl.disabled = true; try { await api('/api/instagram/sync', { method: 'POST', body: JSON.stringify({ account: state.account, mode: 'browse', limit: 100 }) }); } catch (e) { toast(e.message); pl.disabled = false; } };
    document.querySelectorAll('#main .pv-meter [data-w]').forEach(i => i.style.setProperty('--w', `${i.dataset.w}%`));
  }
  const stp = $('#saveTopics'); if (stp) stp.onclick = async () => {
    const pending = $('#newInterest')?.value.trim().replace(/\s+/g, ' ');
    if (pending) {
      if (!/^[\p{L}\p{N}][\p{L}\p{N} &'-]{0,39}$/u.test(pending)) { $('#topicNote').textContent = 'Use letters, numbers, spaces, & or - only.'; return; }
      state.interests = [...new Set([...(state.interests ?? state.settings?.interests ?? []), pending])];
    }
    try { state.settings = { ...state.settings, ...(await api('/api/settings', { method: 'POST', body: JSON.stringify({ interests: state.interests ?? state.settings.interests ?? [] }) })) };
      turn(() => { state.step = 4; render(); }); } catch (e) { $('#topicNote').textContent = e.message; }
  };
  const sr = $('#startReading'); if (sr) sr.onclick = async () => {
    sr.disabled = true;
    const r = await runChooser('start');
    if (r === 'pick') return;
    if (r) { await recheckSkipped(); turn(() => { state.step = 5; render(); }); } else sr.disabled = false;
  };
  const fg = $('#freshGo'); if (fg) fg.onclick = async () => { fg.disabled = true; const r = await runChooser('fresh'); if (r === true) goView('queue'); else if (!r) fg.disabled = false; };
  const ol = $('#openLibrary'); if (ol) ol.onclick = () => turn(() => { state.step = null; state.adding = false; state.view = 'library'; render(); });
  $('#main').querySelectorAll('[data-jump]').forEach(b => { b.onclick = () => turn(() => { state.step = +b.dataset.jump; state.view = 'library'; render(); window.scrollTo(0, 0); if (state.step === 0) loadTools(); }); });
  $('#main').querySelectorAll('[data-review]').forEach(b => { b.onclick = () => { state.step = null; goView('queue'); }; });
  const rti = $('#retryImport'); if (rti) rti.onclick = async () => {
    rti.disabled = true;
    if (!(await runChooser('start'))) rti.disabled = false;
  };
  const ku = $('#keepUseful'); if (ku) ku.onclick = async () => {
    ku.disabled = true;
    try { state.settings = { ...state.settings, ...(await api('/api/settings', { method: 'POST', body: JSON.stringify({ interests: [] }) })) }; state.interests = [];
      await recheckSkipped(); toast('Checking your saves again'); } catch (e) { toast(e.message); ku.disabled = false; }
  };
  bindTilt(); bindHome();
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
  const op = e.target.closest('[data-open]'); if (op) { openReader(op.dataset.open); return; }
  if (e.target.closest('[data-clear]')) { clearFilters(); return; }
  if (e.target.closest('[data-only-unread], [data-backlog]')) { state.lens = 'new'; goView('library'); return; }
  const ln = e.target.closest('[data-lens]'); if (ln) { state.lens = state.lens === ln.dataset.lens ? null : ln.dataset.lens; render(); return; }
  const tp = e.target.closest('[data-topic]'); if (tp) { state.topic = new Set([tp.dataset.topic]); state.lens = null; goView('library'); return; }
  if (e.target.closest('[data-sync]')) { startImport({}).then(ok => ok && toast('Checking Instagram for new saves')); return; }
  if (e.target.closest('[data-more]')) { openAdd(); return; }
  if (e.target.closest('[data-topics]')) { turn(() => { state.step = 3; render(); window.scrollTo(0, 0); }); return; }
  if (e.target.closest('[data-digest]')) { openSettings('digest'); return; }
  if (e.target.closest('[data-share]')) { sharePersona(); return; }
  const pe = e.target.closest('[data-persona]'); if (pe) {
    const off = pe.dataset.persona === 'off';
    try { await api('/api/profile/persona', { method: 'POST', body: JSON.stringify(off ? { enabled: false } : {}) }); if (off) { toast('AI card turned off'); loadProfile(); } else { state.profile.writing = true; lastSig = ''; render(); } } catch (err) { toast(err.message); }
    return;
  }
  const link = e.target.closest('a[data-id]');
  if (link) { e.preventDefault(); openReader(link.dataset.id); return; }
  if (e.target.closest('a')) return;
  const card = e.target.closest('.card');
  if (card) openReader(card.dataset.id);
});
$('#main').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && (e.target.classList.contains('card') || e.target.classList.contains('spotlight'))) { e.preventDefault(); openReader(e.target.dataset.id || e.target.dataset.open); } });
document.querySelectorAll('.tabs button').forEach(b => { b.onclick = () => goView(b.dataset.view); });
$('#statusPill').onclick = () => goView('queue');

// ---------- Entry reader ----------
function readerList() {
  if (state.view === 'queue') return progressReaderList();
  const l = (state.lastList || []).filter(r => r.entry); return l.length ? l : entries();
}
function openReader(id) {
  const r = state.reels.get(id); if (!r || !r.entry) return;
  const e = r.entry, d = e.design || {};
  state.readerId = id;
  $('#readerMeta').innerHTML = `<span class="field-tag k-${kindOf(e)}">${esc(fieldOf(e))}</span><span>${esc([e.creator?.name, r.upload_date].filter(Boolean).join(', '))}</span>`;
  $('#readerDelete').dataset.id = id;
  const list = readerList(), i = list.findIndex(x => x.id === id);
  $('#readerPrev').disabled = i <= 0; $('#readerNext').disabled = i < 0 || i >= list.length - 1;
  $('#readerPos').textContent = i >= 0 ? `${i + 1} of ${list.length}` : '';
  const sec = (t, body) => (body ? `<h2>${t}</h2>${body}` : '');
  const resources = e.resources.length ? `<ul class="res">${e.resources.map(x => `<li><span class="rk">${esc(x.kind)}</span><span class="rn">${x.url ? ext(x.url, x.name) : esc(x.name)}</span>${x.code ? ` <button class="code" type="button" data-copy="${esc(x.code)}" title="Copy code">Code ${esc(x.code)}</button>` : ''}${x.from ? `<span class="from">${x.from === 'bio' ? "from the creator's bio" : "creator's link"}</span>` : ''}${x.buy && href(x.buy) ? ` <a class="buy" href="${href(x.buy)}" target="_blank" rel="noopener noreferrer">Buy on Amazon</a>` : ''}${x.url ? '' : '<span class="from">no link found</span>'}${x.note ? `<span class="rnote">${esc(x.note)}</span>` : ''}</li>`).join('')}</ul>` : '';
  const design = [
    d.palette?.length && `<div class="swatches">${d.palette.map(c => `<div class="sw"><i data-color="${esc(c.hex)}"></i><code>${esc(c.hex)}</code><small>${esc(c.role)}</small></div>`).join('')}</div>`,
    d.typography?.length && `<h3>Typography</h3><ul>${d.typography.map(t => `<li><strong>${esc(t.typeface)}</strong>: ${esc(t.role)}</li>`).join('')}</ul>`,
    d.techniques?.length && `<h3>Techniques</h3><ul>${d.techniques.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`,
    d.tools?.length && `<h3>Tools</h3><p>${d.tools.map(esc).join(', ')}</p>`].filter(Boolean).join('');
  const insp = e.inspiration?.length ? `<div class="insp">${e.inspiration.map(i => `<div class="ic"><small>${esc(i.platform || hostOf(i.url))}, ${esc(i.by)}</small>${ext(i.url, i.title)}<p>${esc(i.borrow)}</p></div>`).join('')}</div>` : '';
  const frames = (e.key_frames || []).length > 1 ? `<div class="strip">${e.key_frames.slice(0, 4).map(f => `<img alt="" loading="lazy" src="${mediaSrc(r, f)}">`).join('')}</div>` : '';
  $('#readerBody').innerHTML = `<div class="reader-grid">
    <aside class="reader-media">${device(r, 'big')}
      <div class="reader-actions">${href(r.url) ? `<a class="btn" href="${href(r.url)}" target="_blank" rel="noopener noreferrer">${openLabel(r.url)}</a>` : ''}<button class="btn ghost" id="copyNote" type="button">Copy note</button></div>
      ${frames}</aside>
    <div class="prose">
      <h1>${esc(e.title)}</h1><p class="one">${esc(e.one_line)}</p>
      ${(e.codes || []).length ? `<div class="deal-box"><span>Promo ${e.codes.length === 1 ? 'code' : 'codes'} from the creator</span>${e.codes.map(c => `<button class="code big" type="button" data-copy="${esc(c)}" title="Copy code">${esc(c)}</button>`).join('')}<small>Links below are the creator's own, so their code and commission still count.</small></div>` : ''}
      ${sec('Key points', `<ol class="takeaways">${e.takeaways.map(t => `<li><strong>${esc(t.point)}</strong>${t.detail ? `<span>${esc(t.detail)}</span>` : ''}</li>`).join('')}</ol>`)}
      ${sec('Links and resources', resources)}
      ${sec('Design details', design)}
      ${sec('Inspiration', insp)}
      ${e.creator?.url ? `<p class="links">${ext(e.creator.url, `${e.creator.name || 'Creator'}'s site`)}</p>` : ''}
    </div></div>`;
  // Colour swatches are set through the DOM (inline style attributes are blocked by the page's CSP).
  $('#readerBody').querySelectorAll('[data-color]').forEach(el => { if (/^#[0-9a-f]{3,8}$/i.test(el.dataset.color)) el.style.background = el.dataset.color; });
  $('#copyNote').onclick = async () => {
    const txt = [`# ${e.title}`, e.one_line, '', ...e.takeaways.map(t => `- ${t.point}${t.detail ? `: ${t.detail}` : ''}`),
      ...(e.resources.length ? ['', ...e.resources.map(x => `- ${x.name}${x.url ? ` ${x.url}` : ''}${x.buy ? ` (buy: ${x.buy})` : ''}`)] : []), '', r.url].join('\n');
    try { await navigator.clipboard.writeText(txt); toast('Note copied'); } catch { toast("Couldn't copy here"); }
  };
  const dlg = $('#reader'), wasOpen = dlg.open; if (!wasOpen) dlg.showModal();
  dlg.querySelector('.sheet').scrollTop = 0;
  if (wasOpen) { const g = $('#readerBody .reader-grid'); g.classList.add('swap'); }
  markOpened(id);
}
function stepReader(dir) {
  const list = readerList(), i = list.findIndex(x => x.id === state.readerId), n = list[i + dir];
  if (n) openReader(n.id);
}
$('#readerPrev').onclick = () => stepReader(-1);
$('#readerNext').onclick = () => stepReader(1);
$('#reader').addEventListener('keydown', e => { if (e.key === 'ArrowRight') stepReader(1); else if (e.key === 'ArrowLeft') stepReader(-1); });
$('#readerDelete').onclick = async e => {
  const id = e.target.dataset.id;
  if (e.target.dataset.armed !== id) { e.target.dataset.armed = id; e.target.textContent = 'Click again to remove'; return; }
  try { await api(`/api/reels/${id}`, { method: 'DELETE' }); state.reels.delete(id); $('#reader').close(); render(); toast('Removed'); } catch (err) { toast(err.message); }
};
$('#reader').addEventListener('close', () => { if ($('#reader').open) return; $('#readerBody').innerHTML = ''; state.readerId = null; renderSoon(); const d = $('#readerDelete'); d.dataset.armed = ''; d.textContent = 'Remove'; });
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d || e.target.hasAttribute('data-close')) d.close(); }));

// ---------- Adding posts ----------
async function addUrls(text) {
  const r = await api('/api/reels', { method: 'POST', body: JSON.stringify({ urls: text }) });
  await load();
  return [`${r.added} added`, r.existing && `${r.existing} already here`, r.invalid && `${r.invalid} not recognised`].filter(Boolean).join(', ');
}
function openAdd() {
  $('#addResult').textContent = '';
  const box = $('#addChooser'); box.innerHTML = chooser('add'); bindChooser(box, () => { $('#addNumber').textContent = state.chooser.mode === 'pick' ? 'Show my saves' : 'Start reading'; });
  $('#addNumber').textContent = state.chooser.mode === 'pick' ? 'Show my saves' : 'Start reading';
  $('#addTitle').textContent = curAcct() ? `Add posts to @${curAcct().handle}` : 'Add posts';
  $('#add').showModal();
}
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
  const view = viewFromHash(location.hash.slice(1));
  if (view) { state.step = null; state.view = view; render(); return; }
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
function setQueue(q) {
  if (!q) return;
  state.queue = q;
  for (const a of acctList()) if (q.byAccount?.[a.id]) a.counts = q.byAccount[a.id];
}
function connect() {
  const es = new EventSource('/api/events');
  // Only the open account's posts belong in this page; other accounts just update their counts.
  es.addEventListener('reel', e => { const d = JSON.parse(e.data); if (d.reel && (d.reel.account === state.account || allScope())) state.reels.set(d.reel.id, d.reel); setQueue(d.queue); renderSoon(); });
  es.addEventListener('accounts', e => { state.accts = JSON.parse(e.data); renderAcctBtn(); if (state.view === 'accounts') renderSoon(); });
  es.addEventListener('queue', e => {
    setQueue(JSON.parse(e.data));
    renderAcctBtn();
    if (state.view === 'queue' || state.view === 'accounts') renderSoon();
    else { const c = state.queue.counts; const n = c.waiting + c.working; $('#queueBadge').hidden = !n; $('#queueBadge').textContent = n; }
  });
  es.addEventListener('sync', e => {
    const d = JSON.parse(e.data), a = acctById(d.account);
    if (a) a.sync = d;
    if (d.account !== state.account) { if (state.view === 'accounts') renderSoon(); return; }
    const was = state.sync?.running; state.sync = d;
    if (was && !d.running && !d.error) {
      if (d.kind === 'browse' && state.step === 3) { state.preview = null; loadPreview(); return; }
      if (d.kind === 'browse') { loadSaved().then(() => { state.pick.redraw = true; render(); }); toast(`${plural(d.found, 'save')} in your list`); return; }
      toast(`Saved list read: ${plural(d.added, 'new post')}`);
    }
    if (state.view === 'pick') state.pick.redraw = true;
    renderSoon();
  });
  es.addEventListener('profile', () => loadProfile());
  es.addEventListener('collections', e => onCollections(JSON.parse(e.data)));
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
      <label class="field"><span>Browser you use for ${PLAT[platform()].name}</span><select id="${prefix}Browser">${(st.browsers || ['chrome']).map(b => `<option value="${b}"${b === st.cookiesFromBrowser ? ' selected' : ''}>${BROWSER_LABEL[b] || b}${isWinOS() && b !== 'firefox' ? ' (locked on Windows)' : ''}</option>`).join('')}</select></label>
        <label class="field" id="${prefix}ProfWrap" hidden><span>Browser profile</span><select id="${prefix}Profile"></select><small>Each profile can be logged in to a different ${PLAT[platform()].name} account.</small></label>
    ${field(prefix + 'User', `${PLAT[platform()].name} username`, state.adding || platform() !== (curAcct()?.platform || 'instagram') ? '' : curAcct()?.handle || st.instagramUser, { placeholder: 'yourname' })}
    </div>
    <div class="btns">${prefix === 'start' ? '' : `<a class="btn ghost" href="${PLAT[platform()].open}" target="_blank" rel="noopener noreferrer">Open ${PLAT[platform()].name}</a>`}
      <button class="btn" data-check="${prefix}" type="button">Check connection</button></div>
    <p class="result" id="${prefix}Result" role="status">${checkText()}</p>`;
}
function checkText() {
  const c = state.check;
  if (!c) return '';
  if (c.busy) return '<span class="spin"></span> Checking. This can take a few seconds…';
  return c.ok ? `<span class="ok">✓ Logged in as @${esc(c.handle)}${c.fullName ? ` (${esc(c.fullName)})` : ''}.</span> Unsavely can read this account's ${PLAT[c.platform || platform()].saved}.`
    : `<span class="bad">✗ ${esc(c.error)}</span>${/log in|logged in|login/i.test(c.error) ? ` <a class="btn ghost small" href="${PLAT[c.platform || platform()].login}" target="_blank" rel="noopener noreferrer">Open ${PLAT[c.platform || platform()].name} to log in</a>` : ''}`;
}
async function runCheck(prefix) {
  state.check = { busy: true }; updateCheck(prefix);
  try {
    const spec = { platform: prefix === 'start' ? platform() : curAcct()?.platform || 'instagram', handle: val(prefix + 'User').replace(/^@/, ''), browser: val(prefix + 'Browser'), profile: ($('#' + prefix + 'ProfWrap')?.hidden ? '' : val(prefix + 'Profile')) || null };
    state.check = { ...(await api('/api/instagram/check', { method: 'POST', body: JSON.stringify(spec) })), browser: spec.browser, profile: spec.profile, platform: spec.platform };
  } catch (e) { state.check = { ok: false, error: e.message }; }
  updateCheck(prefix);
  if (prefix === 'start') { render(); loadProfiles('start'); }
  if (prefix === 'set') renderSettings();
}
function updateCheck(prefix) { const el = document.getElementById(prefix + 'Result'); if (el) el.innerHTML = checkText(); }
document.addEventListener('click', e => { const p = e.target.closest('[data-check]'); if (p) runCheck(p.dataset.check); });

async function startImport(opts) {
  try { state.sync = await api('/api/instagram/sync', { method: 'POST', body: JSON.stringify(typeof opts === 'object' ? opts : { full: !!opts }) }); render(); return true; }
  catch (e) { toast(e.message); return false; }
}
// Digits only: anything else is removed as it is typed or pasted, with a short note saying why.
const MAX_POSTS = 5000;
function digitsOnly(input, note) {
  input.addEventListener('beforeinput', e => { if (e.data && /\D/.test(e.data)) { e.preventDefault(); if (note) note.textContent = 'Digits only, like 25.'; } });
  input.addEventListener('input', () => {
    const clean = input.value.replace(/\D/g, '').slice(0, 4);
    if (clean !== input.value) { input.value = clean; if (note) note.textContent = 'Digits only, like 25.'; }
    else if (note) note.textContent = '';
    input.oninput2?.(clean);
  });
}
function countFrom(input, note) {
  const n = parseInt(input.value, 10);
  if (!n || n < 1 || n > MAX_POSTS) { note.textContent = `Type a number from 1 to ${MAX_POSTS}.`; input.focus(); return null; }
  return n;
}
// Saves skipped under earlier topics get checked again, so changing topics always has an effect.
async function recheckSkipped() {
  if (skippedReels().length) { try { await api('/api/queue', { method: 'POST', body: JSON.stringify({ recheckSkipped: true }) }); } catch {} }
  await load();
}
async function loadTools() {
  try { const s = await api('/api/status'); state.tools = s.tools || {}; state.engine = s.engine || null; if (s.settings) state.settings = { ...state.settings, ...s.settings }; }
  catch { state.tools = {}; state.engine = { mode: state.settings?.llm || 'claude', ready: false, error: 'Unsavely could not check this computer. Is it still running?' }; }
  if ($('#settings').open && settingsSec === 'system') renderSettings(); else if (state.step === 0) render();
}
// A gentle 3D tilt that follows the pointer on library cards (mouse only, off with reduced motion).
function bindTilt() {
  const grid = $('#main .grid') || $('#main .fields'); if (!grid || reduced || !matchMedia('(hover: hover)').matches) return;
  grid.onpointermove = e => {
    const c = e.target.closest('.card, .field-card'); if (!c) return;
    const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
    c.style.setProperty('--ry', `${(x * 7).toFixed(2)}deg`); c.style.setProperty('--rx', `${(-y * 7).toFixed(2)}deg`);
  };
  grid.onpointerout = e => { const c = e.target.closest('.card, .field-card'); if (c && !c.contains(e.relatedTarget)) { c.style.removeProperty('--ry'); c.style.removeProperty('--rx'); } };
}

let settingsSec = 'instagram';
function renderSettings() {
  const st = state.settings || {};
  document.querySelectorAll('#settingsTabs button').forEach(b => b.toggleAttribute('aria-current', b.dataset.sec === settingsSec));
  const body = $('#settingsBody');
  const ch = st.channels || [];
  const on = c => (ch.includes(c) ? '<span class="tagok">Set up</span>' : '<span class="tagoff">Not set up</span>');
  const sections = {
    topics: () => {
      const st = state.settings || {}; state.setTopics ??= new Set(st.interests || []);
      const chosen = state.setTopics, presets = [...new Set([...(st.interestPresets || []), ...chosen])];
      const sk = skippedReels().filter(r => !/advert|^posted |unavailable/i.test(r.skip_reason || '')).length;
      return `<h3>Topics${curAcct() ? ` for @${esc(curAcct().handle)}` : ''}</h3>
      <p class="hint">New saves are kept when they match one of these. Changing them doesn't import anything.</p>
      <div class="interest-grid" role="group" aria-label="Topics">${presets.map(p => `<button class="interest" type="button" aria-pressed="${chosen.has(p)}" data-set-interest="${esc(p)}">${esc(p)}</button>`).join('')}</div>
      <div class="addint"><input id="setNewInterest" type="text" maxlength="40" placeholder="Add your own, like Gardening" aria-label="Add a topic"><button class="btn ghost small" id="setAddInterest" type="button">Add</button></div>
      <p class="hint" id="setTopicNote" role="status">${topicHint(chosen)}</p>
      <div class="btns"><button class="btn" type="button" data-save-topics>Save topics</button></div>
      ${sk ? `<h3>Saves skipped before</h3><p class="hint">${sk} ${sk === 1 ? 'save was' : 'saves were'} skipped as off-topic. Check ${sk === 1 ? 'its caption' : 'their captions'} again with your topics? Each check is one short AI call; nothing is downloaded unless a save now matches.</p>
      <div class="btns"><button class="btn ghost" type="button" data-recheck>Check ${sk} again</button></div>` : ''}`;
    },
    instagram: () => `<h3>Instagram</h3>
      <p class="hint">Unsavely uses the Instagram login already in your browser on this computer. It never asks for, sees or stores your Instagram password.</p>
      ${curAcct() ? `<div class="acct-now">${acctMono(curAcct())}<div><b>@${esc(curAcct().handle)}</b><small>Read through ${esc(BROWSER_LABEL[curAcct().browser] || curAcct().browser)}${curAcct().profile ? `, profile ${esc(curAcct().profile)}` : ''}. ${curAcct().status === 'draft' ? 'Draft: nothing runs.' : 'Running.'}</small></div>
        <span class="btns"><button class="btn ghost small" type="button" data-goto-accounts>All accounts</button><button class="btn ghost small" type="button" data-add-account>Add account</button></span></div>
      <h3>Change how @${esc(curAcct().handle)} is read</h3><p class="hint">If you moved this account to another browser or Chrome profile, check it here.</p>` : ''}
      ${connectForm('set')}${settingsLoginNote()}
      <h3>Keep in sync</h3>
      <label class="field"><span>Check for new saved posts</span><select id="setSync">${[[0, 'Never (manual only)'], [1, 'Every hour'], [3, 'Every 3 hours'], [6, 'Every 6 hours'], [12, 'Every 12 hours'], [24, 'Once a day']].map(([v, l]) => `<option value="${v}"${Number(st.autoSyncHours) === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <small>While this computer is on and Unsavely is running. ${state.sync?.lastSyncAt ? `Last checked ${new Date(state.sync.lastSyncAt).toLocaleString()}.` : ''}</small></label>
      <div class="btns"><button class="btn" data-save="instagram" type="button">Save</button><button class="btn ghost" id="setImportAll" type="button">Choose saves to read</button></div>`,
    digest: () => `<h3>Digest</h3>
      <p class="hint">One message with every note that finished since the last digest, from all your accounts, grouped by collection: the one-line takeaway, the creator, the link to the post and every tool, video or article it mentions.</p>
      <div class="form-grid">
        <label class="field check"><input id="dgOn" type="checkbox"${st.digestEnabled ? ' checked' : ''}><span>Send me a digest</span></label>
        <label class="field"><span>How often</span><select id="dgEvery">${[['day', 'Every day'], ['week', 'Every week'], ['fortnight', 'Every two weeks']].map(([v, l]) => `<option value="${v}"${(st.digestEvery || 'day') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field" id="dgDayWrap"${(st.digestEvery || 'day') === 'day' ? ' hidden' : ''}><span>On</span><select id="dgDay">${[['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']].map(([v, l]) => `<option value="${v}"${(st.digestDay || 'sun') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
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
        <p class="hint">Needs this computer switched on with Unsavely running. Nothing to install on the phone.</p></div>
      <div class="option"><b>Also possible: the full library on your phone, and “Share → Unsavely”</b>
        <ol><li>Install <a href="https://tailscale.com/download" target="_blank" rel="noopener noreferrer">Tailscale ↗</a> (free) on this computer and on your phone, signed in to the same account.</li>
        <li>On this computer, in the Unsavely folder: set <code>HOST=0.0.0.0</code> and a long random <code>ACCESS_TOKEN</code> in <code>.env</code>, restart, then run <code>tailscale serve ${location.port || 4747}</code>.</li>
        <li>On the phone, open the https address Tailscale shows, followed by <code>/login?token=YOUR_TOKEN</code>, in Chrome.</li>
        <li>Chrome menu (⋮) → <b>Install app</b>. Unsavely now appears in Instagram's <b>Share</b> sheet: Share → Unsavely adds that reel and it is summarised automatically.</li></ol>
        <p class="hint">Only your own devices can reach it. Never open it to the public internet.</p></div>`,
    system: () => `<h3>AI engine</h3>${enginePanel()}<p class="hint"><button class="link" id="recheck" type="button">Check again</button></p>
      <h3>Components</h3><ul class="checks" id="sysChecks"><li><span>Checking…</span></li></ul>
      <h3>How your data is handled</h3><p class="hint">Your library, Saved list and thumbnails stay on this computer. Off-topic posts are dropped after a caption check. For each post that is kept: with Claude, its frames or slides and transcript go to Claude through your Claude Code login to write the entry and find links. In free mode the model runs on this computer, and only the names of tools and sites mentioned are looked up on GitHub and Wikidata. With another AI model, the caption, transcript and on-screen text go to the address you set (nothing leaves the computer if that is LM Studio or another local server), and links are looked up the same way as in free mode. Videos are deleted once processed. Settings are stored in <code>data/settings.json</code>, readable only by your user account.</p>`,
  };
  body.innerHTML = sections[settingsSec]();
  if (settingsSec === 'system') { bindEngine(body); if (!state.engine) loadTools(); }
  if (settingsSec === 'system') api('/api/status').then(s => {
    $('#sysChecks').innerHTML = Object.entries(s.tools).map(([k, v]) => `<li><span>${esc(k)}</span><span class="${v ? 'ok' : 'bad'}">${v ? 'Ready' : 'Missing: run npm run setup'}</span></li>`).join('');
  }).catch(e => { $('#sysChecks').innerHTML = `<li class="bad">${esc(e.message)}</li>`; });
  const imp = $('#setImportAll'); if (imp) imp.onclick = () => { $('#settings').close(); openAdd(); };
  if (settingsSec === 'instagram') loadProfiles('set');
  const ul = $('#useLogin'); if (ul) ul.onclick = async () => {
    ul.disabled = true;
    try { await api('/api/accounts', { method: 'POST', body: JSON.stringify({ handle: state.check.handle, browser: state.check.browser, profile: state.check.profile }) }); await load(); toast('Saved'); renderSettings(); }
    catch (e) { toast(e.message); ul.disabled = false; }
  };
  const now = $('#dgNow'); if (now) now.onclick = () => digestCall('/api/digest/now', {});
}
function digestPatch() {
  return { digestEnabled: val('dgOn'), digestEvery: val('dgEvery'), digestDay: val('dgDay'), digestTime: val('dgTime'), slackWebhookUrl: val('slackUrl'), mailTo: val('mailTo'), smtpUser: val('smtpUser'),
    smtpPass: val('smtpPass'), smtpHost: val('smtpHost'), smtpPort: val('smtpPort'), twilioAccountSid: val('twSid'), twilioAuthToken: val('twTok'),
    whatsappFrom: val('waFrom'), whatsappTo: val('waTo') };
}
function settingsLoginNote() {
  const c = state.check, a = curAcct();
  if (!c?.ok || !a) return '';
  if (c.handle.toLowerCase() === a.handle.toLowerCase()) return `<div class="btns"><button class="btn" id="useLogin" type="button">Use this login for @${esc(a.handle)}</button></div>`;
  return `<p class="hint">That browser is logged in as @${esc(c.handle)}, a different account. Add it as its own library: <button class="link" type="button" data-add-account>Add @${esc(c.handle)}</button></p>`;
}
async function saveSection(sec, quiet) {
  const patch = sec === 'instagram'
    ? { autoSyncHours: val('setSync') }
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
  const si = e.target.closest('[data-set-interest]');
  if (si) { const k = si.dataset.setInterest; state.setTopics.has(k) ? state.setTopics.delete(k) : state.setTopics.add(k); si.setAttribute('aria-pressed', state.setTopics.has(k)); $('#setTopicNote').textContent = topicHint(state.setTopics); return; }
  if (e.target.closest('#setAddInterest')) {
    const v = $('#setNewInterest').value.trim().replace(/\s+/g, ' ');
    if (!/^[\p{L}\p{N}][\p{L}\p{N} &'-]{0,39}$/u.test(v)) { $('#setTopicNote').textContent = 'Use letters, numbers, spaces, & or - only.'; return; }
    state.setTopics.add(v); renderSettings(); return;
  }
  if (e.target.closest('[data-save-topics]')) {
    try { state.settings = { ...state.settings, ...(await api('/api/settings', { method: 'POST', body: JSON.stringify({ interests: [...state.setTopics] }) })) }; state.interests = null; toast('Topics saved'); renderSettings(); render(); }
    catch (err) { toast(err.message); } return;
  }
  const rc = e.target.closest('[data-recheck]');
  if (rc) { rc.disabled = true; try { const r = await api('/api/queue', { method: 'POST', body: JSON.stringify({ recheckSkipped: true }) }); toast(`Checking ${r.rechecked} skipped saves again`); await load(); renderSettings(); } catch (err) { toast(err.message); rc.disabled = false; } }
});
document.querySelectorAll('#settingsTabs button').forEach(b => { b.onclick = () => { settingsSec = b.dataset.sec; renderSettings(); }; });
function openSettings(sec) { if (sec) settingsSec = sec; state.setTopics = null; renderSettings(); if (!$('#settings').open) $('#settings').showModal(); }
$('#openSettings').onclick = () => openSettings();
$('.brand').onclick = () => { state.step = null; goView('home'); };
$('#startTop').onclick = () => { state.step = 0; turn(render); window.scrollTo(0, 0); loadTools(); };
$('#addNumber').onclick = async () => {
  const r = await runChooser('add');
  if (r) $('#add').close();
  if (r === true) toast(state.chooser.mode === 'all' ? 'Reading your whole saved list, newest first' : `Reading ${state.chooser.mode === 'oldest' ? 'your oldest' : 'your newest'} ${chooserCount()} saves`);
};

$('#q').addEventListener('input', e => { state.q = e.target.value.trim(); render(); });
// Once you scroll into the notes, the header folds down to the search box.
addEventListener('scroll', () => $('.top').classList.toggle('folded', scrollY > 260), { passive: true });
function clearFilters() { state.kind.clear(); state.topic.clear(); state.q = ''; state.lens = null; state.coll = null; $('#q').value = ''; render(); }
$('#clear').onclick = clearFilters;
document.addEventListener('keydown', e => { if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName) && !document.querySelector('dialog[open]')) { e.preventDefault(); $('#q').focus(); } });
window.addEventListener('hashchange', handleIncoming);
// Promo codes copy with one click.
document.addEventListener('click', e => { const c = e.target.closest('[data-copy]'); if (!c) return; navigator.clipboard?.writeText(c.dataset.copy).then(() => toast(`Copied ${c.dataset.copy}`), () => toast(c.dataset.copy)); });

async function load() {
  const d = await api('/api/reels');
  state.accts = d.accounts; state.account = d.accounts?.current ?? null;
  setQueue(d.queue);
  state.sync = d.sync;
  state.settings = { ...(state.settings || {}), ...d.settings };
  state.reels = new Map(d.reels.map(r => [r.id, r]));
  state.collections = d.collections || null;
  if (allScope()) { const all = await api(reelsPath()); state.reels = new Map(all.reels.map(r => [r.id, r])); }
  // /?setup arrives from the welcome page's "Set up my library" button.
  const qs = new URLSearchParams(location.search);
  if (qs.has('setup')) { state.step = 0; history.replaceState(null, '', '/'); loadTools(); }
  // Setup picks up where it was after a reload (the step lives in this browser only).
  const savedStep = localStorage.getItem('rs.step');
  if (state.step == null && !qs.has('setup') && savedStep != null && +savedStep >= 0 && +savedStep <= 5) { state.step = +savedStep; if (state.step === 0) loadTools(); }
  render();
}
load().then(() => { handleIncoming(); connect(); }).catch(e => { $('#main').innerHTML = `<p class="empty">${esc(e.message)}</p>`; });
document.querySelectorAll('[data-goto-foot]').forEach(b => { b.onclick = () => goView(b.dataset.gotoFoot); });
$('#footSettings').onclick = () => openSettings('instagram');
