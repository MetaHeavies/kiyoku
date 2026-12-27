import assert from 'node:assert/strict';

// What moved, as the browser reports it: "filters-menu clip-path".
const watch = (page) => page.evaluate(() => {
  if (window.motionSeen) return;
  window.motionSeen = [];
  const note = (event, what) => window.motionSeen.push(`${event.target.id || event.target.classList[0] || event.target.tagName}${event.pseudoElement} ${what}`);
  document.addEventListener('transitionrun', (event) => note(event, event.propertyName), true);
  document.addEventListener('animationstart', (event) => note(event, `@${event.animationName}`), true);
});
const during = async (page, act, ms = 450) => {
  await page.evaluate(() => { window.motionSeen.length = 0; });
  await act(); await page.waitForTimeout(ms);
  return page.evaluate(() => [...new Set(window.motionSeen)]);
};
const has = (seen, what) => assert.ok(seen.includes(what), `${what} missing from: ${seen.join(', ') || 'nothing'}`);
const still = (seen, who) => assert.deepEqual(seen.filter((entry) => entry.startsWith(who) && /(transform|translate|scale|rotate|clip-path)$/.test(entry)), [], `${who} stays put`);
const away = (page) => page.mouse.click(640, 895);

// Menus, panels and messages come from somewhere and go back there; the
// keyboard waits for nothing; less motion keeps the fades and drops the moves.
export async function checkMotion(page) {
  await watch(page);

  // A menu in the top bar unrolls from the button it is joined to.
  has(await during(page, () => page.locator('#filters-toggle').click()), 'filters-menu clip-path');
  has(await during(page, () => away(page)), 'filters-menu clip-path');
  assert.ok(await page.locator('#filters-menu').isHidden(), 'and is gone afterwards');
  // On its way out nothing inside it shifts, and its button stays part of it.
  const leaving = (id, open, close) => page.evaluate(async ([target, first, last]) => {
    const el = document.getElementById(target), rows = () => { const top = el.getBoundingClientRect().top; return [...el.children].map((child) => Math.round(child.getBoundingClientRect().top - top)); };
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    el[first](); await new Promise((done) => setTimeout(done, 400)); const before = rows(), button = document.querySelector(`[popovertarget="${target}"]`);
    el[last](); await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
    const during = rows(), joined = button?.hasAttribute('data-open') ?? null; await new Promise((done) => setTimeout(done, 400));
    return { before, during, joined, after: button?.hasAttribute('data-open') ?? null };
  }, [id, open, close]);
  const menu = await leaving('filters-menu', 'showPopover', 'hidePopover');
  assert.deepEqual(menu.during, menu.before); assert.equal(menu.joined, true, 'the button keeps its shade until the menu is gone'); assert.equal(menu.after, false);
  const panel = await leaving('settings-dialog', 'showModal', 'close'); assert.deepEqual(panel.during, panel.before);
  // From the keyboard it is simply there, and simply gone.
  await page.locator('#filters-toggle').focus();
  let seen = await during(page, () => page.keyboard.press('Enter'));
  assert.ok(await page.locator('#filters-menu').isVisible()); still(seen, 'filters-menu');
  seen = await during(page, () => page.keyboard.press('Escape'));
  assert.ok(await page.locator('#filters-menu').isHidden()); still(seen, 'filters-menu');
  // Closed and opened again at once, it ends up open and whole.
  await page.locator('#filters-toggle').click(); await page.locator('#filters-toggle').click(); await page.locator('#filters-toggle').click(); await page.waitForTimeout(300);
  assert.ok(await page.locator('#filters-menu').evaluate((el) => el.matches(':popover-open') && el.getAnimations().length === 0));
  await away(page); await page.waitForTimeout(250);

  // The plus has no edge to join: its menu grows from the corner by it.
  seen = await during(page, () => page.locator('.topbar__add').click());
  has(seen, 'add-menu opacity'); has(seen, 'add-menu transform');
  assert.equal(await page.locator('#add-menu').evaluate((el) => { const [x, y] = getComputedStyle(el).transformOrigin.split(' ').map(parseFloat); return y === 0 && Math.round(x) === el.offsetWidth; }), true, 'from the top right corner');
  await away(page); await page.waitForTimeout(250);

  // A message rises into place and leaves faster than it came.
  seen = await during(page, () => page.evaluate(() => Collections.toast('Hello', { label: 'Undo', run() {} })));
  has(seen, 'toast opacity'); has(seen, 'toast transform');
  has(await during(page, () => page.locator('.toast[data-front="true"] .toast__action').click()), 'toast opacity');

  // Settings slides, and the page behind it dims rather than snapping dark.
  seen = await during(page, () => page.locator('#settings-open').click());
  has(seen, 'settings-dialog transform'); has(seen, 'settings-dialog::backdrop opacity');
  seen = await during(page, () => page.locator('#settings-close').click());
  has(seen, 'settings-dialog transform'); has(seen, 'settings-dialog::backdrop opacity');

  // Nothing keeps a hand-typed curve, and nothing starts slowly.
  const css = await page.evaluate(() => fetch('/css/styles.css').then((res) => res.text()));
  assert.deepEqual(css.split('\n').filter((line) => line.includes('cubic-bezier(') && !/^\s*--ease/.test(line)), []);
  assert.ok(!/transition:\s*all|ease-in[ ,;]/.test(css));

  // Less motion: fades stay, moves go.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  seen = await during(page, () => page.locator('#filters-toggle').click()); has(seen, 'filters-menu opacity'); still(seen, 'filters-menu');
  await away(page); await page.waitForTimeout(250);
  seen = await during(page, () => page.locator('#settings-open').click()); has(seen, 'settings-dialog opacity'); still(seen, 'settings-dialog');
  await page.locator('#settings-close').click(); await page.waitForTimeout(250);
  seen = await during(page, () => page.evaluate(() => Collections.toast('Hello'))); has(seen, 'toast opacity'); still(seen, 'toast');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForFunction(() => !document.querySelector('.toast'));

  // Images a filter brings back fade in beside the ones that move over. Typing
  // in the search redraws at once: it happens with every letter.
  const fades = (how) => page.evaluate(async (by) => {
    const input = document.querySelector('#search-input'), seen = new Set();
    if (by === 'filter') document.querySelector('.query__shape[aria-pressed="true"]').click();
    else { input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); }
    for (const end = performance.now() + 600; performance.now() < end;) { await new Promise(requestAnimationFrame); for (const el of document.querySelectorAll('.tile')) if (el.style.display !== 'none' && Number(getComputedStyle(el).opacity) < 0.9) seen.add(el.dataset.id); }
    return seen.size;
  }, how);
  const all = await page.evaluate(() => App.visibleIds().length);
  await page.locator('.query__shape').nth(1).click(); await page.waitForFunction((n) => App.visibleIds().length < n, all); await page.waitForTimeout(300);
  assert.ok(await fades('filter') > 0, 'filtered images fade back in');
  await page.locator('#search-input').fill('personal'); await page.waitForFunction(() => App.visibleIds().length === 1); await page.waitForTimeout(300);
  assert.equal(await fades('typing'), 0, 'typing waits for nothing');
  await page.waitForFunction(() => App.visibleIds().every((id) => getComputedStyle(document.querySelector(`.tile[data-id="${id}"]`)).opacity === '1'));
}
