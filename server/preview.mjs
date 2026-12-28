// A free, instant estimate of what a set of topics would keep from a Saved list, read from captions only.
// Shown in setup before anything is imported, so a narrow topic list doesn't end in "everything was skipped".
// It is a guide, not the decision: the AI reads each post for real (speech, on-screen text) when it is imported.
import { adReason } from './fit.mjs';
import { normalizeInterests } from './interests.mjs';

const LEX = {
  'cooking & recipes': 'recipe cook cooking bake baking dinner lunch breakfast meal prep kitchen ingredients chef pasta chicken curry dessert vegan protein sauce oven airfryer soup salad snack',
  'fitness & health': 'workout fitness gym exercise reps sets squat mobility stretch yoga pilates run running cardio strength muscle physio posture health sleep core abs',
  'travel': 'travel trip itinerary visit hotel flight beach city guide hidden gem places explore airbnb backpacking island tour cafe restaurant',
  'money & investing': 'money invest investing stocks finance budget saving savings tax wealth income salary sip mutual fund crypto retirement credit card',
  'tech & ai': 'ai tech app apps tool tools software code coding developer gpt claude chatgpt automation startup python javascript product launch',
  'design & creativity': 'design designer ui ux figma typography font color palette branding logo illustration art creative portfolio moodboard',
  'business & careers': 'business career job interview resume linkedin founder startup marketing sales growth leadership manager salary negotiation',
  'learning & study': 'learn learning study student exam notes course lesson explained tips memory language university lecture',
  'books & reading': 'book books read reading author novel library recommend bookstagram chapter',
  'fashion & beauty': 'outfit fashion style styling skincare makeup beauty hair wear look dress shoes',
  'home & diy': 'diy home decor interior renovation organize organizing cleaning hack furniture plants garden',
  'parenting': 'parenting parent kids toddler baby child mom dad',
  'productivity': 'productivity habits routine focus planner notion time management morning system',
  'science': 'science physics biology chemistry space research study experiment brain',
  'music': 'music song guitar piano chords producer beat sing singing',
  'photography & video': 'photography photo camera lens lightroom edit editing video filmmaking reel shot cinematic',
  'pets & animals': 'dog cat puppy kitten pet pets animal',
  'memes & humour': 'meme memes funny lol comedy joke relatable',
  'shopping & deals': 'deal deals code discount sale off haul amazon link buy shop',
};
const MEME = /(#meme|#memes|#funny|#relatable|\blol\b|\blmao\b|😂|🤣)/i;
const words = s => (String(s || '').toLowerCase().normalize('NFKD').match(/[\p{L}\p{N}]{3,}/gu) || []);
const lexOf = topic => {
  const k = topic.toLowerCase();
  const own = words(topic).filter(w => !['and', 'the'].includes(w));
  return new Set([...(LEX[k] || '').split(' ').filter(Boolean), ...own]);
};

export function previewTopics(posts, interests) {
  const topics = normalizeInterests(interests);
  const lexes = topics.map(t => [t, lexOf(t)]);
  const wantsFun = topics.some(t => /meme|humou?r|comedy|funny/i.test(t));
  const keep = [], skip = [], byTopic = Object.fromEntries(topics.map(t => [t, 0]));
  for (const p of posts) {
    const cap = p.caption || '';
    const row = { code: p.code, caption: cap.replace(/\s+/g, ' ').slice(0, 140), creator: p.creator || p.handle || '' };
    const ad = adReason(cap, topics);
    if (ad) { skip.push({ ...row, reason: 'Ad or sponsored post' }); continue; }
    if (MEME.test(cap) && !wantsFun) { skip.push({ ...row, reason: 'Meme or joke' }); continue; }
    if (!topics.length) { if (words(cap).length >= 6) keep.push({ ...row, topic: 'Anything useful' }); else skip.push({ ...row, reason: 'Little to go on' }); continue; }
    const ws = words(cap);
    let best = null, score = 0;
    for (const [t, lex] of lexes) { const n = ws.filter(w => lex.has(w)).length; if (n > score) { score = n; best = t; } }
    if (best) { keep.push({ ...row, topic: best }); byTopic[best]++; }
    else skip.push({ ...row, reason: words(cap).length < 4 ? 'No caption to go on' : 'Not one of these topics' });
  }
  return { checked: posts.length, keep: keep.length, skip: skip.length, byTopic, keepSample: keep.slice(0, 6), skipSample: skip.slice(0, 4),
    noCaption: posts.filter(p => words(p.caption).length < 4).length };
}
