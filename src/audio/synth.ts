import type { Audio } from "./engine.ts";

export const midiToHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export interface Tone {
  type?: OscillatorType;
  from: number;
  /** Glide target; stays on `from` when absent. */
  to?: number;
  at: number;
  length: number;
  gain: number;
  attack?: number;
  /** Lowpass cutoff in Hz. */
  cutoff?: number;
  detune?: number;
}

/** One oscillator with a pluck-shaped envelope. */
export function tone(audio: Audio, out: AudioNode, t: Tone) {
  const { ctx } = audio;
  const end = t.at + t.length;
  const osc = new OscillatorNode(ctx, {
    type: t.type ?? "sine",
    frequency: t.from,
    detune: t.detune ?? 0,
  });
  osc.frequency.setValueAtTime(t.from, t.at);
  if (t.to) osc.frequency.exponentialRampToValueAtTime(t.to, end);
  const env = envelope(ctx, t.at, t.attack ?? 0.004, t.length, t.gain);
  if (t.cutoff) {
    osc
      .connect(new BiquadFilterNode(ctx, { type: "lowpass", frequency: t.cutoff, Q: 1 }))
      .connect(env);
  } else osc.connect(env);
  env.connect(out);
  osc.start(t.at);
  osc.stop(end + 0.02);
}

export interface Hiss {
  at: number;
  length: number;
  gain: number;
  filter: BiquadFilterType;
  from: number;
  to?: number;
  q?: number;
  attack?: number;
}

/** Filtered noise: hits, swishes, crashes. */
export function hiss(audio: Audio, out: AudioNode, h: Hiss) {
  const { ctx } = audio;
  const source = new AudioBufferSourceNode(ctx, { buffer: audio.noise, loop: true });
  const filter = new BiquadFilterNode(ctx, { type: h.filter, frequency: h.from, Q: h.q ?? 1 });
  filter.frequency.setValueAtTime(h.from, h.at);
  if (h.to) filter.frequency.exponentialRampToValueAtTime(h.to, h.at + h.length);
  source
    .connect(filter)
    .connect(envelope(ctx, h.at, h.attack ?? 0.002, h.length, h.gain))
    .connect(out);
  source.start(h.at, Math.random());
  source.stop(h.at + h.length + 0.02);
}

function envelope(ctx: AudioContext, at: number, attack: number, length: number, gain: number) {
  const env = new GainNode(ctx, { gain: 0 });
  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(gain, at + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, at + Math.max(length, attack + 0.01));
  return env;
}
