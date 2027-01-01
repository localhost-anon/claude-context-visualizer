// Host header check. Without it, a web page can point its own domain at 127.0.0.1
// (DNS rebinding) and read the transcripts through the user's browser.

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
const HOST_HEADER = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(?::\d{1,5})?$/i;

// IPv6 addresses appear in brackets in a Host header, but not in HOST.
function normalize(name) {
  const n = name.trim().toLowerCase();
  return n.includes(':') && !n.startsWith('[') ? `[${n}]` : n;
}

export function allowedHosts(host, extra = '') {
  return new Set([...LOOPBACK, host, ...extra.split(',')].map(normalize).filter(Boolean));
}

export function isAllowedHost(header, allowed) {
  const m = HOST_HEADER.exec(header ?? '');
  return m !== null && allowed.has(m[1].toLowerCase());
}
