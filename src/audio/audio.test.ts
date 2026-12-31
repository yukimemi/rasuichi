import { describe, expect, it } from "vitest";
import { ServerClock } from "../net/clock.ts";
import { PaceCheck } from "./pace.ts";
import { partsFor } from "./parts.ts";
import { stepsDue } from "./schedule.ts";
import { PARTS, SONGS } from "./songs.ts";

describe("phone orchestra", () => {
  it("leaves no instrument silent for any number of phones", () => {
    for (let size = 1; size <= 8; size++) {
      const heard = Array.from({ length: size }, (_, i) => partsFor("ensemble", i, size));
      expect(new Set(heard.flat())).toEqual(new Set(PARTS));
      for (const parts of heard) expect(parts.length).toBeGreaterThan(0);
    }
    expect(partsFor("ensemble", -1, 0)).toEqual([]);
  });

  it("has every part filling the whole loop", () => {
    for (const song of Object.values(SONGS))
      for (const part of PARTS) expect(song.parts[part]).toHaveLength(song.steps);
  });
});

describe("step scheduler", () => {
  const STEP = 0.1;
  /** Runs the band for `seconds` and lists the steps it placed. */
  function run(next: number | null, from: number, seconds: number) {
    const placed: number[] = [];
    for (let t = from; t < from + seconds; t += 0.12) {
      const { first, last } = stepsDue(next, t, STEP);
      for (let step = first; step <= last; step++) placed.push(step);
      next = Math.max(first, last + 1);
    }
    return placed;
  }

  it("places every step once, from the very first", () => {
    const placed = run(null, -2, 5);
    expect(placed).toEqual(placed.map((_, i) => i));
    expect(placed.length).toBeGreaterThan(30);
  });

  it("plays on at once when the clock jumps back, and ignores a wobble", () => {
    const { first, last } = stepsDue(null, 60, STEP);
    expect(last).toBeGreaterThan(first);
    expect(stepsDue(last + 1, 52, STEP)).toMatchObject({ first: 521, restart: true });
    expect(stepsDue(last + 1, 59.8, STEP)).toMatchObject({ first: last + 1, restart: false });
  });

  it("skips what a sleeping phone missed", () => {
    expect(stepsDue(100, 60, STEP)).toMatchObject({ first: 601, restart: false });
  });
});

describe("pace check", () => {
  /** Whether a clock running at `rate`, read with some jitter, gets reported. */
  function reports(rate: number, seconds = 10) {
    const pace = new PaceCheck();
    let off = false;
    for (let i = 0; i * 0.5 <= seconds; i++)
      off ||= pace.isOff(i * 0.5 * rate + (i % 3) * 0.02, i * 0.5);
    return off;
  }

  it("reports sound that is stretched, squeezed or stuck, and nothing else", () => {
    expect(reports(1)).toBe(false);
    for (const rate of [44.1 / 48, 48 / 44.1, 0.5, 0]) expect(reports(rate)).toBe(true);
  });

  it("forgives a single hiccup", () => {
    const pace = new PaceCheck();
    const readings = [[0, 0], [1, 2], [3, 4], [5, 6], [6, 8], [8, 10]];
    expect(readings.some(([audio, real]) => pace.isOff(audio, real))).toBe(false);
  });
});

describe("server clock", () => {
  it("trusts the fastest round trip over laggy ones", () => {
    const clock = new ServerClock();
    // True offset 5000; the slow samples have lopsided delay.
    clock.record(0, 5180, 200);
    clock.record(300, 5305, 310);
    clock.record(400, 5410, 600);
    expect(clock.toLocal(6000)).toBe(1000);
  });
});
