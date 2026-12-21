/**
 * Pings `url` every `intervalMs` so a host that sleeps idle services (Render's free plan sleeps
 * after 15 minutes without inbound traffic) keeps the demo awake. The request goes out through the
 * public URL, so the host sees it as inbound traffic. It cannot wake a service that is already
 * asleep: pair it with an external monitor (see DEPLOY.md). Returns stop().
 */
export function startKeepAlive({
  url,
  intervalMs = 10 * 60_000,
  fetchImpl = globalThis.fetch,
  log = console,
}) {
  if (!url) return () => {};
  const ping = async () => {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) log.warn(`[keepalive] ${url} answered ${res.status}`);
    } catch (err) {
      log.warn(`[keepalive] ${url} failed: ${err.message}`);
    }
  };
  const timer = setInterval(ping, intervalMs);
  timer.unref?.();
  log.log(`[keepalive] pinging ${url} every ${Math.round(intervalMs / 1000)} s`);
  return () => clearInterval(timer);
}
