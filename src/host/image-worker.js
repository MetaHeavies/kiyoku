import sharp from 'sharp';
import { unlink } from 'node:fs/promises';
import { colourShares, SAMPLE } from '../colour.js';
import { isHeic, toJpeg } from './heic.js';

// A 24x24 grid is already needed for the colour summary. The same grid yields
// a perceptual fingerprint for near-duplicate detection, so it is computed here
// rather than thrown away: 3x3 block averages give an 8x8 luma grid, and two
// classic hashes fall out of it. aHash compares each cell to the mean;
// dHash compares horizontally adjacent cells and so survives brightness shifts.
function fingerprint(data) {
  const luma = new Float64Array(64);
  let c = '';
  for (let by = 0; by < 8; by++) {
    for (let bx = 0; bx < 8; bx++) {
      let sum = 0;
      const rgb = [0, 0, 0];
      for (let y = 0; y < 3; y++) {
        for (let x = 0; x < 3; x++) {
          const i = (((by * 3 + y) * 24) + (bx * 3 + x)) * 3;
          sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          for (let k = 0; k < 3; k++) rgb[k] += data[i + k];
        }
      }
      luma[by * 8 + bx] = sum / 9;
      for (const total of rgb) c += Math.round(total / 9).toString(16).padStart(2, '0');
    }
  }
  const mean = luma.reduce((a, b) => a + b, 0) / 64;
  const bits = (values) => {
    let hex = '';
    for (let i = 0; i < values.length; i += 4) {
      let nibble = 0;
      for (let j = 0; j < 4; j++) nibble = (nibble << 1) | (values[i + j] ? 1 : 0);
      hex += nibble.toString(16);
    }
    return hex;
  };
  const a = [];
  for (let i = 0; i < 64; i++) a.push(luma[i] > mean);
  const d = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 7; x++) d.push(luma[y * 8 + x] > luma[y * 8 + x + 1]);
  // Flat images (a plain background, a solid card) make every comparison a
  // near-tie, so their hash carries no information and matches everything.
  // Recording the spread lets the matcher refuse to trust those.
  const variance = luma.reduce((sum, v) => sum + (v - mean) ** 2, 0) / 64;
  // `c` keeps the 8x8 colour grid itself. The 56 dHash bits only record which
  // way brightness steps, so a dark screenshot and a dark portrait can share
  // them; the matcher confirms a hash match against the actual colours.
  return { a: bits(a), d: bits(d), sd: Math.round(Math.sqrt(variance) * 10) / 10, c };
}

// Colours are named pixel by pixel from a nearest-neighbour sample of the
// thumbnail; see src/colour.js.
async function colours(thumbnail, options) {
  const { data } = await sharp(thumbnail, options).flatten({ background: '#fff' }).resize(SAMPLE, SAMPLE, { fit: 'fill', kernel: 'nearest' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { family, families, shares } = colourShares(data);
  return { family, families, shares: shares.slice(0, 5) };
}

// What sharp can work with: the file itself, or a JPEG of a HEIC one beside
// the output, which goes again as soon as the work is done.
async function readable(file, output, options) {
  const metadata = await sharp(file, options).metadata();
  if (!isHeic(metadata)) return { file, metadata, done: async () => {} };
  const plain = `${output}.plain.jpg`, done = () => unlink(plain).catch(() => {});
  try {
    await toJpeg(file, plain);
    return { file: plain, metadata: { ...await sharp(plain, options).metadata(), format: 'heic' }, done };
  } catch (error) { await done(); throw error; }
}

process.on('message', async ({ input, output, maxPixels, analyze, copy, view }) => {
  let source;
  // Whoever asked ends this process at the answer, so tidying comes first.
  const answer = async (message) => { await source?.done(); process.send(message); };
  try {
    const options = { limitInputPixels: maxPixels, failOn: 'warning', pages: 1 };
    // Analyse-only: fingerprint an already-derived thumbnail. No decode of the
    // original, no write, so backfilling hashes costs a fraction of a re-ingest.
    if (analyze) {
      const { data } = await sharp(analyze, options).resize(24, 24, { fit: 'fill' }).flatten({ background: '#fff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      process.send({ result: { hash: fingerprint(data), colours: await colours(analyze, options) } });
      return;
    }
    // The whole picture as a JPEG, for a browser that cannot show a HEIC file.
    if (view) { await toJpeg(view, output); await answer({ result: true }); return; }
    // A smaller picture to hand on. Camera details, such as a place, are left out.
    if (copy) {
      source = await readable(copy, output, options);
      await sharp(source.file, { ...options, failOn: 'error' }).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 82 }).toFile(output);
      await answer({ result: true });
      return;
    }
    source = await readable(input, output, options);
    const { file, metadata } = source;
    if (!['jpeg', 'png', 'gif', 'webp', 'heic'].includes(metadata.format)) throw new Error('Supported images: JPEG, PNG, GIF, WebP and HEIC.');
    if (!metadata.width || !metadata.height || metadata.width * metadata.height > maxPixels) throw new Error('Image exceeds the pixel limit.');
    await sharp(file, options).rotate().resize({ width: 800, height: 800, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(output);
    const { data } = await sharp(output).resize(24, 24, { fit: 'fill' }).flatten({ background: '#fff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const totals = [0, 0, 0];
    const buckets = new Map();
    for (let i = 0; i < data.length; i += 3) {
      const rgb = [data[i], data[i + 1], data[i + 2]];
      rgb.forEach((value, channel) => { totals[channel] += value; });
      const key = rgb.map((value) => Math.round(value / 32) * 32).join(',');
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }
    const rgb = totals.map((sum) => Math.round(sum / (data.length / 3)));
    const [r, g, b] = rgb.map((value) => value / 255);
    const hi = Math.max(r, g, b), lo = Math.min(r, g, b), delta = hi - lo;
    let h = delta === 0 ? -1 : (hi === r ? (g - b) / delta + (g < b ? 6 : 0) : hi === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60;
    const l = (hi + lo) / 2;
    // The family filters and searches by is the largest by pixel share, not
    // the average's: the average of black and white is a grey nobody sees.
    const measured = await colours(output, options);
    const hex = (values) => '#' + values.map((value) => Math.min(255, value).toString(16).padStart(2, '0')).join('');
    const swapped = [5, 6, 7, 8].includes(metadata.orientation);
    await answer({ result: {
      metadata: { width: swapped ? metadata.height : metadata.width, height: swapped ? metadata.width : metadata.height, orientation: metadata.orientation ?? 1, format: metadata.format, frames: metadata.pages ?? 1 },
      hash: fingerprint(data),
      color: { hex: hex(rgb), ...measured, h, l, chroma: delta, strength: delta, cover: 1,
        palette: [...buckets].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([key]) => hex(key.split(',').map(Number))) },
    } });
  } catch (error) { await answer({ error: error.message }); }
});
