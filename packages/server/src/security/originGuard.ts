/** Browser origins of the bundled dev client. Override with ALLOWED_ORIGINS (comma-separated). */
const DEFAULT_ALLOWED_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

export function parseAllowedOrigins(raw: string | undefined): ReadonlySet<string> {
  const list = raw
    ? raw.split(',').map((o) => o.trim()).filter(Boolean)
    : DEFAULT_ALLOWED_ORIGINS;
  return new Set(list);
}

/**
 * Browsers always send Origin on a WebSocket handshake, so an unknown origin is a page
 * we did not serve. A missing Origin is a local non-browser process, which already runs
 * with the user's privileges and gains nothing from this socket.
 */
export function isAllowedOrigin(origin: string | undefined, allowed: ReadonlySet<string>): boolean {
  if (origin === undefined) return true;
  return allowed.has(origin);
}
