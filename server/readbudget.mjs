// What the AI may read for one post, kept inside known limits before the entry is written.
// The Claude engine reads the work folder with its Read tool: each frame is an image in its context, and very long
// text files are cut off by the tool. So, before every entry:
//   - at most MAX_IMAGES frames or slides (evenly spaced, so the whole reel is still covered); larger files are dropped
//   - text files (transcript, on-screen text) at most MAX_TEXT characters, with a clear marker where they were cut
// The limits are well under Claude's image size limits (5 MB, 8000 px) and under the Read tool's text limit, so an
// entry never fails, or silently reads half a file, because a reel was long.
import { existsSync, readdirSync, rmSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_IMAGES = 20, MAX_IMAGE_BYTES = 3.5 * 1024 * 1024, MAX_TEXT = 40000;
const TEXT_FILES = ['transcript.txt', 'ocr.txt', 'post.txt'];

export function fitReadBudget(dir, { maxImages = MAX_IMAGES, maxText = MAX_TEXT } = {}) {
  const out = { images: 0, dropped: 0, truncated: [] };
  const fdir = join(dir, 'frames');
  if (existsSync(fdir)) {
    let files = readdirSync(fdir).filter(f => /\.(jpe?g|png|webp)$/i.test(f)).sort();
    for (const f of files.filter(f => statSync(join(fdir, f)).size > MAX_IMAGE_BYTES)) { rmSync(join(fdir, f)); out.dropped++; }
    files = files.filter(f => existsSync(join(fdir, f)));
    if (files.length > maxImages) {
      const keep = new Set(Array.from({ length: maxImages }, (_, i) => files[Math.round(i * (files.length - 1) / (maxImages - 1))]));
      for (const f of files.filter(f => !keep.has(f))) { rmSync(join(fdir, f)); out.dropped++; }
      files = files.filter(f => keep.has(f));
    }
    out.images = files.length;
  }
  for (const f of TEXT_FILES) {
    const p = join(dir, f);
    if (!existsSync(p)) continue;
    const t = readFileSync(p, 'utf8');
    if (t.length > maxText) {
      writeFileSync(p, `${t.slice(0, maxText)}\n[… cut here: the rest of this ${f === 'transcript.txt' ? 'transcript' : 'text'} (${t.length - maxText} more characters) was left out to stay within reading limits]\n`);
      out.truncated.push(f);
    }
  }
  return out;
}
