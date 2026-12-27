import assert from 'node:assert/strict';

const focused = (page) => page.evaluate(() => document.activeElement.id);
const overlayOpen = (page) => page.locator('#detail-overlay').evaluate((el) => el.open);
const imageBox = (page) => page.locator('.detail').evaluate((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
const settled = (page) => page.waitForFunction(() => document.querySelector('#detail-drawer').getAnimations().length === 0);

// Details slides over the image and never moves it.
export async function checkDrawer(page) {
  await page.evaluate(() => Detail.open(App.visibleIds()[0], { immediate: true }));
  const before = await imageBox(page);
  assert.ok(await page.locator('#detail-drawer').evaluate((el) => el.inert), 'a closed drawer is inert');
  assert.ok(await page.locator('#detail-info-toggle').isVisible(), 'Details shows without hovering');

  await page.locator('#detail-info-toggle').click();
  assert.equal(await focused(page), 'detail-drawer-close');
  await settled(page);
  assert.deepEqual(await imageBox(page), before, 'opening Details leaves the image where it was');
  const drawer = await page.locator('#detail-drawer').boundingBox();
  assert.equal(Math.round(drawer.x + drawer.width), 1280);
  assert.equal(Math.round(drawer.height), 900);

  // Arrows change the image and update the open drawer.
  const name = await page.locator('#detail-name').textContent();
  await page.keyboard.press('ArrowRight');
  assert.notEqual(await page.locator('#detail-name').textContent(), name);
  assert.equal(await page.locator('#detail-info-toggle').getAttribute('aria-expanded'), 'true');

  // Escape: the drawer, then the image. The page is usable again afterwards.
  await page.keyboard.press('Escape');
  assert.ok(await overlayOpen(page), 'the first Escape only closes the drawer');
  assert.equal(await focused(page), 'detail-info-toggle');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#detail-overlay').open);
  assert.ok(await page.locator('#detail-overlay').evaluate((el) => el.hidden), 'the second Escape closes fully');
  assert.equal(await page.evaluate(() => window.AppScroll?.lenis?.isStopped ?? false), false, 'the page scrolls again');

  // Asked for, the drawer is open from the start. Outside closes everything.
  await page.evaluate(() => Detail.open(App.visibleIds()[0], { immediate: true, info: true }));
  assert.equal(await page.locator('#detail-info-toggle').getAttribute('aria-expanded'), 'true');
  await page.mouse.click(4, 450);
  await page.waitForFunction(() => !document.querySelector('#detail-overlay').open);
  const heavy = await page.locator('#detail-drawer').evaluate((el) => [el, ...el.querySelectorAll('*')].filter((n) => Number(getComputedStyle(n).fontWeight) > 500).map((n) => n.id || n.className || n.tagName));
  assert.deepEqual(heavy, [], 'nothing in the drawer is heavier than 500');

  // Reduced motion: it fades in place, with no slide.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => Detail.open(App.visibleIds()[0], { immediate: true }));
  await page.locator('#detail-info-toggle').click();
  assert.deepEqual(await page.locator('#detail-drawer').evaluate((el) => el.getAnimations().map((run) => run.transitionProperty).filter((name) => !['opacity', 'visibility'].includes(name))), []);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#detail-overlay').open);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
}

// Gives the first two images known attributes, runs the check, and puts the
// originals back.
export async function withAttributes(page, lists, run) {
  const ids = await page.evaluate((n) => App.state.images.slice(0, n).map((image) => image.id), lists.length);
  const before = await page.evaluate((all) => all.map((id) => App.attributesOf(id)), ids);
  const write = (values) => page.evaluate(async ([all, next]) => {
    for (const [i, id] of all.entries()) await Api.post(`/api/images/${id}/labels`, { labels: next[i] });
    await App.refresh();
  }, [ids, values]);
  await write(lists);
  try { await run(ids); } finally { await write(before); }
}

export async function checkWords(page) {
  await withAttributes(page, [['mockup', 'laptop'], ['screenshot', 'macbook pro']], async (ids) => {
    const box = page.locator('#search-input');
    const shows = (want) => page.waitForFunction((list) => App.visibleIds().sort().join() === list, [...want].sort().join());
    // A general word finds specific ones, and stays in the box as typed.
    await box.fill('computer '); await shows(ids);
    assert.equal(await box.inputValue(), 'computer ');
    assert.equal(await page.locator('#search-tokens button').count(), 0, 'typing makes no chips');
    // More words narrow it.
    await box.fill('computer mockup'); await shows([ids[0]]);
    assert.ok(await page.locator('#search-note').isHidden());
    // Nothing has every word: the closest show, and it says so.
    await box.fill('computer mockup zebra'); await page.locator('#search-note').waitFor();
    await shows([ids[0]]);
    assert.equal(await page.locator('#search-note').textContent(), 'No image matches every word. These are the closest.');
    // Field names and the folders above the ones added are not words to find.
    for (const word of ['extractor', 'private', 'zebra']) {
      await box.fill(word); await page.waitForFunction((text) => document.querySelector('#results-end-title').textContent === `Nothing matches “${text}”`, word);
      await shows([]);
    }
    assert.ok(await page.locator('#search-note').isHidden());
    await box.fill(''); await page.waitForFunction(() => App.visibleIds().length === App.state.images.length);
    assert.ok(await page.locator('#results-end').isHidden()); assert.ok(await page.locator('#search-count').isHidden());
  });
}

export async function checkFilters(page) {
  const menu = page.locator('#filters-menu'), open = page.locator('#filters-toggle'), box = page.locator('#search-input');
  const showing = (n) => page.waitForFunction((want) => App.visibleIds().length === want, n);
  assert.ok(await page.locator('#topbar').evaluate((el) => el.getBoundingClientRect().height < 60), 'the bar is one line');

  await withAttributes(page, [['mockup', 'laptop'], ['screenshot', 'laptop']], async ([mockup]) => {
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('/');
    assert.equal(await focused(page), 'search-input');
    await page.keyboard.type('mockup'); await showing(1);
    assert.ok(await menu.isHidden(), 'typing opens nothing');
    assert.equal(await page.locator('#search-count').textContent(), '1 image');

    // Colour counts follow what is typed, and a colour narrows it further.
    await open.click(); await menu.waitFor();
    const { colours, own } = await page.evaluate((id) => ({ colours: document.querySelectorAll('#colour-swatches [data-family]:not([aria-label$=", 0 images"])').length, own: App.coloursOf(id).length }), mockup);
    assert.equal(colours, own);
    // Every colour keeps its place in one row of plain squares, named for
    // screen readers and on hover. They look the same and can
    // be chosen whatever the other filters leave.
    const drawn = await page.locator('#colour-swatches [data-family]').evaluateAll((all) => all.map((el) => { const r = el.getBoundingClientRect(); return { text: el.textContent, name: el.getAttribute('aria-label'), title: el.title, top: Math.round(r.top), left: r.left, right: r.right, square: Math.abs(r.width - r.height) < 1 }; }));
    assert.equal(drawn.length, 11); assert.equal(new Set(drawn.map((s) => s.top)).size, 1);
    assert.ok(drawn.every((s) => s.text === '' && s.name && s.title && s.square), JSON.stringify(drawn));
    assert.ok(drawn.every((s, i) => !i || Math.abs(s.left - drawn[i - 1].right) < 0.5), 'no gaps');
    assert.deepEqual(await page.locator('#colour-swatches [data-family]').evaluateAll((all) => [...new Set(all.map((el) => getComputedStyle(el).opacity))]), ['1']);
    const empty = page.locator('#colour-swatches [aria-label$=", 0 images"]').first();
    await empty.click(); await showing(0); assert.equal(await empty.getAttribute('aria-pressed'), 'true'); await empty.click(); await showing(1);
    const swatch = page.locator('#colour-swatches [data-family]:not([aria-label$=", 0 images"])').first();
    await swatch.click(); await showing(1);
    assert.equal(await swatch.getAttribute('aria-pressed'), 'true');
    assert.ok(await menu.isVisible(), 'choosing keeps it open');
    assert.equal(await page.locator('#search-tokens button').count(), 1);
    // In the search box the colour is a tag with its name, and it comes off.
    const name = await swatch.getAttribute('title'), token = page.locator('#search-tokens button');
    assert.ok((await token.boundingBox()).height <= 28, 'a tag is no taller than the box, so the bar does not move');
    assert.equal((await token.textContent()).trim(), name); assert.equal(await token.getAttribute('aria-label'), `Remove ${name}`);
    await token.click(); await page.waitForFunction(() => !document.querySelector('#search-tokens button') && !Search.colours().size);
    if (!await menu.evaluate((el) => el.matches(':popover-open'))) await open.click();
    // The dot shows on hover too.
    // Redrawn just then, a swatch has no style at all, so that is asked again.
    const dot = async (el) => { for (let n = 0; n < 20; n++) { const content = await el.evaluate((node) => getComputedStyle(node, '::after').content); if (content) return content; await page.waitForTimeout(50); } return ''; };
    await page.locator('#metadata-source').hover(); assert.equal(await dot(swatch), 'none');
    await swatch.hover(); assert.equal(await dot(swatch), '""');
    await swatch.click(); await showing(1);
    await swatch.click();

    // File filters become chips; Escape closes and gives focus back.
    await page.locator('#metadata-form [name="format"]').selectOption('png');
    await page.locator('#metadata-form [name="after"]').fill('2099-01-01'); await page.locator('#metadata-form [name="after"]').press('Shift+Tab');
    await showing(0);
    assert.equal(await page.locator('#results-end-title').textContent(), 'Nothing matches “mockup” with these filters');
    await page.keyboard.press('Escape'); assert.ok(await menu.isHidden());
    assert.equal(await focused(page), 'filters-toggle');
    // The tags sit after the words, by the shapes, so choosing filters never moves what is typed; many of them still leave room for it.
    const at = () => page.evaluate(() => { const box = (id) => document.getElementById(id).getBoundingClientRect(), [words, tags, bar, shapes] = ['search-input', 'search-tokens', 'search-query', 'shapes'].map(box); return { start: words.left - bar.left, room: words.width, after: tags.left >= words.right && tags.right <= shapes.left, height: bar.height }; });
    const two = await at(); assert.ok(two.after, JSON.stringify(two));
    await page.locator('#search-tokens').evaluate((list) => { for (let i = 0; i < 9; i++) { const copy = list.lastElementChild.cloneNode(true); copy.dataset.extra = ''; list.append(copy); } });
    const many = await at(); assert.ok(many.after && many.room >= 150 && many.height === two.height && many.start === two.start, JSON.stringify([two, many]));
    // A tag cut short fades, only at the end where there is more.
    const cut = (end, before, after) => page.evaluate((to) => { const list = document.getElementById('search-tokens'); list.scrollLeft = to ? list.scrollWidth : 0; }, end)
      .then(() => page.waitForFunction(([b, a]) => { const list = document.getElementById('search-tokens'); return list.hasAttribute('data-before') === b && list.hasAttribute('data-after') === a; }, [before, after]));
    await cut(true, true, false); await cut(false, false, true);
    await page.locator('#search-tokens [data-extra]').evaluateAll((all) => all.forEach((el) => el.remove()));
    // Each has its own cross, so nothing else is needed to take them off; the name has more room than the cross.
    const chips = await page.locator('#search-tokens button').evaluateAll((all) => all.map((el) => { const c = getComputedStyle(el); return [el.getAttribute('aria-label')?.startsWith('Remove '), parseFloat(c.paddingInlineStart) > parseFloat(c.paddingInlineEnd)]; }));
    assert.deepEqual(chips, [[true, true], [true, true]]);
    await page.getByRole('button', { name: 'Remove After 2099-01-01', exact: true }).click(); await showing(1);
    // Backspace in the empty box takes the last filter off.
    await box.fill(''); await page.waitForFunction(() => App.visibleIds().length > 1);
    // Held down to clear the words, it stops there.
    await box.fill('ab'); await box.focus(); for (let i = 0; i < 6; i++) await page.keyboard.down('Backspace');
    await page.keyboard.up('Backspace'); assert.equal(await box.inputValue(), ''); assert.equal(await page.locator('#search-tokens button').count(), 1);
    await box.press('Backspace'); assert.equal(await page.locator('#search-tokens button').count(), 0);
    // A library refresh leaves a half-typed value alone.
    await open.click(); await page.locator('#metadata-form [name="after"]').pressSequentially('0101'); await page.evaluate(() => App.refresh()); await page.keyboard.type('2099');
    assert.equal(await page.locator('#metadata-form [name="after"]').inputValue(), '2099-01-01');
    await page.locator('#metadata-form [name="after"]').fill(''); await page.keyboard.press('Escape');
  });
  await page.evaluate(() => document.activeElement.blur());
}

// Settings is a panel from the right, in the same language as Filters.
export async function checkSettingsPanel(page) {
  const raised = await page.evaluate(() => getComputedStyle(document.querySelector('#filters-menu')).backgroundColor);
  await page.locator('#settings-open').click(); await page.locator('#settings-dialog[open]').waitFor(); await page.waitForTimeout(400);
  const frame = await page.locator('#settings-dialog').evaluate((el) => { const r = el.getBoundingClientRect(); return { right: innerWidth - r.right, top: r.top, bottom: innerHeight - r.bottom, share: r.width / innerWidth, shade: getComputedStyle(el).backgroundColor }; });
  assert.ok(Math.abs(frame.right) < 1 && Math.abs(frame.top) < 1 && Math.abs(frame.bottom) < 1 && frame.share < 0.5, JSON.stringify(frame));
  assert.equal(frame.shade, raised);
  const sizes = new Set();
  const tabs = await page.locator('#settings-tabs [role="tab"]').evaluateAll((all) => all.map((tab) => tab.id.replace('tab-', '')));
  for (const id of tabs) {
    await page.locator(`#tab-${id}`).click();
    const found = await page.locator('#settings-dialog').evaluate((root) => {
      const seen = [root, ...root.querySelectorAll('*')].filter((el) => el.getClientRects().length && !el.closest('.visually-hidden, svg'));
      const name = (el) => el.id || el.className || el.tagName;
      const words = seen.filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) || el.matches('input:not([type="checkbox"], [type="radio"])'));
      return {
        sizes: [...new Set(words.map((el) => getComputedStyle(el).fontSize))],
        heavy: words.filter((el) => Number(getComputedStyle(el).fontWeight) > 500).map(name),
        strokes: seen.filter((el) => ['Top', 'Right', 'Bottom', 'Left'].some((side) => parseFloat(getComputedStyle(el)[`border${side}Width`]) && getComputedStyle(el)[`border${side}Style`] !== 'none')).map(name),
        bars: seen.filter((el) => { const css = getComputedStyle(el); return (/(auto|scroll)/.test(css.overflowY) && css.scrollbarWidth !== 'none') || (/(auto|scroll)/.test(css.overflowX) && el.scrollWidth > el.clientWidth + 1); }).map(name),
        spill: seen.filter((el) => el.getBoundingClientRect().right > innerWidth + 1).map(name),
        heights: [...new Set(seen.filter((el) => el.matches('.btn, input:not([type="checkbox"], [type="radio"])')).map((el) => Math.round(el.getBoundingClientRect().height)))],
      };
    });
    for (const size of found.sizes) sizes.add(size);
    for (const what of ['heavy', 'strokes', 'bars', 'spill']) assert.deepEqual(found[what], [], `${id}: ${what}`);
    assert.ok(found.heights.length <= 1, `${id} heights ${found.heights}`);
  }
  // Every section heading looks the same, and a price stays on one line.
  const words = await page.evaluate(() => {
    const style = (el) => { const css = getComputedStyle(el); return `${css.fontSize} ${css.fontWeight} ${css.color}`; };
    const usage = document.querySelector('#panel-usage'); let lines = 1;
    if (usage) {
      const cost = document.createElement('tr'); cost.innerHTML = '<td>Dec 23, 3:45 PM</td><td>1,122 (search: “laptop on a stone block”)</td><td>$0.06</td><td>Stopped: Checked 382 of 1122.</td><td></td>';
      const was = usage.hidden; usage.hidden = false; document.querySelector('#usage-runs').append(cost);
      const range = document.createRange(); range.selectNodeContents(cost.cells[2]); lines = range.getClientRects().length; cost.remove(); usage.hidden = was;
    }
    return { heads: [...new Set([...document.querySelectorAll('#settings-dialog :is(h3, legend, caption)')].map(style))], lines };
  });
  assert.equal(words.heads.length, 1, words.heads.join(' | ')); assert.equal(words.lines, 1, 'cost on one line');
  assert.ok(sizes.size <= 3, `text sizes ${[...sizes]}`);
  const rows = await page.evaluate(() => new Set([...document.querySelectorAll('#settings-tabs button')].map((el) => Math.round(el.getBoundingClientRect().top))).size);
  assert.equal(rows, 1);
  await page.locator('#tab-general').click(); await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'tab-library');
  // Pressing the page beside it closes it, as with any menu.
  await page.mouse.click(40, 400); await page.waitForFunction(() => !document.querySelector('#settings-dialog').open);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'settings-open');
  await page.evaluate(() => document.activeElement.blur()); await page.waitForTimeout(300);
}

// Opening a window locks the page behind it. With a scroll bar that takes up
// room, nothing behind may move when it goes.
export async function checkSteadyPage(chromium, url, options) {
  const browser = await chromium.launch({ ...options, ignoreDefaultArgs: ['--hide-scrollbars'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 500 } });
    await page.addInitScript(() => addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = '::-webkit-scrollbar { width: 15px; } body { min-height: 3000px; }'; document.head.append(style); }));
    await page.goto(url); await page.locator('.tile').first().waitFor(); await page.waitForTimeout(400);
    const places = () => page.evaluate(() => ['#settings-open', '#add-toggle', '#filters-toggle', '#grid'].map((id) => { const b = document.querySelector(id).getBoundingClientRect(); return [id, b.left, b.right].join(' '); }));
    assert.equal(await page.evaluate(() => innerWidth - document.documentElement.clientWidth), 15, 'the test page has a real scroll bar');
    const before = await places();
    const sides = () => page.evaluate(() => ['#library-panel', '#detail-drawer'].map((id) => { const b = document.querySelector(id).getBoundingClientRect(); return [b.left, b.right].join(' '); })), panels = await sides();
    await page.locator('#settings-open').click(); await page.waitForTimeout(300); assert.deepEqual(await places(), before, 'Settings moves nothing'); assert.deepEqual(await sides(), panels, 'nor the panels');
    await page.keyboard.press('Escape'); await page.waitForTimeout(300); assert.deepEqual(await places(), before);
    await page.locator('.tile').first().dblclick(); await page.locator('#detail-overlay[open]').waitFor(); await page.waitForTimeout(300); assert.deepEqual(await places(), before, 'nor does an image');
  } finally { await browser.close(); }
}

// The bar reads as one set of controls, and an open menu as part of its button.
export async function checkBarSystem(page) {
  await clearFocus(page); await page.mouse.move(600, 600);
  const parts = await page.evaluate(() => {
    const soft = getComputedStyle(document.querySelector('#scope-toggle .icon')).color, seen = (el) => el.getClientRects().length > 0, bar = document.querySelector('#topbar');
    const controls = [...bar.querySelectorAll('button, select, #search-input')].filter(seen);
    const icons = [...bar.querySelectorAll('svg')].filter(seen);
    return {
      text: [...new Set(controls.map((el) => getComputedStyle(el).fontSize))],
      heights: [...new Set([...controls.filter((el) => !['search-input', 'add-toggle'].includes(el.id)), document.querySelector('#search-query')].map((el) => Math.round(el.getBoundingClientRect().height)))],
      middles: [...new Set(icons.map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }))],
      icons: [...new Set(icons.map((el) => { const r = el.getBoundingClientRect(); return `${r.width}x${r.height} ${el.closest('#add-toggle') ? soft : getComputedStyle(el).color}`; }))],
    };
  });
  // Being in the search shows as a lighter field. No control draws a
  // ring, whichever way it is reached: it changes shade.
  const box = () => page.locator('#search-query').evaluate((el) => { const css = getComputedStyle(el); return [css.backgroundColor, css.outlineStyle, css.boxShadow]; });
  const idle = await box(); await page.locator('#search-input').focus(); const active = await box();
  assert.notEqual(active[0], idle[0], 'the field changes shade');
  assert.equal(await page.locator('#search-input').evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', 'as one piece'); assert.deepEqual(active.slice(1), ['none', 'none']);
  await page.locator('#filters-toggle').click();
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('Tab');
    const ring = await page.evaluate(() => { const css = getComputedStyle(document.activeElement); return { id: document.activeElement.id || document.activeElement.className || document.activeElement.name, tile: Boolean(document.activeElement.closest('.tile, #grid')), out: css.outlineStyle !== 'none' }; });
    assert.ok(ring.tile || !ring.out, `ring on ${ring.id}`);
  }
  await page.evaluate(() => { document.querySelector('#filters-menu').hidePopover(); document.activeElement.blur(); scrollTo(0, 0); });

  // Every other text field answers too, with its own edge or shade, or that of
  // the box it shares with a button.
  const quiet = await page.evaluate(() => [...document.querySelectorAll('input:not([type="checkbox"], [type="radio"], [type="file"], #search-input), textarea')].filter((el) => {
    const copy = el.cloneNode(); copy.removeAttribute('id'); copy.disabled = false; copy.hidden = false;
    const host = document.createElement('div'); host.className = el.parentElement.className; host.append(copy);
    let outer = host; for (let up = el.parentElement.parentElement; up && up !== document.body; up = up.parentElement) { const wrap = document.createElement('div'); wrap.className = up.className; wrap.append(outer); outer = wrap; }
    document.body.append(outer); const css = getComputedStyle(copy), look = () => css.backgroundColor + css.borderColor + getComputedStyle(host).backgroundColor, before = look();
    copy.focus(); const same = document.activeElement === copy && look() === before; outer.remove(); return same;
  }).map((el) => el.id || el.name));
  assert.deepEqual(quiet, [], 'fields that show nothing when focused');

  await page.locator('#add-toggle').click();
  // The plus is a circle, smaller than the bar, with its menu just below it.
  const plus = await page.evaluate(() => { const el = document.querySelector('#add-toggle'), css = getComputedStyle(el), b = el.getBoundingClientRect(), m = document.querySelector('#add-menu').getBoundingClientRect(); return { round: b.width === b.height && [css.borderTopLeftRadius, css.borderBottomLeftRadius].every((v) => v === '50%'), smaller: b.height <= document.querySelector('#search-query').getBoundingClientRect().height - 6, below: m.top - b.bottom }; });
  assert.ok(plus.round && plus.smaller && plus.below > 2 && plus.below < 12, JSON.stringify(plus));
  assert.equal(await page.locator('#add-toggle').innerText(), ''); assert.equal(await page.locator('#add-toggle').getAttribute('aria-label'), 'Add');
  assert.deepEqual((await page.locator('#add-menu').innerText()).split('\n').filter(Boolean), ['Add folder', 'Add images']);
  const chooser = page.waitForEvent('filechooser'); await page.locator('#add-images').press('Enter'); await chooser;
  await page.evaluate(() => { document.querySelector('#add-menu').hidePopover(); document.activeElement.blur(); });

  for (const [what, values] of Object.entries(parts)) assert.equal(values.length, 1, `${what}: ${values.join(' | ')}`);

  for (const [button, menu] of [['#filters-toggle', '#filters-menu']]) {
    await page.locator(button).click(); await page.locator(menu).waitFor(); await page.mouse.move(600, 700);
    const joined = await page.evaluate(([b, m]) => {
      const button = document.querySelector(b), menu = document.querySelector(m), one = button.getBoundingClientRect(), two = menu.getBoundingClientRect();
      return { gap: Math.abs(two.top - one.bottom), edge: Math.min(Math.abs(two.left - one.left), Math.abs(two.right - one.right)), same: getComputedStyle(button).backgroundColor === getComputedStyle(menu).backgroundColor, box: Math.abs(two.right - document.querySelector('#search-query').getBoundingClientRect().right), strokes: [menu, ...menu.querySelectorAll('input, select, fieldset')].filter((el) => getComputedStyle(el).borderTopWidth !== '0px').length };
    }, [button, menu]);
    assert.ok(joined.gap < 0.6 && joined.edge < 0.6 && joined.same && !joined.strokes, `${menu} ${JSON.stringify(joined)}`);
    if (menu === '#filters-menu') {
      assert.ok(joined.box < 0.6, 'Filters lines up with the end of the search box');
      // Every arrow and calendar sits in one column under the last.
      const inset = await page.evaluate(() => [...document.querySelectorAll('#metadata-form .field__icon')].map((el) => Math.round(el.closest('.field__box').getBoundingClientRect().right - el.getBoundingClientRect().right)));
      assert.ok(inset.length >= 2 && new Set(inset).size === 1, inset.join());
    }
    await page.keyboard.press('Escape'); await page.locator(menu).waitFor({ state: 'hidden' });
    assert.equal(await page.locator(button).getAttribute('data-open'), null);
  }
  const shape = page.locator('#shapes button').first(), fill = () => shape.evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.mouse.move(600, 700); const rest = await fill(); await shape.hover(); assert.notEqual(await fill(), rest, 'shapes answer the pointer');

  // Sizes are three plain choices, by the longest side. The app refreshes its
  // list by itself, so the edge cases are set and read in one go.
  await page.locator('#filters-toggle').click();
  const size = (name) => page.locator('#metadata-form').getByRole('radio', { name, exact: true });
  const edges = await page.evaluate(() => {
    const [a, b, c, d] = App.state.images;
    Object.assign(a, { width: 10, height: 1499 }); Object.assign(b, { width: 10, height: 1500 }); Object.assign(c, { width: 2999, height: 10 }); Object.assign(d, { width: 3000, height: 10 });
    const pick = (value) => { document.querySelector(`#metadata-form [name="size"][value="${value}"]`).click(); return [a, b, c, d].map((image) => Number(App.visibleIds().includes(image.id))).join(''); };
    return ['small', 'medium', 'large', ''].map(pick);
  });
  assert.deepEqual(edges, ['1000', '0110', '0001', '1111']);
  await size('Small').check();
  assert.ok(await page.getByRole('button', { name: 'Remove Small', exact: true }).isVisible());
  await size('Any size').check(); assert.equal(await page.getByRole('button', { name: /^Remove/ }).count(), 0);
  await page.keyboard.press('Escape'); await page.evaluate(() => App.refresh()); await clearFocus(page);
}

// Shape and sort sit in the search box itself.
export async function checkSearchTools(page) {
  const box = page.locator('#search-input'), sort = page.locator('#sort-by'), shape = (name) => page.locator('#shapes').getByRole('button', { name, exact: true });
  const visible = () => page.evaluate(() => App.visibleIds());
  const all = (await visible()).length;
  for (const name of ['Landscape', 'Portrait', 'Square']) {
    const want = await page.evaluate((n) => App.state.images.filter(({ width: w, height: h }) => (w === h ? 'Square' : w > h ? 'Landscape' : 'Portrait') === n).length, name);
    await shape(name).click(); await page.waitForFunction((n) => App.visibleIds().length === n, want);
    assert.equal(await page.locator('#shapes [aria-pressed="true"]').count(), 1, 'one shape at a time');
    assert.equal(await page.locator('#search-tokens button').count(), 0, 'the button shows it, so there is no tag');
  }
  // Another filter leaves the shape alone; pressing it again takes it off.
  await page.locator('#filters-toggle').click(); await page.locator('#metadata-form [name="format"]').selectOption('png'); await page.keyboard.press('Escape');
  assert.equal(await shape('Square').getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: 'Remove PNG', exact: true }).click();
  await shape('Square').click(); await page.waitForFunction((n) => App.visibleIds().length === n, all);

  // Without a search, the chosen order stands. Words bring relevance first.
  const names = () => page.evaluate(() => App.visibleIds().map((id) => App.state.images.find((image) => image.id === id).originalName));
  assert.equal(await sort.locator('option[value="match"]').count(), 0);
  await sort.selectOption('largest');
  const [last] = (await visible()).slice(-1);
  // Saved, not just set in the page: a refresh from an earlier step may land here.
  const label = (labels) => page.evaluate(async ([id, next]) => { const was = App.attributesOf(id); await Api.post(`/api/images/${id}/labels`, { labels: next }); await App.refresh(); return was; }, [last, labels]);
  const was = await label(['image']);
  await box.fill('image'); await page.waitForFunction(() => document.querySelector('#sort-by').value === 'match');
  assert.equal(await sort.locator('option:checked').textContent(), 'Relevance'); assert.equal((await visible())[0], last, 'a tag is the best match');
  await sort.selectOption('name'); assert.deepEqual(await names(), [...await names()].sort((a, b) => a.localeCompare(b)), 'another order is kept to');
  await sort.focus(); await sort.dispatchEvent('click');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'sort-by', 'the box does not take the focus');
  await box.fill(''); await page.waitForFunction(() => document.querySelector('#sort-by').value === 'largest');
  assert.equal(await page.evaluate(() => localStorage.getItem('sort')), 'largest', 'it was for that search only');
  await label(was); await page.evaluate(() => document.activeElement.blur());
}

// A menu is beside its button in the first frame it is painted. The browser may
// deliver the toggle event later than that, so hold the event back.
export async function checkMenuPlacement(page) {
  const gap = await page.evaluate(async () => {
    const button = document.querySelector('#add-toggle'), menu = document.querySelector('#add-menu');
    const hold = (event) => event.stopImmediatePropagation();
    addEventListener('toggle', hold, true);
    button.click();
    await new Promise(requestAnimationFrame);
    const m = menu.getBoundingClientRect(), b = button.getBoundingClientRect();
    const distance = Math.min(Math.abs(m.right - b.right), Math.abs(m.left - b.left));
    menu.hidePopover();
    await new Promise((resolve) => setTimeout(resolve, 50));
    removeEventListener('toggle', hold, true);
    return distance;
  });
  assert.ok(gap < 2, `the menu opened ${gap}px from its button`);
}

export async function checkTileMenu(page) {
  const button = page.locator('#tile-menu-button'), card = page.locator('#tile-menu');
  const [first, second] = await page.evaluate(() => App.visibleIds());
  const tile = (id) => page.locator(`.tile[data-id="${id}"]`);
  const act = (name) => card.locator(`[data-action="${name}"]`).click();
  await page.mouse.move(2, 2);
  await page.evaluate(() => document.activeElement.blur());

  // Pointing at an image shows it at once, at the top right.
  await tile(first).hover();
  assert.ok(await button.isVisible(), 'at once'); assert.equal(await button.evaluate((el) => getComputedStyle(el).opacity), '1', 'with no fade');
  const [b, t] = [await button.boundingBox(), await tile(first).boundingBox()];
  assert.ok(b.x > t.x + t.width / 2 && b.x + b.width <= t.x + t.width && b.y >= t.y && b.y < t.y + 40);

  // The card says what the image is, and survives a library refresh.
  await button.click();
  assert.ok(await card.isVisible());
  assert.equal(await page.locator('#tile-menu-name').textContent(), await page.evaluate((id) => App.state.images.find((i) => i.id === id).originalName, first));
  assert.match(await page.locator('#tile-menu-facts').textContent(), /\d+ × \d+ · /);
  assert.equal(await page.locator('#tile-menu-folder').textContent(), 'In source');
  await page.evaluate(() => App.refresh());
  assert.ok(await card.isVisible());

  // Mark and undo.
  await act('mark');
  await page.waitForFunction((id) => App.state.images.find((i) => i.id === id).marked, first);
  await page.locator('.toast[data-front="true"] .toast__action').click();
  await page.waitForFunction((id) => !App.state.images.find((i) => i.id === id).marked, first);

  // Details selects the image and shows its panel; Open opens it.
  await tile(second).hover(); await button.waitFor({ state: 'visible' }); await button.click(); await act('details');
  assert.equal(await tile(second).getAttribute('aria-current'), 'true'); assert.equal(await page.locator('#detail-drawer').evaluate((el) => el.inert), false); assert.equal(await overlayOpen(page), false);
  await page.mouse.move(2, 2); await tile(second).hover(); await button.waitFor({ state: 'visible' }); await button.click(); await act('open');
  await page.waitForFunction(() => document.querySelector('#detail-overlay').open);
  await page.waitForTimeout(700); await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#detail-overlay').open);

  // Keyboard: at once, as the next Tab stop, and Escape comes back to it.
  await page.mouse.move(2, 2);
  const at = first;
  await tile(at).focus(); // the last input was a key, so focus shows
  assert.ok(await button.isVisible());
  await page.keyboard.press('Tab');
  assert.equal(await focused(page), 'tile-menu-button');
  assert.equal(await button.evaluate((el) => el.previousElementSibling.dataset.id), at);
  await page.keyboard.press('Enter'); assert.ok(await card.isVisible());
  await page.keyboard.press('Escape'); assert.equal(await focused(page), 'tile-menu-button');

  // Select turns the mode on with this image chosen, and the button goes.
  await page.keyboard.press('Enter'); await act('select');
  assert.deepEqual(await page.evaluate(() => [Select.active, ...Select.ids()]), [true, at]);
  assert.ok(await button.isHidden());
  await page.keyboard.press('Escape');

  // Scrolling hides it; stopping with the pointer still brings it back for
  // whichever image is now underneath.
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.waitForTimeout(400);
  await page.mouse.move(640, 250); await button.waitFor({ state: 'visible' });
  await page.mouse.wheel(0, 160);
  await button.waitFor({ state: 'hidden' });
  await button.waitFor({ state: 'visible' });
  assert.equal(await button.evaluate((el) => el.previousElementSibling.dataset.id), await page.evaluate(() => document.elementFromPoint(640, 250).closest('.tile')?.dataset.id));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => { window.AppScroll?.lenis?.scrollTo(0, { immediate: true }); scrollTo(0, 0); });
  await page.waitForTimeout(400);

  // If the image leaves the grid, the card goes with it.
  await tile(first).hover(); await button.waitFor({ state: 'visible' }); await button.click();
  await page.evaluate((id) => Grid.setVisible(App.visibleIds().filter((other) => other !== id)), first);
  await card.waitFor({ state: 'hidden' }); assert.ok(await button.isHidden());
  await page.evaluate(() => Grid.setVisible(App.visibleIds()));
}

const clearFocus = async (page) => { await page.mouse.move(2, 2); await page.evaluate(() => document.activeElement.blur()); };

export async function checkPlurals(page) {
  await withAttributes(page, [['mockup', 'laptop'], ['portrait', 'woman']], async ([laptop, woman]) => {
    const first = (word, id) => page.locator('#search-input').fill(word)
      .then(() => page.waitForFunction((want) => App.visibleIds()[0] === want && App.visibleIds().length === 1, id));
    await first('computers', laptop);
    await first('laptops', laptop);
    await first('women', woman);
    await page.locator('#search-input').fill('');
    await page.waitForFunction(() => App.visibleIds().length === App.state.images.length);
  });
  await clearFocus(page);
}

// A refresh redraws the colours. Whoever is on one by keyboard stays there.
export async function checkFiltersRefresh(page) {
  await clearFocus(page);
  await page.locator('#filters-toggle').click();
  const before = await page.evaluate(() => { const chip = document.querySelector('#colour-swatches [data-family]'); chip.focus(); return chip.dataset.family; });
  await page.evaluate(() => App.refresh()); await page.waitForTimeout(50);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.family), before);
  assert.ok(await page.locator('#filters-menu').isVisible());
  await page.keyboard.press('Escape'); await clearFocus(page);
}

// The count in the search box is read, not decoration: AA in both themes.
export async function checkCountContrast(page) {
  await page.locator('#search-input').fill('image'); await page.locator('#search-count').waitFor();
  const ratios = await page.evaluate(() => {
    const root = document.documentElement, theme = root.getAttribute('data-theme');
    const rgb = (value) => value.match(/[\d.]+/g).slice(0, 3).map(Number);
    const light = (c) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const chip = document.querySelector('#search-query'), count = document.querySelector('#search-count');
    chip.style.transition = 'none';
    const out = ['light', 'dark'].map((name) => {
      root.setAttribute('data-theme', name);
      const back = rgb(getComputedStyle(chip).backgroundColor), style = getComputedStyle(count);
      const text = rgb(style.color).map((v, i) => v * style.opacity + back[i] * (1 - style.opacity));
      const [a, b] = [light(text), light(back)].sort((x, y) => y - x);
      return (a + 0.05) / (b + 0.05);
    });
    chip.style.transition = '';
    if (theme === null) root.removeAttribute('data-theme'); else root.setAttribute('data-theme', theme);
    return out;
  });
  await page.locator('#search-input').fill('');
  assert.ok(ratios.every((ratio) => ratio >= 4.5), `count contrast ${ratios.map((r) => r.toFixed(2))}`);
  await clearFocus(page);
}

async function openCard(page, id) {
  await page.locator(`.tile[data-id="${id}"]`).hover();
  await page.locator('#tile-menu-button').waitFor({ state: 'visible' });
  await page.locator('#tile-menu-button').click();
  await page.locator('#tile-menu').waitFor();
}

export async function checkCardPicker(page) {
  await clearFocus(page);
  const id = await page.evaluate(() => App.visibleIds().at(-1));
  await openCard(page, id);
  const from = await page.locator('#tile-menu-button').boundingBox();
  await page.locator('#tile-menu [data-action="collect"]').click();
  const picker = page.locator('#collect-title').locator('xpath=ancestor::*[@popover]');
  await picker.waitFor();
  await page.waitForTimeout(50);
  const box = await picker.boundingBox();
  const gapX = Math.max(box.x - (from.x + from.width), from.x - (box.x + box.width), 0);
  const gapY = Math.max(box.y - (from.y + from.height), from.y - (box.y + box.height), 0);
  assert.ok(gapX < 12 && gapY < 12, `the picker opened ${gapX}, ${gapY} from the button`);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.id), id, 'focus returns to the image');
  await clearFocus(page);
}

// A card must never sit beside images it is not about.
export async function checkCardScroll(page) {
  await clearFocus(page);
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.waitForTimeout(400);
  await openCard(page, await page.evaluate(() => App.visibleIds()[0]));
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, 200);
  await page.locator('#tile-menu').waitFor({ state: 'hidden', timeout: 3000 });
  assert.notEqual(await focused(page), 'tile-menu-button');
  assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY', 'focus is not lost');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => { window.AppScroll?.lenis?.scrollTo(0, { immediate: true }); scrollTo(0, 0); });
  await clearFocus(page);
  await page.waitForTimeout(400);
}
