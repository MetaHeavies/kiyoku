import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { withAttributes } from './interface-check.mjs';

// Taking images out of a search: from the image's own menu and in select mode,
// with Undo, and only while there are words to take them out of.
export async function checkRuleOut(page, store) {
  const box = page.locator('#search-input'), card = page.locator('#tile-menu'), item = card.locator('[data-action="rule-out"]'), many = page.locator('#select-rule-out');
  const shown = (n) => page.waitForFunction((count) => App.visibleIds().length === count, n);
  const undo = page.locator('.toast[data-front="true"] .toast__action');
  const openCard = async (id) => { await page.mouse.move(0, 0); await page.locator(`.tile[data-id="${id}"]`).hover(); await page.locator('#tile-menu-button').click(); await card.waitFor(); };
  const all = await page.evaluate(() => App.visibleIds().length);
  await withAttributes(page, [['menswear'], ['menswear'], ['menswear', 'phone']], async (ids) => {
    await openCard(ids[0]); assert.ok(await item.isHidden(), 'nothing to take it out of'); await page.keyboard.press('Escape');

    await box.fill('Menswear'); await shown(3); await box.blur();
    await openCard(ids[2]); assert.equal(await item.textContent(), 'Remove from “Menswear”');
    await page.waitForTimeout(400); await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-rule-out.png') });
    await item.click(); await shown(2);
    assert.deepEqual(store.tagsOf(ids[2]), ['phone']);
    assert.ok(await page.evaluate(() => document.activeElement.matches('.tile')), 'the place is not lost');
    await undo.click(); await shown(3); assert.deepEqual(store.tagsOf(ids[2]), ['menswear', 'phone']);

    await page.keyboard.press('d'); assert.ok(await many.isVisible()); assert.ok(await many.isDisabled());
    await page.evaluate((chosen) => chosen.forEach((id) => Select.toggle(id)), ids.slice(0, 2));
    await page.waitForTimeout(600); await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-rule-out-many.png') });
    await many.click(); await shown(1); await page.waitForTimeout(600); await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-rule-out-undo.png') }); assert.equal(await page.locator('#select-count').textContent(), '0 selected');
    await page.waitForFunction(() => document.querySelector('.toast[data-front="true"]').getBoundingClientRect().bottom <= document.querySelector('#select-bar').getBoundingClientRect().top);
    await undo.click(); await shown(3); await page.keyboard.press('Escape');

    // It is about these words only.
    await openCard(ids[2]); await item.click(); await shown(2);
    await box.fill('phone'); await shown(1); await box.fill(''); await shown(all); await box.blur();
    // While selecting, the button follows the words in the box.
    await page.keyboard.press('d'); assert.ok(await many.isHidden());
    const says = (text) => page.waitForFunction((t) => { const el = document.querySelector('#select-rule-out'); return el.hidden ? t === '' : el.textContent === t; }, text);
    await box.fill('phone'); await says('Remove from “phone”'); await box.fill('menswear'); await says('Remove from “menswear”'); await box.fill(''); await says(''); await shown(all); await box.blur(); await page.keyboard.press('Escape');
    await page.evaluate((id) => Api.ruleOut('menswear', [id], false), ids[2]);

    // With no tag to take off, here found by its file name, it leaves as well.
    await box.fill('image 3'); await shown(1); await box.blur(); const [named] = await page.evaluate(() => App.visibleIds());
    await openCard(named); await item.click(); await page.waitForFunction((id) => !App.visibleIds().includes(id), named);
    await undo.click(); await shown(1); await box.fill(''); await shown(all); await box.blur();
  });
}
