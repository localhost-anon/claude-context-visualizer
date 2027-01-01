#!/usr/bin/env node
// Live context visualizer for Claude Code sessions. Zero runtime dependencies.
//   node server.js            -> http://127.0.0.1:4317
//   node server.js --demo     -> synthetic, continuously updating sessions
// Env: PORT, HOST (default 127.0.0.1), ALLOWED_HOSTS (extra host names, comma-separated),
//      CLAUDE_PROJECTS_DIR, LIVE_WINDOW_MIN (default 30)

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allowedHosts, isAllowedHost } from './lib/host.js';
import { SessionStore } from './lib/store.js';
import { startDemo } from './lib/demo.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');
const PORT = Number(process.env.PORT || 4317);
const HOST = process.env.HOST || '127.0.0.1';
const HOSTS = allowedHosts(HOST, process.env.ALLOWED_HOSTS);
const demo = process.argv.includes('--demo') ? startDemo() : null;
const ROOT = demo?.root || process.env.CLAUDE_PROJECTS_DIR || path.join(os.homedir(), '.claude', 'projects');
const LIVE_MIN = Number(process.env.LIVE_WINDOW_MIN || 30);

const store = new SessionStore({ root: ROOT, liveWindowMs: LIVE_MIN * 60 * 1000 });
store.scan();
store.watch();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

// SSE clients: { res, session, lastSeq, all }
const clients = new Set();

function send(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function pushList() {
  for (const c of clients) send(c.res, 'sessions', { sessions: store.list({ all: c.all }), liveWindowMin: LIVE_MIN });
}

function pushSession(c) {
  if (!c.session) return;
  const entry = store.get(c.session);
  if (!entry) return;
  const detail = store.detail(entry, c.lastSeq);
  // A compaction or file rewrite can shrink seq; resend the full timeline then.
  if (detail.summary.lastSeq < c.lastSeq) Object.assign(detail, store.detail(entry, 0), { reset: true });
  c.lastSeq = detail.summary.lastSeq;
  send(c.res, 'session', detail);
}

store.on('change', (id) => {
  pushList();
  for (const c of clients) if (c.session === id) pushSession(c);
});
store.on('list', pushList);

function json(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  if (!isAllowedHost(req.headers.host, HOSTS)) {
    return json(res, 403, { error: 'host not allowed; add it to ALLOWED_HOSTS to accept it' });
  }

  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    return json(res, 400, { error: 'bad request' });
  }
  const p = url.pathname;

  if (p === '/api/sessions') {
    return json(res, 200, { sessions: store.list({ all: url.searchParams.get('all') === '1' }), liveWindowMin: LIVE_MIN, root: ROOT });
  }

  let m;
  if ((m = p.match(/^\/api\/session\/([0-9a-f-]{36})$/i))) {
    const entry = store.get(m[1]);
    return entry ? json(res, 200, store.detail(entry, 0)) : json(res, 404, { error: 'unknown session' });
  }
  if ((m = p.match(/^\/api\/session\/([0-9a-f-]{36})\/event\/(\d+)$/i))) {
    const entry = store.get(m[1]);
    const ev = entry?.parser.event(Number(m[2]));
    return ev ? json(res, 200, ev) : json(res, 404, { error: 'unknown event' });
  }

  if (p === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    const session = url.searchParams.get('session');
    const c = {
      res,
      session: session && /^[0-9a-f-]{36}$/i.test(session) ? session : null,
      lastSeq: 0,
      all: url.searchParams.get('all') === '1',
    };
    clients.add(c);
    send(res, 'sessions', { sessions: store.list({ all: c.all }), liveWindowMin: LIVE_MIN });
    pushSession(c);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(c);
    });
    return;
  }

  // Static files
  const rel = p === '/' ? 'index.html' : p.slice(1);
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return json(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, buf) => {
    if (err) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(buf);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Context visualizer: http://${HOST}:${PORT}  (watching ${ROOT}, live window ${LIVE_MIN} min)`);
});

const shutdown = () => {
  store.close();
  demo?.stop();
  server.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
