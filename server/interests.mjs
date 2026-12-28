// What the owner wants to keep. Pure helpers (no I/O): shared by config, settings, the pipeline and the tests.

export const INTEREST_PRESETS = [
  'Cooking & recipes', 'Fitness & health', 'Travel', 'Money & investing', 'Tech & AI', 'Design & creativity',
  'Business & careers', 'Learning & study', 'Books & reading', 'Fashion & beauty', 'Home & DIY', 'Parenting',
  'Productivity', 'Science', 'Music', 'Photography & video', 'Pets & animals', 'Memes & humour', 'Shopping & deals',
];

// Entry kinds describe the shape of what was saved, so they fit any field.
export const KINDS = ['how-to', 'recipe', 'workout', 'tool', 'place', 'idea', 'reading', 'design', 'money', 'news', 'deal', 'fun', 'other'];
// Owners who shop from reels keep ads, hauls and creators' promo codes instead of skipping them.
export const wantsDeals = list => normalizeInterests(list).some(x => /shop|deal|discount|coupon|haul|product|sale|fashion|beauty|skincare|makeup|style|gadget/i.test(x));
// Entries written before interests existed: how to show their kind now (the database is not migrated).
export const LEGACY_KINDS = { ai: 'tool', tech: 'tool', product: 'idea', article: 'reading' };
export const displayKind = k => (KINDS.includes(k) ? k : LEGACY_KINDS[k] || 'other');

export const MAX_INTERESTS = 20;
const ITEM = /^[\p{L}\p{N}][\p{L}\p{N} &'’-]{0,39}$/u;

// Accepts an array or a comma-separated string; trims, collapses spaces, drops empties and repeats.
export function normalizeInterests(v) {
  const list = Array.isArray(v) ? v : String(v ?? '').split(',');
  const seen = new Set(), out = [];
  for (const x of list) {
    const s = String(x ?? '').replace(/\s+/g, ' ').trim();
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase()); out.push(s);
  }
  return out;
}

// Returns an error message, or null when the list is fine.
export function checkInterests(list) {
  if (!Array.isArray(list)) return 'Interests must be a list';
  if (list.length > MAX_INTERESTS) return `Pick at most ${MAX_INTERESTS} interests`;
  const bad = list.find(s => typeof s !== 'string' || s.length > 40 || !ITEM.test(s));
  if (bad !== undefined) return `"${String(bad).slice(0, 40)}" is not a valid interest: use 1–40 letters, numbers, spaces, &, - or '`;
  return null;
}

export const DEFAULT_RULE = `The owner has not picked interests, so keep anything with practical, saveable value in any field: how-tos, recipes, workouts, tips, tools, places, books, ideas, design references, explainers. Skip only pure entertainment: memes, jokes, skits, dance trends, celebrity gossip, ads and giveaways.`;

// The text that replaces {{INTERESTS}} in the prompts.
export function interestsBlock(list) {
  const xs = normalizeInterests(list);
  if (!xs.length) return DEFAULT_RULE;
  return `The owner keeps posts ONLY in these interests:\n${xs.map(x => `- ${x}`).join('\n')}\nRead each interest broadly ("Cooking & recipes" includes meal prep and kitchen tips), but a post that clearly belongs to none of them is skipped, however useful it is (a great recipe is skipped when cooking is not listed). The owner chose these topics, so they win over every default: if a topic is itself entertainment (for example "Memes", "Comedy" or "Dance"), keep the memes, jokes and clips that match it (kind "fun"). Entertainment that matches none of the topics is skipped.`;
}

// Fills {{KEY}} placeholders. A function replacer, so "$&" or "$1" in a caption stays literal.
export function fillPrompt(template, vars) {
  return String(template).replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m));
}
