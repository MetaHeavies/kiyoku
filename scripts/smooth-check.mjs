import assert from 'node:assert/strict';

// Nothing on screen may wait for a script. What moves is run by the browser,
// and a change in one place does not make every image be worked out again.
export async function checkSmooth(page) {
  const rest = (ms = 450) => page.waitForTimeout(ms), was = page.viewportSize();
  await page.evaluate(() => { for (const side of ['start', 'end']) Panels.hide(side); Grid.setVisible(App.visibleIds(), { immediate: true }); }); await rest();

  // Beside a panel the images glide without a script on every frame, and take
  // their real place at once, so they rest exactly there.
  const glide = await page.evaluate(async () => {
    const tiles = [...document.querySelectorAll('.tile')].filter((el) => el.style.display !== 'none').slice(0, 4);
    const own = () => tiles.map((el) => getComputedStyle(el).getPropertyValue('--start').trim());
    const before = own(), from = tiles.map((el) => el.getBoundingClientRect().left);
    Panels.show('start');
    const runs = tiles.map((el) => el.getAnimations().filter((run) => run.effect.getKeyframes().some((key) => 'transform' in key)).length);
    const first = tiles.map((el) => el.getBoundingClientRect().left), written = tiles.map((el) => el.style.transform);
    await new Promise((done) => setTimeout(done, 450));
    return { before, after: own(), from, first, runs, written, end: tiles.map((el) => el.style.transform), left: tiles.map((el) => el.getAnimations().length) };
  });
  assert.ok(glide.runs.every((count) => count === 1), `the browser moves the images: ${glide.runs}`);
  assert.deepEqual(glide.written, glide.end); assert.ok(glide.left.every((count) => count === 0));
  glide.first.forEach((left, i) => assert.ok(Math.abs(left - glide.from[i]) < 1, 'each starts from where it was seen'));
  assert.deepEqual(glide.after, glide.before, 'the panel’s width is not handed down to every image');

  // Turned round halfway, they go back from where they are.
  const turned = await page.evaluate(async () => {
    const tile = [...document.querySelectorAll('.tile')].find((el) => el.style.display !== 'none'), at = () => tile.getBoundingClientRect().left;
    Panels.hide('start'); await new Promise((done) => setTimeout(done, 70)); const before = at(); Panels.show('start'); const after = at();
    await new Promise((done) => setTimeout(done, 450)); Panels.hide('start'); return Math.abs(before - after);
  });
  assert.ok(turned < 1, `no jump when turned round: ${turned}`); await rest();

  // An image that arrives out of sight does not fade in for nobody.
  const fades = await page.evaluate(async () => {
    const seen = []; const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) { seen.push(this); return animate.apply(this, args); };
    document.addEventListener('transitionrun', (event) => seen.push(event.target), true);
    const tiles = [...document.querySelectorAll('.tile')].filter((el) => el.style.display !== 'none'), here = tiles[0].querySelector('img'), away = tiles.at(-1);
    const load = (img) => { img.classList.remove('tile__img--loaded'); img.dispatchEvent(new Event('load')); };
    const top = away.getBoundingClientRect().top + scrollY; document.body.style.minHeight = '9000px';
    load(here); const near = seen.includes(here); scrollTo(0, 6000); await new Promise((done) => setTimeout(done, 500));
    seen.length = 0; load(here); await new Promise((done) => setTimeout(done, 60)); const far = seen.includes(here);
    document.body.style.minHeight = ''; scrollTo(0, 0); Element.prototype.animate = animate;
    return { near, far, top };
  });
  assert.equal(fades.near, true, 'in sight it fades in'); assert.equal(fades.far, false, 'out of sight it does not'); await rest();

  // Images far from the window sleep, so a big library costs no more than a
  // small one. They are in place when the page or the keyboard gets to them.
  await page.setViewportSize({ width: 1280, height: 110 }); await rest(600);
  const far = await page.evaluate(async () => {
    const asleep = (id) => getComputedStyle(document.querySelector(`.tile[data-id="${id}"]`)).display === 'none', pause = () => new Promise((done) => setTimeout(done, 300));
    const ids = App.visibleIds().sort((a, b) => Grid.tileHandle(a).rect().top - Grid.tileHandle(b).rect().top), first = ids[0], last = ids.at(-1);
    const said = Grid.tileHandle(last).rect(), before = [asleep(first), asleep(last)];
    scrollTo(0, document.documentElement.scrollHeight); await pause();
    const real = document.querySelector(`.tile[data-id="${last}"]`).getBoundingClientRect(), after = [asleep(first), asleep(last)], drift = Math.abs(real.top + scrollY - said.top) + Math.abs(real.left - said.left);
    scrollTo(0, 0); await pause(); Current.set(last, { reveal: true }); await pause();
    const reached = document.querySelector(`.tile[data-id="${last}"]`).getBoundingClientRect(), seen = reached.height > 0 && reached.top < innerHeight && reached.bottom > 0;
    Current.set(null); scrollTo(0, 0); await pause(); return { before, after, drift, seen };
  });
  assert.deepEqual([far.before, far.after], [[false, true], [true, false]], 'only the images near the window are awake'); assert.ok(far.drift < 1, `in place when it wakes: ${far.drift}`); assert.ok(far.seen);
  await page.setViewportSize(was); await rest(600);

  // The opened image flies without a script too.
  const flight = await page.evaluate(async () => {
    Detail.open(App.visibleIds()[0]); await new Promise((done) => setTimeout(done, 60));
    const panel = document.querySelector('.detail'), runs = panel.getAnimations().filter((run) => run.effect.getKeyframes().some((key) => 'transform' in key)).length;
    await new Promise((done) => setTimeout(done, 900)); Detail.close({ immediate: true }); return runs;
  });
  assert.equal(flight, 1, 'the browser moves the opened image'); await rest();

  // An image larger than the screen is shown as a copy no larger than it, or
  // handing over all of it holds up the page. The original stays underneath a
  // right click, and a smaller image is shown as it is.
  const shown = await page.evaluate(async () => {
    const pause = (ms) => new Promise((done) => setTimeout(done, ms)), bySize = [...App.state.images].sort((a, b) => a.width * a.height - b.width * b.height);
    const look = async (image) => {
      Detail.open(image.id); await pause(1500);
      const layers = [...document.querySelectorAll('.detail__media .detail__img')].filter((el) => el.id !== 'detail-img-lo' && getComputedStyle(el).opacity === '1');
      const top = layers[0], probe = new OffscreenCanvas(1, 1).getContext('2d'); if (top) probe.drawImage(top, 0, 0, 1, 1);
      const result = { layers: layers.length, tag: top?.tagName, width: top?.naturalWidth ?? top?.width, height: top?.naturalHeight ?? top?.height, painted: probe.getImageData(0, 0, 1, 1).data[3], original: document.getElementById('detail-img').src.endsWith(image.filename), own: [image.width, image.height] };
      Detail.close({ immediate: true }); await pause(100); return result;
    };
    return { large: await look(bySize.at(-1)), small: await look(bySize[0]), screen: [screen.width * devicePixelRatio, screen.height * devicePixelRatio] };
  });
  const { large, small } = shown;
  assert.ok(large.own[0] > shown.screen[0] || large.own[1] > shown.screen[1], 'the check has an image larger than the screen');
  assert.ok(large.width <= shown.screen[0] && large.height <= shown.screen[1], `no larger than the screen: ${large.width} × ${large.height}`);
  assert.ok(Math.abs(large.width / large.height - large.own[0] / large.own[1]) < 0.01, 'in its own shape');
  assert.deepEqual([large.layers, large.painted, large.original], [1, 255, true]);
  assert.deepEqual([small.layers, small.tag, small.width, small.painted], [1, 'IMG', small.own[0], 255]); await rest();

  // Typing on does not read every image's words again.
  const split = await page.evaluate(async () => {
    const input = document.getElementById('search-input'), wordsIn = Match.wordsIn; let count = 0;
    const type = async (words) => { input.value = words; input.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((done) => setTimeout(done, 200)); };
    await type('p'); Match.wordsIn = (text) => { count++; return wordsIn(text); }; await type('ph');
    Match.wordsIn = wordsIn; await type(''); input.blur(); return count;
  });
  assert.equal(split, 0, `words split again: ${split}`);
  await page.setViewportSize(was); await rest();
}
