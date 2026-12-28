// Background workers, one loop per stage:
//   triage    2 at a time (fast caption check; runs first, so off-topic posts are never downloaded)
//   download  1 at a time, with a randomised pause between Instagram requests
//   perceive  1 at a time (CPU/GPU heavy)
//   analyze   ANALYZE_CONCURRENCY at a time (web research)
// Progress is broadcast to the browser over Server-Sent Events.
import { EventEmitter } from 'node:events';
import { config } from './config.mjs';
import * as store from './db.mjs';
import * as stages from './pipeline.mjs';
import * as accounts from './accounts.mjs';
import * as instagram from './instagram.mjs';
import { getState, setState } from './settings.mjs';
import { engineTrouble, ask } from './llm.mjs';
import * as collections from './collections.mjs';

export const events = new EventEmitter();

// Collections are drawn again a while after notes stop arriving, only when too many landed nowhere.
let reshelfT;
export function reshelfSoon(ms = 90 * 1000) {
  clearTimeout(reshelfT);
  reshelfT = setTimeout(async () => {
    if (!collections.stale() || collections.isBusy()) return;
    events.emit('collections', { busy: true });
    await collections.organize(ask, { log: l => console.log(l) }).catch(() => {});
    events.emit('collections', collections.overview());
  }, ms);
  reshelfT.unref?.();
}
events.setMaxListeners(100);

const NEXT = { triage: 'download', download: 'perceive', perceive: 'analyze', analyze: null };
// paused survives a restart. Two brakes stop work without failing anything:
//   aiHold  the AI engine is unavailable (plan limit, model not running, key refused): AI stages wait, posts stay queued.
//   igHold  an account's browser is logged out of Instagram: its downloads wait until the user logs in and resumes.
// holdUntil is Instagram's "slow down": downloads wait, longer each time it repeats.
const state = { paused: !!getState('paused'), holdUntil: 0, holds: 0, aiHold: null, aiStrikes: 0, igHold: {}, active: new Map() };
const AI_STAGES = new Set(['triage', 'analyze']);
// counts: the open account's library; byAccount: every account, for the accounts overview.
export const queueState = () => ({ paused: state.paused, holdUntil: state.holdUntil, aiHold: state.aiHold, igHold: Object.values(state.igHold), active: [...state.active.keys()],
  account: accounts.current()?.id ?? null, counts: store.counts(accounts.current()?.id), byAccount: store.countsByAccount() });

const emit = id => events.emit('reel', { reel: store.publicRow(store.get(id)), queue: queueState() });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const claimed = new Set();

// Newest saves first within each account; accounts whose automation is running take turns,
// so several libraries fill up side by side. Drafts wait untouched.
const turnOf = {};
function claim(stage) {
  const ids = accounts.running();
  if (!ids.length) return null;
  const rows = store.db.prepare(`SELECT * FROM reels WHERE status = 'queued' AND COALESCE(step, 'triage') = ?
    AND account IN (${ids.map(() => '?').join(',')}) ORDER BY prio DESC, rowid LIMIT 200`).all(stage, ...ids)
    .filter(x => !claimed.has(x.id) && !(stage === 'download' && state.igHold[x.account]));
  if (!rows.length) return null;
  const order = [...new Set(rows.map(r => r.account))].sort((a, b) => a - b);
  const last = turnOf[stage];
  const nextAcct = order.find(a => a > (last ?? -Infinity)) ?? order[0];
  const r = rows.find(x => x.account === nextAcct);
  turnOf[stage] = nextAcct;
  claimed.add(r.id);
  return r;
}

async function work(stage, reel) {
  state.active.set(reel.id, stage);
  store.update(reel.id, { status: 'processing', step: stage, error: null });
  emit(reel.id);
  try {
    await stages[stage](reel);
    if (AI_STAGES.has(stage) && state.aiHold) { state.aiHold = null; state.aiStrikes = 0; console.log('[queue] AI engine is back'); }
    if (stage === 'download') state.holds = 0;
    const next = NEXT[stage];
    store.update(reel.id, next ? { status: 'queued', step: next } : { status: 'done', step: null, attempts: 0 });
    if (!next) { collections.fileOne(reel.id); reshelfSoon(); }
    if (!next) stages.cleanup(reel.id);
  } catch (e) {
    if (e instanceof stages.SkipError) {
      store.update(reel.id, { status: 'skipped', skip_reason: e.message });
      stages.cleanup(reel.id);
    } else if (e instanceof stages.LoginError) {
      // Instagram wants a login. Don't start a cool-down: check the browser once. Logged out means this account's
      // downloads wait for the user ("I've logged in, resume"); still logged in means it was a disguised slow-down.
      store.update(reel.id, { status: 'queued', step: stage, error: 'Checking your Instagram login' });
      state.holdUntil = Math.max(state.holdUntil, Date.now() + 60 * 1000); // no other download while we check
      verifyLogin(reel.account, e.message, { onLoggedIn: rateHold });
    } else if (e instanceof stages.RateLimitError) {
      // Instagram asked us to slow down. Put the post back and hold downloads (15, 30, then 60 minutes).
      store.update(reel.id, { status: 'queued', step: stage, error: 'Waiting for Instagram' });
      rateHold();
      verifyLogin(reel.account, e.message);
    } else if (AI_STAGES.has(stage) && engineTrouble(e.message)) {
      // The AI itself is unavailable, not this post. Nothing fails: the post goes back and AI stages wait.
      const t = engineTrouble(e.message);
      store.update(reel.id, { status: 'queued', step: stage, error: null });
      state.aiStrikes++;
      const wait = t.until || Date.now() + Math.min(15, [1, 2, 5, 10, 15][state.aiStrikes - 1] ?? 15) * 60 * 1000;
      state.aiHold = { kind: t.kind, reason: t.reason, until: wait };
      console.warn(`[queue] AI unavailable (${t.kind}): ${t.reason}; AI steps wait until ${new Date(wait).toLocaleTimeString()}`);
    } else {
      const attempts = (store.get(reel.id).attempts || 0) + 1;
      // One automatic retry for transient failures, then it waits for a manual retry.
      store.update(reel.id, attempts < 2 ? { status: 'queued', attempts, error: e.message.slice(0, 500) }
        : { status: 'failed', attempts, error: e.message.slice(0, 500) });
      console.error(`[queue] ${reel.id} ${stage} failed: ${e.message.slice(0, 200)}`);
    }
  } finally {
    state.active.delete(reel.id);
    claimed.delete(reel.id);
    emit(reel.id);
  }
}

function lane(stage, slots, pauseAfter = () => 0) {
  for (let i = 0; i < slots; i++) {
    (async () => {
      while (true) {
        if (state.paused || ((stage === 'download' || stage === 'triage') && Date.now() < state.holdUntil)
          || (AI_STAGES.has(stage) && state.aiHold && Date.now() < state.aiHold.until)) { await sleep(3000); continue; }
        const reel = claim(stage);
        if (!reel) { await sleep(2000); continue; }
        await work(stage, reel);
        await sleep(pauseAfter());
      }
    })();
  }
}

let started = false;
export function start() {
  if (started) return;
  started = true;
  store.requeueInterrupted();
  // Posts that failed only because the AI was unavailable (before this brake existed) get another go.
  const stuck = store.db.prepare(`SELECT id, error FROM reels WHERE status = 'failed'`).all().filter(r => engineTrouble(r.error || ''));
  for (const r of stuck) store.update(r.id, { status: 'queued', error: null, attempts: 0 });
  if (stuck.length) console.log(`[queue] ${stuck.length} posts that failed on an unavailable AI are back in the queue`);
  lane('triage', 2);
  lane('download', 1, () => config.pauseSeconds * 1000 * (0.6 + Math.random() * 0.8));
  lane('perceive', 1);
  lane('analyze', config.analyzeConcurrency);
  setInterval(() => events.emit('queue', queueState()), 5000);
}
export function setPaused(p) { state.paused = !!p; setState('paused', state.paused); events.emit('queue', queueState()); }

function rateHold() {
  state.holds++;
  state.holdUntil = Date.now() + Math.min(60, 15 * 2 ** (state.holds - 1)) * 60 * 1000;
  console.warn(`[queue] Instagram asked us to slow down; downloads wait ${Math.round((state.holdUntil - Date.now()) / 60000)} minutes`);
  events.emit('queue', queueState());
}

// Is the account's browser still logged in to Instagram as that account? One request. A login error always
// checks; a plain slow-down checks from the second one on, in case Instagram is hiding a logout behind it.
const checking = new Set();
async function verifyLogin(accountId, message, { onLoggedIn } = {}) {
  const a = accountId && accounts.get(accountId);
  if (!a || checking.has(a.id) || state.igHold[a.id]) return;
  if (!onLoggedIn && state.holds < 2) return;
  checking.add(a.id);
  try {
    const r = await instagram.check(a);
    if (r.loggedOut || r.wrongAccount || /isn't logged in|logged in to a different/i.test(r.error || '')) {
      state.igHold[a.id] = { account: a.id, handle: a.handle, reason: r.error };
      if (onLoggedIn) state.holdUntil = 0; // other accounts may carry on
      console.warn(`[queue] @${a.handle}: browser is logged out of Instagram; its downloads wait for the user`);
      events.emit('queue', queueState());
    } else onLoggedIn?.();
  } catch { onLoggedIn?.(); } finally { checking.delete(a.id); }
}

// "Try now" on the AI banner, and "I've logged in" on the Instagram banner.
export function retryAi() { if (state.aiHold) state.aiHold.until = 0; events.emit('queue', queueState()); }
export async function retryInstagram(accountId) {
  const a = accounts.get(accountId);
  if (!a) return { ok: false, error: 'No such account' };
  const r = await instagram.check(a);
  if (!r.ok) return { ok: false, error: r.error };
  delete state.igHold[a.id]; state.holdUntil = 0; state.holds = 0;
  events.emit('queue', queueState());
  return { ok: true };
}
