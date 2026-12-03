// Scroll reveal (Shawn, 2026-12-03): each section of the page fades in and rises 16 px over 700 ms as it comes into
// view, once per visit to a tab. A section is one block: the statement, the about section, the album wall, the reviews,
// the closing card; on Rates the "every package includes" band and each package card reveal on their own. The opening
// photograph (#intro) is left alone. Pages without JS, and reduced motion, show everything at once.
//
// Also here: the cursor spotlight on the "every package includes" band (.inc): a soft Honey light under the pointer,
// mouse and trackpad only (the light itself is drawn in site.css).
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

if (!reduce) {
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add('rv-in'); io.unobserve(e.target); }
  }, { rootMargin: '0px 0px -8% 0px' });

  const targets = () => {
    const top = [...document.querySelectorAll('main > section, #content > section')];
    return top.flatMap((s) => s.classList.contains('investment') ? [...s.querySelectorAll(':scope > .inc, :scope > .pkg')] : [s]);
  };
  const scan = () => {
    io.disconnect();
    for (const el of targets()) { el.classList.remove('rv-in'); el.classList.add('rv'); io.observe(el); }
  };
  // site.js redraws #content on every route: scan again whenever it does
  if (document.readyState === 'complete') requestAnimationFrame(scan); else addEventListener('load', () => requestAnimationFrame(scan));
  new MutationObserver(() => requestAnimationFrame(scan)).observe(document.getElementById('content'), { childList: true });
}

if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
  let lit = null;
  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const band = e.target.closest?.('.inc');
    if (lit && lit !== band) { lit.classList.remove('lit'); lit = null; }
    if (!band) return;
    const r = band.getBoundingClientRect();
    band.style.setProperty('--sx', `${e.clientX - r.left}px`);
    band.style.setProperty('--sy', `${e.clientY - r.top}px`);
    if (!lit) { band.classList.add('lit'); lit = band; }
  }, { passive: true });
  document.addEventListener('pointerleave', () => { lit?.classList.remove('lit'); lit = null; });
}
