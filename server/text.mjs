// Pure helpers (no I/O), shared by the server and the tests.

// Accepts reel or post links in any common form and returns a canonical URL keyed by shortcode.
export function parseReelUrl(s) {
  // /p/ links may be photo or carousel posts, so they keep their path; everything else is a reel.
  const m = String(s).match(/instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(reels?|p|tv)\/([A-Za-z0-9_-]{5,})/);
  return m ? { id: m[2], url: `https://www.instagram.com/${m[1] === 'p' ? 'p' : 'reel'}/${m[2]}/` } : null;
}

const mmss = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const srtSeconds = t => { const [h, m, rest] = t.split(':'); const [s, ms] = rest.split(','); return +h * 3600 + +m * 60 + +s + +ms / 1000; };
export { mmss };

// whisper.cpp SRT → "[mm:ss–mm:ss] text" lines.
export function srtToTimed(srt) {
  return srt.split(/\n\s*\n/).map(block => {
    const lines = block.trim().split('\n');
    const i = lines.findIndex(l => l.includes('-->'));
    if (i < 0) return null;
    const [a, b] = lines[i].split('-->').map(x => x.trim());
    const text = lines.slice(i + 1).join(' ').trim();
    return text ? `[${mmss(srtSeconds(a))}–${mmss(srtSeconds(b))}] ${text}` : null;
  }).filter(Boolean).join('\n');
}

export const isoDate = d => (/^\d{8}$/.test(d || '') ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : null);
