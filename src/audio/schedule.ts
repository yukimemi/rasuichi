/** Far enough ahead to survive a sluggish timer. */
const HORIZON_S = 0.7;
/** Too close to the present to be placed cleanly. */
const MARGIN_S = 0.02;
/** Steps the clock may drift back before the band gives up waiting for it. */
const SLACK = 4;

export interface Due {
  /** First step to place, and the last one; nothing is due when they cross. */
  first: number;
  last: number;
  /** What was already placed belongs to another time: drop it. */
  restart: boolean;
}

/**
 * Which steps of a song to place now. `elapsed` is how long it has been playing
 * at the speaker, negative before it starts; `next` is the first step not yet
 * placed, or null when joining in.
 */
export function stepsDue(next: number | null, elapsed: number, stepSeconds: number): Due {
  const earliest = Math.max(0, Math.ceil((elapsed + MARGIN_S) / stepSeconds));
  const last = Math.floor((elapsed + HORIZON_S) / stepSeconds);
  // A clock corrected backwards would otherwise mean silence until it catches up.
  const restart = next !== null && next > Math.max(0, last + 1) + SLACK;
  return { first: next === null || restart ? earliest : Math.max(next, earliest), last, restart };
}
