import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';

// Notes on an opened image, with the pointer and with the keyboard: adding,
// reading, changing, moving and deleting, and that nothing written is lost.
export async function checkNotes(page, store) {
  const [id, next] = await page.evaluate(() => App.visibleIds());
  const card = page.locator('#note-card'), field = page.locator('#note-field'), dots = page.locator('.note-dot'), add = page.locator('#note-add'), words = page.locator('#note-text');
  const isOpen = () => page.evaluate(() => document.querySelector('#detail-overlay').matches(':modal'));
  const landed = () => page.waitForSelector('#notes[data-shown]', { state: 'attached' });
  const open = async (image = id) => { await page.evaluate((one) => Detail.open(one), image); await landed(); await page.waitForTimeout(250); };
  const gone = () => page.waitForFunction(() => document.querySelector('#detail-overlay').hidden);
  const spot = async (x, y) => { const box = await page.locator('.detail').boundingBox(); return [box.x + box.width * x, box.y + box.height * y]; };
  const press = async (x, y) => page.mouse.click(...await spot(x, y));
  const centre = async (n) => { const [dot, box] = [await dots.nth(n).boundingBox(), await page.locator('.detail').boundingBox()]; return [(dot.x + dot.width / 2 - box.x) / box.width, (dot.y + dot.height / 2 - box.y) / box.height]; };
  const near = (a, b, what) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) < 0.012, `${what}: ${a} is not ${b}`));
  const focused = (selector) => page.evaluate((one) => document.activeElement.matches(one), selector);
  const saved = () => store.notesOf(id).map((note) => note.text);
  const until = async (texts) => { for (let i = 0; i < 60 && JSON.stringify(saved()) !== JSON.stringify(texts); i++) await page.waitForTimeout(50); assert.deepEqual(saved(), texts); };
  const picture = (name) => page.screenshot({ path: path.join(tmpdir(), `kiyoku-notes-${name}.png`) });
  const undo = page.locator('.toast[data-front="true"] .toast__action');

  // Adding: the press that would close the image places a note instead.
  await open(); await add.click(); assert.equal(await add.getAttribute('aria-pressed'), 'true');
  await press(0.3, 0.4); assert.ok(await isOpen(), 'the image stays'); assert.ok(await focused('#note-field')); await page.waitForTimeout(250); await picture('writing');
  await press(0.2, 0.6); assert.equal(await dots.count(), 1, 'an empty note goes where you press next'); near(await centre(0), [0.2, 0.6], 'the new place');
  await field.pressSequentially('Love this'); await page.keyboard.press('Shift+Enter'); await field.pressSequentially('<b>fabric</b>'); await page.keyboard.press('Enter');
  await until(['Love this\n<b>fabric</b>']); await card.waitFor({ state: 'hidden' });
  assert.ok(await focused('.note-dot')); assert.equal(await add.getAttribute('aria-pressed'), 'false'); near([store.notesOf(id)[0].x, store.notesOf(id)[0].y], [0.2, 0.6], 'kept');
  assert.equal(await dots.first().getAttribute('aria-label'), 'Note 1: Love this\n<b>fabric</b>');

  // Solid black on any image, large enough to read, with its number in the middle.
  await page.mouse.move(2, 2);
  const look = await dots.first().evaluate((el) => {
    const css = getComputedStyle(el), box = el.getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(el); const words = range.getBoundingClientRect();
    return { back: css.backgroundColor, image: css.backgroundImage, border: css.borderTopWidth, size: [box.width, box.height], off: [words.left + words.width / 2 - box.left - box.width / 2, words.top + words.height / 2 - box.top - box.height / 2] };
  });
  assert.deepEqual([look.back, look.image, look.border, ...look.size], ['rgb(0, 0, 0)', 'none', '0px', 30, 30]); assert.ok(look.off.every((by) => Math.abs(by) < 0.3), `the number is off by ${look.off}`);

  // Its spot holds in another window size, and the card never leaves the window.
  const was = page.viewportSize(); await page.setViewportSize({ width: 820, height: 600 }); await page.waitForTimeout(500); near(await centre(0), [0.2, 0.6], 'a smaller window');
  await page.setViewportSize(was); await page.waitForTimeout(500);
  await dots.first().click(); assert.equal(await words.textContent(), 'Love this\n<b>fabric</b>'); assert.equal(await words.locator('b').count(), 0, 'code is text');
  await press(0.8, 0.8); assert.ok(await isOpen(), 'elsewhere closes the card'); assert.ok(await card.isHidden()); await press(0.8, 0.8); await gone();

  // Words that are not saved hold everything back.
  await open(); await page.keyboard.press('n'); await press(0.98, 0.97); await field.fill('Half a thought');
  const box = await card.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= was.width && box.y >= 0 && box.y + box.height <= was.height, 'inside the window');
  const still = async (what) => { assert.ok(await isOpen(), what); assert.equal(await field.inputValue(), 'Half a thought', what); assert.ok(await focused('#note-field'), what); };
  await press(0.2, 0.2); await still('pressing elsewhere');
  await page.locator('.detail').evaluate((el) => el.focus()); await page.keyboard.press('ArrowRight'); await still('the arrow keys');
  await page.locator('.detail__bar [data-close]').click(); await still('Close');
  await page.locator('#detail-info-toggle').click(); await still('Details'); assert.equal(await page.locator('#detail-info-toggle').getAttribute('aria-expanded'), 'false');
  await page.mouse.click(5, 400); await still('beside the image');
  await page.evaluate(() => App.refresh()); await still('a refresh');
  // One that can't be saved stays, with the reason.
  await page.route('**/api/images/*/notes', (route) => route.abort()); await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('#note-problem').hidden); await still('a failed save'); assert.match(await page.locator('#note-problem').textContent(), /couldn’t be saved/); await picture('problem');
  // A new version of the page waits until the words are safe, then loads.
  await page.evaluate(() => { window.before = true; App.events.dispatchEvent(new MessageEvent('build', { data: '"newer"' })); }); await page.waitForTimeout(1200); await still('a new version of the page');
  await page.unroute('**/api/images/*/notes'); await page.keyboard.press('Enter'); await until(['Love this\n<b>fabric</b>', 'Half a thought']);
  await page.waitForFunction(() => !window.before && window.App?.state.images.length > 1); await open();

  // Escape does one thing at a time.
  await dots.nth(1).click(); await words.click(); await field.fill('Changed my mind'); await page.keyboard.press('Escape');
  assert.equal(await words.textContent(), 'Half a thought'); assert.ok(await card.isVisible()); await page.keyboard.press('Escape'); assert.ok(await card.isHidden()); assert.ok(await isOpen()); assert.ok(await focused('.note-dot'));
  await page.keyboard.press('n'); await page.keyboard.press('Escape'); assert.equal(await add.getAttribute('aria-pressed'), 'false'); assert.ok(await isOpen());
  await page.keyboard.press('n'); await press(0.5, 0.2); await field.fill('Throw away'); await page.keyboard.press('Escape'); assert.equal(await dots.count(), 2); assert.ok(await isOpen());
  await page.keyboard.press('Escape'); await gone();

  // By keyboard alone.
  await open(); await page.keyboard.press('n'); await page.keyboard.press('Enter'); assert.ok(await focused('#note-field'), 'N, then Enter'); near(await centre(2), [0.5, 0.5], 'the middle');
  await page.keyboard.type('Third'); await page.keyboard.press('Enter'); await until(['Love this\n<b>fabric</b>', 'Half a thought', 'Third']); await card.waitFor({ state: 'hidden' });
  const showing = await page.locator('#detail-img-lo').getAttribute('src');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight'); near(await centre(2), [0.55, 0.5], 'the arrows move it');
  assert.equal(await page.locator('#detail-img-lo').getAttribute('src'), showing, 'and not the image');
  for (let i = 0; i < 60 && store.notesOf(id)[2].x < 0.54; i++) await page.waitForTimeout(50); near([store.notesOf(id)[2].x], [0.55], 'and it is kept');
  await page.keyboard.press('Enter'); assert.ok(await card.isVisible()); await page.keyboard.press('Enter'); assert.ok(await card.isHidden());

  // Changing, and moving with the pointer, never off the image.
  await dots.nth(1).click(); await words.click(); await field.fill('A whole thought'); await page.locator('#note-form [type="submit"]').click(); await until(['Love this\n<b>fabric</b>', 'A whole thought', 'Third']); await card.waitFor({ state: 'hidden' });
  const drag = async (n, x, y) => { const dot = await dots.nth(n).boundingBox(); await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2); await page.mouse.down(); await page.mouse.move(...await spot(0.5, 0.5), { steps: 4 }); await page.mouse.move(...await spot(x, y), { steps: 4 }); await page.mouse.up(); };
  await drag(0, 0.7, 0.3); near(await centre(0), [0.7, 0.3], 'dragged'); assert.ok(await card.isHidden(), 'dragging opens nothing');
  await drag(1, 1.2, 0.5); near(await centre(1), [1, 0.5], 'held at the edge'); await page.waitForTimeout(300); near([store.notesOf(id)[1].x, store.notesOf(id)[0].x], [1, 0.7], 'both are kept');

  // An image that changes in the middle of a drag lets go of the dot.
  const [from, to] = [await spot(0.7, 0.3), await spot(0.4, 0.3)]; await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps: 4 });
  await page.locator('.detail').evaluate((el) => el.focus()); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft'); await page.mouse.up(); near(await centre(0), [0.7, 0.3], 'let go');
  const third = await centre(2); await page.mouse.move(...await spot(...third)); await page.mouse.move(...await spot(0.2, 0.2), { steps: 3 }); near(await centre(0), [0.7, 0.3], 'and not picked up again');

  // Another window over the image keeps Escape and N to itself.
  await page.keyboard.press('n'); await press(0.3, 0.15); await field.fill('Keep me');
  await page.evaluate(() => { const other = document.createElement('dialog'); other.id = 'other'; other.innerHTML = '<button>x</button>'; document.body.append(other); other.showModal(); });
  await page.keyboard.press('n'); await page.keyboard.press('Escape'); assert.ok(await page.evaluate(() => !document.querySelector('#other').open), 'it closes'); assert.equal(await field.inputValue(), 'Keep me'); assert.ok(await card.isVisible());
  await page.evaluate(() => document.querySelector('#other').remove()); await field.focus(); await page.keyboard.press('Escape'); assert.equal(await dots.count(), 3);

  // Moved and deleted at once, it comes back where it was moved to.
  await dots.nth(2).click(); await page.keyboard.press('Shift+ArrowDown'); await page.locator('#note-delete').click(); await until(['Love this\n<b>fabric</b>', 'A whole thought']); await undo.click();
  await page.waitForFunction(() => document.querySelectorAll('.note-dot').length === 3); near(await centre(2), [third[0], third[1] + 0.05], 'its new place'); await page.waitForTimeout(600);

  // Deleting closes the numbers up, and Undo opens them again.
  await dots.nth(1).click(); await page.waitForTimeout(250); await picture('reading'); await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await page.waitForTimeout(150); await picture('dark'); await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; }); await page.locator('#note-delete').click(); await until(['Love this\n<b>fabric</b>', 'Third']); await page.waitForFunction(() => document.querySelectorAll('.note-dot').length === 2);
  assert.deepEqual(await dots.allTextContents(), ['1', '2']); assert.equal(await page.evaluate(() => document.activeElement.textContent), '2', 'the next one has the keyboard');
  await undo.click(); await until(['Love this\n<b>fabric</b>', 'A whole thought', 'Third']); await page.waitForFunction(() => document.querySelectorAll('.note-dot').length === 3); assert.match(await dots.nth(1).getAttribute('aria-label'), /^Note 2: A whole/);

  // A refresh that set out before a change does not bring the old notes back.
  let let_go, asked; const held = new Promise((done) => { let_go = done; }), left = new Promise((done) => { asked = done; });
  await page.route('**/api/state', async (route) => { const response = await route.fetch(); asked(); await held; await route.fulfill({ response }); }, { times: 1 });
  const late = page.evaluate(() => App.refresh()); await left;
  await page.keyboard.press('n'); await press(0.2, 0.8); await field.fill('Fourth'); await page.keyboard.press('Enter'); await card.waitFor({ state: 'hidden' });
  let_go(); await late; assert.equal(await dots.count(), 4); await page.unroute('**/api/state');

  // The list in Details, over the image and beside the grid.
  await page.locator('#detail-info-toggle').click(); await page.waitForTimeout(400); assert.equal(await page.locator('#detail-notes button').count(), 4);
  // Add note in Details: the next press on the image places it.
  const plus = page.locator('#detail-note-add'); await plus.click(); assert.equal(await add.getAttribute('aria-pressed'), 'true'); await press(0.4, 0.3); await card.waitFor(); await page.keyboard.press('Escape'); assert.equal(await dots.count(), 4, 'nothing written, nothing kept');
  await page.locator('#detail-notes button').nth(1).click(); assert.equal(await words.textContent(), 'A whole thought'); await page.waitForTimeout(250); await picture('details');
  const [beside, drawer] = [await card.boundingBox(), await page.locator('#detail-drawer').boundingBox()]; assert.ok(beside.x + beside.width <= drawer.x, 'not under the panel');
  await page.keyboard.press('Escape'); assert.ok(await card.isHidden()); await page.keyboard.press('Escape'); assert.ok(await isOpen()); await page.keyboard.press('Escape'); await gone();
  await page.evaluate((one) => { Current.set(one); Panels.show('end'); }, id); await page.waitForTimeout(400); await page.locator('#detail-notes button').first().click(); await landed(); await card.waitFor(); assert.match(await words.textContent(), /^Love this/);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); if (await isOpen()) await page.keyboard.press('Escape'); await gone(); await page.evaluate((one) => { Current.set(one); Panels.show('end'); }, id); await page.waitForTimeout(400);
  await plus.click(); await landed(); assert.equal(await add.getAttribute('aria-pressed'), 'true', 'beside the grid it opens the image first'); await page.keyboard.press('Escape'); assert.equal(await add.getAttribute('aria-pressed'), 'false'); assert.ok(await isOpen()); await dots.first().click(); await card.waitFor();

  // Another image has its own, and the dots are only there while it rests.
  await page.keyboard.press('Escape'); await page.locator('.detail').evaluate((el) => el.focus()); await page.keyboard.press('ArrowRight'); assert.equal(await dots.count(), 0); await page.keyboard.press('ArrowLeft'); assert.equal(await dots.count(), 4);
  await page.keyboard.press('Escape'); await gone(); await page.evaluate(() => { Panels.hide('end'); Current.set(null); }); await page.waitForTimeout(400);
  const flying = await page.evaluate(async (one) => {
    const layer = document.querySelector('#notes'), pause = (ms) => new Promise((done) => setTimeout(done, ms)), seen = () => getComputedStyle(layer).visibility;
    Detail.open(one); await pause(60); const out = seen(); await pause(1200); const there = seen(); Detail.close(); const back = seen(); await pause(1200); return [out, there, back];
  }, id);
  assert.deepEqual(flying, ['hidden', 'visible', 'hidden']);

  // In the grid: a mark with the number, which is read out too. And in search.
  const mark = page.locator(`.tile[data-id="${id}"] .tile__notes`); assert.equal(await mark.textContent(), '4'); assert.equal(await page.locator('.tile__notes').count(), 1);
  assert.equal(await page.locator(`.tile[data-id="${id}"]`).getAttribute('aria-description'), '4 notes'); await picture('grid');
  const input = page.locator('#search-input'); await input.fill('fabric'); await page.waitForFunction((one) => App.visibleIds().length === 1 && App.visibleIds()[0] === one, id); await input.fill(''); await input.blur(); await page.waitForFunction(() => App.visibleIds().length > 1);

  // An image that is taken out while it is open takes its note card along.
  await open(next); await page.keyboard.press('n'); await press(0.5, 0.5); await field.fill('Too late');
  const { undo: token } = await page.evaluate((one) => Api.removeImages([one]), next); await page.evaluate(() => App.refresh()); await gone(); assert.ok(await card.isHidden());
  await page.evaluate(async (one) => { await Api.restoreImages(one); await App.refresh(); }, token);

  store.transaction(() => { for (const note of store.notesOf(id)) store.removeNote(id, note.id); }); await page.evaluate(() => App.refresh());
  assert.equal(await page.locator('.tile__notes').count(), 0); assert.equal(await page.locator(`.tile[data-id="${id}"]`).getAttribute('aria-description'), null);
}
