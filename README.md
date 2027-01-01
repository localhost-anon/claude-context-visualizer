<h1 align="center">Claude Context Visualizer</h1>

<p align="center">
  <strong>See what fills your Claude Code context window.</strong><br>
  A live, read-only dashboard of each running <a href="https://claude.com/claude-code">Claude Code</a> session: how full the context is, what takes the space, and how it changes turn by turn.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
  <a href="https://github.com/localhost-anon/claude-context-visualizer/stargazers"><img src="https://img.shields.io/github/stars/localhost-anon/claude-context-visualizer?style=flat&logo=github" alt="GitHub stars"></a>
  <a href="https://github.com/localhost-anon/claude-context-visualizer/network/members"><img src="https://img.shields.io/github/forks/localhost-anon/claude-context-visualizer?style=flat&logo=github" alt="GitHub forks"></a>
  <a href="https://github.com/localhost-anon/claude-context-visualizer/commits/main"><img src="https://img.shields.io/github/last-commit/localhost-anon/claude-context-visualizer?logo=github" alt="Last commit"></a>
  <br>
  <a href="https://github.com/localhost-anon/claude-context-visualizer/actions/workflows/ci.yml"><img src="https://github.com/localhost-anon/claude-context-visualizer/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/localhost-anon/claude-context-visualizer/actions/workflows/github-code-scanning/codeql"><img src="https://github.com/localhost-anon/claude-context-visualizer/actions/workflows/github-code-scanning/codeql/badge.svg" alt="CodeQL"></a>
  <a href="#quick-start"><img src="https://img.shields.io/badge/node-%3E%3D20-4F46E5" alt="Node.js 20 or newer"></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs welcome"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-it-shows">What it shows</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="#development">Development</a>
</p>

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

| Panel                     | Details                                                                                                                                                                                                                    |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Sessions**              | Every session whose transcript changed in the last 30 minutes, with a mini gauge. Toggle _all sessions_ to browse older ones.                                                                                              |
| **Context gauge**         | Exact tokens in use and the share of the window, split into system prompt, tool definitions, conversation, tool calls, tool results, injected context (hooks, CLAUDE.md, skill/MCP listings), and compaction summary.      |
| **Context size per turn** | How the context grew, with compactions and the window limit marked.                                                                                                                                                        |
| **In-context messages**   | Tokens per tool and category since the last compaction — shows which tool results are heavy.                                                                                                                               |
| **Subagents**             | Each subagent's own context size. Only a subagent's final report enters the parent context.                                                                                                                                |
| **Timeline**              | The latest 800 events, each with a 200-character preview; click to load the text, up to 20,000 characters. Events from before the last compaction are dimmed: they remain in the history but are no longer in the context. |

Updates stream to the browser over Server-Sent Events, typically within a fraction of a second of Claude Code writing to its transcript.

## Configuration

| Option                | Default              | Description                                                    |
| --------------------- | -------------------- | -------------------------------------------------------------- |
| `PORT`                | `4317`               | HTTP port.                                                     |
| `HOST`                | `127.0.0.1`          | Bind address. Keep it on localhost (see Privacy).              |
| `ALLOWED_HOSTS`       | empty                | Extra host names to accept, separated by commas (see Privacy). |
| `CLAUDE_PROJECTS_DIR` | `~/.claude/projects` | Where Claude Code stores session transcripts.                  |
| `LIVE_WINDOW_MIN`     | `30`                 | How recently a transcript must change to count as live.        |
| `--demo`              | off                  | Serve synthetic sessions from a temporary directory.           |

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
lib/host.js        check of the HTTP Host header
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
| `GET /api/session/:id/event/:seq` | Text of one timeline event, up to 20,000 characters.        |
| `GET /events[?session=:id&all=1]` | SSE stream of `sessions` and incremental `session` updates. |

## Privacy

Transcripts contain your prompts, file contents and command output. This tool:

- only **reads** from `~/.claude/projects` and never modifies it;
- binds to `127.0.0.1` by default, so it is not reachable from other machines;
- answers only requests for `localhost`, `127.0.0.1`, `[::1]` and the `HOST` value, and refuses others with HTTP 403, so a web page you visit cannot read your sessions through DNS rebinding;
- sends nothing anywhere and loads no external resources.

If you change `HOST`, anyone who can reach the port can read your sessions. There is no login.

To open the dashboard by another name, for example with `HOST=0.0.0.0`, list each name or address in `ALLOWED_HOSTS`:

```sh
HOST=0.0.0.0 ALLOWED_HOSTS=my-machine.local,192.168.1.50 npm start
```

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
