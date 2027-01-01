# Contributing to Claude Context Visualizer

Thanks for helping. Two things come first: the tool stays read-only, and it has no runtime dependencies.

## Before you start

- **Bugs:** open an issue with the bug form. Share only a **redacted** snippet of a transcript, never a full one.
- **Features and behavior changes:** open an issue first, so we agree on the idea before you write code.
- **Security problems:** do not open an issue. Read [SECURITY.md](SECURITY.md).
- Small fixes (typos, docs, an obvious bug) can go straight to a pull request.

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Set up

You need Node.js 20 or newer.

```sh
git clone https://github.com/<you>/claude-context-visualizer.git
cd claude-context-visualizer
npm install        # dev tooling only
npm run demo       # synthetic sessions at http://127.0.0.1:4317
npm run check      # lint, format check and tests
```

## Rules for code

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

## Pull requests

1. Fork the repo and create a branch from `main`.
2. Keep one change per pull request.
3. Run `npm run check` and fill in the pull request checklist.
4. For dashboard changes, add a screenshot of the demo, not of your own sessions.

Every pull request runs these checks, and all must pass before merge:

| Check                                             | What it runs                     |
| ------------------------------------------------- | -------------------------------- |
| check (node 20), check (node 22), check (node 24) | Lint, format check and tests     |
| Secret scan (gitleaks)                            | gitleaks over the branch history |

The maintainer reviews every pull request and merges it with a squash merge. Checks for an outside contributor start after the maintainer approves the run.

## License

By contributing, you agree that your work is released under the [MIT License](LICENSE).
