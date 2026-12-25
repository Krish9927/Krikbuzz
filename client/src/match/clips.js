// The videos in client/public/clips: one per event in red/ and in yellow/, the shirts of the side
// that bats, and toss-red/toss-yellow for the side that wins the toss. Their lengths live on the server
// (server/src/lib/clips.js), which decides what plays.

/** Name on the board while a break plays. A delivery only says "Next ball": no spoilers. */
export const BREAK_LABELS = {
  overbreak: 'Over break',
  drinks: 'Drinks break',
  rain: 'Rain delay',
  inningsbreak: 'Innings break',
  batwin: 'Match over',
  bowlwin: 'Match over',
};

/**
 * When (ms into the clip) the video shows what happened: the score changes then. The toss has none:
 * its result is on the stadium's own screen, so the scoreboard waits until the clip has ended.
 */
export const RESULT_AT_MS = {
  dot: 2500,
  one: 3300,
  two: 3400,
  three: 3600,
  four: 2600,
  five: 3700,
  six: 2600,
  wide: 2600,
  noball: 2600,
  bye: 3300,
  legbye: 3300,
  wicket: 2600,
  caught: 3300,
  lbw: 2900,
  runout: 3700,
  stumped: 2900,
  hattrick: 2600,
};

/**
 * Most common first, so the clips a fan needs soonest are ready soonest. The big, rare ones (rain
 * and the winners) are not worth the data: they stream when their turn comes.
 */
const PRELOAD =
  'dot one four two caught six wicket wide bye legbye noball three lbw runout stumped drinks inningsbreak hattrick five'.split(
    ' ',
  );

/** Scenes without a video: the players wait on the field while the board counts down. */
export const hasVideo = (type) => type !== 'overbreak';

const urlOf = (type, kit) =>
  type === 'toss' ? `/clips/toss-${kit}.mp4` : `/clips/${kit}/${type}.mp4`;
const loaded = new Map(); // file -> object URL of the downloaded video
const started = new Set(); // files asked for already
let queue = Promise.resolve();

/** The downloaded copy if there is one (starts at once), otherwise the file itself. */
export const clipSrc = (type, kit = 'red') => loaded.get(urlOf(type, kit)) ?? urlOf(type, kit);

/** Downloads files once, one after the other. Skipped in tests and on data saver. */
function preload(files) {
  if (import.meta.env.MODE === 'test' || navigator.connection?.saveData) return;
  for (const file of files) {
    if (started.has(file)) continue;
    started.add(file);
    queue = queue.then(async () => {
      try {
        const res = await fetch(file);
        if (res.ok) loaded.set(file, URL.createObjectURL(await res.blob()));
      } catch {
        // Offline or blocked: the <video> tries the file itself when its turn comes.
      }
    });
  }
}

/** The clips of the side that bats now; the other side's wait for its innings. */
export const preloadClips = (kit) => preload(PRELOAD.map((type) => urlOf(type, kit)));
/** Both results: which one plays stays secret until the coin is up. */
export const preloadToss = () => preload(['red', 'yellow'].map((kit) => urlOf('toss', kit)));
