// Finding and starting the helper programs (gallery-dl, yt-dlp, ffmpeg, whisper-cli, claude, python) on
// macOS, Linux and Windows. On Windows, programs are .exe files or npm's .cmd launchers, and Node cannot start a
// .cmd without a shell (where long prompts with newlines would break). So a .cmd made by npm is read to find the
// JavaScript file it runs, and that file is started with this same Node, with no shell in between.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname, delimiter, isAbsolute, extname, win32 } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

export const isWin = process.platform === 'win32';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Where Unsavely's own setup puts tools, searched before PATH: its Python environment and, on Windows, the
// folders setup.ps1 fills (whisper.cpp, ffmpeg) plus the usual homes of Claude Code and npm programs.
export function toolDirs() {
  const dirs = [join(ROOT, '.venv', isWin ? 'Scripts' : 'bin')];
  if (isWin) {
    dirs.push(join(ROOT, 'tools', 'whisper'), join(ROOT, 'tools', 'ffmpeg', 'bin'), join(homedir(), '.local', 'bin'));
    if (process.env.APPDATA) dirs.push(join(process.env.APPDATA, 'npm'));
  }
  return dirs.filter(existsSync);
}
// The environment for child programs: the tool folders first on PATH, so the Python worker finds ffmpeg and
// whisper-cli too.
export function toolEnv(extra = {}) {
  const key = isWin ? Object.keys(process.env).find(k => k.toUpperCase() === 'PATH') || 'Path' : 'PATH';
  return { ...process.env, [key]: [...toolDirs(), process.env[key] || ''].join(delimiter), ...extra };
}

// An npm .cmd launcher names its script like "%dp0%\node_modules\pkg\cli.js" (older npm: "%~dp0\...").
export function shimScript(cmdFile, text) {
  const m = String(text).match(/"%~?dp0%?\\([^"]+?\.(?:c?js|mjs))"/i);
  return m ? win32.join(win32.dirname(cmdFile), m[1]) : null; // .cmd files only exist on Windows
}

const cache = new Map();
// What to start for `cmd`: { file, pre } where pre are arguments that go first (the script, for npm launchers).
export function resolveBin(cmd) {
  if (!isWin) {
    if (isAbsolute(cmd) || cmd.includes('/')) return { file: cmd, pre: [] };
    for (const d of toolDirs()) if (existsSync(join(d, cmd))) return { file: join(d, cmd), pre: [] };
    return { file: cmd, pre: [] };
  }
  if (cache.has(cmd)) return cache.get(cmd);
  const exts = extname(cmd) ? [''] : ['.exe', '.cmd', '.bat', '.com'];
  const dirs = isAbsolute(cmd) ? [''] : [...toolDirs(), ...String(toolEnv().Path || toolEnv().PATH || '').split(delimiter)];
  let out = { file: cmd, pre: [] };
  search: for (const d of dirs) for (const x of exts) {
    const f = d ? join(d, cmd + x) : cmd + x;
    if (!existsSync(f)) continue;
    if (/\.(cmd|bat)$/i.test(f)) {
      let script = null; try { script = shimScript(f, readFileSync(f, 'utf8')); } catch {}
      if (script && existsSync(script)) { out = { file: process.execPath, pre: [script] }; break search; }
      out = { file: f, pre: [], shell: true }; break search;
    }
    out = { file: f, pre: [] }; break search;
  }
  if (out.file !== cmd) cache.set(cmd, out);
  return out;
}

// spawn() that works the same on every system. A command that can't be found still fails with ENOENT.
export function spawnBin(cmd, args, opts = {}) {
  const r = resolveBin(cmd);
  return spawn(r.file, [...r.pre, ...args], { windowsHide: true, ...opts, env: opts.env || toolEnv(), shell: !!r.shell });
}
