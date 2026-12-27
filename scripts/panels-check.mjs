import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';

// The library on the left and details on the right are one kind of panel. Both
// sit beside the grid while there is room, give way as the window narrows, and
// come back; closing one is remembered. A click selects an image, which Details
// follows, and a double-click opens it. The library's header is its button in
// the top bar, so the left side reads as one column.
export async function checkPanels(page, store) {
  const left = page.locator('#library-panel'), right = page.locator('#detail-drawer');
  const leftToggle = page.locator('#scope-toggle'), rightToggle = page.locator('#details-toggle');
  const tile = (id) => page.locator(`.tile[data-id="${id}"]`);
  const rest = () => page.waitForTimeout(350);
  const size = async (width, height = 900) => { await page.setViewportSize({ width, height }); await rest(); };
  const state = () => page.evaluate(() => {
    const side = (el) => (el.inert ? 'closed' : el.hasAttribute('data-over') ? 'over' : 'beside');
    const g = document.querySelector('#grid').getBoundingClientRect();
    return { left: side(document.querySelector('#library-panel')), right: side(document.querySelector('#detail-drawer')), from: Math.round(g.left), to: Math.round(innerWidth - g.right) };
  });
  const shows = async (l, r, why) => { const now = await state(); assert.deepEqual([now.left, now.right], [l, r], why); return now; };

  const was = page.viewportSize();
  await page.evaluate(() => { localStorage.removeItem('panel-start'); localStorage.removeItem('panel-end'); });
  await page.reload(); await page.waitForFunction(() => window.App?.state.images.length > 6); await size(1280);

  await shows('closed', 'closed', 'both start closed');
  // A faint line ends the bar, so it reads apart from the images below it.
  const edge = await page.locator('#topbar').evaluate((el) => { const css = getComputedStyle(el); return [css.borderBottomWidth, css.borderBottomColor !== getComputedStyle(document.body).backgroundColor]; });
  assert.deepEqual(edge, ['1px', true]);
  // The button that opens the library is its header: named for it, as wide as
  // it, with the search starting where the images do. Nothing in it moves.
  const header = async () => { const [t, s] = [await leftToggle.boundingBox(), await page.locator('#search').boundingBox()]; return [t.x, t.x + t.width, s.x]; };
  const heading = await header(); assert.match(await leftToggle.innerText(), /^Library\s+\(9\)$/);
  await leftToggle.click(); await rest(); assert.deepEqual(await header(), heading);
  const under = await left.boundingBox(); assert.ok(heading[1] <= under.width && heading[1] >= under.width - 9, `header ends at ${heading[1]}`);
  assert.equal(Math.round(heading[2]), (await state()).from, 'search and images start on one line');
  assert.equal(await left.locator('.panel__head, #library-close').count(), 0, 'no second header');
  await rightToggle.click(); await rest();
  await shows('beside', 'beside', 'both show when there is room');
  // Wider in a large window, so a line of text is not cut into a few words.
  for (const [width, panel] of [[1280, 260], [1800, 324], [2560, 360]]) {
    await size(width); assert.deepEqual([(await left.boundingBox()).width, (await right.boundingBox()).width].map(Math.round), [panel, panel], `panels in a window of ${width}`);
    const { from, to } = await state(); assert.ok(from >= panel && to >= panel, `images beside the panels at ${width}: ${from}, ${to}`);
  }
  await size(1280);

  // Opening and closing carries every image across in one movement: none jumps
  // in a frame, none is resized at once, and the panel never covers one.
  const ride = (id) => page.evaluate(async (id) => {
    const panel = document.querySelector('#library-panel'), seen = App.visibleIds().filter((one) => { const r = Grid.tileHandle(one).rect(); return r.bottom > 0 && r.top < innerHeight; });
    const read = () => seen.map((one) => { const r = Grid.tileHandle(one).rect(); return [r.left, r.top, r.width]; }), frames = [read()], covered = [];
    document.querySelector(id).click(); frames.push(read());
    const began = performance.now();
    while (performance.now() - began < 450) { await new Promise(requestAnimationFrame); frames.push(read()); covered.push(panel.getBoundingClientRect().right - Math.min(...frames.at(-1).map(([x]) => x))); }
    const far = seen.map((_, i) => [0, 1, 2].map((k) => Math.abs(frames.at(-1)[i][k] - frames[0][i][k])));
    return { first: Math.max(...frames[1].flatMap((tile, i) => tile.map((v, k) => Math.abs(v - frames[0][i][k])))), far: Math.max(...far.map(([x]) => x)), steps: new Set(frames.map((f) => Math.round(f[0][0]))).size, covered: Math.max(...covered), order: frames.at(-1).map(([x]) => Math.round(x)) };
  }, id);
  const smooth = async (why) => { for (const way of ['one way', 'and back']) { const seen = await ride('#scope-toggle'); assert.ok(seen.first < 1, `${why}, ${way}: moved ${seen.first}px at once`); assert.ok(seen.far > 40 && seen.steps > 5, `${why}, ${way}: ${JSON.stringify(seen)}`); assert.ok(seen.covered < 12, `${why}, ${way}: covered by ${seen.covered}`); } };
  await rightToggle.click(); await rest(); await smooth('at the top');
  // The images keep their columns, a little smaller.
  const columns = () => page.evaluate(() => new Set(App.visibleIds().map((id) => Math.round(Grid.tileHandle(id).rect().left))).size);
  await size(1440); const many = await columns(); await leftToggle.click(); await rest(); assert.equal(await columns(), many); await leftToggle.click(); await size(1280);
  await rightToggle.click(); await rest();

  // Selecting: nothing opens, nothing moves, and Details follows.
  const [a, b, c] = await page.evaluate(() => App.visibleIds());
  const nameOf = (id) => store.images.find((image) => image.id === id).originalName;
  assert.match(await right.innerText(), /Select an image/);
  const before = await tile(b).boundingBox();
  await tile(a).click(); await rest();
  assert.equal(await page.locator('#detail-overlay').evaluate((el) => el.open), false, 'a click only selects');
  assert.equal(await tile(a).getAttribute('aria-current'), 'true');
  assert.equal(await page.locator('#detail-name').textContent(), nameOf(a));
  assert.deepEqual(await tile(b).boundingBox(), before, 'selecting moves nothing');
  // What the image shows, what you do with it, and the file, in that order.
  const groups = await right.evaluate((panel) => [...panel.querySelectorAll('.panel__group')].map((group) => [group.getAttribute('aria-label'), ...[...group.querySelectorAll('.panel__label, dt')].filter((el) => el.checkVisibility()).map((el) => el.textContent)]));
  assert.deepEqual(groups.map(([name]) => name), ['Image', 'Yours', 'File']); assert.equal(await page.locator('#detail-title').textContent(), 'Details');
  assert.deepEqual(groups[1], ['Yours', 'Collections', 'Notes']); assert.deepEqual(groups[2].slice(0, 6), ['File', 'Name', 'Size', 'Type', 'Added', 'Folder']);
  const lines = await right.evaluate((panel) => { const edge = panel.getBoundingClientRect(); return [...panel.querySelectorAll('.panel__group')].map((group) => { const box = group.getBoundingClientRect(); return [parseFloat(getComputedStyle(group).borderTopWidth), box.left - edge.left, edge.left + panel.clientWidth - box.right]; }); });
  assert.deepEqual(lines.map(([line]) => line), [0, 1, 1], 'a line between the groups, and none above the first'); for (const [, start, end] of lines.slice(1)) assert.ok(Math.abs(start) <= 1 && Math.abs(end) <= 1, `from edge to edge: ${start}, ${end}`);
  await tile(b).click(); assert.equal(await page.locator('#detail-name').textContent(), nameOf(b));
  assert.equal(await page.locator('.tile[aria-current]').count(), 1);
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-panels.png') });

  // One system: every part both sides have looks the same on each.
  const looks = await page.evaluate(() => {
    const props = ['width', 'top', 'height', 'backgroundColor', 'color', 'fontSize', 'fontWeight', 'lineHeight', 'padding', 'gap', 'boxShadow', 'borderRadius', 'transitionDuration', 'transitionTimingFunction', 'minHeight'];
    const look = (root, part) => { const el = part ? root.querySelector(part) : root; if (!el) return `no ${part}`; const css = getComputedStyle(el); return props.filter((p) => part ? !['top', 'width', 'height'].includes(p) : true).map((p) => `${p}: ${css[p]}`).join('; '); };
    return ['', '.panel__body', '.panel__section:not([hidden])', '.panel__section:not([hidden]) .panel__label', '.panel__body .btn'].map((part) => [part || '.panel', look(document.querySelector('#library-panel'), part), look(document.querySelector('#detail-drawer'), part)]);
  });
  for (const [part, one, two] of looks) { assert.ok(!one.startsWith('no ') && !two.startsWith('no '), `${part} on both sides`); assert.equal(one, two, part); }

  // Words start on one line down the library, from its header, in rows and from the plus.
  const starts = await left.evaluate((root) => { const at = (el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft) + parseFloat(getComputedStyle(el).borderLeftWidth); return [root.querySelector('.panel__label'), root.querySelector('.panel__row')].map((el) => at(el)).concat(document.querySelector('#scope-toggle rect').getBoundingClientRect().left).concat(root.querySelector('#scope-new path').getBoundingClientRect().left); });
  assert.ok(Math.max(...starts) - Math.min(...starts) <= 1, `starts ${starts}`);

  // Both panels follow the app's type and weight rules, with no outlines.
  for (const panel of [left, right]) {
    const found = await panel.evaluate((root) => {
      const seen = [root, ...root.querySelectorAll('*')].filter((el) => el.getClientRects().length && !el.closest('.visually-hidden, svg'));
      const words = seen.filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) || el.matches('input'));
      return { sizes: [...new Set(words.map((el) => getComputedStyle(el).fontSize))], heavy: words.filter((el) => Number(getComputedStyle(el).fontWeight) > 500).length, strokes: seen.filter((el) => !el.matches('.panel__group + .panel__group') && ['Top', 'Right', 'Bottom', 'Left'].some((s) => parseFloat(getComputedStyle(el)[`border${s}Width`]))).map((el) => el.id || el.className), spill: seen.filter((el) => el.getBoundingClientRect().right > root.getBoundingClientRect().right + 1).map((el) => el.id || el.className) };
    });
    assert.ok(found.sizes.length <= 3, `sizes ${found.sizes}`); assert.equal(found.heavy, 0); assert.deepEqual(found.strokes, []); assert.deepEqual(found.spill, []);
  }

  // Arrows move the selection, Enter opens it, and closing comes back to it.
  await page.keyboard.press('ArrowRight');
  const moved = await page.locator('.tile[aria-current]').getAttribute('data-id'); assert.notEqual(moved, b);
  assert.equal(await page.locator('#detail-name').textContent(), nameOf(moved));
  await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelector('#detail-overlay').open);
  assert.ok(await right.evaluate((el) => el.inert && document.querySelector('#detail-overlay').contains(el)), 'an opened image starts alone');
  await page.keyboard.press('ArrowRight'); const seen = await page.locator('#detail-name').textContent();
  await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('#detail-overlay').open); await rest();
  await shows('beside', 'beside', 'the panels are back where they were');
  assert.equal(nameOf(await page.locator('.tile[aria-current]').getAttribute('data-id')), seen, 'the last image looked at is selected');
  // A double-click opens; Escape lets go of the selection.
  await tile(c).dblclick(); await page.waitForFunction(() => document.querySelector('#detail-overlay').open);
  await page.waitForTimeout(700); await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('#detail-overlay').open); await rest();
  await page.keyboard.press('Escape'); assert.equal(await page.locator('.tile[aria-current]').count(), 0); assert.match(await right.innerText(), /Select an image/);

  // The selected image has a thin line in the ink colour, right against it.
  await tile(c).click(); assert.deepEqual(await tile(c).evaluate((el) => { const css = getComputedStyle(el); return [css.outlineWidth, css.outlineOffset, css.outlineColor === getComputedStyle(document.body).color]; }), ['2px', '0px', true]);
  await page.keyboard.press('Escape');

  // New collection is a row like the others: a button that shades under the
  // pointer. Pressing it makes one, with its name ready to type over.
  const fresh = left.getByRole('button', { name: 'New collection', exact: true }), look = (locator) => locator.evaluate((el) => { const css = getComputedStyle(el); return [css.backgroundColor, css.cursor, css.color, css.height]; });
  const plain = left.locator('#library-views .panel__row:not([aria-current])').first();
  await page.mouse.move(640, 880); const unpointed = await look(fresh); assert.deepEqual(unpointed, await look(plain));
  await fresh.hover(); const pointed = await look(fresh); assert.notEqual(pointed[0], unpointed[0], 'it answers the pointer'); assert.equal(pointed[1], 'pointer');

  // Kiyoku's own rows are there even when they hold nothing.
  assert.deepEqual(await left.locator('#library-views .panel__name').allTextContents(), ['All images', 'Near-duplicates', 'Marked for deletion']);

  // The library: a new one is named in place, choosing it narrows the grid and
  // stays marked, and it can be renamed and deleted.
  await fresh.click(); await page.waitForFunction(() => document.activeElement.matches('.panel__rename') && document.activeElement.value === 'New collection');
  await page.keyboard.type('Harbour'); await page.keyboard.press('Enter'); await left.getByRole('button', { name: /^Harbour/ }).click();
  await page.waitForFunction(() => document.querySelector('#scope-label').textContent === 'Harbour');
  assert.match(await leftToggle.innerText(), /^Library\s+Harbour\s+\(0\)$/, 'the header says which one shows'); assert.deepEqual(await header(), heading);
  const made = store.collections.find((entry) => entry.name === 'Harbour').id, row = left.locator(`[data-scope="${made}"]`);
  assert.equal(await row.getAttribute('aria-current'), 'true'); assert.equal(await left.locator('[aria-current]').count(), 1);
  // Pointing at a collection swaps its number for a three-dot button, which
  // holds what can be done to it. The rows above
  // have nothing to offer while nothing is marked or missing.
  const entry = left.locator('li').filter({ has: page.locator(`[data-scope="${made}"]`) }), dots = entry.locator('.panel__more'), menu = page.locator('#collection-menu');
  const swapped = () => entry.evaluate((el) => [getComputedStyle(el.querySelector('.panel__count')).visibility, getComputedStyle(el.querySelector('.panel__more')).opacity]);
  assert.equal(await left.locator('#library-views .panel__more').count(), 0);
  await page.mouse.move(640, 880); await page.evaluate(() => document.activeElement.blur()); assert.deepEqual(await swapped(), ['visible', '0']);
  await row.hover(); assert.deepEqual(await swapped(), ['hidden', '1']);
  const was0 = await page.locator('#scope-label').textContent();
  await dots.click(); await menu.waitFor(); assert.deepEqual(await menu.locator('button:visible').allTextContents(), ['Rename', 'Add brief', 'Delete']);
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-collection-menu.png') });
  // It survives a refresh, and pressing the button again closes it.
  await page.evaluate(() => App.refresh()); assert.ok(await menu.isVisible()); assert.equal(await page.locator('#scope-label').textContent(), was0);
  await dots.click(); await menu.waitFor({ state: 'hidden' });
  // By keyboard: Tab from the row reaches it, and Escape comes back.
  await row.focus(); await page.keyboard.press('Tab'); assert.ok(await dots.evaluate((el) => el === document.activeElement)); assert.deepEqual(await swapped(), ['hidden', '1']);
  await page.keyboard.press('Enter'); await menu.waitFor(); await page.keyboard.press('Escape'); await menu.waitFor({ state: 'hidden' });
  assert.ok(await dots.evaluate((el) => el === document.activeElement));
  const act = async (name) => { await row.hover(); await dots.click(); await menu.getByRole('button', { name, exact: true }).click(); };
  await act('Rename');
  await page.keyboard.type('Harbours'); await page.keyboard.press('Escape'); assert.equal(await row.locator('.panel__name').textContent(), 'Harbour', 'Escape keeps the old name');
  await act('Rename'); await page.keyboard.type('Quay'); await page.keyboard.press('Enter');
  await page.waitForFunction((id) => App.state.collections.find((entry) => entry.id === id).name === 'Quay' && document.querySelector(`[data-scope="${id}"]`), made);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.scope), made, 'focus goes back to the row');
  // Deleting takes the collection and nothing else.
  await page.evaluate((id) => Api.addToCollection(id, [App.state.images[0].id]).then(() => App.refresh()), made);
  const kept0 = store.images.length; let asked; page.once('dialog', (dialog) => { asked = dialog.message(); dialog.accept(); }); await act('Delete');
  await page.waitForFunction(() => document.querySelector('#scope-label').textContent === 'All images'); assert.ok(await page.locator('#scope-label').isHidden()); await row.waitFor({ state: 'detached' });
  assert.match(asked, /images stay in your library/); assert.equal(store.images.length, kept0); assert.ok(store.images.every((image) => existsSync(image.sourcePath)), 'the files are untouched');

  // The search stays put whatever the panels do, and the grid takes the room.
  const search = () => page.locator('#search-query').boundingBox(), place = await search(), both = await state();
  await leftToggle.click(); await rest(); let now = await shows('closed', 'beside'); assert.ok(both.from - now.from > 200);
  await right.getByRole('button', { name: 'Close details' }).click(); await rest(); now = await shows('closed', 'closed'); assert.ok(both.to - now.to > 200);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'details-toggle', 'focus is not lost with the panel');
  assert.deepEqual(await search(), place);
  await page.reload(); await page.waitForFunction(() => window.App?.state.images.length > 6); await rest(); await shows('closed', 'closed', 'remembered');
  await size(1600); await shows('closed', 'closed', 'room does not reopen what was closed');
  await leftToggle.click(); await rightToggle.click(); await size(1280); await shows('beside', 'beside');

  // Opening a panel far down the page keeps the same images in view.
  await size(1280, 420);
  await page.evaluate(() => { const y = document.documentElement.scrollHeight / 2; if (AppScroll.lenis) AppScroll.lenis.scrollTo(y, { immediate: true }); else scrollTo(0, y); }); await rest();
  const top = await page.evaluate(() => { const [id, y] = App.visibleIds().map((i) => [i, Grid.tileHandle(i).rect().top]).filter(([, t]) => t >= 60).sort((p, q) => p[1] - q[1])[0]; return { id, y }; });
  await leftToggle.click(); await rest();
  await leftToggle.click(); await rest(); await smooth('far down the page'); await leftToggle.click(); await rest();
  const kept = (await tile(top.id).boundingBox()).y; assert.ok(kept > -200 && kept < 420, `still in view: ${top.y} to ${kept}`);
  await leftToggle.click(); await size(1280); await page.evaluate(() => { AppScroll.lenis?.scrollTo(0, { immediate: true }); scrollTo(0, 0); });

  // Narrower: the library gives way first, then details; each comes back.
  await size(900); await shows('closed', 'beside', 'the library gives way first');
  await size(700); now = await shows('closed', 'closed'); assert.ok(now.from < 20 && now.to < 20);
  // Asked for, they lie over the grid, which does not move.
  await leftToggle.click(); await rest(); let over = await shows('over', 'closed'); assert.deepEqual([over.from, over.to], [now.from, now.to]);
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-panels-over.png') });
  assert.ok(await left.evaluate((el) => el.contains(document.activeElement)));
  await page.keyboard.press('Escape'); await rest(); await shows('closed', 'closed'); assert.equal(await page.evaluate(() => document.activeElement.id), 'scope-toggle');
  await leftToggle.click(); await rest(); await page.mouse.click(600, 860); await rest(); await shows('closed', 'closed', 'pressing beside it closes it');
  await leftToggle.click(); await rest(); await left.locator('[data-scope=""]').click(); await rest(); await shows('closed', 'closed', 'so does choosing');
  await page.evaluate(() => scrollTo(0, 0)); await tile(a).click(); await rightToggle.click(); await rest(); await shows('closed', 'over');
  const sheet = await right.boundingBox(); assert.ok(sheet.x === 0 && sheet.width === 700 && Math.round(sheet.y + sheet.height) === 900 && sheet.height <= 631, 'details is a sheet');
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-panels-sheet.png') });
  await leftToggle.click(); await rest(); await shows('over', 'closed', 'one at a time'); await page.keyboard.press('Escape'); await rest();
  await size(900); await shows('closed', 'beside'); await size(1280); await shows('beside', 'beside', 'both come back');

  // A name too long for the panel fades out before its number, at the same
  // place when the dots take over, and so does the one in the Library button.
  {
    const long = 'Bagels and pizza and donuts and other baked goods from everywhere';
    const names = await page.evaluate(async (name) => { const all = App.visibleIds(); const made = []; for (const one of [name, 'Tea']) made.push((await Api.createCollection(one, all.slice(0, 2))).collection.id); await App.refresh(); return made; }, long);
    if ((await state()).left === 'closed') { await leftToggle.click(); await rest(); }
    const line = (id) => left.locator('li', { has: page.locator(`[data-scope="${id}"]`) });
    const parts = (id) => line(id).evaluate((li) => { const box = (el) => el.getBoundingClientRect(), name = li.querySelector('.panel__name'), range = document.createRange(); range.selectNodeContents(name); const end = box(name).right, fade = parseFloat(getComputedStyle(name).paddingRight);
      return { end, clear: end - fade, text: range.getBoundingClientRect().right, count: box(li.querySelector('.panel__count')).left, dots: box(li.querySelector('.panel__more')).left, mask: getComputedStyle(name).maskImage, tall: box(li).height, title: li.querySelector('.panel__row').title }; });
    await page.mouse.move(640, 880); const idle = await parts(names[0]), short = await parts(names[1]);
    assert.match(idle.mask, /linear-gradient/); assert.ok(idle.text > idle.end && idle.end <= idle.count && idle.end <= idle.dots, JSON.stringify(idle));
    assert.ok(short.text <= short.clear, 'a short name is not faded'); assert.equal(idle.tall, short.tall); assert.equal(idle.end, short.end);
    await line(names[0]).hover(); const over = await parts(names[0]); assert.deepEqual([over.end, over.title], [idle.end, long]);
    await line(names[1]).hover(); assert.equal((await parts(names[1])).title, '');
    const head = () => leftToggle.evaluate((el) => { const name = el.querySelector('#scope-label'), count = el.querySelector('#scope-count').getBoundingClientRect(); return { mask: getComputedStyle(name).maskImage, title: el.title, fits: name.getBoundingClientRect().right <= count.left && count.right <= el.getBoundingClientRect().right }; });
    await line(names[0]).locator('.panel__row').click(); await rest(); const named = await head(); assert.match(named.mask, /linear-gradient/); assert.ok(named.fits); assert.equal(named.title, long);
    await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-panels-long.png') });
    await line(names[1]).locator('.panel__row').click(); await rest(); assert.deepEqual(await head(), { mask: 'none', title: '', fits: true });
    // A double click on a name types over it, as Rename does. The built-in
    // views have no name to change.
    const field = left.locator('.panel__rename');
    await line(names[1]).locator('.panel__row').dblclick(); await field.waitFor(); await rest();
    assert.deepEqual(await field.evaluate((el) => [el === document.activeElement, el.value, el.selectionEnd - el.selectionStart]), [true, 'Tea', 3]);
    await page.keyboard.type('Tea and cake'); await page.keyboard.press('Enter'); await field.waitFor({ state: 'detached' });
    assert.equal(store.collections.find((one) => one.id === names[1]).name, 'Tea and cake');
    await line(names[0]).locator('.panel__row').dblclick(); await field.waitFor(); await page.keyboard.press('Escape'); await field.waitFor({ state: 'detached' });
    assert.equal(store.collections.find((one) => one.id === names[0]).name, long);
    await line(names[1]).hover(); await line(names[1]).locator('.panel__more').dblclick(); await rest(); assert.equal(await field.count(), 0); await page.keyboard.press('Escape');
    await left.locator('[data-scope=""]').dblclick(); await rest(); assert.equal(await field.count(), 0);
    await page.evaluate(async (made) => { App.setScope(null); for (const id of made) await Api.deleteCollection(id); await App.refresh(); }, names); await rest();
    if ((await state()).left !== 'beside') { await leftToggle.click(); await rest(); }
  }

  // Less motion: they fade, with no slide.
  await page.emulateMedia({ reducedMotion: 'reduce' }); await leftToggle.click();
  assert.deepEqual(await left.evaluate((el) => el.getAnimations().map((run) => run.transitionProperty).filter((name) => !['opacity', 'visibility'].includes(name))), []);
  await leftToggle.click(); await page.emulateMedia({ reducedMotion: 'no-preference' });
  // Narrower and narrower, the images glide to their new places, and the page
  // is never left wider than the window.
  for (const width of [1246, 1200, 1040, 960, 800, 720, 560]) {
    await size(width);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, `nothing to scroll sideways at ${width}`);
  }
  await page.setViewportSize(was); await rest();
}
