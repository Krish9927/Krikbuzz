/**
 * Minimal CORS for a browser client on another origin (e.g. Vercel -> Render). No dependency
 * needed for this much.
 *
 * Allowed origins come from CORS_ORIGINS, comma separated, e.g.
 *   https://krikbuzz.vercel.app,https://krikbuzz-*.vercel.app
 * A "*" inside the host matches one label of letters, digits and hyphens (Vercel preview URLs).
 * The API uses a Bearer token, not cookies, so no credentials header is sent.
 */

/** Builds an origin check from a list like "https://a.app,https://b-*.vercel.app". */
export function originMatcher(list) {
  const patterns = String(list ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean)
    .map((p) => {
      const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[a-z0-9-]+');
      return new RegExp(`^${escaped}$`, 'i');
    });
  const check = (origin) => Boolean(origin) && patterns.some((re) => re.test(origin));
  check.configured = patterns.length > 0;
  return check;
}

export function cors(isAllowed) {
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowed(origin)) {
      res.set({
        'Access-Control-Allow-Origin': origin,
        // The client reads Retry-After on 429s; cross-origin it must be exposed explicitly.
        'Access-Control-Expose-Headers': 'Retry-After',
      });
      res.vary('Origin');
      if (req.method === 'OPTIONS') {
        res.set({
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '600',
        });
        return res.status(204).end();
      }
    }
    next();
  };
}
