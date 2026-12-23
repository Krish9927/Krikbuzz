// The videos in client/public/clips, one per event. Their lengths live on the server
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

/** Most common first, so the clips a fan needs soonest are ready soonest. */
const PRELOAD =
  'dot one four two caught six wicket wide bye legbye noball three lbw runout stumped drinks inningsbreak rain hattrick batwin bowlwin five'.split(
    ' ',
  );

/** Scenes without a video: the last frame stays while the board counts down. */
export const hasVideo = (type) => type !== 'overbreak';

const urlOf = (type) => `/clips/${type}.mp4`;
const loaded = new Map(); // type -> object URL of the downloaded video
let loading = false;

/** The downloaded copy if there is one (starts at once), otherwise the file itself. */
export const clipSrc = (type) => loaded.get(type) ?? urlOf(type);

/** Downloads every clip once, one after the other. Skipped in tests and on data saver. */
export async function preloadClips() {
  if (loading || import.meta.env.MODE === 'test' || navigator.connection?.saveData) return;
  loading = true;
  for (const type of PRELOAD) {
    try {
      const res = await fetch(urlOf(type));
      if (res.ok) loaded.set(type, URL.createObjectURL(await res.blob()));
    } catch {
      // Offline or blocked: the <video> tries the file itself when its turn comes.
    }
  }
}
