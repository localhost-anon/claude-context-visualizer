# Security Policy

Claude Context Visualizer reads local Claude Code transcripts, which can contain sensitive prompts, file contents and command output.

## Design guarantees

- Read-only access to the transcript directory.
- Binds to `127.0.0.1` by default; no outbound network requests; no external assets.
- Session and event identifiers are validated before use; static file serving is confined to `public/`.

## Reporting a vulnerability

Please report vulnerabilities privately via [GitHub Security Advisories](https://github.com/localhost-anon/claude-context-visualizer/security/advisories/new) rather than a public issue. You can expect an acknowledgement within a few days.
