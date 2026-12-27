import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';

// Dragging in the grid: one image onto another gathers the two into a stack,
// named right there, which then goes into the library on the left. The library
// is where images are dropped too, and it comes out for the drag if it was
// away. After a drop on it the foot of the page says what happened, with Undo. Files from outside the page still offer to be
// added; an image already in the library never does.
export async function checkTray(page, store) {
  const tile = (id) => page.locator(`.tile[data-id="${id}"]`), panel = page.locator('#library-panel');
  const row = (id) => panel.locator(`[data-scope="${id}"]`), field = panel.locator('.panel__rename');
  const centre = async (locator) => { const box = await locator.boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
  const lift = async (id) => { await page.mouse.move(...await centre(tile(id))); await page.mouse.down(); const [x, y] = await centre(tile(id)); await page.mouse.move(x + 12, y + 12, { steps: 4 }); await page.waitForTimeout(350); };
  const over = async (locator) => { const [x, y] = await centre(locator); await page.mouse.move(x - 4, y - 4, { steps: 6 }); await page.mouse.move(x, y); };
  const drag = async (id, locator) => { await lift(id); await over(locator); await page.mouse.up(); };
  const holds = (id) => store.collections.find((entry) => entry.id === id)?.imageIds;
  const says = (text) => page.locator('.toast__text').getByText(text, { exact: true }).last().waitFor();
  const undo = () => page.locator('.toast[data-front="true"]:not([data-removed])').getByRole('button', { name: 'Undo', exact: true }).click();
  const until = (n) => page.waitForFunction((count) => App.state.collections.length === count, n);
  const count = (id, n) => page.waitForFunction(([one, want]) => document.querySelector(`[data-scope="${one}"] .panel__count`)?.textContent === want, [id, String(n)]);

  await page.evaluate(() => { App.setScope(null); window.AppScroll?.lenis?.scrollTo(0, { immediate: true }); scrollTo(0, 0); });
  await page.evaluate(() => Toaster.clear()); await page.waitForFunction(() => !document.querySelector('.toast'));
  await page.waitForTimeout(400);
  const before = store.collections.map((entry) => entry.id), images = store.images.length;
  const newest = () => store.collections.filter((entry) => !before.includes(entry.id)).at(-1).id;
  const [a, b, c, d] = await page.evaluate(() => App.visibleIds().filter((id) => { const r = Grid.tileHandle(id).rect(); return r.top > 60 && r.top + r.height / 2 < innerHeight - 40; }));
  assert.ok(d, 'the drag check needs four images on screen');

  // Lifting an image never offers the Inbox, and nothing appears at the foot.
  await lift(a);
  assert.ok(await page.locator('#dropzone').isHidden(), 'an image in the library is not a new file');
  assert.equal(await page.locator('.toast').count(), 0);
  assert.ok(await tile(a).locator('.tile__body').evaluate((el) => getComputedStyle(el).opacity < 1), 'the lifted image fades');
  await over(tile(b));
  await page.waitForFunction((id) => document.querySelector(`.tile[data-id="${id}"]`).classList.contains('tile--target'), b);
  await page.mouse.up();

  // Dropped on another, the two gather there, over the image dropped on. Their
  // own places stay empty and nothing is made until there is a name.
  const stack = page.locator('.gather__card'), name = page.locator('#gather-name'), form = page.locator('#gather-form');
  const naming = () => page.waitForFunction(() => document.activeElement.id === 'gather-name');
  const over1 = await tile(b).boundingBox();
  await naming(); assert.equal(store.collections.length, before.length, 'nothing is made before it is named');
  assert.equal(await page.locator('.tile--target, .tile--lifted').count(), 0);
  assert.equal(await stack.count(), 2); assert.equal(await page.locator('.toast').count(), 0, 'nothing at the foot');
  await page.waitForTimeout(450);
  for (const card of await stack.all()) { const [x, y] = await centre(card); assert.ok(x > over1.x && x < over1.x + over1.width && y > over1.y && y < over1.y + over1.height, 'the two lie over the image dropped on'); }
  const hidden = (id) => tile(id).locator('.tile__body').evaluate((el) => getComputedStyle(el).opacity === '0');
  assert.ok(await hidden(a) && await hidden(b));
  assert.ok(await tile(a).evaluate((el) => { el.setAttribute('aria-current', 'true'); const none = getComputedStyle(el).outlineStyle === 'none'; el.removeAttribute('aria-current'); return none; }), 'no outline round an empty place');
  const under = await form.boundingBox(); assert.ok(under.y >= over1.y + over1.height - 1 || under.y + under.height <= 900, 'the name is by the stack, on screen');
  assert.equal(await name.inputValue(), 'New collection');
  assert.equal(await name.evaluate((el) => el.selectionEnd - el.selectionStart), 14);
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-tray-new.png') });
  // The stack keeps to its image when the page scrolls.
  const apart = async () => { const [one, two] = [await centre(stack.first()), await centre(tile(b))]; return [one[0] - two[0], one[1] - two[1]].map(Math.round); };
  const held = await apart(); await page.evaluate(() => { window.AppScroll?.lenis?.scrollTo(40, { immediate: true }); scrollTo(0, 40); }); await page.waitForTimeout(100);
  assert.deepEqual(await apart(), held); await page.evaluate(() => { window.AppScroll?.lenis?.scrollTo(0, { immediate: true }); scrollTo(0, 0); });
  // The X and Escape both put the images back, with nothing made.
  const back = async () => { await stack.first().waitFor({ state: 'detached' }); assert.equal(await stack.count(), 0); assert.ok(!(await hidden(a)) && !(await hidden(b))); assert.ok(await form.isHidden()); assert.equal(store.collections.length, before.length); };
  assert.equal((await form.locator('button').allInnerTexts()).join(''), '', 'icons, not words'); await form.getByRole('button', { name: 'Cancel' }).click(); await back();
  await drag(a, tile(b)); await naming(); await page.keyboard.press('Escape'); await back();
  // Pressing anywhere else saves nothing and opens nothing: the stack waits,
  // ready to type in.
  await drag(a, tile(b)); await naming();
  await tile(d).click(); await naming(); await tile(d).dblclick(); await naming(); await page.mouse.click(640, 895); await naming();
  assert.equal(await stack.count(), 2); assert.equal(store.collections.length, before.length, 'a press elsewhere does not save');
  assert.equal(await page.locator('#detail-overlay').evaluate((el) => el.open), false);
  // More images can be dragged onto it, keeping what was typed, and it makes
  // room for them. Dropped anywhere else they go back and it stays.
  await page.keyboard.type('Many'); const wide = async () => { const boxes = await Promise.all((await stack.all()).map((one) => one.boundingBox())); return Math.max(...boxes.map((box) => box.x + box.width)) - Math.min(...boxes.map((box) => box.x)); };
  const narrow = await wide(); await lift(c); await over(stack.last()); await page.waitForTimeout(350); assert.ok(await wide() > narrow + 8, 'it opens to take one in');
  await page.mouse.up(); await naming(); assert.equal(await stack.count(), 3); assert.equal(await name.inputValue(), 'Many'); assert.ok(await hidden(c));
  await drag(d, page.locator('.topbar')); await naming(); await drag(d, page.locator('#scope-new')); await naming(); assert.equal(await stack.count(), 3); assert.ok(!(await hidden(d)));
  await form.getByRole('button', { name: 'Create collection' }).click(); await until(before.length + 1); await stack.first().waitFor({ state: 'detached' });
  const many = store.collections.find((entry) => entry.id === newest()); assert.deepEqual([many.name, many.imageIds], ['Many', [b, a, c]]);
  await page.evaluate(async (id) => { await Api.deleteCollection(id); await App.refresh(); }, many.id); await until(before.length);
  // Looking somewhere else puts it away, unsaved.
  await drag(a, tile(b)); await naming(); await page.evaluate((id) => App.setScope(id), before[0]); await stack.first().waitFor({ state: 'detached' });
  await page.evaluate(() => App.setScope(null)); await page.waitForTimeout(500); assert.ok(!(await hidden(a)) && !(await hidden(b))); assert.equal(store.collections.length, before.length);
  // A refresh does not take it from under someone typing. A name in use is
  // refused there, and another can be typed.
  await drag(a, tile(b)); await naming();
  await page.keyboard.type('Kit'); await page.evaluate(() => App.refresh()); assert.equal(await name.inputValue(), 'Kit'); assert.ok(await name.evaluate((el) => el === document.activeElement));
  const taken = store.collections.find((entry) => entry.id === before[0]).name;
  await name.fill(taken); await page.keyboard.press('Enter');
  await form.getByText(`You already have a collection called “${taken}”.`, { exact: true }).waitFor();
  assert.equal(await stack.count(), 2); assert.ok(await name.evaluate((el) => el === document.activeElement));
  // Named, the stack travels to its row, which lights up, and the images are
  // back in their places.
  await name.fill('Kitchen');
  const flight = await page.evaluate(async () => {
    const seen = [], began = performance.now(); let lit = false;
    document.querySelector('#gather-form').requestSubmit();
    while (performance.now() - began < 1500 && !(lit && !document.querySelector('.gather__card'))) {
      await new Promise(requestAnimationFrame);
      const card = document.querySelector('.gather__card'); if (card) { const r = card.getBoundingClientRect(); seen.push([r.left + r.width / 2, r.top + r.height / 2, r.width]); }
      const number = document.querySelector('#library-collections .panel__row--over .panel__count'); lit ||= Boolean(number) && number.textContent === '2' && getComputedStyle(number).visibility === 'visible';
    }
    return { seen, lit };
  });
  await until(before.length + 1); const made = newest(); assert.deepEqual(holds(made), [b, a]);
  assert.equal(store.collections.find((entry) => entry.id === made).name, 'Kitchen');
  assert.ok(flight.lit, 'the row lights up, with its number'); assert.ok(new Set(flight.seen.map(([x]) => Math.round(x))).size > 5, 'it travels, not jumps');
  const [landX, landY] = await centre(row(made)), [endX, endY, endW] = flight.seen.at(-1);
  assert.ok(Math.abs(endX - landX) < 30 && Math.abs(endY - landY) < 30 && endW < 60, `it lands on its row: ${[endX, endY, endW]} for ${[landX, landY]}`);
  await page.waitForFunction((id) => document.activeElement.dataset.scope === id, made);
  await page.waitForFunction(() => !document.querySelector('.panel__row--over')); await count(made, 2);
  assert.ok(!(await hidden(a)) && !(await hidden(b)) && await form.isHidden());
  assert.equal(await page.locator('.toast').count(), 0);

  // Onto its row: added once, and Undo takes back just that image.
  await lift(c); await over(row(made)); assert.ok(await row(made).evaluate((el) => el.classList.contains('panel__row--over')));
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-tray-over.png') }); await page.mouse.up();
  await count(made, 3); assert.deepEqual(holds(made), [b, a, c]); await says('Saved to Kitchen');
  await drag(c, row(made)); await says('Already in Kitchen'); assert.deepEqual(holds(made), [b, a, c]);
  await drag(d, row(made)); await count(made, 4); await undo(); await count(made, 3); assert.deepEqual(holds(made), [b, a, c]);

  // Dropped on nothing, on All images, or where it came from, changes nothing.
  await drag(d, page.locator('.topbar')); await drag(d, row('')); await drag(d, tile(d));
  assert.equal(store.collections.length, before.length + 1); assert.deepEqual(holds(made), [b, a, c]);
  assert.equal(await page.locator('#detail-overlay').evaluate((el) => el.open), false, 'a drag never opens the image');

  // On New collection it starts one with that image, and Undo removes it.
  await drag(d, page.locator('#scope-new')); await until(before.length + 2);
  await page.waitForFunction(() => document.activeElement.matches('.panel__rename')); assert.deepEqual(holds(newest()), [d]);
  await undo(); await until(before.length + 1); assert.equal(await field.count(), 0);

  // Dropped on an image taller than the window, the stack and its name are
  // where the pointer is, and the image makes only a little room.
  await tile(b).evaluate((el) => { el.dataset.was = el.style.height; el.style.height = '3000px'; el.style.zIndex = 9; }); await page.waitForTimeout(100);
  const long = await tile(b).boundingBox(); await lift(a); await page.mouse.move(long.x + 60, 700, { steps: 6 }); await page.waitForTimeout(250);
  const grown = await tile(b).locator('.tile__body').boundingBox(); assert.ok(Math.abs(grown.x - long.x) < 40 && Math.abs(grown.y - long.y) < 60, `it swings ${grown.x - long.x}, ${grown.y - long.y}`);
  await page.mouse.up(); await naming(); await page.waitForTimeout(450);
  for (const card of await stack.all()) { const box = await card.boundingBox(); assert.ok(box.y > 0 && box.y + box.height < 900 && box.width > 90, `on screen: ${JSON.stringify(box)}`); }
  await page.keyboard.press('Escape'); await stack.first().waitFor({ state: 'detached' });
  await tile(b).evaluate((el) => { el.style.height = el.dataset.was; el.style.zIndex = ''; delete el.dataset.was; }); await page.waitForTimeout(100);

  // With the library away, it comes out for the drag, stays for the name, and
  // goes again.
  const away = () => panel.evaluate((el) => el.inert);
  await page.locator('#scope-toggle').click(); await page.waitForTimeout(400); assert.ok(await away());
  await lift(d); assert.equal(await away(), false); await over(page.locator('.topbar')); await page.mouse.up(); await page.waitForTimeout(400); assert.ok(await away());
  const [e, f] = await page.evaluate(() => App.visibleIds().filter((id) => { const r = Grid.tileHandle(id).rect(); return r.left > 280 && r.top > 60 && r.top + r.height / 2 < innerHeight - 40; }));
  await drag(e, tile(f)); await naming();
  // Typing in the name leaves the library out; neither does pressing beside it.
  await name.click(); assert.equal(await away(), false); await name.fill('Second');
  await page.mouse.click(900, 896); await naming(); assert.equal(await away(), false); await page.keyboard.press('Enter'); await until(before.length + 2); await page.waitForFunction(() => document.querySelector('#library-panel').inert);
  const second = newest(); assert.equal(store.collections.find((entry) => entry.id === second).name, 'Second');
  assert.equal(await page.locator('#detail-overlay').evaluate((el) => el.open), false);
  await page.evaluate(async (id) => { await Api.deleteCollection(id); await App.refresh(); }, second); await until(before.length + 1);
  // With less motion it all still happens, without the travelling.
  await page.emulateMedia({ reducedMotion: 'reduce' }); await drag(e, tile(f)); await naming(); await page.keyboard.press('Enter'); await until(before.length + 2); await stack.first().waitFor({ state: 'detached' });
  assert.equal(store.collections.find((entry) => entry.id === newest()).name, 'New collection'); await page.emulateMedia({ reducedMotion: null });
  await page.evaluate(async (id) => { await Api.deleteCollection(id); await App.refresh(); }, newest()); await until(before.length + 1);
  await page.locator('#scope-toggle').click(); await page.waitForTimeout(400);

  // Files from outside the page still go to the Inbox, and only files do.
  const outside = (type, file) => page.evaluate(({ type, file }) => {
    const data = new DataTransfer();
    if (file) data.items.add(new File(['x'], 'a.png', { type: 'image/png' })); else data.setData('text/plain', 'words');
    document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
    return !document.querySelector('#dropzone').hidden;
  }, { type, file });
  assert.equal(await outside('dragenter', false), false, 'text is not an image');
  assert.equal(await outside('dragenter', true), true); assert.equal(await outside('dragleave', true), false);
  assert.equal(store.images.length, images, 'nothing was copied into the library');

  await page.evaluate(async (id) => { await Api.deleteCollection(id); await App.refresh(); }, made);
  await row(made).waitFor({ state: 'detached' });
}
