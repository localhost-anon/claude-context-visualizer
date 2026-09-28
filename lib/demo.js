// Synthetic, continuously-updating sessions for `--demo` mode and screenshots.
// Writes only to a fresh temp directory; never touches ~/.claude.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const PROJECT_DIR = '-home-dev-acme-webapp';
const CWD = '/home/dev/acme-webapp';

const toolSchema = (name, props) => ({
  name,
  description: `${name} tool. `.repeat(40),
  input_schema: { type: 'object', properties: props },
});
const TOOLS = [
  ...['Bash', 'Read', 'Edit', 'Write', 'Grep', 'Glob', 'Agent', 'WebFetch'].map((n) => toolSchema(n, { arg: { type: 'string' } })),
  ...Array.from({ length: 60 }, (_, i) => toolSchema(`mcp__tracker__action_${i}`, { id: { type: 'string' }, body: { type: 'string' } })),
];

const SCRIPT = [
  ['user', 'Add rate limiting to the /api/login endpoint and cover it with tests.'],
  [
    'tool',
    'Grep',
    { pattern: 'login', path: 'src' },
    'src/routes/auth.ts:12: router.post("/api/login", login)\nsrc/routes/auth.ts:40: export async function login(req, res) {',
  ],
  ['tool', 'Read', { file_path: 'src/routes/auth.ts' }, 'import { Router } from "express";\n'.repeat(60)],
  ['text', 'The login handler has no throttling. I will add a sliding-window limiter keyed by IP + username.'],
  ['tool', 'Write', { file_path: 'src/middleware/rateLimit.ts' }, 'File created successfully.'],
  ['tool', 'Edit', { file_path: 'src/routes/auth.ts' }, 'The file has been updated.'],
  [
    'tool',
    'Bash',
    { command: 'npm test -- auth' },
    'PASS  test/auth.test.ts\n  ✓ allows 5 attempts\n  ✓ blocks the 6th attempt with 429\n'.repeat(8),
  ],
  ['text', 'Rate limiting is in place: 5 attempts per 15 minutes, returning 429 with Retry-After. Tests pass.'],
];

class DemoSession {
  constructor(root, { title, base, compacted }) {
    this.id = randomUUID();
    this.file = path.join(root, PROJECT_DIR, `${this.id}.jsonl`);
    this.title = title;
    this.tokens = base;
    this.step = 0;
    this.compacted = compacted;
    this.parent = null;
    this.msg = 0;
  }

  write(rec) {
    fs.appendFileSync(
      this.file,
      JSON.stringify({
        sessionId: this.id,
        cwd: CWD,
        gitBranch: 'main',
        version: '2.1.0',
        uuid: randomUUID(),
        parentUuid: this.parent,
        timestamp: new Date().toISOString(),
        ...rec,
      }) + '\n',
    );
  }

  assistant(content, grow) {
    this.tokens += grow;
    this.write({
      type: 'assistant',
      message: {
        id: `msg_demo_${++this.msg}`,
        model: 'claude-sonnet-demo',
        role: 'assistant',
        content,
        usage: { input_tokens: 4, cache_read_input_tokens: this.tokens - 900, cache_creation_input_tokens: 896, output_tokens: 180 },
      },
    });
  }

  start() {
    this.write({ type: 'ai-title', aiTitle: this.title });
    this.write({
      type: 'attachment',
      attachment: { type: 'prompt_snapshot', systemPrompt: ['You are a coding assistant. '.repeat(400)], tools: TOOLS },
    });
    this.write({
      type: 'attachment',
      attachment: { type: 'instructions', content: '# Project conventions\nUse TypeScript strict mode. '.repeat(30) },
    });
    this.write({
      type: 'attachment',
      attachment: { type: 'hook_additional_context', hookName: 'SessionStart', content: 'Repository uses pnpm and vitest. '.repeat(20) },
    });
    if (this.compacted) {
      for (let i = 0; i < 6; i++) this.tick();
      this.write({
        type: 'system',
        subtype: 'compact_boundary',
        content: 'Conversation compacted',
        compactMetadata: { trigger: 'auto', preTokens: this.tokens, postTokens: 28500 },
      });
      this.tokens = 28500;
      this.write({
        type: 'user',
        isCompactSummary: true,
        message: { role: 'user', content: 'Summary: the user asked for login rate limiting. '.repeat(40) },
      });
    }
    for (let i = 0; i < 3; i++) this.tick();
    return this;
  }

  // Append the next scripted step (loops forever).
  tick() {
    const [kind, a, b, c] = SCRIPT[this.step++ % SCRIPT.length];
    if (kind === 'user') {
      this.write({ type: 'user', message: { role: 'user', content: a } });
    } else if (kind === 'text') {
      this.assistant([{ type: 'text', text: a }], 150);
    } else {
      const id = `toolu_demo_${this.step}_${this.msg}`;
      this.assistant([{ type: 'tool_use', id, name: a, input: b }], 250);
      this.write({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: c }] } });
    }
  }
}

export function startDemo({ intervalMs = 3000 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'context-visualizer-demo-'));
  fs.mkdirSync(path.join(root, PROJECT_DIR), { recursive: true });
  const sessions = [
    new DemoSession(root, { title: 'Add login rate limiting', base: 25500, compacted: false }).start(),
    new DemoSession(root, { title: 'Refactor billing module', base: 120000, compacted: true }).start(),
  ];
  // A finished subagent under the first session.
  const subDir = path.join(root, PROJECT_DIR, sessions[0].id, 'subagents');
  fs.mkdirSync(subDir, { recursive: true });
  fs.writeFileSync(
    path.join(subDir, 'agent-demo1.meta.json'),
    JSON.stringify({ agentType: 'Explore', description: 'Find auth middleware' }),
  );
  fs.writeFileSync(
    path.join(subDir, 'agent-demo1.jsonl'),
    JSON.stringify({
      type: 'assistant',
      timestamp: new Date().toISOString(),
      message: {
        id: 'sub1',
        model: 'claude-haiku-demo',
        content: [{ type: 'text', text: 'Found src/middleware.' }],
        usage: { input_tokens: 10, cache_read_input_tokens: 28000, cache_creation_input_tokens: 0, output_tokens: 50 },
      },
    }) + '\n',
  );
  const timer = setInterval(() => sessions[0].tick(), intervalMs);
  const stop = () => {
    clearInterval(timer);
    fs.rmSync(root, { recursive: true, force: true });
  };
  return { root, stop };
}
