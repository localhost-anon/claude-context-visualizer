# Security policy

Claude Context Visualizer reads local Claude Code transcripts. They can contain prompts, file contents and command output, so we treat leaks as urgent.

## Report a problem

**Do not open a public issue.** Report privately on GitHub:

1. Open the [Security tab](https://github.com/localhost-anon/claude-context-visualizer/security).
2. Choose **Report a vulnerability**.

Include the steps to reproduce and what an attacker gains. Never attach a real transcript.

## What to expect

- A first reply within 7 days.
- A fix or a plan within 30 days for confirmed problems.
- Credit in the advisory, if you want it.

## Supported versions

Only the latest code on `main` gets fixes.

## Design guarantees

- Read-only access to the transcript directory.
- Binds to `127.0.0.1` by default. No outbound network requests and no external assets.
- Requests for an unknown host name get HTTP 403.
- Session and event identifiers are validated before use. Static files come only from `public/`.

## In scope

- A web page or another machine that can read sessions with the default settings.
- Script injection from transcript text into the dashboard.
- Reading files outside `public/` and the transcript directory.
- Any write to the transcript directory.

## Out of scope

- Access by people on your network after you set `HOST` to a public address. There is no login.
- Problems that need an attacker who already controls your user account.
