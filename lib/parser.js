// Incremental parser for Claude Code session transcripts (~/.claude/projects/<dir>/<session>.jsonl).
//
// The transcript is conversation *history*; the model's *context* is rebuilt every call from the
// system prompt + tool definitions + the messages since the last compaction. So:
//   - actual context size  = input + cache_read + cache_creation tokens of the latest assistant usage
//   - message breakdown    = chars/4 estimate of events after the last compact_boundary
//   - "system + tools"     = actual − estimated messages (everything the transcript doesn't show)

const PREVIEW_CHARS = 200;
const FULL_CHARS = 20000;
const CHARS_PER_TOKEN = 4;
const DEFAULT_WINDOW = 200_000;
const LARGE_WINDOW = 1_000_000;

const estTokens = (s) => Math.ceil((s ? s.length : 0) / CHARS_PER_TOKEN);

function stringify(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(stringify).join('\n');
  if (typeof v === 'object') {
    if (v.type === 'text' && typeof v.text === 'string') return v.text;
    if (v.type === 'image') return '[image]';
    return JSON.stringify(v);
  }
  return String(v);
}

function attachmentCategory(type = '') {
  if (type.startsWith('hook')) return 'Hook output';
  if (type === 'instructions' || type === 'nested_memory' || type === 'memory') return 'CLAUDE.md / memory';
  if (/listing|instructions_delta|deferred_tools|skill/.test(type)) return 'Skill, agent & MCP listings';
  if (type === 'edited_text_file' || type === 'file' || type === 'opened_file_in_ide' || type === 'selected_lines_in_ide')
    return 'File attachments';
  return 'Other reminders';
}

export function contextTokens(usage) {
  if (!usage) return 0;
  return (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
}

export class SessionParser {
  constructor() {
    this.events = []; // timeline, oldest first
    this.seq = 0;
    this.toolNames = new Map(); // tool_use id -> tool name
    this.usageHistory = []; // [{ts, tokens, output}] one per assistant API message
    this.lastUsage = null;
    this.lastUsageMsgId = null;
    this.compactions = []; // [{seq, ts, trigger, preTokens, postTokens}]
    this.meta = {
      sessionId: null,
      title: null,
      cwd: null,
      gitBranch: null,
      model: null,
      version: null,
      lastPrompt: null,
      firstTs: null,
      lastTs: null,
    };
    this.partial = ''; // trailing incomplete line between reads
    this.snapshot = { systemPrompt: 0, tools: 0, toolCount: 0, mcpTools: 0, mcpToolTokens: 0 };
  }

  // Feed a raw chunk of file text; handles lines split across chunks.
  feed(chunk) {
    const text = this.partial + chunk;
    const lines = text.split('\n');
    this.partial = lines.pop();
    for (const line of lines) this.feedLine(line);
  }

  feedLine(line) {
    if (!line.trim()) return;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      return;
    }
    this.handle(rec);
  }

  addEvent(rec, kind, category, text, extra = {}) {
    const full = text || '';
    const ev = {
      seq: ++this.seq,
      uuid: rec.uuid || null,
      ts: rec.timestamp || null,
      kind,
      category,
      tokens: estTokens(full),
      preview: full.length > PREVIEW_CHARS ? full.slice(0, PREVIEW_CHARS) + '…' : full,
      truncated: full.length > PREVIEW_CHARS,
      full: full.length > FULL_CHARS ? full.slice(0, FULL_CHARS) + `\n… [${full.length - FULL_CHARS} more chars]` : full,
      ...extra,
    };
    this.events.push(ev);
    return ev;
  }

  handle(rec) {
    const m = this.meta;
    if (rec.sessionId && !m.sessionId) m.sessionId = rec.sessionId;
    if (rec.timestamp) {
      if (!m.firstTs) m.firstTs = rec.timestamp;
      m.lastTs = rec.timestamp;
    }
    if (rec.cwd) m.cwd = rec.cwd;
    if (rec.gitBranch) m.gitBranch = rec.gitBranch;
    if (rec.version) m.version = rec.version;

    switch (rec.type) {
      case 'ai-title':
        if (rec.aiTitle) m.title = rec.aiTitle;
        return;
      case 'summary':
        if (rec.summary && !m.title) m.title = rec.summary;
        return;
      case 'last-prompt':
        if (rec.lastPrompt) m.lastPrompt = rec.lastPrompt;
        return;
      case 'assistant':
        return this.handleAssistant(rec);
      case 'user':
        return this.handleUser(rec);
      case 'attachment':
        return this.handleAttachment(rec);
      case 'system':
        return this.handleSystem(rec);
      default:
        return; // file-history-snapshot, mode, permission-mode, etc. are not sent to the model
    }
  }

  handleAssistant(rec) {
    const msg = rec.message || {};
    if (msg.model && msg.model !== '<synthetic>') this.meta.model = msg.model;
    // One API response is written as several lines (one per content block) sharing message.id.
    if (msg.usage && msg.model !== '<synthetic>') {
      const tokens = contextTokens(msg.usage);
      if (msg.id && msg.id === this.lastUsageMsgId) {
        this.usageHistory[this.usageHistory.length - 1] = { ts: rec.timestamp, tokens, output: msg.usage.output_tokens || 0 };
      } else {
        this.usageHistory.push({ ts: rec.timestamp, tokens, output: msg.usage.output_tokens || 0 });
      }
      this.lastUsage = msg.usage;
      this.lastUsageMsgId = msg.id || null;
    }
    const content = Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: stringify(msg.content) }];
    for (const block of content) {
      if (block.type === 'text') {
        if (block.text && block.text.trim()) this.addEvent(rec, 'assistant', 'Assistant text', block.text);
      } else if (block.type === 'thinking' || block.type === 'redacted_thinking') {
        const t = block.thinking || '';
        if (t.trim()) this.addEvent(rec, 'thinking', 'Thinking', t);
      } else if (block.type === 'tool_use' || block.type === 'server_tool_use') {
        if (block.id) this.toolNames.set(block.id, block.name);
        const input = JSON.stringify(block.input ?? {}, null, 1);
        this.addEvent(rec, 'tool_use', `Tool calls: ${block.name}`, `${block.name}(${input})`, { tool: block.name });
      }
    }
  }

  handleUser(rec) {
    const msg = rec.message || {};
    if (rec.isCompactSummary) {
      return this.addEvent(rec, 'compact_summary', 'Compaction summary', stringify(msg.content));
    }
    const content = msg.content;
    if (typeof content === 'string') {
      return this.addEvent(rec, rec.isMeta ? 'injected' : 'user', rec.isMeta ? 'Injected (skills, reminders)' : 'User prompts', content);
    }
    if (!Array.isArray(content)) return;
    for (const block of content) {
      if (block.type === 'tool_result') {
        const tool = this.toolNames.get(block.tool_use_id) || 'unknown';
        this.addEvent(rec, 'tool_result', `Tool results: ${tool}`, stringify(block.content), { tool, isError: !!block.is_error });
      } else if (block.type === 'text') {
        const isMeta = rec.isMeta || /^<(system-reminder|command-name|local-command)/.test(block.text || '');
        this.addEvent(rec, isMeta ? 'injected' : 'user', isMeta ? 'Injected (skills, reminders)' : 'User prompts', block.text);
      } else if (block.type === 'image') {
        // Images are ~1.5k tokens each regardless of our char estimate.
        const ev = this.addEvent(rec, 'user', 'Images', '[image]');
        ev.tokens = 1500;
      }
    }
  }

  handleAttachment(rec) {
    const a = rec.attachment || {};
    if (a.type === 'prompt_snapshot') {
      // The actual system prompt and tool schemas sent to the API; latest snapshot wins.
      if (Array.isArray(a.systemPrompt)) this.snapshot.systemPrompt = estTokens(stringify(a.systemPrompt));
      if (Array.isArray(a.tools)) {
        this.snapshot.tools = estTokens(JSON.stringify(a.tools));
        this.snapshot.toolCount = a.tools.length;
        this.snapshot.mcpTools = a.tools.filter((t) => t?.name?.startsWith('mcp__')).length;
        this.snapshot.mcpToolTokens = estTokens(JSON.stringify(a.tools.filter((t) => t?.name?.startsWith('mcp__'))));
      }
      return;
    }
    // Attachments are rendered into <system-reminder>s. Only model-visible fields count;
    // raw hook stdout/stderr and tool-input copies are bookkeeping.
    const { type, stdout, stderr, toolInputCopies, toolUseID, hookName, hookEvent, ...visible } = a;
    const body = visible.content ?? visible.snippet ?? visible.addedLines ?? visible.entries ?? visible;
    const text = stringify(body);
    if (!text || text === '{}' || text === '""') return;
    this.addEvent(rec, 'attachment', attachmentCategory(type), `[${type || 'attachment'}${hookName ? ' ' + hookName : ''}] ${text}`, {
      attachmentType: type,
    });
  }

  handleSystem(rec) {
    if (rec.subtype === 'compact_boundary') {
      const cm = rec.compactMetadata || {};
      const ev = this.addEvent(
        rec,
        'compact_boundary',
        'Compaction',
        `Conversation compacted (${cm.trigger || 'unknown'}): ${cm.preTokens ?? '?'} → ${cm.postTokens ?? '?'} tokens`,
      );
      ev.tokens = 0;
      this.compactions.push({ seq: ev.seq, ts: rec.timestamp, trigger: cm.trigger, preTokens: cm.preTokens, postTokens: cm.postTokens });
      this.usageHistory.push({ ts: rec.timestamp, tokens: cm.postTokens ?? 0, output: 0, compaction: true });
      return;
    }
    // Other system lines (api errors, away summaries, hook output) are UI-only; show them but don't count them.
    const text = stringify(rec.content);
    if (text) {
      const ev = this.addEvent(rec, 'system', 'System (not sent)', `[${rec.subtype || 'system'}] ${text}`);
      ev.tokens = 0;
      ev.notInContext = true;
    }
  }

  get lastCompactionSeq() {
    return this.compactions.length ? this.compactions[this.compactions.length - 1].seq : 0;
  }

  contextWindow() {
    const peak = Math.max(0, ...this.usageHistory.map((u) => u.tokens));
    return peak > DEFAULT_WINDOW ? LARGE_WINDOW : DEFAULT_WINDOW;
  }

  breakdown() {
    const cut = this.lastCompactionSeq;
    const cats = new Map();
    for (const ev of this.events) {
      if (ev.seq < cut || ev.notInContext || !ev.tokens) continue;
      const c = cats.get(ev.category) || { category: ev.category, tokens: 0, count: 0 };
      c.tokens += ev.tokens;
      c.count += 1;
      cats.set(ev.category, c);
    }
    const list = [...cats.values()].sort((a, b) => b.tokens - a.tokens);
    const estimated = list.reduce((s, c) => s + c.tokens, 0);
    const actual = contextTokens(this.lastUsage);
    const fixed = this.snapshot.systemPrompt + this.snapshot.tools;
    return {
      actual,
      estimatedMessages: estimated,
      systemPrompt: this.snapshot.systemPrompt,
      toolDefinitions: this.snapshot.tools,
      toolCount: this.snapshot.toolCount,
      mcpTools: this.snapshot.mcpTools,
      mcpToolTokens: this.snapshot.mcpToolTokens,
      // Whatever the transcript can't explain (or over-estimates, if negative).
      unaccounted: actual - estimated - fixed,
      overhead: Math.max(0, actual - estimated),
      categories: list,
    };
  }

  summary() {
    const actual = contextTokens(this.lastUsage);
    const window = this.contextWindow();
    return {
      ...this.meta,
      contextTokens: actual,
      contextWindow: window,
      contextPct: window ? actual / window : 0,
      lastOutputTokens: this.lastUsage?.output_tokens || 0,
      cacheReadTokens: this.lastUsage?.cache_read_input_tokens || 0,
      cacheCreationTokens: this.lastUsage?.cache_creation_input_tokens || 0,
      uncachedInputTokens: this.lastUsage?.input_tokens || 0,
      turns: this.usageHistory.filter((u) => !u.compaction).length,
      compactions: this.compactions,
      eventCount: this.events.length,
      lastSeq: this.seq,
    };
  }

  // Timeline without the `full` text (fetched on demand).
  eventsAfter(seq) {
    return this.events.filter((e) => e.seq > seq).map(({ full, ...rest }) => rest);
  }

  event(seq) {
    return this.events.find((e) => e.seq === seq) || null;
  }
}
