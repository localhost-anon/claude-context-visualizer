import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startDemo } from '../lib/demo.js';
import { SessionStore } from '../lib/store.js';

test('demo mode produces parseable live sessions and cleans up', () => {
  const demo = startDemo({ intervalMs: 60_000 });
  try {
    const store = new SessionStore({ root: demo.root });
    store.scan();
    const list = store.list();
    assert.equal(list.length, 2);
    const details = list.map((s) => store.detail(store.get(s.id)));
    const compacted = details.find((d) => d.summary.compactions.length === 1);
    const plain = details.find((d) => d.summary.compactions.length === 0);
    assert.ok(compacted && plain);
    assert.equal(plain.subagents.length, 1);
    assert.ok(plain.breakdown.toolDefinitions > 0, 'prompt_snapshot supplies tool schema size');
    assert.ok(plain.summary.contextTokens > 25_000);
  } finally {
    demo.stop();
  }
  assert.equal(fs.existsSync(demo.root), false);
});
