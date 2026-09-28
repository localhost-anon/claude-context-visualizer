# Claude Context Visualizer

[![CI](https://github.com/localhost-anon/claude-context-visualizer/actions/workflows/ci.yml/badge.svg)](https://github.com/localhost-anon/claude-context-visualizer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)

A live, read-only dashboard of what is inside each running [Claude Code](https://claude.com/claude-code) session's context window: how full it is, what is taking up the space, and how it changes turn by turn.

![Dashboard showing a demo session: context gauge, composition bar, per-turn chart, per-tool breakdown and timeline](docs/screenshot.png)

## Quick start

```sh
git clone https://github.com/localhost-anon/claude-context-visualizer.git
cd claude-context-visualizer
npm start          # open http://127.0.0.1:4317
```

No install step is needed to run it: the server has **zero runtime dependencies** (Node.js 20+).

Want to look around first without your own sessions? Run the demo, which generates synthetic sessions that keep updating:

```sh
npm run demo
```

## What it shows

| Panel                     | Details                                                                                                                                                                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Sessions**              | Every session whose transcript changed in the last 30 minutes, with a mini gauge. Toggle _all sessions_ to browse older ones.                                                                                         |
| **Context gauge**         | Exact tokens in use and the share of the window, split into system prompt, tool definitions, conversation, tool calls, tool results, injected context (hooks, CLAUDE.md, skill/MCP listings), and compaction summary. |
| **Context size per turn** | How the context grew, with compactions and the window limit marked.                                                                                                                                                   |
| **In-context messages**   | Tokens per tool and category since the last compaction — shows which tool results are heavy.                                                                                                                          |
| **Subagents**             | Each subagent's own context size. Only a subagent's final report enters the parent context.                                                                                                                           |
| **Timeline**              | Every event with a 200-character preview; click to load the full text. Events from before the last compaction are dimmed: they remain in the history but are no longer in the context.                                |

Updates stream to the browser over Server-Sent Events, typically within a fraction of a second of Claude Code writing to its transcript.

## Configuration

| Option                | Default              | Description                                             |
| --------------------- | -------------------- | ------------------------------------------------------- |
| `PORT`                | `4317`               | HTTP port.                                              |
| `HOST`                | `127.0.0.1`          | Bind address. Keep it on localhost (see Privacy).       |
| `CLAUDE_PROJECTS_DIR` | `~/.claude/projects` | Where Claude Code stores session transcripts.           |
| `LIVE_WINDOW_MIN`     | `30`                 | How recently a transcript must change to count as live. |
| `--demo`              | off                  | Serve synthetic sessions from a temporary directory.    |

```sh
PORT=5000 LIVE_WINDOW_MIN=120 npm start
```

## How it works

Claude Code writes each session as JSON Lines to `~/.claude/projects/<project>/<session-id>.jsonl`, with subagents under `<session-id>/subagents/`. The server watches that directory (`fs.watch` plus a 5-second poll as a fallback), reads only the bytes appended since the last read, and parses them incrementally.

- **Total context** comes straight from the API usage of the latest assistant turn: `input_tokens + cache_read_input_tokens + cache_creation_input_tokens`. This number is exact.
- **The split** is estimated from the transcript text at roughly four characters per token. System prompt and tool schemas are measured from the `prompt_snapshot` record when the transcript has one. Whatever the transcript cannot explain is shown as _Unaccounted_, so the parts always add up to the exact total.
- **Window size** is inferred: 1M tokens if any turn has exceeded 200k, otherwise 200k.
- **Compactions** are detected from `compact_boundary` records; only events after the latest one count as in context.

```
server.js          HTTP server, JSON API and SSE stream
lib/parser.js      incremental transcript parser (usage, events, breakdown)
lib/store.js       file discovery, watching and incremental reads
lib/demo.js        synthetic sessions for --demo
public/            dashboard (plain HTML, CSS and ES modules; no build step)
test/              node:test suites
```

### API

| Endpoint                          | Returns                                                     |
| --------------------------------- | ----------------------------------------------------------- |
| `GET /api/sessions[?all=1]`       | Session list with context totals.                           |
| `GET /api/session/:id`            | Summary, breakdown, per-turn usage, subagents and timeline. |
| `GET /api/session/:id/event/:seq` | Full text of one timeline event.                            |
| `GET /events[?session=:id&all=1]` | SSE stream of `sessions` and incremental `session` updates. |

## Privacy

Transcripts contain your prompts, file contents and command output. This tool:

- only **reads** from `~/.claude/projects` and never modifies it;
- binds to `127.0.0.1` by default, so it is not reachable from other machines;
- sends nothing anywhere and loads no external resources.

If you change `HOST`, anyone who can reach the port can read your sessions.

## Compatibility

The transcript format is internal to Claude Code and not a public API. It was verified against Claude Code 2.1.x; unknown record types are ignored, so newer versions usually keep working, but the breakdown may need updates. Please open an issue if something looks off.

## Development

```sh
npm install        # dev tooling only (ESLint, Prettier)
npm run check      # lint + format check + tests
npm run format     # apply Prettier
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow and conventions.

## License

[MIT](LICENSE)
