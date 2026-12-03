// The magnetic Enquire buttons, after Framer's Magnetic Button (framer.com/marketplace/components/magnetic-button):
// as the pointer comes near, the button leans towards it on a spring, its label a little further than the pill, with a
// slight 3D tilt and a soft terracotta glow round the pill (base.css); pressed, it gives a little; when the pointer leaves it settles back. Only the Enquire pills in the page
// (`a.pill[href="#/enquire"]`); the bar's Enquire is a tab and stays still. Mouse and trackpad only: touch screens,
// keyboards and reduced motion see the plain pill. The pills are redrawn with each tab, so they are found on every move.
const SEL = 'a.pill[href="#/enquire"]';
const REACH = 40;      // px around the pill where the pull starts
const PULL = 0.3;      // the pill moves this share of the pointer's distance from its centre
const LABEL = 0.05;    // the label moves this much further again
const TILT = 5;        // deg at the pill's edge
const PRESS = 0.97;    // scale while pressed
const K = 150, C = 18; // spring stiffness and damping (mass 1): calm, settles without a bounce you notice

if (matchMedia('(hover: hover) and (pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const state = new Map(); // element -> { v: current values, t: targets, s: velocities }
  const keys = ['x', 'y', 'lx', 'ly', 'rx', 'ry', 'k'];
  const rest = () => ({ x: 0, y: 0, lx: 0, ly: 0, rx: 0, ry: 0, k: 1 });
  let raf = 0, last = 0;

  const prep = (el) => {
    let st = state.get(el);
    if (st) return st;
    if (!el.querySelector('.magnet-label')) {
      const span = document.createElement('span');
      span.className = 'magnet-label';
      span.append(...el.childNodes);
      el.append(span);
    }
    el.classList.add('magnet');
    st = { v: rest(), t: rest(), s: Object.fromEntries(keys.map((k) => [k, 0])), down: false };
    state.set(el, st);
    return st;
  };

  const aim = (px, py) => {
    for (const el of document.querySelectorAll(SEL)) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2, dx = px - cx, dy = py - cy;
      const near = Math.abs(dx) < r.width / 2 + REACH && Math.abs(dy) < r.height / 2 + REACH;
      const st = near ? prep(el) : state.get(el);
      if (!st) continue;
      const t = near
        ? { x: dx * PULL, y: dy * PULL, lx: dx * LABEL, ly: dy * LABEL,
            rx: -TILT * Math.max(-1, Math.min(1, dy / (r.height / 2 + REACH))),
            ry: TILT * Math.max(-1, Math.min(1, dx / (r.width / 2 + REACH))), k: st.down ? PRESS : 1 }
        : rest();
      st.t = t;
    }
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); }
  };

  const step = (now) => {
    const dt = Math.min(0.032, (now - last) / 1000); last = now;
    let moving = false;
    for (const [el, st] of state) {
      if (!el.isConnected) { state.delete(el); continue; }
      for (const k of keys) {
        const a = -K * (st.v[k] - st.t[k]) - C * st.s[k];
        st.s[k] += a * dt; st.v[k] += st.s[k] * dt;
        if (Math.abs(st.s[k]) > 0.001 || Math.abs(st.v[k] - st.t[k]) > 0.01) moving = true;
      }
      const v = st.v;
      el.style.transform = `perspective(400px) translate3d(${v.x.toFixed(2)}px, ${v.y.toFixed(2)}px, 0) rotateX(${v.rx.toFixed(2)}deg) rotateY(${v.ry.toFixed(2)}deg) scale(${v.k.toFixed(4)})`;
      el.firstElementChild.style.transform = `translate3d(${v.lx.toFixed(2)}px, ${v.ly.toFixed(2)}px, 0)`;
    }
    raf = moving ? requestAnimationFrame(step) : 0;
  };

  let px = -1e4, py = -1e4;
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { px = e.clientX; py = e.clientY; aim(px, py); } }, { passive: true });
  addEventListener('scroll', () => aim(px, py), { passive: true, capture: true });
  document.addEventListener('pointerleave', () => { px = py = -1e4; aim(px, py); });
  addEventListener('pointerdown', (e) => { const el = e.target.closest?.(SEL); if (el) { prep(el).down = true; aim(px, py); } });
  addEventListener('pointerup', () => { for (const st of state.values()) st.down = false; aim(px, py); });
}
