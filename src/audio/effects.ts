import { type Color, colorOf, isSymbol } from "../game/cards.ts";
import type { GameEvent } from "../game/engine.ts";
import { chirp } from "./chirp.ts";
import type { Audio } from "./engine.ts";
import { hiss, midiToHz, tone } from "./synth.ts";

/** Which phone this is, so a run of notes can travel around the table. */
export interface Position {
  index: number;
  size: number;
}

/** Each colour has its own note, so an ear can follow the pile. */
const COLOR_NOTES: Record<Color, number> = { 0: 76, 1: 79, 2: 83, 3: 74 };

const PENTATONIC = [0, 2, 4, 7, 9];
const scale = (i: number) => 72 + PENTATONIC[i % 5] + 12 * Math.floor(i / 5);

function bell(audio: Audio, out: AudioNode, midi: number, at: number, gain: number, length = 0.6) {
  const hz = midiToHz(midi);
  tone(audio, out, { type: "triangle", from: hz, at, length, gain });
  tone(audio, out, { from: hz * 2.76, at, length: length * 0.5, gain: gain * 0.35 });
}

function boom(audio: Audio, at: number, gain: number) {
  tone(audio, audio.se, { from: 210, to: 32, at, length: 0.9, gain });
  tone(audio, audio.hall, { type: "sawtooth", from: 95, to: 40, at, length: 0.5, gain: gain * 0.5, cutoff: 600 });
  hiss(audio, audio.hall, { at, length: 0.5, gain: gain * 0.6, filter: "lowpass", from: 3500, to: 150 });
}

function slash(audio: Audio, at: number, gain: number) {
  hiss(audio, audio.se, { at, length: 0.26, gain, filter: "bandpass", from: 900, to: 9000, q: 1.6, attack: 0.05 });
  for (const hz of [3140, 4480, 6210])
    tone(audio, audio.hall, { type: "triangle", from: hz, at: at + 0.12, length: 0.7, gain: gain * 0.14 });
}

/** Brass-ish chord stab. */
function stab(audio: Audio, notes: number[], at: number, length: number, gain: number) {
  for (const note of notes)
    for (const detune of [-9, 9])
      tone(audio, audio.hall, {
        type: "sawtooth",
        from: midiToHz(note),
        at,
        length,
        gain: gain / notes.length,
        attack: 0.015,
        cutoff: 3200,
        detune,
      });
}

/**
 * Plays notes one by one around the table: each phone is loud on its own turn
 * and faint on the others, so the run seems to move through the room.
 */
function travel(audio: Audio, notes: number[], at: number, gap: number, position: Position) {
  notes.forEach((note, i) => {
    const mine = position.size < 2 || i % position.size === position.index;
    bell(audio, mine ? audio.se : audio.hall, note, at + i * gap, mine ? 0.42 : 0.05);
  });
}

/** `at` is context time. */
export function playEffect(audio: Audio, event: GameEvent, at: number, position: Position) {
  const { se, hall } = audio;
  switch (event.type) {
    case "deal":
      for (let i = 0; i < 16; i++) {
        const mine = position.size < 2 || i % position.size === position.index;
        hiss(audio, se, { at: at + i * 0.07, length: 0.05, gain: mine ? 0.4 : 0.06, filter: "bandpass", from: 2600, q: 0.8 });
      }
      break;
    case "swap":
    case "rotate":
      for (let i = 0; i < 4; i++)
        hiss(audio, se, { at: at + i * 0.11, length: 0.3, gain: 0.35, filter: "bandpass", from: i % 2 ? 4200 : 600, to: i % 2 ? 600 : 4200, q: 1.2, attack: 0.1 });
      travel(audio, [71, 74, 78, 81, 86, 90], at + 0.2, 0.09, position);
      break;
    case "play": {
      const weight = Math.min(1, 0.45 + event.cards.length * 0.14);
      hiss(audio, se, { at, length: 0.07, gain: weight, filter: "bandpass", from: 1700, to: 700, q: 0.7 });
      tone(audio, se, { from: 190, to: 62, at, length: 0.16, gain: weight });
      event.cards.forEach((card, i) => {
        const color = colorOf(card);
        if (color !== null) bell(audio, hall, COLOR_NOTES[color], at + 0.03 + i * 0.06, 0.2, 0.45);
      });
      if (event.cards.some(isSymbol)) stab(audio, [55, 62, 67], at, 0.4, 0.5);
      break;
    }
    case "wild": {
      const root = COLOR_NOTES[event.color] - 12;
      travel(audio, Array.from({ length: 8 }, (_, i) => scale(i)), at, 0.04, position);
      stab(audio, [root, root + 4, root + 7, root + 12], at + 0.3, 0.8, event.four ? 1.2 : 0.9);
      if (event.four) boom(audio, at + 0.3, 0.7);
      break;
    }
    case "stack": {
      // Every extra card on the stack pushes the hit up a step.
      const lift = Math.min(12, event.total / 2);
      boom(audio, at, Math.min(1, 0.5 + event.total * 0.04));
      stab(audio, [47, 54, 59, 63].map((n) => n + lift), at, 0.7, 1.1);
      tone(audio, se, { type: "sawtooth", from: 220, to: 440 + event.total * 60, at, length: 0.5, gain: 0.2, cutoff: 2600 });
      break;
    }
    case "draw": {
      const shown = Math.min(event.count, 14);
      const gap = Math.min(0.07, 0.42 / shown);
      for (let i = 0; i < shown; i++) {
        hiss(audio, se, { at: at + i * gap, length: 0.06, gain: 0.34, filter: "bandpass", from: 2400 + i * 160, q: 0.8 });
        if (event.why !== "turn")
          tone(audio, se, { type: "square", from: 520 - i * 24, at: at + i * gap, length: 0.06, gain: 0.12, cutoff: 2400 });
      }
      if (event.why === "penalty") tone(audio, se, { type: "sawtooth", from: 500, to: 70, at: at + 0.1, length: 0.55, gain: 0.25, cutoff: 1600 });
      break;
    }
    case "pass":
      tone(audio, se, { type: "triangle", from: 330, to: 210, at, length: 0.16, gain: 0.22 });
      break;
    case "jumpIn":
      slash(audio, at, 1);
      slash(audio, at + 0.13, 0.7);
      boom(audio, at + 0.2, 0.55);
      break;
    case "challenge":
      slash(audio, at, 0.9);
      if (event.success) {
        stab(audio, [62, 65, 69, 74], at + 0.22, 0.9, 1);
        boom(audio, at + 0.22, 0.7);
      } else
        [67, 66, 65, 64].forEach((note, i) =>
          tone(audio, se, { type: "sawtooth", from: midiToHz(note), at: at + 0.25 + i * 0.18, length: i === 3 ? 0.6 : 0.16, gain: 0.2, cutoff: 1500 }),
        );
      break;
    case "reverse":
      tone(audio, se, { type: "square", from: 300, to: 1200, at, length: 0.22, gain: 0.13, cutoff: 3000 });
      tone(audio, se, { type: "square", from: 1200, to: 300, at: at + 0.24, length: 0.26, gain: 0.13, cutoff: 3000 });
      break;
    case "skip":
      for (let i = 0; i < 2; i++)
        tone(audio, se, { type: "square", from: 420, to: 980, at: at + i * 0.13, length: 0.11, gain: 0.14, cutoff: 3000 });
      break;
    case "call":
      // Two rising stabs: "last one!"
      stab(audio, [62, 67, 71], at, 0.18, 0.9);
      stab(audio, [67, 71, 74, 79], at + 0.16, 0.8, 1.3);
      boom(audio, at + 0.16, 0.6);
      for (let i = 0; i < 4; i++) bell(audio, se, 91, at + 0.2 + i * 0.1, 0.26, 0.25);
      break;
    case "finish": {
      const first = event.place === 1;
      travel(audio, [72, 76, 79, 84, 88, 91], at, 0.08, position);
      stab(audio, first ? [60, 64, 67, 72, 76] : [57, 60, 65, 69], at + 0.5, 1.2, first ? 1.3 : 0.8);
      if (first) boom(audio, at + 0.5, 0.7);
      break;
    }
    case "caught":
      // A referee's whistle, then the drop.
      for (const offset of [0, 0.16])
        tone(audio, se, { type: "square", from: 2350, to: 2500, at: at + offset, length: 0.12, gain: 0.14 });
      tone(audio, se, { type: "sawtooth", from: 700, to: 60, at: at + 0.35, length: 0.6, gain: 0.3, cutoff: 1800 });
      boom(audio, at + 0.4, 0.9);
      break;
    case "over":
      stab(audio, [60, 64, 67, 72], at, 0.25, 0.8);
      stab(audio, [65, 69, 72, 77], at + 0.22, 0.25, 0.8);
      stab(audio, [67, 71, 74, 79], at + 0.44, 1.2, 1.2);
      break;
  }
}

/** Only on the phone whose turn it is. */
export function playMyTurn(audio: Audio) {
  const at = audio.ctx.currentTime + 0.01;
  bell(audio, audio.se, 81, at, 0.35, 0.35);
  bell(audio, audio.se, 88, at + 0.09, 0.35, 0.5);
}

export function playTap(audio: Audio) {
  tone(audio, audio.se, { type: "triangle", from: 900, to: 1500, at: audio.ctx.currentTime, length: 0.045, gain: 0.16 });
}

/** Skips the volume setting: a muted phone still has to be heard once. */
export function playChirp({ ctx }: Audio, at: number) {
  const wave = chirp(ctx.sampleRate);
  const buffer = ctx.createBuffer(1, wave.length, ctx.sampleRate);
  buffer.copyToChannel(wave, 0);
  const source = new AudioBufferSourceNode(ctx, { buffer });
  source.connect(new GainNode(ctx, { gain: 0.8 })).connect(ctx.destination);
  source.start(at);
}

/** Four clicks everyone should hear as one. */
export function playSoundcheck(audio: Audio, at: number) {
  for (let i = 0; i < 4; i++) {
    hiss(audio, audio.se, { at: at + i * 0.5, length: 0.02, gain: 0.7, filter: "highpass", from: 2500 });
    tone(audio, audio.se, { type: "square", from: i === 3 ? 1760 : 880, at: at + i * 0.5, length: 0.05, gain: 0.3 });
  }
}
