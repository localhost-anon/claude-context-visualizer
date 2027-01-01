# Claude Context Visualizer: notes for coding agents

Live, read-only dashboard of Claude Code sessions. Read `README.md` first.

## Layout

- `server.js` is the HTTP server, JSON API and SSE stream. `lib/host.js` checks the Host header.
- `lib/parser.js` parses transcripts, `lib/store.js` finds and watches files, `lib/demo.js` makes synthetic sessions.
- `public/` is the dashboard: plain HTML, CSS and ES modules, with no build step.

## Commands

- `npm run demo` starts synthetic sessions.
- `npm run check` runs lint, the format check and the tests. Run it before every change you hand back.

## Rules

- No runtime dependencies. Use Node.js built-ins that exist in Node 20.
- Never write to `~/.claude`.
- Every route stays behind the Host check.
- Transcript text is untrusted. Use `textContent`, or pass it through `esc()` before it goes into HTML.
- No real transcripts, paths or personal data in tests, docs or screenshots. Use the demo.
