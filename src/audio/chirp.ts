import type { TuningFault } from "../game/protocol.ts";

/** Rounds that disagree by more than this did not hear the same thing. */
const AGREE_MS = 12;
/** Peak over background. Pure noise tops out around 5. */
const CLEAR = 7;

/** A short rising sweep: easy to pick out of a noisy living room. */
export function chirp(sampleRate: number): Float32Array<ArrayBuffer> {
  const seconds = 0.04;
  const wave = new Float32Array(Math.round(sampleRate * seconds));
  for (let i = 0; i < wave.length; i++) {
    const t = i / sampleRate;
    const phase = 2 * Math.PI * (2000 * t + (4000 / seconds / 2) * t * t);
    wave[i] = Math.sin(phase) * Math.sin((Math.PI * i) / wave.length) ** 2;
  }
  return wave;
}

/** Sample index where the chirp starts, or null when it cannot be told apart. */
export function findChirp(
  heard: Float32Array,
  wave: Float32Array,
  sampleRate: number,
): number | null {
  // Every other sample still leaves four per cycle at the sweep's top end.
  const step = 2;
  const match = new Float32Array(Math.max(0, Math.floor((heard.length - wave.length) / step)));
  let peak = 0;
  let peakAt = 0;
  let energy = 0;
  for (let m = 0; m < match.length; m++) {
    let sum = 0;
    for (let i = 0; i < wave.length; i += step) sum += heard[m * step + i] * wave[i];
    match[m] = Math.abs(sum);
    energy += sum * sum;
    if (match[m] > peak) {
      peak = match[m];
      peakAt = m;
    }
  }
  if (peak === 0 || peak < CLEAR * Math.sqrt(energy / match.length)) return null;
  // An echo off a wall can beat the direct sound, but never precede it.
  let at = Math.max(0, peakAt - Math.round((sampleRate * 0.015) / step));
  while (match[at] < peak * 0.7) at++;
  return at * step;
}

/** The delay most rounds agree on; one cough or dropout must not spoil the rest. */
function agreed(rounds: readonly (number | null)[]): number | TuningFault {
  const found = rounds.filter((d) => d !== null).sort((a, b) => a - b);
  if (found.length < 2) return "unheard";
  let best: number[] = [];
  for (let i = 0; i < found.length; i++) {
    const group = found.slice(i).filter((d) => d - found[i] <= AGREE_MS);
    if (group.length > best.length) best = group;
  }
  if (best.length < 2) return "unsteady";
  return best.reduce((a, b) => a + b, 0) / best.length;
}

/**
 * How much earlier each phone should play, from the delays one microphone
 * measured. That microphone's own lag is in every delay alike, so it cancels.
 * `faults` names the phones that could not be placed; with fewer than two left
 * there is nothing to compare, and no phone gets a shift.
 */
export function shiftsFrom(delays: ReadonlyMap<string, (number | null)[]>): {
  shifts: Record<string, number>;
  faults: Record<string, TuningFault>;
} {
  const heard: [id: string, delay: number][] = [];
  const faults: Record<string, TuningFault> = {};
  for (const [id, rounds] of delays) {
    const delay = agreed(rounds);
    if (typeof delay === "number") heard.push([id, delay]);
    else faults[id] = delay;
  }
  if (heard.length < 2) return { shifts: {}, faults };
  const sorted = heard.map(([, d]) => d).sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  const target =
    sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { shifts: Object.fromEntries(heard.map(([id, d]) => [id, d - target])), faults };
}
