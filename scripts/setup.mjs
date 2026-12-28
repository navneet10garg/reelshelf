// `npm run setup` on any system: setup.ps1 on Windows, setup.sh on macOS and Linux. Arguments pass through.
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const r = process.platform === 'win32'
  ? spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'setup.ps1'), ...args.map(a => (a === '--free' ? '-free' : a))], { stdio: 'inherit' })
  : spawnSync('sh', [join(here, 'setup.sh'), ...args], { stdio: 'inherit' });
process.exit(r.status ?? 1);
