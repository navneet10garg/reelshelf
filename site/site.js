'use strict';
// Unsavely website. One orchestrated moment (the pinned story), everything else only reveals once.
// No third-party scripts, no tracking, no inline styles.
(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  // Nav turns to glass once the page moves.
  const nav = $('#nav');
  const onNav = () => nav.classList.toggle('solid', scrollY > 40);
  addEventListener('scroll', onNav, { passive: true }); onNav();

  // 1. First screen: the pile drops in, three are kept, they become a digest, the pile clears. Loops while
  // on screen; with reduced motion it rests on the picking frame.
  const stage = $('.pile-stage');
  if (stage) {
    const num = $('.pc-num', stage), lbl = $('.pc-lbl', stage);
    const fmt = n => n.toLocaleString('en-US');
    let raf = 0;
    const count = (from, to, ms) => {
      cancelAnimationFrame(raf); const t0 = performance.now();
      const step = t => { const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3); num.textContent = fmt(Math.round(from + (to - from) * e)); if (k < 1) raf = requestAnimationFrame(step); };
      raf = requestAnimationFrame(step);
    };
    const PHASES = [['0', 3200], ['1', 3000], ['2', 2600], ['3', 3200]];
    let i = -1, timer = 0, visible = true;
    const go = () => {
      i = (i + 1) % PHASES.length;
      const [ph, ms] = PHASES[i];
      if (ph === '0') {
        stage.dataset.phase = 'r'; void stage.offsetWidth;
        stage.dataset.phase = '0'; lbl.textContent = 'saved, 0 opened'; count(1186, 1430, 1600);
      } else {
        stage.dataset.phase = ph;
        if (ph === '2') { lbl.textContent = 'left to go through'; count(1430, 0, 1400); }
        if (ph === '3') lbl.textContent = 'left. 3 kept, the rest cleared';
      }
      timer = setTimeout(() => { if (visible && !document.hidden) go(); else timer = 0; }, ms);
    };
    if (still.matches) { stage.dataset.phase = '1'; }
    else {
      new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !timer) go(); }, { threshold: 0.25 }).observe(stage);
      document.addEventListener('visibilitychange', () => { if (!document.hidden && visible && !timer) go(); });
    }
  }

  // 2. The weight of it: the wall drifts only while on screen; the sum follows the slider.
  const owed = $('.owed');
  if (owed) {
    if (!still.matches) new IntersectionObserver(([e]) => owed.classList.toggle('live', e.isIntersecting)).observe(owed);
    const n = $('#owedN'), out = $('#owedOut'), h = $('#owedH'), sat = $('#owedS');
    const sum = () => {
      const v = +n.value, hours = Math.round(v * 3 / 60), days = Math.max(1, Math.round(hours / 8));
      out.textContent = v.toLocaleString('en-US');
      h.textContent = `${hours.toLocaleString('en-US')} hour${hours === 1 ? '' : 's'}`;
      sat.textContent = days === 1 ? "That's a whole Saturday" : `That's ${days} full Saturdays`;
    };
    n.addEventListener('input', sum); sum();
  }

  // 2b. Before and after: the range input moves the divide; the chip on the side you're looking at shows.
  const ba = $('.ba-frame');
  if (ba) {
    const r = $('.ba-range', ba);
    const set = () => { const v = +r.value; ba.style.setProperty('--x', `${v}%`); ba.dataset.side = v > 62 ? 'before' : v < 38 ? 'after' : ''; };
    r.addEventListener('input', set); set();
  }

  // 1. The story: the section is five screens tall; the phone stays pinned while scroll picks the frame.
  const story = $('.story'), heads = $$('.heads > .stack'), ticks = $$('.ticks li');
  const FRAMES = heads.length;
  let shown = -1;
  function frame() {
    const r = story.getBoundingClientRect(), span = r.height - innerHeight;
    const p = span > 0 ? Math.min(1, Math.max(0, -r.top / span)) : 0;
    const s = Math.min(FRAMES - 1, Math.floor(p * FRAMES * 0.999));
    if (s === shown) return;
    shown = s; story.dataset.s = s;
    heads.forEach((h, i) => { h.classList.toggle('on', i === s); h.setAttribute('aria-hidden', i !== s); });
    ticks.forEach((t, i) => t.classList.toggle('on', i <= s));
  }
  let ticking = false;
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; frame(); }); } }, { passive: true });
  addEventListener('resize', frame);
  frame();
  // Clicking a tick jumps to that frame.
  ticks.forEach((t, i) => t.addEventListener('click', () => {
    const top = story.offsetTop + (story.offsetHeight - innerHeight) * (i + 0.5) / FRAMES;
    scrollTo({ top, behavior: still.matches ? 'auto' : 'smooth' });
  }));

  // Reveal: fade and rise once, as sections arrive.
  const targets = $$('.sec h2, .sec .lede, .steps li, .notecard, .lc, .persona, .compare .col, .duo-card, .install-card, .band h2, .journey, .art, .priv-head img');
  targets.forEach(t => t.classList.add('rv'));
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
  targets.forEach(t => io.observe(t));
  // Siblings in a row arrive 70 ms apart, five at most.
  ['.steps', '.shelfrow', '.compare', '.duo-grid'].forEach(sel => $$(sel).forEach(row => [...row.children].slice(0, 5).forEach((c, i) => c.style.setProperty('transition-delay', `${i * 70}ms`))));

  // Background clips load and play only while on screen, and never when motion is reduced.
  const vio = new IntersectionObserver(es => es.forEach(e => {
    const v = e.target;
    if (e.isIntersecting && !still.matches) { if (!v.src) v.src = v.dataset.src; v.play().catch(() => {}); } else v.pause();
  }), { threshold: 0.1 });
  $$('video[data-src]').forEach(v => vio.observe(v));

  // 4. The note's callouts light up the part of the card they describe.
  $$('.callouts li').forEach(li => {
    const zone = document.getElementById(li.dataset.for); if (!zone) return;
    zone.classList.add('zone');
    const on = v => { li.classList.toggle('lit', v); zone.classList.toggle('lit', v); };
    li.addEventListener('mouseenter', () => on(true)); li.addEventListener('mouseleave', () => on(false));
  });

  // 6. Who it's for: each person sees the kind of links their saves turn into.
  const PEOPLE = [
    ['“Every book a creator told me to read, in one list.”', [['g-book', 'The book', 'amazon.com/…'], ['g-mail', 'The essay that goes with it', 'substack.com/…'], ['g-video', 'The author interview', 'youtube.com/…']]],
    ['“The recipe, written out, without pausing the reel ten times.”', [['g-link', 'Ingredients and steps', 'written out'], ['g-link', 'The full recipe', "creator's blog"], ['g-tag', 'The pan they used', "creator's link"]]],
    ['“Every café and viewpoint from that Lisbon reel, on a map.”', [['g-link', 'The places, pinned', 'maps.google.com/…'], ['g-link', 'Where they stayed', 'booking link'], ['g-video', 'The full travel video', 'youtube.com/…']]],
    ['“The workout, written down, with sets and reps when the coach says or shows them.”', [['g-link', 'The routine, step by step', 'written out'], ['g-book', 'The book the coach quoted', 'amazon.com/…'], ['g-link', 'The study behind it', 'journal link']]],
    ['“The case the explainer was about, and the lecture behind it.”', [['g-link', 'The judgment or act', 'official source'], ['g-book', 'The textbook chapter', 'amazon.com/…'], ['g-video', 'The lecture', 'youtube.com/…']]],
    ['“The Behance project behind the moodboard.”', [['g-palette', 'The original project', 'behance.net/…'], ['g-palette', 'The colours, as hex codes', '#2B5BE6 #F5C84C'], ['g-link', 'The typeface', 'foundry site']]],
    ['“The app or repo from that tech reel, without hunting for it.”', [['g-link', 'The tool or repo', 'github.com/…'], ['g-video', 'The full talk', 'youtube.com/…'], ['g-mail', 'The newsletter issue', 'substack.com/…']]],
    ['“The creator\'s code and their own link, so they still get credit.”', [['g-tag', 'Linen shirt, code SAVE15', "creator's link"], ['g-tag', 'Desk lamp', "from the creator's bio"], ['g-tag', 'Sunscreen, 20% off', "creator's link"]]],
  ];
  // Where each person's save came from: [platform mark, what it was].
  const SRC = [['ig', 'Instagram reel'], ['ig', 'Instagram reel'], ['ig', 'Instagram carousel'], ['ig', 'Instagram reel'], ['rd', 'Reddit post'], ['x', 'X post'], ['x', 'X thread'], ['ig', 'Instagram reel']];
  const pq = $('#pq'), pcards = $('#pcards'), psrc = $('#psrc'), tabs = $$('.people button');
  function person(i) {
    tabs.forEach((b, k) => b.setAttribute('aria-selected', k === i));
    pq.textContent = PEOPLE[i][0];
    const [mark, what] = SRC[i] || SRC[0];
    psrc.querySelector('use').setAttribute('href', `#i-${mark}`);
    psrc.querySelector('b').textContent = what;
    pcards.replaceChildren(...PEOPLE[i][1].map(([g, b, s]) => {
      const d = document.createElement('div'); d.className = 'lk';
      const gl = document.createElement('span'); gl.className = `g ${g}`; gl.setAttribute('aria-hidden', 'true');
      const bb = document.createElement('b'); bb.textContent = b;
      const sm = document.createElement('small'); sm.textContent = s;
      const ar = document.createElement('i'); ar.textContent = '↗'; ar.setAttribute('aria-hidden', 'true');
      d.append(gl, bb, sm, ar); return d;
    }));
  }
  tabs.forEach((b, i) => b.addEventListener('click', () => person(i)));
  $('.people').addEventListener('keydown', e => {
    const i = tabs.findIndex(b => b.getAttribute('aria-selected') === 'true');
    const n = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? i - 1 : null;
    if (n == null) return; e.preventDefault(); const k = (n + tabs.length) % tabs.length; person(k); tabs[k].focus();
  });
  person(0);

  // 9. AI choice.
  const seg = $$('.seg button');
  seg.forEach(b => b.addEventListener('click', () => {
    seg.forEach(x => x.setAttribute('aria-selected', x === b));
    $$('.aipanel').forEach(p => { p.hidden = p.dataset.ai !== b.dataset.ai; });
  }));

  // Copy buttons: promo code and install command.
  const toast = $('#toast'); let tt;
  const say = t => { toast.textContent = t; toast.hidden = false; clearTimeout(tt); tt = setTimeout(() => { toast.hidden = true; }, 1800); };
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-copy], [data-copy-from]'); if (!b) return;
    const text = b.dataset.copy || document.getElementById(b.dataset.copyFrom)?.textContent || '';
    navigator.clipboard?.writeText(text).then(() => say(b.dataset.copy ? `Copied ${text}` : 'Copied. Paste it into Terminal.'), () => say(text));
  });
})();

// Install: Mac or Windows. Windows visitors see the Windows line first.
(() => {
  const tabs = document.querySelectorAll('[data-os]');
  if (!tabs.length) return;
  const show = os => {
    tabs.forEach(t => t.setAttribute('aria-selected', String(t.dataset.os === os)));
    document.querySelectorAll('[data-os-cmd]').forEach(el => { el.hidden = el.dataset.osCmd !== os; });
  };
  tabs.forEach(t => t.addEventListener('click', () => show(t.dataset.os)));
  if (/Windows/i.test(navigator.userAgent)) show('win');
})();
