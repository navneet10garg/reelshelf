// Windows install check, run by CI after `npm run setup`: every helper program starts the way the app starts it,
// the Windows OCR reads a rendered slide, and the server answers. Exits non-zero on the first failure.
import { spawnSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveBin, spawnBin } from '../../server/bin.mjs';
import { config } from '../../server/config.mjs';

const fail = m => { console.error(`FAIL ${m}`); process.exit(1); };
const ok = m => console.log(`ok   ${m}`);
const runBin = (cmd, args) => new Promise(res => {
  const p = spawnBin(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); let out = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  p.on('error', e => res({ code: -1, out: e.message })); p.on('close', code => res({ code, out }));
});

for (const [cmd, args] of [['gallery-dl', ['--version']], ['yt-dlp', ['--version']], ['ffmpeg', ['-version']], ['whisper-cli', ['--help']]]) {
  const r = await runBin(cmd, args);
  if (r.code !== 0 && !(cmd === 'whisper-cli' && /usage/i.test(r.out))) fail(`${cmd} (${resolveBin(cmd).file}): ${r.out.slice(0, 300)}`);
  ok(`${cmd} → ${resolveBin(cmd).file}`);
}

// The Windows OCR reads text drawn on an image, through the same function the worker uses.
const dir = mkdtempSync(join(tmpdir(), 'uns-ocr-'));
const png = join(dir, 'slide.png');
const draw = `from PIL import Image, ImageDraw, ImageFont
img = Image.new("RGB", (900, 240), "white"); d = ImageDraw.Draw(img)
try: f = ImageFont.truetype("arial.ttf", 64)
except Exception: f = ImageFont.load_default()
d.text((30, 70), "Unsavely reads slides", fill="black", font=f); img.save(r"${png}")`;
let r = spawnSync(config.python, ['-c', draw], { encoding: 'utf8' });
if (r.status !== 0) fail(`drawing a test slide: ${r.stderr}`);
r = spawnSync(config.python, ['-c', `import sys; sys.path.insert(0, "worker"); import perceive; print(perceive.ocr(r"${png}"))`], { encoding: 'utf8' });
if (!/unsavely|reads|slides/i.test(r.stdout)) fail(`Windows OCR read: ${JSON.stringify(r.stdout)} ${r.stderr.slice(0, 300)}`);
ok(`Windows OCR read "${r.stdout.trim()}"`);

// The server starts and answers.
const port = 4990;
const srv = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), 'uns-data-')) }, stdio: 'pipe' });
let up = false;
for (let i = 0; i < 40 && !up; i++) {
  await new Promise(s => setTimeout(s, 500));
  try { const res = await fetch(`http://127.0.0.1:${port}/api/status`); up = res.ok; if (up) ok(`server answers: ${JSON.stringify(await res.json()).slice(0, 160)}`); } catch {}
}
srv.kill();
if (!up) fail('server did not answer on /api/status');
writeFileSync(join(dir, 'done'), '1');
console.log('Windows install check passed');
