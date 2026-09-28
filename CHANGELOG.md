# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-09-28

### Added

- Live session list for transcripts changed in the last 30 minutes, with an _all sessions_ toggle.
- Context gauge using exact API usage, split into system prompt, tool definitions, conversation, tool calls, tool results, injected context, compaction summary and unaccounted.
- Per-turn context chart with compaction and window-limit markers.
- Per-tool and per-category breakdown since the last compaction.
- Subagent context sizes.
- Timeline with previews, click-to-expand full text, filters, and dimming of pre-compaction history.
- Server-Sent Events streaming of incremental updates; zero runtime dependencies.
- `--demo` mode with synthetic, continuously updating sessions.
- Verified against Claude Code 2.1.x transcripts.
