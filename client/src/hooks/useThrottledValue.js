import { useEffect, useRef, useState } from 'react';

/**
 * Returns `value`, but changes at most once every `ms`. A change inside the window is held
 * and applied when the window ends, so the latest value always arrives (trailing throttle).
 */
export function useThrottledValue(value, ms) {
  const [throttled, setThrottled] = useState(value);
  const lastSet = useRef(0);

  useEffect(() => {
    if (Object.is(value, throttled)) return undefined;
    const wait = Math.max(0, lastSet.current + ms - Date.now());
    const timer = setTimeout(() => {
      lastSet.current = Date.now();
      setThrottled(value);
    }, wait);
    return () => clearTimeout(timer);
  }, [value, throttled, ms]);

  return throttled;
}
