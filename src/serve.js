import { createServer } from './server.js';

// Runs the app for one host until the process is told to stop.
export function serve(host) {
  const runtime = createServer(host);
  const port = process.env.PORT ?? 3000;
  const server = runtime.app.listen(port, '127.0.0.1', () => {
    console.log(`kiyoku running at http://localhost:${port}`);
    console.log('Add a folder from the + button to start.');
  });
  let stopping = false;
  async function stop() {
    if (stopping) return; stopping = true;
    server.close();
    await runtime.close();
    server.closeAllConnections();
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
