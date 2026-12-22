// Runs the local Claude Code CLI in print mode with a JSON schema, on the user's own Claude plan.
// The agent may only read files in `cwd` and use web search/fetch. It cannot run commands or write files.
import { spawn } from 'node:child_process';
import { config } from './config.mjs';

export function askClaude({ prompt, schema, model, cwd, web = false, timeoutMs = 15 * 60 * 1000 }) {
  const tools = web ? ['Read', 'Glob', 'WebSearch', 'WebFetch'] : ['Read', 'Glob'];
  const args = ['-p', prompt, '--model', model, '--output-format', 'json', '--json-schema', JSON.stringify(schema),
    '--allowedTools', ...tools, '--disallowedTools', 'Bash', 'Write', 'Edit', 'NotebookEdit', 'Agent', 'Task'];
  return new Promise((resolve, reject) => {
    const p = spawn(config.claude, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { p.kill('SIGTERM'); }, timeoutMs);
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => { clearTimeout(timer); reject(new Error(`claude CLI: ${e.code === 'ENOENT' ? 'not installed (see README)' : e.message}`)); });
    p.on('close', code => {
      clearTimeout(timer);
      let res;
      try { res = JSON.parse(out); } catch { return reject(new Error(`claude exited ${code}: ${(err || out).trim().slice(-300)}`)); }
      if (res.is_error) return reject(new Error(`claude: ${String(res.result || res.subtype).slice(0, 300)}`));
      if (!res.structured_output) return reject(new Error(`claude returned no structured output: ${String(res.result).slice(0, 200)}`));
      resolve(res.structured_output);
    });
  });
}
