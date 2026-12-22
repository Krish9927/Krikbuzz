import cron from 'node-cron';
import { runCleanup } from './cleanup.js';

/**
 * Schedules the retention cleanup two ways:
 * - a node-cron sweep (CLEANUP_CRON, "off" to disable) as the safety net, which also catches
 *   cycles whose one-off run was lost to a restart;
 * - afterMatchEnd(): a one-off run once the grace period after a match has passed.
 * Both go through runCleanup's distributed lock, so overlapping runs never both delete.
 * Returns { afterMatchEnd, stop }.
 */
export function startCleanupSchedule({
  expression,
  graceMinutes,
  run = () => runCleanup(),
  cronLib = cron,
  log = console,
}) {
  const safeRun = (why) =>
    Promise.resolve()
      .then(run)
      .catch((err) => log.error(`[cleanup] ${why} run failed: ${err.message}`));

  let task = null;
  if (expression && expression !== 'off') {
    if (!cronLib.validate(expression)) {
      throw new Error(`CLEANUP_CRON is not a valid cron expression: "${expression}"`);
    }
    task = cronLib.schedule(expression, () => safeRun('scheduled'), {
      name: 'retention-cleanup',
      noOverlap: true,
    });
  }

  const timers = new Set();
  return {
    /** A match just ended: sweep again once its grace period is over (plus a second). */
    afterMatchEnd() {
      const timer = setTimeout(
        () => {
          timers.delete(timer);
          safeRun('post-match');
        },
        graceMinutes * 60_000 + 1000,
      );
      timer.unref?.();
      timers.add(timer);
    },
    async stop() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      await task?.stop();
      await task?.destroy?.();
    },
  };
}
