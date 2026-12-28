// Strong swearing and slurs are masked in notes and digests (f***, s***), the way a newspaper prints a quote.
// The meaning survives; a digest forwarded to a work inbox or Slack channel doesn't carry the word itself.
const WORDS = ['motherfuck\\w*', 'fuck\\w*', 'shit(?!t?ake)\\w*', 'bullshit', 'bitch\\w*', 'asshole\\w*', 'cunt\\w*', 'dickhead\\w*', 'bastard\\w*',
  'nigg\\w*', 'fag\\w*', 'retard\\w*', 'whore\\w*', 'slut\\w*', 'chutiya\\w*', 'bhenchod\\w*', 'madarchod\\w*'];
const RX = new RegExp(`\\b(${WORDS.join('|')})\\b`, 'gi');
export const soften = s => (typeof s === 'string' ? s.replace(RX, w => w[0] + '*'.repeat(Math.min(w.length - 1, 4))) : s);

// Every text field of an entry, recursively (titles, takeaways, resource names and notes). URLs are left untouched.
export function softenEntry(v, key = '') {
  if (typeof v === 'string') return /url$/i.test(key) ? v : soften(v);
  if (Array.isArray(v)) return v.map(x => softenEntry(x, key));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, softenEntry(x, k)]));
  return v;
}
