import { useEffect, useState } from 'react';

const TICK_MS = 250;

/** Whole seconds from `from` (or now, if later) until `at`, ticking. */
export function useSecondsLeft(from, at) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.ceil((at - Math.max(now, from)) / 1000));
}
