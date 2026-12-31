/** Two rounds that disagree by more than this heard something else. */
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

/**
 * How much earlier each phone should play, from the delays one microphone
 * measured. That microphone's own lag is in every delay alike, so it cancels.
 */
export function shiftsFrom(delays: ReadonlyMap<string, (number | null)[]>): Record<string, number> {
  const heard: [id: string, delay: number][] = [];
  for (const [id, rounds] of delays) {
    const found = rounds.filter((d) => d !== null);
    if (found.length < 2 || Math.max(...found) - Math.min(...found) > AGREE_MS) continue;
    heard.push([id, found.reduce((a, b) => a + b, 0) / found.length]);
  }
  if (heard.length < 2) return {};
  const sorted = heard.map(([, d]) => d).sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  const target =
    sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return Object.fromEntries(heard.map(([id, d]) => [id, d - target]));
}
