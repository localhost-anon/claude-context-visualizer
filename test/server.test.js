import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
let child;
let port;

async function freePort() {
  const s = net.createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  s.close();
  await once(s, 'close');
  return port;
}

// fetch() does not let a caller set Host, so use http.request. Resolves on the headers: /events never ends.
function status(path, host) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers: { host }, agent: false }, (res) => {
      resolve(res.statusCode);
      res.destroy();
    });
    req.on('error', reject);
    req.end();
  });
}

before(async () => {
  port = await freePort();
  child = spawn(process.execPath, [SERVER, '--demo'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', ALLOWED_HOSTS: 'my-machine.local' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw new Error('server stopped before it was ready');
    }),
  ]);
});

after(async () => {
  if (child.exitCode !== null) return;
  child.kill();
  await once(child, 'exit');
});

const ROUTES = ['/', '/app.js', '/api/sessions?all=1', '/events'];

test('serves accepted hosts', async () => {
  for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`, `my-machine.local:${port}`]) {
    for (const path of ROUTES.filter((p) => p !== '/app.js')) assert.equal(await status(path, host), 200, `${host}${path}`);
  }
});

test('refuses a foreign Host on every route with 403', async () => {
  for (const path of [...ROUTES, '/api/session/00000000-0000-0000-0000-000000000000']) {
    assert.equal(await status(path, `evil.example:${port}`), 403, path);
  }
});

test('answers 400 to a malformed target and keeps running', async () => {
  assert.equal(await status('//', `localhost:${port}`), 400);
  assert.equal(await status('/', `localhost:${port}`), 200);
});
