import { Draw } from "./draw";
import type { Box } from "./fit";
import { fmtSeconds, SPEEDS } from "./playback";
import type { Playback } from "./usePlayback";

const NO_GHOST: ReadonlySet<string> = new Set();

export function PlayStage({ pb, fit }: { pb: Playback; fit?: Box }) {
  const { traj } = pb;
  const still = traj && !traj.moves;
  return (
    <div className="play-stage">
      {pb.error && <pre role="alert" className="error-text">{pb.error}</pre>}
      <div className="diagram-box">
        {pb.commands ? <Draw commands={pb.commands} ghost={NO_GHOST as Set<string>} showValues={false} fit={fit} /> : !pb.error && <p className="note">Loading the motion…</p>}
      </div>

      {still && (
        <p role="status" data-testid="still-reason" className="callout callout-warn">
          <b>Nothing moves.</b> {traj.reason}
        </p>
      )}

      {traj && !still && (
        <div className="transport">
          <div className="transport-row">
            {pb.playing
              ? <button onClick={pb.pause}>Pause</button>
              : <button onClick={pb.play}>{pb.time >= pb.end ? "Replay" : "Play"}</button>}
            <button onClick={pb.restart}>Restart</button>
            <label className="speed">
              Speed{" "}
              <select aria-label="Playback speed" value={pb.speed} onChange={(e) => pb.setSpeed(Number(e.target.value))}>
                {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
              </select>
            </label>
            <input type="range" aria-label="Time" min={0} max={pb.end} step="any" value={pb.time}
              onChange={(e) => pb.seek(Number(e.target.value))} className="scrub" />
            <span data-testid="clock" className="clock">t = {fmtSeconds(pb.time)} of {fmtSeconds(pb.end)}</span>
          </div>

        </div>
      )}

    </div>
  );
}

/** What the run is, in words: events reached, where it ends, the module's note and the pace. Kept apart from the picture and controls so a phone can keep those two small. */
export function PlayNotes({ pb }: { pb: Playback }) {
  const { traj } = pb;
  if (!traj) return null;
  const moving = traj.moves;
  return (
    <div>
      {moving && pb.events.length > 0 && (
        <ul aria-label="Events" className="events">
          {pb.events.map((e, i) => (
            <li key={i} data-reached={e.reached}>{e.reached ? "✓" : "•"} {e.name} <span className="muted">(t = {fmtSeconds(e.t)})</span></li>
          ))}
        </ul>
      )}
      {moving && pb.time >= pb.end && !pb.playing && <p className="note">The simulation ends here (t = {fmtSeconds(pb.end)}).</p>}

      {traj?.note && <p data-testid="traj-note" className="note">{traj.note}</p>}
      {pb.rateNote && <p data-testid="rate-note" className="note">{pb.rateNote}</p>}
      {traj && <p className="note">Moving a slider restarts the motion from t = 0.</p>}
    </div>
  );
}
