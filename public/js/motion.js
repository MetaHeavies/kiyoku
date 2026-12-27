// Motion profiles. `current` is kiyoku's own tuning; `atlas` is a prototype
// of Atlas 1.6.1's open/close choreography (defaults read from its debug
// panel): one item spring shared by the flight and the neighbour scatter, each
// fitted to a fixed duration, with neighbours pushed clear and faded out.
// Switch with ?motion=atlas or ?motion=current; the choice is remembered.
// Exposes window.Motion. Values on Motion.atlas can be tuned live from the
// console; they are read at the start of each open/close.
(function () {
  'use strict';

  const KEY = 'image-cat:motion';
  const PROFILES = ['current', 'atlas'];

  function readProfile() {
    const asked = new URLSearchParams(location.search).get('motion');
    if (PROFILES.includes(asked)) {
      try { localStorage.setItem(KEY, asked); } catch { /* storage blocked */ }
      return asked;
    }
    try {
      const stored = localStorage.getItem(KEY);
      if (PROFILES.includes(stored)) return stored;
    } catch { /* storage blocked */ }
    return 'current';
  }

  const atlas = {
    // Atlas's item spring is mass 1.89 / stiffness 200.67 / damping 31.86
    // (damping ratio 0.82). anime clamps mass to >= 1, so it is expressed per
    // unit mass; the shape is identical and fitSpring sets the tempo.
    itemSpring: { stiffness: 200.67 / 1.89, damping: 31.86 / 1.89 },
    openDuration: 500,
    closeDuration: 500,
    scatterDuration: 500,
    // Push is the displacement of a touching neighbour, decaying as
    // exp(-distance / falloff). Both are defined at a 156px reference tile and
    // scale with the real tile width, so a dense grid scatters proportionally
    // less. Past densityThreshold on-screen tiles the push weakens by
    // threshold / count; tiles that would move under a pixel only fade.
    scatterPush: 800,
    scatterFalloff: 1000,
    referenceTile: 156,
    densityThreshold: 80,
  };

  // Rescale a spring so it comes to rest in `settle` ms without changing its
  // damping ratio: frequency scales by s, so stiffness by s² and damping by s.
  // "Rest" is the last moment it is more than 0.1% from its target. anime's
  // own settlingDuration uses a stricter threshold plus a rest-check tail, so
  // fitting to it would end the visible motion well before `settle`.
  const REST = 0.001;
  function fitSpring({ stiffness, damping }, settle, velocity = 0) {
    const base = anime.spring({ stiffness, damping });
    let moving = 0;
    for (let t = 0; t <= base.solverDuration; t += 1 / 240) {
      if (Math.abs(1 - base.solve(t)) > REST) moving = t;
    }
    const s = Math.max(1, moving * 1000) / settle;
    return anime.spring({ stiffness: stiffness * s * s, damping: damping * s, velocity });
  }

  window.Motion = { profile: readProfile(), atlas, fitSpring };
})();
