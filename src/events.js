// Event ownership is per application instance; libraries never share clients.
export function createEvents({ build } = {}) {
  const clients = new Set();
  const subscribers = new Set();
  function sseHandler(req, res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 2000\n\n'); clients.add(res);
    if (build) res.write(`event: build\ndata: ${JSON.stringify(build())}\n\n`);
    const keepalive = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(keepalive); clients.delete(res); });
  }
  function broadcast(type, data = {}) {
    const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) {
      if (res.writableLength > 1024 * 1024) { res.end(); clients.delete(res); }
      else res.write(payload);
    }
    for (const subscriber of subscribers) subscriber(type, data);
  }
  return { sseHandler, broadcast, subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn); }, close() { for (const res of clients) res.end(); clients.clear(); subscribers.clear(); } };
}
