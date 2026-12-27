import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';

export async function checkDetailMotion(page) {
  assert.equal(await page.locator('.detail__close').count(), 0);
  const opening = await page.evaluate(async () => {
    const tile = document.querySelector('.tile');
    tile.focus();
    const neighbours = [...document.querySelectorAll('.tile')].filter((el) => el !== tile);
    const bases = neighbours.map((el) => el.getBoundingClientRect().toJSON());
    tile.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    const frames = [], start = performance.now();
    while (performance.now() - start < 750) {
      await new Promise(requestAnimationFrame);
      const subject = document.querySelector('.detail').getBoundingClientRect();
      frames.push({ time: performance.now() - start, width: subject.width,
        offsets: neighbours.map((el, i) => {
          const body = el.firstElementChild.getBoundingClientRect(), outer = el.getBoundingClientRect();
          return { x: body.left - outer.left, y: body.top - outer.top,
            layoutDrift: Math.hypot(outer.left - bases[i].left, outer.top - bases[i].top) };
        }) });
    }
    return frames;
  });
  const lastWidth = opening.at(-1).width, largest = Math.max(...opening.map((frame) => frame.width));
  assert.ok(largest > lastWidth + .05 && largest < lastWidth * 1.02, 'one small image overshoot');
  const displacement = Math.max(...opening.flatMap((frame) => frame.offsets.map(({ x, y }) => Math.hypot(x, y))));
  assert.ok(displacement > 1 && displacement < 18, 'bounded, visible local pressure wave');
  assert.ok(opening.every((frame) => frame.offsets.every(({ layoutDrift }) => layoutDrift < .1)), 'pulse never changes masonry geometry');
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-motion-desktop.png') });
  await page.getByRole('button', { name: 'Close image', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#detail-overlay').open && [...document.querySelectorAll('.tile__body')].every((el) => !el.style.translate));
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains('tile')));

  // Reverse during the expansion, then reopen during the return. Neither
  // command may teleport the rendered image or leave a stale close callback.
  const continuity = await page.evaluate(async () => {
    const id = App.visibleIds()[0], panel = document.querySelector('.detail');
    const rect = () => { const r = panel.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    Detail.open(id); await wait(85);
    const beforeClose = rect(); document.querySelector('.detail__image-close').click(); const afterClose = rect();
    await wait(45);
    const beforeReopen = rect(); Detail.open(id); const afterReopen = rect();
    await wait(850);
    return { beforeClose, afterClose, beforeReopen, afterReopen, open: document.querySelector('#detail-overlay').open };
  });
  for (const [before, after] of [[continuity.beforeClose, continuity.afterClose], [continuity.beforeReopen, continuity.afterReopen]]) {
    assert.ok(before.every((value, i) => Math.abs(value - after[i]) < 1), `interruption stays continuous: ${JSON.stringify({ before, after })}`);
  }
  assert.ok(continuity.open, 'old close cannot hide a reopened image');
  await page.getByRole('button', { name: 'Close image', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('#detail-overlay').open);
  // Changing the OS preference while in flight must clear both subject and neighbours.
  await page.locator('.tile').first().dispatchEvent('dblclick', { detail: 2 });
  // The media change event reaches the page a task after emulateMedia
  // resolves, so wait for its effect rather than reading it immediately.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => !document.querySelector('.detail--flying') &&
    [...document.querySelectorAll('.tile__body')].every((el) => !el.style.translate), null, { timeout: 1000 });
  await page.getByRole('button', { name: 'Close image', exact: true }).click();
  assert.equal(await page.locator('#detail-overlay').evaluate((el) => el.open), false);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  console.log(`Motion checks: ${displacement.toFixed(1)}px peak neighbour movement; ${((largest / lastWidth - 1) * 100).toFixed(2)}% image overshoot; continuous reversal, keyboard close and reduced motion passed.`);
}
