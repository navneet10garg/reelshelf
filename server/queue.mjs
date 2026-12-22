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

export const events = new EventEmitter();
events.setMaxListeners(100);

const NEXT = { triage: 'download', download: 'perceive', perceive: 'analyze', analyze: null };
const state = { paused: false, holdUntil: 0, active: new Map() };
export const queueState = () => ({ paused: state.paused, holdUntil: state.holdUntil, active: [...state.active.keys()], counts: store.counts() });

const emit = id => events.emit('reel', { reel: store.publicRow(store.get(id)), queue: queueState() });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const claimed = new Set();

function claim(stage) {
  const r = store.db.prepare(`SELECT * FROM reels WHERE status = 'queued' AND COALESCE(step, 'triage') = ? ORDER BY rowid LIMIT 20`).all(stage)
    .find(x => !claimed.has(x.id));
  if (r) claimed.add(r.id);
  return r;
}

async function work(stage, reel) {
  state.active.set(reel.id, stage);
  store.update(reel.id, { status: 'processing', step: stage, error: null });
  emit(reel.id);
  try {
    await stages[stage](reel);
    const next = NEXT[stage];
    store.update(reel.id, next ? { status: 'queued', step: next } : { status: 'done', step: null, attempts: 0 });
    if (!next) stages.cleanup(reel.id);
  } catch (e) {
    if (e instanceof stages.SkipError) {
      store.update(reel.id, { status: 'skipped', skip_reason: e.message });
      stages.cleanup(reel.id);
    } else if (e instanceof stages.RateLimitError) {
      // Instagram pushed back: put the post back and hold all Instagram requests for 15 minutes.
      store.update(reel.id, { status: 'queued', step: stage, error: 'Instagram rate limit, retrying later' });
      state.holdUntil = Date.now() + 15 * 60 * 1000;
      console.warn('[queue] Instagram rate limit; downloads paused for 15 minutes');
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
        if (state.paused || ((stage === 'download' || stage === 'triage') && Date.now() < state.holdUntil)) { await sleep(3000); continue; }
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
  lane('triage', 2);
  lane('download', 1, () => config.pauseSeconds * 1000 * (0.6 + Math.random() * 0.8));
  lane('perceive', 1);
  lane('analyze', config.analyzeConcurrency);
  setInterval(() => events.emit('queue', queueState()), 5000);
}
export function setPaused(p) { state.paused = !!p; events.emit('queue', queueState()); }
