import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';

// Grid select mode: D toggles it, click and press-drag select like iOS Photos,
// keyboard activation toggles, the bar marks and unmarks in one request, the
// marked view lists exactly the marked set, images are taken out from there and
// put back, and tile clicks open the detail view again once select mode is off. Also covers the Details panel's
// own "Mark for deletion", which the marked view must reflect.
export async function checkSelectMode(page, store) {
  const pressed = (id) => page.locator(`.tile[data-id="${id}"]`).getAttribute('aria-pressed');
  const count = () => page.locator('#select-count').textContent();
  const live = () => page.locator('#select-live').textContent();
  const marked = () => store.images.filter((image) => image.marked).map((image) => image.id).sort();
  const bar = page.locator('#select-bar'), press = (name) => bar.getByRole('button', { name, exact: true }).click();
  const offered = () => bar.locator('button:visible').allTextContents();
  const centre = async (id) => { const box = await page.locator(`.tile[data-id="${id}"]`).boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };

  await page.evaluate(() => { window.AppScroll?.lenis?.scrollTo(0, { immediate: true }); scrollTo(0, 0); });
  const order = await page.evaluate(() => App.visibleIds());
  assert.ok(order.length >= 6, 'select check needs at least six tiles');

  // D does nothing while typing.
  await page.locator('#search-input').focus(); await page.keyboard.press('d');
  assert.equal(await page.locator('#select-toggle').getAttribute('aria-pressed'), 'false', 'D in the search field types, not toggles');
  await page.locator('#search-input').fill(''); await page.locator('#search-input').blur();
  await page.waitForFunction(() => App.visibleIds().length >= 6);

  // Enter select mode with D.
  await page.keyboard.press('d');
  assert.equal(await page.locator('#select-toggle').getAttribute('aria-pressed'), 'true');
  assert.ok(await page.locator('#select-bar').isVisible());
  await page.waitForFunction(() => document.querySelector('#select-live').textContent.startsWith('Select mode on'));
  assert.equal(await pressed(order[0]), 'false', 'tiles become toggle buttons');

  // A click selects and does not open the detail view.
  await page.locator(`.tile[data-id="${order[0]}"]`).click();
  assert.equal(await page.locator('#detail-overlay').evaluate((el) => el.open), false, 'select-mode click must not open detail');
  assert.equal(await pressed(order[0]), 'true');
  assert.equal(await count(), '1 selected');
  assert.ok(await page.locator('#select-actions [data-action="collect"]').isEnabled());
  assert.deepEqual(await offered(), ['Add to collection', 'Mark for deletion', 'Select all', 'Done']);

  // Press on an unselected tile and drag: the whole run between them joins.
  let [x, y] = await centre(order[1]); await page.mouse.move(x, y); await page.mouse.down();
  [x, y] = await centre(order[4]); await page.mouse.move(x, y, { steps: 12 }); await page.mouse.up();
  for (const id of order.slice(0, 5)) assert.equal(await pressed(id), 'true', `drag selects ${id}`);
  assert.equal(await count(), '5 selected');
  await page.waitForFunction(() => document.querySelector('#select-live').textContent === '5 selected');
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-select-mode.png') });

  // Starting the drag on a selected tile deselects the run instead.
  [x, y] = await centre(order[0]); await page.mouse.move(x, y); await page.mouse.down();
  [x, y] = await centre(order[2]); await page.mouse.move(x, y, { steps: 8 }); await page.mouse.up();
  assert.deepEqual(await Promise.all(order.slice(0, 5).map(pressed)), ['false', 'false', 'false', 'true', 'true']);
  assert.equal(await count(), '2 selected');

  // Keyboard: a focused tile toggles with Enter and Space.
  await page.locator(`.tile[data-id="${order[5]}"]`).focus(); await page.keyboard.press('Enter');
  assert.equal(await pressed(order[5]), 'true');
  await page.keyboard.press('Space'); assert.equal(await pressed(order[5]), 'false');
  await page.keyboard.press('Enter'); assert.equal(await count(), '3 selected');
  assert.equal(await page.locator('#detail-overlay').evaluate((el) => el.open), false);

  // Bulk mark: one request, the selection clears, tiles show the mark.
  const chosen = [order[3], order[4], order[5]].sort();
  const width = () => bar.evaluate((el) => el.offsetWidth), wide = await width();
  // Another system's font can round a button a pixel wider, which nobody sees.
  const steady = async () => { const now = await width(); assert.ok(Math.abs(now - wide) <= 2, `the bar stays as wide: ${wide}, then ${now}`); };
  await press('Mark for deletion');
  await page.waitForFunction(() => document.querySelector('#select-live').textContent === 'Marked 3 images for deletion.');
  assert.deepEqual(marked(), chosen);
  assert.equal(await count(), '0 selected');
  assert.ok(await bar.getByRole('button', { name: 'Mark for deletion' }).isDisabled());
  for (const id of chosen) assert.ok(await page.locator(`.tile[data-id="${id}"]`).evaluate((el) => el.classList.contains('tile--marked')));

  // With only marked images chosen the same button takes the mark off, and
  // with everything chosen the other one lets go. Neither moves the bar.
  await page.locator(`.tile[data-id="${chosen[0]}"]`).click(); assert.deepEqual(await offered(), ['Add to collection', 'Unmark', 'Select all', 'Done']); await steady();
  await page.locator(`.tile[data-id="${order[0]}"]`).click(); assert.ok((await offered()).includes('Mark for deletion'), 'one of them is not marked yet');
  await press('Select all'); assert.equal(await count(), `${order.length} selected`); assert.ok((await offered()).includes('Select none')); await steady();
  await press('Select none'); assert.equal(await count(), '0 selected'); assert.ok((await offered()).includes('Select all'));

  // Escape leaves select mode and strips the toggle semantics.
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#select-toggle').getAttribute('aria-pressed'), 'false');
  assert.ok(await page.locator('#select-bar').isHidden());
  assert.equal(await pressed(order[0]), null);

  // The marked view shows exactly the marked set.
  await page.locator('[data-scope="__marked"]').click();
  await page.waitForFunction((n) => App.visibleIds().length === n, chosen.length);
  assert.deepEqual((await page.evaluate(() => App.visibleIds())).sort(), chosen);
  assert.equal(await page.locator('#scope-label').textContent(), 'Marked for deletion');

  // Some of them are taken out from there, and put back as they were.
  await page.locator('#select-toggle').click();
  assert.deepEqual(await offered(), ['Remove from library', 'Unmark', 'Select all', 'Done']);
  await page.locator(`.tile[data-id="${chosen[0]}"]`).click(); await page.waitForTimeout(250); await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-marked-select.png') });
  await press('Remove from library');
  await page.waitForFunction(() => App.visibleIds().length === 2 && App.state.images.length); assert.equal(store.images.length, order.length - 1); assert.equal(await count(), '0 selected');
  await page.locator('.toast').filter({ hasText: '1 image removed' }).getByRole('button', { name: 'Undo' }).click();
  await page.waitForFunction(() => App.visibleIds().length === 3); assert.deepEqual(marked(), chosen);

  // Select all inside the marked view, then unmark: the view empties.
  await page.keyboard.press('ControlOrMeta+a');
  assert.equal(await count(), '3 selected');
  await press('Unmark');
  await page.waitForFunction(() => App.visibleIds().length === 0);
  assert.deepEqual(marked(), []);
  await page.locator('[data-action="done"]').click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'scope-toggle', 'Done returns focus to the library, which holds Select');
  await page.evaluate(() => App.showMarked(false));
  await page.waitForFunction((n) => App.visibleIds().length === n, order.length);

  // With select mode off a double-click opens the image again, and the
  // Details panel's own mark lands in the store and the marked view.
  await page.locator(`.tile[data-id="${order[0]}"]`).dblclick();
  await page.waitForFunction(() => document.querySelector('#detail-overlay').open);
  if (await page.locator('#detail-info-toggle').getAttribute('aria-expanded') !== 'true') await page.locator('#detail-info-toggle').click();
  await page.locator('#detail-mark').click();
  await page.waitForFunction(() => document.querySelector('#detail-mark').textContent === 'Unmark');
  assert.deepEqual(marked(), [order[0]]);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('#detail-overlay').open);
  assert.equal(await page.locator('[data-scope="__marked"] .panel__count').textContent(), '1');

  // The three dots of Marked for deletion act on all of them, and only show
  // while there are any.
  const row = page.locator('#library-views li').filter({ has: page.locator('[data-scope="__marked"]') }), dots = row.locator('.panel__more'), menu = page.locator('#collection-menu');
  const act = async (name) => { await row.hover(); await dots.click(); await menu.waitFor(); await menu.getByRole('button', { name, exact: true }).click(); };
  const undo = (text) => page.locator('.toast').filter({ hasText: text }).last().getByRole('button', { name: 'Undo' }).click();
  await page.evaluate((ids) => Api.setMarkedMany(ids, true), order.slice(0, 2)); await page.waitForFunction(() => App.markedCount() === 2);
  await row.hover(); await dots.click(); await menu.waitFor(); assert.deepEqual(await menu.locator('button:visible').allTextContents(), ['Unmark all', 'Remove all from library']);
  await page.waitForTimeout(250); await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-marked-menu.png') }); await page.keyboard.press('Escape'); await menu.waitFor({ state: 'hidden' });
  await act('Remove all from library'); await page.waitForFunction((n) => App.state.images.length === n, order.length - 2); assert.equal(store.images.length, order.length - 2);
  await dots.waitFor({ state: 'detached' }); await page.waitForTimeout(450); await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-marked-removed.png') });
  await undo('2 images removed'); await page.waitForFunction(() => App.markedCount() === 2); assert.deepEqual(marked(), order.slice(0, 2).sort());
  await act('Unmark all'); await page.waitForFunction(() => App.markedCount() === 0); await undo('2 images unmarked'); await page.waitForFunction(() => App.markedCount() === 2);
  await page.evaluate((ids) => Api.setMarkedMany(ids, false), order.slice(0, 2));
  await page.waitForFunction(() => !App.state.images.some((image) => image.marked));
  assert.deepEqual(marked(), []);
}
