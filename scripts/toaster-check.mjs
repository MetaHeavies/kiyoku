import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';

// Messages pile up at the foot of the page: the newest in front, two more
// showing behind it, all of them fanned out under the pointer. A swipe down or
// a flick dismisses one, and none leaves while it is being read.
export async function checkToaster(page) {
  const send = (text, action) => page.evaluate(([words, has]) => { Collections.toast(words, has ? { label: 'Undo', run() { window.undone = words; } } : null); }, [text, action]);
  const pile = () => page.evaluate(() => [...document.querySelectorAll('.toast')].map((el) => { const r = el.getBoundingClientRect(); return { text: el.textContent, top: r.top, bottom: r.bottom, left: r.left, width: r.width, opacity: Number(getComputedStyle(el).opacity) }; }));
  const settle = () => page.waitForTimeout(550);
  const empty = () => page.waitForFunction(() => !document.querySelector('.toast'));
  const near = (a, b, by = 1) => Math.abs(a - b) <= by;
  await page.mouse.move(20, 300);
  await empty();

  // One rises from below its own place.
  await page.evaluate(() => { window.tops = []; Collections.toast('One'); const el = document.querySelector('.toast'); const end = performance.now() + 500; (function look() { window.tops.push(el.getBoundingClientRect().top); if (performance.now() < end) requestAnimationFrame(look); })(); });
  await settle();
  const tops = await page.evaluate(() => window.tops);
  assert.ok(tops[0] - tops.at(-1) > 20, `it rises: ${tops[0]} to ${tops.at(-1)}`);
  assert.ok(tops.every((top, i) => !i || top <= tops[i - 1] + 0.5), 'and never bounces');

  // Behind the front one, each is 14px higher and 5% smaller; a fourth hides.
  for (const text of ['Two', 'Three', 'Four']) await send(text, text === 'Three');
  await settle();
  const [four, three, two, one] = await pile();
  assert.deepEqual([four.text, three.text, two.text], ['Four', 'ThreeUndo', 'Two']);
  assert.ok(near(three.width / four.width, 0.95, 0.005) && near(two.width / four.width, 0.9, 0.005));
  assert.ok(near(three.left + three.width / 2, four.left + four.width / 2));
  assert.ok(three.top < four.top && two.top < three.top); assert.equal(one.opacity, 0);
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-toasts-pile.png') });

  // Under the pointer they fan out, 14px apart, and stay past their time.
  await page.mouse.move(four.left + 40, (four.top + four.bottom) / 2); await settle();
  const open = await pile();
  assert.ok(near(open[1].width, open[0].width)); assert.ok(near(open[0].top - open[1].bottom, 14)); assert.ok(near(open[1].top - open[2].bottom, 14));
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-toasts-open.png') });
  await page.mouse.move(open[1].left + 40, open[0].top - 7); await page.waitForTimeout(4300);
  assert.equal((await pile()).length, 4, 'none leaves while it is being read, even from the gap between two');
  // The one behind can be used.
  await page.locator('.toast', { hasText: 'Three' }).getByRole('button', { name: 'Undo' }).click();
  assert.equal(await page.evaluate(() => window.undone), 'Three');
  await page.waitForFunction(() => document.querySelectorAll('.toast').length === 3);

  // A short pull springs back; a long one, or a flick, dismisses.
  const grab = async () => { const [front] = await pile(); const x = front.left + 40, y = (front.top + front.bottom) / 2; await page.mouse.move(x, y); await page.waitForTimeout(450); await page.mouse.down(); return [x, y]; };
  let [x, y] = await grab(); await page.mouse.move(x, y + 20, { steps: 4 }); await page.waitForTimeout(400);
  assert.ok((await pile())[0].top > four.top + 15, 'it follows the finger'); await page.mouse.up(); await settle();
  assert.ok(near((await pile())[0].top, four.top)); assert.equal((await pile()).length, 3);
  [x, y] = await grab(); await page.mouse.move(x, y - 60, { steps: 6 }); assert.ok((await pile())[0].top > four.top - 20, 'up resists'); await page.waitForTimeout(700); await page.mouse.up(); await settle(); assert.equal((await pile()).length, 3);
  [x, y] = await grab(); await page.mouse.move(x, y + 30, { steps: 6 }); await page.waitForTimeout(500); await page.mouse.move(x, y + 60, { steps: 6 }); await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll('.toast').length === 2);
  // The rest go by themselves once the pointer has gone.
  await page.mouse.move(20, 300); await empty();
  assert.equal(await page.locator('#toasts').evaluate((el) => el.matches(':popover-open')), false);

  // From the keyboard: Tab reaches one, which holds it there.
  await send('Kept', true); await page.locator('.toast__action').focus(); await page.keyboard.press('Shift'); await page.waitForTimeout(400);
  assert.equal(await page.locator('#toasts-live').textContent(), 'Kept', 'it is read out');
  await page.keyboard.press('Enter'); assert.equal(await page.evaluate(() => window.undone), 'Kept'); await empty();
}
