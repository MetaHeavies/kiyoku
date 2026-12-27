// Page-level smooth scrolling via Lenis. Purely an enhancement: without JS
// (or with reduced motion) the page scrolls natively. Nested scroll areas
// (review panel, detail sidebar, sign-off dialog) opt out with
// data-lenis-prevent in the markup so their wheel events stay local.
(function () {
  'use strict';

  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  window.AppScroll = {
    lenis: null,
    // At once: for when the images below are other ones.
    toTop() { if (this.lenis) this.lenis.scrollTo(0, { immediate: true }); else scrollTo(0, 0); },
  };
  function update() {
    window.AppScroll.lenis?.destroy();
    window.AppScroll.lenis = !preference.matches && typeof Lenis !== 'undefined'
      ? new Lenis({ autoRaf: true, anchors: true }) : null;
    if (document.querySelector('dialog[open]')) window.AppScroll.lenis?.stop();
  }
  // An open window locks the page, which hides its scroll bar. The room the bar
  // took is measured first and kept, so nothing behind the window moves.
  document.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open' || !event.target.matches('dialog') || document.querySelector('dialog[open]')) return;
    const root = document.documentElement;
    root.style.setProperty('--scrollbar', `${innerWidth - root.clientWidth}px`);
  }, true);

  preference.addEventListener('change', update);
  update();
})();
