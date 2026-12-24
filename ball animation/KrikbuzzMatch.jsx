import { useEffect, useState } from "react";

// Put the krikbuzz-*.mp4 files in your public/ folder.
const CSS = `
.kb-stage{position:relative;aspect-ratio:16/9;width:min(100%,calc((100vh - 90px) * 16 / 9));margin:0 auto;
  container-type:inline-size;overflow:hidden;color:#fff;font-family:system-ui,sans-serif}
.kb-video{position:absolute;inset:0;width:100%;height:100%;display:block}
/* sits exactly on the stadium screen drawn in the video */
.kb-board{position:absolute;left:23.23%;top:9.44%;width:53.54%;height:34.26%;box-sizing:border-box;display:flex;flex-direction:column;
  justify-content:space-between;overflow:hidden;background:#081230;border:.2cqw solid #3ddc84;font-variant-numeric:tabular-nums;font-size:1.35cqw;white-space:nowrap}
.kb-top{display:flex;justify-content:space-between;padding:.6cqw 1.4cqw;background:#0f2a66;font-weight:700}
.kb-live{color:#ff5a68}
.kb-main,.kb-players{display:flex;justify-content:space-between;align-items:center;gap:1cqw;padding:0 1.4cqw}
.kb-team{font-size:2.4cqw;font-weight:800;margin-right:1cqw}
.kb-score{font-size:4.6cqw;font-weight:900;color:#ffd21f;line-height:1}
.kb-overs{margin-left:.8cqw;color:#c8d3f5;font-size:1.6cqw}
.kb-rates{text-align:right;color:#c8d3f5;line-height:1.4;font-size:1.15cqw;white-space:normal;max-width:17cqw}
.kb-over{display:flex;align-items:center;gap:.6cqw;padding:0 1.4cqw .9cqw}
.kb-ball{min-width:2.5cqw;height:2.5cqw;border-radius:2cqw;display:grid;place-items:center;background:#24345f;font-weight:800}
.kb-ball[data-b="4"]{background:#0288d1}.kb-ball[data-b="6"]{background:#e0a800}.kb-ball[data-b="W"]{background:#d32f2f}
.kb-board.kb-cta{align-items:center;justify-content:center;gap:1cqw;cursor:pointer;color:#fff;font-family:inherit;padding:0}
.kb-cta strong{font-size:3.4cqw;letter-spacing:.12cqw}
.kb-cta small{font-size:1.5cqw;color:#c8d3f5}
.kb-play{display:grid;place-items:center;width:6cqw;height:6cqw;border-radius:50%;background:#3ddc84;color:#081230;font-size:2.6cqw;animation:kb-pulse 1.4s infinite}
.kb-cta:hover,.kb-cta:focus-visible{background:#0f2a66}
@keyframes kb-pulse{0%{box-shadow:0 0 0 0 #3ddc84aa}100%{box-shadow:0 0 0 2cqw #3ddc8400}}
@media (prefers-reduced-motion:reduce){.kb-play{animation:none}}
`;

/**
 * score: your live match data (see the shape used below).
 * Leave score and screenContent out to keep the stadium screen empty.
 * screenContent: your own element (live stream, scorecard...) shown on the screen instead of score.
 * The screen first shows "Click to watch live". A click reveals screenContent or score
 *        and calls onScreenClick (use it to navigate or start a stream).
 * event: { id, type } where type is "dot" | "one" | "two" | "three" | "four" | "five" | "six" |
 *        "wicket" (bowled) | "caught" | "lbw" | "runout" | "stumped" |
 *        "hattrick" | "wide" | "noball" | "bye" | "legbye" |
 *        "rain" | "inningsbreak" | "drinks" | "batwin" | "bowlwin".
 *        Add loop: true to repeat a video (for example rain) until the next event.
 *        Give every delivery a new id so the same type can play twice in a row.
 */
export default function KrikbuzzMatch({ score, event, screenContent, onScreenClick, children }) {
  const [playing, setPlaying] = useState(null);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    setPlaying(event ?? null);
  }, [event?.id]);

  const videoProps = { className: "kb-video", autoPlay: true, muted: true, playsInline: true, "aria-hidden": true };
  const s = score;

  return (
    <div className="kb-stage">
      <style>{CSS}</style>
      <video {...videoProps} src="/krikbuzz-idle.mp4" loop />
      {playing && (
        <video
          {...videoProps}
          key={playing.id}
          loop={!!playing.loop}
          src={`/krikbuzz-${playing.type}.mp4`}
          onEnded={() => setPlaying(null)}
          onError={() => setPlaying(null)}
        />
      )}

      {(!opened || (!screenContent && !s)) && (
        <button
          type="button"
          className="kb-board kb-cta"
          onClick={() => {
            setOpened(true);
            onScreenClick?.();
          }}
        >
          <span className="kb-play">▶</span>
          <strong>CLICK TO WATCH LIVE</strong>
          <small>Tap the screen to see the live score</small>
        </button>
      )}

      {opened && screenContent && <div className="kb-board">{screenContent}</div>}

      {opened && !screenContent && s && (
        <section className="kb-board" aria-live="polite">
          <div className="kb-top">
            <span>{s.title}</span>
            <span className="kb-live">● LIVE</span>
          </div>
          <div className="kb-main">
            <div>
              <span className="kb-team">{s.battingTeam}</span>
              <span className="kb-score">{s.runs}/{s.wickets}</span>
              <span className="kb-overs">({s.overs} ov)</span>
            </div>
            <div className="kb-rates">
              <div>vs {s.bowlingTeam}</div>
              <div>CRR {s.crr}</div>
              <div>{s.status}</div>
            </div>
          </div>
          <div className="kb-players">
            {s.batters.map((b) => (
              <span key={b.name}>{b.name}{b.onStrike ? " *" : ""} <strong>{b.runs} ({b.balls})</strong></span>
            ))}
            <span>{s.bowler.name} <strong>{s.bowler.figures}</strong></span>
          </div>
          <div className="kb-over">
            <span>This over</span>
            {s.thisOver.slice(-10).map((b, i) => (
              <span className="kb-ball" data-b={b} key={i}>{b}</span>
            ))}
          </div>
        </section>
      )}
      {children}
    </div>
  );
}
