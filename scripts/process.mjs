// Works through the queue and exits when it is empty (for the nightly schedule).
//   npm run process                     run until nothing is waiting, at most 5 hours
//   npm run process -- --max-hours 2
// If the ReelShelf server is already running, it is the one working the queue: this script only
// waits for the queue to empty, so the same reel is never processed twice.
import { connect } from 'node:net';
import { config } from '../server/config.mjs';
import * as store from '../server/db.mjs';

const args = process.argv.slice(2);
const maxHours = args.includes('--max-hours') ? Number(args[args.indexOf('--max-hours') + 1]) : 5;
if (!(maxHours > 0)) { console.error('--max-hours needs a positive number'); process.exit(2); }
const deadline = Date.now() + maxHours * 3600e3;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const stamp = () => new Date().toLocaleTimeString();

const serverUp = () => new Promise(res => {
  const host = ['0.0.0.0', '::'].includes(config.host) ? '127.0.0.1' : config.host;
  const s = connect({ host, port: config.port, timeout: 1500 });
  s.on('connect', () => { s.destroy(); res(true); });
  s.on('error', () => res(false));
  s.on('timeout', () => { s.destroy(); res(false); });
});

const external = await serverUp();
let queue = null;
if (external) console.log(`[process] ReelShelf server is running on port ${config.port}; waiting for it to finish the queue`);
else {
  queue = await import('../server/queue.mjs');
  queue.start();
  console.log('[process] worker started');
}

const pending = () => { const c = store.counts(); return { waiting: c.waiting, working: c.working, done: c.done, failed: c.failed }; };
console.log(`[process] ${stamp()} start:`, pending());
let lastLog = 0;
while (true) {
  await sleep(10_000);
  const c = pending();
  const idle = c.waiting === 0 && c.working === 0 && (!queue || queue.queueState().active.length === 0);
  if (idle) { console.log(`[process] ${stamp()} queue is empty:`, c); process.exit(0); }
  if (Date.now() - lastLog > 10 * 60e3) { console.log(`[process] ${stamp()}`, c); lastLog = Date.now(); }
  if (Date.now() > deadline) {
    console.log(`[process] ${stamp()} reached --max-hours ${maxHours}; stopping with`, c);
    if (queue) {
      // Let reels already in a stage finish; the rest stay queued for the next run.
      queue.setPaused(true);
      const hardStop = Date.now() + 20 * 60e3;
      while (queue.queueState().active.length && Date.now() < hardStop) await sleep(5000);
    }
    process.exit(0);
  }
}
