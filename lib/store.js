// Tracks session transcript files under ~/.claude/projects and parses them incrementally.
// Strictly read-only: only stat/open/read are used on the projects directory.

import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { StringDecoder } from 'node:string_decoder';
import { SessionParser, contextTokens } from './parser.js';

const SESSION_RE = /^[0-9a-f-]{36}\.jsonl$/i;

export class SessionStore extends EventEmitter {
  constructor({ root, liveWindowMs = 30 * 60 * 1000 }) {
    super();
    this.root = root;
    this.liveWindowMs = liveWindowMs;
    this.files = new Map(); // sessionId -> { id, file, dir, mtimeMs, size, parser, offset, subagents: Map }
  }

  // Discover every top-level session file (stat only; parsing is lazy).
  scan() {
    let dirs;
    try {
      dirs = fs.readdirSync(this.root, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch {
      return;
    }
    const seen = new Set();
    for (const d of dirs) {
      const dirPath = path.join(this.root, d.name);
      let entries;
      try {
        entries = fs.readdirSync(dirPath);
      } catch {
        continue;
      }
      for (const name of entries) {
        if (!SESSION_RE.test(name)) continue;
        const id = name.slice(0, -6);
        seen.add(id);
        this.touch(id, path.join(dirPath, name), d.name);
      }
    }
    for (const id of this.files.keys()) if (!seen.has(id)) this.files.delete(id);
  }

  // Record a (possibly new) session file; returns true if it changed.
  touch(id, file, dir) {
    let st;
    try {
      st = fs.statSync(file);
    } catch {
      return false;
    }
    let entry = this.files.get(id);
    if (!entry) {
      entry = { id, file, dir, mtimeMs: st.mtimeMs, size: st.size, parser: null, offset: 0, subagents: new Map() };
      this.files.set(id, entry);
      return true;
    }
    const changed = st.size !== entry.size || st.mtimeMs !== entry.mtimeMs;
    entry.mtimeMs = st.mtimeMs;
    entry.size = st.size;
    return changed;
  }

  isLive(entry, now = Date.now()) {
    return now - entry.mtimeMs <= this.liveWindowMs;
  }

  // Read any bytes appended since the last read and feed them to the parser.
  sync(entry) {
    if (!entry.parser) entry.parser = new SessionParser();
    readAppended(entry.file, entry, entry.parser);
    this.syncSubagents(entry);
    return entry.parser;
  }

  syncSubagents(entry) {
    const dir = path.join(path.dirname(entry.file), entry.id, 'subagents');
    let names;
    try {
      names = fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl'));
    } catch {
      return;
    }
    for (const name of names) {
      const file = path.join(dir, name);
      let sub = entry.subagents.get(name);
      if (!sub) {
        sub = { file, offset: 0, parser: new SessionParser(), meta: readJson(file.replace(/\.jsonl$/, '.meta.json')) };
        entry.subagents.set(name, sub);
      }
      let st;
      try {
        st = fs.statSync(file);
      } catch {
        continue;
      }
      sub.mtimeMs = st.mtimeMs;
      readAppended(file, sub, sub.parser);
    }
  }

  get(id) {
    const entry = this.files.get(id);
    if (!entry) return null;
    this.sync(entry);
    return entry;
  }

  list({ all = false } = {}) {
    const now = Date.now();
    const out = [];
    for (const entry of this.files.values()) {
      const live = this.isLive(entry, now);
      if (!all && !live) continue;
      // Parse live sessions (and anything already parsed) so the list shows real context sizes.
      if (live || entry.parser) this.sync(entry);
      out.push(this.listItem(entry, live));
    }
    return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  listItem(entry, live = this.isLive(entry)) {
    const s = entry.parser ? entry.parser.summary() : null;
    return {
      id: entry.id,
      dir: entry.dir,
      mtimeMs: entry.mtimeMs,
      size: entry.size,
      live,
      parsed: !!s,
      title: s?.title || s?.lastPrompt?.slice(0, 80) || null,
      cwd: s?.cwd || null,
      model: s?.model || null,
      contextTokens: s?.contextTokens ?? null,
      contextWindow: s?.contextWindow ?? null,
      contextPct: s?.contextPct ?? null,
      subagents: entry.subagents.size,
    };
  }

  detail(entry, afterSeq = 0) {
    const p = entry.parser;
    return {
      ...this.listItem(entry),
      summary: p.summary(),
      breakdown: p.breakdown(),
      usageHistory: p.usageHistory,
      lastCompactionSeq: p.lastCompactionSeq,
      subagents: [...entry.subagents.entries()]
        .map(([name, sub]) => ({
          id: name.replace(/\.jsonl$/, ''),
          agentType: sub.meta?.agentType || sub.meta?.subagent_type || null,
          description: sub.meta?.description || null,
          mtimeMs: sub.mtimeMs,
          contextTokens: contextTokens(sub.parser.lastUsage),
          turns: sub.parser.summary().turns,
          model: sub.parser.meta.model,
        }))
        .sort((a, b) => b.mtimeMs - a.mtimeMs),
      events: p.eventsAfter(afterSeq),
    };
  }

  // Map a changed path (relative to root) to the session it belongs to.
  sessionForPath(rel) {
    const parts = rel.split(path.sep);
    if (parts.length === 2 && SESSION_RE.test(parts[1]))
      return { id: parts[1].slice(0, -6), dir: parts[0], file: path.join(this.root, rel) };
    if (parts.length >= 4 && parts[2] === 'subagents')
      return { id: parts[1], dir: parts[0], file: path.join(this.root, parts[0], parts[1] + '.jsonl') };
    return null;
  }

  // Watch for changes; emits 'change' (sessionId) debounced per session, plus periodic rescans.
  watch({ rescanMs = 5000 } = {}) {
    const pending = new Map();
    const fire = (id) => {
      clearTimeout(pending.get(id));
      pending.set(
        id,
        setTimeout(() => {
          pending.delete(id);
          this.emit('change', id);
        }, 150),
      );
    };
    try {
      this.watcher = fs.watch(this.root, { recursive: true }, (_evt, rel) => {
        if (!rel || !rel.endsWith('.jsonl')) return;
        const hit = this.sessionForPath(rel.toString());
        if (!hit) return;
        this.touch(hit.id, hit.file, hit.dir);
        fire(hit.id);
      });
    } catch (err) {
      console.warn('fs.watch unavailable, relying on polling:', err.message);
    }
    // Polling fallback: catches missed events, new sessions, and sessions aging out of the live window.
    this.poller = setInterval(() => {
      const before = new Map([...this.files].map(([id, e]) => [id, e.size]));
      const liveBefore = new Set([...this.files.values()].filter((e) => this.isLive(e)).map((e) => e.id));
      this.scan();
      let listChanged = false;
      for (const [id, e] of this.files) {
        if (before.get(id) !== e.size) fire(id);
        if (liveBefore.has(id) !== this.isLive(e)) listChanged = true;
      }
      if (listChanged || before.size !== this.files.size) this.emit('list');
    }, rescanMs);
  }

  close() {
    this.watcher?.close();
    clearInterval(this.poller);
  }
}

function readAppended(file, state, parser) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const { size } = fs.fstatSync(fd);
    if (size < state.offset) {
      // file truncated/rewritten: start over
      Object.assign(parser, new SessionParser());
      state.offset = 0;
      state.decoder = null;
    }
    if (size === state.offset) return;
    const len = size - state.offset;
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, state.offset);
    state.offset = size;
    // Decoder keeps multi-byte characters that straddle two reads intact.
    state.decoder ??= new StringDecoder('utf8');
    parser.feed(state.decoder.write(buf));
  } catch {
    // file vanished mid-read; ignore
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
