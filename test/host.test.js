import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedHosts, isAllowedHost } from '../lib/host.js';

test('accepts loopback names with and without a port', () => {
  const allowed = allowedHosts('127.0.0.1');
  for (const h of ['localhost', 'LOCALHOST:4317', '127.0.0.1:4317', '[::1]', '[::1]:4317']) {
    assert.equal(isAllowedHost(h, allowed), true, h);
  }
});

test('refuses foreign, missing and malformed names', () => {
  const allowed = allowedHosts('127.0.0.1');
  for (const h of [
    undefined,
    '',
    'evil.example',
    'localhost.evil.example',
    'evil.example:4317',
    'localhost:4317@evil.example',
    'localhost:',
    '::1',
  ]) {
    assert.equal(isAllowedHost(h, allowed), false, String(h));
  }
});

test('accepts HOST and the ALLOWED_HOSTS entries', () => {
  const allowed = allowedHosts('fd00::5', ' My-Machine.local, 192.168.1.50,,');
  for (const h of ['[fd00::5]:4317', 'my-machine.local:4317', '192.168.1.50']) {
    assert.equal(isAllowedHost(h, allowed), true, h);
  }
  assert.equal(isAllowedHost('192.168.1.51', allowed), false);
  assert.equal(isAllowedHost('', allowed), false);
});
