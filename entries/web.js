import 'dotenv/config';
import { createWebHost } from '../src/host/web.js';
import { serve } from '../src/serve.js';

// Reads .env and resolves paths against the working directory. Everything
// else lives in src/, behind the host in src/host/web.js.
serve(createWebHost());
