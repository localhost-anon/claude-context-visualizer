import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionParser, contextTokens } from '../lib/parser.js';
import { SessionStore } from '../lib/store.js';

const SID = '11111111-2222-3333-4444-555555555555';
const line = (o) => JSON.stringify({ sessionId: SID, timestamp: '2026-09-28T10:00:00Z', ...o });
const usage = (input, read, create, out = 10) => ({
  input_tokens: input,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: create,
  output_tokens: out,
});

function fixture() {
  return [
    line({ type: 'user', uuid: 'u1', cwd: '/tmp/proj', message: { role: 'user', content: 'Please list the files' } }),
    line({
      type: 'assistant',
      uuid: 'a1',
      message: {
        id: 'm1',
        model: 'claude-test',
        role: 'assistant',
        content: [{ type: 'text', text: 'Sure.' }],
        usage: usage(5, 10000, 2000),
      },
    }),
    // Second content block of the same API message (same message.id) — must not double count a turn.
    line({
      type: 'assistant',
      uuid: 'a2',
      message: {
        id: 'm1',
        model: 'claude-test',
        role: 'assistant',
        content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }],
        usage: usage(5, 10000, 2100),
      },
    }),
    line({
      type: 'user',
      uuid: 'u2',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a.txt\nb.txt' }] },
    }),
    line({ type: 'attachment', uuid: 'at1', attachment: { type: 'date', date: '2026-09-28' } }),
    line({ type: 'ai-title', aiTitle: 'List files' }),
    line({ type: 'file-history-snapshot', snapshot: {} }),
  ];
}

test('contextTokens sums input + cache read + cache creation', () => {
  assert.equal(contextTokens(usage(5, 10000, 2000, 999)), 12005);
  assert.equal(contextTokens(null), 0);
});

test('parses usage, turns, tool names and metadata', () => {
  const p = new SessionParser();
  p.feed(fixture().join('\n') + '\n');
  const s = p.summary();
  assert.equal(s.sessionId, SID);
  assert.equal(s.title, 'List files');
  assert.equal(s.cwd, '/tmp/proj');
  assert.equal(s.model, 'claude-test');
  assert.equal(s.contextTokens, 12105);
  assert.equal(s.turns, 1, 'blocks sharing message.id are one turn');
  assert.equal(s.contextWindow, 200000);
  const kinds = p.events.map((e) => e.kind);
  assert.deepEqual(kinds, ['user', 'assistant', 'tool_use', 'tool_result', 'attachment']);
  assert.equal(p.events[3].category, 'Tool results: Bash');
});

test('handles lines split across chunks', () => {
  const text = fixture().join('\n') + '\n';
  const p = new SessionParser();
  for (let i = 0; i < text.length; i += 37) p.feed(text.slice(i, i + 37));
  assert.equal(p.summary().contextTokens, 12105);
  assert.equal(p.events.length, 5);
});

test('compaction boundary resets the in-context breakdown but keeps history', () => {
  const p = new SessionParser();
  p.feed(fixture().join('\n') + '\n');
  p.feed(
    [
      line({
        type: 'system',
        subtype: 'compact_boundary',
        content: 'Conversation compacted',
        compactMetadata: { trigger: 'auto', preTokens: 190000, postTokens: 6000 },
      }),
      line({ type: 'user', uuid: 'cs', isCompactSummary: true, message: { role: 'user', content: 'Summary of earlier work '.repeat(10) } }),
      line({
        type: 'assistant',
        uuid: 'a3',
        message: { id: 'm2', model: 'claude-test', content: [{ type: 'text', text: 'Continuing.' }], usage: usage(3, 20000, 500) },
      }),
    ].join('\n') + '\n',
  );
  const b = p.breakdown();
  const cats = b.categories.map((c) => c.category);
  assert.ok(cats.includes('Compaction summary'));
  assert.ok(!cats.includes('Tool results: Bash'), 'pre-compaction events are not in context');
  assert.equal(b.actual, 20503);
  assert.equal(b.overhead, b.actual - b.estimatedMessages);
  assert.equal(p.compactions.length, 1);
  assert.equal(p.compactions[0].preTokens, 190000);
  assert.ok(
    p.events.some((e) => e.kind === 'tool_result'),
    'history is retained',
  );
});

test('infers 1M window when usage exceeds 200k', () => {
  const p = new SessionParser();
  p.feed(line({ type: 'assistant', message: { id: 'x', model: 'm', content: [], usage: usage(1, 250000, 0) } }) + '\n');
  assert.equal(p.contextWindow(), 1000000);
});

test('previews truncate at 200 chars; eventsAfter omits full text', () => {
  const p = new SessionParser();
  p.feed(line({ type: 'user', message: { content: 'x'.repeat(500) } }) + '\n');
  const [ev] = p.eventsAfter(0);
  assert.equal(ev.preview.length, 201);
  assert.ok(ev.truncated);
  assert.equal(ev.full, undefined);
  assert.equal(p.event(ev.seq).full.length, 500);
});

test('store reads appended bytes incrementally and splits subagents', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-'));
  const dir = path.join(root, '-tmp-proj');
  fs.mkdirSync(path.join(dir, SID, 'subagents'), { recursive: true });
  const file = path.join(dir, `${SID}.jsonl`);
  const lines = fixture();
  fs.writeFileSync(file, lines.slice(0, 2).join('\n') + '\n');
  fs.writeFileSync(path.join(dir, SID, 'subagents', 'agent-abc.jsonl'), lines[1] + '\n');
  fs.writeFileSync(path.join(dir, SID, 'subagents', 'agent-abc.meta.json'), JSON.stringify({ agentType: 'Explore' }));

  const store = new SessionStore({ root });
  store.scan();
  assert.equal(store.list().length, 1);
  let d = store.detail(store.get(SID));
  assert.equal(d.summary.contextTokens, 12005);
  assert.equal(d.subagents.length, 1);
  assert.equal(d.subagents[0].agentType, 'Explore');

  fs.appendFileSync(file, lines.slice(2).join('\n') + '\n');
  store.touch(SID, file, '-tmp-proj');
  d = store.detail(store.get(SID), d.summary.lastSeq);
  assert.equal(d.summary.contextTokens, 12105);
  assert.deepEqual(
    d.events.map((e) => e.kind),
    ['tool_use', 'tool_result', 'attachment'],
  );
  fs.rmSync(root, { recursive: true });
});

test('real transcripts parse without errors (read-only)', (t) => {
  const root = path.join(os.homedir(), '.claude', 'projects');
  if (!fs.existsSync(root)) return t.skip('no ~/.claude/projects');
  const store = new SessionStore({ root });
  store.scan();
  const recent = [...store.files.values()].sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 5);
  for (const entry of recent) {
    store.sync(entry);
    const s = entry.parser.summary();
    const b = entry.parser.breakdown();
    assert.ok(s.contextTokens >= 0);
    assert.ok(b.categories.every((c) => c.tokens > 0));
    if (s.contextTokens) assert.ok(s.contextTokens <= s.contextWindow * 1.05, `${entry.id} within window`);
  }
});
