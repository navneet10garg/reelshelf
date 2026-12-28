// Visit and click counts for the public website, sent to GoatCounter (no cookies, no personal data).
// Off when: no site code is set, the page runs inside the app (/welcome), on localhost, or the browser
// asks not to be tracked (Do Not Track or Global Privacy Control).
(() => {
  const url = document.querySelector('meta[name="stats"]')?.content || '';
  const host = location.hostname;
  if (!/^https:\/\/[a-z0-9-]+\.goatcounter\.com\/count$/.test(url)) return;
  if (document.documentElement.dataset.mode === 'app' || location.protocol === 'file:') return;
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost') || host.endsWith('.test')) return;
  if (navigator.doNotTrack === '1' || window.doNotTrack === '1' || navigator.globalPrivacyControl) return;

  const send = (p, event, title) => {
    const q = new URLSearchParams({
      p, t: title || document.title, e: event ? 'true' : 'false',
      r: event ? '' : document.referrer, s: String(screen.width),
      q: location.search, // carries ?ref= and utm_source / utm_campaign, so each post's link is counted
      rnd: Math.random().toString(36).slice(2, 7),
    });
    if (navigator.webdriver) q.set('b', '153');
    const u = `${url}?${q}`;
    if (!navigator.sendBeacon?.(u)) { const i = new Image(); i.src = u; }
  };

  send(location.pathname || '/');
  // Clicks worth counting carry data-stat="name" (install copy, GitHub buttons). Names never start with "/".
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-stat]');
    if (el) send(el.dataset.stat, true, el.dataset.stat);
  }, true);
})();
