// Daily schedule: work through the queue at DIGEST_PROCESS_TIME, send the digest at DIGEST_TIME.
//   npm run schedule:install                 macOS: write and load two LaunchAgents; Linux: print crontab lines
//   npm run schedule:install -- --dry-run    print what would be written, change nothing
//   npm run schedule:uninstall
import { writeFileSync, rmSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir, userInfo } from 'node:os';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { config, paths, ROOT } from '../server/config.mjs';

export const LABEL = 'com.reelshelf.daily';
const action = process.argv[2];
const dryRun = process.argv.includes('--dry-run');
const mac = process.platform === 'darwin';
const win = process.platform === 'win32';

export function parseTime(s, name) {
  const m = String(s).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m || +m[1] > 23 || +m[2] > 59) throw new Error(`${name} must be HH:MM (24-hour), got "${s}"`);
  return { hour: +m[1], minute: +m[2] };
}

const xml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// Prefer a stable link (e.g. /opt/homebrew/bin/node) over a versioned Cellar path that breaks on upgrade.
const NODE = ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']
  .find(p => { try { return realpathSync(p) === realpathSync(process.execPath); } catch { return false; } }) || process.execPath;
// launchd and cron start jobs with a bare PATH; keep this shell's (minus npm's and other session-only
// entries) so yt-dlp, ffmpeg, whisper-cli and claude are found.
const PATH = [...new Set([dirname(NODE), ...(process.env.PATH || '/usr/local/bin:/usr/bin:/bin').split(':')])]
  .filter(p => p && !/node_modules|node-gyp-bin|\/\.claude\/|cryptexd/.test(p)).join(':');
const nodeArgs = script => [NODE, '--env-file-if-exists=.env', join('scripts', script), ...(script === 'digest.mjs' ? ['--scheduled'] : [])];

export function plist({ label, script, time, log }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array>
${nodeArgs(script).map(a => `    <string>${xml(a)}</string>`).join('\n')}
  </array>
  <key>WorkingDirectory</key><string>${xml(ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml(PATH)}</string></dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>${time.hour}</integer><key>Minute</key><integer>${time.minute}</integer></dict>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
}

export function jobs() {
  return [
    { label: `${LABEL}.process`, script: 'process.mjs', time: parseTime(config.digestProcessTime, 'DIGEST_PROCESS_TIME'), log: join(paths.logs, 'process.log') },
    { label: `${LABEL}.digest`, script: 'digest.mjs', time: parseTime(config.digestTime, 'DIGEST_TIME'), log: join(paths.logs, 'digest.log') },
  ];
}

const sh = s => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
export const cronLine = j => `${j.time.minute} ${j.time.hour} * * * cd ${sh(ROOT)} && PATH=${sh(PATH)} ${nodeArgs(j.script).map(sh).join(' ')} >> ${sh(j.log)} 2>&1`;

const agentsDir = join(homedir(), 'Library', 'LaunchAgents');
const domain = `gui/${userInfo().uid}`;
const launchctl = (...a) => { try { execFileSync('launchctl', a, { stdio: 'ignore' }); return true; } catch { return false; } };

// Windows: one small .cmd per job (in data/schedule/) and a daily Task Scheduler task that runs it. Task
// Scheduler's command line is limited to 261 characters, so the .cmd holds the real command.
export function winCmd(j) {
  const q = s => `"${s}"`;
  return `@echo off\r\ncd /d ${q(ROOT)}\r\n${[process.execPath, ...nodeArgs(j.script).slice(1)].map(q).join(' ')} >> ${q(j.log)} 2>&1\r\n`;
}
const taskName = j => `Unsavely\\${j.script.replace('.mjs', '')}`;
const schtasks = (...a) => { try { execFileSync('schtasks', a, { stdio: 'ignore', windowsHide: true }); return true; } catch { return false; } };
const hhmm = t => `${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}`;

function installWin(js) {
  const dir = join(config.dataDir, 'schedule');
  for (const j of js) {
    const file = join(dir, j.script.replace('.mjs', '.cmd'));
    if (dryRun) { console.log(`# would write ${file} and a daily task "${taskName(j)}" at ${hhmm(j.time)}\n${winCmd(j)}`); continue; }
    mkdirSync(dir, { recursive: true }); mkdirSync(paths.logs, { recursive: true });
    writeFileSync(file, winCmd(j));
    if (!schtasks('/Create', '/F', '/SC', 'DAILY', '/ST', hhmm(j.time), '/TN', taskName(j), '/TR', `"${file}"`)) throw new Error(`Task Scheduler could not add ${taskName(j)}`);
    console.log(`Added ${taskName(j)}: daily at ${hhmm(j.time)} → ${j.script}, log ${j.log}`);
  }
  if (!dryRun) console.log('\nThe tasks run while you are signed in to Windows. Logs are in data\\logs\\.');
}

function install() {
  const js = jobs();
  if (win) return installWin(js);
  if (!mac) {
    console.log('Add these lines with `crontab -e` (times are local):\n');
    js.forEach(j => console.log(cronLine(j)));
    return;
  }
  for (const j of js) {
    const file = join(agentsDir, `${j.label}.plist`);
    if (dryRun) { console.log(`# would write ${file} (daily at ${hhmm(j.time)})\n${plist(j)}`); continue; }
    mkdirSync(agentsDir, { recursive: true });
    mkdirSync(paths.logs, { recursive: true, mode: 0o700 });
    launchctl('bootout', `${domain}/${j.label}`); // replace an older copy
    writeFileSync(file, plist(j));
    if (!launchctl('bootstrap', domain, file)) throw new Error(`launchctl could not load ${file}`);
    console.log(`Loaded ${j.label}: daily at ${hhmm(j.time)} → ${j.script}, log ${j.log}`);
  }
  if (dryRun) { console.log('Dry run: nothing written or loaded. On Linux the equivalent crontab lines are:'); js.forEach(j => console.log(cronLine(j))); }
  else console.log('\nIf the Mac is asleep at one of these times, launchd runs the job when it wakes. Logs are in data/logs/.');
}

function uninstall() {
  if (win) {
    for (const j of jobs()) {
      if (dryRun) { console.log(`would delete the task ${taskName(j)}`); continue; }
      console.log(schtasks('/Delete', '/F', '/TN', taskName(j)) ? `Removed ${taskName(j)}` : `${taskName(j)} was not installed`);
    }
    return;
  }
  if (!mac) { console.log(`Remove the Unsavely lines (scripts/process.mjs, scripts/digest.mjs) with \`crontab -e\`.`); return; }
  for (const label of [`${LABEL}.process`, `${LABEL}.digest`]) {
    const file = join(agentsDir, `${label}.plist`);
    if (dryRun) { console.log(`would unload ${label} and delete ${file}`); continue; }
    launchctl('bootout', `${domain}/${label}`);
    if (existsSync(file)) { rmSync(file); console.log(`Removed ${label}`); } else console.log(`${label} was not installed`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    if (action === 'install') install();
    else if (action === 'uninstall') uninstall();
    else { console.error('usage: node scripts/schedule.mjs install|uninstall [--dry-run]'); process.exit(2); }
  } catch (e) { console.error(e.message); process.exit(1); }
}
