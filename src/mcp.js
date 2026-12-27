import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

// Offers the tools at one address, by the protocol agents share. Every
// request gets a server of its own, so nothing is remembered in between.
export function offer(agents, version) {
  const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const answer = (run) => async (input) => {
    // What went wrong could name a place on this computer, so it stays here.
    const { text, image, failed } = await Promise.resolve().then(() => run(input)).catch((error) => { console.error('An agent’s request failed:', error); return { text: 'Kiyoku couldn’t do that now. Try again.', failed: true }; });
    return { content: [{ type: 'text', text }, ...(image ? [{ type: 'image', data: image.toString('base64'), mimeType: 'image/jpeg' }] : [])], ...(failed && { isError: true }) };
  };
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'kiyoku', version });
    server.registerTool('list_collections', { title: 'List collections', annotations, description: 'Lists the image collections in Kiyoku, with how many images each holds and what it is for.' }, answer(() => agents.listCollections()));
    server.registerTool('open_collection', {
      title: 'Open a collection', annotations,
      description: 'Reads one collection: its brief, and each image with its id, description, tags, colors and the notes on it. Look at the images themselves with view_image before drawing conclusions about style.',
      inputSchema: z.object({ name: z.string().max(200).describe('The name of the collection'), from: z.number().int().min(1).optional().describe('The image to start at, when an earlier answer said there are more') }),
    }, answer(agents.openCollection));
    server.registerTool('view_image', { title: 'Look at an image', annotations, description: 'Shows one image, with the notes on it.', inputSchema: z.object({ id: z.string().max(100).describe('The id that open_collection or search_library gave') }) }, answer(agents.viewImage));
    const day = z.iso.date().optional();
    server.registerTool('search_library', {
      title: 'Search the library', annotations,
      description: 'Finds images anywhere in the library by words in their tags, colors, descriptions, notes, file names and the text in them, by date, or both. It matches words, not meaning, so try a few short searches with different words. Works only when the person has switched it on.',
      inputSchema: z.object({ query: z.string().max(300).optional().describe('One to three words. An image has to have all of them'), after: day.describe('The first day, as YYYY-MM-DD'), before: day.describe('The last day, as YYYY-MM-DD'), from: z.number().int().min(1).optional().describe('The image to start at, when an earlier answer said there are more') }),
    }, answer(agents.searchLibrary));
    server.registerTool('create_collection', {
      title: 'Create a collection', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      description: 'Makes a new collection, such as a mood board, from images in the library. Look at them with view_image first and choose the ones that fit. It can\'t change a collection that is already there. Works only when the person has switched it on.',
      inputSchema: z.object({ name: z.string().max(200).describe('A short name that no collection has yet'), images: z.array(z.string().max(100)).min(1).max(500).describe('The ids of the images, in order') }),
    }, answer(agents.createCollection));
    return server;
  });
  // The package speaks in web requests, and Express has already read the body.
  return async (req, res) => {
    const headers = new Headers(Object.entries(req.headers).flatMap(([name, value]) => [value].flat().map((one) => [name, one])));
    headers.delete('content-length');
    // An agent that leaves is let go at once, so its place comes free.
    const left = new AbortController();
    res.on('close', () => left.abort());
    const reply = await handler.fetch(new Request(`http://${req.get('host')}${req.originalUrl}`, { method: req.method, headers, signal: left.signal, ...(req.method === 'POST' && { body: JSON.stringify(req.body) }) }));
    res.status(reply.status);
    reply.headers.forEach((value, name) => res.set(name, value));
    res.set('Cache-Control', 'no-store').flushHeaders();
    if (!reply.body) { res.end(); return; }
    // Passed on as it comes: an agent may keep listening for as long as it likes.
    await pipeline(Readable.fromWeb(reply.body), res).catch((error) => { if (!res.destroyed) res.destroy(error); });
  };
}
