import type { Track } from "../game/protocol.ts";

/** Order matters: with fewer phones than parts, neighbours share a phone. */
export const PARTS = ["lead", "drums", "chords", "bass", "arp"] as const;
export type Part = (typeof PARTS)[number];

export type Voice =
  | { drum: "kick" | "snare" | "hat" | "open" | "crash" | "taiko" }
  | { midi: number; steps: number };

export interface Song {
  /** Length of a sixteenth note. */
  stepMs: number;
  /** Loop length in sixteenths. */
  steps: number;
  parts: Record<Part, Voice[][]>;
  /** Harsher lead and bass. */
  heavy: boolean;
}

const NOTES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function midi(name: string): number {
  const [, letter, accidental, octave] = /^([A-G])([#b]?)(\d)$/.exec(name)!;
  const shift = accidental === "#" ? 1 : accidental === "b" ? -1 : 0;
  return NOTES[letter] + shift + (Number(octave) + 1) * 12;
}

/** "A4:3 -:2 C5:3" — note names with lengths in sixteenths, "-" rests. */
function melody(steps: number, score: string): Voice[][] {
  const out: Voice[][] = Array.from({ length: steps }, () => []);
  let at = 0;
  for (const token of score.trim().split(/\s+/)) {
    const [name, length] = token.split(":");
    if (name !== "-") out[at % steps].push({ midi: midi(name), steps: Number(length) });
    at += Number(length);
  }
  if (at !== steps) throw new Error(`melody is ${at} steps, expected ${steps}`);
  return out;
}

/** Bars of sixteen characters: k kick, s snare, h hat, o open hat, c crash, t taiko. */
function drums(bars: string[][]): Voice[][] {
  const kinds = { k: "kick", s: "snare", h: "hat", o: "open", c: "crash", t: "taiko" } as const;
  return bars.flatMap((lines) =>
    Array.from({ length: 16 }, (_, i) =>
      lines.flatMap((line): Voice[] => {
        const kind = kinds[line[i] as keyof typeof kinds];
        return kind ? [{ drum: kind }] : [];
      }),
    ),
  );
}

/** One entry per bar, root first. */
type Chord = [root: string, ...rest: string[]];

const perBar = (chords: Chord[], bar: (notes: number[], step: number) => Voice[]) =>
  chords.flatMap((chord) => {
    const notes = chord.map(midi);
    return Array.from({ length: 16 }, (_, step) => bar(notes, step));
  });

const G: Chord = ["G3", "B3", "D4", "F#4"];
const Am: Chord = ["A3", "C4", "E4", "G4"];
const A: Chord = ["A3", "C#4", "E4", "G4"];
const Bm: Chord = ["B3", "D4", "F#4", "A4"];
const B7: Chord = ["B3", "D#4", "F#4", "A4"];
const C: Chord = ["C3", "E3", "G3", "B3"];
const C7: Chord = ["C3", "E3", "G3", "Bb3"];
const D: Chord = ["D3", "F#3", "A3", "C4"];
const Dm: Chord = ["D3", "F3", "A3", "C4"];
const Em: Chord = ["E3", "G3", "B3", "D4"];
const F: Chord = ["F3", "A3", "C4", "E4"];
const Bb: Chord = ["Bb3", "D4", "F4", "A4"];

const driving = ["h.h.h.h.h.h.h.h.", "k...k...k...k...", "....s.......s..."];
const drivingCrash = ["c.h.h.h.h.h.h.h.", "k...k...k...k...", "....s.......s..."];
const drivingFill = ["h.h.h.h.h.......", "k...k...k...k...", "....s...s.sss.ss"];

const funky = ["h.hhh.h.h.hhh.h.", "k..k..k...k.k...", "....s..s....s..."];
const funkyCrash = ["c.hhh.h.h.hhh.h.", "k..k..k...k.k...", "....s..s....s..."];
const funkyFill = ["h.hhh.h.o.......", "k..k..k...k.k...", "....s..s.ss.ssss"];

const battleChords = [C, D, Bm, Em, C, D, G, G, Am, Bm, C, D, C, D, B7, B7];

const battle: Song = {
  stepMs: 60_000 / 142 / 4,
  steps: 256,
  heavy: false,
  parts: {
    lead: melody(
      256,
      `G5:3 E5:3 G5:2 A5:4 G5:4      F#5:3 D5:3 F#5:2 A5:6 -:2
       B5:3 A5:3 F#5:2 D5:4 F#5:4    G5:6 E5:2 B4:4 E5:4
       G5:3 E5:3 G5:2 C6:4 B5:4      A5:3 F#5:3 A5:2 D6:6 -:2
       B5:4 D6:2 B5:2 A5:4 G5:4      G5:10 -:2 D5:2 E5:2
       C6:4 B5:2 A5:2 E5:4 A5:4      D6:4 C6:2 B5:2 F#5:4 B5:4
       E6:4 D6:2 C6:2 G5:4 C6:4      F#6:4 E6:2 D6:2 A5:4 D6:4
       E6:3 C6:3 G5:2 E5:4 G5:4      F#6:3 D6:3 A5:2 F#5:4 A5:4
       D#6:6 B5:2 F#5:4 A5:4         B5:4 D#6:4 F#6:4 -:4`,
    ),
    drums: drums([
      funkyCrash, funky, funky, funky, funky, funky, funky, funkyFill,
      funkyCrash, funky, funky, funky, funky, funky, funkyFill, funkyFill,
    ]),
    chords: perBar(battleChords, (notes, step) =>
      [2, 6, 7, 11, 14].includes(step) ? notes.map((n) => ({ midi: n + 12, steps: 1 })) : [],
    ),
    bass: perBar(battleChords, ([root], step) => {
      const jump = { 0: -24, 3: -12, 6: -24, 8: -24, 11: -12, 14: -17 }[step];
      return jump === undefined ? [] : [{ midi: root + jump, steps: 2 }];
    }),
    arp: perBar(battleChords, (notes, step) =>
      step % 4 === 1 ? [] : [{ midi: notes[[0, 0, 2, 3, 1, 0, 3, 2][step % 8]] + 12, steps: 1 }],
    ),
  },
};

const pinchChords = [Em, Em, C, B7, Em, G, A, B7];
const pinchBeat = ["ohohohohohohohoh", "k...k...k...k...", "....s..s....s..s", "t.....t...t....."];

const pinch: Song = {
  stepMs: 60_000 / 170 / 4,
  steps: 128,
  heavy: true,
  parts: {
    lead: melody(
      128,
      `E5:2 E5:2 G5:2 E5:2 B5:4 A5:4    G5:2 G5:2 A5:2 G5:2 E5:8
       C6:4 B5:4 G5:4 E5:4             F#5:4 A5:4 B5:6 -:2
       E5:2 E5:2 G5:2 E5:2 B5:4 D6:4    D6:2 B5:2 G5:2 B5:2 D6:8
       C#6:4 E6:4 C#6:4 A5:4           D#6:4 F#6:4 B5:2 B5:2 D#6:2 F#6:2`,
    ),
    drums: drums([
      ["c.h.h.h.h.h.h.h.", ...pinchBeat.slice(1)], pinchBeat, pinchBeat, pinchBeat,
      pinchBeat, pinchBeat, pinchBeat,
      ["o.h.o.h.........", "k...k...k.k.k.k.", "....s...ssssssss", "t.....t...t.t.t."],
    ]),
    chords: perBar(pinchChords, (notes, step) =>
      step % 8 === 0 ? notes.map((n) => ({ midi: n, steps: 7 })) : [],
    ),
    bass: perBar(pinchChords, ([root], step) => [
      { midi: root - (step % 8 === 6 ? 12 : 24), steps: 1 },
    ]),
    arp: perBar(pinchChords, (notes, step) => [
      { midi: notes[3 - (step % 4)] + (step % 8 < 4 ? 12 : 24), steps: 1 },
    ]),
  },
};

const lobbyChords = [F, Dm, Bb, C7, F, Dm, Bb, C7];
const lobbyBeat = ["..h...h...h...h.", "k.........k.....", "....s.......s..."];

const lobby: Song = {
  stepMs: 60_000 / 112 / 4,
  steps: 128,
  heavy: false,
  parts: {
    lead: melody(
      128,
      `A4:4 C5:4 F5:6 E5:2     D5:6 C5:2 A4:8
       Bb4:4 D5:4 F5:4 D5:4    E5:8 G5:4 -:4
       A5:6 G5:2 F5:4 C5:4     D5:4 F5:4 A5:8
       G5:4 F5:4 D5:4 Bb4:4    C5:10 -:6`,
    ),
    drums: drums(Array.from({ length: 8 }, () => lobbyBeat)),
    chords: perBar(lobbyChords, (notes, step) =>
      [0, 6, 10].includes(step) ? notes.map((n) => ({ midi: n + 12, steps: 3 })) : [],
    ),
    bass: perBar(lobbyChords, ([root], step) =>
      step === 0 || step === 10
        ? [{ midi: root - 12, steps: 5 }]
        : step === 6
          ? [{ midi: root - 5, steps: 3 }]
          : [],
    ),
    arp: perBar(lobbyChords, (notes, step) =>
      step % 2 ? [{ midi: notes[(step >> 1) % 4] + 24, steps: 1 }] : [],
    ),
  },
};

const resultChords = [C, D, G, Em, C, D, G, G];

const result: Song = {
  stepMs: 60_000 / 136 / 4,
  steps: 128,
  heavy: false,
  parts: {
    lead: melody(
      128,
      `E5:4 G5:4 C6:6 B5:2     A5:4 D6:4 F#6:6 -:2
       G6:4 D6:4 B5:4 D6:4     E6:6 B5:2 G5:8
       E6:4 D6:4 C6:4 G5:4     F#6:4 E6:4 D6:4 A5:4
       G6:3 G6:3 G6:2 D6:4 B5:4   G6:12 -:4`,
    ),
    drums: drums([
      drivingCrash, driving, driving, driving, driving, driving, driving, drivingFill,
    ]),
    chords: perBar(resultChords, (notes, step) =>
      step % 4 === 2 ? notes.map((n) => ({ midi: n + 12, steps: 2 })) : [],
    ),
    bass: perBar(resultChords, ([root], step) =>
      step % 4 === 0 ? [{ midi: root - (step % 8 ? 12 : 24), steps: 3 }] : [],
    ),
    arp: perBar(resultChords, (notes, step) => [{ midi: notes[step % 4] + 24, steps: 1 }]),
  },
};

export const SONGS: Record<Track, Song> = { lobby, battle, pinch, result };
