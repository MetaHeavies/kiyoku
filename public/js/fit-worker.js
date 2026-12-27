// Makes a copy of an image that just fills the screen. It runs beside the page,
// because shrinking a large image takes long enough to hold the page up.
self.addEventListener('message', async ({ data: { url, width } }) => {
  try {
    const answer = await fetch(url);
    if (!answer.ok) throw new Error('No image.');
    const bitmap = await createImageBitmap(await answer.blob(), { resizeWidth: width, resizeQuality: 'high' });
    self.postMessage({ bitmap }, [bitmap]);
  } catch (error) {
    self.postMessage({ problem: error.message });
  }
});
