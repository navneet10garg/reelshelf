// What Unsavely is good at, applied before the expensive steps so no AI call is spent on posts it can't
// turn into a useful note. Everything here is free: plain text checks, no model, no network.
//   adReason(caption)       a sponsored post or ad (skipped at triage, before any AI call)
//   nothingToRead(dir, ...) after the local transcription and screen reading: nothing was said or written,
//                           so a text-only model would have nothing to work from (skipped before the entry is written)
//   shopLinks(entry)        books get an Amazon search link to buy them; YouTube, Substack and Behance mentions keep theirs
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { wantsDeals } from './interests.mjs';

const AD = /(#ad\b|#sponsored\b|#paidpartnership\b|paid partnership with|\bsponsored by\b|\buse (my )?code\b|\bdiscount code\b|\bpromo code\b|\bshop now\b|\b\d{1,2}% off\b)/i;
// Someone who shops from reels keeps ads and promo codes: for them an ad is the point.
export const adReason = (caption, interests = []) => (!wantsDeals(interests) && AD.test(caption || '') ? 'an ad or sponsored post, nothing to keep' : null);

const read = (dir, f) => { try { return readFileSync(join(dir, f), 'utf8'); } catch { return ''; } };
const words = s => (String(s).replace(/\[[^\]]*\]/g, ' ').replace(/\(photo or carousel post: no audio\)/, '').match(/[\p{L}\p{N}']{2,}/gu) || []).length;
// whisper.cpp marks music and silence like [Music] or (upbeat music); those are not speech.
const speech = t => String(t).split('\n').map(l => l.replace(/^\[[^\]]*\]\s*/, '')).filter(l => !/^\s*[[(][^\])]*(music|applause|silence|laughter|no speech)[^\])]*[\])]\s*$/i.test(l)).join(' ');

// textOnly: the engine reads text only (free mode or another model), so frames alone can't help it.
export function nothingToRead(dir, { textOnly, kind, caption = '' }) {
  const said = words(speech(read(dir, 'transcript.txt'))), written = words(read(dir, 'ocr.txt')) + words(read(dir, 'post.txt')), cap = words(caption);
  if (said >= 15 || written >= 12) return null;
  if (textOnly && cap < 25) return 'nothing is said or written in it, so there is nothing to take notes from';
  // Claude sees the frames, which is enough for design and places; a silent workout demo or clip still gives nothing to write down.
  if (!textOnly && ['workout', 'fun', 'other'].includes(kind) && cap < 25) return 'a visual-only clip with nothing said or written to take notes from';
  return null;
}

const amazon = (name, by) => `https://www.amazon.com/s?k=${encodeURIComponent(`${name}${by ? ` ${by}` : ''}`.trim().slice(0, 120))}&i=stripbooks`;
const isAmazon = u => /^https:\/\/(www\.)?amazon\.[a-z.]+\//i.test(u || '');
// Books: keep the link that was found (publisher, Goodreads) and add where to buy it.
export function shopLinks(entry) {
  for (const r of entry?.resources || []) {
    if (r.kind !== 'book' || !r.name) continue;
    const by = (String(r.note || '').match(/\bby ([\p{L}.' -]{3,40})/u) || [])[1];
    if (!r.url) r.url = amazon(r.name, by);
    else if (!isAmazon(r.url)) r.buy = amazon(r.name, by);
  }
  return entry;
}
