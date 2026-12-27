import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

// Offers the reading tools at one address, by the protocol agents share. Every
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
    server.registerTool('view_image', { title: 'Look at an image', annotations, description: 'Shows one image of a collection, with the notes on it.', inputSchema: z.object({ id: z.string().max(100).describe('The id that open_collection gave') }) }, answer(agents.viewImage));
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
