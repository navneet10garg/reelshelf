// Tag a release and attach reelshelf.tar.gz, the file the installer downloads. GitHub counts each download of it.
//   npm run release            -> tags v<package.json version>
// Needs: everything committed and pushed, and the GitHub CLI logged in. Run npm run check:release first.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { REPO, SITE_URL } from '../server/repo.mjs';

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
const stop = msg => { console.error(msg); process.exit(1); };
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const tag = `v${version}`;
const slug = REPO.replace('https://github.com/', '');

if (run('git', ['status', '--porcelain'])) stop('Commit everything first (git status shows changes).');
run('git', ['fetch', 'origin', 'main']);
if (run('git', ['rev-parse', 'HEAD']) !== run('git', ['rev-parse', 'origin/main'])) stop('Push main first: this commit is not on GitHub yet.');
if (spawnSync('gh', ['release', 'view', tag, '-R', slug], { stdio: 'ignore' }).status === 0) stop(`${tag} already exists. Raise "version" in package.json for a new release.`);

mkdirSync('dist', { recursive: true });
run('git', ['archive', '--format=tar.gz', '--prefix=reelshelf/', '-o', 'dist/reelshelf.tar.gz', 'HEAD']);
// Notes: release-notes/<version>.md when present, then the install lines for Mac and Windows.
const raw = REPO.replace('https://github.com/', 'https://raw.githubusercontent.com/');
let changes = ''; try { changes = readFileSync(new URL(`../release-notes/${version}.md`, import.meta.url), 'utf8').trim() + '\n\n'; } catch {}
writeFileSync('dist/notes.md', `${changes}## Install\n\nMac, in Terminal:\n\n\`\`\`\ncurl -fsSL ${raw}/main/scripts/install.sh | sh\n\`\`\`\n\nWindows 10 and 11, in PowerShell:\n\n\`\`\`\nirm ${raw}/main/scripts/install.ps1 | iex\n\`\`\`\n\nWebsite: ${SITE_URL}\n`);
// GitHub creates the tag on this exact commit, so no git credentials are needed here (only the GitHub CLI login).
const head = run('git', ['rev-parse', 'HEAD']);
console.log(run('gh', ['release', 'create', tag, 'dist/reelshelf.tar.gz', '-R', slug, '--target', head, '--title', `Unsavely ${version}`, '--notes-file', 'dist/notes.md']));
run('git', ['fetch', 'origin', 'tag', tag]);
