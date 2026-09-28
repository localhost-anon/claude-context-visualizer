# Contributing

Thanks for your interest in improving Claude Context Visualizer! Bug reports, format updates for new Claude Code versions, and UI improvements are all welcome.

## Getting started

```sh
git clone https://github.com/localhost-anon/claude-context-visualizer.git
cd claude-context-visualizer
npm install
npm run demo       # synthetic sessions at http://127.0.0.1:4317
```

## Workflow

1. Fork the repository and create a branch from `main` (`feat/…`, `fix/…`, `docs/…`).
2. Make your change, with tests for parser or store behavior.
3. Run `npm run check` (lint, format check and tests). CI runs the same on Node 20, 22 and 24.
4. Open a pull request describing what changed and why. `main` is protected: changes land through pull requests once CI passes.

## Conventions

- **Zero runtime dependencies.** The server and dashboard use only Node.js built-ins and plain browser APIs. Dev tooling (ESLint, Prettier) is fine.
- **Read-only.** Never write to `~/.claude`. Tests that need transcript files create them in a temp directory.
- **No personal data in fixtures.** Use synthetic content; never commit real transcripts, paths or emails.
- **Style.** ES modules, Prettier formatting (`npm run format`), ESLint clean. Match the existing comment style: explain _why_, not _what_.
- **Commits.** Short imperative subject (`Add per-tool breakdown`), body when the reason isn't obvious.

## Updating for a new transcript format

Most format changes touch `lib/parser.js`:

1. Add a synthetic example of the new record to `test/parser.test.js`.
2. Handle it in `SessionParser.handle()` (unknown types are safely ignored today).
3. Note the Claude Code version in `CHANGELOG.md`.

## Reporting bugs

Please include your Claude Code version (`claude --version`), Node version, and what you expected versus what you saw. If a transcript triggers the bug, share a **redacted** snippet of the relevant lines only.
